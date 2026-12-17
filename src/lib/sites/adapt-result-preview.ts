import { detectCurrency } from "@/lib/sites/currency";
import { getSiteDictionary, getSiteLanguageConfig, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { previewFormulasOk } from "@/lib/sites/quiz-calculator";
import {
  blankQuiz,
  parseQuizSchema,
  type QuizSchema,
  type QuizStep,
  type QuizStepType,
  type ResultPreview,
  type ResultTemplate,
  type SliderConfig,
} from "@/lib/sites/quiz-schema";

export type AdaptQuestionOptionInput = {
  id: string;
  label: string;
  numericValue?: number;
};

export type AdaptQuestionInput = {
  id: string;
  type: QuizStepType;
  title: string;
  variableKey?: string;
  defaultNumericValue?: number;
  sliderConfig?: SliderConfig;
  options: AdaptQuestionOptionInput[];
};

export type StepOptionBinding = {
  optionId: string;
  numericValue: number;
};

export type StepBinding = {
  stepId: string;
  variableKey: string;
  defaultNumericValue: number;
  options: StepOptionBinding[];
};

export type MissingQuestionsAdvice = {
  needed: boolean;
  summary: string;
  suggestedQuestions: string[];
};

export type AdaptResultPayload = {
  resultPreview: ResultPreview;
  stepBindings: StepBinding[];
  missingQuestionsAdvice: MissingQuestionsAdvice;
};

export function resolveAdaptCurrency(
  requested: Partial<ResultPreview["currency"]> | undefined,
  fallbackSource: string,
  language: SiteLanguage,
): ResultPreview["currency"] {
  const symbol = typeof requested?.symbol === "string" ? requested.symbol.trim().slice(0, 8) : "";
  if (symbol) {
    const position: "before" | "after" =
      requested?.position === "before" || requested?.position === "after"
        ? requested.position
        : symbol === "₸" || symbol === "₽" || symbol === "€"
          ? "after"
          : "before";
    const rawDecimals = typeof requested?.decimals === "number" && Number.isFinite(requested.decimals) ? requested.decimals : 0;
    const decimals = Math.min(2, Math.max(0, Math.round(rawDecimals)));
    return { symbol, position, decimals };
  }
  const detected = detectCurrency(fallbackSource, language);
  return {
    symbol: detected.symbol,
    position: detected.position,
    decimals: 0,
  };
}

export const ADAPT_RESULT_PREVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "eyebrow",
    "defaultHeadline",
    "defaultDescription",
    "footnote",
    "lockBadgeText",
    "loaderSteps",
    "kpis",
    "table",
    "matches",
    "audit",
    "sampleDefaults",
    "stepBindings",
    "missingQuestionsAdvice",
  ],
  properties: {
    eyebrow: { type: "string" },
    defaultHeadline: { type: "string" },
    defaultDescription: { type: "string" },
    footnote: { type: "string" },
    lockBadgeText: { type: "string" },
    loaderSteps: { type: "array", items: { type: "string" } },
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
                  cells: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      required: ["key", "value"],
                      properties: {
                        key: { type: "string" },
                        value: { type: "string" },
                      },
                    },
                  },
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
    sampleDefaults: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "value"],
        properties: {
          key: { type: "string" },
          value: { type: "number" },
        },
      },
    },
    stepBindings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["stepId", "variableKey", "defaultNumericValue", "options"],
        properties: {
          stepId: { type: "string" },
          variableKey: { type: "string" },
          defaultNumericValue: { type: "number" },
          options: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["optionId", "numericValue"],
              properties: {
                optionId: { type: "string" },
                numericValue: { type: "number" },
              },
            },
          },
        },
      },
    },
    missingQuestionsAdvice: {
      type: "object",
      additionalProperties: false,
      required: ["needed", "summary", "suggestedQuestions"],
      properties: {
        needed: { type: "boolean" },
        summary: { type: "string" },
        suggestedQuestions: { type: "array", items: { type: "string" } },
      },
    },
  },
} as const;

