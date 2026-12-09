import type OpenAI from "openai";

import { detectCurrency } from "@/lib/sites/currency";
import {
  SITE_DICTIONARIES,
  SITE_LANGUAGES,
  formatQuizMicroText,
  getSiteDictionary,
  getSiteLanguageConfig,
  type SiteLanguage,
} from "@/lib/sites/i18n";
import { stripMarkers } from "@/lib/sites/quiz-polish";
import { parseQuizSchema, type QuizSchema, type ThemePreset } from "@/lib/sites/quiz-schema";

export const QUIZ_GENERATION_MODEL = "gpt-4o";

export type BriefConstraints = {
  exactStepCount: number | null;
  wantsImageCards: boolean;
  wantsSlider: boolean;
  wantsFile: boolean;
  wantsDate: boolean;
};

export type CardImagePromptItem = {
  stepIndex: number;
  stepId: string;
  optionIndex: number;
  optionId: string;
  label: string;
  prompt: string;
};

export type GeneratedQuizDraftPayload = {
  schema: QuizSchema;
  title: string;
  subtitle: string;
  seoTitle: string;
  seoDescription: string;
  heroImagePrompt: string;
  cardImagePrompts: CardImagePromptItem[];
  attempts: number;
};

const WORD_NUMBERS: Record<string, number> = {
  two: 2, два: 2, две: 2, двајца: 2, dva: 2, dwie: 2,
  three: 3, три: 3, trzy: 3,
  four: 4, четыре: 4, štyri: 4, čtyři: 4, cztery: 4,
  five: 5, пять: 5, päť: 5, pět: 5, pięć: 5,
  six: 6, шесть: 6, šesť: 6, šest: 6, sześć: 6,
  seven: 7, семь: 7, sedem: 7, sedm: 7, siedem: 7,
  eight: 8, восемь: 8, osem: 8, osm: 8, osiem: 8,
  nine: 9, девять: 9, deväť: 9, devět: 9, dziewięć: 9,
  ten: 10, десять: 10, desať: 10, deset: 10, dziesięć: 10,
};

/** Извлекает явные структурные ограничения из брифа пользователя (точное число вопросов, типы шагов). */
export function extractBriefConstraints(prompt: string): BriefConstraints {
  const normalized = prompt.toLowerCase();
  const questionNoun = "(?:вопрос(?:а|ов)?|шаг(?:а|ов)?|questions?|steps?|pyta(?:ń|nia|nie)|ot[áa]z(?:ok|ky|ka|ek)|fragen?|preguntas?|domand[ae]|pitanj(?:a|e))";
  const countRegex = new RegExp(
    `(?:ровно\\s+|exactly\\s+|из\\s+|на\\s+|dokładnie\\s+|presne\\s+)?(\\d{1,2}|${Object.keys(WORD_NUMBERS).join("|")})\\s+${questionNoun}`,
    "i",
  );
  const match = normalized.match(countRegex);
  let exactStepCount: number | null = null;
  if (match?.[1]) {
    const rawCount = /^\d+$/.test(match[1]) ? Number(match[1]) : WORD_NUMBERS[match[1]];
    if (typeof rawCount === "number" && rawCount >= 2 && rawCount <= 10) {
      exactStepCount = rawCount;
    }
  }

  return {
    exactStepCount,
    wantsImageCards:
      /карточк|с\s+картинк|с\s+фото|визуальн|image[\s_-]*cards|with\s+images|with\s+photos|ze\s+zdjęc|z\s+obr[aá]zk/i.test(prompt),
    wantsSlider: /ползун|слайдер|шкал[ау]|range[\s_-]*slider/i.test(prompt),
    wantsFile: /загрузк[аиу]\s+(?:фото|файл)|прикреп|upload|file[\s_-]*upload/i.test(prompt),
    wantsDate: /выбор\s+дат[ыу]|календар|date[\s_-]*picker/i.test(prompt),
  };
}

