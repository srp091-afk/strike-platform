import type {
  CrmDealAnswersPayload,
  CrmDealSource,
  CrmDealsKpi,
  CrmStage,
  CrmStageStats,
  CrmStageType,
} from "@/lib/crm/types";
import { CRM_CURRENCIES, CRM_STAGE_TYPES, DEFAULT_LOST_REASONS } from "@/lib/crm/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isCrmUuid(value: string | null | undefined): boolean {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function normalizePhone(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "").slice(0, 20);
  return digits.length >= 5 ? digits : null;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase().slice(0, 160);
  if (!normalized || !normalized.includes("@")) return null;
  return normalized;
}

export function normalizeHandle(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^@+/, "").slice(0, 80);
  return cleaned || null;
}

export function normalizeTags(value: unknown): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const tag = item.trim().slice(0, 40);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length >= 20) break;
  }
  return result;
}

export function normalizeAmount(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return 0;
    return Math.round(value * 100) / 100;
  }
  if (typeof value === "string") {
    const cleaned = value
      .replace(/[\s\u00A0₽$€₸]/g, "")
      .replace(/,/g, ".")
      .replace(/[^0-9.-]/g, "");
    if (!cleaned) return 0;
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.round(parsed * 100) / 100;
  }
  return 0;
}

export function normalizeCurrency(value: unknown, fallback = "USD"): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6);
  return cleaned || fallback;
}

export function normalizeDefaultCurrency(value: unknown, fallback = "USD"): string {
  const code = normalizeCurrency(value, fallback);
  return (CRM_CURRENCIES as readonly string[]).includes(code) ? code : fallback;
}

export function getCurrencySelectCodes(current?: string | null): string[] {
  const list: string[] = [...CRM_CURRENCIES];
  const normalized = typeof current === "string" ? normalizeCurrency(current, "") : "";
  if (normalized && !list.includes(normalized)) {
    list.push(normalized);
  }
  return list;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  EUR: "€",
  USD: "$",
  CZK: "Kč",
  PLN: "zł",
  GEL: "₾",
  UAH: "₴",
  RUB: "₽",
  GBP: "£",
  KZT: "₸",
  BYN: "Br",
};

const PREFIX_CURRENCIES = new Set(["USD", "EUR", "GBP"]);

export function getCurrencySymbol(currency: string): string {
  const code = normalizeCurrency(currency, "USD");
  return CURRENCY_SYMBOLS[code] ?? code;
}

export function formatCurrencyOptionLabel(code: string): string {
  const normalized = normalizeCurrency(code, "USD");
  const sym = CURRENCY_SYMBOLS[normalized];
  return sym ? `${normalized} (${sym})` : normalized;
}

export function formatMoney(amount: number, currency?: string | null): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const code = normalizeCurrency(currency, "USD");
  const formatted = Math.abs(safe).toLocaleString("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const sign = safe < 0 ? "-" : "";
  const sym = CURRENCY_SYMBOLS[code] ?? code;
  if (PREFIX_CURRENCIES.has(code)) {
    return `${sign}${sym}${formatted}`;
  }
  return `${sign}${formatted} ${sym}`;
}

export function normalizeStageType(value: unknown): CrmStageType {
  if (typeof value === "string" && CRM_STAGE_TYPES.includes(value as CrmStageType)) {
    return value as CrmStageType;
  }
  return "active";
}

export function normalizeLostReasons(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_LOST_REASONS];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, 120);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(trimmed);
    if (items.length >= 20) break;
  }
  return items.length > 0 ? items : [...DEFAULT_LOST_REASONS];
}

