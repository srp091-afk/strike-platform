import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CrmValidationError,
  IN_FILTER_SAFE_MAX,
  chunkArray,
  createPipelineCore,
  ensureDefaultPipelineCore,
  fetchDealPaymentsSummaryRows,
  getDealByIdCore,
  isMissingAgentIdColumnError,
  isMissingDealProjectsColumnError,
  isMissingPipelineProjectsColumnError,
  isMissingProjectsTableError,
  listPipelinesWithStagesCore,
  runWithConcurrency,
  updatePipelineCore,
  type DealPaymentSummaryRow,
} from "@/lib/crm/core";
import { isCrmUuid, normalizeAmount, normalizeCurrency } from "@/lib/crm/normalize";
import {
  applyCurrencyAmountDelta,
  buildHandoffProjectData,
  computeChecklistProgress,
  computePaymentSummary,
  computeProjectDeadlineState,
  filterPipelinesByKind,
  getProjectPipelinePreset,
  normalizeDefaultChecklist,
  normalizeIsoDateOnly,
  normalizePaymentNote,
  resolveMaxAllowedPaidDate,
  todayIsoDate,
  validatePaymentDate,
} from "@/lib/crm/projects";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import type {
  CrmChecklistItem,
  CrmChecklistProgress,
  CrmDeal,
  CrmDealPayment,
  CrmLinkedProjectRef,
  CrmPaymentStatus,
  CrmPaymentSummary,
  CrmPipeline,
  CrmProjectsKpi,
} from "@/lib/crm/types";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const trimmed = str(value);
  return trimmed || null;
}

function mapChecklistRow(row: Record<string, unknown>): CrmChecklistItem {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    dealId: str(row.deal_id),
    title: str(row.title),
    isDone: row.is_done === true,
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    doneAt: strOrNull(row.done_at),
    createdAt: str(row.created_at),
  };
}

function mapPaymentRow(row: Record<string, unknown>): CrmDealPayment {
  const status: CrmPaymentStatus = row.status === "paid" ? "paid" : "planned";
  return {
    id: str(row.id),
    userId: str(row.user_id),
    dealId: str(row.deal_id),
    title: str(row.title),
    amount: normalizeAmount(row.amount),
    status,
    dueDate: normalizeIsoDateOnly(row.due_date),
    paidAt: normalizeIsoDateOnly(row.paid_at),
    note: strOrNull(row.note),
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    createdAt: str(row.created_at),
  };
}

function throwProjectsDbError(message: string): never {
  if (
    isMissingProjectsTableError(message) ||
    isMissingDealProjectsColumnError(message) ||
    isMissingPipelineProjectsColumnError(message)
  ) {
    throw new CrmValidationError(
      "Таблицы и поля проектов CRM ещё не созданы. Примените SQL-миграцию 20261250_crm_projects_realization.sql в Supabase.",
      503,
      "PROJECTS_MIGRATION_REQUIRED",
    );
  }
  throw new Error(message);
}

// ---------------------------------------------------------------------------
// Batch Hydration (zero N+1, safe PostgREST URL sizes)
// ---------------------------------------------------------------------------

const META_USER_SCOPED_LIMIT = 10000;
const META_BATCH_CONCURRENCY = 5;

async function fetchDealChecklistRows(
  supabase: SupabaseClient,
  userId: string,
  dealIds: readonly string[],
): Promise<Array<{ deal_id: string; is_done: boolean }>> {
  const uniqueIds = [...new Set(dealIds.filter((id) => isCrmUuid(id)))];
  if (uniqueIds.length === 0) return [];

  const fetchChunk = async (batch: string[]) => {
    const res = await supabase
      .from("crm_deal_checklist_items")
      .select("deal_id, is_done")
      .eq("user_id", userId)
      .in("deal_id", batch);
    if (res.error || !Array.isArray(res.data)) return [];
    return (res.data as Array<Record<string, unknown>>).map((row) => ({
      deal_id: str(row.deal_id),
      is_done: row.is_done === true,
    }));
  };

  if (uniqueIds.length <= IN_FILTER_SAFE_MAX) {
    return fetchChunk(uniqueIds);
  }

  const userRes = await supabase
    .from("crm_deal_checklist_items")
    .select("deal_id, is_done")
    .eq("user_id", userId)
    .limit(META_USER_SCOPED_LIMIT);
  if (userRes.error) return [];
  const rows = (userRes.data ?? []) as Array<Record<string, unknown>>;
  if (rows.length < META_USER_SCOPED_LIMIT) {
    const idSet = new Set(uniqueIds);
    return rows
      .map((row) => ({ deal_id: str(row.deal_id), is_done: row.is_done === true }))
      .filter((row) => idSet.has(row.deal_id));
  }

  const chunks = chunkArray(uniqueIds, IN_FILTER_SAFE_MAX);
  const results = await runWithConcurrency(chunks, META_BATCH_CONCURRENCY, fetchChunk);
  return results.flat();
}

