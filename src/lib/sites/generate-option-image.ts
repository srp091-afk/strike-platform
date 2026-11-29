import "server-only";

import { FLUX_HERO_MODEL, generateFluxPhotograph } from "@/lib/generate-creatives";
import { getOpenAI } from "@/lib/openai";
import type { ThemePreset } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const BUCKET = "site-assets";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function generateOptionImage(input: {
  userId: string;
  siteId: string;
  siteTitle: string;
  nicheHint?: string;
  questionTitle: string;
  optionLabel: string;
  theme: ThemePreset;
}): Promise<string> {
  if (!UUID.test(input.userId) || !UUID.test(input.siteId)) throw new Error("Квиз не найден.");
  const remote = await generateFluxPhotograph(await optionPrompt(input), "4:3", 0, FLUX_HERO_MODEL);
  const response = await fetch(remote, { signal: AbortSignal.timeout(60_000), headers: { Accept: "image/*" } });
  if (!response.ok) throw new Error("Фото не успело скачаться. Нажмите ещё раз.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 32) throw new Error("Не удалось сгенерировать фото. Попробуйте ещё раз.");
  const header = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const contentType = header.startsWith("image/") ? header : "image/webp";
  const url = await storeOptionImage(input.userId, input.siteId, bytes, contentType);
  if (!url) throw new Error("Не удалось сохранить фото.");
  return url;
}

async function optionPrompt(input: {
  siteTitle: string;
  nicheHint?: string;
  questionTitle: string;
  optionLabel: string;
  theme: ThemePreset;
}) {
  const light = input.theme === "light_minimal"
    ? "clean daylight, bright airy minimalism"
    : input.theme === "editorial_warm"
      ? "warm natural light"
      : "deep premium studio light";
  const site = clip(input.siteTitle, 80);
  const niche = clip(input.nicheHint ?? "", 160);
  const question = clip(input.questionTitle, 120);
  const option = clip(input.optionLabel, 80);
  const brief = `Site: ${site}. Niche: ${niche || site}. Question: ${question}. Answer option to photograph: ${option}. Lighting: ${light}.`;
  const generated = await translatePrompt(brief);
  const subject = generated || `Photorealistic editorial photo of ${option} for ${site}, in the context of ${question}. ${light}.`;
  return `${subject} Clean minimal composition, single clear subject, no text, no letters, no logos, no watermarks, no split screen.`;
}

async function translatePrompt(brief: string) {
  if (!process.env.OPENAI_API_KEY?.trim()) return "";
  try {
    const completion = await getOpenAI().chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.3,
      max_tokens: 90,
      messages: [
        {
          role: "system",
          content: "Write one English photography prompt, 35 words or fewer. Name one physical subject that illustrates the answer option inside the site's niche. Put lighting at the end. No captions, no quotes, no list.",
        },
        { role: "user", content: brief },
      ],
    });
    return (completion.choices[0]?.message?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 420);
  } catch (error) {
    console.error("[generate-option-image] prompt", error instanceof Error ? error.message : error);
    return "";
  }
}

async function storeOptionImage(userId: string, siteId: string, bytes: Buffer, contentType: string) {
  try {
    const admin = createSupabaseAdminClient();
    const existing = await admin.storage.getBucket(BUCKET);
    if (!existing.data) {
      const created = await admin.storage.createBucket(BUCKET, { public: true, fileSizeLimit: 25 * 1024 * 1024 });
      if (created.error && !/already exists|duplicate/i.test(created.error.message)) return null;
    }
    const extension = contentType.includes("png") ? "png" : contentType.includes("jpeg") ? "jpg" : "webp";
    const path = `${userId}/${siteId}/option_image/${Date.now()}-option.${extension}`;
    const upload = await admin.storage.from(BUCKET).upload(path, bytes, {
      contentType,
      cacheControl: "31536000",
      upsert: false,
    });
    if (upload.error) {
      console.error("[generate-option-image] upload", upload.error.message);
      return null;
    }
    const { data } = admin.storage.from(BUCKET).getPublicUrl(path);
    return data.publicUrl || null;
  } catch (error) {
    console.error("[generate-option-image] store", error instanceof Error ? error.message : error);
    return null;
  }
}

function clip(value: string, max: number) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}
