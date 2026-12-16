import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildContactsSearchOr,
  escapeCrmIlikeTerm,
  isCrmUuid,
  normalizeAmount,
} from "@/lib/crm/normalize";
import type {
  CrmActivityRecord,
  CrmActivityType,
  CrmAiSummarySections,
  CrmAttachment,
  CrmAuthor,
  CrmLinkedConversation,
  CrmTimelineCounts,
  CrmTimelineFilter,
  CrmTimelineItem,
  CrmTimelineResponse,
} from "@/lib/crm/timeline-types";
import { CRM_ACTIVITY_TYPES, CRM_TIMELINE_FILTERS } from "@/lib/crm/timeline-types";

export const CRM_ATTACHMENTS_BUCKET = "crm_attachments";
export const MAX_CRM_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_CRM_VOICE_NOTE_BYTES = 15 * 1024 * 1024;
export const DEFAULT_TIMELINE_LIMIT = 60;
export const MAX_TIMELINE_LIMIT = 150;

const BOT_CONTROL_MARKERS = new Set([
  "strike:bot:on",
  "strike:bot:off",
  "strike:bot:off:bot_detected",
]);

const ALLOWED_FILE_MIMES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
  "text/csv": "csv",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

const EXT_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

const ALLOWED_VOICE_MIMES: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

export class CrmTimelineError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CrmTimelineError";
    this.status = status;
    this.code = code;
  }
}

export function isCrmTimelineMissingError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_(activities|attachments)/i.test(message) &&
    /(does not exist|schema cache|Could not find the table)/i.test(message)
  );
}

function throwTimelineDbError(message: string): never {
  if (isCrmTimelineMissingError(message)) {
    throw new CrmTimelineError(
      "Таблицы таймлайна CRM ещё не созданы. Примените SQL-миграцию 20261221_crm_card_timeline_v2.sql в Supabase.",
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

export function parseTimelineFilter(raw: string | null | undefined): CrmTimelineFilter {
  const value = str(raw).toLowerCase();
  if (CRM_TIMELINE_FILTERS.includes(value as CrmTimelineFilter)) {
    return value as CrmTimelineFilter;
  }
  return "all";
}

export function parseTimelineLimit(raw: string | number | null | undefined): number {
  const num = typeof raw === "number" ? raw : raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_TIMELINE_LIMIT;
  return Math.min(MAX_TIMELINE_LIMIT, Math.floor(num));
}

export function validateCrmFileUpload(input: {
  name: string;
  size: number;
  mimeType: string;
}):
  | { ok: true; mimeType: string; ext: string; safeFileName: string }
  | { ok: false; error: string; status: number } {
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, error: "Файл пустой.", status: 400 };
  }
  if (input.size > MAX_CRM_FILE_BYTES) {
    return { ok: false, error: "Размер файла превышает лимит 20 МБ.", status: 413 };
  }

  const baseMime = input.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const rawName = input.name.trim() || "document";
  const extFromName = rawName.includes(".") ? rawName.split(".").pop()?.toLowerCase() ?? "" : "";

  let resolvedMime = ALLOWED_FILE_MIMES[baseMime] ? baseMime : "";
  if (!resolvedMime && EXT_TO_MIME[extFromName]) {
    resolvedMime = EXT_TO_MIME[extFromName]!;
  }

  const ext = resolvedMime ? ALLOWED_FILE_MIMES[resolvedMime] : undefined;
  if (!resolvedMime || !ext) {
    return {
      ok: false,
      error: "Неподдерживаемый формат файла. Разрешены PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT, CSV, PNG, JPG, WebP.",
      status: 415,
    };
  }

  const safeFileName = rawName.replace(/[\\/\0<>:"|?*]/g, "_").slice(0, 180) || `file.${ext}`;
  return { ok: true, mimeType: resolvedMime, ext, safeFileName };
}

export function validateCrmVoiceUpload(input: {
  size: number;
  mimeType: string;
}):
  | { ok: true; mimeType: string; ext: string }
  | { ok: false; error: string; status: number } {
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, error: "Аудиозапись пустая.", status: 400 };
  }
  if (input.size > MAX_CRM_VOICE_NOTE_BYTES) {
    return { ok: false, error: "Голосовая заметка превышает лимит 15 МБ.", status: 413 };
  }

  const baseMime = input.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = ALLOWED_VOICE_MIMES[baseMime];
  if (!ext) {
    return { ok: false, error: "Неподдерживаемый формат аудиозаписи.", status: 415 };
  }

  return { ok: true, mimeType: baseMime, ext };
}

export function parseAiSummaryOutput(raw: string): CrmAiSummarySections {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const need = str(parsed.need || parsed.whatClientWants);
      const objections = str(parsed.objections || parsed.risks);
      const agreements = str(parsed.agreements || parsed.decisions);
      const nextStep = str(parsed.nextStep || parsed.next_step);
      if (need || objections || agreements || nextStep) {
        return {
          need: need || "Недостаточно данных в контексте сделки.",
          objections: objections || "Явных возражений не зафиксировано.",
          agreements: agreements || "Договорённости пока не зафиксированы.",
          nextStep: nextStep || "Связаться с клиентом и уточнить детали запроса.",
        };
      }
    }
  } catch {
    // Fallback below
  }

  const plain = cleaned.slice(0, 800);
  return {
    need: plain || "Недостаточно данных для формирования сводки.",
    objections: "Явных возражений не зафиксировано.",
    agreements: "Договорённости пока не зафиксированы.",
    nextStep: "Проверить историю диалога и назначить следующий контакт.",
  };
}

