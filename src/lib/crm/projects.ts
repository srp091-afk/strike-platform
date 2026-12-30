import { formatMoney, normalizeCurrency } from "@/lib/crm/normalize";
import {
  CRM_CURRENCIES,
  type CrmChecklistProgress,
  type CrmDeal,
  type CrmDealsKpi,
  type CrmHandoffMode,
  type CrmPaymentStatus,
  type CrmPaymentSummary,
  type CrmPipeline,
  type CrmPipelineKind,
  type CrmProjectDeadlineState,
  type CrmProjectsKpi,
  type CrmStageType,
} from "@/lib/crm/types";

export type CurrencyAmountMap = Record<string, number>;

export function normalizePaymentNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 500);
  return trimmed || null;
}

export function applyCurrencyAmountDelta(
  map: CurrencyAmountMap | undefined,
  currency: string | null | undefined,
  delta: number,
): CurrencyAmountMap {
  const next: CurrencyAmountMap = { ...(map ?? {}) };
  if (!Number.isFinite(delta) || delta === 0) return next;
  const code = normalizeCurrency(currency, "USD");
  const updated = Math.round(((next[code] ?? 0) + delta) * 100) / 100;
  if (updated <= 0) {
    delete next[code];
  } else {
    next[code] = updated;
  }
  return next;
}

export function formatMultiCurrencyAmounts(
  amountsByCurrency: CurrencyAmountMap | null | undefined,
  fallbackAmount = 0,
  fallbackCurrency = "USD",
): string {
  const order = new Map<string, number>(
    (CRM_CURRENCIES as readonly string[]).map((c, idx) => [c, idx]),
  );
  const entries = Object.entries(amountsByCurrency ?? {}).filter(
    ([, val]) => Number.isFinite(val) && val > 0,
  );
  if (entries.length === 0) {
    return formatMoney(fallbackAmount, fallbackCurrency);
  }
  entries.sort(([codeA, valA], [codeB, valB]) => {
    if (valB !== valA) return valB - valA;
    const rankA = order.get(codeA) ?? 999;
    const rankB = order.get(codeB) ?? 999;
    if (rankA !== rankB) return rankA - rankB;
    return codeA.localeCompare(codeB);
  });
  return entries.map(([code, val]) => formatMoney(val, code)).join(" · ");
}

export type ProjectPipelinePresetId = "construction" | "services" | "production";

type PresetLocale = "ru" | "en" | "sk";

type LocalizedStagePreset = {
  color: string;
  stageType: CrmStageType;
  name: Record<PresetLocale, string>;
};

export type ProjectPipelinePresetDefinition = {
  id: ProjectPipelinePresetId;
  name: Record<PresetLocale, string>;
  description: Record<PresetLocale, string>;
  lostReasons: Record<PresetLocale, string[]>;
  stages: LocalizedStagePreset[];
  defaultChecklist: Record<PresetLocale, string[]>;
};