export function buildAdaptResultSystemPrompt(input: {
  language: SiteLanguage;
  template: ResultTemplate;
  currency: ResultPreview["currency"];
  presetId?: string | null;
}): string {
  const langConfig = getSiteLanguageConfig(input.language);
  const templateRules =
    input.template === "curated_match"
      ? [
          "- Template is 'curated_match': return kpis: [], table: null, audit: null.",
          "- Return matches with badgeText containing {{match_count}} in the target language and 3 to 4 items.",
          "- items[0].locked MUST be false; items[1..n].locked MUST be true.",
          "- Every item MUST have concrete niche title, non-empty subtitle, metricText, and priceExpr starting with '='.",
        ]
      : input.template === "diagnostic_audit"
        ? [
            "- Template is 'diagnostic_audit': return kpis: [], table: null, matches: null.",
            "- Return audit with scoreExpr (0..100 formula or number), scoreLabel, impactExpr, and 3 to 4 insights.",
            "- insights[0].locked MUST be false; insights[1..n].locked MUST be true.",
          ]
        : [
            `- Template is '${input.template}': return matches: null, audit: null.`,
            "- Return 2 to 3 KPIs in kpis[] (at most 3). First KPI has accent: true.",
            "- Return table with 2 to 4 columns (each column key is lowercase ASCII [a-z0-9_]) and 3 to 4 rows.",
            "- In table.rows[], rows[0].locked MUST be false, and rows[1..n].locked MUST be true.",
            "- Every row.cells[] MUST contain an entry { key, value } for EVERY column key in table.columns[].",
            "- Text column cells are short natural niche labels in the target language (NOT formulas).",
            "- Numeric/currency/percent column cells start with '=' and use valid arithmetic expressions.",
          ];

  return [
    "You are a senior conversion funnel architect and calculator designer.",
    `Task: Adapt the quiz result preview and bind quantitative quiz steps strictly to the user's niche, language, currency, and template '${input.template}'${input.presetId ? ` (preset context: ${input.presetId})` : ""}.`,
    "",
    `TARGET QUIZ LANGUAGE (STRICT): ${langConfig.englishName} (${langConfig.nativeName}, code "${input.language}").`,
    "- Every visible string in resultPreview (eyebrow, defaultHeadline, defaultDescription, footnote, lockBadgeText, loaderSteps, kpis[].label, table.columns[].label, text cells, matches.*, audit.*) MUST be written natively in this target language with ZERO English or Russian leaks (unless the target language itself is English or Russian).",
    `- Currency to use for money values: symbol "${input.currency.symbol}", position "${input.currency.position}". Do NOT invent another currency.`,
    "",
    "STRICT FORMAT ENUM RULES (CRITICAL):",
    '- Every kpis[].format and table.columns[].format MUST be strictly one of: "currency" | "percent" | "number" | "text".',
    '- Durations (days, weeks, months, years), counts, pieces, area, scores -> strictly format: "number". NEVER use "currency" for days/months/counts!',
    '- Percentages, yields, rates, discounts -> strictly format: "percent".',
    '- Monetary amounts, budgets, prices, estimates -> strictly format: "currency".',
    '- Stage names, scenario titles, category labels -> strictly format: "text".',
    "",
    "STEP BINDINGS & FORMULAS:",
    "- Inspect the passed questions[] array (id, type, title, variableKey, sliderConfig, options[{id, label, numericValue}]).",
    "- For each quantitative question (area, size, budget, style/complexity multiplier, urgency, tier, quantity, etc.), emit an entry in stepBindings[] using the EXACT step.id (as stepId) and EXACT option.id (as optionId).",
    "- Assign clean lowercase ASCII variableKey names (e.g. area, bath_area, budget, tier_factor, weeks) and realistic numericValue for EVERY option in that step + a sensible defaultNumericValue for the step.",
    "- NEVER change or rewrite question titles or option labels — you only return numeric bindings.",
    "- All formulas (starting with '=') in kpis, table, matches, and audit MUST use ONLY variables from stepBindings[].variableKey and/or constants defined in sampleDefaults[], numbers, + - * / (), and round/floor/ceil/min/max.",
    "- Populate sampleDefaults[] with realistic non-zero numeric defaults for EVERY variable used in any formula (including constants like rate_m2, base_days, etc., and match_count for curated_match).",
    "",
    "TEMPLATE STRUCTURE RULES:",
    ...templateRules,
    "- loaderSteps must contain 3 concise status strings in the target quiz language.",
    "",
    "MISSING QUESTIONS ADVICE (ALWAYS IN RUSSIAN FOR STUDIO UI):",
    "- Evaluate whether the passed questions[] actually have enough quantitative parameters to drive a real niche calculation for this template.",
    "- If questions.length === 0 or key niche calculation parameters are missing (e.g. no area/budget/scope questions exist), set missingQuestionsAdvice: { needed: true, summary: '<1-2 short sentences in Russian explaining what is missing>', suggestedQuestions: ['<1-3 concrete Russian question ideas with suggested step type>'] } while STILL returning a complete, valid resultPreview using sampleDefaults.",
    "- If existing questions are sufficient for a live calculation, return missingQuestionsAdvice: { needed: false, summary: '', suggestedQuestions: [] }.",
  ].join("\n");
}

function cleanVarKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);
}

export function applyStepBindings(steps: QuizStep[], bindings: StepBinding[]): QuizStep[] {
  if (!Array.isArray(bindings) || bindings.length === 0) return steps;
  const byStepId = new Map<string, StepBinding>();
  for (const item of bindings) {
    if (item.stepId && item.variableKey) byStepId.set(item.stepId, item);
  }
  if (byStepId.size === 0) return steps;

  return steps.map((step) => {
    const binding = byStepId.get(step.id);
    if (!binding) return step;
    const key = cleanVarKey(binding.variableKey);
    if (!key) return step;
    const optionMap = new Map(binding.options.map((item) => [item.optionId, item.numericValue]));
    return {
      ...step,
      variableKey: key,
      ...(Number.isFinite(binding.defaultNumericValue) ? { defaultNumericValue: binding.defaultNumericValue } : {}),
      options: step.options.map((option) => {
        const nextVal = optionMap.get(option.id);
        return typeof nextVal === "number" && Number.isFinite(nextVal)
          ? { ...option, numericValue: nextVal }
          : option;
      }),
    };
  });
}

function normalizeSampleDefaults(raw: unknown): Record<string, number> {
  const result: Record<string, number> = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const key = typeof entry.key === "string" ? cleanVarKey(entry.key) : "";
      const val = typeof entry.value === "number" ? entry.value : Number(entry.value);
      if (key && Number.isFinite(val)) result[key] = val;
    }
    return result;
  }
  if (raw && typeof raw === "object") {
    for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
      const key = cleanVarKey(rawKey);
      const val = typeof rawVal === "number" ? rawVal : Number(rawVal);
      if (key && Number.isFinite(val)) result[key] = val;
    }
  }
  return result;
}

function normalizeTableCells(rawCells: unknown): Record<string, string> {
  const cells: Record<string, string> = {};
  if (Array.isArray(rawCells)) {
    for (const item of rawCells) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const key = typeof entry.key === "string" ? cleanVarKey(entry.key) : "";
      const val = typeof entry.value === "string" ? entry.value.trim() : typeof entry.value === "number" ? String(entry.value) : "";
      if (key && val) cells[key] = val;
    }
    return cells;
  }
  if (rawCells && typeof rawCells === "object") {
    for (const [rawKey, rawVal] of Object.entries(rawCells as Record<string, unknown>)) {
      const key = cleanVarKey(rawKey);
      const val = typeof rawVal === "string" ? rawVal.trim() : typeof rawVal === "number" ? String(rawVal) : "";
      if (key && val) cells[key] = val;
    }
  }
  return cells;
}