export const QUIZ_GENERATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "subtitle",
    "seoTitle",
    "seoDescription",
    "heroImagePrompt",
    "startScreen",
    "giftsConfig",
    "steps",
    "calculator",
    "leadScreen",
    "calculatingScreen",
    "thankYouScreen",
    "resultPreview",
    "consultant",
  ],
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    seoTitle: { type: "string" },
    seoDescription: { type: "string" },
    heroImagePrompt: { type: "string" },
    startScreen: {
      type: "object",
      additionalProperties: false,
      required: [
        "layout",
        "brand",
        "eyebrow",
        "trustBadge",
        "trustBadgeVariant",
        "trustBadgePosition",
        "trustBadgeRating",
        "headline",
        "highlightStyle",
        "subheadline",
        "bullets",
        "ctaText",
        "ctaAnimation",
        "ctaMicroText",
      ],
      properties: {
        layout: { type: "string", enum: ["cinematic_hero"] },
        brand: {
          type: "object",
          additionalProperties: false,
          required: ["show", "name"],
          properties: {
            show: { type: "boolean" },
            name: { type: "string" },
          },
        },
        eyebrow: {
          type: "object",
          additionalProperties: false,
          required: ["show", "text"],
          properties: {
            show: { type: "boolean" },
            text: { type: "string" },
          },
        },
        trustBadge: {
          type: "object",
          additionalProperties: false,
          required: ["show", "primaryText", "secondaryText"],
          properties: {
            show: { type: "boolean" },
            primaryText: { type: "string" },
            secondaryText: { type: "string" },
          },
        },
        trustBadgeVariant: { type: "string", enum: ["avatars", "brands", "rating", "dot"] },
        trustBadgePosition: { type: "string", enum: ["below_cta"] },
        trustBadgeRating: { type: "string" },
        headline: { type: "string" },
        highlightStyle: { type: "string", enum: ["badge"] },
        subheadline: {
          type: "object",
          additionalProperties: false,
          required: ["show", "text"],
          properties: {
            show: { type: "boolean" },
            text: { type: "string" },
          },
        },
        bullets: {
          type: "object",
          additionalProperties: false,
          required: ["show", "layout", "items"],
          properties: {
            show: { type: "boolean" },
            layout: { type: "string", enum: ["auto"] },
            items: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["id", "text"],
                properties: {
                  id: { type: "string" },
                  text: { type: "string" },
                },
              },
            },
          },
        },
        ctaText: { type: "string" },
        ctaAnimation: { type: "string", enum: ["sheen"] },
        ctaMicroText: {
          type: "object",
          additionalProperties: false,
          required: ["show", "text"],
          properties: {
            show: { type: "boolean" },
            text: { type: "string" },
          },
        },
      },
    },
    giftsConfig: {
      type: "object",
      additionalProperties: false,
      required: ["showOnStart", "showInProgress", "showOnThankYou", "sectionLabel", "items"],
      properties: {
        showOnStart: { type: "boolean" },
        showInProgress: { type: "boolean" },
        showOnThankYou: { type: "boolean" },
        sectionLabel: { type: "string" },
        items: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "type", "title", "subtitle", "actionLabel"],
            properties: {
              id: { type: "string" },
              type: { type: "string", enum: ["file", "discount", "link"] },
              title: { type: "string" },
              subtitle: { type: "string" },
              actionLabel: { type: "string" },
            },
          },
        },
      },
    },
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "order",
          "title",
          "subtitle",
          "required",
          "type",
          "allowMultiple",
          "variableKey",
          "defaultNumericValue",
          "options",
          "sliderConfig",
          "placeholder",
          "fileHint",
          "helper",
        ],
        properties: {
          id: { type: "string" },
          order: { type: "integer" },
          title: { type: "string" },
          subtitle: { type: "string" },
          required: { type: "boolean" },
          type: {
            type: "string",
            enum: ["single_choice", "multi_choice", "image_cards", "range_slider", "text_input", "file", "date"],
          },
          allowMultiple: { type: "boolean" },
          variableKey: { type: "string" },
          defaultNumericValue: { type: "number" },
          options: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "label", "description", "imagePrompt", "priceImpact", "numericValue"],
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                description: { type: "string" },
                imagePrompt: { type: "string" },
                priceImpact: { type: "number" },
                numericValue: { type: "number" },
              },
            },
          },
          sliderConfig: {
            type: "object",
            additionalProperties: false,
            required: ["min", "max", "step", "unit", "defaultValue"],
            properties: {
              min: { type: "number" },
              max: { type: "number" },
              step: { type: "number" },
              unit: { type: "string" },
              defaultValue: { type: "number" },
            },
          },
          placeholder: { type: "string" },
          fileHint: { type: "string" },
          helper: {
            type: "object",
            additionalProperties: false,
            required: ["enabled", "mode", "text"],
            properties: {
              enabled: { type: "boolean" },
              mode: { type: "string", enum: ["inherit"] },
              text: { type: "string" },
            },
          },
        },
      },
    },
    calculator: {
      type: "object",
      additionalProperties: false,
      required: ["enabled", "basePrice", "currency", "label"],
      properties: {
        enabled: { type: "boolean" },
        basePrice: { type: "number" },
        currency: { type: "string" },
        label: { type: "string" },
      },
    },
    leadScreen: {
      type: "object",
      additionalProperties: false,
      required: ["headline", "subheadline", "ctaText", "privacyText"],
      properties: {
        headline: { type: "string" },
        subheadline: { type: "string" },
        ctaText: { type: "string" },
        privacyText: { type: "string" },
      },
    },
    calculatingScreen: {
      type: "object",
      additionalProperties: false,
      required: ["enabled", "durationMs", "title", "steps"],
      properties: {
        enabled: { type: "boolean" },
        durationMs: { type: "number" },
        title: { type: "string" },
        steps: { type: "array", items: { type: "string" } },
      },
    },
    thankYouScreen: {
      type: "object",
      additionalProperties: false,
      required: ["headline", "subheadline", "showSummary"],
      properties: {
        headline: { type: "string" },
        subheadline: { type: "string" },
        showSummary: { type: "boolean" },
      },
    },
    resultPreview: {
      type: "object",
      additionalProperties: false,
      required: [
        "enabled",
        "template",
        "currency",
        "eyebrow",
        "defaultHeadline",
        "defaultDescription",
        "sampleDefaults",
        "rules",
        "kpis",
        "table",
        "matches",
        "audit",
        "lockBadgeText",
        "footnote",
      ],
      properties: {
        enabled: { type: "boolean" },
        template: {
          type: "string",
          enum: ["financial_forecast", "estimate_breakdown", "curated_match", "diagnostic_audit"],
        },
        currency: {
          type: "object",
          additionalProperties: false,
          required: ["symbol", "position", "decimals"],
          properties: {
            symbol: { type: "string" },
            position: { type: "string", enum: ["before", "after"] },
            decimals: { type: "integer" },
          },
        },
        eyebrow: { type: "string" },
        defaultHeadline: { type: "string" },
        defaultDescription: { type: "string" },
        sampleDefaults: {
          type: "object",
          additionalProperties: { type: "number" },
        },
        rules: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "variable", "operator", "value", "headline", "description"],
            properties: {
              id: { type: "string" },
              variable: { type: "string" },
              operator: { type: "string", enum: ["lt", "lte", "gt", "gte", "eq"] },
              value: { type: "number" },
              headline: { type: "string" },
              description: { type: "string" },
            },
          },
        },
        kpis: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "valueExpr", "label", "format", "accent"],
            properties: {
              id: { type: "string" },
              valueExpr: { type: "string" },
              label: { type: "string" },
              format: { type: "string", enum: ["currency", "percent", "number", "text"] },
              accent: { type: "boolean" },
            },
          },
        },
        table: {
          anyOf: [
            { type: "null" },
            {
              type: "object",
              additionalProperties: false,
              required: ["columns", "rows"],
              properties: {
                columns: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["key", "label", "format", "align"],
                    properties: {
                      key: { type: "string" },
                      label: { type: "string" },
                      format: { type: "string", enum: ["currency", "percent", "number", "text"] },
                      align: { type: "string", enum: ["left", "right"] },
                    },
                  },
                },
                rows: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "locked", "cells"],
                    properties: {
                      id: { type: "string" },
                      locked: { type: "boolean" },
                      cells: { type: "object", additionalProperties: { type: "string" } },
                    },
                  },
                },
              },
            },
          ],
        },
        matches: {
          anyOf: [
            { type: "null" },
            {
              type: "object",
              additionalProperties: false,
              required: ["badgeText", "items"],
              properties: {
                badgeText: { type: "string" },
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "title", "subtitle", "priceExpr", "metricText", "locked"],
                    properties: {
                      id: { type: "string" },
                      title: { type: "string" },
                      subtitle: { type: "string" },
                      priceExpr: { type: "string" },
                      metricText: { type: "string" },
                      locked: { type: "boolean" },
                    },
                  },
                },
              },
            },
          ],
        },
        audit: {
          anyOf: [
            { type: "null" },
            {
              type: "object",
              additionalProperties: false,
              required: ["scoreExpr", "scoreLabel", "impactExpr", "insights"],
              properties: {
                scoreExpr: { type: "string" },
                scoreLabel: { type: "string" },
                impactExpr: { type: "string" },
                insights: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["id", "title", "detail", "locked"],
                    properties: {
                      id: { type: "string" },
                      title: { type: "string" },
                      detail: { type: "string" },
                      locked: { type: "boolean" },
                    },
                  },
                },
              },
            },
          ],
        },
        lockBadgeText: { type: "string" },
        footnote: { type: "string" },
      },
    },
    consultant: {
      type: "object",
      additionalProperties: false,
      required: ["enabled", "defaultMode", "name", "role", "aiAvatarId", "showOnLeadScreen"],
      properties: {
        enabled: { type: "boolean" },
        defaultMode: { type: "string", enum: ["text"] },
        name: { type: "string" },
        role: { type: "string" },
        aiAvatarId: { type: "string", enum: ["alexei", "mark", "ivan", "elena", "anna", "maria"] },
        showOnLeadScreen: { type: "boolean" },
      },
    },
  },
} as const;