async function fetchSourceDealTitleRows(
  supabase: SupabaseClient,
  userId: string,
  sourceDealIds: readonly string[],
): Promise<Array<{ id: string; title: string }>> {
  const uniqueIds = [...new Set(sourceDealIds.filter((id) => isCrmUuid(id)))];
  if (uniqueIds.length === 0) return [];

  const fetchChunk = async (batch: string[]) => {
    const res = await supabase
      .from("crm_deals")
      .select("id, title")
      .eq("user_id", userId)
      .in("id", batch);
    if (res.error || !Array.isArray(res.data)) return [];
    return (res.data as Array<Record<string, unknown>>).map((row) => ({
      id: str(row.id),
      title: str(row.title),
    }));
  };

  if (uniqueIds.length <= IN_FILTER_SAFE_MAX) {
    return fetchChunk(uniqueIds);
  }

  const chunks = chunkArray(uniqueIds, IN_FILTER_SAFE_MAX);
  const results = await runWithConcurrency(chunks, META_BATCH_CONCURRENCY, fetchChunk);
  return results.flat();
}

async function fetchLinkedProjectsRows(
  supabase: SupabaseClient,
  userId: string,
  dealIds: readonly string[],
): Promise<Array<Record<string, unknown>>> {
  const uniqueIds = [...new Set(dealIds.filter((id) => isCrmUuid(id)))];
  if (uniqueIds.length === 0) return [];

  const fetchChunk = async (batch: string[]) => {
    const res = await supabase
      .from("crm_deals")
      .select("id, title, pipeline_id, stage_id, source_deal_id, created_at")
      .eq("user_id", userId)
      .in("source_deal_id", batch)
      .order("created_at", { ascending: false });
    if (res.error || !Array.isArray(res.data)) return [];
    return res.data as Array<Record<string, unknown>>;
  };

  if (uniqueIds.length <= IN_FILTER_SAFE_MAX) {
    return fetchChunk(uniqueIds);
  }

  const userRes = await supabase
    .from("crm_deals")
    .select("id, title, pipeline_id, stage_id, source_deal_id, created_at")
    .eq("user_id", userId)
    .not("source_deal_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(2000);
  if (userRes.error) return [];
  const rows = (userRes.data ?? []) as Array<Record<string, unknown>>;
  if (rows.length < 2000) {
    const idSet = new Set(uniqueIds);
    return rows.filter((row) => idSet.has(str(row.source_deal_id)));
  }

  const chunks = chunkArray(uniqueIds, IN_FILTER_SAFE_MAX);
  const results = await runWithConcurrency(chunks, META_BATCH_CONCURRENCY, fetchChunk);
  return results
    .flat()
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)));
}

