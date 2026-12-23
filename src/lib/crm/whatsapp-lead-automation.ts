import { humanizeDetailKey, parseImportedDealDetails } from "@/lib/crm/csv";
import type { CrmStageTriggerConfig, WhatsAppGreetingMode } from "@/lib/crm/phase4-types";
import type { CrmDealAnswerItem } from "@/lib/crm/types";

export const DEFAULT_WA_DELAY_MIN_SEC = 15;
export const DEFAULT_WA_DELAY_MAX_SEC = 45;
export const MAX_WA_DELAY_SEC = 600;
export const MAX_TEMPLATE_VARIANTS = 5;

export const DEFAULT_WA_TEMPLATE_VARIANT =
  "Dobrý deň, {{name}}! Ďakujeme za váš dopyt. Ako vám môžem pomôcť?";

export type WhatsAppGreetingConfig = {
  agentId: string;
  greetingMode: WhatsAppGreetingMode;
  aiStylePrompt: string;
  templateVariants: string[];
  delayMinSec: number;
  delayMaxSec: number;
  skipIfExistingChat: boolean;
  createFallbackTask: boolean;
  sourceFilter: string | null;
  addressKeywords: string[];
};

export type LeadContextData = {
  dealId?: string | null;
  dealTitle?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  source?: string | null;
  sourceLabel?: string | null;
  formName?: string | null;
  campaignName?: string | null;
  adName?: string | null;
  utm?: Record<string, string>;
  answers?: CrmDealAnswerItem[];
  notes?: string | null;
  formatted?: string;
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s || null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

// ---------------------------------------------------------------------------
// Phone normalization (E.164 & WhatsApp digits)
// ---------------------------------------------------------------------------

/**
 * Normalizes a lead phone number to E.164 format (`+421...`, `+420...`, `+380...`, etc.).
 * Returns `null` when input is empty or not a valid international phone number.
 */
export function normalizeLeadPhone(
  raw: string | null | undefined,
  options?: { defaultCountryCode?: string },
): string | null {
  if (typeof raw !== "string") return null;

  // Strip invisible Unicode bidi/zero-width marks and whitespace
  const cleaned = raw
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
    .trim();
  if (!cleaned) return null;

  // Reject values containing letters (besides optional extension markers handled below)
  const beforeExt = cleaned.split(/\s*(?:ext\.?|доб\.?|#)/i)[0] ?? cleaned;
  const compact = beforeExt.replace(/[\s().\-\/\u00A0]+/g, "");
  if (!compact) return null;

  let candidate = compact;
  if (candidate.startsWith("00")) {
    candidate = `+${candidate.slice(2)}`;
  }

  const hasPlus = candidate.startsWith("+");
  const digits = candidate.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;

  // RU/KZ 11-digit mobile without '+' starting with 89xxxxxxxxx
  if (!hasPlus && digits.length === 11 && digits.startsWith("89")) {
    return `+7${digits.slice(1)}`;
  }

  // Local leading single '0' (e.g. 0901 234 567 in SK/CZ)
  if (!hasPlus && digits.startsWith("0")) {
    const cc = options?.defaultCountryCode?.replace(/\D/g, "") ?? "";
    if (!cc) return null;
    const national = digits.replace(/^0+/, "");
    const combined = `${cc}${national}`;
    if (combined.length < 7 || combined.length > 15) return null;
    return `+${combined}`;
  }

  return `+${digits}`;
}

export function phoneToWhatsAppDigits(
  raw: string | null | undefined,
  options?: { defaultCountryCode?: string },
): string | null {
  const e164 = normalizeLeadPhone(raw, options);
  if (!e164) return null;
  const digits = e164.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
}

// ---------------------------------------------------------------------------
// Q&A / Form details parser (array, object, multiline string, Meta field_data)
// ---------------------------------------------------------------------------

function coerceAnswerText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => coerceAnswerText(item))
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

/**
 * Parses lead form Q&A details in any of the supported formats:
 * 1) Array: `[{ question, answer }]`, `[{ questionTitle, answerText }]`, `[{ label, value }]`, or Meta `[{ name, values: [...] }]`
 * 2) Object: `{ "key_name": "value" }`
 * 3) Multiline string: `"key_name: value\nother_key: value2"` (reuses `parseImportedDealDetails`)
 */
export function parseLeadFormDetails(input: unknown): CrmDealAnswerItem[] {
  if (input === null || input === undefined) return [];

  if (typeof input === "string") {
    return parseImportedDealDetails(input);
  }

  if (Array.isArray(input)) {
    const items: CrmDealAnswerItem[] = [];
    for (let i = 0; i < input.length && items.length < 40; i += 1) {
      const entry = asRecord(input[i]);
      const rawQuestion =
        str(entry.questionTitle) ||
        str(entry.question) ||
        str(entry.label) ||
        str(entry.name) ||
        str(entry.key);
      const rawAnswer =
        entry.answerText !== undefined
          ? entry.answerText
          : entry.answer !== undefined
            ? entry.answer
            : entry.values !== undefined
              ? entry.values
              : entry.value;
      const answerText = coerceAnswerText(rawAnswer).slice(0, 4000);
      const questionTitle = rawQuestion ? humanizeDetailKey(rawQuestion).slice(0, 240) : "";
      if (!questionTitle && !answerText) continue;
      items.push({
        questionId: str(entry.questionId || entry.stepId) || `lead_detail_${items.length + 1}`,
        questionTitle,
        answerText,
      });
    }
    return items;
  }

  if (typeof input === "object") {
    const obj = input as Record<string, unknown>;
    const items: CrmDealAnswerItem[] = [];
    for (const [rawKey, rawVal] of Object.entries(obj)) {
      if (items.length >= 40) break;
      const answerText = coerceAnswerText(rawVal).slice(0, 4000);
      const questionTitle = humanizeDetailKey(rawKey).slice(0, 240);
      if (!questionTitle && !answerText) continue;
      if (!answerText) continue;
      items.push({
        questionId: `lead_detail_${items.length + 1}`,
        questionTitle,
        answerText,
      });
    }
    return items;
  }

  return [];
}

// ---------------------------------------------------------------------------
// Config normalization & filter matching
// ---------------------------------------------------------------------------

export function parseAddressKeywords(raw: unknown): string[] {
  const parts = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string")
    : typeof raw === "string"
      ? raw.split(/[,;\n]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim().slice(0, 80);
    if (!trimmed) continue;
    const key = stripDiacritics(trimmed).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 40) break;
  }
  return out;
}

export function normalizeWhatsAppGreetingConfig(
  raw: unknown,
): WhatsAppGreetingConfig {
  const obj = asRecord(raw);
  const greetingMode: WhatsAppGreetingMode =
    obj.greetingMode === "template" ? "template" : "ai";

  const rawMin = clampInt(
    obj.delayMinSec,
    0,
    MAX_WA_DELAY_SEC,
    DEFAULT_WA_DELAY_MIN_SEC,
  );
  const rawMax = clampInt(
    obj.delayMaxSec,
    0,
    MAX_WA_DELAY_SEC,
    DEFAULT_WA_DELAY_MAX_SEC,
  );
  const delayMinSec = Math.min(rawMin, rawMax);
  const delayMaxSec = Math.max(rawMin, rawMax);

  const rawVariants = Array.isArray(obj.templateVariants)
    ? obj.templateVariants
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim().slice(0, 1200))
        .filter(Boolean)
        .slice(0, MAX_TEMPLATE_VARIANTS)
    : [];

  const sourceFilterRaw = str(obj.sourceFilter).toLowerCase().slice(0, 80);

  return {
    agentId: str(obj.agentId),
    greetingMode,
    aiStylePrompt: str(obj.aiStylePrompt).slice(0, 600),
    templateVariants:
      rawVariants.length > 0 ? rawVariants : [DEFAULT_WA_TEMPLATE_VARIANT],
    delayMinSec,
    delayMaxSec,
    skipIfExistingChat: obj.skipIfExistingChat !== false,
    createFallbackTask: obj.createFallbackTask !== false,
    sourceFilter: sourceFilterRaw || null,
    addressKeywords: parseAddressKeywords(obj.addressKeywords),
  };
}