function normalizeStepBindings(raw: unknown, questions: AdaptQuestionInput[]): StepBinding[] {
  if (!Array.isArray(raw) || questions.length === 0) return [];
  const questionMap = new Map(questions.map((item) => [item.id, item]));
  const usedKeys = new Set<string>();
  const bindings: StepBinding[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const stepId = typeof entry.stepId === "string" ? entry.stepId.trim() : "";
    const question = questionMap.get(stepId);
    if (!question) continue;
    const key = cleanVarKey(typeof entry.variableKey === "string" ? entry.variableKey : question.variableKey ?? "");
    if (!key || usedKeys.has(key)) continue;
    usedKeys.add(key);

    const rawDefault = typeof entry.defaultNumericValue === "number" ? entry.defaultNumericValue : Number(entry.defaultNumericValue);
    const defaultNumericValue = Number.isFinite(rawDefault)
      ? rawDefault
      : question.defaultNumericValue ?? question.sliderConfig?.defaultValue ?? 0;

    const optionIds = new Set(question.options.map((opt) => opt.id));
    const options: StepOptionBinding[] = [];
    if (Array.isArray(entry.options)) {
      for (const opt of entry.options) {
        if (!opt || typeof opt !== "object") continue;
        const optRec = opt as Record<string, unknown>;
        const optionId = typeof optRec.optionId === "string" ? optRec.optionId.trim() : "";
        const num = typeof optRec.numericValue === "number" ? optRec.numericValue : Number(optRec.numericValue);
        if (optionId && optionIds.has(optionId) && Number.isFinite(num)) {
          options.push({ optionId, numericValue: num });
        }
      }
    }

    bindings.push({ stepId, variableKey: key, defaultNumericValue, options });
  }
  return bindings;
}

function normalizeMissingQuestionsAdvice(raw: unknown, questionsCount: number): MissingQuestionsAdvice {
  const rec = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const suggestedQuestions = Array.isArray(rec.suggestedQuestions)
    ? rec.suggestedQuestions
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, 140))
        .filter(Boolean)
        .slice(0, 3)
    : [];
  const summary = typeof rec.summary === "string" ? rec.summary.trim().slice(0, 280) : "";
  const needed = rec.needed === true || (questionsCount === 0 && rec.needed !== false);

  if (!needed) {
    return { needed: false, summary: "", suggestedQuestions: [] };
  }
  return {
    needed: true,
    summary:
      summary ||
      (questionsCount === 0
        ? "В квизе пока нет вопросов, поэтому сейчас показываются демонстрационные цифры."
        : "В текущих вопросах не хватает числовых параметров для живого расчёта под эту нишу."),
    suggestedQuestions,
  };
}