export async function hydrateDealsProjectMetaCore(
  supabase: SupabaseClient,
  userId: string,
  deals: CrmDeal[],
  pipelines: readonly CrmPipeline[],
  options?: { preloadedPayments?: readonly DealPaymentSummaryRow[] },
): Promise<CrmDeal[]> {
  if (deals.length === 0) return deals;

  const dealIds = [...new Set(deals.map((d) => d.id).filter((id) => isCrmUuid(id)))];
  if (dealIds.length === 0) return deals;

  const sourceDealIds = [
    ...new Set(
      deals
        .map((d) => (typeof d.sourceDealId === "string" ? d.sourceDealId : ""))
        .filter((id) => isCrmUuid(id)),
    ),
  ];

  const today = todayIsoDate();

  const [checklistRows, paymentRows, sourceDealRows, linkedProjectRows] = await Promise.all([
    fetchDealChecklistRows(supabase, userId, dealIds),
    options?.preloadedPayments !== undefined
      ? Promise.resolve(options.preloadedPayments)
      : fetchDealPaymentsSummaryRows(supabase, userId, dealIds),
    fetchSourceDealTitleRows(supabase, userId, sourceDealIds),
    fetchLinkedProjectsRows(supabase, userId, dealIds),
  ]);

  // Checklist progress map
  const checklistBuckets = new Map<string, Array<{ isDone: boolean }>>();
  for (const row of checklistRows) {
    if (!row.deal_id) continue;
    const list = checklistBuckets.get(row.deal_id) ?? [];
    list.push({ isDone: row.is_done });
    checklistBuckets.set(row.deal_id, list);
  }

  // Payments map
  const dealIdSet = new Set(dealIds);
  const paymentBuckets = new Map<
    string,
    Array<{ amount: number; status: CrmPaymentStatus; dueDate: string | null }>
  >();
  for (const row of paymentRows) {
    if (!row.deal_id || !dealIdSet.has(row.deal_id)) continue;
    const list = paymentBuckets.get(row.deal_id) ?? [];
    list.push({
      amount: normalizeAmount(row.amount),
      status: row.status === "paid" ? "paid" : "planned",
      dueDate: normalizeIsoDateOnly(row.due_date),
    });
    paymentBuckets.set(row.deal_id, list);
  }

  // Source deal title map
  const sourceTitleMap = new Map<string, string>();
  for (const row of sourceDealRows) {
    if (row.id && row.title) sourceTitleMap.set(row.id, row.title);
  }

  // Linked project map (source_deal_id -> latest linked project)
  const pipelineNameById = new Map<string, string>();
  const stageById = new Map<string, { name: string; color: string }>();
  for (const pipe of pipelines) {
    pipelineNameById.set(pipe.id, pipe.name);
    for (const st of pipe.stages) {
      stageById.set(st.id, { name: st.name, color: st.color });
    }
  }

  const linkedProjectMap = new Map<string, CrmLinkedProjectRef>();
  for (const row of linkedProjectRows) {
    const srcId = str(row.source_deal_id);
    if (!srcId || linkedProjectMap.has(srcId)) continue;
    const pipelineId = str(row.pipeline_id);
    const stageId = str(row.stage_id);
    const st = stageById.get(stageId);
    linkedProjectMap.set(srcId, {
      id: str(row.id),
      title: str(row.title) || "Проект",
      pipelineId,
      pipelineName: pipelineNameById.get(pipelineId) ?? null,
      stageId,
      stageName: st?.name ?? null,
      stageColor: st?.color ?? null,
    });
  }

  const pipelineKindById = new Map(pipelines.map((p) => [p.id, p.kind]));

  return deals.map((deal) => {
    const clItems = checklistBuckets.get(deal.id);
    const payItems = paymentBuckets.get(deal.id);
    const isProj = pipelineKindById.get(deal.pipelineId) === "projects";

    const checklistProgress: CrmChecklistProgress | null =
      clItems && clItems.length > 0
        ? computeChecklistProgress(clItems)
        : isProj
          ? { done: 0, total: 0, pct: 0 }
          : null;

    const paymentSummary: CrmPaymentSummary | null =
      payItems && payItems.length > 0
        ? computePaymentSummary(deal.amount, payItems, today)
        : isProj
          ? computePaymentSummary(deal.amount, [], today)
          : null;

    return {
      ...deal,
      sourceDealTitle: deal.sourceDealId ? sourceTitleMap.get(deal.sourceDealId) ?? null : null,
      linkedProject: linkedProjectMap.get(deal.id) ?? null,
      checklistProgress,
      paymentSummary,
    };
  });
}

export async function computeProjectsKpiCore(
  supabase: SupabaseClient,
  userId: string,
  activeRows: ReadonlyArray<{
    id: string;
    amount: number | string | null;
    currency?: string | null;
    project_due_date?: string | null;
  }>,
  todayIso: string = todayIsoDate(),
  options?: { preloadedPayments?: readonly DealPaymentSummaryRow[] },
): Promise<{ kpi: CrmProjectsKpi; paidByDealId: Map<string, number> }> {
  const paidByDealId = new Map<string, number>();
  if (activeRows.length === 0) {
    return {
      kpi: {
        activeCount: 0,
        contractAmount: 0,
        paidAmount: 0,
        remainingAmount: 0,
        overdueCount: 0,
        contractByCurrency: {},
        paidByCurrency: {},
        remainingByCurrency: {},
      },
      paidByDealId,
    };
  }

  const activeIds = activeRows.map((r) => r.id).filter((id) => isCrmUuid(id));
  if (activeIds.length > 0) {
    const activeIdSet = new Set(activeIds);
    const payRows =
      options?.preloadedPayments !== undefined
        ? options.preloadedPayments
        : await fetchDealPaymentsSummaryRows(supabase, userId, activeIds, { paidOnly: true });

    for (const row of payRows) {
      if (row.status !== "paid" || !activeIdSet.has(row.deal_id)) continue;
      paidByDealId.set(row.deal_id, (paidByDealId.get(row.deal_id) ?? 0) + normalizeAmount(row.amount));
    }
  }

  let contractAmount = 0;
  let paidAmount = 0;
  let remainingAmount = 0;
  let overdueCount = 0;
  let contractByCurrency: Record<string, number> = {};
  let paidByCurrency: Record<string, number> = {};
  let remainingByCurrency: Record<string, number> = {};

  for (const row of activeRows) {
    const currency = normalizeCurrency(row.currency, "USD");
    const amt = Math.max(0, normalizeAmount(row.amount));
    const paid = Math.max(0, paidByDealId.get(row.id) ?? 0);
    const rem = amt > 0 ? Math.max(0, amt - paid) : 0;
    contractAmount += amt;
    paidAmount += paid;
    remainingAmount += rem;
    contractByCurrency = applyCurrencyAmountDelta(contractByCurrency, currency, amt);
    paidByCurrency = applyCurrencyAmountDelta(paidByCurrency, currency, paid);
    remainingByCurrency = applyCurrencyAmountDelta(remainingByCurrency, currency, rem);
    const dl = computeProjectDeadlineState(row.project_due_date ?? null, false, todayIso);
    if (dl.state === "overdue") overdueCount += 1;
  }

  return {
    kpi: {
      activeCount: activeRows.length,
      contractAmount: Math.round(contractAmount * 100) / 100,
      paidAmount: Math.round(paidAmount * 100) / 100,
      remainingAmount: Math.round(remainingAmount * 100) / 100,
      overdueCount,
      contractByCurrency,
      paidByCurrency,
      remainingByCurrency,
    },
    paidByDealId,
  };
}