export type ResolvedProjectPipelinePreset = {
  id: ProjectPipelinePresetId;
  name: string;
  description: string;
  lostReasons: string[];
  stages: Array<{ name: string; color: string; stageType: CrmStageType }>;
  defaultChecklist: string[];
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizePipelineKind(raw: unknown): CrmPipelineKind {
  return raw === "projects" ? "projects" : "sales";
}

export function normalizeHandoffMode(raw: unknown): CrmHandoffMode {
  return raw === "auto_default" ? "auto_default" : "ask_if_multiple";
}

export type WinHandoffFlowDecision = "none" | "auto" | "prompt";

export function resolveWinHandoffFlow(input: {
  sourcePipeline:
    | Pick<CrmPipeline, "kind" | "handoffEnabled" | "handoffMode">
    | null
    | undefined;
  projectPipelines: ReadonlyArray<Pick<CrmPipeline, "id" | "kind">>;
  alreadyHasLinkedProject: boolean;
  isAutomatedTransition?: boolean;
}): WinHandoffFlowDecision {
  if (!input.sourcePipeline || normalizePipelineKind(input.sourcePipeline.kind) !== "sales") {
    return "none";
  }
  const projectsCount = input.projectPipelines.filter(
    (p) => normalizePipelineKind(p.kind) === "projects",
  ).length;
  if (projectsCount === 0 || input.alreadyHasLinkedProject || !input.sourcePipeline.handoffEnabled) {
    return "none";
  }
  if (input.isAutomatedTransition === true) {
    return "auto";
  }
  if (normalizeHandoffMode(input.sourcePipeline.handoffMode) === "auto_default") {
    return "auto";
  }
  if (projectsCount === 1) {
    return "auto";
  }
  return "prompt";
}

export function canTransferDealBetweenPipelines(
  sourcePipeline: Pick<CrmPipeline, "id" | "kind"> | null | undefined,
  targetPipeline: Pick<CrmPipeline, "id" | "kind"> | null | undefined,
): { allowed: boolean; reason?: "missing_pipeline" | "same_pipeline" | "kind_mismatch" } {
  if (!sourcePipeline || !targetPipeline) {
    return { allowed: false, reason: "missing_pipeline" };
  }
  if (sourcePipeline.id === targetPipeline.id) {
    return { allowed: false, reason: "same_pipeline" };
  }
  if (normalizePipelineKind(sourcePipeline.kind) !== normalizePipelineKind(targetPipeline.kind)) {
    return { allowed: false, reason: "kind_mismatch" };
  }
  return { allowed: true };
}

export function normalizeDefaultChecklist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, 200);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= 40) break;
  }
  return result;
}

export function isProjectPipeline(
  pipeline: Pick<CrmPipeline, "kind"> | null | undefined,
): boolean {
  return pipeline?.kind === "projects";
}

export function filterPipelinesByKind<T extends Pick<CrmPipeline, "kind">>(
  pipelines: readonly T[],
  kind: CrmPipelineKind,
): T[] {
  return pipelines.filter((p) => normalizePipelineKind(p.kind) === kind);
}