export function buildQuizGeneratorPrompt(language: SiteLanguage, preset: ThemePreset, prompt: string): string {
  const langConfig = getSiteLanguageConfig(language);
  const dict = getSiteDictionary(language);
  const currency = detectCurrency(prompt, language);
  const constraints = extractBriefConstraints(prompt);
  const stepDirective = constraints.exactStepCount
    ? `EXACT STEP COUNT REQUIRED: The user explicitly requested ${constraints.exactStepCount} questions/steps. You MUST generate EXACTLY ${constraints.exactStepCount} steps — no more, no fewer.`
    : "STEP COUNT: Generate 4 to 6 deeply niche-specific qualifying steps covering key parameters (scope/dimensions, style/options, timeline, budget/scale).";

  const visualDirective = constraints.wantsImageCards
    ? "IMAGE CARDS REQUIRED: The user explicitly requested visual card options. Include at least one 'image_cards' step matching their order/request, with 3–4 concrete options, each having a vivid 18–35 word English 'imagePrompt' for FLUX 4:3 photography."
    : "VISUAL CARDS: Whenever a question naturally compares visual styles, equipment, layouts, materials, or formats (e.g., bathroom style, course track, vehicle type, interior finish), prefer type 'image_cards' (3–4 options) with concrete, distinct English 'imagePrompt' values (18–35 words each, no text/logos/watermarks). Otherwise leave imagePrompt as empty string.";

  const lightingMood =
    preset === "light_minimal"
      ? "bright natural daylight"
      : preset === "editorial_warm"
        ? "warm golden architectural daylight"
        : "soft moody low-key architectural lighting";

  return [
    "You are a senior conversion funnel architect, market specialist, and native direct-response copywriter.",
    "",
    `TARGET OUTPUT LANGUAGE: ${langConfig.englishName} (${langConfig.nativeName}, code: "${language}").`,
    language === "ru"
      ? "Write every single user-facing string in sharp, natural, modern Russian marketing copy."
      : `STRICT LANGUAGE RULE: EVERY user-facing text field (title, subtitle, seoTitle, seoDescription, startScreen, giftsConfig, steps, leadScreen, calculatingScreen, thankYouScreen, resultPreview text, consultant role & helper.text) MUST be written natively in ${langConfig.englishName} (${langConfig.nativeName}). ZERO Russian or source-prompt language leaks anywhere.${
          langConfig.dir === "rtl" ? " Use clear Modern Standard Arabic tailored for RTL layouts while keeping ==...==, **...**, and {{variable}} ASCII tokens intact." : ""
        }`,
    "",
    "BRIEF-FIRST MANDATE (CRITICAL):",
    "1. Fulfill EVERY explicit constraint from the user's prompt literally (step count, question order, step types, options, offer, bonus, brand name, city/country, currency).",
    "2. Even for a short brief (e.g. turnkey bathroom renovation in Bratislava, carpet cleaning in Tbilisi), think as a domain practitioner in that exact city/market: use realistic domain terms, realistic local pricing tiers, and exact details—NEVER invent absurd inflated budgets (e.g. do NOT put 80,000 EUR for a standard bathroom remodel when realistic local budgets are 4,500–25,000 EUR).",
    "3. NEVER emit generic placeholder text such as 'Новый квиз', 'Nový kvíz', 'New Quiz', or generic fallback questions.",
    `4. ${stepDirective}`,
    `5. ${visualDirective}`,
    "",
    `LOCAL CURRENCY RULE: Use "${currency.symbol}" (position: "${currency.position}") consistently across option labels, slider units/ranges, calculator.currency, and resultPreview.currency unless the brief explicitly names another currency.`,
    "",
    "IMAGE PROMPT RULES (ALWAYS ENGLISH FOR FLUX):",
    `- heroImagePrompt (REQUIRED): Write a detailed 25–45 word English photorealistic scene prompt specifically depicting the exact subject of the user's brief (for example, a finished minimalist renovated bathroom with stone tiles and glass walk-in shower if the brief is about bathrooms — NEVER a generic kitchen or living room). Composition: wide 16:9 shot, clean uncluttered negative space on the left for text overlay, main subject on the right, ${lightingMood}. Explicitly end with: No text, no logos, no watermark.`,
    "- options[].imagePrompt: Only fill for 'image_cards' steps (distinct 4:3 photorealistic scene per option, English, ending with 'No text, no logos, no watermark.'). Set to \"\" for non-image steps.",
    "",
    "START SCREEN & COPY STRUCTURE:",
    "- startScreen.layout: 'cinematic_hero'. highlightStyle: 'badge'. ctaAnimation: 'sheen'. trustBadgePosition: 'below_cta'.",
    `- startScreen.headline: Direct-response outcome promise in ${langConfig.englishName} (NOT a question, no '?'). Wrap strictly 1–3 impact words (max 24 chars) inside ==...==.`,
    "- title: concise 2–4 word project title without == or **. brand.name: concise 2–3 word studio/company name distinct from headline.",
    "- subheadline.text: 1–2 crisp direct sentences promising tangible calculation/match outcome.",
    "- bullets.items: 4 concrete niche bullets wrapping numeric facts/timelines in **double asterisks**.",
    `- ctaText: action verb in ${langConfig.englishName} (like "${dict.startCta}"). ctaMicroText.text: "${formatQuizMicroText(constraints.exactStepCount ?? 5, language)}" (adjusted to actual step count).`,
    `- giftsConfig: relevant bonus matching brief (e.g., if user specified a free trial lesson, put that exact bonus!), sectionLabel "${dict.bonusSectionLabel}", 1 item, actionLabel in ${langConfig.englishName}.`,
    "",
    "STEPS, VARIABLES & RESULT PREVIEW FORMULAS:",
    "- Assign clean ASCII variableKey (e.g. budget, area, bath_area, scope_factor) and realistic numericValue / sliderConfig on quantitative steps.",
    "- If step type is NOT range_slider, still provide a valid dummy sliderConfig {min:0,max:100,step:1,unit:'',defaultValue:0}; if NOT image_cards, set options[].imagePrompt to \"\".",
    "- resultPreview.enabled: true. Pick best template: financial_forecast | estimate_breakdown | curated_match | diagnostic_audit.",
    "- Fill sampleDefaults with realistic default numbers for EVERY variable used in formulas (and match_count if curated_match).",
    "- Build 2–3 KPIs using only numbers, + - * /, parentheses, variableKey names, and round/floor/ceil/min/max (e.g. '=round(area * 650)').",
    "- Fill the template's body (table with >= 3 rows where 1st is locked:false and rest locked:true; OR matches with 3 items; OR audit with scoreExpr and 3 insights).",
    `- consultant: enabled true, defaultMode 'text', culturally fitting expert name for ${langConfig.englishName}, concrete role, helper.text (1–2 practical sentences, 90–155 chars, with 1 number/key phrase in **...**) on every step.`,
    `- leadScreen & thankYouScreen: native persuasive copy in ${langConfig.englishName}; calculatingScreen: { enabled: false, durationMs: 2500, title: "${dict.calculatingTitle}", steps: [3 concise phrases in ${langConfig.englishName}] }.`,
  ].join("\n");
}

