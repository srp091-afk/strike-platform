import type { SupabaseClient } from "@supabase/supabase-js";

import {
  isCrmUuid,
  normalizeAmount,
  normalizeCurrency,
  normalizeDefaultCurrency,
  normalizeEmail,
  normalizeHandle,
  normalizePhone,
  normalizeTags,
} from "@/lib/crm/normalize";
import { applyCurrencyAmountDelta } from "@/lib/crm/projects";
import type {
  CrmDuplicateGroup,
  CrmFieldDefinition,
  CrmFieldEntityType,
  CrmFieldType,
  CrmMergeContactsResult,
  CrmRoundRobinMember,
  CrmTask,
  CrmTaskBucket,
  CrmTaskCounts,
  CrmTaskTrafficLight,
  CrmTaskType,
  CrmTasksPageResult,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import {
  CRM_FIELD_ENTITY_TYPES,
  CRM_FIELD_TYPES,
  CRM_TASK_TYPES,
} from "@/lib/crm/phase3-types";
import type { CrmScope } from "@/lib/team-permissions";
import { matchesTaskSearch } from "@/lib/crm/task-helpers";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import type { CrmContactWithStats } from "@/lib/crm/types";

export const DEFAULT_TASKS_LIMIT = 60;
export const MAX_TASKS_LIMIT = 150;

export class CrmPhase3Error extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CrmPhase3Error";
    this.status = status;
    this.code = code;
  }
}

export function isCrmPhase3TableMissingError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_(tasks|field_definitions|team_settings)/i.test(message) &&
    /(does not exist|schema cache|Could not find the table)/i.test(message)
  );
}

