import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { readOwnerSitesPlan } from "@/lib/billing/sites-entitlements";
import { canTransferSite } from "@/lib/billing/sites-plans";
import { isMissingMediaLibraryTableError } from "@/lib/media/media-library";
import { compactSubdomain, normalizeSubdomain } from "@/lib/sites/domains";
import {
  buildClonedSitePayload,
  checkTransferRateLimit,
  collectInternalMediaUrls,
  createTransferRateLimiter,
  isMissingSiteTransfersTableError,
  normalizeRecipientEmail,
  parseInternalStorageUrl,
  TRANSFER_RATE_LIMIT_PER_HOUR,
  TRANSFER_RATE_WINDOW_MS,
  type SourceSiteRow,
  type TransferRateLimiter,
} from "@/lib/sites/transfer-site";
import { getSupabaseUrl } from "@/lib/supabase";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const SITE_SELECT_FULL =
  "id, user_id, slug, title, subtitle, site_type, subdomain, custom_domain, domain_status, status, theme_config, draft_schema, published_schema, published_at, analytics_config, seo_config, agent_id, capture_mode, welcome_message, success_message, bullets, image_url";

const SITE_SELECT_NO_IMAGE =
  "id, user_id, slug, title, subtitle, site_type, subdomain, custom_domain, domain_status, status, theme_config, draft_schema, published_schema, published_at, analytics_config, seo_config, agent_id, capture_mode, welcome_message, success_message, bullets";

type GlobalRateLimitStore = typeof globalThis & {
  __strikeSiteTransferLimiter?: TransferRateLimiter;
};

type RecipientAuthUser = {
  id: string;
  email: string;
};

type SourceAssetRow = {
  source: string;
  media_type: string;
  storage_path: string;
  public_url: string;
  original_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  prompt: string | null;
};