function normalizedTitle(value: string): string {
  return stripMarkers(value).toLowerCase().trim();
}

const BANNED_TITLES = new Set<string>(
  [
    ...SITE_LANGUAGES.map((l) => SITE_DICTIONARIES[l.code].blankQuizTitle),
    "новый квиз",
    "nový kvíz",
    "new quiz",
    "untitled",
  ].map((s) => s.toLowerCase()),
);

const BANNED_SUBHEADLINES = new Set<string>(
  SITE_LANGUAGES.map((l) => SITE_DICTIONARIES[l.code].blankSubheadline.toLowerCase()),
);

export function validateGeneratedRelevance(input: {
  rawPayload: unknown;
  parsed: QuizSchema;
  prompt: string;
  language: SiteLanguage;
}): { ok: true } | { ok: false; reasons: string[] } {
  const reasons: string[] = [];
  const raw = input.rawPayload && typeof input.rawPayload === "object" && !Array.isArray(input.rawPayload)
    ? (input.rawPayload as Record<string, unknown>)
    : null;

  if (!raw) {
    return { ok: false, reasons: ["Model did not return a JSON object."] };
  }

  const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
  if (rawSteps.length === 0) {
    reasons.push("steps array is missing or empty.");
  }

  const rawTitle = typeof raw.title === "string" ? normalizedTitle(raw.title) : "";
  const headline = normalizedTitle(input.parsed.startScreen.headline);
  if (!rawTitle || BANNED_TITLES.has(rawTitle)) {
    reasons.push(`title "${rawTitle}" is empty or a banned blank placeholder.`);
  }
  if (!headline || headline.length < 4 || BANNED_TITLES.has(headline)) {
    reasons.push(`startScreen.headline "${headline}" is empty or a banned blank placeholder.`);
  }

  const subheadline = normalizedTitle(input.parsed.startScreen.subheadline.text);
  if (subheadline && BANNED_SUBHEADLINES.has(subheadline)) {
    reasons.push("startScreen.subheadline is a generic blank fallback.");
  }

  // Check if steps match blank fallback steps
  const dict = getSiteDictionary(input.language);
  const blankStepTitles = new Set(dict.blankSteps.map((s) => s.title.toLowerCase()));
  const matchedBlankSteps = input.parsed.steps.filter((s) => blankStepTitles.has(normalizedTitle(s.title))).length;
  if (matchedBlankSteps >= 2) {
    reasons.push("Generated steps match the generic blank fallback questions.");
  }

  // Brief constraints
  const constraints = extractBriefConstraints(input.prompt);
  if (constraints.exactStepCount !== null) {
    if (input.parsed.steps.length !== constraints.exactStepCount) {
      reasons.push(`Brief requested exactly ${constraints.exactStepCount} steps, got ${input.parsed.steps.length}.`);
    }
  } else if (input.parsed.steps.length < 3) {
    reasons.push(`Expected at least 3 meaningful steps, got ${input.parsed.steps.length}.`);
  }

  if (constraints.wantsImageCards && !input.parsed.steps.some((step) => step.type === "image_cards")) {
    reasons.push("Brief explicitly asked for image cards, but no step has type 'image_cards'.");
  }

  // Language leakage check
  if (input.language !== "ru" && input.language !== "uk") {
    const cyrillicSamples = [
      rawTitle,
      headline,
      subheadline,
      input.parsed.leadScreen.headline,
      input.parsed.thankYouScreen.headline,
      ...input.parsed.steps.map((s) => s.title),
      ...input.parsed.steps.flatMap((s) => s.options.map((o) => o.label)),
    ].filter((text) => /[А-Яа-яЁё]/.test(text));
    if (cyrillicSamples.length > 0) {
      reasons.push(`Target language "${input.language}" contains Cyrillic text leaks: ${cyrillicSamples.slice(0, 2).join(" | ")}`);
    }
  }

  // Hero image prompt validation
  const heroPrompt = typeof raw.heroImagePrompt === "string" ? raw.heroImagePrompt.trim() : "";
  if (heroPrompt.length < 18 || /[А-Яа-яЁё]/.test(heroPrompt)) {
    reasons.push("heroImagePrompt must be a descriptive English prompt (>= 18 chars, no Cyrillic).");
  }

  // Card image prompts check for image_cards steps
  for (let i = 0; i < rawSteps.length; i += 1) {
    const stepRaw = rawSteps[i];
    if (!stepRaw || typeof stepRaw !== "object") continue;
    const stepRec = stepRaw as Record<string, unknown>;
    if (stepRec.type === "image_cards") {
      const opts = Array.isArray(stepRec.options) ? stepRec.options : [];
      const validPrompts = opts.filter((o) => {
        if (!o || typeof o !== "object") return false;
        const p = (o as Record<string, unknown>).imagePrompt;
        return typeof p === "string" && p.trim().length >= 10 && !/[А-Яа-яЁё]/.test(p);
      });
      if (validPrompts.length < Math.min(2, opts.length)) {
        reasons.push(`image_cards step #${i + 1} is missing English imagePrompt values for its options.`);
      }
    }
  }

  // ResultPreview body check
  const rp = input.parsed.resultPreview;
  const hasBody = rp.kpis.length > 0 || Boolean(rp.table) || Boolean(rp.matches) || Boolean(rp.audit);
  if (!hasBody) {
    reasons.push("resultPreview must include KPIs and/or table/matches/audit data.");
  }

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}