export function buildAiSummaryContext(input: {
  dealTitle: string;
  stageName: string;
  amount: number;
  currency: string;
  contactName?: string | null;
  contactCompany?: string | null;
  sourceLabel?: string | null;
  notes?: string | null;
  answers?: Array<{ questionTitle: string; answerText: string }>;
  activities: CrmActivityRecord[];
  chatMessages: Array<{ role: string; body: string; createdAt: string }>;
}): string {
  const parts: string[] = [
    `Сделка: ${input.dealTitle}`,
    `Этап: ${input.stageName}`,
    `Бюджет: ${input.amount} ${input.currency}`,
    input.contactName ? `Клиент: ${input.contactName}` : "",
    input.contactCompany ? `Компания: ${input.contactCompany}` : "",
    input.sourceLabel ? `Источник: ${input.sourceLabel}` : "",
    input.notes ? `Заметка сделки: ${input.notes}` : "",
  ].filter(Boolean);

  if (input.answers && input.answers.length > 0) {
    parts.push(
      "Ответы формы/квиза:\n" +
        input.answers
          .slice(0, 15)
          .map((a) => `- ${a.questionTitle}: ${a.answerText}`)
          .join("\n"),
    );
  }

  const noteLines = input.activities
    .filter((a) => (a.type === "note_text" || a.type === "note_voice" || a.type === "call") && a.body)
    .slice(-15)
    .map((a) => `[${a.type}] ${a.body.slice(0, 500)}`);
  if (noteLines.length > 0) {
    parts.push("Заметки и звонки:\n" + noteLines.join("\n"));
  }

  const chatLines = input.chatMessages
    .slice(-25)
    .map((m) => `${m.role === "user" ? "Клиент" : "Менеджер/Бот"}: ${m.body.slice(0, 350)}`);
  if (chatLines.length > 0) {
    parts.push("Переписка:\n" + chatLines.join("\n"));
  }

  return parts.join("\n\n").slice(0, 10_000);
}

export type RawVoiceCallEntry = {
  sessionId: string;
  durationSec: number;
  recordingUrl: string | null;
  transcript: Array<{ role: "user" | "assistant"; text: string }>;
  createdAt: string;
  agentName: string | null;
};

export type RawTelephonyCallEntry = {
  id: string;
  activityId: string | null;
  externalCallId: string;
  direction: "inbound" | "outbound";
  status: string;
  phone: string | null;
  provider: string;
  durationSec: number;
  signedUrl: string | null;
  transcript: string | null;
  aiSummary: {
    summary: string;
    sentiment: "positive" | "neutral" | "negative";
    nextStep: string;
  } | null;
  startedAt: string;
  ownerName: string | null;
};

