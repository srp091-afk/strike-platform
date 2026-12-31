import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildContactsSearchOr,
  buildDealTitle,
  buildDealsSearchOr,
  computeStageStatsAndKpi,
  computeStageTransition,
  escapeCrmIlikeTerm,
  isCrmUuid,
  mapLegacySourceToCrmSource,
  mapLegacyStatusToStage,
  normalizeAmount,
  normalizeCurrency,
  normalizeDealAnswersPayload,
  normalizeEmail,
  normalizeHandle,
  normalizeLostReasons,
  normalizePhone,
  normalizeStageType,
  normalizeTags,
} from "@/lib/crm/normalize";
import { parseImportedDealDate, parseImportedDealDetails } from "@/lib/crm/csv";
import {
  normalizeDateRangeBounds,
  normalizeDealSort,
  sortDeals,
  type CrmDealSortKey,
} from "@/lib/crm/deal-filters";
import {
  isMissingLandingsCrmConfigColumnError,
  normalizeSiteCrmConfig,
  resolveSiteCrmTarget,
  type SiteCrmConfig,
} from "@/lib/crm/site-routing";
import { normalizeStageHexColor } from "@/lib/crm/color";
import {
  getPipelineTemplateByKey,
  resolveIncomingPipelineStages,
  type IncomingPipelineStageInput,
} from "@/lib/crm/pipeline-templates";
import {
  applyCurrencyAmountDelta,
  canTransferDealBetweenPipelines,
  filterPipelinesByKind,
  normalizeDefaultChecklist,
  normalizeHandoffMode,
  normalizeIsoDateOnly,
  normalizePipelineKind,
  todayIsoDate,
} from "@/lib/crm/projects";
import {
  assignNextRoundRobinOwnerCore,
  listFieldDefinitionsCore,
  listTasksCore,
  readCrmDefaultCurrencyCore,
  validateAndCoerceCustomFields,
} from "@/lib/crm/phase3";
import type { CrmTask } from "@/lib/crm/phase3-types";
import { filterDealsForTaskPicker, type CrmDealPickerItem } from "@/lib/crm/task-helpers";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import type { CrmScope } from "@/lib/team-permissions";
import type {
  CrmContact,
  CrmContactWithStats,
  CrmContactsPageResult,
  CrmDeal,
  CrmDealAnswerItem,
  CrmDealAnswersPayload,
  CrmDealsPageResult,
  CrmDealStatusFilter,
  CrmHandoffMode,
  CrmImportResult,
  CrmImportRow,
  CrmPipeline,
  CrmPipelineKind,
  CrmStage,
  CrmStageType,
} from "@/lib/crm/types";
import {
  DEFAULT_LOST_REASONS,
  DEFAULT_PIPELINE_NAME,
  DEFAULT_PIPELINE_STAGES,
} from "@/lib/crm/types";

export const DEFAULT_DEALS_LIMIT = 50;
export const MAX_DEALS_LIMIT = 100;
export const DEFAULT_CONTACTS_LIMIT = 40;
export const MAX_CONTACTS_LIMIT = 100;
export const IN_FILTER_SAFE_MAX = 100;
const USER_SCOPED_FETCH_LIMIT = 10000;
const BATCH_CONCURRENCY = 5;

export type DealPaymentSummaryRow = {
  deal_id: string;
  amount: number;
  status: "planned" | "paid";
  due_date: string | null;
};

export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx]!);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (items.length === 0) return [];
  const safeSize = Math.max(1, size);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

function mapPaymentSummaryDbRow(row: Record<string, unknown>): DealPaymentSummaryRow {
  return {
    deal_id: str(row.deal_id),
    amount: normalizeAmount(row.amount),
    status: row.status === "paid" ? "paid" : "planned",
    due_date: normalizeIsoDateOnly(row.due_date),
  };
}

/**
 * Fetches ALL crm_deal_payments summary rows for a user in a single query.
 * Returns `null` if the user hits the 10,000-row safety cap (caller should fall back to chunked `.in()`),
 * or `[]` if the table is missing or empty.
 */
export async function fetchAllUserPaymentSummaryRows(
  supabase: SupabaseClient,
  userId: string,
  options?: { paidOnly?: boolean },
): Promise<DealPaymentSummaryRow[] | null> {
  const selectCols = options?.paidOnly ? "deal_id, amount" : "deal_id, amount, status, due_date";
  let query = supabase
    .from("crm_deal_payments")
    .select(selectCols)
    .eq("user_id", userId);
  if (options?.paidOnly) {
    query = query.eq("status", "paid");
  }
  const res = await query.limit(USER_SCOPED_FETCH_LIMIT);
  if (res.error) {
    if (isMissingProjectsTableError(res.error.message)) return [];
    return [];
  }
  const rows = (res.data ?? []) as unknown as Array<Record<string, unknown>>;
  if (rows.length >= USER_SCOPED_FETCH_LIMIT) return null;
  return rows.map((row) =>
    options?.paidOnly
      ? {
          deal_id: str(row.deal_id),
          amount: normalizeAmount(row.amount),
          status: "paid" as const,
          due_date: null,
        }
      : mapPaymentSummaryDbRow(row),
  );
}

/**
 * Safe batch loader for `crm_deal_payments` summary rows.
 * Never passes >100 UUIDs in a single PostgREST `.in()` URL filter.
 */
export async function fetchDealPaymentsSummaryRows(
  supabase: SupabaseClient,
  userId: string,
  dealIds: readonly string[],
  options?: { paidOnly?: boolean },
): Promise<DealPaymentSummaryRow[]> {
  const uniqueIds = [...new Set(dealIds.filter((id) => isCrmUuid(id)))];
  if (uniqueIds.length === 0) return [];

  const selectCols = options?.paidOnly ? "deal_id, amount" : "deal_id, amount, status, due_date";

  const fetchChunk = async (batch: string[]): Promise<DealPaymentSummaryRow[]> => {
    let query = supabase
      .from("crm_deal_payments")
      .select(selectCols)
      .eq("user_id", userId)
      .in("deal_id", batch);
    if (options?.paidOnly) {
      query = query.eq("status", "paid");
    }
    const res = await query;
    if (res.error || !Array.isArray(res.data)) return [];
    return (res.data as unknown as Array<Record<string, unknown>>).map((row) =>
      options?.paidOnly
        ? {
            deal_id: str(row.deal_id),
            amount: normalizeAmount(row.amount),
            status: "paid" as const,
            due_date: null,
          }
        : mapPaymentSummaryDbRow(row),
    );
  };

  if (uniqueIds.length <= IN_FILTER_SAFE_MAX) {
    return fetchChunk(uniqueIds);
  }

  const userRows = await fetchAllUserPaymentSummaryRows(supabase, userId, options);
  if (userRows !== null) {
    const idSet = new Set(uniqueIds);
    return userRows.filter((row) => idSet.has(row.deal_id));
  }

  const chunks = chunkArray(uniqueIds, IN_FILTER_SAFE_MAX);
  const chunkResults = await runWithConcurrency(chunks, BATCH_CONCURRENCY, fetchChunk);
  return chunkResults.flat();
}

export class CrmValidationError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CrmValidationError";
    this.status = status;
    this.code = code;
  }
}

export class CrmMigrationRequiredError extends Error {
  readonly status = 503;
  readonly code = "MIGRATION_REQUIRED";

  constructor(
    message = "Таблицы CRM ещё не созданы. Примените SQL-миграцию 20261220_crm_core_v1.sql в Supabase.",
  ) {
    super(message);
    this.name = "CrmMigrationRequiredError";
  }
}

export function isCrmTableMissingError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_(pipelines|stages|contacts|deals)/i.test(message) &&
    /(does not exist|schema cache|Could not find the table)/i.test(message)
  );
}

function throwDbError(message: string): never {
  if (isCrmTableMissingError(message)) {
    throw new CrmMigrationRequiredError();
  }
  throw new Error(message);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const trimmed = str(value);
  return trimmed || null;
}

function mapStageRow(row: Record<string, unknown>): CrmStage {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    pipelineId: str(row.pipeline_id),
    name: str(row.name) || "Этап",
    color: str(row.color) || "#111113",
    stageType: normalizeStageType(row.stage_type),
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    createdAt: str(row.created_at),
  };
}

function mapPipelineRow(
  row: Record<string, unknown>,
  stages: CrmStage[],
): CrmPipeline {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    name: str(row.name) || DEFAULT_PIPELINE_NAME,
    isDefault: row.is_default === true,
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    lostReasons: normalizeLostReasons(row.lost_reasons),
    kind: normalizePipelineKind(row.kind),
    handoffEnabled: row.handoff_enabled === true,
    handoffMode: normalizeHandoffMode(row.handoff_mode),
    handoffTargetPipelineId: strOrNull(row.handoff_target_pipeline_id),
    handoffTargetStageId: strOrNull(row.handoff_target_stage_id),
    handoffCopyFiles: row.handoff_copy_files !== false,
    defaultChecklist: normalizeDefaultChecklist(row.default_checklist),
    stages: [...stages].sort((a, b) => a.position - b.position),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at) || str(row.created_at),
  };
}

export function isMissingPipelineProjectsColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\b(kind|handoff_enabled|handoff_target_pipeline_id|handoff_target_stage_id|handoff_copy_files|default_checklist)\b/i.test(
      message,
    ) && /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

export function isMissingPipelineHandoffModeColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\bhandoff_mode\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

export function isMissingDealProjectsColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\b(source_deal_id|project_start_date|project_due_date)\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

export function isMissingProjectsTableError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_deal_(checklist_items|payments)/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}

export function isMissingContactAddressColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /\baddress\b/i.test(message) && /(does not exist|schema cache|Could not find)/i.test(message);
}

export function isMissingExternalIdColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /\bexternal_id\b/i.test(message) && /(does not exist|schema cache|Could not find)/i.test(message);
}

export function isMissingAgentIdColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /\bagent_id\b/i.test(message) && /(does not exist|schema cache|Could not find)/i.test(message);
}

export function isMissingMetaAttributionColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /\bmeta_attribution\b/i.test(message) && /(does not exist|schema cache|Could not find|42703)/i.test(message);
}

function escapeIlikeExact(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function mapContactRow(row: Record<string, unknown>): CrmContact {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    name: str(row.name),
    phone: strOrNull(row.phone),
    phoneNormalized: strOrNull(row.phone_normalized),
    email: strOrNull(row.email),
    emailNormalized: strOrNull(row.email_normalized),
    company: strOrNull(row.company),
    address: strOrNull(row.address),
    telegramHandle: strOrNull(row.telegram_handle),
    instagramHandle: strOrNull(row.instagram_handle),
    tags: normalizeTags(row.tags),
    customFields: asRecord(row.custom_fields),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at) || str(row.created_at),
  };
}

export function mapDealRow(row: Record<string, unknown>): CrmDeal {
  const rawContact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
  const contact =
    rawContact && typeof rawContact === "object"
      ? mapContactRow(rawContact as Record<string, unknown>)
      : null;

  const utmRaw = asRecord(row.utm);
  const utm: Record<string, string> = {};
  for (const [k, v] of Object.entries(utmRaw)) {
    if (typeof v === "string" && v.trim()) utm[k] = v.trim();
  }

  return {
    id: str(row.id),
    userId: str(row.user_id),
    pipelineId: str(row.pipeline_id),
    stageId: str(row.stage_id),
    contactId: strOrNull(row.contact_id),
    legacyLeadId: strOrNull(row.legacy_lead_id),
    ...(row.external_id !== undefined ? { externalId: strOrNull(row.external_id) } : {}),
    ...(row.agent_id !== undefined ? { agentId: strOrNull(row.agent_id) } : {}),
    title: str(row.title) || "Сделка",
    amount: normalizeAmount(row.amount),
    currency: normalizeCurrency(row.currency),
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    source: str(row.source) || "manual",
    sourceLabel: strOrNull(row.source_label),
    utm,
    answers: normalizeDealAnswersPayload(row.answers),
    notes: strOrNull(row.notes),
    tags: normalizeTags(row.tags),
    lostReason: strOrNull(row.lost_reason),
    closedAt: strOrNull(row.closed_at),
    nextTaskAt: strOrNull(row.next_task_at),
    conversationId: strOrNull(row.conversation_id),
    ownerId: strOrNull(row.owner_id),
    ownerName: strOrNull(row.owner_name),
    customFields: asRecord(row.custom_fields),
    sourceDealId: row.source_deal_id !== undefined ? strOrNull(row.source_deal_id) : null,
    projectStartDate: row.project_start_date !== undefined ? normalizeIsoDateOnly(row.project_start_date) : null,
    projectDueDate: row.project_due_date !== undefined ? normalizeIsoDateOnly(row.project_due_date) : null,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at) || str(row.created_at),
    contact,
  };
}

export function mapContactRowLean(
  row: Record<string, unknown>,
  userIdFallback = "",
): CrmContact {
  const phone = strOrNull(row.phone);
  const email = strOrNull(row.email);
  return {
    id: str(row.id),
    userId: str(row.user_id) || userIdFallback,
    name: str(row.name),
    phone,
    phoneNormalized: phone ? normalizePhone(phone) : null,
    email,
    emailNormalized: email ? normalizeEmail(email) : null,
    company: strOrNull(row.company),
    address: strOrNull(row.address),
    telegramHandle: null,
    instagramHandle: null,
    tags: [],
    customFields: {},
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at) || str(row.created_at),
  };
}

export function mapDealRowLean(
  row: Record<string, unknown>,
  userIdFallback = "",
): CrmDeal {
  const rawContact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
  const contact =
    rawContact && typeof rawContact === "object"
      ? mapContactRowLean(rawContact as Record<string, unknown>, userIdFallback)
      : null;

  return {
    id: str(row.id),
    userId: str(row.user_id) || userIdFallback,
    pipelineId: str(row.pipeline_id),
    stageId: str(row.stage_id),
    contactId: strOrNull(row.contact_id),
    legacyLeadId: strOrNull(row.legacy_lead_id),
    ...(row.agent_id !== undefined ? { agentId: strOrNull(row.agent_id) } : {}),
    title: str(row.title) || "Сделка",
    amount: normalizeAmount(row.amount),
    currency: normalizeCurrency(row.currency),
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    source: str(row.source) || "manual",
    sourceLabel: strOrNull(row.source_label),
    utm: {},
    answers: {},
    notes: null,
    tags: normalizeTags(row.tags),
    lostReason: strOrNull(row.lost_reason),
    closedAt: strOrNull(row.closed_at),
    nextTaskAt: strOrNull(row.next_task_at),
    conversationId: strOrNull(row.conversation_id),
    ownerId: strOrNull(row.owner_id),
    ownerName: strOrNull(row.owner_name),
    customFields: {},
    sourceDealId: row.source_deal_id !== undefined ? strOrNull(row.source_deal_id) : null,
    projectStartDate: row.project_start_date !== undefined ? normalizeIsoDateOnly(row.project_start_date) : null,
    projectDueDate: row.project_due_date !== undefined ? normalizeIsoDateOnly(row.project_due_date) : null,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at) || str(row.created_at),
    contact,
  };
}

/**
 * Strips non-card/non-list fields and null/empty optional keys before JSON serialization
 * on `GET /api/crm/deals` so large Kanban responses stay compact (<400-500 KB).
 * Full deal details (`answers`, `utm`, `notes`, `customFields`, full `contact`) are loaded
 * on demand via `GET /api/crm/deals/[id]` when DealDrawer opens.
 */
export function stripLeanDealForTransport(deal: CrmDeal): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: deal.id,
    pipelineId: deal.pipelineId,
    stageId: deal.stageId,
    title: deal.title,
    amount: deal.amount,
    currency: deal.currency,
    position: deal.position,
    source: deal.source,
    tags: deal.tags,
    createdAt: deal.createdAt,
    updatedAt: deal.updatedAt,
  };
  if (deal.contactId) out.contactId = deal.contactId;
  if (deal.legacyLeadId) out.legacyLeadId = deal.legacyLeadId;
  if (deal.agentId) out.agentId = deal.agentId;
  if (deal.agentName) out.agentName = deal.agentName;
  if (deal.sourceLabel) out.sourceLabel = deal.sourceLabel;
  if (deal.lostReason) out.lostReason = deal.lostReason;
  if (deal.closedAt) out.closedAt = deal.closedAt;
  if (deal.nextTaskAt) out.nextTaskAt = deal.nextTaskAt;
  if (deal.conversationId) out.conversationId = deal.conversationId;
  if (deal.ownerId) out.ownerId = deal.ownerId;
  if (deal.ownerName) out.ownerName = deal.ownerName;
  if (deal.sourceDealId) out.sourceDealId = deal.sourceDealId;
  if (deal.sourceDealTitle) out.sourceDealTitle = deal.sourceDealTitle;
  if (deal.linkedProject) out.linkedProject = deal.linkedProject;
  if (deal.projectStartDate) out.projectStartDate = deal.projectStartDate;
  if (deal.projectDueDate) out.projectDueDate = deal.projectDueDate;
  if (deal.checklistProgress) out.checklistProgress = deal.checklistProgress;
  if (deal.paymentSummary) out.paymentSummary = deal.paymentSummary;
  if (deal.isLockedByPlan) out.isLockedByPlan = true;

  if (deal.contact) {
    const c: Record<string, unknown> = {
      id: deal.contact.id,
      name: deal.contact.name,
    };
    if (deal.contact.phone) c.phone = deal.contact.phone;
    if (deal.contact.email) c.email = deal.contact.email;
    if (deal.contact.company) c.company = deal.contact.company;
    if (deal.contact.address) c.address = deal.contact.address;
    if (deal.contact.isLockedByPlan) c.isLockedByPlan = true;
    out.contact = c;
  } else {
    out.contact = null;
  }

  return out;
}

const CONTACT_SELECT =
  "id, user_id, name, phone, phone_normalized, email, email_normalized, company, address, telegram_handle, instagram_handle, tags, custom_fields, created_at, updated_at";

const CONTACT_SELECT_LEGACY =
  "id, user_id, name, phone, phone_normalized, email, email_normalized, company, telegram_handle, instagram_handle, tags, custom_fields, created_at, updated_at";

const CONTACT_SELECT_LEAN = "id, name, phone, email, company, address";
const CONTACT_SELECT_LEAN_LEGACY = "id, name, phone, email, company";

function buildDealSelect(hasAddress: boolean, hasAgentId: boolean, hasProjectCols: boolean): string {
  const agentCol = hasAgentId ? ", agent_id" : "";
  const projectCols = hasProjectCols ? ", source_deal_id, project_start_date, project_due_date" : "";
  const contactCols = hasAddress ? CONTACT_SELECT : CONTACT_SELECT_LEGACY;
  return `id, user_id, pipeline_id, stage_id, contact_id, legacy_lead_id${agentCol}${projectCols}, title, amount, currency, position, source, source_label, utm, answers, notes, tags, lost_reason, closed_at, next_task_at, conversation_id, owner_id, owner_name, custom_fields, created_at, updated_at, contact:crm_contacts(${contactCols})`;
}

