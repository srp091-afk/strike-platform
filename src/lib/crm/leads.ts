import { getLockedSiteSubmissionIds, maskLockedCrmLead } from "@/lib/billing/sites-entitlements";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const CRM_STATUSES = ["new", "in_progress", "qualified", "won", "lost"] as const;

export type CrmStatus = (typeof CRM_STATUSES)[number];

export type CrmAnswer = {
  questionId: string;
  questionTitle: string;
  answerText: string;
  answerValue?: string | number | null;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
};

export type CrmLead = {
  id: string;
  siteId: string | null;
  sourceType: string;
  sourceTitle: string;
  name: string;
  phone: string;
  email: string;
  messenger: string;
  answers: CrmAnswer[];
  bonusTitle: string;
  resultText: string;
  utm: Record<string, string>;
  pageUrl: string;
  status: CrmStatus;
  dealAmount: number | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  isLockedByPlan?: boolean;
};

const SELECT = "id, site_id, source_type, source_title, contact_name, contact_phone, contact_email, preferred_messenger, answers, calculated_result, utm_params, bonus_title, page_url, status, deal_amount, notes, created_at, updated_at";

/** Время создания новых заявок/сделок. Сайдбар сам отсекает уже просмотренные. */
export async function listNewCrmCreatedAt(userId: string) {
  const admin = createSupabaseAdminClient();
  const [legacyRes, defaultPipelineRes] = await Promise.all([
    admin
      .from("site_submissions")
      .select("id, created_at")
      .eq("user_id", userId)
      .eq("status", "new")
      .order("created_at", { ascending: false })
      .limit(500),
    admin
      .from("crm_pipelines")
      .select("id")
      .eq("user_id", userId)
      .order("is_default", { ascending: false })
      .order("position", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  const legacyRows = (legacyRes.error ? [] : (legacyRes.data ?? [])) as Array<{
    id?: unknown;
    created_at?: unknown;
  }>;

  if (defaultPipelineRes.error || !defaultPipelineRes.data?.id) {
    return legacyRows
      .map((row) => (typeof row.created_at === "string" ? row.created_at : ""))
      .filter(Boolean);
  }

  const pipelineId = String(defaultPipelineRes.data.id);
  const firstStageRes = await admin
    .from("crm_stages")
    .select("id")
    .eq("user_id", userId)
    .eq("pipeline_id", pipelineId)
    .eq("stage_type", "active")
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (firstStageRes.error || !firstStageRes.data?.id) {
    return legacyRows
      .map((row) => (typeof row.created_at === "string" ? row.created_at : ""))
      .filter(Boolean);
  }

  const [dealsRes, linkedRes] = await Promise.all([
    admin
      .from("crm_deals")
      .select("created_at, legacy_lead_id")
      .eq("user_id", userId)
      .eq("stage_id", String(firstStageRes.data.id))
      .order("created_at", { ascending: false })
      .limit(500),
    admin
      .from("crm_deals")
      .select("legacy_lead_id")
      .eq("user_id", userId)
      .not("legacy_lead_id", "is", null)
      .limit(1000),
  ]);

  if (dealsRes.error) {
    return legacyRows
      .map((row) => (typeof row.created_at === "string" ? row.created_at : ""))
      .filter(Boolean);
  }

  const linkedIds = new Set(
    ((linkedRes.data ?? []) as Array<{ legacy_lead_id?: unknown }>)
      .map((row) => (typeof row.legacy_lead_id === "string" ? row.legacy_lead_id : ""))
      .filter(Boolean),
  );

  const times: string[] = [];
  for (const row of (dealsRes.data ?? []) as Array<{ created_at?: unknown }>) {
    if (typeof row.created_at === "string" && row.created_at) times.push(row.created_at);
  }
  for (const row of legacyRows) {
    const id = typeof row.id === "string" ? row.id : "";
    if (id && linkedIds.has(id)) continue;
    if (typeof row.created_at === "string" && row.created_at) times.push(row.created_at);
  }
  return times;
}

export async function listCrmLeads(userId: string, filters: { siteId?: string; from?: string }) {
  const admin = createSupabaseAdminClient();
  const lockedIds = await getLockedSiteSubmissionIds(admin, userId);
  let query = admin.from("site_submissions").select(SELECT).eq("user_id", userId).order("created_at", { ascending: false }).limit(1000);
  if (filters.siteId) query = query.eq("site_id", filters.siteId);
  if (filters.from) query = query.gte("created_at", filters.from);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => maskLockedCrmLead(readLead(row), lockedIds));
}

export async function updateCrmLead(userId: string, id: string, patch: Partial<Pick<CrmLead, "status" | "notes" | "dealAmount" | "name" | "phone" | "email" | "messenger">>) {
  const admin = createSupabaseAdminClient();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status) row.status = patch.status;
  if (patch.notes !== undefined) row.notes = patch.notes.trim() || null;
  if (patch.dealAmount !== undefined) row.deal_amount = patch.dealAmount;
  if (patch.name !== undefined) row.contact_name = patch.name.trim() || null;
  if (patch.phone !== undefined) row.contact_phone = patch.phone.trim() || null;
  if (patch.email !== undefined) row.contact_email = patch.email.trim() || null;
  if (patch.messenger !== undefined) row.preferred_messenger = patch.messenger.trim() || null;
  const { data, error } = await admin.from("site_submissions").update(row).eq("id", id).eq("user_id", userId).select(SELECT).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? readLead(data) : null;
}

export async function deleteCrmLead(userId: string, id: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from("site_submissions").delete().eq("id", id).eq("user_id", userId).select("id, site_id").maybeSingle();
  if (error) throw new Error(error.message);
  const siteId = typeof data?.site_id === "string" ? data.site_id : "";
  if (siteId) {
    const count = await admin.from("site_submissions").select("id", { count: "exact", head: true }).eq("site_id", siteId);
    await admin.from("landings").update({ leads_count: count.count ?? 0 }).eq("id", siteId);
  }
  return Boolean(data);
}

export function normalizeAnswers(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 40).map((item) => {
    const row = record(item);
    const questionId = text(row.questionId || row.stepId).slice(0, 80);
    const questionTitle = text(row.questionTitle || row.question).slice(0, 240);
    const answerText = text(row.answerText || row.answer).slice(0, 2000);
    const fileUrl = text(row.fileUrl).slice(0, 500);
    const fileName = text(row.fileName).slice(0, 180);
    const fileSize = numberOrNull(row.fileSize);
    const optionIds = Array.isArray(row.optionIds) ? row.optionIds.filter((id): id is string => typeof id === "string").slice(0, 20) : [];
    const rawValue = row.answerValue ?? row.value;
    const answerValue = typeof rawValue === "number" || typeof rawValue === "string" ? rawValue : null;
    return {
      questionId,
      questionTitle,
      answerText,
      stepId: questionId,
      question: questionTitle,
      answer: answerText,
      ...(optionIds.length > 0 ? { optionIds } : {}),
      ...(answerValue !== null && answerValue !== "" ? { answerValue, value: answerValue } : {}),
      ...(fileUrl ? { fileUrl, fileName, ...(fileSize !== null ? { fileSize } : {}) } : {}),
    };
  }).filter((item) => item.questionTitle || item.answerText || item.fileUrl);
}

