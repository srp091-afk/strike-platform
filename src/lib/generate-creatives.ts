import "server-only";

import { randomUUID } from "crypto";
import Replicate from "replicate";

import { accentColorForPrompt, DEFAULT_ACCENT_COLOR, resolveAccentHex } from "@/lib/accent-color";
import type { AdCreative, AdCreativeTexts, AdFormattedBrief, AdStrategy } from "@/lib/ad-types";
import { limitBadgeWords } from "@/lib/badge-copy";
import { creativePlaceholderSize, DEFAULT_CREATIVE_FORMAT, resolveCreativeFormat } from "@/lib/creative-format";
import type { CreativeFormat } from "@/types/creatives";
import { persistCreativeImage } from "@/lib/creative-storage";
import { getOpenAI } from "@/lib/openai";
import {
  isDualImageStyle,
  isEditorialBlockStyle,
  isPremiumDarkStyle,
  isSideFadeStyle,
  isSplitActionStyle,
  isSplitVsStyle,
  resolveStudioStyleKey,
  studioStyleNumericId,
  studioStyles,
  templateIdForStyleKey,
  type CreativeLanguage,
  type StudioStyleKey,
} from "@/lib/studio-styles";

function fallbackImage(format: CreativeFormat): string {
  return `https://placehold.co/${creativePlaceholderSize(format)}/0A0A0A/EDED2D?text=Image+Generation+Failed`;
}

const replicate = new Replicate({
  auth: process.env.REPLICATE_API_TOKEN,
});

const languageLabels: Record<CreativeLanguage, string> = {
  ru: "Russian",
  en: "English",
  de: "German",
  sk: "Slovak",
  es: "Spanish",
};

const FLUX_MODEL = "black-forest-labs/flux-dev";
export const FLUX_HERO_MODEL = "black-forest-labs/flux-schnell";

// Short on purpose: Flux CLIP truncates prompts at 77 tokens, so a long
// prefix pushes the subject/condition tail out of the prompt entirely.
const FLUX_NO_TEXT_PREFIX = "No text, no letters, no words in the image. Pure photography only. ";

export async function generateImage(
  prompt: string,
  format: CreativeFormat = DEFAULT_CREATIVE_FORMAT,
  seed?: number,
): Promise<string> {
  return generateImageWithFlux(prompt, format, seed);
}