function buildDealSelectLean(hasAddress: boolean, hasAgentId: boolean, hasProjectCols: boolean): string {
  const agentCol = hasAgentId ? ", agent_id" : "";
  const projectCols = hasProjectCols ? ", source_deal_id, project_start_date, project_due_date" : "";
  const contactCols = hasAddress ? CONTACT_SELECT_LEAN : CONTACT_SELECT_LEAN_LEGACY;
  return `id, pipeline_id, stage_id, contact_id, legacy_lead_id${agentCol}${projectCols}, title, amount, currency, position, source, source_label, tags, lost_reason, closed_at, next_task_at, conversation_id, owner_id, owner_name, created_at, updated_at, contact:crm_contacts(${contactCols})`;
}

export async function hydrateDealsAgentNamesCore(
  supabase: SupabaseClient,
  userId: string,
  deals: CrmDeal[],
): Promise<CrmDeal[]> {
  if (deals.length === 0) return deals;
  const uniqueAgentIds = [
    ...new Set(
      deals
        .map((deal) => (typeof deal.agentId === "string" ? deal.agentId.trim() : ""))
        .filter((id) => isCrmUuid(id)),
    ),
  ];
  if (uniqueAgentIds.length === 0) {
    return deals.map((deal) => ({ ...deal, agentName: null }));
  }

  const res = await supabase
    .from("agents")
    .select("id, name")
    .eq("user_id", userId)
    .in("id", uniqueAgentIds);

  if (res.error || !res.data) {
    return deals.map((deal) => ({ ...deal, agentName: deal.agentName ?? null }));
  }

  const nameById = new Map<string, string>();
  for (const row of res.data as Array<Record<string, unknown>>) {
    const id = str(row.id);
    const name = str(row.name);
    if (id && name) nameById.set(id, name);
  }

  return deals.map((deal) => ({
    ...deal,
    agentName: deal.agentId ? nameById.get(deal.agentId) ?? null : null,
  }));
}

async function execDealSelectWithFallback<T>(
  run: (selectExpr: string) => PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
  builder: (hasAddress: boolean, hasAgentId: boolean, hasProjectCols: boolean) => string = buildDealSelect,
): Promise<{ data: T; error: { message: string; code?: string } | null; hasAgentId: boolean; hasProjectCols: boolean }> {
  let hasAddress = true;
  let hasAgentId = true;
  let hasProjectCols = true;
  let res = await run(builder(hasAddress, hasAgentId, hasProjectCols));
  for (let attempt = 0; attempt < 3 && res.error; attempt += 1) {
    let changed = false;
    if (hasAddress && isMissingContactAddressColumnError(res.error.message)) {
      hasAddress = false;
      changed = true;
    }
    if (hasAgentId && isMissingAgentIdColumnError(res.error.message)) {
      hasAgentId = false;
      changed = true;
    }
    if (hasProjectCols && isMissingDealProjectsColumnError(res.error.message)) {
      hasProjectCols = false;
      changed = true;
    }
    if (!changed) break;
    res = await run(builder(hasAddress, hasAgentId, hasProjectCols));
  }
  return { ...res, hasAgentId, hasProjectCols };
}

async function execDealSelectLeanWithFallback<T>(
  run: (selectExpr: string) => PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
): Promise<{ data: T; error: { message: string; code?: string } | null; hasAgentId: boolean; hasProjectCols: boolean }> {
  return execDealSelectWithFallback(run, buildDealSelectLean);
}

export function parseLimit(raw: string | number | null | undefined, def: number, max: number): number {
  const num = typeof raw === "number" ? raw : raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(num) || num <= 0) return def;
  return Math.min(max, Math.floor(num));
}

export function parseOffset(raw: string | number | null | undefined): number {
  const num = typeof raw === "number" ? raw : raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

// ---------------------------------------------------------------------------
// Pipelines & Stages
// ---------------------------------------------------------------------------

const PIPELINE_SELECT_WITH_HANDOFF_MODE =
  "id, user_id, name, is_default, position, lost_reasons, kind, handoff_enabled, handoff_target_pipeline_id, handoff_target_stage_id, handoff_copy_files, default_checklist, handoff_mode, created_at, updated_at";
const PIPELINE_SELECT_FULL =
  "id, user_id, name, is_default, position, lost_reasons, kind, handoff_enabled, handoff_target_pipeline_id, handoff_target_stage_id, handoff_copy_files, default_checklist, created_at, updated_at";
const PIPELINE_SELECT_LEGACY =
  "id, user_id, name, is_default, position, lost_reasons, created_at, updated_at";

export async function listPipelinesWithStatusCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ pipelines: CrmPipeline[]; projectsMigrationReady: boolean }> {
  let projectsMigrationReady = true;
  const stagesPromise = supabase
    .from("crm_stages")
    .select("id, user_id, pipeline_id, name, color, stage_type, position, created_at")
    .eq("user_id", userId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  let pipelinesRes = await supabase
    .from("crm_pipelines")
    .select(PIPELINE_SELECT_WITH_HANDOFF_MODE)
    .eq("user_id", userId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (pipelinesRes.error && isMissingPipelineHandoffModeColumnError(pipelinesRes.error.message)) {
    pipelinesRes = (await supabase
      .from("crm_pipelines")
      .select(PIPELINE_SELECT_FULL)
      .eq("user_id", userId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true })) as unknown as typeof pipelinesRes;
  }

  if (pipelinesRes.error && isMissingPipelineProjectsColumnError(pipelinesRes.error.message)) {
    projectsMigrationReady = false;
    pipelinesRes = (await supabase
      .from("crm_pipelines")
      .select(PIPELINE_SELECT_LEGACY)
      .eq("user_id", userId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true })) as unknown as typeof pipelinesRes;
  }

  const stagesRes = await stagesPromise;

  if (pipelinesRes.error) throwDbError(pipelinesRes.error.message);
  if (stagesRes.error) throwDbError(stagesRes.error.message);

  const stagesByPipeline = new Map<string, CrmStage[]>();
  for (const raw of (stagesRes.data ?? []) as Array<Record<string, unknown>>) {
    const stage = mapStageRow(raw);
    const list = stagesByPipeline.get(stage.pipelineId) ?? [];
    list.push(stage);
    stagesByPipeline.set(stage.pipelineId, list);
  }

  const pipelines = ((pipelinesRes.data ?? []) as unknown as Array<Record<string, unknown>>).map(
    (row) => mapPipelineRow(row, stagesByPipeline.get(str(row.id)) ?? []),
  );

  return { pipelines, projectsMigrationReady };
}

export async function listPipelinesWithStagesCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmPipeline[]> {
  const { pipelines } = await listPipelinesWithStatusCore(supabase, userId);
  return pipelines;
}

export async function ensureDefaultPipelineCore(
  supabase: SupabaseClient,
  userId: string,
  options?: { skipLegacySync?: boolean },
): Promise<{
  pipelines: CrmPipeline[];
  defaultPipeline: CrmPipeline;
  created: boolean;
  projectsMigrationReady: boolean;
}> {
  const { pipelines: existing, projectsMigrationReady } = await listPipelinesWithStatusCore(
    supabase,
    userId,
  );
  if (existing.length > 0) {
    const salesPipelines = filterPipelinesByKind(existing, "sales");
    const defaultPipeline =
      salesPipelines.find((p) => p.isDefault) ??
      salesPipelines[0] ??
      existing.find((p) => p.isDefault) ??
      existing[0]!;
    return { pipelines: existing, defaultPipeline, created: false, projectsMigrationReady };
  }

  const nowIso = new Date().toISOString();
  const baseInsert: Record<string, unknown> = {
    user_id: userId,
    name: DEFAULT_PIPELINE_NAME,
    is_default: true,
    position: 0,
    lost_reasons: [...DEFAULT_LOST_REASONS],
    created_at: nowIso,
    updated_at: nowIso,
  };
  let nextMigrationReady = projectsMigrationReady;
  let insertPipeline = await supabase
    .from("crm_pipelines")
    .insert(nextMigrationReady ? { ...baseInsert, kind: "sales" } : baseInsert)
    .select(nextMigrationReady ? PIPELINE_SELECT_FULL : PIPELINE_SELECT_LEGACY)
    .single();

  if (
    insertPipeline.error &&
    nextMigrationReady &&
    isMissingPipelineProjectsColumnError(insertPipeline.error.message)
  ) {
    nextMigrationReady = false;
    insertPipeline = (await supabase
      .from("crm_pipelines")
      .insert(baseInsert)
      .select(PIPELINE_SELECT_LEGACY)
      .single()) as unknown as typeof insertPipeline;
  }

  if (insertPipeline.error) {
    // Handle concurrent first-load race on unique default index
    if (insertPipeline.error.code === "23505" || /duplicate key/i.test(insertPipeline.error.message)) {
      const refetched = await listPipelinesWithStatusCore(supabase, userId);
      if (refetched.pipelines.length > 0) {
        const sales = filterPipelinesByKind(refetched.pipelines, "sales");
        const defaultPipeline =
          sales.find((p) => p.isDefault) ??
          sales[0] ??
          refetched.pipelines.find((p) => p.isDefault) ??
          refetched.pipelines[0]!;
        return {
          pipelines: refetched.pipelines,
          defaultPipeline,
          created: false,
          projectsMigrationReady: refetched.projectsMigrationReady,
        };
      }
    }
    throwDbError(insertPipeline.error.message);
  }

  const createdPipelineRow = insertPipeline.data as unknown as Record<string, unknown>;
  const pipelineId = str(createdPipelineRow.id);

  const stagePayload = DEFAULT_PIPELINE_STAGES.map((stage) => ({
    user_id: userId,
    pipeline_id: pipelineId,
    name: stage.name,
    color: stage.color,
    stage_type: stage.stageType,
    position: stage.position,
  }));

  const insertStages = await supabase
    .from("crm_stages")
    .insert(stagePayload)
    .select("id, user_id, pipeline_id, name, color, stage_type, position, created_at");

  if (insertStages.error) throwDbError(insertStages.error.message);

  const stages = ((insertStages.data ?? []) as Array<Record<string, unknown>>).map(mapStageRow);
  const defaultPipeline = mapPipelineRow(createdPipelineRow, stages);

  if (!options?.skipLegacySync) {
    await syncLegacyLeadsToDealsCore(supabase, userId, defaultPipeline).catch((err) => {
      console.error("[crm] legacy sync failed:", err instanceof Error ? err.message : err);
    });
  }

  return {
    pipelines: [defaultPipeline],
    defaultPipeline,
    created: true,
    projectsMigrationReady: nextMigrationReady,
  };
}

// ---------------------------------------------------------------------------
// Contacts deduplication & CRUD
// ---------------------------------------------------------------------------

export type ContactInput = {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  address?: string | null;
  telegramHandle?: string | null;
  instagramHandle?: string | null;
  tags?: string[];
  customFields?: Record<string, unknown>;
};

export async function findExistingContactByIdentifiersCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    phone?: string | null;
    email?: string | null;
    telegramHandle?: string | null;
    instagramHandle?: string | null;
  },
): Promise<{ contact: CrmContact | null; hasAddressCol: boolean }> {
  type DbRowResult = { data: unknown; error: { message: string; code?: string } | null };
  let hasAddressCol = true;

  const phoneNormalized = normalizePhone(input.phone);
  const emailNormalized = normalizeEmail(input.email);
  const cleanTelegram = normalizeHandle(input.telegramHandle);
  const cleanInstagram = normalizeHandle(input.instagramHandle);

  const runLookup = async (
    apply: (cols: string) => PromiseLike<DbRowResult>,
  ): Promise<CrmContact | null> => {
    let res = await apply(hasAddressCol ? CONTACT_SELECT : CONTACT_SELECT_LEGACY);
    if (res.error && hasAddressCol && isMissingContactAddressColumnError(res.error.message)) {
      hasAddressCol = false;
      res = await apply(CONTACT_SELECT_LEGACY);
    }
    if (res.error) throwDbError(res.error.message);
    return res.data ? mapContactRow(res.data as Record<string, unknown>) : null;
  };

  if (phoneNormalized) {
    const byPhone = await runLookup((cols) =>
      supabase
        .from("crm_contacts")
        .select(cols)
        .eq("user_id", userId)
        .eq("phone_normalized", phoneNormalized)
        .limit(1)
        .maybeSingle(),
    );
    if (byPhone) return { contact: byPhone, hasAddressCol };
  }

  if (emailNormalized) {
    const byEmail = await runLookup((cols) =>
      supabase
        .from("crm_contacts")
        .select(cols)
        .eq("user_id", userId)
        .eq("email_normalized", emailNormalized)
        .limit(1)
        .maybeSingle(),
    );
    if (byEmail) return { contact: byEmail, hasAddressCol };
  }

  if (cleanTelegram) {
    const pattern = escapeIlikeExact(cleanTelegram);
    let byTg = await runLookup((cols) =>
      supabase
        .from("crm_contacts")
        .select(cols)
        .eq("user_id", userId)
        .ilike("telegram_handle", pattern)
        .limit(1)
        .maybeSingle(),
    );
    if (!byTg) {
      byTg = await runLookup((cols) =>
        supabase
          .from("crm_contacts")
          .select(cols)
          .eq("user_id", userId)
          .ilike("telegram_handle", `@${pattern}`)
          .limit(1)
          .maybeSingle(),
      );
    }
    if (byTg) return { contact: byTg, hasAddressCol };
  }

  if (cleanInstagram) {
    const pattern = escapeIlikeExact(cleanInstagram);
    let byIg = await runLookup((cols) =>
      supabase
        .from("crm_contacts")
        .select(cols)
        .eq("user_id", userId)
        .ilike("instagram_handle", pattern)
        .limit(1)
        .maybeSingle(),
    );
    if (!byIg) {
      byIg = await runLookup((cols) =>
        supabase
          .from("crm_contacts")
          .select(cols)
          .eq("user_id", userId)
          .ilike("instagram_handle", `@${pattern}`)
          .limit(1)
          .maybeSingle(),
      );
    }
    if (byIg) return { contact: byIg, hasAddressCol };
  }

  return { contact: null, hasAddressCol };
}

export async function findOrCreateContactCore(
  supabase: SupabaseClient,
  userId: string,
  input: ContactInput,
): Promise<{ contact: CrmContact | null; created: boolean }> {
  const cleanName = str(input.name).slice(0, 120);
  const cleanPhone = strOrNull(input.phone)?.slice(0, 40) ?? null;
  const phoneNormalized = normalizePhone(cleanPhone);
  const cleanEmail = strOrNull(input.email)?.slice(0, 160) ?? null;
  const emailNormalized = normalizeEmail(cleanEmail);
  const cleanCompany = strOrNull(input.company)?.slice(0, 160) ?? null;
  const cleanAddress = strOrNull(input.address)?.slice(0, 240) ?? null;
  const cleanTelegram = normalizeHandle(input.telegramHandle);
  const cleanInstagram = normalizeHandle(input.instagramHandle);

  if (
    !cleanName &&
    !cleanPhone &&
    !cleanEmail &&
    !cleanCompany &&
    !cleanAddress &&
    !cleanTelegram &&
    !cleanInstagram
  ) {
    return { contact: null, created: false };
  }

  type DbRowResult = { data: unknown; error: { message: string; code?: string } | null };
  const lookup = await findExistingContactByIdentifiersCore(supabase, userId, {
    phone: cleanPhone,
    email: cleanEmail,
    telegramHandle: cleanTelegram,
    instagramHandle: cleanInstagram,
  });
  let existing = lookup.contact;
  const hasAddressCol = lookup.hasAddressCol;

  if (existing) {
    const patch: Record<string, unknown> = {};
    if (!existing.name && cleanName) patch.name = cleanName;
    if (!existing.phone && cleanPhone) {
      patch.phone = cleanPhone;
      if (phoneNormalized) patch.phone_normalized = phoneNormalized;
    }
    if (!existing.email && cleanEmail) {
      patch.email = cleanEmail;
      if (emailNormalized) patch.email_normalized = emailNormalized;
    }
    if (!existing.company && cleanCompany) patch.company = cleanCompany;
    if (hasAddressCol && !existing.address && cleanAddress) patch.address = cleanAddress;
    if (!existing.telegramHandle && cleanTelegram) patch.telegram_handle = cleanTelegram;
    if (!existing.instagramHandle && cleanInstagram) patch.instagram_handle = cleanInstagram;

    if (Object.keys(patch).length > 0) {
      patch.updated_at = new Date().toISOString();
      let updated: DbRowResult = await supabase
        .from("crm_contacts")
        .update(patch)
        .eq("id", existing.id)
        .eq("user_id", userId)
        .select(hasAddressCol ? CONTACT_SELECT : CONTACT_SELECT_LEGACY)
        .maybeSingle();
      if (updated.error && hasAddressCol && isMissingContactAddressColumnError(updated.error.message)) {
        delete patch.address;
        if (Object.keys(patch).length > 1) {
          updated = await supabase
            .from("crm_contacts")
            .update(patch)
            .eq("id", existing.id)
            .eq("user_id", userId)
            .select(CONTACT_SELECT_LEGACY)
            .maybeSingle();
        }
      }
      if (!updated.error && updated.data) {
        existing = mapContactRow(updated.data as Record<string, unknown>);
      }
    }
    return { contact: existing, created: false };
  }

  const nowIso = new Date().toISOString();
  const baseInsert: Record<string, unknown> = {
    user_id: userId,
    name: cleanName || cleanPhone || cleanEmail || cleanCompany || "Без имени",
    phone: cleanPhone,
    phone_normalized: phoneNormalized,
    email: cleanEmail,
    email_normalized: emailNormalized,
    company: cleanCompany,
    telegram_handle: cleanTelegram,
    instagram_handle: cleanInstagram,
    tags: normalizeTags(input.tags),
    custom_fields: {},
    created_at: nowIso,
    updated_at: nowIso,
  };
  let inserted: DbRowResult = await supabase
    .from("crm_contacts")
    .insert(hasAddressCol ? { ...baseInsert, address: cleanAddress } : baseInsert)
    .select(hasAddressCol ? CONTACT_SELECT : CONTACT_SELECT_LEGACY)
    .single();

  if (inserted.error && hasAddressCol && isMissingContactAddressColumnError(inserted.error.message)) {
    inserted = await supabase
      .from("crm_contacts")
      .insert(baseInsert)
      .select(CONTACT_SELECT_LEGACY)
      .single();
  }

  if (inserted.error) throwDbError(inserted.error.message);
  return {
    contact: mapContactRow(inserted.data as Record<string, unknown>),
    created: true,
  };
}

// ---------------------------------------------------------------------------
// Legacy site_submissions -> crm_deals idempotent sync & live ingestion
// ---------------------------------------------------------------------------

