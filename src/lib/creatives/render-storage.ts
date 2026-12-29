import "server-only";

import { creativeRowImages, updateCreativeRenderedUrl } from "@/lib/ad-creatives";
import { parseAdStrategy } from "@/lib/ad-strategy";
import { CREATIVES_BUCKET } from "@/lib/creative-storage";
import { renderCreativeToPngBuffer } from "@/lib/creatives/server-render";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidRenderedUrl(url: unknown): url is string {
  return (
    typeof url === "string" &&
    /^https?:\/\//i.test(url.trim()) &&
    url.includes(`/storage/v1/object/public/${CREATIVES_BUCKET}/`)
  );
}

let bucketReady: Promise<void> | null = null;

async function ensureCreativesBucketExists(): Promise<void> {
  if (bucketReady) return bucketReady;
  bucketReady = (async () => {
    const supabase = createSupabaseAdminClient();
    const existing = await supabase.storage.getBucket(CREATIVES_BUCKET);
    if (existing.data) return;
    const created = await supabase.storage.createBucket(CREATIVES_BUCKET, {
      public: true,
      fileSizeLimit: "20MB",
    });
    if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
      console.error("[render-storage] createBucket", created.error.message);
    }
  })().catch((err) => {
    bucketReady = null;
    throw err;
  });
  return bucketReady;
}

export async function uploadRenderedCreativePng(
  creativeId: string,
  pngBuffer: Buffer,
): Promise<string> {
  const safeId = UUID_RE.test(creativeId.trim()) ? creativeId.trim() : creativeId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeId) throw new Error("Invalid creativeId for rendered PNG upload.");

  await ensureCreativesBucketExists();
  const supabase = createSupabaseAdminClient();
  const path = `rendered/${safeId}.png`;

  const upload = await supabase.storage.from(CREATIVES_BUCKET).upload(path, pngBuffer, {
    contentType: "image/png",
    cacheControl: "31536000",
    upsert: true,
  });
  if (upload.error) {
    throw new Error(`Failed to upload rendered PNG: ${upload.error.message}`);
  }

  const { data } = supabase.storage.from(CREATIVES_BUCKET).getPublicUrl(path);
  if (!data.publicUrl) {
    throw new Error("Supabase Storage did not return a public URL for rendered PNG.");
  }
  return data.publicUrl;
}

/**
 * Returns the persistent PNG URL of a creative, lazily rendering and caching
 * it in Supabase Storage (`ad_creatives.rendered_image_url`) if missing.
 */
export async function ensureCreativeRenderedUrl(input: {
  creativeId: string;
  userId: string;
}): Promise<{ renderedUrl: string; newlyRendered: boolean }> {
  const supabase = createSupabaseAdminClient();

  let rowResult = await supabase
    .from("ad_creatives")
    .select(
      "id, project_id, image_url, image_urls, headline, body_text, style_id, texts, accent_color, aspect_ratio, rendered_image_url",
    )
    .eq("id", input.creativeId)
    .is("deleted_at", null)
    .maybeSingle();

  if (rowResult.error && /rendered_image_url/i.test(rowResult.error.message)) {
    rowResult = (await supabase
      .from("ad_creatives")
      .select(
        "id, project_id, image_url, image_urls, headline, body_text, style_id, texts, accent_color, aspect_ratio",
      )
      .eq("id", input.creativeId)
      .is("deleted_at", null)
      .maybeSingle()) as unknown as typeof rowResult;
  }

  if (rowResult.error) throw new Error(rowResult.error.message);
  if (!rowResult.data) throw new Error("Креатив не найден.");

  const row = rowResult.data as Record<string, unknown>;
  const projectId = typeof row.project_id === "string" ? row.project_id : "";

  const projectResult = await supabase
    .from("ad_projects")
    .select("id, user_id, strategy_data, font_style, accent_color")
    .eq("id", projectId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (projectResult.error) throw new Error(projectResult.error.message);
  if (!projectResult.data) throw new Error("Нет доступа к креативу.");

  if (isValidRenderedUrl(row.rendered_image_url)) {
    return { renderedUrl: row.rendered_image_url.trim(), newlyRendered: false };
  }

  const strategy = parseAdStrategy(projectResult.data.strategy_data);
  const textsRaw = row.texts && typeof row.texts === "object" ? (row.texts as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  const imageUrls = creativeRowImages({
    id: String(row.id),
    project_id: projectId,
    generation_id: null,
    image_url: str(row.image_url),
    image_urls: Array.isArray(row.image_urls)
      ? row.image_urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      : [],
    headline: str(row.headline) || null,
    body_text: str(row.body_text) || null,
    style_id: str(row.style_id) || null,
    texts: null,
    accent_color: str(row.accent_color) || null,
    aspect_ratio: row.aspect_ratio === "9:16" ? "9:16" : "4:5",
    sort_index: 0,
    created_at: null,
    deleted_at: null,
  });

  const strategyBenefits = (strategy?.creatives.benefits ?? []).filter((b) => b.trim().length > 0);
  const strategyAnti = (strategy?.creatives.anti_benefits ?? []).filter((b) => b.trim().length > 0);
  const singleBenefit = str(textsRaw.benefit);

  const pngBuffer = await renderCreativeToPngBuffer({
    styleId: str(row.style_id) || null,
    format: row.aspect_ratio === "9:16" ? "9:16" : "4:5",
    accentColor: str(row.accent_color) || str(projectResult.data.accent_color) || null,
    fontStyle: str(projectResult.data.font_style) || null,
    texts: {
      headline: str(textsRaw.headline) || str(row.headline) || "STRIKE",
      subheadline: str(textsRaw.subheadline) || str(row.body_text) || null,
      bullets: strategyBenefits.length > 0 ? strategyBenefits.slice(0, 4) : singleBenefit ? [singleBenefit] : [],
      antiBullets: strategyAnti.slice(0, 4),
      badge: str(textsRaw.badge) || null,
      cta: str(textsRaw.cta) || null,
      region: strategy?.strategy.region ?? null,
    },
    imageUrl: imageUrls[0] ?? str(row.image_url),
    imageUrls,
  });

  const renderedUrl = await uploadRenderedCreativePng(input.creativeId, pngBuffer);
  const updateRes = await updateCreativeRenderedUrl(supabase, input.creativeId, renderedUrl);
  if (!updateRes.ok && !updateRes.columnMissing) {
    console.error("[ensureCreativeRenderedUrl] update failed", updateRes.error);
  }

  return { renderedUrl, newlyRendered: true };
}