export async function generateImageWithFlux(
  prompt: string,
  format: CreativeFormat = DEFAULT_CREATIVE_FORMAT,
  seed?: number,
  attempt = 0,
): Promise<string> {
  try {
    if (!process.env.REPLICATE_API_TOKEN?.trim()) {
      throw new Error("REPLICATE_API_TOKEN is not set");
    }

    const safePrompt = prompt.startsWith("No text,") ? prompt : `${FLUX_NO_TEXT_PREFIX}${prompt}`;

    // Official flux-dev schema: prompt, aspect_ratio, output_format, output_quality, …
    // https://replicate.com/black-forest-labs/flux-dev/api
    const input = {
      prompt: safePrompt,
      // Feed 4:5 (1856×2304 class) or stories 9:16 (1080×1920 class).
      aspect_ratio: format,
      output_format: "webp" as const,
      output_quality: 90,
      num_outputs: 1,
      // Paired split frames pass ONE shared seed to lock composition/framing;
      // everyone else gets an explicit random seed so variants never collide.
      seed: seed ?? Math.floor(Math.random() * 2_147_483_647),
    };

    console.log("[generateImageWithFlux] request", {
      model: FLUX_MODEL,
      input,
      authPrefix: process.env.REPLICATE_API_TOKEN.slice(0, 5),
    });

    // Do NOT use replicate.run() in block mode here: replicate@1.4.0 treats any
    // status !== "starting" as done, so a Prefer:wait timeout with
    // status:"processing" + output:null returns null without throwing.
    let prediction = await replicate.predictions.create({
      model: FLUX_MODEL,
      input,
    });

    console.log("[generateImageWithFlux] initial prediction", summarizePrediction(prediction));

    if (!isTerminalStatus(prediction.status)) {
      prediction = await replicate.wait(prediction, { interval: 1000 });
      console.log("[generateImageWithFlux] after wait", summarizePrediction(prediction));
    }

    if (prediction.status === "failed") {
      throw new Error(`Prediction failed: ${stringifyUnknown(prediction.error)}`);
    }
    if (prediction.status === "canceled") {
      throw new Error("Prediction canceled before output was ready.");
    }
    if (prediction.status !== "succeeded") {
      throw new Error(
        `Prediction stuck in status=${prediction.status}; output=${stringifyUnknown(prediction.output)}`,
      );
    }

    const output = prediction.output;
    console.log("[generateImageWithFlux] succeeded output", {
      output,
      outputType: describeOutputType(output),
      logsTail: typeof prediction.logs === "string" ? prediction.logs.slice(-800) : prediction.logs,
    });

    const items = Array.isArray(output) ? output : output != null ? [output] : [];
    if (items.length === 0) {
      throw new Error(
        `Replicate вернул пустой output после succeeded. Возможно NSFW/safety. logs=${String(prediction.logs ?? "").slice(0, 500)}`,
      );
    }

    const imageUrl = resolveOutputUrl(items[0]);
    if (!imageUrl) {
      throw new Error(`Не удалось извлечь URL из output[0]=${stringifyUnknown(items[0])}`);
    }
    // Replicate delivery URLs expire (~24h): re-upload to Supabase Storage
    // (`creatives` bucket) and persist only the permanent public URL.
    // Split styles call this via Promise.all, so before/after persist in parallel.
    return persistCreativeImage(imageUrl);
  } catch (error) {
    // Replicate throttles hard on low-credit accounts (429, "6 requests per
    // minute, burst of 1, retry_after ~10s"). Parallel split/pack calls hit
    // this routinely: wait out the window (plus jitter so simultaneous
    // retries do not collide again) and retry instead of losing the image.
    const status =
      (error as { response?: { status?: number }; status?: number })?.response?.status ??
      (error as { status?: number })?.status;
    const message = error instanceof Error ? error.message : String(error);
    if ((status === 429 || /\b429\b/.test(message)) && attempt < 3) {
      const waitMs = 11_000 + Math.floor(Math.random() * 4_000) + attempt * 3_000;
      console.warn(`[generateImageWithFlux] 429 throttled, retry ${attempt + 1}/3 in ${waitMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return generateImageWithFlux(prompt, format, seed, attempt + 1);
    }
    console.error("[generateImageWithFlux]", error);
    return fallbackImage(format);
  }
}

/** Фото без запасной заглушки. Фон квиза передаёт Flux Schnell, реклама эту функцию не вызывает. */
export async function generateFluxPhotograph(prompt: string, aspectRatio: string, attempt = 0, model = FLUX_MODEL): Promise<string> {
  if (!process.env.REPLICATE_API_TOKEN?.trim()) {
    throw new Error("REPLICATE_API_TOKEN is not set");
  }
  const safePrompt = prompt.startsWith("No text,") ? prompt : `${FLUX_NO_TEXT_PREFIX}${prompt}`;
  let prediction;
  try {
    prediction = await replicate.predictions.create({
      model,
      input: {
        prompt: safePrompt,
        aspect_ratio: aspectRatio,
        output_format: "webp",
        output_quality: 90,
        num_outputs: 1,
        seed: Math.floor(Math.random() * 2_147_483_647),
      },
    });
  } catch (error) {
    if (isFluxThrottle(error) && attempt < 3) {
      const waitMs = 12_000 + attempt * 4_000;
      console.warn(`[generateFluxPhotograph] 429, retry ${attempt + 1}/3 in ${waitMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return generateFluxPhotograph(prompt, aspectRatio, attempt + 1, model);
    }
    throw error;
  }
  if (!isTerminalStatus(prediction.status)) {
    prediction = await replicate.wait(prediction, { interval: 1000 });
  }
  if (prediction.status !== "succeeded") {
    throw new Error(`Flux ${String(prediction.status)}`);
  }
  const output = prediction.output;
  const items = Array.isArray(output) ? output : output != null ? [output] : [];
  const imageUrl = resolveOutputUrl(items[0]);
  if (!imageUrl || /placehold\.co/i.test(imageUrl)) {
    throw new Error("Flux returned no image");
  }
  return imageUrl;
}

function isFluxThrottle(error: unknown) {
  const status = (error as { response?: { status?: number }; status?: number })?.response?.status ?? (error as { status?: number })?.status;
  const message = error instanceof Error ? error.message : String(error);
  return status === 429 || /\b429\b|throttl|rate limit/i.test(message);
}

function isTerminalStatus(status: unknown) {
  return status === "succeeded" || status === "failed" || status === "canceled";
}

function summarizePrediction(prediction: unknown) {
  if (!prediction || typeof prediction !== "object") {
    return { rawType: typeof prediction, raw: prediction };
  }
  const row = prediction as Record<string, unknown>;
  return {
    id: row.id,
    status: row.status,
    model: row.model,
    version: row.version,
    error: row.error,
    output: row.output,
    outputType: describeOutputType(row.output),
    logs: typeof row.logs === "string" ? row.logs.slice(0, 2000) : row.logs,
    metrics: row.metrics,
    urls: row.urls,
    created_at: row.created_at,
    started_at: row.started_at,
    completed_at: row.completed_at,
    data_removed: row.data_removed,
  };
}

function describeOutputType(output: unknown) {
  if (output === null) return "null";
  if (output === undefined) return "undefined";
  if (Array.isArray(output)) return `array(length=${output.length})`;
  return typeof output;
}

function stringifyUnknown(value: unknown) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function resolveOutputUrl(item: unknown): string | null {
  if (typeof item === "string") {
    const value = item.trim();
    return /^https?:\/\//i.test(value) ? value : null;
  }
  if (item && typeof item === "object") {
    if ("url" in item && typeof (item as { url: unknown }).url === "function") {
      try {
        const value = (item as { url: () => unknown }).url();
        if (value instanceof URL) return value.href;
        if (typeof value === "string" && /^https?:\/\//i.test(value.trim())) return value.trim();
      } catch {
        // Fall through.
      }
    }
    const asString = String(item).trim();
    if (/^https?:\/\//i.test(asString)) return asString;
  }
  return null;
}

export function publicCreativesError(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    if (/OPENAI_API_KEY/i.test(error.message)) return "Не задан ключ OpenAI.";
    if (/REPLICATE_API_TOKEN/i.test(error.message)) return "Не задан ключ Replicate.";
    if (/creatives_data/i.test(error.message)) {
      return "В базе нет колонки creatives_data. Выполните миграцию в Supabase.";
    }
    return error.message;
  }
  return "Не удалось сгенерировать креативы.";
}

export interface CreativeStylePlan {
  styleId: StudioStyleKey;
  /** `creative_templates.system_prompt`; falls back to the built-in master prompt. */
  masterPrompt?: string | null;
  /** Per-creative format stamped in the pack (mixed 4:5 / 9:16 packs). */
  format?: CreativeFormat;
}

export async function buildCreatives(input: {
  /** Legacy single-style mode: repeat `styleId` `count` times. */
  count?: number;
  styleId?: StudioStyleKey;
  /** Style pack: one entry per generated creative (its own style + prompt). */
  styles?: CreativeStylePlan[];
  language: CreativeLanguage;
  brief: AdFormattedBrief | null;
  strategy: AdStrategy | null;
  accentColor?: string | null;
  /** Feed 4:5 vs stories 9:16 — Flux aspect_ratio + stamped on creatives. */
  aspectRatio?: CreativeFormat | string | null;
}): Promise<AdCreative[]> {
  const format = resolveCreativeFormat(input.aspectRatio);
  const plan: CreativeStylePlan[] =
    input.styles && input.styles.length > 0
      ? input.styles
      : Array.from({ length: input.count ?? 0 }, () => ({ styleId: input.styleId as StudioStyleKey }));
  if (plan.length === 0) throw new Error("Не выбран ни один визуальный стиль.");

  const accentLabel = accentColorForPrompt(input.accentColor);
  const accentHex = resolveAccentHex(input.accentColor, DEFAULT_ACCENT_COLOR);

  // Each pack entry is generated with ITS style and ITS DB system_prompt;
  // composeCreative stamps the matching template UUID into creative.style_id.
  const tasks = plan.map((entry, index) => {
    const style = studioStyles.find((item) => item.key === entry.styleId);
    if (!style) throw new Error("Неизвестный визуальный стиль.");
    return composeCreative({
      index,
      language: input.language,
      styleId: entry.styleId,
      masterPrompt: entry.masterPrompt?.trim() ? entry.masterPrompt : style.masterPrompt,
      brief: input.brief,
      strategy: input.strategy,
      accentLabel,
      accentHex,
      // Entry format wins; the batch-level aspectRatio is only a default.
      format: entry.format ? resolveCreativeFormat(entry.format) : format,
    });
  });

  return Promise.all(tasks);
}

async function composeCreative(input: {
  index: number;
  language: CreativeLanguage;
  styleId: StudioStyleKey;
  masterPrompt: string;
  brief: AdFormattedBrief | null;
  strategy: AdStrategy | null;
  accentLabel: string;
  accentHex: string;
  format: CreativeFormat;
}): Promise<AdCreative> {
  const dual = isDualImageStyle(input.styleId);
  const sampled = sampleStrategyCopy(input.strategy);
  const art = await directArt({
    index: input.index,
    language: input.language,
    masterPrompt: input.masterPrompt,
    brief: input.brief,
    strategy: input.strategy,
    dual,
    styleId: input.styleId,
    accentLabel: input.accentLabel,
    accentHex: input.accentHex,
    sampled,
  });

  if (dual) {
    // Style 1 (До/После): each half is rendered as a tall 9:16 frame (the
    // template column is ~half the canvas width, so a 4:5 source would be
    // brutally cropped), and BOTH halves share one seed so Flux locks the
    // same composition, subject scale and camera angle — only the state of
    // the scene differs between the paired prompts.
    const splitVs = isSplitVsStyle(input.styleId);
    const pairSeed = splitVs ? Math.floor(Math.random() * 1_000_000) : undefined;
    const imageFormat: CreativeFormat = splitVs ? "9:16" : input.format;
    let [beforeUrl, afterUrl] = await Promise.all([
      generateImage(art.prompt_before, imageFormat, pairSeed),
      generateImage(art.prompt_after, imageFormat, pairSeed),
    ]);
    // A failed Flux call returns the placehold.co fallback. Retry a failed
    // half once (varied seed: a repeated identical request can fail the same
    // way), and if it still fails, mirror the surviving half — the template
    // grayscales the left side, so the pair still reads as before/after and
    // a placeholder never leaks into the stored creative.
    const isPlaceholder = (url: string) => url.includes("placehold.co");
    if (isPlaceholder(beforeUrl) && !isPlaceholder(afterUrl)) {
      const retry = await generateImage(art.prompt_before, imageFormat, pairSeed != null ? pairSeed + 1 : undefined);
      beforeUrl = isPlaceholder(retry) ? afterUrl : retry;
    } else if (isPlaceholder(afterUrl) && !isPlaceholder(beforeUrl)) {
      const retry = await generateImage(art.prompt_after, imageFormat, pairSeed != null ? pairSeed + 1 : undefined);
      afterUrl = isPlaceholder(retry) ? beforeUrl : retry;
    }
    const image_urls = [beforeUrl, afterUrl].filter((url) => Boolean(url.trim()));
    return {
      id: randomUUID(),
      image_url: image_urls[0] ?? beforeUrl,
      image_urls: image_urls.length >= 2 ? image_urls.slice(0, 2) : [beforeUrl, afterUrl],
      prompt: art.prompt_before,
      prompts: { before: art.prompt_before, after: art.prompt_after },
      texts: {
        headline: art.headline,
        subheadline: art.subheadline,
        benefit: art.benefit,
        cta: art.cta,
        badge: art.badge,
      },
      style_id: templateIdForStyleKey(input.styleId),
      accent_color: input.accentHex,
      aspect_ratio: input.format,
    };
  }

  // Single-image styles (3, 4, 5): exactly one Flux call, images = [url].
  const imageUrl = await generateImage(art.image_prompt, input.format);
  return {
    id: randomUUID(),
    image_url: imageUrl,
    image_urls: [imageUrl],
    prompt: art.image_prompt,
    texts: {
      headline: art.headline,
      subheadline: art.subheadline,
      benefit: art.benefit,
      cta: art.cta,
      badge: art.badge,
    },
    style_id: templateIdForStyleKey(input.styleId),
    accent_color: input.accentHex,
    aspect_ratio: input.format,
  };
}

type ArtDirection = AdCreativeTexts & {
  image_prompt: string;
  prompt_before: string;
  prompt_after: string;
  /** English visual scene of the niche (photographable subject), state-free. */
  scene_prompt: string;
};

type SampledCopy = {
  headline: string | null;
  subheadline: string | null;
  bullets: string[];
  button: string | null;
  badge: string | null;
};

function pickRandom<T>(items: T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(Math.random() * items.length)];
}

function pickRandomSubset<T>(items: T[], count: number): T[] {
  if (items.length === 0) return [];
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i]!;
    shuffled[i] = shuffled[j]!;
    shuffled[j] = tmp;
  }
  return shuffled.slice(0, Math.min(count, shuffled.length));
}