function getRateLimiter(): TransferRateLimiter {
  const store = globalThis as GlobalRateLimitStore;
  if (!store.__strikeSiteTransferLimiter) {
    store.__strikeSiteTransferLimiter = createTransferRateLimiter();
  }
  return store.__strikeSiteTransferLimiter;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await context.params;
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const ownerUserId = gate.access.userId;
  const admin = createSupabaseAdminClient();

  const { data: siteRow, error: siteError } = await admin
    .from("landings")
    .select("id")
    .eq("id", id)
    .eq("user_id", ownerUserId)
    .maybeSingle();

  if (siteError) {
    return Response.json({ ok: false, error: siteError.message }, { status: 500 });
  }
  if (!siteRow) {
    return Response.json({ ok: false, error: "Сайт не найден." }, { status: 404 });
  }

  const { data: transfers, error } = await admin
    .from("site_transfers")
    .select("id, to_email, include_integrations, created_at, cloned_site_id")
    .eq("source_site_id", id)
    .eq("from_user_id", ownerUserId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    if (isMissingSiteTransfersTableError(error)) {
      return Response.json({ ok: true, transfers: [] });
    }
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }

  return Response.json({
    ok: true,
    transfers: (transfers ?? []).map((row) => ({
      id: String(row.id),
      toEmail: String(row.to_email ?? ""),
      includeIntegrations: row.include_integrations === true,
      createdAt: String(row.created_at ?? ""),
      clonedSiteId: typeof row.cloned_site_id === "string" ? row.cloned_site_id : null,
    })),
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await context.params;
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const ownerUserId = gate.access.userId;
  const senderPlan = await readOwnerSitesPlan(ownerUserId);
  if (!canTransferSite(senderPlan)) {
    return Response.json(
      {
        ok: false,
        code: "TRANSFER_REQUIRES_AGENCY",
        error: "Передача копий сайтов по email доступна на тарифе Agency.",
      },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    recipientEmail?: unknown;
    includeIntegrations?: unknown;
  } | null;

  const recipientEmail = normalizeRecipientEmail(body?.recipientEmail);
  if (!recipientEmail) {
    return Response.json(
      { ok: false, error: "Укажите корректный email получателя." },
      { status: 400 },
    );
  }
  const includeIntegrations = body?.includeIntegrations === true;

  const limiter = getRateLimiter();
  const rateCheck = checkTransferRateLimit(limiter, ownerUserId);
  if (!rateCheck.allowed) {
    return Response.json(
      { ok: false, error: "Превышен лимит передач (15 в час). Попробуйте позже." },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      },
    );
  }

  const admin = createSupabaseAdminClient();

  // Дополнительная серверная проверка по БД (на случай перезапуска serverless-инстанса)
  const dbLimitExceeded = await hasExceededDbRateLimit(admin, ownerUserId);
  if (dbLimitExceeded) {
    return Response.json(
      { ok: false, error: "Превышен лимит передач (15 в час). Попробуйте позже." },
      { status: 429, headers: { "Retry-After": "3600" } },
    );
  }

  const sourceSite = await loadOwnedSiteRow(admin, id, ownerUserId);
  if (!sourceSite) {
    return Response.json({ ok: false, error: "Сайт не найден." }, { status: 404 });
  }

  const { data: ownerData } = await admin.auth.admin.getUserById(ownerUserId);
  const ownerEmail = ownerData.user?.email?.trim().toLowerCase() ?? null;
  if (ownerEmail && ownerEmail === recipientEmail) {
    return Response.json(
      { ok: false, error: "Нельзя передать сайт самому себе. Используйте кнопку «Дублировать»" },
      { status: 400 },
    );
  }

  const recipient = await findAuthUserByEmail(recipientEmail);
  if (!recipient) {
    return Response.json(
      { ok: false, error: "Пользователь с таким email не зарегистрирован в STRIKE" },
      { status: 404 },
    );
  }

  if (recipient.id === ownerUserId) {
    return Response.json(
      { ok: false, error: "Нельзя передать сайт самому себе. Используйте кнопку «Дублировать»" },
      { status: 400 },
    );
  }

  const newSiteId = crypto.randomUUID();
  const supabaseOrigin = safeOrigin(getSupabaseUrl());

  const schemaMediaUrls = collectInternalMediaUrls(
    {
      draft_schema: sourceSite.draft_schema,
      theme_config: sourceSite.theme_config,
      seo_config: sourceSite.seo_config,
      bullets: sourceSite.bullets,
      image_url: sourceSite.image_url ?? null,
    },
    { supabaseOrigin },
  );

  const sourceAssets = await loadSourceMediaAssets(admin, ownerUserId, sourceSite.id, schemaMediaUrls);
  const allMediaUrls = Array.from(
    new Set([
      ...schemaMediaUrls,
      ...sourceAssets
        .map((asset) => asset.public_url)
        .filter((url) => parseInternalStorageUrl(url, supabaseOrigin) !== null),
    ]),
  );

  const copiedObjects: Array<{ bucket: string; path: string }> = [];
  const urlMap: Record<string, string> = {};
  const destPathByOriginalUrl: Record<string, string> = {};

  try {
    for (let index = 0; index < allMediaUrls.length; index += 1) {
      const originalUrl = allMediaUrls[index];
      const parsed = parseInternalStorageUrl(originalUrl, supabaseOrigin);
      if (!parsed) continue;

      const fileName = sanitizeFileName(parsed.path.split("/").pop() || `asset-${index}`);
      const destPath = `${recipient.id}/transferred/${newSiteId}/${index}-${fileName}`;

      const copied = await copyStorageObject(admin, parsed.bucket, parsed.path, destPath);
      if (!copied.ok) {
        await rollbackCopiedObjects(admin, copiedObjects);
        return Response.json(
          { ok: false, error: copied.error || "Не удалось скопировать медиафайлы сайта." },
          { status: 500 },
        );
      }

      copiedObjects.push({ bucket: parsed.bucket, path: destPath });
      destPathByOriginalUrl[originalUrl] = destPath;
      const { data: publicData } = admin.storage.from(parsed.bucket).getPublicUrl(destPath);
      urlMap[originalUrl] = publicData.publicUrl;
    }

    const baseSlug = String(sourceSite.subdomain || sourceSite.slug || sourceSite.title || "site");
    let insertedSite: {
      id: string;
      slug: string;
      subdomain: string | null;
      title: string;
      site_type: string | null;
      created_at: string;
    } | null = null;
    let insertErrorMessage = "Не удалось создать копию сайта.";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const newSlug = await claimUniqueSlug(admin, baseSlug, attempt);
      const payload = buildClonedSitePayload(sourceSite, {
        newSiteId,
        recipientUserId: recipient.id,
        newSlug,
        includeIntegrations,
        urlMap,
      });

      const insertRes = await admin
        .from("landings")
        .insert(payload)
        .select("id, slug, subdomain, title, site_type, created_at")
        .single();

      if (!insertRes.error && insertRes.data) {
        insertedSite = {
          id: String(insertRes.data.id),
          slug: String(insertRes.data.slug ?? newSlug),
          subdomain: typeof insertRes.data.subdomain === "string" ? insertRes.data.subdomain : newSlug,
          title: String(insertRes.data.title ?? sourceSite.title ?? ""),
          site_type: typeof insertRes.data.site_type === "string" ? insertRes.data.site_type : sourceSite.site_type ?? "quiz",
          created_at: String(insertRes.data.created_at ?? new Date().toISOString()),
        };
        break;
      }

      insertErrorMessage = insertRes.error?.message || insertErrorMessage;
      const isUniqueConflict = insertRes.error?.code === "23505" || /duplicate key/i.test(insertErrorMessage);
      if (!isUniqueConflict) break;
    }

    if (!insertedSite) {
      await rollbackCopiedObjects(admin, copiedObjects);
      return Response.json({ ok: false, error: insertErrorMessage }, { status: 500 });
    }

    await cloneRecipientMediaAssets(admin, {
      recipientUserId: recipient.id,
      clonedSiteId: insertedSite.id,
      sourceAssets,
      urlMap,
      destPathByOriginalUrl,
    });

    const senderName = resolveOwnerDisplayName(ownerData.user);
    const createdAt = await recordSiteTransfer(admin, {
      sourceSiteId: sourceSite.id,
      clonedSiteId: insertedSite.id,
      fromUserId: ownerUserId,
      toUserId: recipient.id,
      fromEmail: ownerEmail,
      fromName: senderName,
      toEmail: recipientEmail,
      siteTitle: insertedSite.title,
      siteType: insertedSite.site_type || "quiz",
      includeIntegrations,
    });

    revalidatePath("/funnels");

    return Response.json({
      ok: true,
      clonedSiteId: insertedSite.id,
      slug: insertedSite.slug,
      toEmail: recipientEmail,
      includeIntegrations,
      createdAt: createdAt ?? insertedSite.created_at,
    });
  } catch (error) {
    await rollbackCopiedObjects(admin, copiedObjects);
    console.error("[site-transfer]", error);
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Не удалось передать копию сайта." },
      { status: 500 },
    );
  }
}