export function mergeAndFilterTimeline(input: {
  activities: CrmActivityRecord[];
  chatMessages: Array<{
    id: string;
    conversationId: string;
    provider: string;
    role: "user" | "assistant" | "system";
    body: string;
    createdAt: string;
  }>;
  voiceCalls: RawVoiceCallEntry[];
  telephonyCalls?: RawTelephonyCallEntry[];
  filter: CrmTimelineFilter;
  limit: number;
}): {
  items: CrmTimelineItem[];
  latestAiSummary: CrmTimelineResponse["latestAiSummary"];
  countsByFilter: CrmTimelineCounts;
} {
  let latestAiSummary: CrmTimelineResponse["latestAiSummary"] = null;
  const callSessionMap = new Map<string, RawVoiceCallEntry>(
    input.voiceCalls.map((vc) => [vc.sessionId, vc]),
  );
  const telByActivityId = new Map<string, RawTelephonyCallEntry>();
  const telByExternalId = new Map<string, RawTelephonyCallEntry>();
  for (const tc of input.telephonyCalls ?? []) {
    if (tc.activityId) telByActivityId.set(tc.activityId, tc);
    if (tc.externalCallId) telByExternalId.set(tc.externalCallId, tc);
  }
  const seenCallSessionIds = new Set<string>();
  const seenTelIds = new Set<string>();
  const allItems: CrmTimelineItem[] = [];

  for (const activity of input.activities) {
    if (activity.type === "ai_summary") {
      const rawSections = asRecord(activity.metadata.sections);
      const sections = parseAiSummaryOutput(JSON.stringify(rawSections));
      if (!latestAiSummary || activity.createdAt >= latestAiSummary.createdAt) {
        latestAiSummary = {
          id: activity.id,
          createdAt: activity.createdAt,
          authorName: activity.authorName,
          sections,
        };
      }
      continue;
    }

    if (activity.type === "call") {
      const sessionId = strOrNull(activity.metadata.voiceSessionId);
      const extCallId = strOrNull(activity.metadata.callId);
      const linkedCall = sessionId ? callSessionMap.get(sessionId) ?? null : null;
      const telCall =
        telByActivityId.get(activity.id) ??
        (extCallId ? telByExternalId.get(extCallId) : undefined) ??
        null;
      if (sessionId) seenCallSessionIds.add(sessionId);
      if (telCall) seenTelIds.add(telCall.id);

      const rawTranscript = Array.isArray(activity.metadata.transcript)
        ? (activity.metadata.transcript as Array<Record<string, unknown>>)
            .map((t) => ({
              role: (t.role === "user" ? "user" : "assistant") as "user" | "assistant",
              text: str(t.text),
            }))
            .filter((t) => t.text)
        : linkedCall?.transcript ?? [];

      const durationSec =
        typeof activity.metadata.durationSec === "number" && activity.metadata.durationSec > 0
          ? activity.metadata.durationSec
          : telCall?.durationSec ?? linkedCall?.durationSec ?? 0;

      const metaSummaryRaw = asRecord(activity.metadata.aiSummary);
      const metaAiSummary = str(metaSummaryRaw.summary)
        ? {
            summary: str(metaSummaryRaw.summary),
            sentiment:
              metaSummaryRaw.sentiment === "positive" || metaSummaryRaw.sentiment === "negative"
                ? (metaSummaryRaw.sentiment as "positive" | "negative")
                : ("neutral" as const),
            nextStep: str(metaSummaryRaw.nextStep),
          }
        : null;

      allItems.push({
        id: activity.id,
        kind: "call",
        sessionId,
        durationSec,
        recordingUrl:
          telCall?.signedUrl ??
          linkedCall?.recordingUrl ??
          strOrNull(activity.metadata.recordingUrl) ??
          null,
        transcript: rawTranscript,
        plainTranscript: telCall?.transcript ?? strOrNull(activity.metadata.plainTranscript),
        direction:
          telCall?.direction ??
          (activity.metadata.direction === "outbound"
            ? "outbound"
            : activity.metadata.direction === "inbound"
              ? "inbound"
              : null),
        status: telCall?.status ?? strOrNull(activity.metadata.status),
        phone: telCall?.phone ?? strOrNull(activity.metadata.phone),
        provider: telCall?.provider ?? strOrNull(activity.metadata.provider),
        aiSummary: telCall?.aiSummary ?? metaAiSummary,
        summary: activity.body,
        createdAt: activity.createdAt,
        authorName: activity.authorName ?? telCall?.ownerName ?? linkedCall?.agentName ?? null,
      });
      continue;
    }

    allItems.push({
      id: activity.id,
      kind: "activity",
      activityType: activity.type,
      body: activity.body,
      metadata: activity.metadata,
      authorId: activity.authorId,
      authorName: activity.authorName,
      createdAt: activity.createdAt,
      attachments: activity.attachments,
    });
  }

  for (const vc of input.voiceCalls) {
    if (seenCallSessionIds.has(vc.sessionId)) continue;
    allItems.push({
      id: `voice-session:${vc.sessionId}`,
      kind: "call",
      sessionId: vc.sessionId,
      durationSec: vc.durationSec,
      recordingUrl: vc.recordingUrl,
      transcript: vc.transcript,
      summary: "",
      createdAt: vc.createdAt,
      authorName: vc.agentName,
    });
  }

  for (const tc of input.telephonyCalls ?? []) {
    if (seenTelIds.has(tc.id)) continue;
    allItems.push({
      id: `tel-call:${tc.id}`,
      kind: "call",
      sessionId: null,
      durationSec: tc.durationSec,
      recordingUrl: tc.signedUrl,
      transcript: [],
      plainTranscript: tc.transcript,
      direction: tc.direction,
      status: tc.status,
      phone: tc.phone,
      provider: tc.provider,
      aiSummary: tc.aiSummary,
      summary: tc.direction === "outbound" ? "Исходящий звонок" : "Входящий звонок",
      createdAt: tc.startedAt,
      authorName: tc.ownerName,
    });
  }

  for (const msg of input.chatMessages) {
    allItems.push({
      id: `chat:${msg.id}`,
      kind: "chat_message",
      conversationId: msg.conversationId,
      provider: msg.provider,
      role: msg.role,
      body: msg.body,
      createdAt: msg.createdAt,
    });
  }

  allItems.sort((a, b) => {
    const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (Number.isFinite(diff) && diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  const matchesFilter = (item: CrmTimelineItem, filter: CrmTimelineFilter): boolean => {
    if (filter === "all") return true;
    if (filter === "chats") return item.kind === "chat_message";
    if (filter === "calls") return item.kind === "call";
    if (filter === "notes") {
      return (
        item.kind === "activity" &&
        (item.activityType === "note_text" || item.activityType === "note_voice")
      );
    }
    if (filter === "files") {
      return item.kind === "activity" && item.activityType === "file";
    }
    if (filter === "system") {
      return (
        item.kind === "activity" &&
        (item.activityType === "stage_change" ||
          item.activityType === "deal_created" ||
          item.activityType === "task_created" ||
          item.activityType === "task_done" ||
          item.activityType === "automation_notice")
      );
    }
    return true;
  };

  const countsByFilter: CrmTimelineCounts = {
    all: allItems.length,
    chats: allItems.filter((item) => matchesFilter(item, "chats")).length,
    calls: allItems.filter((item) => matchesFilter(item, "calls")).length,
    notes: allItems.filter((item) => matchesFilter(item, "notes")).length,
    files: allItems.filter((item) => matchesFilter(item, "files")).length,
    system: allItems.filter((item) => matchesFilter(item, "system")).length,
  };

  const filtered = allItems.filter((item) => matchesFilter(item, input.filter));
  const sliced = filtered.length > input.limit ? filtered.slice(-input.limit) : filtered;

  return {
    items: sliced,
    latestAiSummary,
    countsByFilter,
  };
}

// ---------------------------------------------------------------------------
// Safe activity logging helper (used by Phase 1 core.ts & Phase 2 actions)
// ---------------------------------------------------------------------------

export async function recordDealActivityCore(
  supabase: SupabaseClient,
  input: {
    userId: string;
    dealId: string;
    contactId?: string | null;
    type: CrmActivityType;
    body?: string;
    metadata?: Record<string, unknown>;
    authorId?: string | null;
    authorName?: string | null;
    createdAt?: string;
  },
): Promise<CrmActivityRecord | null> {
  if (!isCrmUuid(input.userId) || !isCrmUuid(input.dealId)) return null;
  if (!CRM_ACTIVITY_TYPES.includes(input.type)) return null;

  const nowIso = input.createdAt ?? new Date().toISOString();
  const res = await supabase
    .from("crm_activities")
    .insert({
      user_id: input.userId,
      deal_id: input.dealId,
      contact_id: input.contactId && isCrmUuid(input.contactId) ? input.contactId : null,
      type: input.type,
      body: (input.body ?? "").slice(0, 10_000),
      metadata: input.metadata ?? {},
      author_id: input.authorId && isCrmUuid(input.authorId) ? input.authorId : null,
      author_name: strOrNull(input.authorName)?.slice(0, 120) ?? null,
      created_at: nowIso,
    })
    .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
    .single();

  if (res.error) {
    if (isCrmTimelineMissingError(res.error.message)) return null;
    console.error("[crm-activity]", res.error.message);
    return null;
  }

  return mapActivityRow(res.data as Record<string, unknown>, []);
}

function mapAttachmentRow(
  row: Record<string, unknown>,
  signedUrl: string | null = null,
): CrmAttachment {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    dealId: str(row.deal_id),
    activityId: strOrNull(row.activity_id),
    fileName: str(row.file_name) || "Файл",
    mimeType: str(row.mime_type) || "application/octet-stream",
    sizeBytes: normalizeAmount(row.size_bytes),
    storagePath: str(row.storage_path),
    kind: row.kind === "voice_note" ? "voice_note" : "file",
    durationSec:
      typeof row.duration_sec === "number" && Number.isFinite(row.duration_sec)
        ? Math.max(0, Math.round(row.duration_sec))
        : null,
    transcript: strOrNull(row.transcript),
    signedUrl,
    createdAt: str(row.created_at),
  };
}

function mapActivityRow(
  row: Record<string, unknown>,
  attachments: CrmAttachment[],
): CrmActivityRecord {
  const rawType = str(row.type);
  const type: CrmActivityType = CRM_ACTIVITY_TYPES.includes(rawType as CrmActivityType)
    ? (rawType as CrmActivityType)
    : "note_text";
  return {
    id: str(row.id),
    userId: str(row.user_id),
    dealId: str(row.deal_id),
    contactId: strOrNull(row.contact_id),
    type,
    body: typeof row.body === "string" ? row.body : "",
    metadata: asRecord(row.metadata),
    authorId: strOrNull(row.author_id),
    authorName: strOrNull(row.author_name),
    createdAt: str(row.created_at),
    attachments,
  };
}

async function assertOwnedDeal(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
) {
  if (!isCrmUuid(dealId)) {
    throw new CrmTimelineError("Сделка не найдена.", 404);
  }
  const res = await supabase
    .from("crm_deals")
    .select(
      "id, user_id, stage_id, contact_id, legacy_lead_id, conversation_id, title, amount, currency, source_label, notes, answers, contact:crm_contacts(id, name, phone, phone_normalized, email, company, telegram_handle, instagram_handle)",
    )
    .eq("id", dealId)
    .eq("user_id", userId)
    .maybeSingle();

  if (res.error) throw new Error(res.error.message);
  if (!res.data) throw new CrmTimelineError("Сделка не найдена.", 404);
  return res.data as Record<string, unknown>;
}

function readConversationProvider(integrations: unknown): string {
  const rec = Array.isArray(integrations) ? integrations[0] : integrations;
  if (!rec || typeof rec !== "object") return "unknown";
  const provider = (rec as { provider?: unknown }).provider;
  return typeof provider === "string" && provider.trim() ? provider.trim() : "unknown";
}

function mapConversationRow(row: Record<string, unknown>): CrmLinkedConversation {
  return {
    id: str(row.id),
    agentId: strOrNull(row.agent_id),
    provider: readConversationProvider(row.integrations),
    contactName: str(row.contact_name),
    contactHandle: str(row.contact_handle),
    externalChatId: str(row.external_chat_id),
    lastMessageAt: strOrNull(row.last_message_at),
  };
}

async function loadConversationMessages(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
  provider: string,
) {
  const res = await supabase
    .from("messages")
    .select("id, role, content, created_at")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(120);

  if (res.error) return [];

  return ((res.data ?? []) as Array<Record<string, unknown>>)
    .reverse()
    .map((row) => ({
      id: str(row.id),
      conversationId,
      provider,
      role: (row.role === "assistant" || row.role === "system" ? row.role : "user") as
        | "user"
        | "assistant"
        | "system",
      body: typeof row.content === "string" ? row.content.replaceAll("\\n", "\n").trim() : "",
      createdAt: str(row.created_at),
    }))
    .filter((m) => m.body && !BOT_CONTROL_MARKERS.has(m.body));
}

async function findSuggestedConversation(
  supabase: SupabaseClient,
  userId: string,
  contact: Record<string, unknown> | null,
): Promise<CrmLinkedConversation | null> {
  if (!contact) return null;
  const phoneNorm = str(contact.phone_normalized);
  const tg = str(contact.telegram_handle).replace(/^@/, "");
  const ig = str(contact.instagram_handle).replace(/^@/, "");

  const clauses: string[] = [];
  if (phoneNorm.length >= 7) {
    const tail = escapeCrmIlikeTerm(phoneNorm.slice(-10));
    clauses.push(`contact_handle.ilike.%${tail}%`, `external_chat_id.ilike.%${tail}%`);
  }
  if (tg.length >= 3) {
    const clean = escapeCrmIlikeTerm(tg);
    clauses.push(`contact_handle.ilike.%${clean}%`, `external_chat_id.ilike.%${clean}%`);
  }
  if (ig.length >= 3) {
    const clean = escapeCrmIlikeTerm(ig);
    clauses.push(`contact_handle.ilike.%${clean}%`, `external_chat_id.ilike.%${clean}%`);
  }
  if (clauses.length === 0) return null;

  const res = await supabase
    .from("conversations")
    .select("id, agent_id, contact_name, contact_handle, external_chat_id, last_message_at, integrations(provider)")
    .eq("user_id", userId)
    .or(clauses.join(","))
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(2);

  if (res.error || !res.data || res.data.length === 0) return null;
  return mapConversationRow(res.data[0] as Record<string, unknown>);
}

async function loadActivitiesWithSignedUrls(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
): Promise<CrmActivityRecord[]> {
  const [actRes, attRes] = await Promise.all([
    supabase
      .from("crm_activities")
      .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
      .eq("user_id", userId)
      .eq("deal_id", dealId)
      .order("created_at", { ascending: true })
      .limit(300),
    supabase
      .from("crm_attachments")
      .select("id, user_id, deal_id, activity_id, file_name, mime_type, size_bytes, storage_path, kind, duration_sec, transcript, created_at")
      .eq("user_id", userId)
      .eq("deal_id", dealId)
      .order("created_at", { ascending: true })
      .limit(300),
  ]);

  if (actRes.error) throwTimelineDbError(actRes.error.message);
  if (attRes.error) throwTimelineDbError(attRes.error.message);

  const rawAttachments = (attRes.data ?? []) as Array<Record<string, unknown>>;
  const signedMap = new Map<string, string | null>();
  const paths = rawAttachments.map((r) => str(r.storage_path)).filter(Boolean);

  if (paths.length > 0 && supabase.storage) {
    const signedResults = await Promise.all(
      paths.map(async (path) => {
        try {
          const res = await supabase.storage
            .from(CRM_ATTACHMENTS_BUCKET)
            .createSignedUrl(path, 3600);
          return [path, res.data?.signedUrl ?? null] as const;
        } catch {
          return [path, null] as const;
        }
      }),
    );
    for (const [path, url] of signedResults) {
      signedMap.set(path, url);
    }
  }

  const attachmentsByActivity = new Map<string, CrmAttachment[]>();
  for (const row of rawAttachments) {
    const storagePath = str(row.storage_path);
    const att = mapAttachmentRow(row, signedMap.get(storagePath) ?? null);
    if (att.activityId) {
      const list = attachmentsByActivity.get(att.activityId) ?? [];
      list.push(att);
      attachmentsByActivity.set(att.activityId, list);
    }
  }

  return ((actRes.data ?? []) as Array<Record<string, unknown>>).map((row) => {
    const id = str(row.id);
    return mapActivityRow(row, attachmentsByActivity.get(id) ?? []);
  });
}

async function loadVoiceCallsForDeal(
  supabase: SupabaseClient,
  userId: string,
  legacyLeadId: string | null,
): Promise<RawVoiceCallEntry[]> {
  if (!legacyLeadId || !isCrmUuid(legacyLeadId)) return [];

  const res = await supabase
    .from("voice_sessions")
    .select("id, agent_id, started_at, duration_seconds, transcript, recording_path")
    .eq("user_id", userId)
    .eq("lead_submission_id", legacyLeadId)
    .order("started_at", { ascending: true })
    .limit(10);

  if (res.error || !res.data || res.data.length === 0) return [];

  return (res.data as Array<Record<string, unknown>>).map((row) => {
    const sessionId = str(row.id);
    const transcript = Array.isArray(row.transcript)
      ? (row.transcript as Array<Record<string, unknown>>)
          .map((t) => ({
            role: (t.role === "user" ? "user" : "assistant") as "user" | "assistant",
            text: str(t.text),
          }))
          .filter((t) => t.text)
      : [];
    const hasRecording = Boolean(str(row.recording_path));

    return {
      sessionId,
      durationSec: typeof row.duration_seconds === "number" ? row.duration_seconds : 0,
      recordingUrl: hasRecording ? `/api/voice/sessions/${sessionId}/recording` : null,
      transcript,
      createdAt: str(row.started_at),
      agentName: "Голосовой агент",
    };
  });
}

async function loadTelephonyCallsForDeal(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
): Promise<RawTelephonyCallEntry[]> {
  try {
    const res = await supabase
      .from("crm_calls")
      .select("*")
      .eq("user_id", userId)
      .eq("deal_id", dealId)
      .order("started_at", { ascending: true })
      .limit(40);
    if (res.error || !res.data || res.data.length === 0) return [];

    const rows = res.data as Array<Record<string, unknown>>;
    const paths = rows.map((r) => str(r.storage_path)).filter(Boolean);
    const signedMap = new Map<string, string | null>();
    if (paths.length > 0 && supabase.storage) {
      await Promise.all(
        paths.map(async (path) => {
          try {
            const signed = await supabase.storage
              .from(CRM_ATTACHMENTS_BUCKET)
              .createSignedUrl(path, 3600);
            signedMap.set(path, signed.data?.signedUrl ?? null);
          } catch {
            signedMap.set(path, null);
          }
        }),
      );
    }

    return rows.map((row) => {
      const path = str(row.storage_path);
      const direction = row.direction === "outbound" ? "outbound" : "inbound";
      const clientPhone = direction === "outbound" ? strOrNull(row.callee_number) : strOrNull(row.caller_number);
      const rawAi = row.ai_summary ? asRecord(row.ai_summary) : null;
      const aiSummary =
        rawAi && str(rawAi.summary)
          ? {
              summary: str(rawAi.summary),
              sentiment:
                rawAi.sentiment === "positive" || rawAi.sentiment === "negative"
                  ? (rawAi.sentiment as "positive" | "negative")
                  : ("neutral" as const),
              nextStep: str(rawAi.nextStep),
            }
          : null;

      return {
        id: str(row.id),
        activityId: strOrNull(row.activity_id),
        externalCallId: str(row.external_call_id),
        direction,
        status: str(row.status) || "completed",
        phone: clientPhone,
        provider: str(row.provider),
        durationSec: typeof row.duration_sec === "number" ? row.duration_sec : 0,
        signedUrl: (path ? signedMap.get(path) : null) ?? strOrNull(row.recording_url),
        transcript: strOrNull(row.transcript),
        aiSummary,
        startedAt: str(row.started_at),
        ownerName: strOrNull(row.owner_name),
      };
    });
  } catch {
    return [];
  }
}

export async function loadDealTimelineCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  options?: { filter?: CrmTimelineFilter; limit?: number },
): Promise<CrmTimelineResponse> {
  const deal = await assertOwnedDeal(supabase, userId, dealId);
  const rawContact = Array.isArray(deal.contact) ? deal.contact[0] : deal.contact;
  const contact =
    rawContact && typeof rawContact === "object"
      ? (rawContact as Record<string, unknown>)
      : null;

  const filter = options?.filter ?? "all";
  const limit = Math.min(MAX_TIMELINE_LIMIT, Math.max(1, options?.limit ?? DEFAULT_TIMELINE_LIMIT));
  const conversationId = strOrNull(deal.conversation_id);
  const legacyLeadId = strOrNull(deal.legacy_lead_id);

  const [activities, voiceCalls, telephonyCalls] = await Promise.all([
    loadActivitiesWithSignedUrls(supabase, userId, dealId),
    loadVoiceCallsForDeal(supabase, userId, legacyLeadId),
    loadTelephonyCallsForDeal(supabase, userId, dealId),
  ]);

  let linkedConversation: CrmLinkedConversation | null = null;
  let suggestedConversation: CrmLinkedConversation | null = null;
  let chatMessages: Array<{
    id: string;
    conversationId: string;
    provider: string;
    role: "user" | "assistant" | "system";
    body: string;
    createdAt: string;
  }> = [];

  if (conversationId && isCrmUuid(conversationId)) {
    const convRes = await supabase
      .from("conversations")
      .select("id, agent_id, contact_name, contact_handle, external_chat_id, last_message_at, integrations(provider)")
      .eq("id", conversationId)
      .eq("user_id", userId)
      .maybeSingle();

    if (!convRes.error && convRes.data) {
      linkedConversation = mapConversationRow(convRes.data as Record<string, unknown>);
      chatMessages = await loadConversationMessages(
        supabase,
        userId,
        linkedConversation.id,
        linkedConversation.provider,
      );
    }
  } else {
    suggestedConversation = await findSuggestedConversation(supabase, userId, contact);
  }

  const merged = mergeAndFilterTimeline({
    activities,
    chatMessages,
    voiceCalls,
    telephonyCalls,
    filter,
    limit,
  });

  return {
    items: merged.items,
    linkedConversation,
    suggestedConversation,
    latestAiSummary: merged.latestAiSummary,
    countsByFilter: merged.countsByFilter,
  };
}

// ---------------------------------------------------------------------------
// Notes, Voice Notes, Files & Activity deletion
// ---------------------------------------------------------------------------

export async function createTextNoteCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  input: { body: string; author: CrmAuthor },
): Promise<CrmTimelineItem> {
  const deal = await assertOwnedDeal(supabase, userId, dealId);
  const body = input.body.trim().slice(0, 8000);
  if (!body) throw new CrmTimelineError("Введите текст заметки.", 400);

  const nowIso = new Date().toISOString();
  const res = await supabase
    .from("crm_activities")
    .insert({
      user_id: userId,
      deal_id: dealId,
      contact_id: strOrNull(deal.contact_id),
      type: "note_text",
      body,
      metadata: {},
      author_id: input.author.id,
      author_name: input.author.name,
      created_at: nowIso,
    })
    .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
    .single();

  if (res.error) throwTimelineDbError(res.error.message);
  const rec = mapActivityRow(res.data as Record<string, unknown>, []);
  return {
    id: rec.id,
    kind: "activity",
    activityType: "note_text",
    body: rec.body,
    metadata: rec.metadata,
    authorId: rec.authorId,
    authorName: rec.authorName,
    createdAt: rec.createdAt,
    attachments: [],
  };
}