function sampleStrategyCopy(strategy: AdStrategy | null): SampledCopy {
  if (!strategy) {
    return { headline: null, subheadline: null, bullets: [], button: null, badge: null };
  }
  const headlines = strategy.creatives.headlines.filter((item) => item.trim());
  const subheadlines = strategy.creatives.subheadlines.filter((item) => item.trim());
  const benefits = strategy.creatives.benefits.filter((item) => item.trim());
  const buttons = strategy.creatives.buttons.filter((item) => item.trim());
  const badges = (strategy.creatives.badges ?? []).filter((item) => item.trim());
  return {
    headline: pickRandom(headlines) ?? null,
    subheadline: pickRandom(subheadlines) ?? null,
    bullets: pickRandomSubset(benefits, Math.min(4, Math.max(2, benefits.length || 0))),
    button: pickRandom(buttons) ?? null,
    // User-edited badges (панель «БЕЙДЖИ (УТП / ТРИГГЕРЫ)») win at generation.
    badge: pickRandom(badges) ?? null,
  };
}

async function directArt(input: {
  index: number;
  language: CreativeLanguage;
  masterPrompt: string;
  brief: AdFormattedBrief | null;
  strategy: AdStrategy | null;
  dual: boolean;
  styleId: StudioStyleKey;
  accentLabel: string;
  accentHex: string;
  sampled: SampledCopy;
}): Promise<ArtDirection> {
  const language = languageLabels[input.language] ?? "English";
  // The client's niche (brief product) is the mandatory image subject —
  // split "before/after" frames must show THIS business, not a generic scene.
  const niche = input.brief?.product?.trim() || "the advertised product or service";
  const nicheSplitRule = isSplitVsStyle(input.styleId)
    ? `\n\nCONTEXTUAL SPLIT RULE (style 1, До/После): imagine ONE single photographic scene of the client's niche — one subject, one camera angle, one setting. First translate the niche into a concrete PHOTOGRAPHABLE visual subject in ENGLISH and put it in scene_prompt (e.g. niche "Продажа квартир в Милане" → scene_prompt "a bright modern apartment interior in Milan with large windows and a view of Milan rooftops"). scene_prompt names only the place/object and setting — no condition, no state, no quality adjectives. prompt_before describes that same scene in a terrible, messy, chaotic condition with bad lighting; prompt_after describes the SAME scene in a perfect, premium, clean condition with cinematic lighting. Each prompt is a standalone single photograph: NEVER ask for a combined, diptych or collage composition, never mention sides, panels or comparisons, and never include any words, letters, labels or captions in the image. NEVER substitute a generic interior/object that is unrelated to ${niche}.`
    : isSplitActionStyle(input.styleId)
      ? `\n\nCONTEXTUAL SPLIT RULE (style 2, Split Action): build both prompts around the client's niche as the subject, following this exact frame: "Split screen before and after shot of ${niche}. Left side is BEFORE: black and white grayscale, messy, bad quality. Right side is AFTER: full color, premium, perfect. CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only." prompt_before = the LEFT (grayscale, messy, bad-quality) version, prompt_after = the RIGHT (full-color, premium, perfect) version. Same subject, same space/product, only the state changes. NEVER substitute a generic interior/object that is unrelated to ${niche}.`
      : "";
  const nicheSingleRule = isPremiumDarkStyle(input.styleId)
    ? `\n\nCONTEXTUAL PREMIUM RULE (style 3, Premium Dark): build flux_prompt around the client's niche as the hero subject, following this exact frame: "Premium, cinematic, dark moody photography of ${niche}. Highly detailed, 8k, architectural digest style. CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only." Darken the lower part of the scene for typography. NEVER substitute a generic scene that is unrelated to ${niche}.`
    : isEditorialBlockStyle(input.styleId)
      ? `\n\nCONTEXTUAL EDITORIAL RULE (style 5, Editorial Block): build flux_prompt around the client's niche as the subject, following this exact frame: "Clean, bright, professional photography of ${niche}. Editorial magazine style, highly detailed. CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only." Bright clean composition with one clear subject, suitable for a side panel crop. NEVER substitute a generic scene that is unrelated to ${niche}.`
      : "";
  const accentRule = `Акцентный цвет рекламного макета: ${input.accentLabel} (HEX ${input.accentHex}). При генерации промпта для Flux добавляй тонкие отсветы, освещение или детали фона в этом оттенке, чтобы картинка гармонировала с версткой.`;
  const visualDiversityRule =
    "Для каждого креатива генерируй АБСОЛЮТНО НОВОЕ, уникальное визуальное описание (меняй ракурсы, освещение, атмосферу, композицию), даже если тексты повторяются. Визуал должен быть разнообразным.";
  const badgeRule = `Поле \`badge\` — это мощный маркетинговый триггер. Возьми текст из переданного поля Спецпредложения (hook / strategy.hook_concept) и выжми из него самую суть. ЛИМИТ: максимум до 8 слов. Фраза для бейджа ОБЯЗАНА быть грамматически полной и завершенной. Запрещено обрывать мысль. Если исходный триггер длинный, перефразируй и сократи его емко, но сохрани целостность фразы (например: 'Осталось всего 5 мест до конца месяца'). Примеры идеального бейджа: 'ВОЗЬМЕМ ТОЛЬКО 2 ПРОЕКТА В ЭТОМ МЕСЯЦЕ', 'СКИДКА 20% ДО ПЯТНИЦЫ', 'БЕСПЛАТНЫЙ РАСЧЕТ И КОНСУЛЬТАЦИЯ В ПОДАРОК'. Категорически запрещено вставлять туда длинные абзацы и предложения!`;
  const styleLabel = isSplitVsStyle(input.styleId)
    ? "стиль 1 — сплит До/После (VS), 2 картинки"
    : isSplitActionStyle(input.styleId)
      ? "стиль 2 — двусторонний сплит с акцентом, 2 картинки"
      : isPremiumDarkStyle(input.styleId)
        ? "стиль 3 — Premium Dark, 1 картинка на весь экран"
        : isSideFadeStyle(input.styleId)
          ? "стиль 4 — Side Fade, 1 картинка, текст слева"
          : isEditorialBlockStyle(input.styleId)
            ? "стиль 5 — Editorial Block, 1 картинка в правой колонке"
            : "одиночный стиль, 1 картинка";

  const systemPrompt = input.dual
    ? `CRITICAL RULE: DO NOT GENERATE ANY TEXT, LETTERS, NUMBERS, OR WORDS ON THE IMAGE. GENERATE ONLY A CLEAN BACKGROUND PHOTOGRAPH. ANY TEXT WILL RUIN THE IMAGE.

Роль: ты — арт-директор performance-креативов для Meta Ads (${styleLabel}).
Собери тексты для React-шаблона и ДВА независимых Flux-промпта фона.
ГЛОБАЛЬНОЕ ПРАВИЛО ВАЛЮТЫ: только $ / USD или €. Запрещены рубли (руб, ₽, RUB) и реалии СНГ.
Тексты (headline/subheadline/benefit/cta/badge) — на языке: ${language}. Они пойдут в HTML-шаблон, НЕ на картинку.
Если в sampled_copy уже выбран headline/subheadline/bullets/button — используй их как основу (можно слегка отполировать формулировку, но смысл сохрани).
${badgeRule}
${accentRule}
${visualDiversityRule}${nicheSplitRule}

CRITICAL IMAGE RULE:
- NEVER put text, letters, numbers, logos with words, watermarks, or captions in either Flux prompt.
- prompt_before: мрачный / холодный / проблемный кадр «до» (pain state).
- prompt_after: светлый / тёплый / успешный кадр «после» (без текста на фото).
- Both prompts MUST be English, single vertical portrait photographic backgrounds only (one standalone photo each, never a combined composition).
- Weave subtle accent-color light / reflections (${input.accentHex}) into the scene — not text, not UI chrome.

Верни JSON:
{
  "headline": "краткий заголовок (1-5 слов)",
  "subheadline": "подзаголовок",
  "benefit": "выгода, строго до 5 слов (или склейка первого буллита)",
  "cta": "короткий CTA",
  "badge": "триггер до 8 слов из hook, полная завершенная фраза",
  "scene_prompt": "ONE English description of the concrete photographable visual scene of the niche (place/object + setting, e.g. 'modern apartment interior in Milan with large windows'), no condition/state, no text",
  "prompt_before": "English Flux prompt — bleak problem-state photo, no text",
  "prompt_after": "English Flux prompt — bright success-state photo, no text"
}`
    : `CRITICAL RULE: DO NOT GENERATE ANY TEXT, LETTERS, NUMBERS, OR WORDS ON THE IMAGE. GENERATE ONLY A CLEAN BACKGROUND PHOTOGRAPH. ANY TEXT WILL RUIN THE IMAGE.

Роль: ты — арт-директор performance-креативов для Meta Ads (${styleLabel}).
Выбери тексты для React-шаблона и собери ОДИН финальный flux_prompt на английском. Это одиночный стиль: ровно одна картинка, без prompt_before/prompt_after.
ГЛОБАЛЬНОЕ ПРАВИЛО ВАЛЮТЫ: только $ / USD или €. Запрещены рубли (руб, ₽, RUB) и реалии СНГ.
Тексты на креативе (headline/subheadline/benefit/cta/badge) — на языке: ${language}. Эти тексты пойдут в React-шаблон, НЕ на картинку.
Если в sampled_copy уже выбран headline/subheadline/bullets/button — используй их как основу.
${badgeRule}
flux_prompt — строго на английском, готов к Flux.1: только чистая фотография фона, без типографики.
${accentRule}
${visualDiversityRule}${nicheSingleRule}

CRITICAL IMAGE RULE (Flux background only):
- NEVER put text, letters, numbers, logos with words, watermarks, or captions in flux_prompt.
- Describe only subject, lighting, composition, mood, and camera language.
- flux_prompt MUST be English. Marketing copy lives only in headline/subheadline/benefit/cta/badge fields.
- Add subtle accent-color lighting / reflections (${input.accentHex}) so the photo matches the layout accent.

Верни JSON:
{
  "headline": "краткий заголовок (1-5 слов)",
  "subheadline": "подзаголовок",
  "benefit": "выгода, строго до 5 слов",
  "cta": "короткий CTA",
  "badge": "триггер до 8 слов из hook, полная завершенная фраза",
  "flux_prompt": "Single English visual prompt for a clean background photograph only — no text, letters, numbers, or words"
}`;

  const completion = await getOpenAI().chat.completions.create({
    model: "gpt-4o",
    temperature: 0.95,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: systemPrompt,
      },
      {
        role: "user",
        content: JSON.stringify({
          creative_index: input.index + 1,
          style_id: studioStyleNumericId(input.styleId),
          style_master_prompt: input.masterPrompt,
          niche,
          image_subject: niche,
          formatted_brief: input.brief,
          sampled_copy: input.sampled,
          strategy: input.strategy
            ? {
                insight: input.strategy.strategy.target_audience_insight,
                offer_angle: input.strategy.strategy.core_offer_angle,
                hook: input.strategy.strategy.hook_concept,
              }
            : null,
          key_advantages: input.brief?.key_advantages ?? null,
          accent_color: input.accentLabel,
          accent_hex: input.accentHex,
          instruction: input.dual
            ? "Use sampled_copy texts. Return scene_prompt (English visual scene of the niche) plus two contrasting Flux backgrounds of that same scene (prompt_before vs prompt_after). Absolutely unique visual description for this creative_index. No on-image text."
            : "Use sampled_copy texts. Return exactly ONE flux_prompt (single image). Absolutely unique visual description for this creative_index even if copy repeats. Reflect accent color in lighting.",
        }),
      },
    ],
  });

  const hook = input.strategy?.strategy.hook_concept?.trim() ?? "";
  const parsed = parseArtDirection(completion.choices[0]?.message?.content ?? "", input.dual, hook);
  // Deterministic paired framing for the До/После split. Both Flux prompts
  // are built by CODE from one shared base scene and differ ONLY in the
  // state of that scene; together with the shared seed (see composeCreative)
  // this locks subject, scale and camera angle across the pair. Trigger
  // words that make Flux draw diptychs and baked-in labels are banned here.
  // The raw niche is often an abstract service phrase in Russian ("Продажа
  // квартир в Милане") — Flux cannot photograph that and falls back to a
  // random still life. The art director therefore returns an English visual
  // scene (scene_prompt); only that concrete subject goes into the prompts.
  const visualSubject = parsed.scene_prompt.trim() || niche;
  const baseScene = `Photography of ${visualSubject}`;
  const framed = isSplitVsStyle(input.styleId)
    ? {
        prompt_before: `${baseScene} in terrible, messy, chaotic condition. Bad lighting, dull flat colors, neglected, cluttered and run-down, highly detailed photograph. CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only.`,
        prompt_after: `${baseScene} in perfect, premium, clean condition. Cinematic lighting, bright, polished, renovated and inviting, highly detailed photograph. CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only.`,
      }
    : isSplitActionStyle(input.styleId)
      ? {
          prompt_before: `Split screen before and after shot of ${niche}. BEFORE (left side): black and white grayscale, messy, bad quality version of ${niche}. ${parsed.prompt_before} CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only.`,
          prompt_after: `Split screen before and after shot of ${niche}. AFTER (right side): full color, premium, perfect version of ${niche}. ${parsed.prompt_after} CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only.`,
        }
      : isPremiumDarkStyle(input.styleId)
        ? (() => {
            const single = `Premium, cinematic, dark moody photography of ${niche}. Highly detailed, 8k, architectural digest style. ${parsed.image_prompt} CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only.`;
            return { image_prompt: single, prompt_before: single, prompt_after: single };
          })()
        : isEditorialBlockStyle(input.styleId)
          ? (() => {
              const single = `Clean, bright, professional photography of ${niche}. Editorial magazine style, highly detailed. ${parsed.image_prompt} CRITICAL: NO TEXT, NO LETTERS, NO WORDS, NO FONTS anywhere in the image. Pure photography only.`;
              return { image_prompt: single, prompt_before: single, prompt_after: single };
            })()
          : {};
  return {
    ...parsed,
    ...framed,
    headline: input.sampled.headline?.trim() || parsed.headline,
    subheadline: input.sampled.subheadline?.trim() || parsed.subheadline,
    benefit: input.sampled.bullets[0]?.trim() || parsed.benefit,
    cta: input.sampled.button?.trim() || parsed.cta,
    badge: input.sampled.badge?.trim() || parsed.badge || limitBadgeWords(hook) || undefined,
  };
}