export function escapeCrmIlikeTerm(value: string): string {
  const cleaned = value.replace(/[,()"]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.replace(/[\\%_*]/g, (char) => `\\${char}`);
}

export function buildContactsSearchOr(
  rawQuery: string | null | undefined,
  includeAddress = true,
): string {
  const trimmed = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 120) : "";
  if (!trimmed) return "";

  const terms: string[] = [];
  const primary = escapeCrmIlikeTerm(trimmed);
  if (primary) terms.push(primary);

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 3 && !terms.includes(digits)) {
    terms.push(digits);
  }

  if (terms.length === 0) return "";

  const clauses: string[] = [];
  for (const term of terms) {
    clauses.push(
      `name.ilike.%${term}%`,
      `phone.ilike.%${term}%`,
      `email.ilike.%${term}%`,
      `company.ilike.%${term}%`,
    );
    if (includeAddress) {
      clauses.push(`address.ilike.%${term}%`);
    }
  }
  if (digits.length >= 3) {
    clauses.push(`phone_normalized.ilike.%${digits}%`);
  }
  return clauses.join(",");
}

export function buildDealsSearchOr(
  rawQuery: string | null | undefined,
  matchingContactIds?: readonly string[],
): string {
  const trimmed = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 120) : "";
  const clauses: string[] = [];
  if (trimmed) {
    const primary = escapeCrmIlikeTerm(trimmed);
    if (primary) {
      clauses.push(`title.ilike.%${primary}%`, `source_label.ilike.%${primary}%`);
    }
  }
  const safeIds = (matchingContactIds ?? []).filter((id) => isCrmUuid(id)).slice(0, 200);
  if (safeIds.length > 0) {
    clauses.push(`contact_id.in.(${safeIds.join(",")})`);
  }
  return clauses.join(",");
}

export function computeStageTransition(
  stageType: CrmStageType,
  options?: {
    currentClosedAt?: string | null;
    requestedLostReason?: string | null;
    currentLostReason?: string | null;
    nowIso?: string;
  },
): { closed_at: string | null; lost_reason: string | null } {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  if (stageType === "active") {
    return { closed_at: null, lost_reason: null };
  }
  const closedAt = options?.currentClosedAt || nowIso;
  if (stageType === "won") {
    return { closed_at: closedAt, lost_reason: null };
  }
  const rawReason =
    options?.requestedLostReason !== undefined
      ? options.requestedLostReason
      : options?.currentLostReason ?? null;
  const lostReason = typeof rawReason === "string" && rawReason.trim() ? rawReason.trim().slice(0, 200) : null;
  return { closed_at: closedAt, lost_reason: lostReason };
}

export function mapLegacyStatusToStage(
  legacyStatus: string,
  stages: readonly CrmStage[],
): CrmStage | null {
  if (stages.length === 0) return null;
  const sorted = [...stages].sort((a, b) => a.position - b.position);
  const active = sorted.filter((stage) => stage.stageType === "active");
  const won = sorted.find((stage) => stage.stageType === "won") ?? null;
  const lost = sorted.find((stage) => stage.stageType === "lost") ?? null;

  switch (legacyStatus) {
    case "won":
      return won ?? active[active.length - 1] ?? sorted[0] ?? null;
    case "lost":
      return lost ?? sorted[sorted.length - 1] ?? null;
    case "in_progress":
      return active[1] ?? active[0] ?? sorted[0] ?? null;
    case "qualified":
      return active[2] ?? active[active.length - 1] ?? active[0] ?? sorted[0] ?? null;
    case "new":
    default:
      return active[0] ?? sorted[0] ?? null;
  }
}

export function mapLegacySourceToCrmSource(
  sourceType: string | null | undefined,
  siteType?: string | null,
): CrmDealSource {
  const normalized = (sourceType ?? "").trim().toLowerCase();
  if (normalized === "voice" || normalized === "voice_agent") return "voice_agent";
  if (normalized === "chat" || normalized === "chat_agent") return "chat_agent";
  if (normalized === "quiz" || (normalized === "site" && siteType === "quiz")) return "quiz";
  if (normalized === "webhook") return "webhook";
  if (normalized === "import") return "import";
  if (normalized === "manual") return "manual";
  return "site";
}

function addCurrencyAmount(
  bucket: Record<string, number>,
  currency: string,
  amount: number,
) {
  if (!Number.isFinite(amount) || amount <= 0) return;
  bucket[currency] = Math.round(((bucket[currency] ?? 0) + amount) * 100) / 100;
}