function normalizeLegacyAnswersList(value: unknown): CrmDealAnswerItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 40)
    .map((item) => {
      const row = asRecord(item);
      const questionId = str(row.questionId || row.stepId).slice(0, 80);
      const questionTitle = str(row.questionTitle || row.question).slice(0, 240);
      const answerText = str(row.answerText || row.answer).slice(0, 2000);
      const fileUrl = str(row.fileUrl).slice(0, 500);
      const fileName = str(row.fileName).slice(0, 180);
      const fileSize = typeof row.fileSize === "number" ? row.fileSize : undefined;
      const rawValue = row.answerValue ?? row.value;
      const answerValue =
        typeof rawValue === "number" || typeof rawValue === "string" ? rawValue : undefined;

      return {
        questionId,
        questionTitle,
        answerText,
        ...(answerValue !== undefined && answerValue !== "" ? { answerValue } : {}),
        ...(fileUrl ? { fileUrl, fileName, ...(fileSize !== undefined ? { fileSize } : {}) } : {}),
      };
    })
    .filter((item) => item.questionTitle || item.answerText || item.fileUrl);
}

export async function syncLegacyLeadsToDealsCore(
  supabase: SupabaseClient,
  userId: string,
  pipeline: CrmPipeline,
): Promise<{ synced: number; skipped: number }> {
  let legacyRes = await supabase
    .from("site_submissions")
    .select(
      "id, site_id, site_type, source_type, source_title, contact_name, contact_phone, contact_email, preferred_messenger, answers, calculated_result, utm_params, bonus_title, page_url, status, deal_amount, notes, agent_id, created_at, updated_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1000);

  if (legacyRes.error && isMissingAgentIdColumnError(legacyRes.error.message)) {
    legacyRes = (await supabase
      .from("site_submissions")
      .select(
        "id, site_id, site_type, source_type, source_title, contact_name, contact_phone, contact_email, preferred_messenger, answers, calculated_result, utm_params, bonus_title, page_url, status, deal_amount, notes, created_at, updated_at",
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1000)) as unknown as typeof legacyRes;
  }

  if (legacyRes.error) {
    if (/site_submissions/i.test(legacyRes.error.message)) {
      return { synced: 0, skipped: 0 };
    }
    throwDbError(legacyRes.error.message);
  }

  const rows = (legacyRes.data ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) return { synced: 0, skipped: 0 };

  const uniqueSiteIds = [
    ...new Set(rows.map((row) => str(row.site_id)).filter((id) => isCrmUuid(id))),
  ];
  const siteCrmConfigById = new Map<string, SiteCrmConfig>();
  let needsAllPipelines = false;

  if (uniqueSiteIds.length > 0) {
    const landingsRes = await supabase
      .from("landings")
      .select("id, crm_config")
      .eq("user_id", userId)
      .in("id", uniqueSiteIds);

    if (!landingsRes.error && landingsRes.data) {
      for (const lRow of landingsRes.data as Array<Record<string, unknown>>) {
        const lid = str(lRow.id);
        const cfg = normalizeSiteCrmConfig(lRow.crm_config);
        if (lid) {
          siteCrmConfigById.set(lid, cfg);
          if (cfg.pipelineId && cfg.pipelineId !== pipeline.id) {
            needsAllPipelines = true;
          }
        }
      }
    } else if (
      landingsRes.error &&
      !isMissingLandingsCrmConfigColumnError(landingsRes.error.message) &&
      !/landings/i.test(landingsRes.error.message)
    ) {
      console.error("[sync-legacy-landings]", landingsRes.error.message);
    }
  }

  const allPipelines = needsAllPipelines
    ? await listPipelinesWithStagesCore(supabase, userId)
    : [pipeline];

  const existingDealsRes = await supabase
    .from("crm_deals")
    .select("legacy_lead_id")
    .eq("user_id", userId)
    .not("legacy_lead_id", "is", null);

  if (existingDealsRes.error) throwDbError(existingDealsRes.error.message);

  const syncedIds = new Set(
    ((existingDealsRes.data ?? []) as Array<Record<string, unknown>>)
      .map((row) => str(row.legacy_lead_id))
      .filter(Boolean),
  );

  let synced = 0;
  let skipped = 0;

  for (const row of rows) {
    const legacyId = str(row.id);
    if (!legacyId || syncedIds.has(legacyId)) {
      skipped += 1;
      continue;
    }

    const siteId = str(row.site_id);
    const siteCfg = siteId ? siteCrmConfigById.get(siteId) ?? normalizeSiteCrmConfig(null) : normalizeSiteCrmConfig(null);
    if (!siteCfg.enabled) {
      skipped += 1;
      continue;
    }

    const target = resolveSiteCrmTarget(siteCfg, allPipelines, pipeline);
    const targetPipeline = target.pipeline ?? pipeline;
    const legacyStatus = str(row.status) || "new";
    const stage =
      legacyStatus === "new"
        ? target.stage ?? mapLegacyStatusToStage(legacyStatus, targetPipeline.stages)
        : mapLegacyStatusToStage(legacyStatus, targetPipeline.stages) ?? target.stage;

    if (!stage) {
      skipped += 1;
      continue;
    }

    const contactName = str(row.contact_name);
    const contactPhone = str(row.contact_phone);
    const contactEmail = str(row.contact_email);
    const messenger = str(row.preferred_messenger);

    const { contact } = await findOrCreateContactCore(supabase, userId, {
      name: contactName,
      phone: contactPhone,
      email: contactEmail,
      telegramHandle: messenger.toLowerCase() === "telegram" ? undefined : undefined,
    });

    const createdAt = str(row.created_at) || new Date().toISOString();
    const updatedAt = str(row.updated_at) || createdAt;
    const transition = computeStageTransition(stage.stageType, {
      currentClosedAt: stage.stageType === "active" ? null : updatedAt,
      nowIso: updatedAt,
    });

    const sourceLabel = strOrNull(row.source_title) || "Сайт";
    const source = mapLegacySourceToCrmSource(str(row.source_type), strOrNull(row.site_type));
    const calc = asRecord(row.calculated_result);
    const resultText = str(calc.plainTextSummary || calc.headline).slice(0, 1200);
    const answersPayload: CrmDealAnswersPayload = {
      items: normalizeLegacyAnswersList(row.answers),
      ...(str(row.bonus_title) ? { bonusTitle: str(row.bonus_title) } : {}),
      ...(resultText ? { resultText } : {}),
      ...(str(row.page_url) ? { pageUrl: str(row.page_url) } : {}),
      ...(messenger ? { messenger } : {}),
      ...(siteId ? { siteId } : {}),
    };

    const rowAgentId = strOrNull(row.agent_id);
    const insertPayload: Record<string, unknown> = {
      user_id: userId,
      pipeline_id: targetPipeline.id,
      stage_id: stage.id,
      contact_id: contact?.id ?? null,
      legacy_lead_id: legacyId,
      ...(rowAgentId && isCrmUuid(rowAgentId) ? { agent_id: rowAgentId } : {}),
      title: buildDealTitle({
        name: contactName,
        phone: contactPhone,
        email: contactEmail,
        sourceLabel,
      }),
      amount: normalizeAmount(row.deal_amount),
      currency: "USD",
      position: synced,
      source,
      source_label: sourceLabel,
      utm: asRecord(row.utm_params),
      answers: answersPayload,
      notes: strOrNull(row.notes),
      tags: [],
      lost_reason: transition.lost_reason,
      closed_at: transition.closed_at,
      created_at: createdAt,
      updated_at: updatedAt,
    };

    let insertDeal = await supabase.from("crm_deals").insert(insertPayload);
    if (
      insertDeal.error &&
      insertPayload.agent_id &&
      isMissingAgentIdColumnError(insertDeal.error.message)
    ) {
      delete insertPayload.agent_id;
      insertDeal = await supabase.from("crm_deals").insert(insertPayload);
    }

    if (insertDeal.error) {
      if (insertDeal.error.code === "23505" || /duplicate key/i.test(insertDeal.error.message)) {
        skipped += 1;
        continue;
      }
      throwDbError(insertDeal.error.message);
    }

    syncedIds.add(legacyId);
    synced += 1;
  }

  return { synced, skipped };
}

export type IngestLeadInput = {
  userId: string;
  legacyLeadId?: string | null;
  externalId?: string | null;
  title?: string | null;
  source: string;
  sourceLabel?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  address?: string | null;
  messenger?: string | null;
  telegramHandle?: string | null;
  instagramHandle?: string | null;
  amount?: number | null;
  currency?: string | null;
  utm?: Record<string, unknown>;
  answers?: CrmDealAnswersPayload | CrmDealAnswerItem[];
  notes?: string | null;
  tags?: string[];
  conversationId?: string | null;
  agentId?: string | null;
  dedupeOpenDeal?: boolean;
  pipelineId?: string | null;
  stageId?: string | null;
  customFields?: Record<string, unknown>;
  voiceSessionId?: string | null;
  callDurationSec?: number | null;
  callTranscript?: Array<{ role: "user" | "assistant"; text: string }>;
  metaAttribution?: Record<string, unknown> | null;
};

export async function ingestLeadToCrmCore(
  supabase: SupabaseClient,
  input: IngestLeadInput,
): Promise<{
  dealId: string | null;
  contactId: string | null;
  pipelineId?: string | null;
  stageId?: string | null;
  updated: boolean;
  deduplicated?: boolean;
}> {
  if (!isCrmUuid(input.userId)) {
    return { dealId: null, contactId: null, pipelineId: null, stageId: null, updated: false };
  }

  const cleanExternalId = strOrNull(input.externalId)?.slice(0, 180) ?? null;
  let hasExternalIdCol = true;

  // Idempotency check BEFORE creating/updating contact or deal
  if (cleanExternalId) {
    const existingExt = await supabase
      .from("crm_deals")
      .select("id, contact_id, pipeline_id, stage_id")
      .eq("user_id", input.userId)
      .eq("external_id", cleanExternalId)
      .limit(1)
      .maybeSingle();

    if (existingExt.error && isMissingExternalIdColumnError(existingExt.error.message)) {
      hasExternalIdCol = false;
      const fallbackExt = await supabase
        .from("crm_deals")
        .select("id, contact_id, pipeline_id, stage_id")
        .eq("user_id", input.userId)
        .contains("utm", { external_id: cleanExternalId })
        .limit(1)
        .maybeSingle();
      if (!fallbackExt.error && fallbackExt.data) {
        const row = fallbackExt.data as Record<string, unknown>;
        return {
          dealId: strOrNull(row.id),
          contactId: strOrNull(row.contact_id),
          pipelineId: strOrNull(row.pipeline_id),
          stageId: strOrNull(row.stage_id),
          updated: false,
          deduplicated: true,
        };
      }
    } else if (existingExt.error) {
      throwDbError(existingExt.error.message);
    } else if (existingExt.data) {
      const row = existingExt.data as Record<string, unknown>;
      return {
        dealId: strOrNull(row.id),
        contactId: strOrNull(row.contact_id),
        pipelineId: strOrNull(row.pipeline_id),
        stageId: strOrNull(row.stage_id),
        updated: false,
        deduplicated: true,
      };
    }
  }

  const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(supabase, input.userId, {
    skipLegacySync: true,
  });

  const targetPipeline =
    (input.pipelineId && isCrmUuid(input.pipelineId)
      ? pipelines.find((p) => p.id === input.pipelineId)
      : null) ?? defaultPipeline;

  const { contact } = await findOrCreateContactCore(supabase, input.userId, {
    name: input.name,
    phone: input.phone,
    email: input.email,
    company: input.company,
    address: input.address,
    telegramHandle: input.telegramHandle,
    instagramHandle: input.instagramHandle,
  });

  const normalizedAnswers: CrmDealAnswersPayload = Array.isArray(input.answers)
    ? {
        items: normalizeLegacyAnswersList(input.answers),
        ...(str(input.messenger) ? { messenger: str(input.messenger) } : {}),
      }
    : {
        ...normalizeDealAnswersPayload(input.answers),
        ...(str(input.messenger) ? { messenger: str(input.messenger) } : {}),
      };

  if (input.legacyLeadId && isCrmUuid(input.legacyLeadId)) {
    const existing = await supabase
      .from("crm_deals")
      .select("id, contact_id")
      .eq("user_id", input.userId)
      .eq("legacy_lead_id", input.legacyLeadId)
      .maybeSingle();

    if (existing.error) throwDbError(existing.error.message);
    if (existing.data) {
      const dealId = str((existing.data as Record<string, unknown>).id);
      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        answers: normalizedAnswers,
      };
      if (contact?.id) patch.contact_id = contact.id;
      if (input.notes !== undefined) patch.notes = strOrNull(input.notes);
      const incomingMetaAttr =
        input.metaAttribution && typeof input.metaAttribution === "object" && !Array.isArray(input.metaAttribution) && Object.keys(input.metaAttribution).length > 0
          ? input.metaAttribution
          : null;
      if (incomingMetaAttr) {
        patch.meta_attribution = incomingMetaAttr;
      }
      const title = buildDealTitle({
        title: input.title,
        name: input.name,
        phone: input.phone,
        email: input.email,
        sourceLabel: input.sourceLabel,
      });
      if (title) patch.title = title;

      const updLegacy = await supabase.from("crm_deals").update(patch).eq("id", dealId).eq("user_id", input.userId);
      if (updLegacy.error && patch.meta_attribution && isMissingMetaAttributionColumnError(updLegacy.error.message)) {
        delete patch.meta_attribution;
        await supabase.from("crm_deals").update(patch).eq("id", dealId).eq("user_id", input.userId);
      }
      if (input.source === "voice_agent" && input.voiceSessionId) {
        await recordVoiceCallActivityIfMissing(supabase, {
          userId: input.userId,
          dealId,
          contactId: contact?.id ?? null,
          voiceSessionId: input.voiceSessionId,
          durationSec: input.callDurationSec ?? 0,
          transcript: input.callTranscript ?? [],
          sourceLabel: input.sourceLabel ?? null,
        });
      }
      return { dealId, contactId: contact?.id ?? null, updated: true };
    }
  }

  if (input.dedupeOpenDeal === true && contact?.id) {
    const openRes = await supabase
      .from("crm_deals")
      .select("id, stage_id, answers, notes, conversation_id")
      .eq("user_id", input.userId)
      .eq("pipeline_id", targetPipeline.id)
      .eq("contact_id", contact.id)
      .is("closed_at", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!openRes.error && openRes.data) {
      const openRow = openRes.data as Record<string, unknown>;
      const existingDealId = str(openRow.id);
      const existingAnswers = normalizeDealAnswersPayload(openRow.answers);
      const mergedAnswers: CrmDealAnswersPayload = {
        ...existingAnswers,
        ...normalizedAnswers,
        ...(existingAnswers.items || normalizedAnswers.items
          ? { items: normalizedAnswers.items ?? existingAnswers.items }
          : {}),
        ...(existingAnswers.extractedData || normalizedAnswers.extractedData
          ? {
              extractedData: {
                ...(existingAnswers.extractedData ?? {}),
                ...(normalizedAnswers.extractedData ?? {}),
              },
            }
          : {}),
      };
      const existingNotes = strOrNull(openRow.notes);
      const incomingNotes = strOrNull(input.notes);
      const mergedNotes =
        incomingNotes && existingNotes && !existingNotes.includes(incomingNotes)
          ? `${existingNotes}\n\n---\n${incomingNotes}`.slice(0, 8000)
          : incomingNotes || existingNotes;

      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        answers: mergedAnswers,
        notes: mergedNotes,
      };
      if (!strOrNull(openRow.conversation_id) && input.conversationId && isCrmUuid(input.conversationId)) {
        patch.conversation_id = input.conversationId;
      }
      if (input.agentId && isCrmUuid(input.agentId)) {
        patch.agent_id = input.agentId;
      }
      if (
        input.metaAttribution &&
        typeof input.metaAttribution === "object" &&
        !Array.isArray(input.metaAttribution) &&
        Object.keys(input.metaAttribution).length > 0
      ) {
        patch.meta_attribution = input.metaAttribution;
      }

      let upd = await supabase
        .from("crm_deals")
        .update(patch)
        .eq("id", existingDealId)
        .eq("user_id", input.userId);
      for (let attempt = 0; attempt < 2 && upd.error; attempt += 1) {
        let changed = false;
        if (patch.agent_id && isMissingAgentIdColumnError(upd.error.message)) {
          delete patch.agent_id;
          changed = true;
        }
        if (patch.meta_attribution && isMissingMetaAttributionColumnError(upd.error.message)) {
          delete patch.meta_attribution;
          changed = true;
        }
        if (!changed) break;
        upd = await supabase
          .from("crm_deals")
          .update(patch)
          .eq("id", existingDealId)
          .eq("user_id", input.userId);
      }

      await recordDealActivityCore(supabase, {
        userId: input.userId,
        dealId: existingDealId,
        contactId: contact.id,
        type: "automation_notice",
        body: `Повторное обращение (${strOrNull(input.sourceLabel) || str(input.source) || "CRM"}): сделка обновлена`,
        metadata: {
          source: str(input.source) || "manual",
          sourceLabel: strOrNull(input.sourceLabel),
          agentId: input.agentId ?? null,
        },
        authorName: strOrNull(input.sourceLabel) || "CRM",
      });

      if (input.source === "voice_agent" && input.voiceSessionId) {
        await recordVoiceCallActivityIfMissing(supabase, {
          userId: input.userId,
          dealId: existingDealId,
          contactId: contact.id,
          voiceSessionId: input.voiceSessionId,
          durationSec: input.callDurationSec ?? 0,
          transcript: input.callTranscript ?? [],
          sourceLabel: input.sourceLabel ?? null,
        });
      }

      return {
        dealId: existingDealId,
        contactId: contact.id,
        pipelineId: targetPipeline.id,
        stageId: strOrNull(openRow.stage_id),
        updated: true,
      };
    }
  }

  const targetStage =
    (input.stageId && isCrmUuid(input.stageId)
      ? targetPipeline.stages.find((s) => s.id === input.stageId)
      : null) ??
    targetPipeline.stages.find((s) => s.stageType === "active") ??
    targetPipeline.stages[0];
  if (!targetStage) {
    return {
      dealId: null,
      contactId: contact?.id ?? null,
      pipelineId: targetPipeline.id,
      stageId: null,
      updated: false,
    };
  }

  const customFields =
    input.customFields && Object.keys(input.customFields).length > 0
      ? validateAndCoerceCustomFields(
          input.customFields,
          await listFieldDefinitionsCore(supabase, input.userId, "deal"),
        )
      : {};

  const nowIso = new Date().toISOString();
  const [rrOwner, resolvedDefaultCurrency] = await Promise.all([
    assignNextRoundRobinOwnerCore(supabase, input.userId),
    str(input.currency)
      ? Promise.resolve("USD")
      : readCrmDefaultCurrencyCore(supabase, input.userId),
  ]);
  const baseUtm = asRecord(input.utm);
  const insertDealRow: Record<string, unknown> = {
    user_id: input.userId,
    pipeline_id: targetPipeline.id,
    stage_id: targetStage.id,
    contact_id: contact?.id ?? null,
    legacy_lead_id: input.legacyLeadId && isCrmUuid(input.legacyLeadId) ? input.legacyLeadId : null,
    title: buildDealTitle({
      title: input.title,
      name: input.name,
      phone: input.phone,
      email: input.email,
      sourceLabel: input.sourceLabel,
    }),
    amount: normalizeAmount(input.amount),
    currency: normalizeCurrency(input.currency, resolvedDefaultCurrency),
    position: 0,
    source: str(input.source) || "manual",
    source_label: strOrNull(input.sourceLabel),
    utm:
      cleanExternalId && !hasExternalIdCol
        ? { ...baseUtm, external_id: cleanExternalId }
        : baseUtm,
    answers: normalizedAnswers,
    notes: strOrNull(input.notes),
    tags: normalizeTags(input.tags),
    conversation_id:
      input.conversationId && isCrmUuid(input.conversationId) ? input.conversationId : null,
    ...(input.agentId && isCrmUuid(input.agentId) ? { agent_id: input.agentId } : {}),
    ...(cleanExternalId && hasExternalIdCol ? { external_id: cleanExternalId } : {}),
    ...(input.metaAttribution &&
    typeof input.metaAttribution === "object" &&
    !Array.isArray(input.metaAttribution) &&
    Object.keys(input.metaAttribution).length > 0
      ? { meta_attribution: input.metaAttribution }
      : {}),
    ...(Object.keys(customFields).length > 0 ? { custom_fields: customFields } : {}),
    ...(rrOwner ? { owner_id: rrOwner.ownerId, owner_name: rrOwner.ownerName } : {}),
    created_at: nowIso,
    updated_at: nowIso,
  };

  let inserted = await supabase
    .from("crm_deals")
    .insert(insertDealRow)
    .select("id")
    .single();

  for (let attempt = 0; attempt < 3 && inserted.error; attempt += 1) {
    let changed = false;
    if (insertDealRow.agent_id && isMissingAgentIdColumnError(inserted.error.message)) {
      delete insertDealRow.agent_id;
      changed = true;
    }
    if (
      insertDealRow.meta_attribution &&
      isMissingMetaAttributionColumnError(inserted.error.message)
    ) {
      delete insertDealRow.meta_attribution;
      changed = true;
    }
    if (
      cleanExternalId &&
      hasExternalIdCol &&
      insertDealRow.external_id &&
      isMissingExternalIdColumnError(inserted.error.message)
    ) {
      delete insertDealRow.external_id;
      insertDealRow.utm = { ...baseUtm, external_id: cleanExternalId };
      changed = true;
    }
    if (!changed) break;
    inserted = await supabase
      .from("crm_deals")
      .insert(insertDealRow)
      .select("id")
      .single();
  }

  if (inserted.error) {
    if (inserted.error.code === "23505" && cleanExternalId) {
      const raced = await supabase
        .from("crm_deals")
        .select("id, contact_id, pipeline_id, stage_id")
        .eq("user_id", input.userId)
        .eq("external_id", cleanExternalId)
        .limit(1)
        .maybeSingle();
      if (!raced.error && raced.data) {
        const row = raced.data as Record<string, unknown>;
        return {
          dealId: strOrNull(row.id),
          contactId: strOrNull(row.contact_id),
          pipelineId: strOrNull(row.pipeline_id) ?? targetPipeline.id,
          stageId: strOrNull(row.stage_id) ?? targetStage.id,
          updated: false,
          deduplicated: true,
        };
      }
    }
    if (inserted.error.code === "23505" && input.legacyLeadId) {
      return {
        dealId: null,
        contactId: contact?.id ?? null,
        pipelineId: targetPipeline.id,
        stageId: targetStage.id,
        updated: true,
      };
    }
    throwDbError(inserted.error.message);
  }

  const createdDealId = str((inserted.data as Record<string, unknown>).id);
  await recordDealActivityCore(supabase, {
    userId: input.userId,
    dealId: createdDealId,
    contactId: contact?.id ?? null,
    type: "deal_created",
    body: "Сделка создана",
    metadata: {
      source: str(input.source) || "manual",
      sourceLabel: strOrNull(input.sourceLabel),
      stageName: targetStage.name,
    },
    createdAt: nowIso,
  });

  if (input.source === "voice_agent" && input.voiceSessionId) {
    await recordVoiceCallActivityIfMissing(supabase, {
      userId: input.userId,
      dealId: createdDealId,
      contactId: contact?.id ?? null,
      voiceSessionId: input.voiceSessionId,
      durationSec: input.callDurationSec ?? 0,
      transcript: input.callTranscript ?? [],
      sourceLabel: input.sourceLabel ?? null,
    });
  }

  return {
    dealId: createdDealId,
    contactId: contact?.id ?? null,
    pipelineId: targetPipeline.id,
    stageId: targetStage.id,
    updated: false,
  };
}