export async function deleteDealActivityCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  activityId: string,
): Promise<boolean> {
  await assertOwnedDeal(supabase, userId, dealId);
  if (!isCrmUuid(activityId)) return false;

  const attRes = await supabase
    .from("crm_attachments")
    .select("id, storage_path")
    .eq("user_id", userId)
    .eq("deal_id", dealId)
    .eq("activity_id", activityId);

  if (attRes.error) throwTimelineDbError(attRes.error.message);
  const paths = ((attRes.data ?? []) as Array<Record<string, unknown>>)
    .map((r) => str(r.storage_path))
    .filter(Boolean);

  if (paths.length > 0 && supabase.storage) {
    await supabase.storage.from(CRM_ATTACHMENTS_BUCKET).remove(paths).catch(() => undefined);
  }

  const delRes = await supabase
    .from("crm_activities")
    .delete()
    .eq("id", activityId)
    .eq("deal_id", dealId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (delRes.error) throwTimelineDbError(delRes.error.message);
  return Boolean(delRes.data);
}

export type StorageUploader = (
  path: string,
  bytes: Buffer,
  mimeType: string,
) => Promise<void>;

export type StorageSigner = (path: string) => Promise<string | null>;

export type VoiceTranscriber = (
  bytes: Buffer,
  mimeType: string,
  ext: string,
) => Promise<string>;

export async function createVoiceNoteCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  input: {
    bytes: Buffer;
    mimeType: string;
    durationSec?: number | null;
    author: CrmAuthor;
  },
  deps: {
    uploadStorage: StorageUploader;
    signUrl: StorageSigner;
    transcribe: VoiceTranscriber;
  },
): Promise<CrmTimelineItem> {
  const deal = await assertOwnedDeal(supabase, userId, dealId);
  const validation = validateCrmVoiceUpload({
    size: input.bytes.byteLength,
    mimeType: input.mimeType,
  });
  if (!validation.ok) {
    throw new CrmTimelineError(validation.error, validation.status);
  }

  const fileUuid = randomUUID();
  const storagePath = `${userId}/${dealId}/${fileUuid}.${validation.ext}`;
  const fileName = `voice-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${validation.ext}`;

  await deps.uploadStorage(storagePath, input.bytes, validation.mimeType);

  let transcript: string | null = null;
  let transcriptionFailed = false;
  try {
    const rawText = await deps.transcribe(input.bytes, validation.mimeType, validation.ext);
    transcript = rawText.trim() || null;
  } catch (err) {
    transcriptionFailed = true;
    console.error("[crm-voice-stt]", err instanceof Error ? err.message : err);
  }

  const durationSec =
    typeof input.durationSec === "number" && Number.isFinite(input.durationSec) && input.durationSec >= 0
      ? Math.round(input.durationSec)
      : null;

  const nowIso = new Date().toISOString();
  const actRes = await supabase
    .from("crm_activities")
    .insert({
      user_id: userId,
      deal_id: dealId,
      contact_id: strOrNull(deal.contact_id),
      type: "note_voice",
      body: transcript ?? "",
      metadata: {
        ...(durationSec !== null ? { durationSec } : {}),
        ...(transcriptionFailed ? { transcriptionFailed: true } : {}),
      },
      author_id: input.author.id,
      author_name: input.author.name,
      created_at: nowIso,
    })
    .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
    .single();

  if (actRes.error) throwTimelineDbError(actRes.error.message);
  const activityId = str((actRes.data as Record<string, unknown>).id);

  const attRes = await supabase
    .from("crm_attachments")
    .insert({
      user_id: userId,
      deal_id: dealId,
      activity_id: activityId,
      file_name: fileName,
      mime_type: validation.mimeType,
      size_bytes: input.bytes.byteLength,
      storage_path: storagePath,
      kind: "voice_note",
      duration_sec: durationSec,
      transcript,
      created_at: nowIso,
    })
    .select("id, user_id, deal_id, activity_id, file_name, mime_type, size_bytes, storage_path, kind, duration_sec, transcript, created_at")
    .single();

  if (attRes.error) throwTimelineDbError(attRes.error.message);
  const signedUrl = await deps.signUrl(storagePath).catch(() => null);
  const attachment = mapAttachmentRow(attRes.data as Record<string, unknown>, signedUrl);
  const rec = mapActivityRow(actRes.data as Record<string, unknown>, [attachment]);

  return {
    id: rec.id,
    kind: "activity",
    activityType: "note_voice",
    body: rec.body,
    metadata: rec.metadata,
    authorId: rec.authorId,
    authorName: rec.authorName,
    createdAt: rec.createdAt,
    attachments: rec.attachments,
  };
}

export async function retranscribeVoiceActivityCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  activityId: string,
  deps: {
    downloadStorage: (path: string) => Promise<Buffer>;
    transcribe: VoiceTranscriber;
    signUrl: StorageSigner;
  },
): Promise<CrmTimelineItem> {
  await assertOwnedDeal(supabase, userId, dealId);
  if (!isCrmUuid(activityId)) {
    throw new CrmTimelineError("Заметка не найдена.", 404);
  }

  const actRes = await supabase
    .from("crm_activities")
    .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
    .eq("id", activityId)
    .eq("deal_id", dealId)
    .eq("user_id", userId)
    .eq("type", "note_voice")
    .maybeSingle();

  if (actRes.error) throwTimelineDbError(actRes.error.message);
  if (!actRes.data) throw new CrmTimelineError("Голосовая заметка не найдена.", 404);

  const attRes = await supabase
    .from("crm_attachments")
    .select("id, user_id, deal_id, activity_id, file_name, mime_type, size_bytes, storage_path, kind, duration_sec, transcript, created_at")
    .eq("activity_id", activityId)
    .eq("user_id", userId)
    .maybeSingle();

  if (attRes.error) throwTimelineDbError(attRes.error.message);
  if (!attRes.data) throw new CrmTimelineError("Аудиофайл не найден.", 404);

  const attRow = attRes.data as Record<string, unknown>;
  const storagePath = str(attRow.storage_path);
  const mimeType = str(attRow.mime_type) || "audio/webm";
  const ext = ALLOWED_VOICE_MIMES[mimeType] ?? "webm";

  const bytes = await deps.downloadStorage(storagePath);
  const transcript = (await deps.transcribe(bytes, mimeType, ext)).trim();

  const existingMeta = asRecord((actRes.data as Record<string, unknown>).metadata);
  const nextMeta = { ...existingMeta, transcriptionFailed: false };

  const [updatedAct, updatedAtt] = await Promise.all([
    supabase
      .from("crm_activities")
      .update({ body: transcript, metadata: nextMeta })
      .eq("id", activityId)
      .eq("user_id", userId)
      .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
      .single(),
    supabase
      .from("crm_attachments")
      .update({ transcript })
      .eq("id", str(attRow.id))
      .eq("user_id", userId)
      .select("id, user_id, deal_id, activity_id, file_name, mime_type, size_bytes, storage_path, kind, duration_sec, transcript, created_at")
      .single(),
  ]);

  if (updatedAct.error) throwTimelineDbError(updatedAct.error.message);
  const signedUrl = await deps.signUrl(storagePath).catch(() => null);
  const attachment = mapAttachmentRow(
    (updatedAtt.data ?? attRow) as Record<string, unknown>,
    signedUrl,
  );
  const rec = mapActivityRow(updatedAct.data as Record<string, unknown>, [attachment]);

  return {
    id: rec.id,
    kind: "activity",
    activityType: "note_voice",
    body: rec.body,
    metadata: rec.metadata,
    authorId: rec.authorId,
    authorName: rec.authorName,
    createdAt: rec.createdAt,
    attachments: rec.attachments,
  };
}

