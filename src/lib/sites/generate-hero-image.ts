import "server-only";

import { FLUX_HERO_MODEL, generateFluxPhotograph } from "@/lib/generate-creatives";
import { getOpenAI } from "@/lib/openai";
import {
  finalizeFluxCardPrompt,
  finalizeFluxHeroPrompt,
  layoutFramingCue,
  themeLightingCue,
} from "@/lib/sites/image-prompts";
import type { StartLayout, ThemePreset } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export { finalizeFluxCardPrompt, finalizeFluxHeroPrompt } from "@/lib/sites/image-prompts";

const BUCKET = "site-assets";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type HeroFile = { bytes: Buffer; contentType: string };
export type SiteImageFolder = "hero_media" | "card_images" | "landing_media";
export type StoredSiteImage = {
  url: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
};

/** Составляет детальный англоязычный промпт для Flux по брифу пользователя (когда нет готового imagePrompt от LLM). */
export async function composeHeroImagePrompt(input: {
  nichePrompt: string;
  theme: ThemePreset;
  layout: StartLayout;
  wish?: string;
}): Promise<string> {
  const wish = input.wish?.trim().slice(0, 200);
  const lighting = themeLightingCue(input.theme);
  const framing = layoutFramingCue(input.layout);

  if (process.env.OPENAI_API_KEY?.trim()) {
    try {
      const completion = await getOpenAI().chat.completions.create({
        model: "gpt-4o-mini",
        temperature: 0.4,
        max_tokens: 150,
        messages: [
          {
            role: "system",
            content:
              "Write one concise, photorealistic English prompt (max 55 words) for FLUX image generation representing the exact niche, location, and subject from the brief. If 'Visual wish' is provided, prioritize it strictly. Describe real architecture, interior, equipment, or product cleanly—NEVER use people's faces unless essential, NEVER include text, signs, numbers, or logos. Return ONLY the English prompt string.",
          },
          {
            role: "user",
            content: `Brief: ${input.nichePrompt.slice(0, 400)}${wish ? `\nVisual wish: ${wish}` : ""}\nLighting mood: ${lighting}\nFraming: ${framing}`,
          },
        ],
      });
      const text = completion.choices[0]?.message?.content?.trim();
      if (text && text.length >= 12) {
        return finalizeFluxHeroPrompt(text, input.theme, input.layout);
      }
    } catch (error) {
      console.error("[composeHeroImagePrompt]", error instanceof Error ? error.message : error);
    }
  }

  const fallbackSubject = wish
    ? `Authentic editorial photograph depicting: ${wish}`
    : `Authentic editorial photograph specifically depicting the exact subject of: ${input.nichePrompt.slice(0, 180)}`;
  return finalizeFluxHeroPrompt(`${fallbackSubject}. ${framing} ${lighting}`, input.theme, input.layout);
}