// ---------------------------------------------------------------------------
// Checklist CRUD
// ---------------------------------------------------------------------------

export async function listDealChecklistCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
): Promise<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }> {
  if (!isCrmUuid(dealId)) throw new CrmValidationError("Сделка не найдена.", 404);
  const res = await supabase
    .from("crm_deal_checklist_items")
    .select("id, user_id, deal_id, title, is_done, position, done_at, created_at")
    .eq("user_id", userId)
    .eq("deal_id", dealId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (res.error) throwProjectsDbError(res.error.message);
  const items = ((res.data ?? []) as Array<Record<string, unknown>>).map(mapChecklistRow);
  return { items, progress: computeChecklistProgress(items) };
}

export async function seedChecklistFromPipelineCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  templateTitles: readonly string[],
): Promise<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }> {
  const cleanTitles = normalizeDefaultChecklist([...templateTitles]);
  if (cleanTitles.length === 0) {
    return listDealChecklistCore(supabase, userId, dealId);
  }

  const existingRes = await supabase
    .from("crm_deal_checklist_items")
    .select("title, position")
    .eq("user_id", userId)
    .eq("deal_id", dealId);

  if (existingRes.error) {
    if (isMissingProjectsTableError(existingRes.error.message)) {
      return { items: [], progress: { done: 0, total: 0, pct: 0 } };
    }
    throwProjectsDbError(existingRes.error.message);
  }

  const existingRows = (existingRes.data ?? []) as Array<Record<string, unknown>>;
  const existingTitles = new Set(existingRows.map((r) => str(r.title).toLowerCase()));
  let nextPos = existingRows.reduce(
    (max, r) => Math.max(max, (typeof r.position === "number" ? r.position : Number(r.position) || 0) + 1),
    0,
  );

  const toInsert = cleanTitles
    .filter((t) => !existingTitles.has(t.toLowerCase()))
    .map((title) => ({
      user_id: userId,
      deal_id: dealId,
      title,
      is_done: false,
      position: nextPos++,
    }));

  if (toInsert.length > 0) {
    const ins = await supabase.from("crm_deal_checklist_items").insert(toInsert);
    if (ins.error && !isMissingProjectsTableError(ins.error.message)) {
      throwProjectsDbError(ins.error.message);
    }
  }

  return listDealChecklistCore(supabase, userId, dealId);
}

export async function createChecklistItemCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  titleRaw: string,
): Promise<{ item: CrmChecklistItem; items: CrmChecklistItem[]; progress: CrmChecklistProgress }> {
  const title = str(titleRaw).slice(0, 200);
  if (!title) throw new CrmValidationError("Введите название пункта чек-листа.");

  const posRes = await supabase
    .from("crm_deal_checklist_items")
    .select("position")
    .eq("user_id", userId)
    .eq("deal_id", dealId)
    .order("position", { ascending: false })
    .limit(1);

  if (posRes.error) throwProjectsDbError(posRes.error.message);
  const topPos = (posRes.data?.[0] as { position?: unknown } | undefined)?.position;
  const nextPosition = (typeof topPos === "number" ? topPos : Number(topPos) || -1) + 1;

  const ins = await supabase
    .from("crm_deal_checklist_items")
    .insert({
      user_id: userId,
      deal_id: dealId,
      title,
      is_done: false,
      position: nextPosition,
    })
    .select("id, user_id, deal_id, title, is_done, position, done_at, created_at")
    .single();

  if (ins.error) throwProjectsDbError(ins.error.message);
  const item = mapChecklistRow(ins.data as Record<string, unknown>);
  const full = await listDealChecklistCore(supabase, userId, dealId);
  return { item, ...full };
}