function throwPhase3DbError(message: string): never {
  if (isCrmPhase3TableMissingError(message)) {
    throw new CrmPhase3Error(
      "Таблицы Фазы 3 CRM ещё не созданы. Примените SQL-миграцию 20261222_crm_tasks_team_fields_v3.sql в Supabase.",
      503,
      "MIGRATION_REQUIRED",
    );
  }
  throw new Error(message);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const trimmed = str(value);
  return trimmed || null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// ---------------------------------------------------------------------------
// Task Traffic Light & Pure Helpers
// ---------------------------------------------------------------------------

export function computeTaskTrafficLight(
  nextTaskAt: string | null | undefined,
  nowMs = Date.now(),
): CrmTaskTrafficLight {
  if (!nextTaskAt) return "no_task";
  const parsed = Date.parse(nextTaskAt);
  if (!Number.isFinite(parsed)) return "no_task";
  return parsed < nowMs ? "overdue" : "scheduled";
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh",
  з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts",
  ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

export function slugifyFieldKey(input: string): string {
  const lowered = input.trim().toLowerCase();
  let translit = "";
  for (const ch of lowered) {
    translit += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  const slug = translit
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return slug || `field_${Date.now().toString(36)}`;
}

export function validateAndCoerceCustomFields(
  values: Record<string, unknown>,
  definitions: readonly CrmFieldDefinition[],
  existingValues: Record<string, unknown> = {},
): Record<string, unknown> {
  const defMap = new Map(definitions.map((d) => [d.fieldKey, d]));
  const result: Record<string, unknown> = { ...existingValues };

  for (const [key, raw] of Object.entries(values)) {
    const def = defMap.get(key);
    if (!def) continue;

    if (raw === null || raw === undefined || raw === "") {
      if (def.fieldType === "checkbox") {
        result[key] = false;
      } else {
        delete result[key];
      }
      continue;
    }

    if (def.fieldType === "text") {
      const text = typeof raw === "string" ? raw.trim().slice(0, 1000) : String(raw).trim().slice(0, 1000);
      if (text) result[key] = text;
      else delete result[key];
      continue;
    }

    if (def.fieldType === "number") {
      const num =
        typeof raw === "number"
          ? raw
          : Number(String(raw).replace(/\s+/g, "").replace(",", "."));
      if (!Number.isFinite(num)) {
        throw new CrmPhase3Error(`Поле «${def.label}» должно быть числом.`);
      }
      result[key] = num;
      continue;
    }

    if (def.fieldType === "checkbox") {
      if (typeof raw === "boolean") {
        result[key] = raw;
      } else if (raw === "true" || raw === "1" || raw === 1) {
        result[key] = true;
      } else if (raw === "false" || raw === "0" || raw === 0) {
        result[key] = false;
      } else {
        throw new CrmPhase3Error(`Поле «${def.label}» должно быть true или false.`);
      }
      continue;
    }

    if (def.fieldType === "date") {
      const rawStr = typeof raw === "string" ? raw.trim() : "";
      const parsed = Date.parse(rawStr);
      if (!rawStr || !Number.isFinite(parsed)) {
        throw new CrmPhase3Error(`Поле «${def.label}» должно содержать корректную дату.`);
      }
      result[key] = /^\d{4}-\d{2}-\d{2}$/.test(rawStr)
        ? rawStr
        : new Date(parsed).toISOString().slice(0, 10);
      continue;
    }

    if (def.fieldType === "select") {
      const val = typeof raw === "string" ? raw.trim() : String(raw).trim();
      if (!val) {
        delete result[key];
        continue;
      }
      if (def.options.length > 0 && !def.options.includes(val)) {
        throw new CrmPhase3Error(
          `Недопустимое значение «${val}» для поля «${def.label}».`,
        );
      }
      result[key] = val;
    }
  }

  return result;
}

export function pickNextRoundRobinMember(
  members: ReadonlyArray<CrmRoundRobinMember>,
  cursor: number,
): { member: CrmRoundRobinMember | null; nextCursor: number } {
  const active = members.filter((m) => m.active && isCrmUuid(m.userId));
  if (active.length === 0) {
    return { member: null, nextCursor: 0 };
  }
  const safeCursor = Number.isFinite(cursor) ? Math.floor(cursor) : 0;
  const idx = ((safeCursor % active.length) + active.length) % active.length;
  return {
    member: active[idx]!,
    nextCursor: (idx + 1) % active.length,
  };
}

export function groupDuplicateContacts(
  contacts: readonly CrmContactWithStats[],
): CrmDuplicateGroup[] {
  if (contacts.length < 2) return [];

  const buckets = new Map<
    string,
    { reason: CrmDuplicateGroup["reason"]; matchValue: string; items: CrmContactWithStats[] }
  >();

  const pushKey = (
    key: string,
    reason: CrmDuplicateGroup["reason"],
    matchValue: string,
    contact: CrmContactWithStats,
  ) => {
    const existing = buckets.get(key);
    if (existing) {
      if (!existing.items.some((c) => c.id === contact.id)) {
        existing.items.push(contact);
      }
    } else {
      buckets.set(key, { reason, matchValue, items: [contact] });
    }
  };

  for (const contact of contacts) {
    if (contact.phoneNormalized) {
      pushKey(`phone:${contact.phoneNormalized}`, "phone", contact.phoneNormalized, contact);
    }
    if (contact.emailNormalized) {
      pushKey(`email:${contact.emailNormalized}`, "email", contact.emailNormalized, contact);
    }
    if (contact.telegramHandle) {
      const tg = contact.telegramHandle.trim().replace(/^@+/, "").toLowerCase();
      if (tg) pushKey(`tg:${tg}`, "telegram", `@${tg}`, contact);
    }
    if (contact.instagramHandle) {
      const ig = contact.instagramHandle.trim().replace(/^@+/, "").toLowerCase();
      if (ig) pushKey(`ig:${ig}`, "instagram", `@${ig}`, contact);
    }
  }

  const seenContactPairs = new Set<string>();
  const groups: CrmDuplicateGroup[] = [];

  for (const [key, bucket] of buckets.entries()) {
    if (bucket.items.length < 2) continue;
    const sorted = [...bucket.items].sort((a, b) => {
      if (b.dealsCount !== a.dealsCount) return b.dealsCount - a.dealsCount;
      return a.createdAt.localeCompare(b.createdAt);
    });
    const pairKey = sorted.map((c) => c.id).join(",");
    if (seenContactPairs.has(pairKey)) continue;
    seenContactPairs.add(pairKey);

    groups.push({
      key,
      reason: bucket.reason,
      matchValue: bucket.matchValue,
      contacts: sorted,
    });
  }

  return groups;
}

// ---------------------------------------------------------------------------
// Tasks Core & next_task_at denormalization
// ---------------------------------------------------------------------------

function normalizeTaskType(raw: unknown): CrmTaskType {
  if (typeof raw === "string" && CRM_TASK_TYPES.includes(raw as CrmTaskType)) {
    return raw as CrmTaskType;
  }
  return "call";
}

function mapTaskRow(
  row: Record<string, unknown>,
  dealMap?: Map<string, { title: string; stageName: string | null; stageColor: string | null; amount: number; currency: string }>,
  contactMap?: Map<string, { name: string; phone: string | null }>,
): CrmTask {
  const dealId = strOrNull(row.deal_id);
  const contactId = strOrNull(row.contact_id);
  const dealInfo = dealId ? dealMap?.get(dealId) : undefined;
  const contactInfo = contactId ? contactMap?.get(contactId) : undefined;

  return {
    id: str(row.id),
    userId: str(row.user_id),
    dealId,
    contactId,
    assigneeId: strOrNull(row.assignee_id),
    assigneeName: strOrNull(row.assignee_name),
    type: normalizeTaskType(row.type),
    title: str(row.title) || "Задача",
    description: strOrNull(row.description),
    dueAt: str(row.due_at),
    completedAt: strOrNull(row.completed_at),
    resultNote: strOrNull(row.result_note),
    createdBy: strOrNull(row.created_by),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at) || str(row.created_at),
    dealTitle: dealInfo?.title ?? null,
    stageName: dealInfo?.stageName ?? null,
    stageColor: dealInfo?.stageColor ?? null,
    dealAmount: dealInfo ? dealInfo.amount : null,
    dealCurrency: dealInfo?.currency ?? null,
    contactName: contactInfo?.name ?? null,
    contactPhone: contactInfo?.phone ?? null,
  };
}

export async function syncDealNextTaskAtCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string | null | undefined,
): Promise<string | null> {
  if (!dealId || !isCrmUuid(dealId)) return null;

  const res = await supabase
    .from("crm_tasks")
    .select("due_at")
    .eq("user_id", userId)
    .eq("deal_id", dealId)
    .is("completed_at", null)
    .order("due_at", { ascending: true })
    .limit(1);

  if (res.error) {
    if (isCrmPhase3TableMissingError(res.error.message)) return null;
    throw new Error(res.error.message);
  }

  const rows = (res.data ?? []) as Array<Record<string, unknown>>;
  const nextTaskAt = rows[0] ? strOrNull(rows[0].due_at) : null;

  const upd = await supabase
    .from("crm_deals")
    .update({ next_task_at: nextTaskAt, updated_at: new Date().toISOString() })
    .eq("id", dealId)
    .eq("user_id", userId);

  if (upd.error) {
    console.error("[crm-sync-next-task]", upd.error.message);
  }
  return nextTaskAt;
}

function dayBounds(base: Date, offsetDays = 0): { startMs: number; endMs: number } {
  const start = new Date(base);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + offsetDays);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

async function hydrateTaskRelations(
  supabase: SupabaseClient,
  userId: string,
  rows: Array<Record<string, unknown>>,
): Promise<CrmTask[]> {
  const dealIds = [...new Set(rows.map((r) => str(r.deal_id)).filter((id) => isCrmUuid(id)))];
  const contactIds = [...new Set(rows.map((r) => str(r.contact_id)).filter((id) => isCrmUuid(id)))];

  const dealMap = new Map<
    string,
    { title: string; stageName: string | null; stageColor: string | null; amount: number; currency: string }
  >();
  const contactMap = new Map<string, { name: string; phone: string | null }>();

  const [dealsRes, contactsRes] = await Promise.all([
    dealIds.length > 0
      ? supabase
          .from("crm_deals")
          .select("id, title, amount, currency, stage_id")
          .eq("user_id", userId)
          .in("id", dealIds)
      : Promise.resolve({ data: [], error: null }),
    contactIds.length > 0
      ? supabase
          .from("crm_contacts")
          .select("id, name, phone")
          .eq("user_id", userId)
          .in("id", contactIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const dealRows = (dealsRes.data ?? []) as Array<Record<string, unknown>>;
  const stageIds = [...new Set(dealRows.map((d) => str(d.stage_id)).filter((id) => isCrmUuid(id)))];
  const stageMap = new Map<string, { name: string; color: string }>();
  if (stageIds.length > 0) {
    const stageRes = await supabase
      .from("crm_stages")
      .select("id, name, color")
      .eq("user_id", userId)
      .in("id", stageIds);
    for (const s of (stageRes.data ?? []) as Array<Record<string, unknown>>) {
      stageMap.set(str(s.id), { name: str(s.name), color: str(s.color) || "#111113" });
    }
  }

  for (const d of dealRows) {
    const st = stageMap.get(str(d.stage_id));
    dealMap.set(str(d.id), {
      title: str(d.title) || "Сделка",
      stageName: st?.name ?? null,
      stageColor: st?.color ?? null,
      amount: normalizeAmount(d.amount),
      currency: str(d.currency) || "USD",
    });
  }

  for (const c of (contactsRes.data ?? []) as Array<Record<string, unknown>>) {
    contactMap.set(str(c.id), {
      name: str(c.name) || "Без имени",
      phone: strOrNull(c.phone),
    });
  }

  return rows.map((row) => mapTaskRow(row, dealMap, contactMap));
}

export async function listTasksCore(
  supabase: SupabaseClient,
  userId: string,
  options?: {
    bucket?: CrmTaskBucket | null;
    assigneeId?: string | null;
    dealId?: string | null;
    contactId?: string | null;
    type?: string | null;
    date?: string | null;
    q?: string | null;
    limit?: number;
    offset?: number;
    nowMs?: number;
    scopeFilter?: { crmScope: CrmScope; actorId: string } | null;
  },
): Promise<CrmTasksPageResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowDate = new Date(nowMs);
  const bucket = options?.bucket ?? "all";
  const assigneeId = options?.assigneeId?.trim() || null;
  const dealId = options?.dealId && isCrmUuid(options.dealId) ? options.dealId : null;
  const contactId = options?.contactId && isCrmUuid(options.contactId) ? options.contactId : null;
  const taskType =
    options?.type && CRM_TASK_TYPES.includes(options.type as CrmTaskType)
      ? (options.type as CrmTaskType)
      : null;
  const dateFilter = options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : null;
  const searchQuery = options?.q?.trim() || "";
  const limit = Math.min(MAX_TASKS_LIMIT, Math.max(1, options?.limit ?? DEFAULT_TASKS_LIMIT));
  const offset = Math.max(0, options?.offset ?? 0);
  const scopeFilter =
    options?.scopeFilter && options.scopeFilter.crmScope !== "all" ? options.scopeFilter : null;

  const actorDealIds = new Set<string>();
  const otherDealIds = new Set<string>();
  if (scopeFilter) {
    const dealOwnersRes = await supabase
      .from("crm_deals")
      .select("id, owner_id")
      .eq("user_id", userId)
      .limit(5000);
    if (dealOwnersRes.error) throwPhase3DbError(dealOwnersRes.error.message);
    for (const row of (dealOwnersRes.data ?? []) as Array<Record<string, unknown>>) {
      const id = str(row.id);
      const ownerId = typeof row.owner_id === "string" ? row.owner_id : null;
      if (ownerId === scopeFilter.actorId) actorDealIds.add(id);
      else if (ownerId) otherDealIds.add(id);
    }
  }

  const taskAllowedByScope = (row: Record<string, unknown>): boolean => {
    if (!scopeFilter) return true;
    const rowAssignee = typeof row.assignee_id === "string" ? row.assignee_id : null;
    const rowDeal = typeof row.deal_id === "string" ? row.deal_id : null;
    if (scopeFilter.crmScope === "own_only") {
      if (rowAssignee === scopeFilter.actorId) return true;
      if (!rowAssignee && rowDeal && actorDealIds.has(rowDeal)) return true;
      return false;
    }
    // own_and_unassigned
    if (rowAssignee === scopeFilter.actorId) return true;
    if (!rowAssignee) {
      return !rowDeal || !otherDealIds.has(rowDeal);
    }
    return false;
  };

  // Load open tasks for accurate bucket counts (bounded to 1000)
  let openStatsQuery = supabase
    .from("crm_tasks")
    .select("due_at, assignee_id, deal_id")
    .eq("user_id", userId)
    .is("completed_at", null);
  if (scopeFilter?.crmScope === "own_only" && actorDealIds.size === 0) {
    openStatsQuery = openStatsQuery.eq("assignee_id", scopeFilter.actorId);
  } else if (!scopeFilter && assigneeId && isCrmUuid(assigneeId)) {
    openStatsQuery = openStatsQuery.eq("assignee_id", assigneeId);
  } else if (scopeFilter && assigneeId === scopeFilter.actorId) {
    openStatsQuery = openStatsQuery.eq("assignee_id", assigneeId);
  } else if (scopeFilter && assigneeId === "unassigned") {
    openStatsQuery = openStatsQuery.is("assignee_id", null);
  }
  if (dealId) openStatsQuery = openStatsQuery.eq("deal_id", dealId);
  if (contactId) openStatsQuery = openStatsQuery.eq("contact_id", contactId);
  if (taskType) openStatsQuery = openStatsQuery.eq("type", taskType);

  let completedStatsQuery = supabase
    .from("crm_tasks")
    .select("assignee_id, deal_id")
    .eq("user_id", userId)
    .not("completed_at", "is", null);
  if (scopeFilter?.crmScope === "own_only" && actorDealIds.size === 0) {
    completedStatsQuery = completedStatsQuery.eq("assignee_id", scopeFilter.actorId);
  } else if (!scopeFilter && assigneeId && isCrmUuid(assigneeId)) {
    completedStatsQuery = completedStatsQuery.eq("assignee_id", assigneeId);
  } else if (scopeFilter && assigneeId === scopeFilter.actorId) {
    completedStatsQuery = completedStatsQuery.eq("assignee_id", assigneeId);
  } else if (scopeFilter && assigneeId === "unassigned") {
    completedStatsQuery = completedStatsQuery.is("assignee_id", null);
  }
  if (dealId) completedStatsQuery = completedStatsQuery.eq("deal_id", dealId);
  if (contactId) completedStatsQuery = completedStatsQuery.eq("contact_id", contactId);
  if (taskType) completedStatsQuery = completedStatsQuery.eq("type", taskType);

  const [openStatsRes, completedStatsRes] = await Promise.all([
    openStatsQuery.limit(1000),
    completedStatsQuery.limit(1000),
  ]);
  if (openStatsRes.error) throwPhase3DbError(openStatsRes.error.message);
  if (completedStatsRes.error) throwPhase3DbError(completedStatsRes.error.message);

  const today = dayBounds(nowDate, 0);
  const tomorrow = dayBounds(nowDate, 1);
  const weekEnd = dayBounds(nowDate, 7).endMs;

  const counts: CrmTaskCounts = {
    overdue: 0,
    today: 0,
    tomorrow: 0,
    week: 0,
    allOpen: 0,
    completed: 0,
  };

  for (const row of (openStatsRes.data ?? []) as Array<Record<string, unknown>>) {
    if (!taskAllowedByScope(row)) continue;
    const dueMs = Date.parse(str(row.due_at));
    if (!Number.isFinite(dueMs)) continue;
    counts.allOpen += 1;
    if (dueMs < nowMs) counts.overdue += 1;
    if (dueMs >= today.startMs && dueMs < today.endMs) counts.today += 1;
    if (dueMs >= tomorrow.startMs && dueMs < tomorrow.endMs) counts.tomorrow += 1;
    if (dueMs >= today.startMs && dueMs < weekEnd) counts.week += 1;
  }

  for (const row of (completedStatsRes.data ?? []) as Array<Record<string, unknown>>) {
    if (!taskAllowedByScope(row)) continue;
    counts.completed = (counts.completed ?? 0) + 1;
  }

  let query = supabase
    .from("crm_tasks")
    .select(
      "id, user_id, deal_id, contact_id, assignee_id, assignee_name, type, title, description, due_at, completed_at, result_note, created_by, created_at, updated_at",
    )
    .eq("user_id", userId);

  if (scopeFilter?.crmScope === "own_only") {
    const dealList = Array.from(actorDealIds).slice(0, 200);
    query =
      dealList.length > 0
        ? query.or(`assignee_id.eq.${scopeFilter.actorId},and(assignee_id.is.null,deal_id.in.(${dealList.join(",")}))`)
        : query.eq("assignee_id", scopeFilter.actorId);
  } else if (scopeFilter?.crmScope === "own_and_unassigned") {
    if (assigneeId === "unassigned") query = query.is("assignee_id", null);
    else if (assigneeId === scopeFilter.actorId) query = query.eq("assignee_id", scopeFilter.actorId);
    else query = query.or(`assignee_id.eq.${scopeFilter.actorId},assignee_id.is.null`);
  } else {
    if (assigneeId === "unassigned") query = query.is("assignee_id", null);
    else if (assigneeId && isCrmUuid(assigneeId)) query = query.eq("assignee_id", assigneeId);
  }

  if (dealId) query = query.eq("deal_id", dealId);
  if (contactId) query = query.eq("contact_id", contactId);
  if (taskType) query = query.eq("type", taskType);

  if (dateFilter) {
    const [y, m, d] = dateFilter.split("-").map(Number);
    const dayStart = new Date(y!, m! - 1, d!, 0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    query = query
      .gte("due_at", dayStart.toISOString())
      .lt("due_at", dayEnd.toISOString())
      .order("due_at", { ascending: true });
  } else if (bucket === "completed") {
    query = query.not("completed_at", "is", null).order("completed_at", { ascending: false });
  } else {
    query = query.is("completed_at", null);
    if (bucket === "overdue") {
      query = query.lt("due_at", new Date(nowMs).toISOString());
    } else if (bucket === "today") {
      query = query
        .gte("due_at", new Date(today.startMs).toISOString())
        .lt("due_at", new Date(today.endMs).toISOString());
    } else if (bucket === "tomorrow") {
      query = query
        .gte("due_at", new Date(tomorrow.startMs).toISOString())
        .lt("due_at", new Date(tomorrow.endMs).toISOString());
    } else if (bucket === "week") {
      query = query
        .gte("due_at", new Date(today.startMs).toISOString())
        .lt("due_at", new Date(weekEnd).toISOString());
    }
    query = query.order("due_at", { ascending: true });
  }

  if (searchQuery) {
    const res = await query.limit(300);
    if (res.error) throwPhase3DbError(res.error.message);
    const rawRows = ((res.data ?? []) as Array<Record<string, unknown>>).filter(taskAllowedByScope);
    const hydratedAll = await hydrateTaskRelations(supabase, userId, rawRows);
    const filtered = hydratedAll.filter((task) => matchesTaskSearch(task, searchQuery));
    const pageTasks = filtered.slice(offset, offset + limit);
    const hasMore = filtered.length > offset + limit;
    const nextOffset = hasMore ? offset + limit : null;
    return { tasks: pageTasks, counts, hasMore, nextOffset };
  }

  const res = await query.range(offset, offset + limit);
  if (res.error) throwPhase3DbError(res.error.message);

  const rawRows = ((res.data ?? []) as Array<Record<string, unknown>>).filter(taskAllowedByScope);
  const hasMore = rawRows.length > limit;
  const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const nextOffset = hasMore ? offset + limit : null;

  const tasks = await hydrateTaskRelations(supabase, userId, pageRows);
  return { tasks, counts, hasMore, nextOffset };
}

export async function createTaskCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    dealId?: string | null;
    contactId?: string | null;
    assigneeId?: string | null;
    assigneeName?: string | null;
    type?: CrmTaskType;
    title: string;
    description?: string | null;
    dueAt: string;
    createdBy?: string | null;
    authorName?: string | null;
  },
): Promise<CrmTask> {
  const title = str(input.title).slice(0, 200);
  if (!title) throw new CrmPhase3Error("Укажите название задачи.");

  const dueMs = Date.parse(input.dueAt);
  if (!Number.isFinite(dueMs)) throw new CrmPhase3Error("Укажите корректный срок задачи.");
  const dueAtIso = new Date(dueMs).toISOString();

  let dealId = input.dealId && isCrmUuid(input.dealId) ? input.dealId : null;
  let contactId = input.contactId && isCrmUuid(input.contactId) ? input.contactId : null;

  if (dealId) {
    const dealRes = await supabase
      .from("crm_deals")
      .select("id, contact_id")
      .eq("id", dealId)
      .eq("user_id", userId)
      .maybeSingle();
    if (dealRes.error) throw new Error(dealRes.error.message);
    if (!dealRes.data) throw new CrmPhase3Error("Сделка не найдена.", 404);
    if (!contactId) contactId = strOrNull((dealRes.data as Record<string, unknown>).contact_id);
  } else {
    dealId = null;
  }

  if (contactId) {
    const cRes = await supabase
      .from("crm_contacts")
      .select("id")
      .eq("id", contactId)
      .eq("user_id", userId)
      .maybeSingle();
    if (cRes.error) throw new Error(cRes.error.message);
    if (!cRes.data) throw new CrmPhase3Error("Контакт не найден.", 404);
  }

  const nowIso = new Date().toISOString();
  const taskType = normalizeTaskType(input.type);
  const assigneeId = input.assigneeId && isCrmUuid(input.assigneeId) ? input.assigneeId : null;

  const inserted = await supabase
    .from("crm_tasks")
    .insert({
      user_id: userId,
      deal_id: dealId,
      contact_id: contactId,
      assignee_id: assigneeId,
      assignee_name: strOrNull(input.assigneeName)?.slice(0, 120) ?? null,
      type: taskType,
      title,
      description: strOrNull(input.description)?.slice(0, 2000) ?? null,
      due_at: dueAtIso,
      created_by: input.createdBy && isCrmUuid(input.createdBy) ? input.createdBy : null,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select(
      "id, user_id, deal_id, contact_id, assignee_id, assignee_name, type, title, description, due_at, completed_at, result_note, created_by, created_at, updated_at",
    )
    .single();

  if (inserted.error) throwPhase3DbError(inserted.error.message);

  if (dealId) {
    await Promise.all([
      syncDealNextTaskAtCore(supabase, userId, dealId),
      recordDealActivityCore(supabase, {
        userId,
        dealId,
        contactId,
        type: "task_created",
        body: `Задача: ${title}`,
        metadata: {
          taskId: str((inserted.data as Record<string, unknown>).id),
          taskType,
          dueAt: dueAtIso,
          assigneeName: strOrNull(input.assigneeName),
        },
        authorId: input.createdBy ?? null,
        authorName: input.authorName ?? input.assigneeName ?? null,
        createdAt: nowIso,
      }),
    ]);
  }

  const hydrated = await hydrateTaskRelations(supabase, userId, [
    inserted.data as Record<string, unknown>,
  ]);
  return hydrated[0]!;
}

export async function updateTaskCore(
  supabase: SupabaseClient,
  userId: string,
  taskId: string,
  patch: {
    title?: string;
    description?: string | null;
    type?: CrmTaskType;
    dueAt?: string;
    assigneeId?: string | null;
    assigneeName?: string | null;
    dealId?: string | null;
    contactId?: string | null;
  },
): Promise<CrmTask | null> {
  if (!isCrmUuid(taskId)) return null;

  const existing = await supabase
    .from("crm_tasks")
    .select("id, deal_id, contact_id")
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existing.error) throwPhase3DbError(existing.error.message);
  if (!existing.data) return null;

  const oldDealId = strOrNull((existing.data as Record<string, unknown>).deal_id);
  let newDealId: string | null = oldDealId;

  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.title !== undefined) {
    const clean = str(patch.title).slice(0, 200);
    if (!clean) throw new CrmPhase3Error("Название задачи не может быть пустым.");
    row.title = clean;
  }
  if (patch.description !== undefined) {
    row.description = strOrNull(patch.description)?.slice(0, 2000) ?? null;
  }
  if (patch.type !== undefined) row.type = normalizeTaskType(patch.type);
  if (patch.dueAt !== undefined) {
    const dueMs = Date.parse(patch.dueAt);
    if (!Number.isFinite(dueMs)) throw new CrmPhase3Error("Укажите корректный срок задачи.");
    row.due_at = new Date(dueMs).toISOString();
  }
  if (patch.assigneeId !== undefined) {
    row.assignee_id = patch.assigneeId && isCrmUuid(patch.assigneeId) ? patch.assigneeId : null;
  }
  if (patch.assigneeName !== undefined) {
    row.assignee_name = strOrNull(patch.assigneeName)?.slice(0, 120) ?? null;
  }
  if (patch.dealId !== undefined) {
    if (patch.dealId && isCrmUuid(patch.dealId)) {
      const dealRes = await supabase
        .from("crm_deals")
        .select("id, contact_id")
        .eq("id", patch.dealId)
        .eq("user_id", userId)
        .maybeSingle();
      if (dealRes.error) throw new Error(dealRes.error.message);
      if (!dealRes.data) throw new CrmPhase3Error("Сделка не найдена.", 404);
      newDealId = patch.dealId;
      row.deal_id = patch.dealId;
      if (patch.contactId === undefined) {
        row.contact_id = strOrNull((dealRes.data as Record<string, unknown>).contact_id);
      }
    } else if (patch.dealId === null || patch.dealId === "") {
      newDealId = null;
      row.deal_id = null;
      if (patch.contactId === undefined) {
        row.contact_id = null;
      }
    } else {
      throw new CrmPhase3Error("Сделка не найдена.", 404);
    }
  }
  if (patch.contactId !== undefined) {
    row.contact_id = patch.contactId && isCrmUuid(patch.contactId) ? patch.contactId : null;
  }

  const upd = await supabase
    .from("crm_tasks")
    .update(row)
    .eq("id", taskId)
    .eq("user_id", userId)
    .select(
      "id, user_id, deal_id, contact_id, assignee_id, assignee_name, type, title, description, due_at, completed_at, result_note, created_by, created_at, updated_at",
    )
    .maybeSingle();
  if (upd.error) throwPhase3DbError(upd.error.message);
  if (!upd.data) return null;

  const syncTargets = new Set<string>();
  if (oldDealId) syncTargets.add(oldDealId);
  if (newDealId) syncTargets.add(newDealId);
  if (syncTargets.size > 0) {
    await Promise.all(
      [...syncTargets].map((id) => syncDealNextTaskAtCore(supabase, userId, id)),
    );
  }

  const hydrated = await hydrateTaskRelations(supabase, userId, [
    upd.data as Record<string, unknown>,
  ]);
  return hydrated[0]!;
}

export async function deleteTaskCore(
  supabase: SupabaseClient,
  userId: string,
  taskId: string,
): Promise<boolean> {
  if (!isCrmUuid(taskId)) return false;

  const del = await supabase
    .from("crm_tasks")
    .delete()
    .eq("id", taskId)
    .eq("user_id", userId)
    .select("id, deal_id")
    .maybeSingle();

  if (del.error) throwPhase3DbError(del.error.message);
  if (!del.data) return false;

  const dealId = strOrNull((del.data as Record<string, unknown>).deal_id);
  if (dealId) await syncDealNextTaskAtCore(supabase, userId, dealId);
  return true;
}

export async function completeTaskCore(
  supabase: SupabaseClient,
  userId: string,
  taskId: string,
  input: {
    resultNote?: string | null;
    authorId?: string | null;
    authorName?: string | null;
    nextTask?: {
      type?: CrmTaskType;
      title: string;
      dueAt: string;
      assigneeId?: string | null;
      assigneeName?: string | null;
    } | null;
  },
): Promise<{ task: CrmTask; nextTask: CrmTask | null; nextTaskAt: string | null }> {
  if (!isCrmUuid(taskId)) throw new CrmPhase3Error("Задача не найдена.", 404);

  const existing = await supabase
    .from("crm_tasks")
    .select(
      "id, user_id, deal_id, contact_id, assignee_id, assignee_name, type, title, completed_at",
    )
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();

  if (existing.error) throwPhase3DbError(existing.error.message);
  if (!existing.data) throw new CrmPhase3Error("Задача не найдена.", 404);

  const existingRow = existing.data as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const resultNote = strOrNull(input.resultNote)?.slice(0, 2000) ?? null;

  const upd = await supabase
    .from("crm_tasks")
    .update({
      completed_at: nowIso,
      result_note: resultNote,
      updated_at: nowIso,
    })
    .eq("id", taskId)
    .eq("user_id", userId)
    .select(
      "id, user_id, deal_id, contact_id, assignee_id, assignee_name, type, title, description, due_at, completed_at, result_note, created_by, created_at, updated_at",
    )
    .single();

  if (upd.error) throwPhase3DbError(upd.error.message);

  const dealId = strOrNull(existingRow.deal_id);
  const contactId = strOrNull(existingRow.contact_id);
  const taskTitle = str(existingRow.title) || "Задача";

  if (dealId) {
    await recordDealActivityCore(supabase, {
      userId,
      dealId,
      contactId,
      type: "task_done",
      body: resultNote ? `Выполнено «${taskTitle}»: ${resultNote}` : `Выполнено: ${taskTitle}`,
      metadata: {
        taskId,
        taskTitle,
        taskType: str(existingRow.type),
        resultNote,
      },
      authorId: input.authorId ?? null,
      authorName: input.authorName ?? strOrNull(existingRow.assignee_name),
      createdAt: nowIso,
    });
  }

  let createdNext: CrmTask | null = null;
  if (input.nextTask && str(input.nextTask.title)) {
    createdNext = await createTaskCore(supabase, userId, {
      dealId,
      contactId,
      assigneeId: input.nextTask.assigneeId ?? strOrNull(existingRow.assignee_id),
      assigneeName: input.nextTask.assigneeName ?? strOrNull(existingRow.assignee_name),
      type: input.nextTask.type ?? "follow_up",
      title: input.nextTask.title,
      dueAt: input.nextTask.dueAt,
      createdBy: input.authorId ?? null,
      authorName: input.authorName ?? null,
    });
  }

  const nextTaskAt = dealId ? await syncDealNextTaskAtCore(supabase, userId, dealId) : null;
  const hydrated = await hydrateTaskRelations(supabase, userId, [
    upd.data as Record<string, unknown>,
  ]);

  return {
    task: hydrated[0]!,
    nextTask: createdNext,
    nextTaskAt,
  };
}

// ---------------------------------------------------------------------------
// Contacts 2.0: Duplicates & Merge
// ---------------------------------------------------------------------------

export async function findContactDuplicatesCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmDuplicateGroup[]> {
  const hasAddressSelect =
    "id, user_id, name, phone, phone_normalized, email, email_normalized, company, address, telegram_handle, instagram_handle, tags, custom_fields, created_at, updated_at";
  const legacySelect =
    "id, user_id, name, phone, phone_normalized, email, email_normalized, company, telegram_handle, instagram_handle, tags, custom_fields, created_at, updated_at";

  type DbResult = { data: unknown; error: { message: string } | null };
  let res: DbResult = await supabase
    .from("crm_contacts")
    .select(hasAddressSelect)
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1500);

  if (res.error && /\baddress\b/i.test(res.error.message)) {
    res = await supabase
      .from("crm_contacts")
      .select(legacySelect)
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1500);
  }

  if (res.error) throw new Error(res.error.message);

  const rawContacts = (res.data ?? []) as Array<Record<string, unknown>>;
  if (rawContacts.length < 2) return [];

  const dealsRes = await supabase
    .from("crm_deals")
    .select("contact_id, amount, currency")
    .eq("user_id", userId)
    .not("contact_id", "is", null)
    .limit(5000);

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

  const enriched: CrmContactWithStats[] = rawContacts.map((row) => {
    const id = str(row.id);
    const stat = statsMap.get(id) ?? { count: 0, total: 0, byCurrency: {} };
    return {
      id,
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
      dealsCount: stat.count,
      totalAmount: stat.total,
      totalByCurrency: stat.byCurrency,
    };
  });

  return groupDuplicateContacts(enriched);
}