function sourcesMatch(filterRaw: string, dealSourceRaw: string, dealSourceLabel?: string | null): boolean {
  const filter = filterRaw.trim().toLowerCase();
  if (!filter || filter === "all") return true;

  const dealSource = dealSourceRaw.trim().toLowerCase();
  const label = (dealSourceLabel ?? "").trim().toLowerCase();

  if (dealSource === filter) return true;

  const metaGroup = new Set(["facebook_lead_ads", "meta_lead_ads", "facebook", "meta"]);
  if (metaGroup.has(filter) && metaGroup.has(dealSource)) return true;

  if (filter === "rest_api" || filter === "webhook") {
    if (dealSource === "webhook" || dealSource === "rest_api") return true;
    if (label === "rest api") return true;
  }

  return false;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function matchesAddressKeywords(
  address: string | null | undefined,
  keywords: readonly string[],
): boolean {
  if (keywords.length === 0) return true;
  const rawAddress = typeof address === "string" ? address.trim() : "";
  if (!rawAddress) return false;

  const normalizedAddress = stripDiacritics(rawAddress).toLowerCase();

  for (const kw of keywords) {
    const normKw = stripDiacritics(kw.trim()).toLowerCase();
    if (!normKw) continue;
    if (normKw.length <= 2) {
      const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(normKw)}(?:$|[^a-z0-9])`, "i");
      if (re.test(normalizedAddress)) return true;
    } else if (normalizedAddress.includes(normKw)) {
      return true;
    }
  }
  return false;
}

export function matchesGreetingRuleFilters(
  rule: {
    pipelineId?: string | null;
    stageId?: string | null;
    config: CrmStageTriggerConfig;
  },
  deal: {
    pipelineId: string;
    stageId: string;
    source: string;
    sourceLabel?: string | null;
    address?: string | null;
  },
): { matched: boolean; reason?: string } {
  const rulePipeline = str(rule.pipelineId);
  if (rulePipeline && rulePipeline !== deal.pipelineId) {
    return { matched: false, reason: "pipeline" };
  }

  const ruleStage = str(rule.stageId);
  if (ruleStage && ruleStage !== deal.stageId) {
    return { matched: false, reason: "stage" };
  }

  const sourceFilter = str(rule.config.sourceFilter);
  if (sourceFilter && !sourcesMatch(sourceFilter, deal.source, deal.sourceLabel)) {
    return { matched: false, reason: "source" };
  }

  const keywords = parseAddressKeywords(rule.config.addressKeywords);
  if (keywords.length > 0 && !matchesAddressKeywords(deal.address, keywords)) {
    return { matched: false, reason: "address" };
  }

  return { matched: true };
}

// ---------------------------------------------------------------------------
// Templates, anti-ban timing & AI context builders
// ---------------------------------------------------------------------------

export function formatFormAnswersSummary(
  items: readonly CrmDealAnswerItem[] | undefined,
  maxItems = 10,
): string {
  if (!items || items.length === 0) return "";
  return items
    .slice(0, maxItems)
    .map((item) => {
      const q = item.questionTitle ? humanizeDetailKey(item.questionTitle) : "";
      const a = str(item.answerText);
      if (q && a) return `${q}: ${a}`;
      return a || q;
    })
    .filter(Boolean)
    .join("\n");
}

export function renderGreetingTemplate(
  template: string,
  vars: {
    name?: string | null;
    address?: string | null;
    dealTitle?: string | null;
    formName?: string | null;
    formSummary?: string | null;
  },
): string {
  const replaced = template
    .replace(/\{\{\s*name\s*\}\}/gi, str(vars.name))
    .replace(/\{\{\s*address\s*\}\}/gi, str(vars.address))
    .replace(/\{\{\s*deal_title\s*\}\}/gi, str(vars.dealTitle))
    .replace(/\{\{\s*form_name\s*\}\}/gi, str(vars.formName))
    .replace(/\{\{\s*form_summary\s*\}\}/gi, str(vars.formSummary));

  return replaced
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 1500);
}

export function pickRandomTemplateVariant(
  variants: readonly string[],
  random: () => number = Math.random,
): string {
  const valid = variants.map((v) => v.trim()).filter(Boolean);
  if (valid.length === 0) return DEFAULT_WA_TEMPLATE_VARIANT;
  const idx = Math.min(valid.length - 1, Math.max(0, Math.floor(random() * valid.length)));
  return valid[idx]!;
}

export function computeAntiBanDelayMs(
  minSec: number,
  maxSec: number,
  random: () => number = Math.random,
): number {
  const safeMin = clampInt(minSec, 0, MAX_WA_DELAY_SEC, DEFAULT_WA_DELAY_MIN_SEC);
  const safeMax = clampInt(maxSec, 0, MAX_WA_DELAY_SEC, DEFAULT_WA_DELAY_MAX_SEC);
  const lo = Math.min(safeMin, safeMax);
  const hi = Math.max(safeMin, safeMax);
  const delaySec = lo + random() * (hi - lo);
  return Math.round(delaySec * 1000);
}

export function computeTypingDurationMs(random: () => number = Math.random): number {
  const r = Math.min(1, Math.max(0, random()));
  return Math.round(2000 + r * 2000);
}

export function buildLeadAgentContext(lead: LeadContextData): string {
  const lines: string[] = [];
  if (str(lead.name)) lines.push(`Имя клиента: ${str(lead.name)}`);
  if (str(lead.phone)) lines.push(`Телефон: ${str(lead.phone)}`);
  if (str(lead.email)) lines.push(`Email: ${str(lead.email)}`);
  if (str(lead.address)) lines.push(`Адрес / регион: ${str(lead.address)}`);
  if (str(lead.sourceLabel) || str(lead.source)) {
    lines.push(`Источник: ${str(lead.sourceLabel) || str(lead.source)}`);
  }
  if (str(lead.formName)) lines.push(`Форма: ${str(lead.formName)}`);
  if (str(lead.campaignName)) lines.push(`Кампания: ${str(lead.campaignName)}`);
  if (str(lead.adName)) lines.push(`Объявление: ${str(lead.adName)}`);

  const utmEntries = Object.entries(lead.utm ?? {}).filter(
    ([k, v]) =>
      typeof v === "string" &&
      v.trim() &&
      k !== "external_id" &&
      k !== "form_name" &&
      k !== "campaign_name" &&
      k !== "ad_name",
  );
  if (utmEntries.length > 0) {
    lines.push(`UTM: ${utmEntries.map(([k, v]) => `${k}=${v}`).join(", ")}`);
  }

  if (lead.answers && lead.answers.length > 0) {
    lines.push("Ответы лид-формы:");
    for (const item of lead.answers.slice(0, 30)) {
      const q = item.questionTitle ? humanizeDetailKey(item.questionTitle) : "Деталь";
      const a = str(item.answerText);
      if (a) lines.push(`- ${q} → ${a}`);
    }
  }

  if (str(lead.notes)) {
    lines.push(`Заметка: ${str(lead.notes)}`);
  }

  return lines.join("\n").slice(0, 4000);
}

export function formatLeadContextSystemBlock(formattedText: string): string {
  const clean = formattedText.trim();
  if (!clean) return "";
  return [
    "[КОНТЕКСТ ЗАЯВКИ КЛИЕНТА ИЗ CRM]",
    clean,
    "Инструкция: клиент уже заполнил эту заявку — ты знаешь все указанные выше данные. НЕ переспрашивай базовые вопросы, ответы на которые уже есть выше. Продолжай диалог естественно, опираясь на заявку.",
    "[КОНЕЦ КОНТЕКСТА ЗАЯВКИ]",
  ].join("\n");
}

export function buildAiGreetingMessages(input: {
  agentSystemPrompt: string;
  leadContext: string;
  stylePrompt?: string | null;
}): Array<{ role: "system" | "user"; content: string }> {
  const systemParts = [
    input.agentSystemPrompt.trim() || "You are a helpful sales assistant.",
    "",
    "ЗАДАЧА: Напиши ПЕРВОЕ входящее сообщение клиенту в WhatsApp после получения его заявки.",
    "ЖЁСТКИЕ ПРАВИЛА:",
    "- Сообщение должно быть коротким (2–3 предложения), живым, тёплым и человеческим — без канцелярита и спам-клише.",
    "- НЕ используй Markdown (никаких **, #, списков и буллетов).",
    "- НЕ перечисляй всю анкету сухо: естественно упомяни 1–2 ключевые детали из заявки (например, услугу/объём/регион) и задай ОДИН лёгкий уточняющий вопрос.",
    "- Язык сообщения: если указан в стиле/промпте — используй его; иначе отвечай на языке заявки/промпта.",
    "- Верни ТОЛЬКО готовый текст сообщения для отправки в WhatsApp, без кавычек и пояснений.",
  ];
  if (strOrNull(input.stylePrompt)) {
    systemParts.push(`ДОПОЛНИТЕЛЬНОЕ УКАЗАНИЕ ПО СТИЛЮ: ${str(input.stylePrompt)}`);
  }

  const userParts = [
    "Данные новой заявки:",
    input.leadContext || "Клиент оставил заявку на консультацию.",
    "",
    "Сформируй уникальное первое сообщение в WhatsApp.",
  ];

  return [
    { role: "system", content: systemParts.join("\n") },
    { role: "user", content: userParts.join("\n") },
  ];
}