async function recordVoiceCallActivityIfMissing(
  supabase: SupabaseClient,
  input: {
    userId: string;
    dealId: string;
    contactId: string | null;
    voiceSessionId: string;
    durationSec: number;
    transcript: Array<{ role: "user" | "assistant"; text: string }>;
    sourceLabel: string | null;
  },
) {
  const existing = await supabase
    .from("crm_activities")
    .select("id")
    .eq("user_id", input.userId)
    .eq("deal_id", input.dealId)
    .eq("type", "call")
    .contains("metadata", { voiceSessionId: input.voiceSessionId })
    .limit(1);

  if (existing.error || (existing.data && existing.data.length > 0)) return;

  await recordDealActivityCore(supabase, {
    userId: input.userId,
    dealId: input.dealId,
    contactId: input.contactId,
    type: "call",
    body: input.transcript.map((t) => `${t.role === "user" ? "Клиент" : "Агент"}: ${t.text}`).join("\n").slice(0, 4000),
    metadata: {
      voiceSessionId: input.voiceSessionId,
      durationSec: Math.max(0, Math.round(input.durationSec)),
      transcript: input.transcript.slice(-40),
    },
    authorName: input.sourceLabel || "Голосовой агент",
  });
}

// ---------------------------------------------------------------------------
// Pipelines CRUD
// ---------------------------------------------------------------------------