async function downloadImageFile(remoteUrl: string, timeoutMs = 60_000): Promise<HeroFile | null> {
  const response = await fetch(remoteUrl, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: "image/*" },
  });
  if (!response.ok) throw new Error(`hero download ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 32) return null;
  const header = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const contentType = header.startsWith("image/") ? header : "image/webp";
  return { bytes, contentType };
}

export async function prepareHeroImage(input: {
  nichePrompt: string;
  theme: ThemePreset;
  layout: StartLayout;
  wish?: string;
  imagePrompt?: string;
}): Promise<HeroFile | null> {
  if (!process.env.REPLICATE_API_TOKEN?.trim()) return null;
  try {
    const fluxPrompt = input.imagePrompt?.trim()
      ? finalizeFluxHeroPrompt(input.imagePrompt, input.theme, input.layout)
      : await composeHeroImagePrompt(input);
    const remote = await generateFluxPhotograph(fluxPrompt, "16:9", 0, FLUX_HERO_MODEL);
    return await downloadImageFile(remote, 60_000);
  } catch (error) {
    console.error("[generate-hero-image]", error instanceof Error ? error.message : error);
    throw heroFailure(error);
  }
}

export async function prepareCardImage(
  imagePrompt: string,
  aspectRatio: "4:3" | "16:9" = "4:3",
): Promise<HeroFile | null> {
  if (!process.env.REPLICATE_API_TOKEN?.trim()) return null;
  if (!imagePrompt.trim()) return null;
  try {
    const fluxPrompt = finalizeFluxCardPrompt(imagePrompt);
    const remote = await generateFluxPhotograph(fluxPrompt, aspectRatio, 0, FLUX_HERO_MODEL);
    return await downloadImageFile(remote, 45_000);
  } catch (error) {
    console.error("[generate-card-image]", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function storeSiteImageWithMeta(
  userId: string,
  siteId: string,
  folder: SiteImageFolder,
  file: HeroFile,
  filePrefix = "asset",
): Promise<StoredSiteImage | null> {
  if (!UUID.test(userId) || !UUID.test(siteId)) return null;
  try {
    const admin = createSupabaseAdminClient();
    const existing = await admin.storage.getBucket(BUCKET);
    if (!existing.data) {
      const created = await admin.storage.createBucket(BUCKET, { public: true, fileSizeLimit: 25 * 1024 * 1024 });
      if (created.error && !/already exists|duplicate/i.test(created.error.message)) return null;
    }
    const extension = file.contentType.includes("png") ? "png" : file.contentType.includes("jpeg") ? "jpg" : "webp";
    const safePrefix = filePrefix.replace(/[^a-z0-9_-]/gi, "").slice(0, 32) || "asset";
    const path = `${userId}/${siteId}/${folder}/${Date.now()}-${safePrefix}.${extension}`;
    const upload = await admin.storage.from(BUCKET).upload(path, file.bytes, {
      contentType: file.contentType,
      cacheControl: "31536000",
      upsert: false,
    });
    if (upload.error) {
      console.error("[generate-hero-image] upload", upload.error.message);
      return null;
    }
    const { data } = admin.storage.from(BUCKET).getPublicUrl(path);
    if (!data.publicUrl) return null;
    return {
      url: data.publicUrl,
      storagePath: path,
      mimeType: file.contentType,
      sizeBytes: file.bytes.length,
    };
  } catch (error) {
    console.error("[generate-hero-image] store", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function storeSiteImage(
  userId: string,
  siteId: string,
  folder: SiteImageFolder,
  file: HeroFile,
  filePrefix = "asset",
): Promise<string | null> {
  const stored = await storeSiteImageWithMeta(userId, siteId, folder, file, filePrefix);
  return stored?.url ?? null;
}

export async function storeHeroImageWithMeta(
  userId: string,
  siteId: string,
  file: HeroFile,
): Promise<StoredSiteImage | null> {
  return storeSiteImageWithMeta(userId, siteId, "hero_media", file, "hero");
}

export async function storeHeroImage(userId: string, siteId: string, file: HeroFile): Promise<string | null> {
  return storeSiteImage(userId, siteId, "hero_media", file, "hero");
}

/** Ждёт картинку не дольше timeoutMs. Ошибка уходит на кнопку текстом, квиз из-за фона не падает. */
export async function generateHeroImageWithMeta(input: {
  userId: string;
  siteId: string;
  nichePrompt: string;
  theme: ThemePreset;
  layout: StartLayout;
  wish?: string;
  imagePrompt?: string;
  timeoutMs?: number;
  prepared?: Promise<HeroFile | null>;
}): Promise<StoredSiteImage> {
  const timeoutMs = input.timeoutMs ?? 170_000;
  const prepared = input.prepared ?? prepareHeroImage(input);
  const file = await Promise.race([
    prepared,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
  if (!file) throw new Error("Фон не успел сгенерироваться. Нажмите ещё раз.");
  const stored = await storeHeroImageWithMeta(input.userId, input.siteId, file);
  if (!stored) throw new Error("Не удалось сохранить фон.");
  return stored;
}

/** Ждёт картинку не дольше timeoutMs. Ошибка уходит на кнопку текстом, квиз из-за фона не падает. */
export async function generateHeroImage(input: {
  userId: string;
  siteId: string;
  nichePrompt: string;
  theme: ThemePreset;
  layout: StartLayout;
  wish?: string;
  imagePrompt?: string;
  timeoutMs?: number;
  prepared?: Promise<HeroFile | null>;
}): Promise<string | null> {
  const stored = await generateHeroImageWithMeta(input);
  return stored.url;
}

function heroFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/429|throttl|rate limit/i.test(message)) return new Error("Сервис картинок занят. Подождите полминуты и нажмите ещё раз.");
  if (/timeout|aborted|download/i.test(message)) return new Error("Фон не успел скачаться. Нажмите ещё раз.");
  return new Error("Не удалось сгенерировать фон. Попробуйте ещё раз.");
}