export async function updateChecklistItemCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  itemId: string,
  patch: { title?: string; isDone?: boolean; position?: number },
): Promise<{ item: CrmChecklistItem; items: CrmChecklistItem[]; progress: CrmChecklistProgress } | null> {
  if (!isCrmUuid(itemId)) return null;
  const updateRow: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    const clean = str(patch.title).slice(0, 200);
    if (!clean) throw new CrmValidationError("Название пункта не может быть пустым.");
    updateRow.title = clean;
  }
  if (patch.isDone !== undefined) {
    updateRow.is_done = patch.isDone;
    updateRow.done_at = patch.isDone ? new Date().toISOString() : null;
  }
  if (patch.position !== undefined && Number.isFinite(patch.position)) {
    updateRow.position = Math.max(0, Math.floor(patch.position));
  }
  if (Object.keys(updateRow).length === 0) {
    const full = await listDealChecklistCore(supabase, userId, dealId);
    const existing = full.items.find((i) => i.id === itemId);
    return existing ? { item: existing, ...full } : null;
  }

  const upd = await supabase
    .from("crm_deal_checklist_items")
    .update(updateRow)
    .eq("id", itemId)
    .eq("deal_id", dealId)
    .eq("user_id", userId)
    .select("id, user_id, deal_id, title, is_done, position, done_at, created_at")
    .maybeSingle();

  if (upd.error) throwProjectsDbError(upd.error.message);
  if (!upd.data) return null;

  const item = mapChecklistRow(upd.data as Record<string, unknown>);
  const full = await listDealChecklistCore(supabase, userId, dealId);
  return { item, ...full };
}

export async function deleteChecklistItemCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  itemId: string,
): Promise<{ ok: boolean; items: CrmChecklistItem[]; progress: CrmChecklistProgress }> {
  if (!isCrmUuid(itemId)) {
    const full = await listDealChecklistCore(supabase, userId, dealId);
    return { ok: false, ...full };
  }

  const del = await supabase
    .from("crm_deal_checklist_items")
    .delete()
    .eq("id", itemId)
    .eq("deal_id", dealId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (del.error) throwProjectsDbError(del.error.message);
  const full = await listDealChecklistCore(supabase, userId, dealId);
  return { ok: Boolean(del.data), ...full };
}

// ---------------------------------------------------------------------------
// Payments CRUD
// ---------------------------------------------------------------------------

async function getDealContractAmount(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
): Promise<number> {
  const res = await supabase
    .from("crm_deals")
    .select("amount")
    .eq("id", dealId)
    .eq("user_id", userId)
    .maybeSingle();
  if (res.error) throw new Error(res.error.message);
  return normalizeAmount((res.data as { amount?: unknown } | null)?.amount);
}

export async function listDealPaymentsCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  contractAmountOverride?: number,
): Promise<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }> {
  if (!isCrmUuid(dealId)) throw new CrmValidationError("Сделка не найдена.", 404);
  const [res, contractAmount] = await Promise.all([
    supabase
      .from("crm_deal_payments")
      .select("id, user_id, deal_id, title, amount, status, due_date, paid_at, note, position, created_at")
      .eq("user_id", userId)
      .eq("deal_id", dealId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
    contractAmountOverride !== undefined
      ? Promise.resolve(contractAmountOverride)
      : getDealContractAmount(supabase, userId, dealId),
  ]);

  if (res.error) throwProjectsDbError(res.error.message);
  const payments = ((res.data ?? []) as Array<Record<string, unknown>>).map(mapPaymentRow);
  const summary = computePaymentSummary(contractAmount, payments, todayIsoDate());
  return { payments, summary };
}

export async function createDealPaymentCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  input: {
    title: string;
    amount: number | string;
    status?: CrmPaymentStatus;
    dueDate?: string | null;
    paidAt?: string | null;
    note?: string | null;
    clientToday?: string | null;
  },
): Promise<{ payment: CrmDealPayment; payments: CrmDealPayment[]; summary: CrmPaymentSummary }> {
  const title = str(input.title).slice(0, 160);
  if (!title) throw new CrmValidationError("Укажите название этапа оплаты.");

  const amount = Math.max(0, normalizeAmount(input.amount));
  const status: CrmPaymentStatus = input.status === "paid" ? "paid" : "planned";
  const dueDate = normalizeIsoDateOnly(input.dueDate);
  const defaultPaidDate = normalizeIsoDateOnly(input.clientToday)
    ? resolveMaxAllowedPaidDate(input.clientToday)
    : todayIsoDate();
  const paidAt =
    status === "paid"
      ? normalizeIsoDateOnly(input.paidAt) ?? defaultPaidDate
      : null;

  if (status === "paid") {
    const validation = validatePaymentDate({
      status: "paid",
      paidAt,
      clientToday: input.clientToday,
    });
    if (!validation.ok) {
      throw new CrmValidationError(
        "Нельзя указать будущую дату для оплаченного платежа.",
        400,
        "PAID_DATE_IN_FUTURE",
      );
    }
  }

  const posRes = await supabase
    .from("crm_deal_payments")
    .select("position")
    .eq("user_id", userId)
    .eq("deal_id", dealId)
    .order("position", { ascending: false })
    .limit(1);

  if (posRes.error) throwProjectsDbError(posRes.error.message);
  const topPos = (posRes.data?.[0] as { position?: unknown } | undefined)?.position;
  const nextPosition = (typeof topPos === "number" ? topPos : Number(topPos) || -1) + 1;

  const ins = await supabase
    .from("crm_deal_payments")
    .insert({
      user_id: userId,
      deal_id: dealId,
      title,
      amount,
      status,
      due_date: dueDate,
      paid_at: paidAt,
      note: normalizePaymentNote(input.note),
      position: nextPosition,
    })
    .select("id, user_id, deal_id, title, amount, status, due_date, paid_at, note, position, created_at")
    .single();

  if (ins.error) throwProjectsDbError(ins.error.message);
  const payment = mapPaymentRow(ins.data as Record<string, unknown>);
  const full = await listDealPaymentsCore(supabase, userId, dealId);
  return { payment, ...full };
}