export async function createPipelineCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    name: string;
    kind?: CrmPipelineKind;
    templateKey?: string | null;
    locale?: string;
    lostReasons?: string[];
    stages?: IncomingPipelineStageInput[];
    handoffEnabled?: boolean;
    handoffMode?: CrmHandoffMode;
    handoffTargetPipelineId?: string | null;
    handoffTargetStageId?: string | null;
    handoffCopyFiles?: boolean;
    defaultChecklist?: string[];
  },
): Promise<CrmPipeline> {
  const name = str(input.name).slice(0, 120);
  if (!name) throw new CrmValidationError("Укажите название воронки.");

  const kind: CrmPipelineKind = normalizePipelineKind(input.kind);
  const { pipelines: existing, projectsMigrationReady } = await listPipelinesWithStatusCore(
    supabase,
    userId,
  );
  if (kind === "projects" && !projectsMigrationReady) {
    throw new CrmValidationError(
      "Для создания воронок проектов выполните SQL-миграцию 20261250_crm_projects_realization.sql в Supabase.",
      503,
      "PROJECTS_MIGRATION_REQUIRED",
    );
  }
  const hasSalesDefault = existing.some((p) => p.isDefault);
  const isDefault = kind === "sales" && !hasSalesDefault;
  const position = existing.reduce((max, item) => Math.max(max, item.position + 1), 0);
  const matchedTemplate = input.templateKey
    ? getPipelineTemplateByKey(input.templateKey, input.locale)
    : null;
  const lostReasons = normalizeLostReasons(
    input.lostReasons !== undefined
      ? input.lostReasons
      : matchedTemplate?.kind === kind
        ? matchedTemplate.lostReasons
        : undefined,
  );
  const defaultChecklist = normalizeDefaultChecklist(
    input.defaultChecklist !== undefined
      ? input.defaultChecklist
      : kind === "projects" && matchedTemplate?.kind === "projects"
        ? matchedTemplate.defaultChecklist
        : undefined,
  );

  const normalizedStages = resolveIncomingPipelineStages({
    kind,
    stages: input.stages,
    templateKey: input.templateKey,
    locale: input.locale,
  });

  if (!normalizedStages.some((s) => s.stage_type === "active")) {
    throw new CrmValidationError("В воронке должен быть хотя бы один активный этап.");
  }
  if (!normalizedStages.some((s) => s.stage_type === "won")) {
    normalizedStages.push({
      name: kind === "projects" ? "Завершён" : "Сделка (Успешно)",
      color: "#16A34A",
      stage_type: "won",
      position: normalizedStages.length,
    });
  }
  if (!normalizedStages.some((s) => s.stage_type === "lost")) {
    normalizedStages.push({
      name: kind === "projects" ? "Отменён" : "Отказ",
      color: "#E11D48",
      stage_type: "lost",
      position: normalizedStages.length,
    });
  }

  let handoffTargetPipelineId: string | null = null;
  let handoffTargetStageId: string | null = null;
  const handoffEnabled = kind === "sales" && input.handoffEnabled === true;
  if (input.handoffTargetPipelineId && isCrmUuid(input.handoffTargetPipelineId)) {
    const targetPipe = existing.find((p) => p.id === input.handoffTargetPipelineId);
    if (targetPipe && targetPipe.kind === "projects") {
      handoffTargetPipelineId = targetPipe.id;
      if (input.handoffTargetStageId && isCrmUuid(input.handoffTargetStageId)) {
        const targetStage = targetPipe.stages.find((s) => s.id === input.handoffTargetStageId);
        if (targetStage) handoffTargetStageId = targetStage.id;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const baseInsert: Record<string, unknown> = {
    user_id: userId,
    name,
    is_default: isDefault,
    position,
    lost_reasons: lostReasons,
    created_at: nowIso,
    updated_at: nowIso,
  };
  const projectsInsertPayload: Record<string, unknown> = {
    ...baseInsert,
    kind,
    handoff_enabled: handoffEnabled,
    handoff_mode: normalizeHandoffMode(input.handoffMode),
    handoff_target_pipeline_id: handoffTargetPipelineId,
    handoff_target_stage_id: handoffTargetStageId,
    handoff_copy_files: input.handoffCopyFiles !== false,
    default_checklist: defaultChecklist,
  };
  let inserted = await supabase
    .from("crm_pipelines")
    .insert(projectsMigrationReady ? projectsInsertPayload : baseInsert)
    .select(projectsMigrationReady ? PIPELINE_SELECT_WITH_HANDOFF_MODE : PIPELINE_SELECT_LEGACY)
    .single();

  if (
    inserted.error &&
    projectsMigrationReady &&
    isMissingPipelineHandoffModeColumnError(inserted.error.message)
  ) {
    const withoutMode = { ...projectsInsertPayload };
    delete withoutMode.handoff_mode;
    inserted = (await supabase
      .from("crm_pipelines")
      .insert(withoutMode)
      .select(PIPELINE_SELECT_FULL)
      .single()) as unknown as typeof inserted;
  }

  if (
    inserted.error &&
    projectsMigrationReady &&
    isMissingPipelineProjectsColumnError(inserted.error.message)
  ) {
    if (kind === "projects") {
      throw new CrmValidationError(
        "Для создания воронок проектов выполните SQL-миграцию 20261250_crm_projects_realization.sql в Supabase.",
        503,
        "PROJECTS_MIGRATION_REQUIRED",
      );
    }
    inserted = (await supabase
      .from("crm_pipelines")
      .insert(baseInsert)
      .select(PIPELINE_SELECT_LEGACY)
      .single()) as unknown as typeof inserted;
  }

  if (inserted.error) throwDbError(inserted.error.message);
  const pipelineRow = inserted.data as unknown as Record<string, unknown>;
  const pipelineId = str(pipelineRow.id);

  const stagesRes = await supabase
    .from("crm_stages")
    .insert(
      normalizedStages.map((stage, idx) => ({
        user_id: userId,
        pipeline_id: pipelineId,
        name: stage.name,
        color: stage.color,
        stage_type: stage.stage_type,
        position: idx,
      })),
    )
    .select("id, user_id, pipeline_id, name, color, stage_type, position, created_at");

  if (stagesRes.error) throwDbError(stagesRes.error.message);
  const stages = ((stagesRes.data ?? []) as Array<Record<string, unknown>>).map(mapStageRow);
  return mapPipelineRow(pipelineRow, stages);
}

export async function updatePipelineCore(
  supabase: SupabaseClient,
  userId: string,
  pipelineId: string,
  input: {
    name?: string;
    kind?: CrmPipelineKind;
    lostReasons?: string[];
    stages?: Array<{ id?: string; name: string; color?: string; stageType?: CrmStageType }>;
    moveDealsToStageId?: string | null;
    stageMigrations?: Record<string, string>;
    handoffEnabled?: boolean;
    handoffMode?: CrmHandoffMode;
    handoffTargetPipelineId?: string | null;
    handoffTargetStageId?: string | null;
    handoffCopyFiles?: boolean;
    defaultChecklist?: string[];
  },
): Promise<CrmPipeline | null> {
  if (!isCrmUuid(pipelineId)) return null;

  const { pipelines, projectsMigrationReady } = await listPipelinesWithStatusCore(supabase, userId);
  const current = pipelines.find((p) => p.id === pipelineId);
  if (!current) return null;

  const pipelinePatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  let touchesProjectCols = false;

  if (input.name !== undefined) {
    const cleanName = str(input.name).slice(0, 120);
    if (!cleanName) throw new CrmValidationError("Название воронки не может быть пустым.");
    pipelinePatch.name = cleanName;
  }
  if (input.lostReasons !== undefined) {
    pipelinePatch.lost_reasons = normalizeLostReasons(input.lostReasons);
  }
  if (input.kind !== undefined && !current.isDefault) {
    pipelinePatch.kind = normalizePipelineKind(input.kind);
    touchesProjectCols = true;
  }
  if (input.defaultChecklist !== undefined) {
    pipelinePatch.default_checklist = normalizeDefaultChecklist(input.defaultChecklist);
    touchesProjectCols = true;
  }
  if (input.handoffCopyFiles !== undefined) {
    pipelinePatch.handoff_copy_files = input.handoffCopyFiles !== false;
    touchesProjectCols = true;
  }
  if (input.handoffMode !== undefined) {
    pipelinePatch.handoff_mode = normalizeHandoffMode(input.handoffMode);
  }
  if (input.handoffTargetPipelineId !== undefined) {
    if (input.handoffTargetPipelineId === null || input.handoffTargetPipelineId === "") {
      pipelinePatch.handoff_target_pipeline_id = null;
      pipelinePatch.handoff_target_stage_id = null;
    } else if (isCrmUuid(input.handoffTargetPipelineId)) {
      const targetPipe = pipelines.find((p) => p.id === input.handoffTargetPipelineId);
      if (!targetPipe || targetPipe.kind !== "projects") {
        throw new CrmValidationError("Целевая воронка автопередачи должна иметь тип «Проекты».");
      }
      pipelinePatch.handoff_target_pipeline_id = targetPipe.id;
      if (input.handoffTargetStageId !== undefined) {
        if (!input.handoffTargetStageId) {
          pipelinePatch.handoff_target_stage_id = null;
        } else if (
          isCrmUuid(input.handoffTargetStageId) &&
          targetPipe.stages.some((s) => s.id === input.handoffTargetStageId)
        ) {
          pipelinePatch.handoff_target_stage_id = input.handoffTargetStageId;
        } else {
          throw new CrmValidationError("Выбранный этап не принадлежит целевой воронке проектов.");
        }
      }
    } else {
      throw new CrmValidationError("Некорректная целевая воронка автопередачи.");
    }
    touchesProjectCols = true;
  } else if (input.handoffTargetStageId !== undefined) {
    if (!input.handoffTargetStageId) {
      pipelinePatch.handoff_target_stage_id = null;
    } else if (current.handoffTargetPipelineId) {
      const targetPipe = pipelines.find((p) => p.id === current.handoffTargetPipelineId);
      if (
        targetPipe &&
        isCrmUuid(input.handoffTargetStageId) &&
        targetPipe.stages.some((s) => s.id === input.handoffTargetStageId)
      ) {
        pipelinePatch.handoff_target_stage_id = input.handoffTargetStageId;
      } else {
        throw new CrmValidationError("Выбранный этап не принадлежит целевой воронке проектов.");
      }
    }
    touchesProjectCols = true;
  }
  if (input.handoffEnabled !== undefined) {
    const nextEnabled = Boolean(input.handoffEnabled);
    const effectiveTargetId =
      pipelinePatch.handoff_target_pipeline_id !== undefined
        ? (pipelinePatch.handoff_target_pipeline_id as string | null)
        : current.handoffTargetPipelineId;
    if (nextEnabled && (!effectiveTargetId || !pipelines.some((p) => p.id === effectiveTargetId && p.kind === "projects"))) {
      throw new CrmValidationError("Выберите целевую воронку реализации для автопередачи.");
    }
    pipelinePatch.handoff_enabled = nextEnabled;
    touchesProjectCols = true;
  }

  if (touchesProjectCols && !projectsMigrationReady) {
    throw new CrmValidationError(
      "Для настроек проектов и автопередачи выполните SQL-миграцию 20261250_crm_projects_realization.sql в Supabase.",
      503,
      "PROJECTS_MIGRATION_REQUIRED",
    );
  }

  let updateRes = await supabase
    .from("crm_pipelines")
    .update(pipelinePatch)
    .eq("id", pipelineId)
    .eq("user_id", userId);
  if (
    updateRes.error &&
    "handoff_mode" in pipelinePatch &&
    isMissingPipelineHandoffModeColumnError(updateRes.error.message)
  ) {
    const fallbackPatch = { ...pipelinePatch };
    delete fallbackPatch.handoff_mode;
    updateRes = await supabase
      .from("crm_pipelines")
      .update(fallbackPatch)
      .eq("id", pipelineId)
      .eq("user_id", userId);
  }
  if (updateRes.error) {
    if (isMissingPipelineProjectsColumnError(updateRes.error.message)) {
      throw new CrmValidationError(
        "Для настроек проектов и автопередачи выполните SQL-миграцию 20261250_crm_projects_realization.sql в Supabase.",
        503,
        "PROJECTS_MIGRATION_REQUIRED",
      );
    }
    throwDbError(updateRes.error.message);
  }

  if (Array.isArray(input.stages)) {
    const incoming = input.stages
      .map((s, idx) => ({
        id: s.id && isCrmUuid(s.id) ? s.id : null,
        name: str(s.name).slice(0, 80) || `Этап ${idx + 1}`,
        color: normalizeStageHexColor(s.color) ?? "#2563EB",
        stageType: normalizeStageType(s.stageType),
        position: idx,
      }))
      .slice(0, 25);

    if (!incoming.some((s) => s.stageType === "active")) {
      throw new CrmValidationError("В воронке должен остаться хотя бы один активный этап.");
    }
    if (!incoming.some((s) => s.stageType === "won")) {
      throw new CrmValidationError("В воронке должен быть этап успешного завершения (won).");
    }
    if (!incoming.some((s) => s.stageType === "lost")) {
      throw new CrmValidationError("В воронке должен быть этап отказа (lost).");
    }

    const existingIds = new Set(current.stages.map((s) => s.id));
    const keptIds = new Set(incoming.map((s) => s.id).filter((id): id is string => Boolean(id)));
    const removedStages = current.stages.filter((s) => !keptIds.has(s.id));

    // Create new stages first so moveDealsToStageId can also reference existing or kept stages
    for (const stage of incoming) {
      if (stage.id && existingIds.has(stage.id)) {
        const res = await supabase
          .from("crm_stages")
          .update({
            name: stage.name,
            color: stage.color,
            stage_type: stage.stageType,
            position: stage.position,
          })
          .eq("id", stage.id)
          .eq("pipeline_id", pipelineId)
          .eq("user_id", userId);
        if (res.error) throwDbError(res.error.message);
      } else {
        const res = await supabase.from("crm_stages").insert({
          user_id: userId,
          pipeline_id: pipelineId,
          name: stage.name,
          color: stage.color,
          stage_type: stage.stageType,
          position: stage.position,
        });
        if (res.error) throwDbError(res.error.message);
      }
    }

    if (removedStages.length > 0) {
      const removedIds = removedStages.map((s) => s.id);
      const dealsOnRemoved = await supabase
        .from("crm_deals")
        .select("id, stage_id")
        .eq("user_id", userId)
        .eq("pipeline_id", pipelineId)
        .in("stage_id", removedIds);
      if (dealsOnRemoved.error) throwDbError(dealsOnRemoved.error.message);

      const affectedRows = (dealsOnRemoved.data ?? []) as Array<Record<string, unknown>>;
      if (affectedRows.length > 0) {
        const updatedList = await listPipelinesWithStagesCore(supabase, userId);
        const updatedPipeline = updatedList.find((p) => p.id === pipelineId);
        const validTargetIds = new Set((updatedPipeline?.stages ?? []).map((s) => s.id));

        for (const removedId of removedIds) {
          const hasDeals = affectedRows.some((row) => str(row.stage_id) === removedId);
          if (!hasDeals) continue;

          const specificTarget = input.stageMigrations?.[removedId];
          const targetId =
            specificTarget && validTargetIds.has(specificTarget)
              ? specificTarget
              : input.moveDealsToStageId && validTargetIds.has(input.moveDealsToStageId)
                ? input.moveDealsToStageId
                : null;

          if (!targetId) {
            throw new CrmValidationError(
              "Перед удалением этапа со сделками выберите этап для их переноса (moveDealsToStageId).",
              400,
              "MOVE_TARGET_REQUIRED",
            );
          }

          const targetStage = updatedPipeline?.stages.find((s) => s.id === targetId);
          const transition = computeStageTransition(targetStage?.stageType ?? "active");
          const moveRes = await supabase
            .from("crm_deals")
            .update({
              stage_id: targetId,
              closed_at: transition.closed_at,
              lost_reason: transition.lost_reason,
              updated_at: new Date().toISOString(),
            })
            .eq("user_id", userId)
            .eq("pipeline_id", pipelineId)
            .eq("stage_id", removedId);
          if (moveRes.error) throwDbError(moveRes.error.message);
        }
      }

      const delRes = await supabase
        .from("crm_stages")
        .delete()
        .eq("user_id", userId)
        .eq("pipeline_id", pipelineId)
        .in("id", removedIds);
      if (delRes.error) throwDbError(delRes.error.message);
    }
  }

  const refreshed = await listPipelinesWithStagesCore(supabase, userId);
  return refreshed.find((p) => p.id === pipelineId) ?? null;
}

export async function deletePipelineCore(
  supabase: SupabaseClient,
  userId: string,
  pipelineId: string,
  moveDealsToPipelineId?: string | null,
): Promise<{ ok: boolean }> {
  if (!isCrmUuid(pipelineId)) {
    throw new CrmValidationError("Воронка не найдена.", 404);
  }

  const pipelines = await listPipelinesWithStagesCore(supabase, userId);
  const target = pipelines.find((p) => p.id === pipelineId);
  if (!target) {
    throw new CrmValidationError("Воронка не найдена.", 404);
  }
  if (target.isDefault) {
    throw new CrmValidationError("Нельзя удалить основную воронку по умолчанию.", 400);
  }

  const countRes = await supabase
    .from("crm_deals")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("pipeline_id", pipelineId);
  if (countRes.error) throwDbError(countRes.error.message);

  const dealsCount = countRes.count ?? 0;
  if (dealsCount > 0) {
    const sameKindFallback = pipelines.find(
      (p) => p.id !== pipelineId && p.kind === target.kind,
    );
    const dest =
      moveDealsToPipelineId && isCrmUuid(moveDealsToPipelineId)
        ? pipelines.find((p) => p.id === moveDealsToPipelineId && p.id !== pipelineId) ?? sameKindFallback
        : sameKindFallback ?? null;
    const destStage = dest?.stages.find((s) => s.stageType === "active") ?? dest?.stages[0];
    if (!dest || !destStage) {
      throw new CrmValidationError(
        "В воронке есть сделки. Укажите другую воронку для их переноса.",
        400,
        "PIPELINE_HAS_DEALS",
      );
    }

    const moveRes = await supabase
      .from("crm_deals")
      .update({
        pipeline_id: dest.id,
        stage_id: destStage.id,
        closed_at: null,
        lost_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("pipeline_id", pipelineId);
    if (moveRes.error) throwDbError(moveRes.error.message);
  }

  const delRes = await supabase
    .from("crm_pipelines")
    .delete()
    .eq("id", pipelineId)
    .eq("user_id", userId);
  if (delRes.error) throwDbError(delRes.error.message);

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Deals query, CRUD & CSV import/export
// ---------------------------------------------------------------------------

export type ListDealsOptions = {
  pipelineId?: string | null;
  view?: "kanban" | "list";
  q?: string | null;
  stageId?: string | null;
  stageIds?: string[] | null;
  source?: string | null;
  tag?: string | null;
  address?: string | null;
  amountMin?: number | null;
  amountMax?: number | null;
  ownerId?: string | null;
  agentId?: string | null;
  status?: CrmDealStatusFilter | null;
  taskStatus?: "all" | "overdue" | "no_task" | "scheduled" | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  sort?: CrmDealSortKey | null;
  limit?: number;
  offset?: number;
  scopeFilter?: { crmScope: CrmScope; actorId: string } | null;
  preloadedPipelines?: { pipelines: CrmPipeline[]; defaultPipeline: CrmPipeline };
};

async function findMatchingContactIdsByAddress(
  supabase: SupabaseClient,
  userId: string,
  addressQuery: string,
): Promise<{ ids: string[]; columnMissing: boolean }> {
  const escaped = escapeCrmIlikeTerm(addressQuery.slice(0, 120));
  if (!escaped) return { ids: [], columnMissing: false };
  const res = await supabase
    .from("crm_contacts")
    .select("id")
    .eq("user_id", userId)
    .ilike("address", `%${escaped}%`)
    .limit(2000);
  if (res.error) {
    if (isMissingContactAddressColumnError(res.error.message)) {
      return { ids: [], columnMissing: true };
    }
    throwDbError(res.error.message);
  }
  const ids = ((res.data ?? []) as unknown as Array<Record<string, unknown>>)
    .map((r) => str(r.id))
    .filter((id) => isCrmUuid(id));
  return { ids, columnMissing: false };
}

function applyDealsOwnerAndScope<T extends { eq: (c: string, v: unknown) => T; is: (c: string, v: null) => T; or: (f: string) => T }>(
  query: T,
  ownerId: string | null,
  scopeFilter?: { crmScope: CrmScope; actorId: string } | null,
): T {
  if (scopeFilter?.crmScope === "own_only") {
    return query.eq("owner_id", scopeFilter.actorId);
  }
  if (scopeFilter?.crmScope === "own_and_unassigned") {
    if (ownerId === "unassigned") return query.is("owner_id", null);
    if (ownerId === scopeFilter.actorId) return query.eq("owner_id", scopeFilter.actorId);
    return query.or(`owner_id.eq.${scopeFilter.actorId},owner_id.is.null`);
  }
  if (ownerId === "unassigned") return query.is("owner_id", null);
  if (ownerId && isCrmUuid(ownerId)) return query.eq("owner_id", ownerId);
  return query;
}

async function findMatchingContactIdsForDealsSearch(
  supabase: SupabaseClient,
  userId: string,
  query: string,
): Promise<string[]> {
  const contactOr = buildContactsSearchOr(query, true);
  if (!contactOr) return [];
  let res = await supabase
    .from("crm_contacts")
    .select("id")
    .eq("user_id", userId)
    .or(contactOr)
    .limit(200);
  if (res.error && isMissingContactAddressColumnError(res.error.message)) {
    const legacyOr = buildContactsSearchOr(query, false);
    if (!legacyOr) return [];
    res = await supabase
      .from("crm_contacts")
      .select("id")
      .eq("user_id", userId)
      .or(legacyOr)
      .limit(200);
  }
  if (res.error) throwDbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>)
    .map((r) => str(r.id))
    .filter((id) => isCrmUuid(id));
}

export async function searchDealsForPickerCore(
  supabase: SupabaseClient,
  userId: string,
  options?: {
    q?: string | null;
    limit?: number;
    scopeFilter?: { crmScope: CrmScope; actorId: string } | null;
  },
): Promise<Array<CrmDealPickerItem & { legacyLeadId: string | null }>> {
  const q = options?.q?.trim() ?? "";
  const limit = Math.min(50, Math.max(1, options?.limit ?? 20));

  async function hydratePickerRows(
    rows: Array<Record<string, unknown>>,
  ): Promise<Array<CrmDealPickerItem & { legacyLeadId: string | null }>> {
    if (rows.length === 0) return [];
    const stageIds = [...new Set(rows.map((r) => str(r.stage_id)).filter((id) => isCrmUuid(id)))];
    const contactIds = [...new Set(rows.map((r) => str(r.contact_id)).filter((id) => isCrmUuid(id)))];

    const stagesPromise =
      stageIds.length > 0
        ? supabase
            .from("crm_stages")
            .select("id, name, color")
            .eq("user_id", userId)
            .in("id", stageIds)
        : Promise.resolve({ data: [], error: null });

    const loadContacts = async () => {
      if (contactIds.length === 0) return { data: [], error: null };
      const res = await supabase
        .from("crm_contacts")
        .select("id, name, phone, email, address")
        .eq("user_id", userId)
        .in("id", contactIds);
      if (res.error && isMissingContactAddressColumnError(res.error.message)) {
        return supabase
          .from("crm_contacts")
          .select("id, name, phone, email")
          .eq("user_id", userId)
          .in("id", contactIds);
      }
      return res;
    };

    const [stagesRes, contactsRes] = await Promise.all([stagesPromise, loadContacts()]);

    const stageMap = new Map<string, { name: string; color: string }>();
    for (const s of (stagesRes.data ?? []) as Array<Record<string, unknown>>) {
      stageMap.set(str(s.id), {
        name: str(s.name),
        color: str(s.color) || "#71717a",
      });
    }

    const contactMap = new Map<
      string,
      { name: string | null; phone: string | null; email: string | null; address: string | null }
    >();
    for (const c of (contactsRes.data ?? []) as Array<Record<string, unknown>>) {
      contactMap.set(str(c.id), {
        name: strOrNull(c.name),
        phone: strOrNull(c.phone),
        email: strOrNull(c.email),
        address: strOrNull(c.address),
      });
    }

    return rows.map((r) => {
      const stageId = str(r.stage_id);
      const contactId = strOrNull(r.contact_id);
      const stage = stageMap.get(stageId);
      const contact = contactId ? contactMap.get(contactId) : undefined;
      return {
        id: str(r.id),
        title: str(r.title) || "Сделка",
        amount: normalizeAmount(r.amount),
        currency: normalizeCurrency(r.currency),
        stageId,
        stageName: stage?.name ?? "",
        stageColor: stage?.color ?? "#71717a",
        contactId,
        contactName: contact?.name ?? null,
        contactPhone: contact?.phone ?? null,
        contactEmail: contact?.email ?? null,
        contactAddress: contact?.address ?? null,
        createdAt: str(r.created_at),
        updatedAt: str(r.updated_at) || str(r.created_at),
        legacyLeadId: strOrNull(r.legacy_lead_id),
      };
    });
  }

  const matchingContactIds = q
    ? await findMatchingContactIdsForDealsSearch(supabase, userId, q)
    : [];
  const searchOr = buildDealsSearchOr(q, matchingContactIds);

  let query = supabase
    .from("crm_deals")
    .select("id, title, amount, currency, stage_id, contact_id, legacy_lead_id, created_at, updated_at")
    .eq("user_id", userId);

  query = applyDealsOwnerAndScope(query, null, options?.scopeFilter);
  if (searchOr) query = query.or(searchOr);

  const res = await query.order("updated_at", { ascending: false }).limit(limit);
  if (res.error) throwDbError(res.error.message);

  const rows = (res.data ?? []) as Array<Record<string, unknown>>;
  if (rows.length > 0) {
    return hydratePickerRows(rows);
  }

  if (!q) return [];

  // Fallback for diacritic-insensitive / cross-field queries (e.g. "kovac" -> "Kováč" or "ronald bratislava")
  let fallbackQuery = supabase
    .from("crm_deals")
    .select("id, title, amount, currency, stage_id, contact_id, legacy_lead_id, created_at, updated_at")
    .eq("user_id", userId);
  fallbackQuery = applyDealsOwnerAndScope(fallbackQuery, null, options?.scopeFilter);
  const fallbackRes = await fallbackQuery.order("updated_at", { ascending: false }).limit(1000);
  if (fallbackRes.error) throwDbError(fallbackRes.error.message);

  const fallbackRows = (fallbackRes.data ?? []) as Array<Record<string, unknown>>;
  if (fallbackRows.length === 0) return [];

  const hydratedAll = await hydratePickerRows(fallbackRows);
  return filterDealsForTaskPicker(hydratedAll, q, limit);
}

export async function listDealsWithPaymentsCore(
  supabase: SupabaseClient,
  userId: string,
  options?: ListDealsOptions,
): Promise<{
  result: CrmDealsPageResult;
  preloadedPayments?: DealPaymentSummaryRow[];
}> {
  const { pipelines, defaultPipeline } =
    options?.preloadedPipelines ?? (await ensureDefaultPipelineCore(supabase, userId));
  const pipeline =
    (options?.pipelineId && isCrmUuid(options.pipelineId)
      ? pipelines.find((p) => p.id === options.pipelineId)
      : null) ?? defaultPipeline;

  const view = options?.view === "list" ? "list" : "kanban";
  const q = options?.q?.trim() ?? "";
  const validStageIds = Array.isArray(options?.stageIds)
    ? [...new Set(options.stageIds.filter((id) => isCrmUuid(id)))]
    : [];
  const singleStageId = options?.stageId && isCrmUuid(options.stageId) ? options.stageId : null;
  const stageIds = validStageIds.length > 0 ? validStageIds : singleStageId ? [singleStageId] : [];
  const source = options?.source?.trim() || null;
  const tag = options?.tag?.trim() || null;
  const addressQuery = options?.address?.trim() || "";
  const amountMin =
    typeof options?.amountMin === "number" && Number.isFinite(options.amountMin)
      ? options.amountMin
      : null;
  const amountMax =
    typeof options?.amountMax === "number" && Number.isFinite(options.amountMax)
      ? options.amountMax
      : null;
  const ownerId = options?.ownerId?.trim() || null;
  const rawAgentId = options?.agentId?.trim() || "";
  const agentFilter =
    rawAgentId === "none"
      ? "none"
      : rawAgentId && isCrmUuid(rawAgentId)
        ? rawAgentId
        : null;
  const sort = normalizeDealSort(options?.sort);
  const statusParam: CrmDealStatusFilter | null =
    options?.status === "open" ||
    options?.status === "won" ||
    options?.status === "lost" ||
    options?.status === "all"
      ? options.status
      : null;
  const effectiveStatus: CrmDealStatusFilter =
    statusParam ?? (stageIds.length > 0 ? "all" : view === "kanban" ? "open" : "all");
  const taskStatus = options?.taskStatus ?? null;
  const nowIso = new Date().toISOString();
  const { fromIso: dateFrom, toIso: dateTo } = normalizeDateRangeBounds(
    options?.dateFrom,
    options?.dateTo,
  );

  const [matchingContactIds, addressMatch] = await Promise.all([
    q ? findMatchingContactIdsForDealsSearch(supabase, userId, q) : Promise.resolve([]),
    addressQuery
      ? findMatchingContactIdsByAddress(supabase, userId, addressQuery)
      : Promise.resolve(null),
  ]);

  if (addressMatch && !addressMatch.columnMissing && addressMatch.ids.length === 0) {
    const emptyStats: Record<string, { count: number; totalAmount: number }> = {};
    for (const st of pipeline.stages) {
      emptyStats[st.id] = { count: 0, totalAmount: 0 };
    }
    return {
      result: {
        pipeline,
        deals: [],
        stageStats: emptyStats,
        kpi: {
          totalActiveCount: 0,
          totalActiveAmount: 0,
          newCount: 0,
          inProgressCount: 0,
          wonCount: 0,
          wonAmount: 0,
          lostCount: 0,
          paidAmount: 0,
          paidByCurrency: {},
        },
        counts: { open: 0, won: 0, lost: 0 },
        hasMore: false,
        nextOffset: null,
        totalCount: 0,
        availableTags: [],
      },
    };
  }

  const addressSqlIds =
    addressMatch && !addressMatch.columnMissing && addressMatch.ids.length > 0 && addressMatch.ids.length <= 120
      ? addressMatch.ids
      : null;
  const addressContactIdSet =
    addressMatch && !addressMatch.columnMissing && addressMatch.ids.length > 120
      ? new Set(addressMatch.ids)
      : null;
  const searchOr = buildDealsSearchOr(q, matchingContactIds);

  const activeIds = pipeline.stages
    .filter((stage) => stage.stageType === "active")
    .map((stage) => stage.id);
  const wonIds = pipeline.stages
    .filter((stage) => stage.stageType === "won")
    .map((stage) => stage.id);
  const lostIds = pipeline.stages
    .filter((stage) => stage.stageType === "lost")
    .map((stage) => stage.id);

  let targetStageIds: string[] | null = null;
  let stageFilterEmpty = false;
  if (stageIds.length > 0) {
    if (effectiveStatus !== "all") {
      const expectedType = effectiveStatus === "open" ? "active" : effectiveStatus;
      const matchingIds = stageIds.filter((id) => {
        const st = pipeline.stages.find((stage) => stage.id === id);
        return st && st.stageType === expectedType;
      });
      if (matchingIds.length === 0) {
        stageFilterEmpty = true;
      } else {
        targetStageIds = matchingIds;
      }
    } else {
      targetStageIds = stageIds;
    }
  } else if (effectiveStatus === "open") {
    targetStageIds = activeIds;
  } else if (effectiveStatus === "won") {
    targetStageIds = wonIds;
  } else if (effectiveStatus === "lost") {
    targetStageIds = lostIds;
  }

  const maxLimit = view === "kanban" ? 1000 : MAX_DEALS_LIMIT;
  const limit = parseLimit(options?.limit, DEFAULT_DEALS_LIMIT, maxLimit);
  const offset = parseOffset(options?.offset);
  const needsInMemoryProcessing =
    Boolean(addressContactIdSet) || sort === "stage_asc" || sort === "stage_desc";
  const skipDealsFetch = stageFilterEmpty || Boolean(targetStageIds && targetStageIds.length === 0);

  // Stats query (filtered by search/source/tag/date/owner/agent/address/amount, across all stages of the pipeline)
  const buildStatsQuery = (applyAgentFilter: boolean) => {
    let qBuilder = supabase
      .from("crm_deals")
      .select("id, stage_id, amount, currency, next_task_at, tags, contact_id")
      .eq("user_id", userId)
      .eq("pipeline_id", pipeline.id);

    if (source) qBuilder = qBuilder.eq("source", source);
    if (tag) qBuilder = qBuilder.contains("tags", [tag]);
    if (amountMin !== null) qBuilder = qBuilder.gte("amount", amountMin);
    if (amountMax !== null) qBuilder = qBuilder.lte("amount", amountMax);
    if (addressSqlIds) qBuilder = qBuilder.in("contact_id", addressSqlIds);
    qBuilder = applyDealsOwnerAndScope(qBuilder, ownerId, options?.scopeFilter);
    if (applyAgentFilter && agentFilter === "none") qBuilder = qBuilder.is("agent_id", null);
    else if (applyAgentFilter && agentFilter) qBuilder = qBuilder.eq("agent_id", agentFilter);
    if (dateFrom) qBuilder = qBuilder.gte("created_at", dateFrom);
    if (dateTo) qBuilder = qBuilder.lte("created_at", dateTo);
    if (searchOr) qBuilder = qBuilder.or(searchOr);
    return qBuilder.limit(5000);
  };

  const runDealsListQuery = (selectExpr: string, applyAgentFilter = true) => {
    let qBuilder = supabase
      .from("crm_deals")
      .select(selectExpr)
      .eq("user_id", userId)
      .eq("pipeline_id", pipeline.id);

    if (targetStageIds && targetStageIds.length === 1) {
      qBuilder = qBuilder.eq("stage_id", targetStageIds[0]!);
    } else if (targetStageIds) {
      qBuilder = qBuilder.in("stage_id", targetStageIds);
    }

    if (source) qBuilder = qBuilder.eq("source", source);
    if (tag) qBuilder = qBuilder.contains("tags", [tag]);
    if (amountMin !== null) qBuilder = qBuilder.gte("amount", amountMin);
    if (amountMax !== null) qBuilder = qBuilder.lte("amount", amountMax);
    if (addressSqlIds) qBuilder = qBuilder.in("contact_id", addressSqlIds);
    qBuilder = applyDealsOwnerAndScope(qBuilder, ownerId, options?.scopeFilter);
    if (applyAgentFilter) {
      if (agentFilter === "none") qBuilder = qBuilder.is("agent_id", null);
      else if (agentFilter) qBuilder = qBuilder.eq("agent_id", agentFilter);
    }
    if (effectiveStatus === "open" || effectiveStatus === "all") {
      if (taskStatus === "overdue") qBuilder = qBuilder.lt("next_task_at", nowIso);
      else if (taskStatus === "no_task") qBuilder = qBuilder.is("next_task_at", null);
      else if (taskStatus === "scheduled") qBuilder = qBuilder.gte("next_task_at", nowIso);
    }
    if (dateFrom) qBuilder = qBuilder.gte("created_at", dateFrom);
    if (dateTo) qBuilder = qBuilder.lte("created_at", dateTo);
    if (searchOr) qBuilder = qBuilder.or(searchOr);
    return qBuilder;
  };

  const applySqlOrder = <
    T extends { order: (col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) => T },
  >(
    qBuilder: T,
  ): T => {
    switch (sort) {
      case "created_asc":
        return qBuilder.order("created_at", { ascending: true });
      case "updated_desc":
        return qBuilder.order("updated_at", { ascending: false }).order("created_at", { ascending: false });
      case "amount_desc":
        return qBuilder.order("amount", { ascending: false }).order("created_at", { ascending: false });
      case "amount_asc":
        return qBuilder.order("amount", { ascending: true }).order("created_at", { ascending: false });
      case "task_due_asc":
        return qBuilder
          .order("next_task_at", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: false });
      case "title_asc":
        return qBuilder.order("title", { ascending: true }).order("created_at", { ascending: false });
      case "title_desc":
        return qBuilder.order("title", { ascending: false }).order("created_at", { ascending: false });
      case "created_desc":
      default:
        return effectiveStatus === "won" || effectiveStatus === "lost"
          ? qBuilder
              .order("closed_at", { ascending: false, nullsFirst: false })
              .order("updated_at", { ascending: false })
          : qBuilder.order("created_at", { ascending: false });
    }
  };

  const executeDealsFetch = (applyAgentFilter: boolean) => {
    if (skipDealsFetch) return Promise.resolve(null);
    if (view === "kanban" && effectiveStatus === "open") {
      const kanbanLimit = Math.min(1000, Math.max(limit, 1000));
      return execDealSelectLeanWithFallback((selectExpr) =>
        applySqlOrder(runDealsListQuery(selectExpr, applyAgentFilter)).limit(kanbanLimit),
      );
    }
    if (needsInMemoryProcessing) {
      return execDealSelectLeanWithFallback((selectExpr) =>
        applySqlOrder(runDealsListQuery(selectExpr, applyAgentFilter)).limit(1500),
      );
    }
    return execDealSelectLeanWithFallback((selectExpr) =>
      applySqlOrder(runDealsListQuery(selectExpr, applyAgentFilter)).range(offset, offset + limit),
    );
  };

  // Run stats, lean deals, and user-scoped payments in ONE parallel wave (eliminates sequential waterfall!)
  const [initialStatsRes, initialDealsRes, prefetchedPayments] = await Promise.all([
    buildStatsQuery(Boolean(agentFilter)),
    executeDealsFetch(Boolean(agentFilter)),
    fetchAllUserPaymentSummaryRows(supabase, userId),
  ]);

  let statsRes = initialStatsRes;
  let dealsRes = initialDealsRes;
  if (statsRes.error && agentFilter && isMissingAgentIdColumnError(statsRes.error.message)) {
    if (agentFilter !== "none") {
      const emptyStats: Record<string, { count: number; totalAmount: number }> = {};
      for (const st of pipeline.stages) {
        emptyStats[st.id] = { count: 0, totalAmount: 0 };
      }
      return {
        result: {
          pipeline,
          deals: [],
          stageStats: emptyStats,
          kpi: {
            totalActiveCount: 0,
            totalActiveAmount: 0,
            newCount: 0,
            inProgressCount: 0,
            wonCount: 0,
            wonAmount: 0,
            lostCount: 0,
            paidAmount: 0,
            paidByCurrency: {},
          },
          counts: { open: 0, won: 0, lost: 0 },
          hasMore: false,
          nextOffset: null,
          totalCount: 0,
          availableTags: [],
        },
        preloadedPayments: prefetchedPayments ?? undefined,
      };
    }
    [statsRes, dealsRes] = await Promise.all([
      buildStatsQuery(false),
      executeDealsFetch(false),
    ]);
  }
  if (statsRes.error) throwDbError(statsRes.error.message);

  const rawStatsRows = (statsRes.data ?? []) as unknown as Array<{
    id?: string;
    stage_id: string;
    amount: number | string | null;
    currency?: string | null;
    next_task_at?: string | null;
    tags?: string[] | null;
    contact_id?: string | null;
  }>;
  const allStatsRows = addressContactIdSet
    ? rawStatsRows.filter((row) => Boolean(row.contact_id && addressContactIdSet.has(row.contact_id)))
    : rawStatsRows;

  const tagSet = new Set<string>();
  for (const row of allStatsRows) {
    if (Array.isArray(row.tags)) {
      for (const tVal of row.tags) {
        if (typeof tVal === "string" && tVal.trim()) {
          tagSet.add(tVal.trim());
        }
      }
    }
  }
  const availableTags = [...tagSet].sort((a, b) => a.localeCompare(b, "ru")).slice(0, 50);

  let resolvedPaymentRows: DealPaymentSummaryRow[] | undefined = prefetchedPayments ?? undefined;
  const paidByDealId = new Map<string, number>();
  if (pipeline.kind !== "projects" && allStatsRows.length > 0) {
    const lostStageIdSet = new Set(
      pipeline.stages.filter((stage) => stage.stageType === "lost").map((stage) => stage.id),
    );
    const nonLostDealIdSet = new Set(
      allStatsRows
        .filter((row) => !lostStageIdSet.has(row.stage_id) && typeof row.id === "string" && isCrmUuid(row.id))
        .map((row) => row.id as string),
    );

    if (nonLostDealIdSet.size > 0) {
      if (resolvedPaymentRows === undefined) {
        resolvedPaymentRows = await fetchDealPaymentsSummaryRows(
          supabase,
          userId,
          [...nonLostDealIdSet],
          { paidOnly: true },
        );
      }
      for (const pRow of resolvedPaymentRows) {
        if (pRow.status !== "paid" || !nonLostDealIdSet.has(pRow.deal_id)) continue;
        paidByDealId.set(
          pRow.deal_id,
          Math.round(((paidByDealId.get(pRow.deal_id) ?? 0) + pRow.amount) * 100) / 100,
        );
      }
    }
  }

  const baseAgg = computeStageStatsAndKpi(allStatsRows, pipeline.stages, paidByDealId);
  const counts = {
    open: baseAgg.kpi.totalActiveCount,
    won: baseAgg.kpi.wonCount,
    lost: baseAgg.kpi.lostCount,
  };
  let stageStats = baseAgg.stageStats;
  let kpi = baseAgg.kpi;
  const filteredStatsRows =
    taskStatus === "overdue" || taskStatus === "no_task" || taskStatus === "scheduled"
      ? allStatsRows.filter((row) => {
          const due = typeof row.next_task_at === "string" ? row.next_task_at : null;
          if (taskStatus === "overdue") return Boolean(due && due < nowIso);
          if (taskStatus === "no_task") return !due;
          return Boolean(due && due >= nowIso);
        })
      : allStatsRows;

  if (taskStatus === "overdue" || taskStatus === "no_task" || taskStatus === "scheduled") {
    const taskAgg = computeStageStatsAndKpi(filteredStatsRows, pipeline.stages, paidByDealId);
    stageStats = taskAgg.stageStats;
    kpi = {
      ...taskAgg.kpi,
      wonCount: baseAgg.kpi.wonCount,
      wonAmount: baseAgg.kpi.wonAmount,
      wonAmountsByCurrency: baseAgg.kpi.wonAmountsByCurrency,
      lostCount: baseAgg.kpi.lostCount,
      paidAmount: baseAgg.kpi.paidAmount,
      paidByCurrency: baseAgg.kpi.paidByCurrency,
    };
  }

  if (skipDealsFetch || !dealsRes) {
    return {
      result: {
        pipeline,
        deals: [],
        stageStats,
        kpi,
        counts,
        hasMore: false,
        nextOffset: null,
        totalCount: 0,
        availableTags,
      },
      preloadedPayments: resolvedPaymentRows,
    };
  }

  if (dealsRes.error) throwDbError(dealsRes.error.message);

  const targetStageIdSet = targetStageIds ? new Set(targetStageIds) : null;
  const totalCount = targetStageIdSet
    ? filteredStatsRows.filter((row) => targetStageIdSet.has(row.stage_id)).length
    : filteredStatsRows.length;

  const stagePositionById = new Map(pipeline.stages.map((st) => [st.id, st.position]));

  if (view === "kanban" && effectiveStatus === "open") {
    let deals = ((dealsRes.data ?? []) as unknown as Array<Record<string, unknown>>).map((row) =>
      mapDealRowLean(row, userId),
    );
    if (addressContactIdSet) {
      deals = deals.filter((d) => Boolean(d.contactId && addressContactIdSet.has(d.contactId)));
    }
    deals = sortDeals(deals, sort, { stagePositionById });
    deals = await hydrateDealsAgentNamesCore(supabase, userId, deals);

    return {
      result: {
        pipeline,
        deals,
        stageStats,
        kpi,
        counts,
        hasMore: false,
        nextOffset: null,
        totalCount,
        availableTags,
      },
      preloadedPayments: resolvedPaymentRows,
    };
  }

  if (needsInMemoryProcessing) {
    let deals = ((dealsRes.data ?? []) as unknown as Array<Record<string, unknown>>).map((row) =>
      mapDealRowLean(row, userId),
    );
    if (addressContactIdSet) {
      deals = deals.filter((d) => Boolean(d.contactId && addressContactIdSet.has(d.contactId)));
    }
    deals = sortDeals(deals, sort, { stagePositionById });
    const pageDeals = await hydrateDealsAgentNamesCore(
      supabase,
      userId,
      deals.slice(offset, offset + limit),
    );
    const hasMore = offset + limit < deals.length;
    const nextOffset = hasMore ? offset + limit : null;

    return {
      result: {
        pipeline,
        deals: pageDeals,
        stageStats,
        kpi,
        counts,
        hasMore,
        nextOffset,
        totalCount: deals.length,
        availableTags,
      },
      preloadedPayments: resolvedPaymentRows,
    };
  }

  const rows = (dealsRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextOffset = hasMore ? offset + limit : null;
  const pageDeals = await hydrateDealsAgentNamesCore(
    supabase,
    userId,
    pageRows.map((row) => mapDealRowLean(row, userId)),
  );

  return {
    result: {
      pipeline,
      deals: pageDeals,
      stageStats,
      kpi,
      counts,
      hasMore,
      nextOffset,
      totalCount,
      availableTags,
    },
    preloadedPayments: resolvedPaymentRows,
  };
}

export async function listDealsCore(
  supabase: SupabaseClient,
  userId: string,
  options?: ListDealsOptions,
): Promise<CrmDealsPageResult> {
  const { result } = await listDealsWithPaymentsCore(supabase, userId, options);
  return result;
}

export async function createDealCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    pipelineId?: string | null;
    stageId?: string | null;
    contactId?: string | null;
    contact?: ContactInput | null;
    title?: string | null;
    amount?: number | string | null;
    currency?: string | null;
    source?: string | null;
    sourceLabel?: string | null;
    notes?: string | null;
    tags?: string[];
    ownerId?: string | null;
    ownerName?: string | null;
    customFields?: Record<string, unknown>;
    projectStartDate?: string | null;
    projectDueDate?: string | null;
  },
): Promise<CrmDeal> {
  const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(supabase, userId);
  const pipeline =
    (input.pipelineId && isCrmUuid(input.pipelineId)
      ? pipelines.find((p) => p.id === input.pipelineId)
      : null) ?? defaultPipeline;

  const stage =
    (input.stageId && isCrmUuid(input.stageId)
      ? pipeline.stages.find((s) => s.id === input.stageId)
      : null) ??
    pipeline.stages.find((s) => s.stageType === "active") ??
    pipeline.stages[0];

  if (!stage) throw new CrmValidationError("В воронке нет этапов.");

  let contactId: string | null = null;
  let contactForTitle: ContactInput | null = input.contact ?? null;

  if (input.contactId && isCrmUuid(input.contactId)) {
    let existingContact = await supabase
      .from("crm_contacts")
      .select(CONTACT_SELECT)
      .eq("id", input.contactId)
      .eq("user_id", userId)
      .maybeSingle();
    if (existingContact.error && isMissingContactAddressColumnError(existingContact.error.message)) {
      existingContact = await supabase
        .from("crm_contacts")
        .select(CONTACT_SELECT_LEGACY)
        .eq("id", input.contactId)
        .eq("user_id", userId)
        .maybeSingle();
    }
    if (existingContact.error) throwDbError(existingContact.error.message);
    if (!existingContact.data) {
      throw new CrmValidationError("Выбранный контакт не найден.", 404);
    }
    const mapped = mapContactRow(existingContact.data as Record<string, unknown>);
    contactId = mapped.id;
    contactForTitle = {
      name: mapped.name,
      phone: mapped.phone,
      email: mapped.email,
      company: mapped.company,
    };
  } else if (input.contact) {
    const { contact } = await findOrCreateContactCore(supabase, userId, input.contact);
    contactId = contact?.id ?? null;
  }

  const transition = computeStageTransition(stage.stageType);
  const nowIso = new Date().toISOString();
  const title = buildDealTitle({
    title: input.title,
    name: contactForTitle?.name,
    phone: contactForTitle?.phone,
    email: contactForTitle?.email,
    sourceLabel: input.sourceLabel,
  });

  const customFields =
    input.customFields && Object.keys(input.customFields).length > 0
      ? validateAndCoerceCustomFields(
          input.customFields,
          await listFieldDefinitionsCore(supabase, userId, "deal"),
        )
      : {};

  const normalizedStart =
    input.projectStartDate !== undefined
      ? normalizeIsoDateOnly(input.projectStartDate)
      : pipeline.kind === "projects"
        ? todayIsoDate()
        : null;
  const normalizedDue =
    input.projectDueDate !== undefined ? normalizeIsoDateOnly(input.projectDueDate) : null;

  const resolvedDefaultCurrency = str(input.currency)
    ? "USD"
    : await readCrmDefaultCurrencyCore(supabase, userId);

  const insertDealPayload: Record<string, unknown> = {
    user_id: userId,
    pipeline_id: pipeline.id,
    stage_id: stage.id,
    contact_id: contactId,
    title,
    amount: normalizeAmount(input.amount),
    currency: normalizeCurrency(input.currency, resolvedDefaultCurrency),
    position: 0,
    source: str(input.source) || "manual",
    source_label: strOrNull(input.sourceLabel),
    notes: strOrNull(input.notes),
    tags: normalizeTags(input.tags),
    owner_id: input.ownerId && isCrmUuid(input.ownerId) ? input.ownerId : null,
    owner_name: strOrNull(input.ownerName)?.slice(0, 120) ?? null,
    custom_fields: customFields,
    ...(normalizedStart ? { project_start_date: normalizedStart } : {}),
    ...(normalizedDue ? { project_due_date: normalizedDue } : {}),
    closed_at: transition.closed_at,
    lost_reason: transition.lost_reason,
    created_at: nowIso,
    updated_at: nowIso,
  };

  let inserted = await execDealSelectWithFallback((selectExpr) =>
    supabase.from("crm_deals").insert(insertDealPayload).select(selectExpr).single(),
  );

  if (
    inserted.error &&
    (insertDealPayload.project_start_date !== undefined || insertDealPayload.project_due_date !== undefined) &&
    isMissingDealProjectsColumnError(inserted.error.message)
  ) {
    delete insertDealPayload.project_start_date;
    delete insertDealPayload.project_due_date;
    inserted = await execDealSelectWithFallback((selectExpr) =>
      supabase.from("crm_deals").insert(insertDealPayload).select(selectExpr).single(),
    );
  }

  if (inserted.error) throwDbError(inserted.error.message);
  const createdDeal = mapDealRow(inserted.data as unknown as Record<string, unknown>);

  // Автоматическое наполнение чек-листа из шаблона воронки проектов
  if (pipeline.kind === "projects" && pipeline.defaultChecklist.length > 0) {
    const checklistRows = pipeline.defaultChecklist.map((itemTitle, idx) => ({
      user_id: userId,
      deal_id: createdDeal.id,
      title: itemTitle,
      is_done: false,
      position: idx,
    }));
    await supabase.from("crm_deal_checklist_items").insert(checklistRows).then(
      () => undefined,
      () => undefined,
    );
  }

  await recordDealActivityCore(supabase, {
    userId,
    dealId: createdDeal.id,
    contactId: createdDeal.contactId,
    type: "deal_created",
    body: pipeline.kind === "projects" ? "Проект создан" : "Сделка создана",
    metadata: {
      source: createdDeal.source,
      stageName: stage.name,
      amount: createdDeal.amount,
      currency: createdDeal.currency,
    },
    createdAt: createdDeal.createdAt,
  });
  return createdDeal;
}

export async function getDealByIdCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
): Promise<CrmDeal | null> {
  if (!isCrmUuid(dealId)) return null;
  const res = await execDealSelectWithFallback((selectExpr) =>
    supabase
      .from("crm_deals")
      .select(selectExpr)
      .eq("id", dealId)
      .eq("user_id", userId)
      .maybeSingle(),
  );
  if (res.error) throwDbError(res.error.message);
  if (!res.data) return null;
  const [hydrated] = await hydrateDealsAgentNamesCore(supabase, userId, [
    mapDealRow(res.data as unknown as Record<string, unknown>),
  ]);
  return hydrated ?? null;
}

export async function updateDealCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  patch: {
    title?: string;
    amount?: number | string;
    currency?: string;
    pipelineId?: string;
    stageId?: string;
    status?: "open";
    position?: number;
    contactId?: string | null;
    notes?: string | null;
    tags?: string[];
    lostReason?: string | null;
    sourceLabel?: string | null;
    ownerId?: string | null;
    ownerName?: string | null;
    customFields?: Record<string, unknown>;
    projectStartDate?: string | null;
    projectDueDate?: string | null;
  },
): Promise<CrmDeal | null> {
  const current = await getDealByIdCore(supabase, userId, dealId);
  if (!current) return null;

  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (patch.title !== undefined) {
    const clean = str(patch.title).slice(0, 180);
    if (!clean) throw new CrmValidationError("Название сделки не может быть пустым.");
    row.title = clean;
  }
  if (patch.amount !== undefined) row.amount = normalizeAmount(patch.amount);
  if (patch.currency !== undefined) row.currency = normalizeCurrency(patch.currency, current.currency);
  if (patch.position !== undefined && Number.isFinite(patch.position)) {
    row.position = Math.max(0, Math.floor(patch.position));
  }
  if (patch.notes !== undefined) row.notes = strOrNull(patch.notes)?.slice(0, 8000) ?? null;
  if (patch.tags !== undefined) row.tags = normalizeTags(patch.tags);
  if (patch.sourceLabel !== undefined) row.source_label = strOrNull(patch.sourceLabel)?.slice(0, 160) ?? null;
  if (patch.ownerId !== undefined) {
    row.owner_id = patch.ownerId && isCrmUuid(patch.ownerId) ? patch.ownerId : null;
  }
  if (patch.ownerName !== undefined) {
    row.owner_name = strOrNull(patch.ownerName)?.slice(0, 120) ?? null;
  }
  if (patch.projectStartDate !== undefined) {
    row.project_start_date =
      patch.projectStartDate === null || patch.projectStartDate === ""
        ? null
        : normalizeIsoDateOnly(patch.projectStartDate);
  }
  if (patch.projectDueDate !== undefined) {
    row.project_due_date =
      patch.projectDueDate === null || patch.projectDueDate === ""
        ? null
        : normalizeIsoDateOnly(patch.projectDueDate);
  }
  if (patch.customFields !== undefined) {
    const defs = await listFieldDefinitionsCore(supabase, userId, "deal");
    row.custom_fields = validateAndCoerceCustomFields(
      patch.customFields,
      defs,
      current.customFields,
    );
  }
  if (patch.contactId !== undefined) {
    if (patch.contactId === null) {
      row.contact_id = null;
    } else if (isCrmUuid(patch.contactId)) {
      row.contact_id = patch.contactId;
    }
  }

  let nextStage: CrmStage | null = null;
  let fromStageName: string | null = null;
  let prevStageType: CrmStageType | null = null;
  let cachedPipelines: CrmPipeline[] | null = null;
  const targetPipelineId =
    patch.pipelineId && isCrmUuid(patch.pipelineId) ? patch.pipelineId : current.pipelineId;
  const isPipelineSwitch = targetPipelineId !== current.pipelineId;

  let resolvedStageId =
    patch.stageId && isCrmUuid(patch.stageId) ? patch.stageId : null;

  if (isPipelineSwitch) {
    cachedPipelines = await listPipelinesWithStagesCore(supabase, userId);
    const currentPipeline = cachedPipelines.find((p) => p.id === current.pipelineId) ?? null;
    const targetPipeline = cachedPipelines.find((p) => p.id === targetPipelineId) ?? null;
    if (!targetPipeline) {
      throw new CrmValidationError("Целевая воронка не найдена.", 404);
    }
    const transferCheck = canTransferDealBetweenPipelines(currentPipeline, targetPipeline);
    if (!transferCheck.allowed && transferCheck.reason === "kind_mismatch") {
      throw new CrmValidationError(
        "Нельзя перенести карточку между воронкой продаж и воронкой проектов.",
        400,
        "PIPELINE_KIND_MISMATCH",
      );
    }
    if (resolvedStageId) {
      if (!targetPipeline.stages.some((s) => s.id === resolvedStageId)) {
        throw new CrmValidationError("Выбранный этап не принадлежит целевой воронке.", 400);
      }
    } else {
      const firstStage =
        targetPipeline.stages.find((s) => s.stageType === "active") ?? targetPipeline.stages[0];
      if (!firstStage) {
        throw new CrmValidationError("В целевой воронке нет этапов.", 400);
      }
      resolvedStageId = firstStage.id;
    }
  }

  if (resolvedStageId || patch.status === "open" || isPipelineSwitch) {
    const prevStageRes = await supabase
      .from("crm_stages")
      .select("name, stage_type")
      .eq("id", current.stageId)
      .eq("user_id", userId)
      .maybeSingle();
    const prevData = prevStageRes.data as Record<string, unknown> | null;
    fromStageName = strOrNull(prevData?.name);
    prevStageType = prevData ? normalizeStageType(prevData.stage_type) : null;
  }

  if (!resolvedStageId && patch.status === "open" && prevStageType !== "active") {
    const pipeStagesRes = await supabase
      .from("crm_stages")
      .select("id, user_id, pipeline_id, name, color, stage_type, position, created_at")
      .eq("pipeline_id", targetPipelineId)
      .eq("user_id", userId)
      .order("position", { ascending: true });
    if (pipeStagesRes.error) throwDbError(pipeStagesRes.error.message);
    const activeStageRow = ((pipeStagesRes.data ?? []) as Array<Record<string, unknown>>)
      .map(mapStageRow)
      .find((s) => s.stageType === "active");
    if (activeStageRow) {
      resolvedStageId = activeStageRow.id;
    }
  }

  if (resolvedStageId) {
    const stageRes = await supabase
      .from("crm_stages")
      .select("id, user_id, pipeline_id, name, color, stage_type, position, created_at")
      .eq("id", resolvedStageId)
      .eq("user_id", userId)
      .maybeSingle();
    if (stageRes.error) throwDbError(stageRes.error.message);
    if (!stageRes.data) throw new CrmValidationError("Этап воронки не найден.", 404);
    nextStage = mapStageRow(stageRes.data as Record<string, unknown>);
    if (nextStage.pipelineId !== current.pipelineId && !isPipelineSwitch) {
      cachedPipelines = cachedPipelines ?? (await listPipelinesWithStagesCore(supabase, userId));
      const currentPipeline = cachedPipelines.find((p) => p.id === current.pipelineId) ?? null;
      const destPipeline = cachedPipelines.find((p) => p.id === nextStage!.pipelineId) ?? null;
      const transferCheck = canTransferDealBetweenPipelines(currentPipeline, destPipeline);
      if (!transferCheck.allowed && transferCheck.reason === "kind_mismatch") {
        throw new CrmValidationError(
          "Нельзя перенести карточку между воронкой продаж и воронкой проектов.",
          400,
          "PIPELINE_KIND_MISMATCH",
        );
      }
    }
    row.pipeline_id = nextStage.pipelineId;
    row.stage_id = nextStage.id;

    const transition = computeStageTransition(nextStage.stageType, {
      currentClosedAt: nextStage.id === current.stageId ? current.closedAt : null,
      requestedLostReason: patch.status === "open" ? null : patch.lostReason,
      currentLostReason: patch.status === "open" ? null : current.lostReason,
    });
    row.closed_at = transition.closed_at;
    row.lost_reason = transition.lost_reason;
  } else {
    if (targetPipelineId !== current.pipelineId) {
      row.pipeline_id = targetPipelineId;
    }
    if (patch.status === "open") {
      row.closed_at = null;
      row.lost_reason = null;
    } else if (patch.lostReason !== undefined) {
      row.lost_reason = strOrNull(patch.lostReason)?.slice(0, 200) ?? null;
    }
  }

  const updatedRes = await execDealSelectWithFallback((selectExpr) =>
    supabase
      .from("crm_deals")
      .update(row)
      .eq("id", dealId)
      .eq("user_id", userId)
      .select(selectExpr)
      .maybeSingle(),
  );

  if (updatedRes.error) {
    if (isMissingDealProjectsColumnError(updatedRes.error.message)) {
      throw new CrmValidationError(
        "Для сроков проекта выполните SQL-миграцию 20261250_crm_projects_realization.sql в Supabase.",
        503,
        "PROJECTS_MIGRATION_REQUIRED",
      );
    }
    throwDbError(updatedRes.error.message);
  }
  if (!updatedRes.data) return null;

  const [updated] = await hydrateDealsAgentNamesCore(supabase, userId, [
    mapDealRow(updatedRes.data as unknown as Record<string, unknown>),
  ]);
  if (!updated) return null;

  const pipelineChanged = updated.pipelineId !== current.pipelineId;
  const stageChanged = Boolean(nextStage && nextStage.id !== current.stageId);
  const isReopen =
    !pipelineChanged &&
    (Boolean(
      nextStage &&
        nextStage.stageType === "active" &&
        (prevStageType === "won" || prevStageType === "lost"),
    ) ||
      (patch.status === "open" &&
        !stageChanged &&
        (current.closedAt !== null || current.lostReason !== null)));
  const amountChanged = patch.amount !== undefined && updated.amount !== current.amount;
  const lostReasonChanged =
    patch.lostReason !== undefined && updated.lostReason !== current.lostReason;

  if (pipelineChanged || stageChanged || isReopen || amountChanged || lostReasonChanged) {
    let fromPipelineName: string | null = null;
    let toPipelineName: string | null = null;
    if (pipelineChanged) {
      const pipeList = cachedPipelines ?? (await listPipelinesWithStagesCore(supabase, userId));
      fromPipelineName = pipeList.find((p) => p.id === current.pipelineId)?.name ?? null;
      toPipelineName = pipeList.find((p) => p.id === updated.pipelineId)?.name ?? null;
    }

    const body = pipelineChanged
      ? `Перенесена в воронку «${toPipelineName || "Воронка"}» · ${nextStage?.name || "Этап"}`
      : stageChanged
        ? isReopen
          ? `Возвращена в работу: ${fromStageName || "Закрыта"} → ${nextStage!.name}`
          : `Этап: ${fromStageName || "Предыдущий"} → ${nextStage!.name}`
        : isReopen
          ? "Сделка возвращена в работу"
          : amountChanged
            ? `Бюджет: ${current.amount} → ${updated.amount} ${updated.currency}`
            : `Причина отказа: ${updated.lostReason || "снята"}`;

    await recordDealActivityCore(supabase, {
      userId,
      dealId: updated.id,
      contactId: updated.contactId,
      type: "stage_change",
      body,
      metadata: {
        ...(pipelineChanged
          ? {
              pipelineChanged: true,
              fromPipelineId: current.pipelineId,
              fromPipelineName,
              toPipelineId: updated.pipelineId,
              toPipelineName,
            }
          : {}),
        ...(isReopen ? { reopened: true } : {}),
        ...(stageChanged
          ? {
              fromStageId: current.stageId,
              fromStageName,
              toStageId: nextStage!.id,
              toStageName: nextStage!.name,
            }
          : {}),
        ...(amountChanged ? { amountFrom: current.amount, amountTo: updated.amount } : {}),
        ...(updated.lostReason ? { lostReason: updated.lostReason } : {}),
      },
      createdAt: updated.updatedAt,
    });
  }

  // Best-effort backwards sync with legacy site_submissions if linked
  if (updated.legacyLeadId) {
    const legacyPatch: Record<string, unknown> = { updated_at: updated.updatedAt };
    if (patch.notes !== undefined) legacyPatch.notes = updated.notes;
    if (patch.amount !== undefined) legacyPatch.deal_amount = updated.amount;
    if (nextStage) {
      legacyPatch.status =
        nextStage.stageType === "won"
          ? "won"
          : nextStage.stageType === "lost"
            ? "lost"
            : nextStage.position === 0
              ? "new"
              : "in_progress";
    }
    if (Object.keys(legacyPatch).length > 1) {
      await supabase
        .from("site_submissions")
        .update(legacyPatch)
        .eq("id", updated.legacyLeadId)
        .eq("user_id", userId);
    }
  }

  return updated;
}

export async function deleteDealCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
): Promise<boolean> {
  if (!isCrmUuid(dealId)) return false;
  const res = await supabase
    .from("crm_deals")
    .delete()
    .eq("id", dealId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwDbError(res.error.message);
  return Boolean(res.data);
}

export async function importDealsBatchCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    pipelineId?: string | null;
    stageId?: string | null;
    currency?: string | null;
    rows: CrmImportRow[];
  },
): Promise<CrmImportResult> {
  const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(supabase, userId);
  const pipeline =
    (input.pipelineId && isCrmUuid(input.pipelineId)
      ? pipelines.find((p) => p.id === input.pipelineId)
      : null) ?? defaultPipeline;

  const stage =
    (input.stageId && isCrmUuid(input.stageId)
      ? pipeline.stages.find((s) => s.id === input.stageId)
      : null) ??
    pipeline.stages.find((s) => s.stageType === "active") ??
    pipeline.stages[0];

  if (!stage) throw new CrmValidationError("В целевой воронке нет этапов.");

  const currency = normalizeCurrency(input.currency, "USD");
  const rawRows = input.rows.slice(0, 1000);
  const normalizedPhones = [
    ...new Set(rawRows.map((r) => normalizePhone(r.phone)).filter((v): v is string => Boolean(v))),
  ];
  const normalizedEmails = [
    ...new Set(rawRows.map((r) => normalizeEmail(r.email)).filter((v): v is string => Boolean(v))),
  ];

  const byPhone = new Map<string, CrmContact>();
  const byEmail = new Map<string, CrmContact>();
  let hasAddressCol = true;
  type DbBatchResult = { data: unknown; error: { message: string; code?: string } | null };

  for (let i = 0; i < normalizedPhones.length; i += 150) {
    const chunk = normalizedPhones.slice(i, i + 150);
    let res: DbBatchResult = await supabase
      .from("crm_contacts")
      .select(hasAddressCol ? CONTACT_SELECT : CONTACT_SELECT_LEGACY)
      .eq("user_id", userId)
      .in("phone_normalized", chunk);
    if (res.error && hasAddressCol && isMissingContactAddressColumnError(res.error.message)) {
      hasAddressCol = false;
      res = await supabase
        .from("crm_contacts")
        .select(CONTACT_SELECT_LEGACY)
        .eq("user_id", userId)
        .in("phone_normalized", chunk);
    }
    if (res.error) throwDbError(res.error.message);
    for (const row of (res.data ?? []) as unknown as Array<Record<string, unknown>>) {
      const contact = mapContactRow(row);
      if (contact.phoneNormalized) byPhone.set(contact.phoneNormalized, contact);
      if (contact.emailNormalized) byEmail.set(contact.emailNormalized, contact);
    }
  }

  for (let i = 0; i < normalizedEmails.length; i += 150) {
    const chunk = normalizedEmails.slice(i, i + 150);
    let res: DbBatchResult = await supabase
      .from("crm_contacts")
      .select(hasAddressCol ? CONTACT_SELECT : CONTACT_SELECT_LEGACY)
      .eq("user_id", userId)
      .in("email_normalized", chunk);
    if (res.error && hasAddressCol && isMissingContactAddressColumnError(res.error.message)) {
      hasAddressCol = false;
      res = await supabase
        .from("crm_contacts")
        .select(CONTACT_SELECT_LEGACY)
        .eq("user_id", userId)
        .in("email_normalized", chunk);
    }
    if (res.error) throwDbError(res.error.message);
    for (const row of (res.data ?? []) as unknown as Array<Record<string, unknown>>) {
      const contact = mapContactRow(row);
      if (contact.phoneNormalized) byPhone.set(contact.phoneNormalized, contact);
      if (contact.emailNormalized) byEmail.set(contact.emailNormalized, contact);
    }
  }

  let skipped = 0;
  let contactsCreated = 0;
  let contactsLinked = 0;
  const errors: string[] = [];
  const nowIso = new Date().toISOString();

  type PendingDealDraft = {
    rowIndex: number;
    contactId: string | null;
    pendingContactIdx: number | null;
    payload: Record<string, unknown>;
  };
  type PendingContactDraft = {
    rowIndex: number;
    phoneNorm: string | null;
    emailNorm: string | null;
    payload: Record<string, unknown>;
  };

  const pendingDeals: PendingDealDraft[] = [];
  const pendingContacts: PendingContactDraft[] = [];
  const pendingContactByPhone = new Map<string, number>();
  const pendingContactByEmail = new Map<string, number>();
  const existingBackfills = new Map<string, { company?: string; address?: string }>();

  for (let index = 0; index < rawRows.length; index += 1) {
    const item = rawRows[index]!;
    const name = str(item.name).slice(0, 120);
    const phone = strOrNull(item.phone)?.slice(0, 40) ?? null;
    const email = strOrNull(item.email)?.slice(0, 160) ?? null;
    const company = strOrNull(item.company)?.slice(0, 160) ?? null;
    const address = strOrNull(item.address)?.slice(0, 240) ?? null;
    const titleInput = str(item.title).slice(0, 180);

    if (!name && !phone && !email && !titleInput) {
      skipped += 1;
      continue;
    }

    const phoneNorm = normalizePhone(phone);
    const emailNorm = normalizeEmail(email);

    const existingContact: CrmContact | null =
      (phoneNorm ? byPhone.get(phoneNorm) : undefined) ??
      (emailNorm ? byEmail.get(emailNorm) : undefined) ??
      null;

    let resolvedContactId: string | null = null;
    let pendingContactIdx: number | null = null;

    if (existingContact) {
      resolvedContactId = existingContact.id;
      contactsLinked += 1;
      const bf = existingBackfills.get(existingContact.id) ?? {};
      let dirty = false;
      if (!existingContact.company && company && !bf.company) {
        bf.company = company;
        dirty = true;
      }
      if (hasAddressCol && !existingContact.address && address && !bf.address) {
        bf.address = address;
        dirty = true;
      }
      if (dirty) existingBackfills.set(existingContact.id, bf);
    } else if (name || phone || email || company || address) {
      const queuedIdx =
        (phoneNorm ? pendingContactByPhone.get(phoneNorm) : undefined) ??
        (emailNorm ? pendingContactByEmail.get(emailNorm) : undefined);

      if (queuedIdx !== undefined) {
        pendingContactIdx = queuedIdx;
        contactsLinked += 1;
        const queued = pendingContacts[queuedIdx]!;
        if (!queued.payload.company && company) queued.payload.company = company;
        if (hasAddressCol && !queued.payload.address && address) queued.payload.address = address;
      } else {
        const contactPayload: Record<string, unknown> = {
          user_id: userId,
          name: name || phone || email || company || address || "Без имени",
          phone,
          phone_normalized: phoneNorm,
          email,
          email_normalized: emailNorm,
          company,
          ...(hasAddressCol ? { address } : {}),
          tags: [],
          custom_fields: {},
          created_at: nowIso,
          updated_at: nowIso,
        };
        pendingContactIdx = pendingContacts.length;
        pendingContacts.push({
          rowIndex: index,
          phoneNorm,
          emailNorm,
          payload: contactPayload,
        });
        if (phoneNorm) pendingContactByPhone.set(phoneNorm, pendingContactIdx);
        if (emailNorm) pendingContactByEmail.set(emailNorm, pendingContactIdx);
      }
    }

    const parsedDate = parseImportedDealDate(item.dealDate);
    const dealCreatedAt = parsedDate ?? nowIso;
    const transition = computeStageTransition(stage.stageType, { nowIso: dealCreatedAt });
    const detailItems = parseImportedDealDetails(item.details);

    pendingDeals.push({
      rowIndex: index,
      contactId: resolvedContactId,
      pendingContactIdx,
      payload: {
        user_id: userId,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        contact_id: resolvedContactId,
        title: buildDealTitle({
          title: titleInput,
          name,
          phone,
          email,
          sourceLabel: item.source || "Импорт CSV",
        }),
        amount: normalizeAmount(item.amount),
        currency,
        position: index,
        source: "import",
        source_label: strOrNull(item.source)?.slice(0, 120) || "Импорт CSV",
        answers: detailItems.length > 0 ? { items: detailItems } : {},
        notes: strOrNull(item.notes)?.slice(0, 4000) ?? null,
        tags: [],
        closed_at: transition.closed_at,
        lost_reason: transition.lost_reason,
        created_at: dealCreatedAt,
        updated_at: dealCreatedAt,
      },
    });
  }

  // Batch-insert new contacts in chunks of 50
  const insertedContactIds = new Map<number, string>();
  for (let i = 0; i < pendingContacts.length; i += 50) {
    const chunk = pendingContacts.slice(i, i + 50);
    const payloads = chunk.map((c) => {
      if (hasAddressCol) return c.payload;
      const copy = { ...c.payload };
      delete copy.address;
      return copy;
    });
    let res = await supabase
      .from("crm_contacts")
      .insert(payloads)
      .select("id");
    if (res.error && hasAddressCol && isMissingContactAddressColumnError(res.error.message)) {
      hasAddressCol = false;
      const stripped = chunk.map((c) => {
        const copy = { ...c.payload };
        delete copy.address;
        return copy;
      });
      res = await supabase.from("crm_contacts").insert(stripped).select("id");
    }
    if (res.error) {
      errors.push(`Пакет контактов ${Math.floor(i / 50) + 1}: ${res.error.message}`);
      continue;
    }
    const insertedRows = (res.data ?? []) as Array<Record<string, unknown>>;
    for (let j = 0; j < insertedRows.length && j < chunk.length; j += 1) {
      const id = str(insertedRows[j]!.id);
      if (id) {
        insertedContactIds.set(i + j, id);
        contactsCreated += 1;
      }
    }
  }

  // Best-effort backfill of missing company/address on existing linked contacts
  if (existingBackfills.size > 0) {
    const backfillEntries = [...existingBackfills.entries()];
    for (let i = 0; i < backfillEntries.length; i += 10) {
      const chunk = backfillEntries.slice(i, i + 10);
      await Promise.all(
        chunk.map(async ([contactId, bf]) => {
          const patch: Record<string, unknown> = { updated_at: nowIso };
          if (bf.company) patch.company = bf.company;
          if (hasAddressCol && bf.address) patch.address = bf.address;
          if (Object.keys(patch).length <= 1) return;
          const upd = await supabase
            .from("crm_contacts")
            .update(patch)
            .eq("id", contactId)
            .eq("user_id", userId);
          if (upd.error && hasAddressCol && isMissingContactAddressColumnError(upd.error.message)) {
            hasAddressCol = false;
            delete patch.address;
            if (Object.keys(patch).length > 1) {
              await supabase.from("crm_contacts").update(patch).eq("id", contactId).eq("user_id", userId);
            }
          }
        }),
      );
    }
  }

  const dealsToInsert: Array<Record<string, unknown>> = pendingDeals.map((draft) => {
    const contactId =
      draft.contactId ??
      (draft.pendingContactIdx !== null ? (insertedContactIds.get(draft.pendingContactIdx) ?? null) : null);
    return { ...draft.payload, contact_id: contactId };
  });

  let created = 0;
  let activitiesTableAvailable = true;
  for (let i = 0; i < dealsToInsert.length; i += 50) {
    const chunk = dealsToInsert.slice(i, i + 50);
    const res = await supabase
      .from("crm_deals")
      .insert(chunk)
      .select("id, contact_id, source, source_label, amount, currency, created_at");
    if (res.error) {
      errors.push(`Пакет ${Math.floor(i / 50) + 1}: ${res.error.message}`);
      continue;
    }
    const insertedDeals = (res.data ?? []) as Array<Record<string, unknown>>;
    created += insertedDeals.length || chunk.length;

    if (activitiesTableAvailable && insertedDeals.length > 0) {
      const activityRows = insertedDeals
        .filter((d) => str(d.id))
        .map((d) => ({
          user_id: userId,
          deal_id: str(d.id),
          contact_id: strOrNull(d.contact_id),
          type: "deal_created",
          body: "Сделка создана",
          metadata: {
            source: str(d.source) || "import",
            sourceLabel: strOrNull(d.source_label),
            stageName: stage.name,
            amount: normalizeAmount(d.amount),
            currency: normalizeCurrency(d.currency, currency),
          },
          created_at: str(d.created_at) || nowIso,
        }));
      if (activityRows.length > 0) {
        const actRes = await supabase.from("crm_activities").insert(activityRows);
        if (actRes.error && /crm_activities|schema cache/i.test(actRes.error.message)) {
          activitiesTableAvailable = false;
        }
      }
    }
  }

  return {
    created,
    contactsCreated,
    contactsLinked,
    skipped,
    errors: errors.slice(0, 20),
  };
}