export function extractCardImagePrompts(rawPayload: unknown, parsed: QuizSchema): CardImagePromptItem[] {
  const raw = rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload)
    ? (rawPayload as Record<string, unknown>)
    : null;
  const rawSteps = raw && Array.isArray(raw.steps) ? raw.steps : [];
  const items: CardImagePromptItem[] = [];

  for (let sIdx = 0; sIdx < parsed.steps.length; sIdx += 1) {
    const step = parsed.steps[sIdx]!;
    if (step.type !== "image_cards") continue;
    const rawStep = rawSteps[sIdx] && typeof rawSteps[sIdx] === "object" ? (rawSteps[sIdx] as Record<string, unknown>) : null;
    const rawOptions = rawStep && Array.isArray(rawStep.options) ? rawStep.options : [];
    for (let oIdx = 0; oIdx < step.options.length; oIdx += 1) {
      const option = step.options[oIdx]!;
      const rawOption = rawOptions[oIdx] && typeof rawOptions[oIdx] === "object" ? (rawOptions[oIdx] as Record<string, unknown>) : null;
      const explicit = typeof rawOption?.imagePrompt === "string" ? rawOption.imagePrompt.trim() : "";
      const prompt = explicit && !/[А-Яа-яЁё]/.test(explicit) ? explicit : "";
      if (prompt) {
        items.push({
          stepIndex: sIdx,
          stepId: step.id,
          optionIndex: oIdx,
          optionId: option.id,
          label: option.label,
          prompt,
        });
      }
    }
  }
  return items;
}