export async function updateDealPaymentCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  paymentId: string,
  patch: {
    title?: string;
    amount?: number | string;
    status?: CrmPaymentStatus;
    dueDate?: string | null;
    paidAt?: string | null;
    note?: string | null;
    clientToday?: string | null;
  },
): Promise<{ payment: CrmDealPayment; payments: CrmDealPayment[]; summary: CrmPaymentSummary } | null> {
  if (!isCrmUuid(paymentId)) return null;

  const existingRes = await supabase
    .from("crm_deal_payments")
    .select("id, status, paid_at")
    .eq("id", paymentId)
    .eq("deal_id", dealId)
    .eq("user_id", userId)
    .maybeSingle();

  if (existingRes.error) throwProjectsDbError(existingRes.error.message);
  if (!existingRes.data) return null;

  const existingRow = existingRes.data as Record<string, unknown>;
  const prevStatus: CrmPaymentStatus = existingRow.status === "paid" ? "paid" : "planned";
  const effectiveStatus: CrmPaymentStatus =
    patch.status !== undefined
      ? patch.status === "paid"
        ? "paid"
        : "planned"
      : prevStatus;
  const defaultPaidDate = normalizeIsoDateOnly(patch.clientToday)
    ? resolveMaxAllowedPaidDate(patch.clientToday)
    : todayIsoDate();

  const updateRow: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    const clean = str(patch.title).slice(0, 160);
    if (!clean) throw new CrmValidationError("Название платежа не может быть пустым.");
    updateRow.title = clean;
  }
  if (patch.amount !== undefined) {
    updateRow.amount = Math.max(0, normalizeAmount(patch.amount));
  }
  if (patch.dueDate !== undefined) {
    updateRow.due_date = patch.dueDate === null || patch.dueDate === "" ? null : normalizeIsoDateOnly(patch.dueDate);
  }
  if (patch.note !== undefined) {
    updateRow.note = normalizePaymentNote(patch.note);
  }
  if (patch.status !== undefined) {
    const nextStatus: CrmPaymentStatus = patch.status === "paid" ? "paid" : "planned";
    updateRow.status = nextStatus;
    if (nextStatus === "paid") {
      if (patch.paidAt !== undefined) {
        updateRow.paid_at = normalizeIsoDateOnly(patch.paidAt) ?? defaultPaidDate;
      } else if (prevStatus !== "paid") {
        // 1-click planned -> paid always records today, never a future due_date
        updateRow.paid_at = defaultPaidDate;
      } else {
        updateRow.paid_at = normalizeIsoDateOnly(existingRow.paid_at) ?? defaultPaidDate;
      }
    } else if (prevStatus === "paid" && patch.paidAt === undefined) {
      updateRow.paid_at = null;
    } else if (patch.paidAt !== undefined) {
      updateRow.paid_at = patch.paidAt === null || patch.paidAt === "" ? null : normalizeIsoDateOnly(patch.paidAt);
    }
  } else if (patch.paidAt !== undefined) {
    updateRow.paid_at = patch.paidAt === null || patch.paidAt === "" ? null : normalizeIsoDateOnly(patch.paidAt);
  }

  if (effectiveStatus === "paid") {
    const effectivePaidAt =
      updateRow.paid_at !== undefined
        ? (updateRow.paid_at as string | null)
        : normalizeIsoDateOnly(existingRow.paid_at);
    const validation = validatePaymentDate({
      status: "paid",
      paidAt: effectivePaidAt,
      clientToday: patch.clientToday,
    });
    if (!validation.ok) {
      throw new CrmValidationError(
        "Нельзя указать будущую дату для оплаченного платежа.",
        400,
        "PAID_DATE_IN_FUTURE",
      );
    }
  }

  if (Object.keys(updateRow).length > 0) {
    const upd = await supabase
      .from("crm_deal_payments")
      .update(updateRow)
      .eq("id", paymentId)
      .eq("deal_id", dealId)
      .eq("user_id", userId)
      .select("id, user_id, deal_id, title, amount, status, due_date, paid_at, note, position, created_at")
      .maybeSingle();

    if (upd.error) throwProjectsDbError(upd.error.message);
    if (!upd.data) return null;
    const payment = mapPaymentRow(upd.data as Record<string, unknown>);
    const full = await listDealPaymentsCore(supabase, userId, dealId);
    return { payment, ...full };
  }

  const full = await listDealPaymentsCore(supabase, userId, dealId);
  const existing = full.payments.find((p) => p.id === paymentId);
  return existing ? { payment: existing, ...full } : null;
}