async function hasExceededDbRateLimit(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  ownerUserId: string,
): Promise<boolean> {
  const since = new Date(Date.now() - TRANSFER_RATE_WINDOW_MS).toISOString();
  const { count, error } = await admin
    .from("site_transfers")
    .select("id", { count: "exact", head: true })
    .eq("from_user_id", ownerUserId)
    .gte("created_at", since);

  if (error) {
    if (!isMissingSiteTransfersTableError(error)) {
      console.warn("[site-transfer] rate check failed:", error.message);
    }
    return false;
  }

  return (count ?? 0) >= TRANSFER_RATE_LIMIT_PER_HOUR;
}

async function loadOwnedSiteRow(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  siteId: string,
  ownerUserId: string,
): Promise<SourceSiteRow | null> {
  const full = await admin
    .from("landings")
    .select(SITE_SELECT_FULL)
    .eq("id", siteId)
    .eq("user_id", ownerUserId)
    .maybeSingle();

  if (!full.error) {
    return (full.data as SourceSiteRow | null) ?? null;
  }

  if (!/image_url/i.test(full.error.message)) {
    throw new Error(full.error.message);
  }

  const withoutImage = await admin
    .from("landings")
    .select(SITE_SELECT_NO_IMAGE)
    .eq("id", siteId)
    .eq("user_id", ownerUserId)
    .maybeSingle();

  if (withoutImage.error) {
    throw new Error(withoutImage.error.message);
  }

  return (withoutImage.data as SourceSiteRow | null) ?? null;
}