function parseArtDirection(content: string, dual: boolean, hookFallback: string): ArtDirection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("Арт-директор вернул невалидный JSON.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Арт-директор вернул пустой ответ.");
  const row = parsed as Record<string, unknown>;
  const headline = readText(row.headline);
  const subheadline = readText(row.subheadline);
  const benefit = readText(row.benefit);
  const cta = readText(row.cta);
  const badge = limitBadgeWords(readText(row.badge) || hookFallback);
  const scenePrompt = readText(row.scene_prompt) || readText(row.visual_scene) || readText(row.scene);
  const imagePrompt = readText(row.image_prompt) || readText(row.flux_prompt);
  const promptBefore =
    readText(row.prompt_before) || readText(row.flux_prompt_before) || (dual ? "" : imagePrompt);
  const promptAfter =
    readText(row.prompt_after) || readText(row.flux_prompt_after) || (dual ? "" : imagePrompt);

  if (!headline) throw new Error("Арт-директор не собрал тексты.");
  if (dual) {
    if (!promptBefore || !promptAfter) {
      throw new Error("Арт-директор не собрал prompt_before / prompt_after для dual-split стиля.");
    }
  } else if (!imagePrompt && !promptBefore) {
    throw new Error("Арт-директор не собрал image_prompt.");
  }

  const single = imagePrompt || promptBefore;
  return {
    headline,
    subheadline: subheadline || headline,
    benefit: benefit || subheadline || headline,
    cta: cta || "Learn more",
    badge: badge || undefined,
    image_prompt: single,
    prompt_before: promptBefore || single,
    prompt_after: promptAfter || single,
    scene_prompt: scenePrompt,
  };
}