export async function uploadDealFilesCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  files: Array<{ name: string; size: number; mimeType: string; bytes: Buffer }>,
  author: CrmAuthor,
  deps: { uploadStorage: StorageUploader; signUrl: StorageSigner },
): Promise<CrmTimelineItem[]> {
  const deal = await assertOwnedDeal(supabase, userId, dealId);
  if (files.length === 0) throw new CrmTimelineError("Файлы не выбраны.", 400);
  if (files.length > 10) throw new CrmTimelineError("Можно загрузить до 10 файлов за раз.", 400);

  const validated = files.map((file) => {
    const check = validateCrmFileUpload({
      name: file.name,
      size: file.size,
      mimeType: file.mimeType,
    });
    if (!check.ok) throw new CrmTimelineError(check.error, check.status);
    return { ...file, ...check };
  });

  const createdItems: CrmTimelineItem[] = [];
  for (const file of validated) {
    const storagePath = `${userId}/${dealId}/${randomUUID()}.${file.ext}`;
    await deps.uploadStorage(storagePath, file.bytes, file.mimeType);

    const nowIso = new Date().toISOString();
    const actRes = await supabase
      .from("crm_activities")
      .insert({
        user_id: userId,
        deal_id: dealId,
        contact_id: strOrNull(deal.contact_id),
        type: "file",
        body: file.safeFileName,
        metadata: { mimeType: file.mimeType, sizeBytes: file.size },
        author_id: author.id,
        author_name: author.name,
        created_at: nowIso,
      })
      .select("id, user_id, deal_id, contact_id, type, body, metadata, author_id, author_name, created_at")
      .single();

    if (actRes.error) throwTimelineDbError(actRes.error.message);
    const activityId = str((actRes.data as Record<string, unknown>).id);

    const attRes = await supabase
      .from("crm_attachments")
      .insert({
        user_id: userId,
        deal_id: dealId,
        activity_id: activityId,
        file_name: file.safeFileName,
        mime_type: file.mimeType,
        size_bytes: file.size,
        storage_path: storagePath,
        kind: "file",
        created_at: nowIso,
      })
      .select("id, user_id, deal_id, activity_id, file_name, mime_type, size_bytes, storage_path, kind, duration_sec, transcript, created_at")
      .single();

    if (attRes.error) throwTimelineDbError(attRes.error.message);
    const signedUrl = await deps.signUrl(storagePath).catch(() => null);
    const attachment = mapAttachmentRow(attRes.data as Record<string, unknown>, signedUrl);
    const rec = mapActivityRow(actRes.data as Record<string, unknown>, [attachment]);

    createdItems.push({
      id: rec.id,
      kind: "activity",
      activityType: "file",
      body: rec.body,
      metadata: rec.metadata,
      authorId: rec.authorId,
      authorName: rec.authorName,
      createdAt: rec.createdAt,
      attachments: rec.attachments,
    });
  }

  return createdItems;
}