export async function mergeContactsCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    primaryContactId: string;
    duplicateContactIds: string[];
  },
): Promise<CrmMergeContactsResult> {
  if (!isCrmUuid(input.primaryContactId)) {
    throw new CrmPhase3Error("Укажите корректный главный контакт.");
  }

  const uniqueDuplicates = [...new Set(input.duplicateContactIds)].filter((id) =>
    isCrmUuid(id),
  );
  if (uniqueDuplicates.length === 0) {
    throw new CrmPhase3Error("Выберите хотя бы один дубликат для объединения.");
  }
  if (uniqueDuplicates.includes(input.primaryContactId)) {
    throw new CrmPhase3Error("Главный контакт не может входить в список удаляемых дублей.");
  }

  const allIds = [input.primaryContactId, ...uniqueDuplicates];
  const selectWithAddress =
    "id, user_id, name, phone, phone_normalized, email, email_normalized, company, address, telegram_handle, instagram_handle, tags, custom_fields, created_at, updated_at";
  const selectLegacy =
    "id, user_id, name, phone, phone_normalized, email, email_normalized, company, telegram_handle, instagram_handle, tags, custom_fields, created_at, updated_at";

  type DbResult = { data: unknown; error: { message: string } | null };
  let hasAddressCol = true;
  let res: DbResult = await supabase
    .from("crm_contacts")
    .select(selectWithAddress)
    .eq("user_id", userId)
    .in("id", allIds);

  if (res.error && /\baddress\b/i.test(res.error.message)) {
    hasAddressCol = false;
    res = await supabase
      .from("crm_contacts")
      .select(selectLegacy)
      .eq("user_id", userId)
      .in("id", allIds);
  }

  if (res.error) throw new Error(res.error.message);
  const rows = (res.data ?? []) as Array<Record<string, unknown>>;
  if (rows.length !== allIds.length) {
    throw new CrmPhase3Error("Один или несколько контактов не найдены.", 404);
  }

  const primary = rows.find((r) => str(r.id) === input.primaryContactId)!;
  const duplicates = rows.filter((r) => str(r.id) !== input.primaryContactId);

  let name = str(primary.name);
  let phone = strOrNull(primary.phone);
  let email = strOrNull(primary.email);
  let company = strOrNull(primary.company);
  let address = strOrNull(primary.address);
  let telegramHandle = strOrNull(primary.telegram_handle);
  let instagramHandle = strOrNull(primary.instagram_handle);
  const mergedTags = new Set<string>(normalizeTags(primary.tags));
  const mergedCustomFields: Record<string, unknown> = {};

  // Fill custom fields from duplicates first, then overwrite with primary (primary priority)
  for (const dup of duplicates) {
    if (!name && str(dup.name)) name = str(dup.name);
    if (!phone && strOrNull(dup.phone)) phone = strOrNull(dup.phone);
    if (!email && strOrNull(dup.email)) email = strOrNull(dup.email);
    if (!company && strOrNull(dup.company)) company = strOrNull(dup.company);
    if (!address && strOrNull(dup.address)) address = strOrNull(dup.address);
    if (!telegramHandle && strOrNull(dup.telegram_handle)) {
      telegramHandle = strOrNull(dup.telegram_handle);
    }
    if (!instagramHandle && strOrNull(dup.instagram_handle)) {
      instagramHandle = strOrNull(dup.instagram_handle);
    }
    for (const t of normalizeTags(dup.tags)) mergedTags.add(t);
    for (const [k, v] of Object.entries(asRecord(dup.custom_fields))) {
      if (v !== null && v !== undefined && v !== "") mergedCustomFields[k] = v;
    }
  }
  for (const [k, v] of Object.entries(asRecord(primary.custom_fields))) {
    if (v !== null && v !== undefined && v !== "") mergedCustomFields[k] = v;
  }

  const nowIso = new Date().toISOString();
  const basePatch: Record<string, unknown> = {
    name: name || phone || email || company || "Без имени",
    phone,
    phone_normalized: normalizePhone(phone),
    email,
    email_normalized: normalizeEmail(email),
    company,
    telegram_handle: normalizeHandle(telegramHandle),
    instagram_handle: normalizeHandle(instagramHandle),
    tags: [...mergedTags].slice(0, 20),
    custom_fields: mergedCustomFields,
    updated_at: nowIso,
  };

  let updatePrimary: DbResult = await supabase
    .from("crm_contacts")
    .update(hasAddressCol ? { ...basePatch, address } : basePatch)
    .eq("id", input.primaryContactId)
    .eq("user_id", userId)
    .select(hasAddressCol ? selectWithAddress : selectLegacy)
    .single();

  if (updatePrimary.error && hasAddressCol && /\baddress\b/i.test(updatePrimary.error.message)) {
    updatePrimary = await supabase
      .from("crm_contacts")
      .update(basePatch)
      .eq("id", input.primaryContactId)
      .eq("user_id", userId)
      .select(selectLegacy)
      .single();
  }

  if (updatePrimary.error) throw new Error(updatePrimary.error.message);

  // Move references in crm_deals, crm_tasks, crm_activities
  const [dealsMoved, tasksMoved, activitiesMoved] = await Promise.all([
    supabase
      .from("crm_deals")
      .update({ contact_id: input.primaryContactId, updated_at: nowIso })
      .eq("user_id", userId)
      .in("contact_id", uniqueDuplicates)
      .select("id"),
    supabase
      .from("crm_tasks")
      .update({ contact_id: input.primaryContactId, updated_at: nowIso })
      .eq("user_id", userId)
      .in("contact_id", uniqueDuplicates)
      .select("id"),
    supabase
      .from("crm_activities")
      .update({ contact_id: input.primaryContactId })
      .eq("user_id", userId)
      .in("contact_id", uniqueDuplicates)
      .select("id"),
  ]);

  const delRes = await supabase
    .from("crm_contacts")
    .delete()
    .eq("user_id", userId)
    .in("id", uniqueDuplicates)
    .select("id");

  if (delRes.error) throw new Error(delRes.error.message);

  const dealStatsRes = await supabase
    .from("crm_deals")
    .select("amount, currency")
    .eq("user_id", userId)
    .eq("contact_id", input.primaryContactId);

  const dealAmounts = (dealStatsRes.data ?? []) as Array<Record<string, unknown>>;
  let totalAmount = 0;
  let totalByCurrency: Record<string, number> = {};
  for (const item of dealAmounts) {
    const amount = normalizeAmount(item.amount);
    const currency = normalizeCurrency(item.currency, "USD");
    totalAmount = Math.round((totalAmount + amount) * 100) / 100;
    totalByCurrency = applyCurrencyAmountDelta(totalByCurrency, currency, amount);
  }

  const pRow = updatePrimary.data as Record<string, unknown>;
  const primaryContact: CrmContactWithStats = {
    id: str(pRow.id),
    userId: str(pRow.user_id),
    name: str(pRow.name),
    phone: strOrNull(pRow.phone),
    phoneNormalized: strOrNull(pRow.phone_normalized),
    email: strOrNull(pRow.email),
    emailNormalized: strOrNull(pRow.email_normalized),
    company: strOrNull(pRow.company),
    address: strOrNull(pRow.address),
    telegramHandle: strOrNull(pRow.telegram_handle),
    instagramHandle: strOrNull(pRow.instagram_handle),
    tags: normalizeTags(pRow.tags),
    customFields: asRecord(pRow.custom_fields),
    createdAt: str(pRow.created_at),
    updatedAt: str(pRow.updated_at) || str(pRow.created_at),
    dealsCount: dealAmounts.length,
    totalAmount,
    totalByCurrency,
  };

  return {
    primaryContact,
    movedDeals: (dealsMoved.data ?? []).length,
    movedTasks: tasksMoved.error ? 0 : (tasksMoved.data ?? []).length,
    movedActivities: activitiesMoved.error ? 0 : (activitiesMoved.data ?? []).length,
    deletedCount: (delRes.data ?? []).length,
  };
}