export function todayIsoDate(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getLocalIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isFutureIsoDate(
  isoDate: string | null | undefined,
  todayIso: string,
): boolean {
  const normalizedDate = normalizeIsoDateOnly(isoDate);
  const normalizedToday = normalizeIsoDateOnly(todayIso);
  if (!normalizedDate || !normalizedToday) return false;
  return normalizedDate > normalizedToday;
}

export function resolveMaxAllowedPaidDate(
  clientToday?: string | null,
  now: Date = new Date(),
): string {
  const normalizedClient = normalizeIsoDateOnly(clientToday);
  if (normalizedClient) {
    const minUtc = todayIsoDate(new Date(now.getTime() - 86_400_000));
    const maxUtc = todayIsoDate(new Date(now.getTime() + 86_400_000));
    if (normalizedClient < minUtc) return minUtc;
    if (normalizedClient > maxUtc) return maxUtc;
    return normalizedClient;
  }
  return todayIsoDate(new Date(now.getTime() + 14 * 3_600_000));
}

export function validatePaymentDate(input: {
  status: CrmPaymentStatus;
  paidAt: string | null | undefined;
  clientToday?: string | null;
  now?: Date;
}): { ok: true } | { ok: false; code: "PAID_DATE_IN_FUTURE"; maxAllowedDate: string } {
  if (input.status !== "paid") return { ok: true };
  const maxAllowedDate = resolveMaxAllowedPaidDate(input.clientToday, input.now);
  if (isFutureIsoDate(input.paidAt, maxAllowedDate)) {
    return { ok: false, code: "PAID_DATE_IN_FUTURE", maxAllowedDate };
  }
  return { ok: true };
}

export function applySalesPaidDeltaToKpi(
  kpi: CrmDealsKpi,
  prevDeal: CrmDeal | null,
  nextDeal: CrmDeal | null,
  lostStageIds: ReadonlySet<string>,
  defaultCurrency = "USD",
): CrmDealsKpi {
  const prevPaid =
    !prevDeal || lostStageIds.has(prevDeal.stageId)
      ? 0
      : Math.max(0, Number.isFinite(prevDeal.paymentSummary?.paidTotal) ? prevDeal.paymentSummary!.paidTotal : 0);
  const nextPaid =
    !nextDeal || lostStageIds.has(nextDeal.stageId)
      ? 0
      : Math.max(0, Number.isFinite(nextDeal.paymentSummary?.paidTotal) ? nextDeal.paymentSummary!.paidTotal : 0);
  const prevCurrency = normalizeCurrency(prevDeal?.currency, defaultCurrency);
  const nextCurrency = normalizeCurrency(nextDeal?.currency, defaultCurrency);

  if (prevPaid === 0 && nextPaid === 0) return kpi;

  let paidByCurrency = applyCurrencyAmountDelta(kpi.paidByCurrency, prevCurrency, -prevPaid);
  paidByCurrency = applyCurrencyAmountDelta(paidByCurrency, nextCurrency, nextPaid);
  const paidAmount = Math.max(0, roundMoney2((kpi.paidAmount ?? 0) + (nextPaid - prevPaid)));

  return {
    ...kpi,
    paidAmount,
    paidByCurrency,
  };
}

export function normalizeIsoDateOnly(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const parsed = Date.parse(`${trimmed}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  const check = new Date(parsed).toISOString().slice(0, 10);
  return check === trimmed ? trimmed : null;
}

export function computePaymentSummary(
  contractAmountRaw: number,
  payments: ReadonlyArray<{
    amount: number;
    status: CrmPaymentStatus;
    dueDate?: string | null;
  }>,
  todayIso: string = todayIsoDate(),
): CrmPaymentSummary {
  const contractAmount = round2(
    Math.max(0, Number.isFinite(contractAmountRaw) ? contractAmountRaw : 0),
  );

  let plannedTotal = 0;
  let paidTotal = 0;
  let overduePaymentsCount = 0;

  for (const payment of payments) {
    const amount = Number.isFinite(payment.amount) && payment.amount > 0 ? payment.amount : 0;
    plannedTotal += amount;
    if (payment.status === "paid") {
      paidTotal += amount;
    } else if (payment.dueDate) {
      const normalizedDue = normalizeIsoDateOnly(payment.dueDate);
      if (normalizedDue && normalizedDue < todayIso) {
        overduePaymentsCount += 1;
      }
    }
  }

  const hasContractAmount = contractAmount > 0;
  const roundedPlanned = round2(plannedTotal);
  const roundedPaid = round2(paidTotal);
  const remainingAmount = hasContractAmount ? round2(Math.max(0, contractAmount - roundedPaid)) : 0;
  const unallocatedAmount = hasContractAmount
    ? round2(Math.max(0, contractAmount - roundedPlanned))
    : 0;
  const paidPct = hasContractAmount
    ? Math.min(100, Math.max(0, Math.round((roundedPaid / contractAmount) * 100)))
    : null;

  return {
    contractAmount,
    hasContractAmount,
    plannedTotal: roundedPlanned,
    paidTotal: roundedPaid,
    remainingAmount,
    paidPct,
    overduePaymentsCount,
    unallocatedAmount,
  };
}

export function computeChecklistProgress(
  items: ReadonlyArray<{ isDone: boolean }>,
): CrmChecklistProgress {
  const total = items.length;
  if (total === 0) return { done: 0, total: 0, pct: 0 };
  let done = 0;
  for (const item of items) {
    if (item.isDone) done += 1;
  }
  return {
    done,
    total,
    pct: Math.round((done / total) * 100),
  };
}

export function computeProjectDeadlineState(
  dueDate: string | null | undefined,
  isCompleted: boolean,
  todayIso: string = todayIsoDate(),
): CrmProjectDeadlineState {
  const normalizedDue = normalizeIsoDateOnly(dueDate);
  if (!normalizedDue) return { state: "none", daysDelta: null };

  const normalizedToday = normalizeIsoDateOnly(todayIso) ?? todayIsoDate();
  const dueMs = Date.parse(`${normalizedDue}T00:00:00Z`);
  const todayMs = Date.parse(`${normalizedToday}T00:00:00Z`);
  const daysDelta = Math.round((dueMs - todayMs) / 86_400_000);

  if (isCompleted) return { state: "completed", daysDelta };
  if (daysDelta < 0) return { state: "overdue", daysDelta };
  if (daysDelta <= 3) return { state: "due_soon", daysDelta };
  return { state: "on_track", daysDelta };
}

export const PROJECT_PIPELINE_PRESETS: ReadonlyArray<ProjectPipelinePresetDefinition> = [
  {
    id: "construction",
    name: {
      ru: "Строительство и ремонт",
      en: "Construction & Renovation",
      sk: "Stavba a rekonštrukcia",
    },
    description: {
      ru: "От замера и сметы до приёмки объекта и финального расчёта.",
      en: "From site measurement and estimate to handover and final payment.",
      sk: "Od zamerania a rozpočtu po odovzdanie diela a konečné vyúčtovanie.",
    },
    lostReasons: {
      ru: ["Отмена клиентом", "Отказ после замера", "Изменение бюджета", "Другое"],
      en: ["Cancelled by client", "Declined after survey", "Budget change", "Other"],
      sk: ["Zrušené klientom", "Odmietnuté po zameraní", "Zmena rozpočtu", "Iné"],
    },
    stages: [
      {
        color: "#2563eb",
        stageType: "active",
        name: { ru: "Подготовка и замер", en: "Prep & Measurement", sk: "Príprava a zameranie" },
      },
      {
        color: "#d97706",
        stageType: "active",
        name: { ru: "Закупка материалов", en: "Materials Procurement", sk: "Nákup materiálu" },
      },
      {
        color: "#7c3aed",
        stageType: "active",
        name: { ru: "Выполнение работ", en: "Execution", sk: "Realizácia prác" },
      },
      {
        color: "#0891b2",
        stageType: "active",
        name: { ru: "Приёмка / Сдача", en: "Inspection & Handover", sk: "Prebierka a odovzdanie" },
      },
      {
        color: "#0D9488",
        stageType: "active",
        name: { ru: "Финальный расчёт", en: "Final Settlement", sk: "Konečné vyúčtovanie" },
      },
      {
        color: "#16A34A",
        stageType: "won",
        name: { ru: "Завершён", en: "Completed", sk: "Dokončené" },
      },
      {
        color: "#E11D48",
        stageType: "lost",
        name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" },
      },
    ],
    defaultChecklist: {
      ru: [
        "Замер выполнен",
        "Смета и договор подписаны",
        "Аванс получен",
        "Материалы заказаны",
        "Акт сдачи подписан",
        "Финальный расчёт закрыт",
      ],
      en: [
        "Site measurement completed",
        "Estimate and contract signed",
        "Deposit received",
        "Materials ordered",
        "Handover act signed",
        "Final payment settled",
      ],
      sk: [
        "Zameranie vykonané",
        "Rozpočet a zmluva podpísané",
        "Záloha prijatá",
        "Materiál objednaný",
        "Preberací protokol podpísaný",
        "Konečné vyúčtovanie uzavreté",
      ],
    },
  },
  {
    id: "services",
    name: {
      ru: "Услуги и клиентские проекты",
      en: "Services & Client Projects",
      sk: "Služby a klientske projekty",
    },
    description: {
      ru: "Бриф, исполнение, согласование с клиентом и закрытие актом.",
      en: "Brief, execution, client review, revisions, and final handover.",
      sk: "Brief, realizácia, schválenie klientom a odovzdanie.",
    },
    lostReasons: {
      ru: ["Отмена клиентом", "Пауза на стороне клиента", "Изменение ТЗ", "Другое"],
      en: ["Cancelled by client", "Client on hold", "Scope change", "Other"],
      sk: ["Zrušené klientom", "Pozastavené klientom", "Zmena zadania", "Iné"],
    },
    stages: [
      {
        color: "#2563eb",
        stageType: "active",
        name: { ru: "Бриф и старт", en: "Brief & Kickoff", sk: "Brief a štart" },
      },
      {
        color: "#7c3aed",
        stageType: "active",
        name: { ru: "В работе", en: "In Progress", sk: "V práci" },
      },
      {
        color: "#d97706",
        stageType: "active",
        name: { ru: "На согласовании", en: "In Review", sk: "Na schválení" },
      },
      {
        color: "#0891b2",
        stageType: "active",
        name: { ru: "Правки и финализация", en: "Revisions & Finalizing", sk: "Úpravy a finalizácia" },
      },
      {
        color: "#0D9488",
        stageType: "active",
        name: { ru: "Сдача и закрытие", en: "Delivery & Closure", sk: "Odovzdanie a uzavretie" },
      },
      {
        color: "#16A34A",
        stageType: "won",
        name: { ru: "Завершён", en: "Completed", sk: "Dokončené" },
      },
      {
        color: "#E11D48",
        stageType: "lost",
        name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" },
      },
    ],
    defaultChecklist: {
      ru: [
        "Бриф и доступы получены",
        "Предоплата получена",
        "Черновой результат передан на согласование",
        "Правки согласованы и внесены",
        "Финальный результат передан клиенту",
        "Окончательная оплата получена",
      ],
      en: [
        "Brief and access received",
        "Prepayment received",
        "Draft sent for review",
        "Revisions approved and applied",
        "Final deliverable handed over",
        "Final payment received",
      ],
      sk: [
        "Brief a prístupy prijaté",
        "Záloha prijatá",
        "Návrh odoslaný na schválenie",
        "Úpravy schválené a zapracované",
        "Finálny výstup odovzdaný klientovi",
        "Konečná platba prijatá",
      ],
    },
  },
  {
    id: "production",
    name: {
      ru: "Производство / Заказы",
      en: "Production & Orders",
      sk: "Výroba / Objednávky",
    },
    description: {
      ru: "Подтверждение ТЗ, закупка сырья, сборка, ОТК и отгрузка заказчику.",
      en: "Spec approval, raw materials, production, QC, and delivery.",
      sk: "Potvrdenie zadania, nákup surovín, výroba, kontrola kvality a dodanie.",
    },
    lostReasons: {
      ru: ["Отмена заказа", "Нет сырья", "Нарушение сроков", "Другое"],
      en: ["Order cancelled", "Materials unavailable", "Deadline issue", "Other"],
      sk: ["Zrušená objednávka", "Nedostatok materiálu", "Termínový problém", "Iné"],
    },
    stages: [
      {
        color: "#2563eb",
        stageType: "active",
        name: { ru: "Подтверждение ТЗ", en: "Spec Confirmation", sk: "Potvrdenie zadania" },
      },
      {
        color: "#d97706",
        stageType: "active",
        name: { ru: "Закупка сырья", en: "Raw Materials", sk: "Nákup materiálu" },
      },
      {
        color: "#7c3aed",
        stageType: "active",
        name: { ru: "Производство", en: "Manufacturing", sk: "Výroba" },
      },
      {
        color: "#0891b2",
        stageType: "active",
        name: { ru: "Контроль качества", en: "Quality Control", sk: "Kontrola kvality" },
      },
      {
        color: "#0D9488",
        stageType: "active",
        name: { ru: "Доставка и расчёт", en: "Delivery & Settlement", sk: "Dodanie a vyúčtovanie" },
      },
      {
        color: "#16A34A",
        stageType: "won",
        name: { ru: "Завершён", en: "Completed", sk: "Dokončené" },
      },
      {
        color: "#E11D48",
        stageType: "lost",
        name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" },
      },
    ],
    defaultChecklist: {
      ru: [
        "ТЗ и чертежи подтверждены",
        "Предоплата внесена",
        "Сырьё и комплектующие закуплены",
        "Изделие прошло контроль качества",
        "Заказ отгружен / доставлен",
        "Окончательный расчёт получен",
      ],
      en: [
        "Specifications and drawings confirmed",
        "Deposit received",
        "Materials and components procured",
        "Quality control passed",
        "Order shipped / delivered",
        "Final payment received",
      ],
      sk: [
        "Zadanie a výkresy potvrdené",
        "Záloha prijatá",
        "Materiál a komponenty nakúpené",
        "Kontrola kvality dokončená",
        "Objednávka odoslaná / doručená",
        "Konečná platba prijatá",
      ],
    },
  },
];

function resolveLocale(locale: string | undefined): PresetLocale {
  if (locale === "en" || locale === "sk") return locale;
  return "ru";
}

export function getProjectPipelinePreset(
  presetId: string,
  locale?: string,
): ResolvedProjectPipelinePreset | null {
  const found = PROJECT_PIPELINE_PRESETS.find((preset) => preset.id === presetId);
  if (!found) return null;
  const loc = resolveLocale(locale);
  return {
    id: found.id,
    name: found.name[loc],
    description: found.description[loc],
    lostReasons: [...found.lostReasons[loc]],
    stages: found.stages.map((s) => ({
      name: s.name[loc],
      color: s.color,
      stageType: s.stageType,
    })),
    defaultChecklist: [...found.defaultChecklist[loc]],
  };
}

export function buildHandoffProjectData(input: {
  sourceDeal: CrmDeal;
  targetPipelineId: string;
  targetStageId: string;
  todayIso?: string;
}): Record<string, unknown> {
  const { sourceDeal, targetPipelineId, targetStageId } = input;
  const startDate = normalizeIsoDateOnly(input.todayIso) ?? todayIsoDate();
  const cleanTitle =
    sourceDeal.title.trim() ||
    sourceDeal.contact?.name?.trim() ||
    "Проект";

  const clonedAnswers = {
    ...sourceDeal.answers,
    ...(Array.isArray(sourceDeal.answers.items)
      ? { items: sourceDeal.answers.items.map((item) => ({ ...item })) }
      : {}),
    ...(sourceDeal.answers.extractedData
      ? { extractedData: { ...sourceDeal.answers.extractedData } }
      : {}),
    ...(sourceDeal.answers.booking
      ? { booking: { ...sourceDeal.answers.booking } }
      : {}),
  };

  return {
    user_id: sourceDeal.userId,
    pipeline_id: targetPipelineId,
    stage_id: targetStageId,
    contact_id: sourceDeal.contactId,
    legacy_lead_id: null,
    conversation_id: sourceDeal.conversationId,
    ...(sourceDeal.agentId ? { agent_id: sourceDeal.agentId } : {}),
    title: cleanTitle.slice(0, 180),
    amount: Math.max(0, Number.isFinite(sourceDeal.amount) ? sourceDeal.amount : 0),
    currency: sourceDeal.currency || "USD",
    position: 0,
    source: sourceDeal.source || "manual",
    source_label: sourceDeal.sourceLabel,
    utm: { ...sourceDeal.utm },
    answers: clonedAnswers,
    notes: sourceDeal.notes,
    tags: [...sourceDeal.tags],
    owner_id: sourceDeal.ownerId,
    owner_name: sourceDeal.ownerName,
    custom_fields: { ...sourceDeal.customFields },
    source_deal_id: sourceDeal.id,
    project_start_date: startDate,
    project_due_date: null,
    closed_at: null,
    lost_reason: null,
  };
}

function roundMoney2(value: number): number {
  return Math.round(value * 100) / 100;
}

type ProjectDealContribution = CrmProjectsKpi & {
  currency: string;
};

function projectDealKpiContribution(
  deal: CrmDeal | null,
  activeStageIds: ReadonlySet<string>,
  todayIso: string,
): ProjectDealContribution {
  const currency = normalizeCurrency(deal?.currency, "USD");
  if (!deal || !activeStageIds.has(deal.stageId)) {
    return {
      activeCount: 0,
      contractAmount: 0,
      paidAmount: 0,
      remainingAmount: 0,
      overdueCount: 0,
      currency,
    };
  }
  const amount = Number.isFinite(deal.amount) && deal.amount > 0 ? deal.amount : 0;
  const paid = deal.paymentSummary?.paidTotal ?? 0;
  const safePaid = Number.isFinite(paid) && paid > 0 ? paid : 0;
  const remaining =
    deal.paymentSummary && deal.paymentSummary.contractAmount === amount
      ? Math.max(0, deal.paymentSummary.remainingAmount)
      : amount > 0
        ? Math.max(0, amount - safePaid)
        : 0;
  const deadline = computeProjectDeadlineState(
    deal.projectDueDate ?? null,
    Boolean(deal.closedAt),
    todayIso,
  );
  return {
    activeCount: 1,
    contractAmount: roundMoney2(amount),
    paidAmount: roundMoney2(safePaid),
    remainingAmount: roundMoney2(remaining),
    overdueCount: deadline.state === "overdue" ? 1 : 0,
    currency,
  };
}

export function computeProjectsBoardSummary(
  deals: readonly CrmDeal[],
  activeStageIds: ReadonlySet<string>,
  todayIso: string = todayIsoDate(),
): CrmProjectsKpi {
  let activeCount = 0;
  let contractAmount = 0;
  let paidAmount = 0;
  let remainingAmount = 0;
  let overdueCount = 0;
  let contractByCurrency: CurrencyAmountMap = {};
  let paidByCurrency: CurrencyAmountMap = {};
  let remainingByCurrency: CurrencyAmountMap = {};

  for (const deal of deals) {
    const c = projectDealKpiContribution(deal, activeStageIds, todayIso);
    activeCount += c.activeCount;
    contractAmount += c.contractAmount;
    paidAmount += c.paidAmount;
    remainingAmount += c.remainingAmount;
    overdueCount += c.overdueCount;
    contractByCurrency = applyCurrencyAmountDelta(contractByCurrency, c.currency, c.contractAmount);
    paidByCurrency = applyCurrencyAmountDelta(paidByCurrency, c.currency, c.paidAmount);
    remainingByCurrency = applyCurrencyAmountDelta(
      remainingByCurrency,
      c.currency,
      c.remainingAmount,
    );
  }

  return {
    activeCount,
    contractAmount: roundMoney2(contractAmount),
    paidAmount: roundMoney2(paidAmount),
    remainingAmount: roundMoney2(remainingAmount),
    overdueCount,
    contractByCurrency,
    paidByCurrency,
    remainingByCurrency,
  };
}

export function applyProjectDealDeltaToKpi(
  kpi: CrmProjectsKpi,
  prevDeal: CrmDeal | null,
  nextDeal: CrmDeal | null,
  activeStageIds: ReadonlySet<string>,
  todayIso: string = todayIsoDate(),
): CrmProjectsKpi {
  const prev = projectDealKpiContribution(prevDeal, activeStageIds, todayIso);
  const next = projectDealKpiContribution(nextDeal, activeStageIds, todayIso);

  let contractByCurrency = applyCurrencyAmountDelta(
    kpi.contractByCurrency,
    prev.currency,
    -prev.contractAmount,
  );
  contractByCurrency = applyCurrencyAmountDelta(
    contractByCurrency,
    next.currency,
    next.contractAmount,
  );

  let paidByCurrency = applyCurrencyAmountDelta(kpi.paidByCurrency, prev.currency, -prev.paidAmount);
  paidByCurrency = applyCurrencyAmountDelta(paidByCurrency, next.currency, next.paidAmount);

  let remainingByCurrency = applyCurrencyAmountDelta(
    kpi.remainingByCurrency,
    prev.currency,
    -prev.remainingAmount,
  );
  remainingByCurrency = applyCurrencyAmountDelta(
    remainingByCurrency,
    next.currency,
    next.remainingAmount,
  );

  return {
    activeCount: Math.max(0, kpi.activeCount + (next.activeCount - prev.activeCount)),
    contractAmount: Math.max(0, roundMoney2(kpi.contractAmount + (next.contractAmount - prev.contractAmount))),
    paidAmount: Math.max(0, roundMoney2(kpi.paidAmount + (next.paidAmount - prev.paidAmount))),
    remainingAmount: Math.max(0, roundMoney2(kpi.remainingAmount + (next.remainingAmount - prev.remainingAmount))),
    overdueCount: Math.max(0, kpi.overdueCount + (next.overdueCount - prev.overdueCount)),
    contractByCurrency,
    paidByCurrency,
    remainingByCurrency,
  };
}