// ---------------------------------------------------------------------------
// Contacts list & CRUD
// ---------------------------------------------------------------------------

export async function listContactsCore(
  supabase: SupabaseClient,
  userId: string,
  options?: { q?: string | null; limit?: number; offset?: number },
): Promise<CrmContactsPageResult> {
  const limit = parseLimit(options?.limit, DEFAULT_CONTACTS_LIMIT, MAX_CONTACTS_LIMIT);
  const offset = parseOffset(options?.offset);
  const searchOr = buildContactsSearchOr(options?.q, true);
  const runListContacts = (selectExpr: string, orExpr: string) => {
    let query = supabase
      .from("crm_contacts")
      .select(selectExpr)
      .eq("user_id", userId);
    if (orExpr) {
      query = query.or(orExpr);
    }
    return query.order("created_at", { ascending: false }).range(offset, offset + limit);
  };

  let res = await runListContacts(CONTACT_SELECT, searchOr);
  if (res.error && isMissingContactAddressColumnError(res.error.message)) {
    res = await runListContacts(CONTACT_SELECT_LEGACY, buildContactsSearchOr(options?.q, false));
  }

  if (res.error) throwDbError(res.error.message);

  const rawRows = (res.data ?? []) as unknown as Array<Record<string, unknown>>;
  const hasMore = rawRows.length > limit;
  const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const nextOffset = hasMore ? offset + limit : null;

  const contacts = pageRows.map(mapContactRow);
  if (contacts.length === 0) {
    return { contacts: [], hasMore: false, nextOffset: null };
  }

  const contactIds = contacts.map((c) => c.id);
  const dealsRes = await supabase
    .from("crm_deals")
    .select("contact_id, amount, currency")
    .eq("user_id", userId)
    .in("contact_id", contactIds);

  if (dealsRes.error) throwDbError(dealsRes.error.message);

  const statsMap = new Map<string, { count: number; total: number; byCurrency: Record<string, number> }>();
  for (const row of (dealsRes.data ?? []) as Array<Record<string, unknown>>) {
    const cid = str(row.contact_id);
    if (!cid) continue;
    const prev = statsMap.get(cid) ?? { count: 0, total: 0, byCurrency: {} };
    const amount = normalizeAmount(row.amount);
    const currency = normalizeCurrency(row.currency, "USD");
    prev.count += 1;
    prev.total = Math.round((prev.total + amount) * 100) / 100;
    prev.byCurrency = applyCurrencyAmountDelta(prev.byCurrency, currency, amount);
    statsMap.set(cid, prev);
  }

  const enriched: CrmContactWithStats[] = contacts.map((contact) => {
    const stat = statsMap.get(contact.id) ?? { count: 0, total: 0, byCurrency: {} };
    return {
      ...contact,
      dealsCount: stat.count,
      totalAmount: stat.total,
      totalByCurrency: stat.byCurrency,
    };
  });

  return { contacts: enriched, hasMore, nextOffset };
}