export function computeStageStatsAndKpi(
  rows: ReadonlyArray<{
    id?: string;
    stage_id: string;
    amount: number | string | null;
    currency?: string | null;
    paid_amount?: number | string | null;
  }>,
  stages: readonly CrmStage[],
  paidByDealId?: ReadonlyMap<string, number>,
): { stageStats: Record<string, CrmStageStats>; kpi: CrmDealsKpi } {
  const stageStats: Record<string, CrmStageStats> = {};
  const stageTypeById = new Map<string, CrmStageType>();
  for (const stage of stages) {
    stageStats[stage.id] = { count: 0, totalAmount: 0, amountsByCurrency: {} };
    stageTypeById.set(stage.id, stage.stageType);
  }

  let paidAmount = 0;
  const paidByCurrency: Record<string, number> = {};

  for (const row of rows) {
    const bucket = stageStats[row.stage_id];
    const amount = normalizeAmount(row.amount);
    const currency = normalizeCurrency(row.currency, "USD");
    if (bucket) {
      bucket.count += 1;
      bucket.totalAmount = Math.round((bucket.totalAmount + amount) * 100) / 100;
      bucket.amountsByCurrency ??= {};
      addCurrencyAmount(bucket.amountsByCurrency, currency, amount);
    } else {
      const amountsByCurrency: Record<string, number> = {};
      addCurrencyAmount(amountsByCurrency, currency, amount);
      stageStats[row.stage_id] = { count: 1, totalAmount: amount, amountsByCurrency };
    }

    const stageType = stageTypeById.get(row.stage_id) ?? "active";
    if (stageType !== "lost") {
      const rawPaid =
        row.id && paidByDealId?.has(row.id)
          ? paidByDealId.get(row.id)!
          : row.paid_amount != null
            ? normalizeAmount(row.paid_amount)
            : 0;
      if (Number.isFinite(rawPaid) && rawPaid > 0) {
        const safePaid = Math.round(rawPaid * 100) / 100;
        paidAmount = Math.round((paidAmount + safePaid) * 100) / 100;
        addCurrencyAmount(paidByCurrency, currency, safePaid);
      }
    }
  }

  const sorted = [...stages].sort((a, b) => a.position - b.position);
  const activeStages = sorted.filter((stage) => stage.stageType === "active");
  const wonStages = sorted.filter((stage) => stage.stageType === "won");
  const lostStages = sorted.filter((stage) => stage.stageType === "lost");

  let totalActiveCount = 0;
  let totalActiveAmount = 0;
  const activeAmountsByCurrency: Record<string, number> = {};
  for (const stage of activeStages) {
    const stat = stageStats[stage.id];
    if (stat) {
      totalActiveCount += stat.count;
      totalActiveAmount = Math.round((totalActiveAmount + stat.totalAmount) * 100) / 100;
      for (const [code, val] of Object.entries(stat.amountsByCurrency ?? {})) {
        addCurrencyAmount(activeAmountsByCurrency, code, val);
      }
    }
  }

  const firstActive = activeStages[0];
  const newCount = firstActive ? (stageStats[firstActive.id]?.count ?? 0) : 0;
  let inProgressCount = 0;
  for (const stage of activeStages.slice(1)) {
    inProgressCount += stageStats[stage.id]?.count ?? 0;
  }

  let wonCount = 0;
  let wonAmount = 0;
  const wonAmountsByCurrency: Record<string, number> = {};
  for (const stage of wonStages) {
    const stat = stageStats[stage.id];
    if (stat) {
      wonCount += stat.count;
      wonAmount = Math.round((wonAmount + stat.totalAmount) * 100) / 100;
      for (const [code, val] of Object.entries(stat.amountsByCurrency ?? {})) {
        addCurrencyAmount(wonAmountsByCurrency, code, val);
      }
    }
  }

  let lostCount = 0;
  for (const stage of lostStages) {
    lostCount += stageStats[stage.id]?.count ?? 0;
  }

  return {
    stageStats,
    kpi: {
      totalActiveCount,
      totalActiveAmount,
      newCount,
      inProgressCount,
      wonCount,
      wonAmount,
      lostCount,
      activeAmountsByCurrency,
      wonAmountsByCurrency,
      paidAmount,
      paidByCurrency,
    },
  };
}