async function findAuthUserByEmail(email: string): Promise<RecipientAuthUser | null> {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return null;

  const response = await fetch(
    `${getSupabaseUrl()}/auth/v1/admin/users?filter=${encodeURIComponent(email)}&page=1&per_page=50`,
    {
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
      },
      cache: "no-store",
    },
  );
  if (!response.ok) return null;

  const payload = (await response.json()) as { users?: Array<{ id?: string; email?: string }> };
  const match = (payload.users ?? []).find(
    (user) => typeof user.id === "string" && typeof user.email === "string" && user.email.trim().toLowerCase() === email,
  );
  if (!match?.id || !match.email) return null;
  return { id: match.id, email: match.email.trim().toLowerCase() };
}

async function loadSourceMediaAssets(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  ownerUserId: string,
  siteId: string,
  schemaUrls: string[],
): Promise<SourceAssetRow[]> {
  const assets = new Map<string, SourceAssetRow>();

  const byFunnel = await admin
    .from("user_media_assets")
    .select("source, media_type, storage_path, public_url, original_name, mime_type, size_bytes, prompt")
    .eq("user_id", ownerUserId)
    .eq("funnel_id", siteId);

  if (byFunnel.error) {
    if (isMissingMediaLibraryTableError(byFunnel.error)) return [];
    console.warn("[site-transfer] media assets query:", byFunnel.error.message);
    return [];
  }

  for (const row of byFunnel.data ?? []) {
    const item = row as SourceAssetRow;
    if (item.public_url) assets.set(item.public_url, item);
  }

  if (schemaUrls.length > 0) {
    const byUrls = await admin
      .from("user_media_assets")
      .select("source, media_type, storage_path, public_url, original_name, mime_type, size_bytes, prompt")
      .eq("user_id", ownerUserId)
      .in("public_url", schemaUrls.slice(0, 100));

    if (!byUrls.error) {
      for (const row of byUrls.data ?? []) {
        const item = row as SourceAssetRow;
        if (item.public_url && !assets.has(item.public_url)) {
          assets.set(item.public_url, item);
        }
      }
    }
  }

  return Array.from(assets.values());
}

async function copyStorageObject(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  bucket: string,
  sourcePath: string,
  destPath: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const directCopy = await admin.storage.from(bucket).copy(sourcePath, destPath);
  if (!directCopy.error) {
    return { ok: true };
  }

  const downloaded = await admin.storage.from(bucket).download(sourcePath);
  if (downloaded.error || !downloaded.data) {
    return { ok: false, error: downloaded.error?.message || directCopy.error.message };
  }

  const arrayBuffer = await downloaded.data.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const contentType = downloaded.data.type || undefined;

  const uploaded = await admin.storage.from(bucket).upload(destPath, buffer, {
    contentType,
    upsert: false,
  });

  if (uploaded.error) {
    return { ok: false, error: uploaded.error.message };
  }
  return { ok: true };
}

async function rollbackCopiedObjects(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  copiedObjects: Array<{ bucket: string; path: string }>,
) {
  if (copiedObjects.length === 0) return;
  const byBucket = new Map<string, string[]>();
  for (const item of copiedObjects) {
    const list = byBucket.get(item.bucket) ?? [];
    list.push(item.path);
    byBucket.set(item.bucket, list);
  }
  for (const [bucket, paths] of byBucket.entries()) {
    await admin.storage.from(bucket).remove(paths).catch(() => undefined);
  }
}

