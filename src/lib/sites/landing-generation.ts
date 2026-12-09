import type OpenAI from "openai";

import {
  LANDING_SECTION_TYPES,
  landingPaletteForPreset,
  resolveLandingTheme,
  type LandingSection,
  type LandingSectionContent,
  type LandingTheme,
  type LandingThemePreset,
} from "@/lib/landing-types";
import { detectCurrency } from "@/lib/sites/currency";
import { getSiteDictionary, getSiteLanguageConfig, type SiteLanguage } from "@/lib/sites/i18n";

export const LANDING_GENERATION_MODEL = "gpt-4o";

export type LandingSectionWithImagePrompt = {
  section: LandingSection;
  imagePrompt: string;
};

export type GeneratedLandingDraftPayload = {
  title: string;
  subtitle: string;
  welcomeMessage: string;
  successMessage: string;
  captureMode: "chat" | "quiz";
  theme: LandingTheme;
  heroImagePrompt: string;
  sections: LandingSection[];
  sectionImagePrompts: Array<{ sectionIndex: number; type: string; prompt: string }>;
  attempts: number;
};

export const LANDING_GENERATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "subtitle",
    "welcomeMessage",
    "successMessage",
    "captureMode",
    "heroImagePrompt",
    "theme",
    "sections",
  ],
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    welcomeMessage: { type: "string" },
    successMessage: { type: "string" },
    captureMode: { type: "string", enum: ["chat", "quiz"] },
    heroImagePrompt: { type: "string" },
    theme: {
      type: "object",
      additionalProperties: false,
      required: ["accent", "background", "foreground"],
      properties: {
        accent: { type: "string" },
        background: { type: "string" },
        foreground: { type: "string" },
      },
    },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "content"],
        properties: {
          type: { type: "string", enum: [...LANDING_SECTION_TYPES] },
          content: {
            type: "object",
            additionalProperties: false,
            required: ["eyebrow", "headline", "text", "primaryCta", "secondaryCta", "imagePrompt", "items"],
            properties: {
              eyebrow: { type: "string" },
              headline: { type: "string" },
              text: { type: "string" },
              primaryCta: { type: "string" },
              secondaryCta: { type: "string" },
              imagePrompt: { type: "string" },
              items: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["title", "text", "meta"],
                  properties: {
                    title: { type: "string" },
                    text: { type: "string" },
                    meta: { type: "string" },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

export function buildLandingSystemPrompt(language: SiteLanguage, preset: LandingThemePreset, prompt: string): string {
  const lang = getSiteLanguageConfig(language);
  const currency = detectCurrency(prompt, language);
  const palette = landingPaletteForPreset(preset);
  const presetDesc =
    preset === "dark_premium"
      ? `dark_premium (deep dark background ${palette.background}, light foreground ${palette.foreground}, bold high-contrast accent around ${palette.accent})`
      : preset === "editorial_warm"
        ? `editorial_warm (warm cream/stone paper background ${palette.background}, deep espresso foreground ${palette.foreground}, warm earth/ochre accent around ${palette.accent})`
        : `light_minimal (crisp bright light background ${palette.background}, dark ink foreground ${palette.foreground}, vibrant saturated accent around ${palette.accent})`;

  return [
    "You are an elite conversion architect and native direct-response copywriter.",
    "Goal: Design a high-converting single-page landing funnel tailored strictly to the user's brief and city/market, warming visitors into the AI chat or interactive quiz.",
    "",
    `TARGET OUTPUT LANGUAGE: ${lang.englishName} (${lang.nativeName}, code: "${language}").`,
    language === "ru"
      ? "Write every single text field in crisp, authentic, modern Russian marketing copy."
      : `STRICT LANGUAGE RULE: Every single text field (title, subtitle, eyebrow, headline, text, primaryCta, secondaryCta, items[].title/text/meta, welcomeMessage, successMessage) MUST be written natively in ${lang.englishName} (${lang.nativeName}). ZERO Russian words.${
          lang.dir === "rtl" ? " Use clear Modern Standard Arabic tailored for RTL reading." : ""
        }`,
    "",
    "BRIEF-FIRST & LOCAL MARKET ACCURACY:",
    "- Follow EVERY explicit constraint in the user's brief (niche, service scope, city/geography, section requests, tone, offer).",
    `- Use realistic local pricing and numbers with currency "${currency.symbol}" (position: ${currency.position}) wherever prices or metrics appear.`,
    "- NEVER emit placeholder copy ('Новый лендинг', 'Sample headline', generic filler).",
    "",
    `VISUAL THEME PRESET: ${presetDesc}`,
    `- theme.background MUST match ${palette.background} and theme.foreground MUST match ${palette.foreground}; choose a fitting #RRGGBB accent color.`,
    "",
    "IMAGE PROMPTS (ALWAYS ENGLISH FOR FLUX 16:9):",
    `- heroImagePrompt (REQUIRED): Vivid 25–45 word English photorealistic scene prompt specifically depicting the exact service/product and environment from the user's brief (${preset} lighting/mood). End with: No text, no logos, no watermark.`,
    "- sections[].content.imagePrompt: Provide vivid 20–35 word English photorealistic imagePrompt for 1 or 2 showcase sections (such as portfolio, catalog, services, or benefits) illustrating concrete real-world results/equipment of this niche. For all other sections (including hero, stats, faq, cta) set imagePrompt to \"\".",
    "",
    "SECTION STRUCTURE RULES:",
    `- Produce 5 to 8 sections. First section MUST be 'hero', last section MUST be 'cta'. Allowed types: ${LANDING_SECTION_TYPES.join(", ")}.`,
    "- content fields: eyebrow, headline, text, primaryCta, secondaryCta (empty string if unused). items: 3–4 vivid points (meta: short value without prefix label like 'от 450 ₾' or '24 ч'; leave empty string or empty items[] if unused).",
    "- captureMode: 'chat' for consultative conversation or 'quiz' for structured qualification.",
    `- welcomeMessage: strong opening chat message in ${lang.englishName} continuing the value proposition. successMessage: thank-you message after submission.`,
  ].join("\n");
}

export function validateGeneratedLanding(input: {
  rawPayload: unknown;
  language: SiteLanguage;
  isEdit?: boolean;
}): { ok: true } | { ok: false; reasons: string[] } {
  const reasons: string[] = [];
  const raw = input.rawPayload && typeof input.rawPayload === "object" && !Array.isArray(input.rawPayload)
    ? (input.rawPayload as Record<string, unknown>)
    : null;
  if (!raw) return { ok: false, reasons: ["Model did not return a JSON object."] };

  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title || /^(новый лендинг|new landing|nový landing|untitled)$/i.test(title)) {
    reasons.push("title is empty or a placeholder.");
  }

  const sections = Array.isArray(raw.sections) ? raw.sections : [];
  if (sections.length < 3) {
    reasons.push(`Expected at least 3 sections, got ${sections.length}.`);
  }

  const first = sections[0] && typeof sections[0] === "object" ? (sections[0] as Record<string, unknown>) : null;
  const firstContent = first?.content && typeof first.content === "object" ? (first.content as Record<string, unknown>) : null;
  const heroHeadline = typeof firstContent?.headline === "string" ? firstContent.headline.trim() : "";
  if (!heroHeadline) {
    reasons.push("Hero headline is missing.");
  }

  if (input.language !== "ru" && input.language !== "uk") {
    const samples = [
      title,
      heroHeadline,
      typeof raw.subtitle === "string" ? raw.subtitle : "",
      typeof raw.welcomeMessage === "string" ? raw.welcomeMessage : "",
    ].filter((s) => /[А-Яа-яЁё]/.test(s));
    if (samples.length > 0) {
      reasons.push(`Target language "${input.language}" contains Cyrillic text leaks.`);
    }
  }

  if (!input.isEdit) {
    const heroImagePrompt = typeof raw.heroImagePrompt === "string" ? raw.heroImagePrompt.trim() : "";
    if (heroImagePrompt.length < 18 || /[А-Яа-яЁё]/.test(heroImagePrompt)) {
      reasons.push("heroImagePrompt must be a descriptive English prompt (>= 18 chars, no Cyrillic).");
    }
  }

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}

export async function generateLandingDraftPayload(input: {
  openai: OpenAI;
  prompt: string;
  language: SiteLanguage;
  preset: LandingThemePreset;
  existingSnapshot?: {
    title: string;
    subtitle: string;
    welcomeMessage: string;
    successMessage: string;
    captureMode: "chat" | "quiz";
    theme: LandingTheme;
    sections: LandingSection[];
  } | null;
}): Promise<GeneratedLandingDraftPayload> {
  const isEdit = Boolean(input.existingSnapshot);
  const systemPrompt = buildLandingSystemPrompt(input.language, input.preset, input.prompt);
  const userContent = input.existingSnapshot
    ? `Current landing JSON:\n${JSON.stringify(input.existingSnapshot)}\n\nModify it according to this request:\n${input.prompt}`
    : input.prompt;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent },
  ];

  let lastReasons: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const completion = await input.openai.chat.completions.create({
      model: LANDING_GENERATION_MODEL,
      temperature: attempt === 1 ? 0.65 : 0.35,
      max_tokens: 4000,
      messages,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "landing",
          strict: true,
          schema: LANDING_GENERATION_SCHEMA,
        },
      },
    });

    const raw = completion.choices[0]?.message?.content?.trim() ?? "";
    if (!raw) {
      lastReasons = ["Model returned an empty response."];
      messages.push({ role: "user", content: "Previous output was empty. Return the full valid JSON object matching the schema." });
      continue;
    }

    let parsedJson: Record<string, unknown> | null = null;
    try {
      const candidate = JSON.parse(raw) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsedJson = candidate as Record<string, unknown>;
      }
    } catch (error) {
      lastReasons = [`JSON parse error: ${error instanceof Error ? error.message : String(error)}`];
      messages.push({ role: "assistant", content: raw.slice(0, 1200) });
      messages.push({ role: "user", content: `Fix JSON syntax (${lastReasons[0]}) and return valid JSON.` });
      continue;
    }

    const validation = validateGeneratedLanding({
      rawPayload: parsedJson,
      language: input.language,
      isEdit,
    });
    if (!validation.ok) {
      lastReasons = validation.reasons;
      if (attempt < 2) {
        messages.push({ role: "assistant", content: raw.slice(0, 2000) });
        messages.push({
          role: "user",
          content: [
            "The previous JSON failed validation:",
            ...validation.reasons.map((r) => `- ${r}`),
            "Regenerate the complete JSON fixing all issues.",
          ].join("\n"),
        });
        continue;
      }
      throw new Error(`Не удалось собрать лендинг: ${lastReasons.join("; ")}`);
    }

    const typed = parsedJson as {
      title: string;
      subtitle: string;
      welcomeMessage: string;
      successMessage: string;
      captureMode: "chat" | "quiz";
      heroImagePrompt: string;
      theme: Partial<LandingTheme>;
      sections: Array<{
        type: LandingSection["type"];
        content: Omit<LandingSectionContent, "imageUrl"> & { imagePrompt?: string };
      }>;
    };

    const existingSections = input.existingSnapshot?.sections ?? [];
    const sectionImagePrompts: Array<{ sectionIndex: number; type: string; prompt: string }> = [];
    const sections: LandingSection[] = typed.sections.map((sec, idx) => {
      const promptCandidate = typeof sec.content.imagePrompt === "string" ? sec.content.imagePrompt.trim() : "";
      if (promptCandidate.length >= 15 && !/[А-Яа-яЁё]/.test(promptCandidate) && sec.type !== "hero") {
        sectionImagePrompts.push({ sectionIndex: idx, type: sec.type, prompt: promptCandidate });
      }
      const prevImageUrl = existingSections[idx]?.type === sec.type ? existingSections[idx]?.content.imageUrl : undefined;
      return {
        type: sec.type,
        content: {
          eyebrow: sec.content.eyebrow,
          headline: sec.content.headline,
          text: sec.content.text,
          primaryCta: sec.content.primaryCta,
          secondaryCta: sec.content.secondaryCta,
          ...(prevImageUrl ? { imageUrl: prevImageUrl } : {}),
          items: sec.content.items,
        },
      };
    });

    const dict = getSiteDictionary(input.language);
    return {
      title: typed.title.trim() || dict.blankLandingTitle,
      subtitle: typed.subtitle.trim(),
      welcomeMessage: typed.welcomeMessage.trim(),
      successMessage: typed.successMessage.trim(),
      captureMode: typed.captureMode === "quiz" ? "quiz" : "chat",
      theme: resolveLandingTheme(input.preset, typed.theme),
      heroImagePrompt: typeof typed.heroImagePrompt === "string" ? typed.heroImagePrompt.trim() : "",
      sections,
      sectionImagePrompts,
      attempts: attempt,
    };
  }

  throw new Error(`Не удалось собрать лендинг после повторной попытки: ${lastReasons.join("; ")}`);
}