export function normalizeDealAnswersPayload(value: unknown): CrmDealAnswersPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const row = value as Record<string, unknown>;
  const payload: CrmDealAnswersPayload = {};
  if (Array.isArray(row.items)) {
    payload.items = row.items.slice(0, 40).map((item) => {
      const entry = item && typeof item === "object" && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
      return {
        questionId: typeof entry.questionId === "string" ? entry.questionId : "",
        questionTitle: typeof entry.questionTitle === "string" ? entry.questionTitle : "",
        answerText: typeof entry.answerText === "string" ? entry.answerText : "",
        ...(typeof entry.answerValue === "string" || typeof entry.answerValue === "number"
          ? { answerValue: entry.answerValue }
          : {}),
        ...(typeof entry.fileUrl === "string" && entry.fileUrl
          ? {
              fileUrl: entry.fileUrl,
              fileName: typeof entry.fileName === "string" ? entry.fileName : undefined,
              fileSize: typeof entry.fileSize === "number" ? entry.fileSize : undefined,
            }
          : {}),
      };
    });
  }
  if (typeof row.bonusTitle === "string" && row.bonusTitle) payload.bonusTitle = row.bonusTitle;
  if (typeof row.resultText === "string" && row.resultText) payload.resultText = row.resultText;
  if (typeof row.pageUrl === "string" && row.pageUrl) payload.pageUrl = row.pageUrl;
  if (typeof row.messenger === "string" && row.messenger) payload.messenger = row.messenger;
  if (typeof row.siteId === "string" && row.siteId) payload.siteId = row.siteId;
  if (typeof row.eventReason === "string" && row.eventReason) payload.eventReason = row.eventReason;
  if (row.booking && typeof row.booking === "object" && !Array.isArray(row.booking)) {
    const b = row.booking as Record<string, unknown>;
    const provider = typeof b.provider === "string" ? b.provider.trim().slice(0, 40) : "";
    if (provider) {
      payload.booking = {
        provider,
        ...(typeof b.startAt === "string" && b.startAt.trim() ? { startAt: b.startAt.trim().slice(0, 64) } : {}),
        ...(typeof b.endAt === "string" && b.endAt.trim() ? { endAt: b.endAt.trim().slice(0, 64) } : {}),
        ...(typeof b.timezone === "string" && b.timezone.trim() ? { timezone: b.timezone.trim().slice(0, 80) } : {}),
        ...(typeof b.meetUrl === "string" && b.meetUrl.trim() ? { meetUrl: b.meetUrl.trim().slice(0, 500) } : {}),
        ...(typeof b.eventUrl === "string" && b.eventUrl.trim() ? { eventUrl: b.eventUrl.trim().slice(0, 500) } : {}),
        ...(typeof b.title === "string" && b.title.trim() ? { title: b.title.trim().slice(0, 160) } : {}),
      };
    }
  }
  if (row.extractedData && typeof row.extractedData === "object" && !Array.isArray(row.extractedData)) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(row.extractedData as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) clean[k] = v.trim();
    }
    if (Object.keys(clean).length > 0) payload.extractedData = clean;
  }
  return payload;
}

export function buildDealTitle(input: {
  title?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  sourceLabel?: string | null;
}): string {
  const direct = typeof input.title === "string" ? input.title.trim() : "";
  if (direct) return direct.slice(0, 180);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const source = typeof input.sourceLabel === "string" ? input.sourceLabel.trim() : "";
  if (name && source) return `${name} — ${source}`.slice(0, 180);
  if (name) return `Сделка: ${name}`.slice(0, 180);
  const contact = (input.phone || input.email || "").trim();
  if (contact && source) return `${contact} — ${source}`.slice(0, 180);
  if (contact) return `Сделка: ${contact}`.slice(0, 180);
  if (source) return `Заявка (${source})`.slice(0, 180);
  return "Новая сделка";
}