export async function deleteDealPaymentCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  paymentId: string,
): Promise<{ ok: boolean; payments: CrmDealPayment[]; summary: CrmPaymentSummary }> {
  if (!isCrmUuid(paymentId)) {
    const full = await listDealPaymentsCore(supabase, userId, dealId);
    return { ok: false, ...full };
  }

  const del = await supabase
    .from("crm_deal_payments")
    .delete()
    .eq("id", paymentId)
    .eq("deal_id", dealId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (del.error) throwProjectsDbError(del.error.message);
  const full = await listDealPaymentsCore(supabase, userId, dealId);
  return { ok: Boolean(del.data), ...full };
}

// ---------------------------------------------------------------------------
// Handoff: Sales Deal -> Realization Project
// ---------------------------------------------------------------------------

export async function handoffDealToProjectCore(
  supabase: SupabaseClient,
  input: {
    userId: string;
    dealId: string;
    targetPipelineId?: string | null;
    targetStageId?: string | null;
    copyFiles?: boolean;
    mode: "auto" | "manual";
    actorName?: string | null;
  },
): Promise<{ created: boolean; alreadyExists: boolean; project: CrmDeal }> {
  const { userId, dealId } = input;
  const sourceDeal = await getDealByIdCore(supabase, userId, dealId);
  if (!sourceDeal) {
    throw new CrmValidationError("Сделка не найдена.", 404);
  }

  const pipelines = await listPipelinesWithStagesCore(supabase, userId);
  const sourcePipeline = pipelines.find((p) => p.id === sourceDeal.pipelineId) ?? null;
  const projectPipelines = filterPipelinesByKind(pipelines, "projects");

  if (projectPipelines.length === 0) {
    throw new CrmValidationError(
      "Сначала создайте воронку реализации (проектов) во вкладке «Проекты».",
      400,
      "PROJECT_PIPELINE_REQUIRED",
    );
  }

  const preferredPipelineId =
    input.targetPipelineId && isCrmUuid(input.targetPipelineId)
      ? input.targetPipelineId
      : sourcePipeline?.handoffTargetPipelineId ?? null;

  const targetPipeline =
    (preferredPipelineId
      ? projectPipelines.find((p) => p.id === preferredPipelineId)
      : null) ?? projectPipelines[0]!;

  const preferredStageId =
    input.targetStageId && isCrmUuid(input.targetStageId)
      ? input.targetStageId
      : sourcePipeline?.handoffTargetStageId ?? null;

  const targetStage =
    (preferredStageId
      ? targetPipeline.stages.find((s) => s.id === preferredStageId)
      : null) ??
    targetPipeline.stages.find((s) => s.stageType === "active") ??
    targetPipeline.stages[0];

  if (!targetStage) {
    throw new CrmValidationError("В целевой воронке проектов нет этапов.", 400);
  }

  // Idempotency check: prevent duplicate handoff for the same sales deal across any project pipeline
  const existingCheck = await supabase
    .from("crm_deals")
    .select("id")
    .eq("user_id", userId)
    .eq("source_deal_id", dealId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingCheck.error) {
    throwProjectsDbError(existingCheck.error.message);
  }

  if (existingCheck.data) {
    const existingId = str((existingCheck.data as Record<string, unknown>).id);
    const existingProject = await getDealByIdCore(supabase, userId, existingId);
    if (existingProject) {
      return { created: false, alreadyExists: true, project: existingProject };
    }
  }

  const insertData = buildHandoffProjectData({
    sourceDeal,
    targetPipelineId: targetPipeline.id,
    targetStageId: targetStage.id,
    todayIso: todayIsoDate(),
  });

  let insertRes = await supabase
    .from("crm_deals")
    .insert(insertData)
    .select("id")
    .single();

  if (insertRes.error && insertData.agent_id && isMissingAgentIdColumnError(insertRes.error.message)) {
    delete insertData.agent_id;
    insertRes = await supabase
      .from("crm_deals")
      .insert(insertData)
      .select("id")
      .single();
  }

  if (insertRes.error) {
    throwProjectsDbError(insertRes.error.message);
  }

  const projectId = str((insertRes.data as Record<string, unknown>).id);

  // Copy file metadata (reusing storage_path safely — deletion uses ref counting!)
  const shouldCopyFiles =
    input.copyFiles !== undefined ? input.copyFiles : sourcePipeline?.handoffCopyFiles ?? true;

  if (shouldCopyFiles) {
    try {
      const filesRes = await supabase
        .from("crm_attachments")
        .select("file_name, mime_type, size_bytes, storage_path, kind")
        .eq("user_id", userId)
        .eq("deal_id", sourceDeal.id)
        .eq("kind", "file");

      if (!filesRes.error && Array.isArray(filesRes.data) && filesRes.data.length > 0) {
        for (const fRow of filesRes.data as Array<Record<string, unknown>>) {
          const storagePath = str(fRow.storage_path);
          if (!storagePath) continue;
          const fileName = str(fRow.file_name) || "Файл";
          const mimeType = str(fRow.mime_type) || "application/octet-stream";
          const sizeBytes = normalizeAmount(fRow.size_bytes);

          const actRes = await supabase
            .from("crm_activities")
            .insert({
              user_id: userId,
              deal_id: projectId,
              contact_id: sourceDeal.contactId,
              type: "file",
              body: fileName,
              metadata: { mimeType, sizeBytes, copiedFromDealId: sourceDeal.id },
              author_name: input.actorName || "CRM",
            })
            .select("id")
            .single();

          const activityId = !actRes.error && actRes.data ? str((actRes.data as Record<string, unknown>).id) : null;
          if (!activityId) continue;

          await supabase.from("crm_attachments").insert({
            user_id: userId,
            deal_id: projectId,
            activity_id: activityId,
            file_name: fileName,
            mime_type: mimeType,
            size_bytes: sizeBytes,
            storage_path: storagePath,
            kind: "file",
          });
        }
      }
    } catch (err) {
      console.error("[crm-handoff-files]", err instanceof Error ? err.message : err);
    }
  }

  // Seed default checklist from target project pipeline
  if (targetPipeline.defaultChecklist.length > 0) {
    await seedChecklistFromPipelineCore(
      supabase,
      userId,
      projectId,
      targetPipeline.defaultChecklist,
    ).catch((err) => {
      console.error("[crm-handoff-checklist]", err instanceof Error ? err.message : err);
    });
  }

  const projectTitle = str(insertData.title) || sourceDeal.title;
  const authorLabel = input.actorName || (input.mode === "auto" ? "Автопередача CRM" : "CRM");

  await Promise.allSettled([
    recordDealActivityCore(supabase, {
      userId,
      dealId: sourceDeal.id,
      contactId: sourceDeal.contactId,
      type: "automation_notice",
      body: `Передана в реализацию → ${projectTitle}`,
      metadata: {
        kind: "handoff_to_project",
        mode: input.mode,
        projectId,
        projectTitle,
        targetPipelineId: targetPipeline.id,
      },
      authorName: authorLabel,
    }),
    recordDealActivityCore(supabase, {
      userId,
      dealId: projectId,
      contactId: sourceDeal.contactId,
      type: "automation_notice",
      body: `Создан из сделки: ${sourceDeal.title}`,
      metadata: {
        kind: "created_from_deal",
        mode: input.mode,
        sourceDealId: sourceDeal.id,
        sourceDealTitle: sourceDeal.title,
      },
      authorName: authorLabel,
    }),
  ]);

  const hydratedProject = await getDealByIdCore(supabase, userId, projectId);
  if (!hydratedProject) {
    throw new Error("Не удалось загрузить созданный проект.");
  }

  return { created: true, alreadyExists: false, project: hydratedProject };
}

// ---------------------------------------------------------------------------
// 1-Click Project Pipeline Onboarding from Preset
// ---------------------------------------------------------------------------

export async function createProjectPipelineFromPresetCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    presetId: string;
    locale?: string;
    enableAutoHandoff?: boolean;
  },
): Promise<{ pipeline: CrmPipeline; pipelines: CrmPipeline[] }> {
  const preset = getProjectPipelinePreset(input.presetId, input.locale);
  if (!preset) {
    throw new CrmValidationError("Неизвестный шаблон воронки реализации.");
  }

  const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, userId);

  const created = await createPipelineCore(supabase, userId, {
    name: preset.name,
    kind: "projects",
    lostReasons: preset.lostReasons,
    stages: preset.stages,
    defaultChecklist: preset.defaultChecklist,
  });

  if (input.enableAutoHandoff && defaultPipeline && defaultPipeline.kind === "sales") {
    const firstActiveStage = created.stages.find((s) => s.stageType === "active") ?? created.stages[0];
    await updatePipelineCore(supabase, userId, defaultPipeline.id, {
      handoffEnabled: true,
      handoffTargetPipelineId: created.id,
      handoffTargetStageId: firstActiveStage?.id ?? null,
      handoffCopyFiles: true,
    }).catch((err) => {
      console.error("[crm-preset-handoff]", err instanceof Error ? err.message : err);
    });
  }

  const pipelines = await listPipelinesWithStagesCore(supabase, userId);
  const finalCreated = pipelines.find((p) => p.id === created.id) ?? created;
  return { pipeline: finalCreated, pipelines };
}