// ---------------------------------------------------------------------------
// Team & Round-Robin
// ---------------------------------------------------------------------------

function normalizeRoundRobinMembers(raw: unknown): CrmRoundRobinMember[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: CrmRoundRobinMember[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    const userId = str(rec.userId);
    if (!isCrmUuid(userId) || seen.has(userId)) continue;
    seen.add(userId);
    result.push({
      userId,
      name: str(rec.name).slice(0, 120) || str(rec.email) || "Менеджер",
      email: str(rec.email).slice(0, 160),
      active: rec.active !== false,
    });
  }
  return result;
}

export function isMissingTeamSettingsCurrencyColumnError(
  message: string | null | undefined,
): boolean {
  if (!message) return false;
  return (
    /\bdefault_currency\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

const TEAM_SETTINGS_SELECT_FULL =
  "user_id, round_robin_enabled, round_robin_members, round_robin_cursor, default_currency, updated_at";
const TEAM_SETTINGS_SELECT_LEGACY =
  "user_id, round_robin_enabled, round_robin_members, round_robin_cursor, updated_at";

export async function readTeamSettingsCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmTeamSettings> {
  let res = await supabase
    .from("crm_team_settings")
    .select(TEAM_SETTINGS_SELECT_FULL)
    .eq("user_id", userId)
    .maybeSingle();

  if (res.error && isMissingTeamSettingsCurrencyColumnError(res.error.message)) {
    res = (await supabase
      .from("crm_team_settings")
      .select(TEAM_SETTINGS_SELECT_LEGACY)
      .eq("user_id", userId)
      .maybeSingle()) as unknown as typeof res;
  }

  if (res.error) {
    if (isCrmPhase3TableMissingError(res.error.message)) {
      return {
        userId,
        roundRobinEnabled: false,
        roundRobinMembers: [],
        roundRobinCursor: 0,
        defaultCurrency: "USD",
        updatedAt: new Date().toISOString(),
      };
    }
    throw new Error(res.error.message);
  }

  if (!res.data) {
    return {
      userId,
      roundRobinEnabled: false,
      roundRobinMembers: [],
      roundRobinCursor: 0,
      defaultCurrency: "USD",
      updatedAt: new Date().toISOString(),
    };
  }

  const row = res.data as unknown as Record<string, unknown>;
  return {
    userId,
    roundRobinEnabled: row.round_robin_enabled === true,
    roundRobinMembers: normalizeRoundRobinMembers(row.round_robin_members),
    roundRobinCursor:
      typeof row.round_robin_cursor === "number" ? row.round_robin_cursor : 0,
    defaultCurrency: normalizeDefaultCurrency(row.default_currency, "USD"),
    updatedAt: str(row.updated_at) || new Date().toISOString(),
  };
}

export async function readCrmDefaultCurrencyCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<string> {
  try {
    const settings = await readTeamSettingsCore(supabase, userId);
    return normalizeDefaultCurrency(settings.defaultCurrency, "USD");
  } catch {
    return "USD";
  }
}

export async function updateTeamSettingsCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    roundRobinEnabled?: boolean;
    roundRobinMembers?: CrmRoundRobinMember[];
    defaultCurrency?: string;
  },
): Promise<CrmTeamSettings> {
  const current = await readTeamSettingsCore(supabase, userId);
  const nextEnabled =
    input.roundRobinEnabled !== undefined ? input.roundRobinEnabled : current.roundRobinEnabled;
  const nextMembers =
    input.roundRobinMembers !== undefined
      ? normalizeRoundRobinMembers(input.roundRobinMembers)
      : current.roundRobinMembers;
  const nextDefaultCurrency =
    input.defaultCurrency !== undefined
      ? normalizeDefaultCurrency(input.defaultCurrency, current.defaultCurrency || "USD")
      : current.defaultCurrency || "USD";

  const nowIso = new Date().toISOString();
  const basePayload = {
    user_id: userId,
    round_robin_enabled: nextEnabled,
    round_robin_members: nextMembers,
    round_robin_cursor: current.roundRobinCursor,
    updated_at: nowIso,
  };
  let res = await supabase
    .from("crm_team_settings")
    .upsert(
      { ...basePayload, default_currency: nextDefaultCurrency },
      { onConflict: "user_id" },
    )
    .select(TEAM_SETTINGS_SELECT_FULL)
    .single();

  if (res.error && isMissingTeamSettingsCurrencyColumnError(res.error.message)) {
    if (
      input.defaultCurrency !== undefined &&
      input.roundRobinEnabled === undefined &&
      input.roundRobinMembers === undefined
    ) {
      throw new CrmPhase3Error(
        "Выполните SQL-миграцию 20261252_crm_default_currency_setting.sql в Supabase для сохранения валюты по умолчанию.",
        503,
        "CURRENCY_MIGRATION_REQUIRED",
      );
    }
    res = (await supabase
      .from("crm_team_settings")
      .upsert(basePayload, { onConflict: "user_id" })
      .select(TEAM_SETTINGS_SELECT_LEGACY)
      .single()) as unknown as typeof res;
  }

  if (res.error) throwPhase3DbError(res.error.message);
  const row = res.data as unknown as Record<string, unknown>;
  return {
    userId,
    roundRobinEnabled: row.round_robin_enabled === true,
    roundRobinMembers: normalizeRoundRobinMembers(row.round_robin_members),
    roundRobinCursor:
      typeof row.round_robin_cursor === "number" ? row.round_robin_cursor : 0,
    defaultCurrency: normalizeDefaultCurrency(row.default_currency, "USD"),
    updatedAt: str(row.updated_at) || nowIso,
  };
}

export async function assignNextRoundRobinOwnerCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ ownerId: string; ownerName: string } | null> {
  try {
    const settings = await readTeamSettingsCore(supabase, userId);
    if (!settings.roundRobinEnabled || settings.roundRobinMembers.length === 0) {
      return null;
    }

    const { member, nextCursor } = pickNextRoundRobinMember(
      settings.roundRobinMembers,
      settings.roundRobinCursor,
    );
    if (!member) return null;

    await supabase
      .from("crm_team_settings")
      .update({
        round_robin_cursor: nextCursor,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId);

    return {
      ownerId: member.userId,
      ownerName: member.name,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Custom Field Definitions
// ---------------------------------------------------------------------------

function mapFieldDefinitionRow(row: Record<string, unknown>): CrmFieldDefinition {
  const entityRaw = str(row.entity_type);
  const entityType: CrmFieldEntityType = CRM_FIELD_ENTITY_TYPES.includes(
    entityRaw as CrmFieldEntityType,
  )
    ? (entityRaw as CrmFieldEntityType)
    : "deal";

  const typeRaw = str(row.field_type);
  const fieldType: CrmFieldType = CRM_FIELD_TYPES.includes(typeRaw as CrmFieldType)
    ? (typeRaw as CrmFieldType)
    : "text";

  const options = Array.isArray(row.options)
    ? row.options.filter((v): v is string => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim())
    : [];

  return {
    id: str(row.id),
    userId: str(row.user_id),
    entityType,
    fieldKey: str(row.field_key),
    label: str(row.label),
    fieldType,
    options,
    position: typeof row.position === "number" ? row.position : Number(row.position) || 0,
    isRequired: row.is_required === true,
    createdAt: str(row.created_at),
  };
}

export async function listFieldDefinitionsCore(
  supabase: SupabaseClient,
  userId: string,
  entityType?: CrmFieldEntityType | "all" | null,
): Promise<CrmFieldDefinition[]> {
  let query = supabase
    .from("crm_field_definitions")
    .select("id, user_id, entity_type, field_key, label, field_type, options, position, is_required, created_at")
    .eq("user_id", userId);

  if (entityType && entityType !== "all" && CRM_FIELD_ENTITY_TYPES.includes(entityType)) {
    query = query.eq("entity_type", entityType);
  }

  const res = await query
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (res.error) {
    if (isCrmPhase3TableMissingError(res.error.message)) return [];
    throw new Error(res.error.message);
  }

  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapFieldDefinitionRow);
}

export async function createFieldDefinitionCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    entityType: CrmFieldEntityType;
    label: string;
    fieldKey?: string;
    fieldType: CrmFieldType;
    options?: string[];
    isRequired?: boolean;
  },
): Promise<CrmFieldDefinition> {
  if (!CRM_FIELD_ENTITY_TYPES.includes(input.entityType)) {
    throw new CrmPhase3Error("Укажите тип сущности: deal или contact.");
  }
  if (!CRM_FIELD_TYPES.includes(input.fieldType)) {
    throw new CrmPhase3Error("Неподдерживаемый тип кастомного поля.");
  }

  const label = str(input.label).slice(0, 80);
  if (!label) throw new CrmPhase3Error("Укажите название поля.");

  const existing = await listFieldDefinitionsCore(supabase, userId, input.entityType);
  let fieldKey = slugifyFieldKey(input.fieldKey?.trim() || label);
  if (existing.some((f) => f.fieldKey === fieldKey)) {
    fieldKey = `${fieldKey}_${existing.length + 1}`.slice(0, 56);
  }

  const options =
    input.fieldType === "select"
      ? [...new Set((input.options ?? []).map((o) => o.trim()).filter(Boolean))].slice(0, 30)
      : [];

  const position = existing.reduce((max, item) => Math.max(max, item.position + 1), 0);

  const res = await supabase
    .from("crm_field_definitions")
    .insert({
      user_id: userId,
      entity_type: input.entityType,
      field_key: fieldKey,
      label,
      field_type: input.fieldType,
      options,
      position,
      is_required: input.isRequired === true,
    })
    .select("id, user_id, entity_type, field_key, label, field_type, options, position, is_required, created_at")
    .single();

  if (res.error) throwPhase3DbError(res.error.message);
  return mapFieldDefinitionRow(res.data as Record<string, unknown>);
}

export async function updateFieldDefinitionCore(
  supabase: SupabaseClient,
  userId: string,
  fieldId: string,
  patch: {
    label?: string;
    options?: string[];
    position?: number;
    isRequired?: boolean;
  },
): Promise<CrmFieldDefinition | null> {
  if (!isCrmUuid(fieldId)) return null;

  const row: Record<string, unknown> = {};
  if (patch.label !== undefined) {
    const clean = str(patch.label).slice(0, 80);
    if (!clean) throw new CrmPhase3Error("Название поля не может быть пустым.");
    row.label = clean;
  }
  if (patch.options !== undefined) {
    row.options = [...new Set(patch.options.map((o) => o.trim()).filter(Boolean))].slice(0, 30);
  }
  if (patch.position !== undefined && Number.isFinite(patch.position)) {
    row.position = Math.max(0, Math.floor(patch.position));
  }
  if (patch.isRequired !== undefined) row.is_required = patch.isRequired === true;

  const res = await supabase
    .from("crm_field_definitions")
    .update(row)
    .eq("id", fieldId)
    .eq("user_id", userId)
    .select("id, user_id, entity_type, field_key, label, field_type, options, position, is_required, created_at")
    .maybeSingle();

  if (res.error) throwPhase3DbError(res.error.message);
  return res.data ? mapFieldDefinitionRow(res.data as Record<string, unknown>) : null;
}

export async function deleteFieldDefinitionCore(
  supabase: SupabaseClient,
  userId: string,
  fieldId: string,
): Promise<boolean> {
  if (!isCrmUuid(fieldId)) return false;

  const res = await supabase
    .from("crm_field_definitions")
    .delete()
    .eq("id", fieldId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (res.error) throwPhase3DbError(res.error.message);
  return Boolean(res.data);
}