async function claimUniqueSlug(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  rawBase: string,
  attemptSeed = 0,
): Promise<string> {
  const base = compactSubdomain(rawBase);

  for (let index = attemptSeed; index < attemptSeed + 10; index += 1) {
    const suffix = index === 0 ? "-copy" : `-copy-${index + 1}`;
    const maxPrefix = Math.max(3, 40 - suffix.length);
    const candidate = `${base.slice(0, maxPrefix).replace(/-+$/g, "")}${suffix}`;
    const check = normalizeSubdomain(candidate);
    if (!check.ok) continue;

    if (await isSlugAvailable(admin, check.slug)) {
      return check.slug;
    }
  }

  const randomPart = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const fallbackRaw = `${base.slice(0, 28).replace(/-+$/g, "")}-${randomPart}`;
  const fallback = normalizeSubdomain(fallbackRaw);
  return fallback.ok ? fallback.slug : `site-${randomPart}`;
}

async function isSlugAvailable(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  slug: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("landings")
    .select("id")
    .or(`slug.eq.${slug},subdomain.eq.${slug}`)
    .limit(1);

  if (error) {
    throw new Error(error.message);
  }
  return !data || data.length === 0;
}

async function cloneRecipientMediaAssets(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  input: {
    recipientUserId: string;
    clonedSiteId: string;
    sourceAssets: SourceAssetRow[];
    urlMap: Record<string, string>;
    destPathByOriginalUrl: Record<string, string>;
  },
) {
  const rows = input.sourceAssets
    .filter((asset) => Boolean(input.urlMap[asset.public_url] && input.destPathByOriginalUrl[asset.public_url]))
    .map((asset) => ({
      user_id: input.recipientUserId,
      source: asset.source === "ai" ? "ai" : "upload",
      media_type: asset.media_type === "video" ? "video" : "image",
      storage_path: input.destPathByOriginalUrl[asset.public_url],
      public_url: input.urlMap[asset.public_url],
      original_name: asset.original_name,
      mime_type: asset.mime_type,
      size_bytes: asset.size_bytes,
      prompt: asset.prompt,
      funnel_id: input.clonedSiteId,
    }));

  if (rows.length === 0) return;

  const { error } = await admin.from("user_media_assets").insert(rows);
  if (error && !isMissingMediaLibraryTableError(error)) {
    console.warn("[site-transfer] clone user_media_assets:", error.message);
  }
}

async function recordSiteTransfer(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  input: {
    sourceSiteId: string;
    clonedSiteId: string;
    fromUserId: string;
    toUserId: string;
    fromEmail: string | null;
    fromName: string | null;
    toEmail: string;
    siteTitle: string;
    siteType: string;
    includeIntegrations: boolean;
  },
): Promise<string | null> {
  const { data, error } = await admin
    .from("site_transfers")
    .insert({
      source_site_id: input.sourceSiteId,
      cloned_site_id: input.clonedSiteId,
      from_user_id: input.fromUserId,
      to_user_id: input.toUserId,
      from_email: input.fromEmail,
      from_name: input.fromName,
      to_email: input.toEmail,
      site_title: input.siteTitle,
      site_type: input.siteType,
      include_integrations: input.includeIntegrations,
    })
    .select("created_at")
    .single();

  if (error) {
    if (!isMissingSiteTransfersTableError(error)) {
      console.warn("[site-transfer] audit insert:", error.message);
    }
    return null;
  }

  return typeof data?.created_at === "string" ? data.created_at : null;
}

function resolveOwnerDisplayName(user: { email?: string; user_metadata?: Record<string, unknown> } | null): string | null {
  if (!user) return null;
  const meta = user.user_metadata ?? {};
  const fullName = typeof meta.full_name === "string" ? meta.full_name.trim() : "";
  if (fullName) return fullName;
  const name = typeof meta.name === "string" ? meta.name.trim() : "";
  if (name) return name;
  return typeof user.email === "string" && user.email.trim() ? user.email.trim() : null;
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 80) || "file";
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}