export type CrmContactDetailResult = {
  contact: CrmContact;
  deals: Array<CrmDeal & { stageName: string | null; stageColor: string | null; stageType: CrmStageType }>;
  tasks: CrmTask[];
  ltvWon: number;
  ltvTotal: number;
  ltvWonByCurrency: Record<string, number>;
  ltvTotalByCurrency: Record<string, number>;
};

export async function getContactByIdCore(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
): Promise<CrmContactDetailResult | null> {
  if (!isCrmUuid(contactId)) return null;
  type DbDetailResult = { data: unknown; error: { message: string; code?: string } | null };
  const [initialContactRes, dealsRes]: [DbDetailResult, DbDetailResult] = await Promise.all([
    supabase
      .from("crm_contacts")
      .select(CONTACT_SELECT)
      .eq("id", contactId)
      .eq("user_id", userId)
      .maybeSingle(),
    execDealSelectWithFallback((selectExpr) =>
      supabase
        .from("crm_deals")
        .select(selectExpr)
        .eq("user_id", userId)
        .eq("contact_id", contactId)
        .order("created_at", { ascending: false })
        .limit(50),
    ),
  ]);
  let contactRes: DbDetailResult = initialContactRes;
  const [stagesRes, tasksPage] = await Promise.all([
    supabase
      .from("crm_stages")
      .select("id, name, color, stage_type")
      .eq("user_id", userId),
    listTasksCore(supabase, userId, { contactId, bucket: "all", limit: 30 }).catch(() => ({
      tasks: [] as CrmTask[],
    })),
  ]);

  if (contactRes.error && isMissingContactAddressColumnError(contactRes.error.message)) {
    contactRes = await supabase
      .from("crm_contacts")
      .select(CONTACT_SELECT_LEGACY)
      .eq("id", contactId)
      .eq("user_id", userId)
      .maybeSingle();
  }

  if (contactRes.error) throwDbError(contactRes.error.message);
  if (dealsRes.error) throwDbError(dealsRes.error.message);
  if (!contactRes.data) return null;

  const stageInfo = new Map<string, { name: string; color: string; stageType: CrmStageType }>();
  for (const s of (stagesRes.data ?? []) as Array<Record<string, unknown>>) {
    stageInfo.set(str(s.id), {
      name: str(s.name),
      color: str(s.color) || "#111113",
      stageType: normalizeStageType(s.stage_type),
    });
  }

  let ltvWon = 0;
  let ltvTotal = 0;
  let ltvWonByCurrency: Record<string, number> = {};
  let ltvTotalByCurrency: Record<string, number> = {};
  const deals = ((dealsRes.data ?? []) as Array<Record<string, unknown>>).map((row) => {
    const deal = mapDealRow(row);
    const st = stageInfo.get(deal.stageId);
    const stageType = st?.stageType ?? "active";
    const currency = normalizeCurrency(deal.currency, "USD");
    ltvTotal = Math.round((ltvTotal + deal.amount) * 100) / 100;
    ltvTotalByCurrency = applyCurrencyAmountDelta(ltvTotalByCurrency, currency, deal.amount);
    if (stageType === "won") {
      ltvWon = Math.round((ltvWon + deal.amount) * 100) / 100;
      ltvWonByCurrency = applyCurrencyAmountDelta(ltvWonByCurrency, currency, deal.amount);
    }
    return {
      ...deal,
      stageName: st?.name ?? null,
      stageColor: st?.color ?? null,
      stageType,
    };
  });

  return {
    contact: mapContactRow(contactRes.data as Record<string, unknown>),
    deals,
    tasks: tasksPage.tasks,
    ltvWon,
    ltvTotal,
    ltvWonByCurrency,
    ltvTotalByCurrency,
  };
}