export function normalizeAdaptedResult(
  raw: unknown,
  ctx: {
    template: ResultTemplate;
    language: SiteLanguage;
    currency: ResultPreview["currency"];
    presetId?: string | null;
    questions: AdaptQuestionInput[];
    baseSteps?: QuizStep[];
    revealFullResultOnThankYou?: boolean;
    loaderEnabled?: boolean;
  },
): { ok: true; data: AdaptResultPayload } | { ok: false; reasons: string[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reasons: ["Model response is not a JSON object."] };
  }
  const generated = raw as Record<string, unknown>;
  const language = normalizeSiteLanguage(ctx.language);
  const dict = getSiteDictionary(language);
  const reasons: string[] = [];

  const stepBindings = normalizeStepBindings(generated.stepBindings, ctx.questions);
  const sampleDefaults = normalizeSampleDefaults(generated.sampleDefaults);
  if (ctx.template === "curated_match" && sampleDefaults.match_count === undefined) {
    sampleDefaults.match_count = 6;
  }

  const rawLoaderSteps = Array.isArray(generated.loaderSteps)
    ? generated.loaderSteps.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean).slice(0, 3)
    : [];
  const loaderSteps = rawLoaderSteps.length > 0 ? rawLoaderSteps : [...dict.calculatingSteps];

  const rawTable =
    generated.table && typeof generated.table === "object" && !Array.isArray(generated.table)
      ? (generated.table as Record<string, unknown>)
      : null;

  const convertedTable = rawTable
    ? {
        columns: rawTable.columns,
        rows: Array.isArray(rawTable.rows)
          ? rawTable.rows.map((row) => {
              if (!row || typeof row !== "object") return row;
              const rowRec = row as Record<string, unknown>;
              return {
                ...rowRec,
                cells: normalizeTableCells(rowRec.cells),
              };
            })
          : [],
      }
    : null;

  const fallbackQuiz = blankQuiz(undefined, language);
  const baseSteps = ctx.baseSteps ?? fallbackQuiz.steps;
  const boundSteps = applyStepBindings(baseSteps, stepBindings);

  const parsed = parseQuizSchema(
    {
      ...fallbackQuiz,
      language,
      steps: boundSteps.length > 0 ? boundSteps : fallbackQuiz.steps,
      resultPreview: {
        enabled: true,
        template: ctx.template,
        ...(ctx.presetId ? { presetId: ctx.presetId } : {}),
        currency: ctx.currency,
        loader: {
          enabled: ctx.loaderEnabled !== false,
          durationMs: 1300,
          steps: loaderSteps,
        },
        eyebrow: typeof generated.eyebrow === "string" && generated.eyebrow.trim() ? generated.eyebrow : dict.resultEyebrow,
        defaultHeadline: generated.defaultHeadline,
        defaultDescription: generated.defaultDescription,
        footnote: typeof generated.footnote === "string" && generated.footnote.trim() ? generated.footnote : dict.resultFootnote,
        lockBadgeText:
          typeof generated.lockBadgeText === "string" && generated.lockBadgeText.trim()
            ? generated.lockBadgeText
            : dict.resultLockBadge,
        rules: [],
        sampleDefaults,
        kpis: ctx.template === "curated_match" || ctx.template === "diagnostic_audit" ? [] : generated.kpis,
        table: ctx.template === "financial_forecast" || ctx.template === "estimate_breakdown" ? convertedTable : null,
        matches: ctx.template === "curated_match" ? generated.matches : null,
        audit: ctx.template === "diagnostic_audit" ? generated.audit : null,
        revealFullResultOnThankYou: ctx.revealFullResultOnThankYou === true,
      },
    },
    language,
  );

  const preview: ResultPreview = {
    ...parsed.resultPreview,
    enabled: true,
    template: ctx.template,
    ...(ctx.presetId ? { presetId: ctx.presetId } : {}),
    currency: ctx.currency,
    revealFullResultOnThankYou: ctx.revealFullResultOnThankYou === true,
  };

  if (!preview.defaultHeadline.trim()) {
    reasons.push("defaultHeadline must not be empty.");
  }

  if (ctx.template === "financial_forecast" || ctx.template === "estimate_breakdown") {
    preview.matches = null;
    preview.audit = null;
    if (preview.kpis.length === 0) {
      reasons.push("At least 1 KPI card is required.");
    }
    if (!preview.table || preview.table.columns.length < 2 || preview.table.rows.length < 3) {
      reasons.push("Table must contain at least 2 columns and 3 rows.");
    } else {
      preview.table = {
        columns: preview.table.columns,
        rows: preview.table.rows.slice(0, 4).map((row, index) => ({
          ...row,
          locked: index > 0,
        })),
      };
      for (const row of preview.table.rows) {
        for (const col of preview.table.columns) {
          if (!(row.cells[col.key] ?? "").trim()) {
            reasons.push(`Row "${row.id}" is missing cell value for column "${col.key}".`);
          }
        }
      }
    }
  } else if (ctx.template === "curated_match") {
    preview.kpis = [];
    preview.table = null;
    preview.audit = null;
    if (!preview.matches || preview.matches.items.length < 3) {
      reasons.push("curated_match requires at least 3 match items.");
    } else {
      preview.matches = {
        ...preview.matches,
        items: preview.matches.items.slice(0, 4).map((item, index) => ({
          ...item,
          locked: index > 0,
        })),
      };
      if (preview.matches.items.some((item) => !item.subtitle.trim() || !item.priceExpr.trim())) {
        reasons.push("Each match item must have a non-empty subtitle and priceExpr.");
      }
    }
  } else if (ctx.template === "diagnostic_audit") {
    preview.kpis = [];
    preview.table = null;
    preview.matches = null;
    if (!preview.audit || preview.audit.insights.length < 3) {
      reasons.push("diagnostic_audit requires at least 3 insights.");
    } else {
      preview.audit = {
        ...preview.audit,
        insights: preview.audit.insights.slice(0, 4).map((item, index) => ({
          ...item,
          locked: index > 0,
        })),
      };
    }
  }

  const probeSchema: QuizSchema = {
    ...parsed,
    steps: boundSteps,
    resultPreview: preview,
  };
  if (!previewFormulasOk(probeSchema)) {
    reasons.push("One or more formulas failed evaluation against bound variables and sampleDefaults.");
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  return {
    ok: true,
    data: {
      resultPreview: preview,
      stepBindings,
      missingQuestionsAdvice: normalizeMissingQuestionsAdvice(generated.missingQuestionsAdvice, ctx.questions.length),
    },
  };
}