function readText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function parseFormattedBriefRow(value: unknown): AdFormattedBrief | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const product = readText(row.product);
  const audience = readText(row.audience);
  const pains = readText(row.pains);
  const key_advantages = readText(row.key_advantages);
  const offer = readText(row.offer);
  if (!product || !audience || !offer) return null;
  return { product, audience, pains, key_advantages, offer };
}

export function resolveStyleId(value: string): StudioStyleKey | null {
  return resolveStudioStyleKey(value);
}

/**
 * Best-effort server-side Satori + Resvg PNG rendering for newly created
 * `ad_creatives` rows. Runs with bounded concurrency (default 2) so VPS RAM
 * stays predictable; individual failures never fail creative generation.
 */
export async function renderAndStoreCreativesBestEffort(input: {
  supabase: Parameters<typeof import("@/lib/ad-creatives").updateCreativeRenderedUrl>[0];
  items: Array<{
    creativeId: string;
    creative: AdCreative;
    imageUrls: string[];
  }>;
  strategy: AdStrategy | null;
  fontStyle?: string | null;
  accentColor?: string | null;
  concurrency?: number;
}): Promise<Map<string, string>> {
  const renderedById = new Map<string, string>();
  if (input.items.length === 0) return renderedById;

  const [{ renderCreativeToPngBuffer }, { uploadRenderedCreativePng }, { updateCreativeRenderedUrl }] =
    await Promise.all([
      import("@/lib/creatives/server-render"),
      import("@/lib/creatives/render-storage"),
      import("@/lib/ad-creatives"),
    ]);

  const strategyBenefits = (input.strategy?.creatives.benefits ?? []).filter((b) => b.trim().length > 0);
  const strategyAnti = (input.strategy?.creatives.anti_benefits ?? []).filter((b) => b.trim().length > 0);
  const concurrency = Math.max(1, Math.min(3, input.concurrency ?? 2));

  let cursor = 0;
  async function worker() {
    while (cursor < input.items.length) {
      const idx = cursor;
      cursor += 1;
      const item = input.items[idx];
      if (!item) continue;
      try {
        const pngBuffer = await renderCreativeToPngBuffer({
          styleId: item.creative.style_id,
          format: item.creative.aspect_ratio ?? DEFAULT_CREATIVE_FORMAT,
          accentColor: item.creative.accent_color ?? input.accentColor ?? DEFAULT_ACCENT_COLOR,
          fontStyle: input.fontStyle ?? null,
          texts: {
            headline: item.creative.texts.headline,
            subheadline: item.creative.texts.subheadline || null,
            bullets:
              strategyBenefits.length > 0
                ? strategyBenefits.slice(0, 4)
                : item.creative.texts.benefit
                  ? [item.creative.texts.benefit]
                  : [],
            antiBullets: strategyAnti.slice(0, 4),
            badge: item.creative.texts.badge || null,
            cta: item.creative.texts.cta || null,
            region: input.strategy?.strategy.region ?? null,
          },
          imageUrl: item.imageUrls[0] ?? item.creative.image_url,
          imageUrls: item.imageUrls,
        });

        const renderedUrl = await uploadRenderedCreativePng(item.creativeId, pngBuffer);
        renderedById.set(item.creativeId, renderedUrl);
        const saved = await updateCreativeRenderedUrl(input.supabase, item.creativeId, renderedUrl);
        if (!saved.ok && !saved.columnMissing) {
          console.warn("[renderAndStoreCreativesBestEffort] DB update failed", item.creativeId, saved.error);
        }
      } catch (err) {
        console.warn(
          "[renderAndStoreCreativesBestEffort] skipped creative",
          item.creativeId,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, input.items.length) }, () => worker()));
  return renderedById;
}