export async function createContactCore(
  supabase: SupabaseClient,
  userId: string,
  input: ContactInput,
): Promise<CrmContact> {
  const name = str(input.name).slice(0, 120);
  const phone = strOrNull(input.phone)?.slice(0, 40) ?? null;
  const email = strOrNull(input.email)?.slice(0, 160) ?? null;
  const company = strOrNull(input.company)?.slice(0, 160) ?? null;
  const address = strOrNull(input.address)?.slice(0, 240) ?? null;

  if (!name && !phone && !email && !company) {
    throw new CrmValidationError("Укажите имя, телефон, email или компанию контакта.");
  }

  const customFields =
    input.customFields && Object.keys(input.customFields).length > 0
      ? validateAndCoerceCustomFields(
          input.customFields,
          await listFieldDefinitionsCore(supabase, userId, "contact"),
        )
      : {};

  const nowIso = new Date().toISOString();
  const baseInsert: Record<string, unknown> = {
    user_id: userId,
    name: name || phone || email || company || "Без имени",
    phone,
    phone_normalized: normalizePhone(phone),
    email,
    email_normalized: normalizeEmail(email),
    company,
    telegram_handle: normalizeHandle(input.telegramHandle),
    instagram_handle: normalizeHandle(input.instagramHandle),
    tags: normalizeTags(input.tags),
    custom_fields: customFields,
    created_at: nowIso,
    updated_at: nowIso,
  };
  let res = await supabase
    .from("crm_contacts")
    .insert({ ...baseInsert, address })
    .select(CONTACT_SELECT)
    .single();
  if (res.error && isMissingContactAddressColumnError(res.error.message)) {
    res = await supabase
      .from("crm_contacts")
      .insert(baseInsert)
      .select(CONTACT_SELECT_LEGACY)
      .single();
  }

  if (res.error) throwDbError(res.error.message);
  return mapContactRow(res.data as Record<string, unknown>);
}

export async function updateContactCore(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
  patch: ContactInput,
): Promise<CrmContact | null> {
  if (!isCrmUuid(contactId)) return null;

  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) row.name = str(patch.name).slice(0, 120);
  if (patch.phone !== undefined) {
    const phone = strOrNull(patch.phone)?.slice(0, 40) ?? null;
    row.phone = phone;
    row.phone_normalized = normalizePhone(phone);
  }
  if (patch.email !== undefined) {
    const email = strOrNull(patch.email)?.slice(0, 160) ?? null;
    row.email = email;
    row.email_normalized = normalizeEmail(email);
  }
  if (patch.company !== undefined) row.company = strOrNull(patch.company)?.slice(0, 160) ?? null;
  if (patch.address !== undefined) row.address = strOrNull(patch.address)?.slice(0, 240) ?? null;
  if (patch.telegramHandle !== undefined) {
    row.telegram_handle = normalizeHandle(patch.telegramHandle);
  }
  if (patch.instagramHandle !== undefined) {
    row.instagram_handle = normalizeHandle(patch.instagramHandle);
  }
  if (patch.tags !== undefined) row.tags = normalizeTags(patch.tags);
  if (patch.customFields !== undefined) {
    const existing = await supabase
      .from("crm_contacts")
      .select("custom_fields")
      .eq("id", contactId)
      .eq("user_id", userId)
      .maybeSingle();
    const defs = await listFieldDefinitionsCore(supabase, userId, "contact");
    row.custom_fields = validateAndCoerceCustomFields(
      patch.customFields,
      defs,
      asRecord((existing.data as Record<string, unknown> | null)?.custom_fields),
    );
  }

  let res = await supabase
    .from("crm_contacts")
    .update(row)
    .eq("id", contactId)
    .eq("user_id", userId)
    .select(CONTACT_SELECT)
    .maybeSingle();
  if (res.error && isMissingContactAddressColumnError(res.error.message)) {
    delete row.address;
    res = await supabase
      .from("crm_contacts")
      .update(row)
      .eq("id", contactId)
      .eq("user_id", userId)
      .select(CONTACT_SELECT_LEGACY)
      .maybeSingle();
  }

  if (res.error) throwDbError(res.error.message);
  return res.data ? mapContactRow(res.data as Record<string, unknown>) : null;
}

export async function deleteContactCore(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
): Promise<boolean> {
  if (!isCrmUuid(contactId)) return false;
  const res = await supabase
    .from("crm_contacts")
    .delete()
    .eq("id", contactId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwDbError(res.error.message);
  return Boolean(res.data);
}