// ---------------------------------------------------------------------------
// Conversations linking & reply from Deal Card
// ---------------------------------------------------------------------------

export async function linkDealConversationCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  conversationId: string | null,
): Promise<{ conversationId: string | null; linkedConversation: CrmLinkedConversation | null }> {
  await assertOwnedDeal(supabase, userId, dealId);

  let linkedConversation: CrmLinkedConversation | null = null;
  if (conversationId !== null) {
    if (!isCrmUuid(conversationId)) {
      throw new CrmTimelineError("Диалог не найден.", 404);
    }
    const convRes = await supabase
      .from("conversations")
      .select("id, agent_id, contact_name, contact_handle, external_chat_id, last_message_at, integrations(provider)")
      .eq("id", conversationId)
      .eq("user_id", userId)
      .maybeSingle();
    if (convRes.error) throw new Error(convRes.error.message);
    if (!convRes.data) throw new CrmTimelineError("Диалог не найден или недоступен.", 404);
    linkedConversation = mapConversationRow(convRes.data as Record<string, unknown>);
  }

  const updateRes = await supabase
    .from("crm_deals")
    .update({
      conversation_id: conversationId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", dealId)
    .eq("user_id", userId);

  if (updateRes.error) throw new Error(updateRes.error.message);
  return { conversationId, linkedConversation };
}

export async function searchConversationsForDealCore(
  supabase: SupabaseClient,
  userId: string,
  rawQuery: string | null | undefined,
): Promise<CrmLinkedConversation[]> {
  const searchOr = buildContactsSearchOr(rawQuery);
  const trimmed = str(rawQuery);
  let query = supabase
    .from("conversations")
    .select("id, agent_id, contact_name, contact_handle, external_chat_id, last_message_at, integrations(provider)")
    .eq("user_id", userId);

  if (trimmed) {
    const clean = escapeCrmIlikeTerm(trimmed);
    if (clean) {
      query = query.or(
        `contact_name.ilike.%${clean}%,contact_handle.ilike.%${clean}%,external_chat_id.ilike.%${clean}%`,
      );
    } else if (searchOr) {
      query = query.or(searchOr);
    }
  }

  const res = await query
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(15);

  if (res.error) throw new Error(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapConversationRow);
}

export async function sendDealChatReplyCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  text: string,
  deps: {
    sendOperatorReply: (
      conversationId: string,
      text: string,
    ) => Promise<{ ok: true; messageId: string } | { ok: false; error: string }>;
  },
): Promise<CrmTimelineItem> {
  const body = text.trim().slice(0, 4000);
  if (!body) throw new CrmTimelineError("Введите текст сообщения.", 400);

  const deal = await assertOwnedDeal(supabase, userId, dealId);
  const conversationId = strOrNull(deal.conversation_id);
  if (!conversationId || !isCrmUuid(conversationId)) {
    throw new CrmTimelineError("К этой сделке не привязан диалог из Чатов.", 400);
  }

  const convRes = await supabase
    .from("conversations")
    .select("id, integrations(provider)")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (convRes.error) throw new Error(convRes.error.message);
  if (!convRes.data) {
    throw new CrmTimelineError("Привязанный диалог не найден.", 404);
  }

  const provider = readConversationProvider((convRes.data as Record<string, unknown>).integrations);
  const sent = await deps.sendOperatorReply(conversationId, body);
  if (!sent.ok) {
    throw new CrmTimelineError(sent.error || "Не удалось отправить сообщение клиенту.", 400);
  }

  return {
    id: `chat:${sent.messageId}`,
    kind: "chat_message",
    conversationId,
    provider,
    role: "assistant",
    body,
    createdAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// AI Deal Summary
// ---------------------------------------------------------------------------

export async function generateDealAiSummaryCore(
  supabase: SupabaseClient,
  userId: string,
  dealId: string,
  author: CrmAuthor,
  deps: {
    generateSummaryJson: (contextText: string) => Promise<string>;
  },
): Promise<{
  id: string;
  createdAt: string;
  authorName: string | null;
  sections: CrmAiSummarySections;
}> {
  const deal = await assertOwnedDeal(supabase, userId, dealId);
  const rawContact = Array.isArray(deal.contact) ? deal.contact[0] : deal.contact;
  const contact =
    rawContact && typeof rawContact === "object"
      ? (rawContact as Record<string, unknown>)
      : null;

  const [stageRes, timeline] = await Promise.all([
    supabase
      .from("crm_stages")
      .select("name")
      .eq("id", str(deal.stage_id))
      .eq("user_id", userId)
      .maybeSingle(),
    loadDealTimelineCore(supabase, userId, dealId, { filter: "all", limit: 80 }),
  ]);

  const stageName = str((stageRes.data as Record<string, unknown> | null)?.name) || "Этап";
  const answersObj = asRecord(deal.answers);
  const answersList = Array.isArray(answersObj.items)
    ? (answersObj.items as Array<Record<string, unknown>>)
        .map((a) => ({
          questionTitle: str(a.questionTitle),
          answerText: str(a.answerText),
        }))
        .filter((a) => a.questionTitle || a.answerText)
    : [];

  const activityRecords: CrmActivityRecord[] = timeline.items
    .filter((item): item is Extract<CrmTimelineItem, { kind: "activity" }> => item.kind === "activity")
    .map((item) => ({
      id: item.id,
      userId,
      dealId,
      contactId: strOrNull(deal.contact_id),
      type: item.activityType,
      body: item.body,
      metadata: item.metadata,
      authorId: item.authorId,
      authorName: item.authorName,
      createdAt: item.createdAt,
      attachments: item.attachments,
    }));

  const callRecords: CrmActivityRecord[] = timeline.items
    .filter((item): item is Extract<CrmTimelineItem, { kind: "call" }> => item.kind === "call")
    .map((item) => ({
      id: item.id,
      userId,
      dealId,
      contactId: strOrNull(deal.contact_id),
      type: "call",
      body:
        item.transcript.length > 0
          ? item.transcript.map((t) => `${t.role === "user" ? "Клиент" : "Агент"}: ${t.text}`).join("\n")
          : item.summary,
      metadata: {},
      authorId: null,
      authorName: item.authorName,
      createdAt: item.createdAt,
      attachments: [],
    }));

  const chatMessages = timeline.items
    .filter(
      (item): item is Extract<CrmTimelineItem, { kind: "chat_message" }> =>
        item.kind === "chat_message",
    )
    .map((item) => ({
      role: item.role,
      body: item.body,
      createdAt: item.createdAt,
    }));

  const contextText = buildAiSummaryContext({
    dealTitle: str(deal.title) || "Сделка",
    stageName,
    amount: normalizeAmount(deal.amount),
    currency: str(deal.currency) || "USD",
    contactName: strOrNull(contact?.name),
    contactCompany: strOrNull(contact?.company),
    sourceLabel: strOrNull(deal.source_label),
    notes: strOrNull(deal.notes),
    answers: answersList,
    activities: [...activityRecords, ...callRecords],
    chatMessages,
  });

  const rawJson = await deps.generateSummaryJson(contextText);
  const sections = parseAiSummaryOutput(rawJson);

  const nowIso = new Date().toISOString();
  const saved = await supabase
    .from("crm_activities")
    .insert({
      user_id: userId,
      deal_id: dealId,
      contact_id: strOrNull(deal.contact_id),
      type: "ai_summary",
      body: sections.nextStep,
      metadata: { sections },
      author_id: author.id,
      author_name: author.name || "AI",
      created_at: nowIso,
    })
    .select("id, created_at, author_name")
    .single();

  if (saved.error) throwTimelineDbError(saved.error.message);

  return {
    id: str((saved.data as Record<string, unknown>).id),
    createdAt: str((saved.data as Record<string, unknown>).created_at) || nowIso,
    authorName: strOrNull((saved.data as Record<string, unknown>).author_name),
    sections,
  };
}