export async function generateQuizDraftPayload(input: {
  openai: OpenAI;
  prompt: string;
  preset: ThemePreset;
  language: SiteLanguage;
  agentContext?: { name: string; prompt: string } | null;
}): Promise<GeneratedQuizDraftPayload> {
  const systemPrompt = buildQuizGeneratorPrompt(input.language, input.preset, input.prompt);
  const userBase = `${input.prompt}${input.agentContext ? `\n\nAgent "${input.agentContext.name}". Role: ${input.agentContext.prompt}` : ""}`;
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userBase },
  ];

  let lastReasons: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const completion = await input.openai.chat.completions.create({
      model: QUIZ_GENERATION_MODEL,
      temperature: attempt === 1 ? 0.4 : 0.25,
      max_tokens: 4500,
      messages,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "quiz_funnel",
          strict: false,
          schema: QUIZ_GENERATION_SCHEMA,
        },
      },
    });

    const rawContent = completion.choices[0]?.message?.content?.trim() ?? "";
    if (!rawContent) {
      lastReasons = ["Model returned an empty response."];
      messages.push({ role: "user", content: "Your previous response was empty. Return the complete valid JSON object strictly matching the schema and user brief." });
      continue;
    }

    let parsedJson: Record<string, unknown> | null = null;
    try {
      const candidate = JSON.parse(rawContent) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsedJson = candidate as Record<string, unknown>;
      }
    } catch (error) {
      lastReasons = [`Invalid JSON returned by model: ${error instanceof Error ? error.message : String(error)}`];
      messages.push({ role: "assistant", content: rawContent.slice(0, 1200) });
      messages.push({
        role: "user",
        content: `Your JSON failed to parse (${lastReasons[0]}). Fix the syntax and return ONLY a complete valid JSON object matching every field.`,
      });
      continue;
    }

    if (!parsedJson) {
      lastReasons = ["Model returned a non-object JSON value."];
      messages.push({ role: "user", content: "Return a JSON object (not an array or primitive)." });
      continue;
    }

    const parsedSchema = parseQuizSchema(parsedJson, input.language);
    const validation = validateGeneratedRelevance({
      rawPayload: parsedJson,
      parsed: parsedSchema,
      prompt: input.prompt,
      language: input.language,
    });

    if (!validation.ok) {
      lastReasons = validation.reasons;
      if (attempt < 2) {
        messages.push({ role: "assistant", content: rawContent.slice(0, 2500) });
        messages.push({
          role: "user",
          content: [
            "The previous JSON failed quality validation for these exact reasons:",
            ...validation.reasons.map((r) => `- ${r}`),
            "",
            "Regenerate the complete JSON fixing ALL issues above while strictly following the original brief and target language.",
          ].join("\n"),
        });
        continue;
      }
      throw new Error(`Не удалось собрать качественный квиз по запросу: ${lastReasons.join("; ")}`);
    }

    const rawTitle = typeof parsedJson.title === "string" ? parsedJson.title : "";
    const subtitle = typeof parsedJson.subtitle === "string" ? parsedJson.subtitle.trim() : "";
    const seoTitle = typeof parsedJson.seoTitle === "string" ? parsedJson.seoTitle.trim() : "";
    const seoDescription = typeof parsedJson.seoDescription === "string" ? parsedJson.seoDescription.trim() : "";
    const heroImagePrompt = typeof parsedJson.heroImagePrompt === "string" ? parsedJson.heroImagePrompt.trim() : "";
    const cardImagePrompts = extractCardImagePrompts(parsedJson, parsedSchema);

    return {
      schema: parsedSchema,
      title: rawTitle,
      subtitle,
      seoTitle,
      seoDescription,
      heroImagePrompt,
      cardImagePrompts,
      attempts: attempt,
    };
  }

  throw new Error(`Не удалось собрать квиз после повторной попытки: ${lastReasons.join("; ")}`);
}
