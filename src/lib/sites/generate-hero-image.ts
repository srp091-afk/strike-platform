import "server-only";

import { FLUX_HERO_MODEL, generateFluxPhotograph } from "@/lib/generate-creatives";
import type { StartLayout, ThemePreset } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const BUCKET = "site-assets";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type HeroFile = { bytes: Buffer; contentType: string };

export async function prepareHeroImage(input: {
  nichePrompt: string;
  theme: ThemePreset;
  layout: StartLayout;
  wish?: string;
}): Promise<HeroFile | null> {
  if (!process.env.REPLICATE_API_TOKEN?.trim()) return null;
  try {
    const remote = await generateFluxPhotograph(heroPrompt(input), "16:9", 0, FLUX_HERO_MODEL);
    const response = await fetch(remote, {
      signal: AbortSignal.timeout(60_000),
      headers: { Accept: "image/*" },
    });
    if (!response.ok) throw new Error(`hero download ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 32) return null;
    const header = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const contentType = header.startsWith("image/") ? header : "image/webp";
    return { bytes, contentType };
  } catch (error) {
    console.error("[generate-hero-image]", error instanceof Error ? error.message : error);
    throw heroFailure(error);
  }
}

export async function storeHeroImage(userId: string, siteId: string, file: HeroFile): Promise<string | null> {
  if (!UUID.test(userId) || !UUID.test(siteId)) return null;
  try {
    const admin = createSupabaseAdminClient();
    const existing = await admin.storage.getBucket(BUCKET);
    if (!existing.data) {
      const created = await admin.storage.createBucket(BUCKET, { public: true, fileSizeLimit: 25 * 1024 * 1024 });
      if (created.error && !/already exists|duplicate/i.test(created.error.message)) return null;
    }
    const extension = file.contentType.includes("png") ? "png" : file.contentType.includes("jpeg") ? "jpg" : "webp";
    const path = `${userId}/${siteId}/hero_media/${Date.now()}-hero.${extension}`;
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
    return data.publicUrl || null;
  } catch (error) {
    console.error("[generate-hero-image] store", error instanceof Error ? error.message : error);
    return null;
  }
}

/** Ждёт картинку не дольше timeoutMs. Ошибка уходит на кнопку текстом, квиз из-за фона не падает. */
export async function generateHeroImage(input: {
  userId: string;
  siteId: string;
  nichePrompt: string;
  theme: ThemePreset;
  layout: StartLayout;
  wish?: string;
  timeoutMs?: number;
  prepared?: Promise<HeroFile | null>;
}): Promise<string | null> {
  const timeoutMs = input.timeoutMs ?? 170_000;
  const prepared = input.prepared ?? prepareHeroImage(input);
  const file = await Promise.race([
    prepared,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
  if (!file) throw new Error("Фон не успел сгенерироваться. Нажмите ещё раз.");
  const url = await storeHeroImage(input.userId, input.siteId, file);
  if (!url) throw new Error("Не удалось сохранить фон.");
  return url;
}

function heroFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/429|throttl|rate limit/i.test(message)) return new Error("Сервис картинок занят. Подождите полминуты и нажмите ещё раз.");
  if (/timeout|aborted|download/i.test(message)) return new Error("Фон не успел скачаться. Нажмите ещё раз.");
  return new Error("Не удалось сгенерировать фон. Попробуйте ещё раз.");
}

function heroPrompt(input: { nichePrompt: string; theme: ThemePreset; layout: StartLayout; wish?: string }) {
  const wish = input.wish?.trim().slice(0, 140);
  const scene = wish ? `Photograph only this: ${wish}.` : sceneFor(input.nichePrompt);
  const light = input.theme === "light_minimal"
    ? "Bright daylight."
    : input.theme === "editorial_warm"
      ? "Warm daylight."
      : "Soft low light.";
  const frame = input.layout === "cinematic_hero" || input.layout === "spotlight_center"
    ? "Wide photo, empty space on the left, subject on the right."
    : "One subject, generous empty space.";
  return `${scene} ${frame} ${light} No text, no logos, no watermark.`;
}

function sceneFor(prompt: string) {
  const text = prompt.toLowerCase();
  if (/стомат|имплант|винир|брекет|ортодонт|зуб/.test(text)) {
    return "Premium dental treatment room, one modern dental chair, soft daylight, no people.";
  }
  if (/клиник|медицин|врач|лечен/.test(text)) {
    return "Premium medical consultation room, one examination chair, soft daylight, no people.";
  }
  if (/ремонт|ванн|интерьер|отделк|кухн|строител/.test(text)) {
    return "Minimal designer apartment interior, precise joinery, quiet materials.";
  }
  if (/недвиж|вилл|квартир|апартамент|бали|дуба|дом\b/.test(text)) {
    return "Premium contemporary villa of stone and glass, quiet daylight.";
  }
  if (/авто|машин|пригон/.test(text)) {
    return "A single premium car in a quiet concrete gallery, soft side light.";
  }
  if (/маркет|b2b|агентств|аудит|реклам|лид|заявк|консалт|продаж/.test(text)) {
    return "Modern glass office, tall windows, empty desk, soft daylight.";
  }
  return "One clear premium subject matched to the brief, quiet daylight.";
}