function readLead(row: Record<string, unknown>): CrmLead {
  const status = text(row.status);
  const amount = numberOrNull(row.deal_amount);
  return {
    id: text(row.id),
    siteId: text(row.site_id) || null,
    sourceType: text(row.source_type) || "site",
    sourceTitle: text(row.source_title) || "Сайт",
    name: text(row.contact_name),
    phone: text(row.contact_phone),
    email: text(row.contact_email),
    messenger: text(row.preferred_messenger),
    answers: normalizeAnswers(row.answers).map(({ questionId, questionTitle, answerText, answerValue, fileUrl, fileName, fileSize }) => ({
      questionId,
      questionTitle,
      answerText,
      ...(answerValue !== undefined ? { answerValue } : {}),
      ...(fileUrl ? { fileUrl, fileName, ...(typeof fileSize === "number" ? { fileSize } : {}) } : {}),
    })),
    bonusTitle: text(row.bonus_title),
    resultText: resultText(row.calculated_result),
    utm: utmOf(row.utm_params),
    pageUrl: text(row.page_url),
    status: CRM_STATUSES.includes(status as CrmStatus) ? (status as CrmStatus) : "new",
    dealAmount: amount,
    notes: text(row.notes),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at) || text(row.created_at),
  };
}

function resultText(value: unknown) {
  const row = record(value);
  return text(row.plainTextSummary || row.headline).slice(0, 1200);
}

function utmOf(value: unknown) {
  const row = record(value);
  const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
  return Object.fromEntries(keys.map((key) => [key, text(row[key]).slice(0, 120)]));
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberOrNull(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
