import { randomUUID } from "node:crypto";

import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { decryptSecret } from "@/lib/crypto-secrets";
import {
  extractClientIpFromHeaders,
  isMissingMetaCapiColumnError,
  normalizeMetaCapiStoredConfig,
  sanitizeTestEventCode,
} from "@/lib/meta/capi";
import { sendMetaCapiEvent } from "@/lib/meta/capi-server";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { getPublicSiteUrl } from "@/lib/sites/public-url";
import { parseAnalytics } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return Response.json({ error: "Некорректный ID сайта." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const body = (await request.json().catch(() => null)) as {
    pixelId?: string;
    accessToken?: string;
    testEventCode?: string;
  } | null;

  const admin = createSupabaseAdminClient();
  const userId = gate.access.userId;

  const siteRes = await admin
    .from("landings")
    .select("id, user_id, title, slug, subdomain, custom_domain, analytics_config, meta_capi_config")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (siteRes.error) {
    if (isMissingMetaCapiColumnError(siteRes.error.message)) {
      return Response.json(
        {
          ok: false,
          errorMessage: "Примените SQL-миграцию 20261244_meta_capi_web_and_attribution.sql.",
          migrationRequired: true,
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json({ ok: false, errorMessage: siteRes.error.message }, { status: 500, headers: NO_STORE_HEADERS });
  }

  if (!siteRes.data) {
    return Response.json({ ok: false, errorMessage: "Сайт не найден." }, { status: 404, headers: NO_STORE_HEADERS });
  }

  const row = siteRes.data as Record<string, unknown>;
  const stored = normalizeMetaCapiStoredConfig(row.meta_capi_config);
  const analytics = parseAnalytics(row.analytics_config);

  const pixelId = sanitizeMetaPixelId(body?.pixelId) || sanitizeMetaPixelId(analytics.metaPixelId);
  if (!pixelId) {
    return Response.json(
      { ok: false, errorMessage: "Укажите корректный Meta Pixel ID перед тестовой отправкой." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let accessToken = typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
  if (!accessToken) {
    if (!stored.tokenEncrypted) {
      return Response.json(
        { ok: false, errorMessage: "Введите или сохраните Access Token перед тестовой отправкой." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    try {
      accessToken = decryptSecret(stored.tokenEncrypted);
    } catch {
      return Response.json(
        { ok: false, errorMessage: "Не удалось расшифровать сохранённый токен. Введите его заново." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  const testEventCode =
    body?.testEventCode !== undefined
      ? sanitizeTestEventCode(body.testEventCode)
      : stored.testEventCode;

  const customDomain = typeof row.custom_domain === "string" ? row.custom_domain.trim() : "";
  const subdomain = typeof row.subdomain === "string" ? row.subdomain.trim() : "";
  const slug = typeof row.slug === "string" ? row.slug.trim() : "";
  const origin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return "https://www.strikeplatform.io";
    }
  })();

  const eventSourceUrl = customDomain
    ? `https://${customDomain}`
    : subdomain
      ? getPublicSiteUrl(subdomain)
      : slug
        ? `${origin}/l/${slug}`
        : origin;

  const siteTitle = typeof row.title === "string" && row.title.trim() ? row.title.trim() : "Site";
  const clientIp = extractClientIpFromHeaders(request.headers);
  const clientUserAgent = request.headers.get("user-agent")?.slice(0, 512) ?? null;

  const result = await sendMetaCapiEvent({
    userId,
    landingId: id,
    pixelId,
    accessToken,
    testEventCode: testEventCode || undefined,
    eventName: "Lead",
    eventId: randomUUID(),
    eventSourceUrl,
    contact: {
      email: "capi-test@strikeplatform.io",
      phone: "+15550100001",
      name: "Strike Test",
      externalId: `test-${id}`,
    },
    attribution: {
      clientIp,
      clientUserAgent,
      eventSourceUrl,
      pixelId,
    },
    customData: {
      content_name: `${siteTitle} (Test)`,
    },
    isTest: true,
  });

  return Response.json(
    {
      ok: result.ok,
      httpStatus: result.httpStatus,
      eventsReceived: result.eventsReceived,
      fbtraceId: result.fbtraceId,
      matchKeys: result.matchKeys,
      errorMessage: result.errorMessage,
      eventId: result.eventId,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
