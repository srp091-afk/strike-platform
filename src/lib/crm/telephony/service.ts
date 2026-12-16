import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureDefaultPipelineCore, ingestLeadToCrmCore } from "@/lib/crm/core";
import { isCrmUuid, normalizePhone } from "@/lib/crm/normalize";
import { assertStageInPipeline, generatePublicToken } from "@/lib/crm/phase4";
import {
  CRM_TELEPHONY_PROVIDERS,
  type CrmActiveCallItem,
  type CrmCallAiSummary,
  type CrmCallRecord,
  type CrmCallStatus,
  type CrmExtensionTarget,
  type CrmTelephonyConfigPublic,
  type CrmTelephonyCredentials,
  type CrmTelephonyProvider,
  type NormalizedCallEvent,
} from "@/lib/crm/phase5-types";
import {
  normalizeCredentials,
  normalizeExtensionMap,
  resolveClientPhoneAndExtension,
  resolveOwnerFromExtensionMap,
  sanitizeTelephonyConfig,
} from "@/lib/crm/telephony/adapters";
import { recordDealActivityCore } from "@/lib/crm/timeline";

export class CrmTelephonyError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CrmTelephonyError";
    this.status = status;
    this.code = code;
  }
}

export function isCrmTelephonyMissingError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_(telephony_configs|calls)/i.test(message) &&
    /(does not exist|schema cache|Could not find the table)/i.test(message)
  );
}

function throwTelephonyDbError(message: string): never {
  if (isCrmTelephonyMissingError(message)) {
    throw new CrmTelephonyError(
      "Таблицы телефонии CRM ещё не созданы. Примените SQL-миграцию 20261224_crm_telephony_analytics_v5.sql в Supabase.",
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
  const s = str(value);
  return s || null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export type RawTelephonyConfig = {
  id: string;
  userId: string;
  provider: CrmTelephonyProvider;
  name: string;
  publicToken: string;
  credentials: CrmTelephonyCredentials;
  extensionMap: Record<string, CrmExtensionTarget>;
  autoCreateDeal: boolean;
  pipelineId: string | null;
  stageId: string | null;
  autoTranscribe: boolean;
  isActive: boolean;
};

function mapRawConfig(row: Record<string, unknown>): RawTelephonyConfig {
  const rawProv = str(row.provider) as CrmTelephonyProvider;
  return {
    id: str(row.id),
    userId: str(row.user_id),
    provider: CRM_TELEPHONY_PROVIDERS.includes(rawProv) ? rawProv : "custom_sip",
    name: str(row.name) || "Телефония",
    publicToken: str(row.public_token),
    credentials: normalizeCredentials(row.credentials),
    extensionMap: normalizeExtensionMap(row.extension_map),
    autoCreateDeal: row.auto_create_deal !== false,
    pipelineId: strOrNull(row.pipeline_id),
    stageId: strOrNull(row.stage_id),
    autoTranscribe: row.auto_transcribe !== false,
    isActive: row.is_active !== false,
  };
}

export function mapCallRecord(row: Record<string, unknown>): CrmCallRecord {
  const rawSummary = row.ai_summary ? asRecord(row.ai_summary) : null;
  const aiSummary: CrmCallAiSummary | null =
    rawSummary && str(rawSummary.summary)
      ? {
          summary: str(rawSummary.summary),
          sentiment:
            rawSummary.sentiment === "positive" || rawSummary.sentiment === "negative"
              ? rawSummary.sentiment
              : "neutral",
          nextStep: str(rawSummary.nextStep),
        }
      : null;

  return {
    id: str(row.id),
    userId: str(row.user_id),
    configId: strOrNull(row.config_id),
    dealId: strOrNull(row.deal_id),
    contactId: strOrNull(row.contact_id),
    activityId: strOrNull(row.activity_id),
    externalCallId: str(row.external_call_id),
    provider: str(row.provider),
    direction: row.direction === "outbound" ? "outbound" : "inbound",
    status: (str(row.status) as CrmCallStatus) || "ringing",
    callerNumber: str(row.caller_number),
    calleeNumber: str(row.callee_number),
    clientPhoneNormalized: strOrNull(row.client_phone_normalized),
    internalExtension: strOrNull(row.internal_extension),
    ownerId: strOrNull(row.owner_id),
    ownerName: strOrNull(row.owner_name),
    durationSec: Number(row.duration_sec ?? 0) || 0,
    recordingUrl: strOrNull(row.recording_url),
    storagePath: strOrNull(row.storage_path),
    transcript: strOrNull(row.transcript),
    aiSummary,
    startedAt: str(row.started_at),
    endedAt: strOrNull(row.ended_at),
  };
}

// ---------------------------------------------------------------------------
// Configs CRUD
// ---------------------------------------------------------------------------

export async function listTelephonyConfigsCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmTelephonyConfigPublic[]> {
  const res = await supabase
    .from("crm_telephony_configs")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (res.error) throwTelephonyDbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(sanitizeTelephonyConfig);
}

export async function createTelephonyConfigCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    provider: CrmTelephonyProvider;
    name: string;
    credentials?: CrmTelephonyCredentials;
    extensionMap?: Record<string, CrmExtensionTarget>;
    autoCreateDeal?: boolean;
    pipelineId?: string | null;
    stageId?: string | null;
    autoTranscribe?: boolean;
  },
): Promise<CrmTelephonyConfigPublic> {
  const name = str(input.name).slice(0, 120);
  if (!name) throw new CrmTelephonyError("Укажите название подключения АТС.", 400);
  const provider = CRM_TELEPHONY_PROVIDERS.includes(input.provider)
    ? input.provider
    : "custom_sip";

  const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, userId);
  const pipelineId =
    input.pipelineId && isCrmUuid(input.pipelineId) ? input.pipelineId : defaultPipeline.id;
  let stageId = input.stageId && isCrmUuid(input.stageId) ? input.stageId : "";
  if (!stageId) {
    const active = defaultPipeline.stages.find((s) => s.stageType === "active");
    stageId = active?.id ?? defaultPipeline.stages[0]?.id ?? "";
  }
  if (pipelineId && stageId) {
    await assertStageInPipeline(supabase, userId, pipelineId, stageId);
  }

  const nowIso = new Date().toISOString();
  const inserted = await supabase
    .from("crm_telephony_configs")
    .insert({
      user_id: userId,
      provider,
      name,
      public_token: generatePublicToken(),
      credentials: normalizeCredentials(input.credentials ?? {}),
      extension_map: normalizeExtensionMap(input.extensionMap ?? {}),
      auto_create_deal: input.autoCreateDeal ?? true,
      pipeline_id: pipelineId || null,
      stage_id: stageId || null,
      auto_transcribe: input.autoTranscribe ?? true,
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();
  if (inserted.error) throwTelephonyDbError(inserted.error.message);
  return sanitizeTelephonyConfig(inserted.data as Record<string, unknown>);
}

export async function updateTelephonyConfigCore(
  supabase: SupabaseClient,
  userId: string,
  configId: string,
  patch: {
    name?: string;
    credentials?: CrmTelephonyCredentials;
    extensionMap?: Record<string, CrmExtensionTarget>;
    autoCreateDeal?: boolean;
    pipelineId?: string | null;
    stageId?: string | null;
    autoTranscribe?: boolean;
    isActive?: boolean;
    regenerateToken?: boolean;
  },
): Promise<CrmTelephonyConfigPublic | null> {
  if (!isCrmUuid(configId)) return null;
  const currentRes = await supabase
    .from("crm_telephony_configs")
    .select("*")
    .eq("id", configId)
    .eq("user_id", userId)
    .maybeSingle();
  if (currentRes.error) throwTelephonyDbError(currentRes.error.message);
  if (!currentRes.data) return null;

  const current = mapRawConfig(currentRes.data as Record<string, unknown>);
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (patch.name !== undefined) {
    const clean = str(patch.name).slice(0, 120);
    if (!clean) throw new CrmTelephonyError("Название подключения не может быть пустым.", 400);
    row.name = clean;
  }
  if (patch.credentials !== undefined) {
    const incoming = normalizeCredentials(patch.credentials);
    row.credentials = {
      ...current.credentials,
      ...incoming,
    };
  }
  if (patch.extensionMap !== undefined) {
    row.extension_map = normalizeExtensionMap(patch.extensionMap);
  }
  if (patch.autoCreateDeal !== undefined) row.auto_create_deal = Boolean(patch.autoCreateDeal);
  if (patch.autoTranscribe !== undefined) row.auto_transcribe = Boolean(patch.autoTranscribe);
  if (patch.isActive !== undefined) row.is_active = Boolean(patch.isActive);
  if (patch.regenerateToken) row.public_token = generatePublicToken();

  const targetPipelineId =
    patch.pipelineId !== undefined ? patch.pipelineId : current.pipelineId;
  const targetStageId = patch.stageId !== undefined ? patch.stageId : current.stageId;
  if (targetPipelineId && targetStageId) {
    await assertStageInPipeline(supabase, userId, targetPipelineId, targetStageId);
    row.pipeline_id = targetPipelineId;
    row.stage_id = targetStageId;
  }

  const updated = await supabase
    .from("crm_telephony_configs")
    .update(row)
    .eq("id", configId)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();
  if (updated.error) throwTelephonyDbError(updated.error.message);
  return updated.data ? sanitizeTelephonyConfig(updated.data as Record<string, unknown>) : null;
}

export async function deleteTelephonyConfigCore(
  supabase: SupabaseClient,
  userId: string,
  configId: string,
): Promise<boolean> {
  if (!isCrmUuid(configId)) return false;
  const res = await supabase
    .from("crm_telephony_configs")
    .delete()
    .eq("id", configId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwTelephonyDbError(res.error.message);
  return Boolean(res.data);
}

export async function getRawTelephonyConfigByTokenCore(
  supabase: SupabaseClient,
  token: string,
): Promise<RawTelephonyConfig | null> {
  const clean = str(token);
  if (!clean) return null;
  const res = await supabase
    .from("crm_telephony_configs")
    .select("*")
    .eq("public_token", clean)
    .maybeSingle();
  if (res.error) throwTelephonyDbError(res.error.message);
  return res.data ? mapRawConfig(res.data as Record<string, unknown>) : null;
}

export async function getActiveRawTelephonyConfigCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<RawTelephonyConfig | null> {
  const res = await supabase
    .from("crm_telephony_configs")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (res.error) {
    if (isCrmTelephonyMissingError(res.error.message)) return null;
    throwTelephonyDbError(res.error.message);
  }
  return res.data ? mapRawConfig(res.data as Record<string, unknown>) : null;
}

// ---------------------------------------------------------------------------
// Inbound & outbound call ingestion + active call lookup
// ---------------------------------------------------------------------------

export function parseCallAiSummaryJson(raw: string): CrmCallAiSummary {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    const obj = JSON.parse(cleaned) as Record<string, unknown>;
    const summary = str(obj.summary);
    const nextStep = str(obj.nextStep || obj.next_step);
    const sentimentRaw = str(obj.sentiment).toLowerCase();
    const sentiment =
      sentimentRaw === "positive" || sentimentRaw === "negative" ? sentimentRaw : "neutral";
    if (summary || nextStep) {
      return {
        summary: summary || "Разговор состоялся.",
        sentiment,
        nextStep: nextStep || "Зафиксировать договорённости по итогам звонка.",
      };
    }
  } catch {
    // fallback below
  }
  return {
    summary: cleaned.slice(0, 400) || "Звонок записан и сохранён.",
    sentiment: "neutral",
    nextStep: "Прослушать запись и уточнить следующий шаг.",
  };
}

export async function processTelephonyEventCore(
  supabase: SupabaseClient,
  config: RawTelephonyConfig,
  event: NormalizedCallEvent,
): Promise<{
  call: CrmCallRecord;
  createdDeal: {
    dealId: string;
    contactId: string | null;
    pipelineId: string;
    stageId: string;
  } | null;
}> {
  const { clientPhoneRaw, clientPhoneNormalized, internalExtension } =
    resolveClientPhoneAndExtension(event);
  const owner = resolveOwnerFromExtensionMap(config.extensionMap, internalExtension);
  const nowIso = new Date().toISOString();

  // Check existing call record first for idempotency
  const existingCallRes = await supabase
    .from("crm_calls")
    .select("*")
    .eq("user_id", config.userId)
    .eq("provider", config.provider)
    .eq("external_call_id", event.externalCallId)
    .maybeSingle();
  if (existingCallRes.error) throwTelephonyDbError(existingCallRes.error.message);
  const existingCall = existingCallRes.data
    ? mapCallRecord(existingCallRes.data as Record<string, unknown>)
    : null;

  let contactId: string | null = existingCall?.contactId ?? null;
  let dealId: string | null = existingCall?.dealId ?? null;
  let createdDeal: {
    dealId: string;
    contactId: string | null;
    pipelineId: string;
    stageId: string;
  } | null = null;

  if (!contactId && clientPhoneNormalized) {
    const contactRes = await supabase
      .from("crm_contacts")
      .select("id")
      .eq("user_id", config.userId)
      .eq("phone_normalized", clientPhoneNormalized)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!contactRes.error && contactRes.data) {
      contactId = str((contactRes.data as Record<string, unknown>).id);
    }
  }

  if (!dealId && contactId) {
    const openDealRes = await supabase
      .from("crm_deals")
      .select("id")
      .eq("user_id", config.userId)
      .eq("contact_id", contactId)
      .is("closed_at", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!openDealRes.error && openDealRes.data) {
      dealId = str((openDealRes.data as Record<string, unknown>).id);
    }
  }

  if (
    !dealId &&
    event.direction === "inbound" &&
    config.autoCreateDeal &&
    (clientPhoneNormalized || clientPhoneRaw)
  ) {
    const ingested = await ingestLeadToCrmCore(supabase, {
      userId: config.userId,
      pipelineId: config.pipelineId,
      stageId: config.stageId,
      source: "telephony",
      sourceLabel: config.name,
      phone: clientPhoneRaw || null,
      title: clientPhoneRaw ? `Входящий звонок ${clientPhoneRaw}` : "Входящий звонок",
    });
    if (ingested.dealId) {
      dealId = ingested.dealId;
      contactId = ingested.contactId ?? contactId;
      if (ingested.pipelineId && ingested.stageId && !ingested.updated) {
        createdDeal = {
          dealId: ingested.dealId,
          contactId: ingested.contactId,
          pipelineId: ingested.pipelineId,
          stageId: ingested.stageId,
        };
      }
    }
  }

  let activityId: string | null = existingCall?.activityId ?? null;
  const durationSec = Math.max(event.durationSec, existingCall?.durationSec ?? 0);
  const recordingUrl = event.recordingUrl ?? existingCall?.recordingUrl ?? null;

  if (dealId) {
    const dirLabel =
      event.status === "missed"
        ? "Пропущенный звонок"
        : event.direction === "outbound"
          ? "Исходящий звонок"
          : "Входящий звонок";
    const metaPatch = {
      callId: event.externalCallId,
      provider: config.provider,
      direction: event.direction,
      status: event.status,
      phone: clientPhoneRaw,
      durationSec,
      recordingUrl,
    };

    if (activityId) {
      await supabase
        .from("crm_activities")
        .update({
          body: `${dirLabel} (${clientPhoneRaw || "неизвестно"})`,
          metadata: metaPatch,
        })
        .eq("id", activityId)
        .eq("user_id", config.userId);
    } else {
      const act = await recordDealActivityCore(supabase, {
        userId: config.userId,
        dealId,
        contactId,
        type: "call",
        body: `${dirLabel} (${clientPhoneRaw || "неизвестно"})`,
        metadata: metaPatch,
        authorId: owner?.userId ?? null,
        authorName: owner?.name ?? config.name,
        createdAt: event.startedAt,
      });
      activityId = act?.id || null;
    }
  }

  let savedCall: CrmCallRecord;
  if (existingCall) {
    const upd = await supabase
      .from("crm_calls")
      .update({
        deal_id: dealId,
        contact_id: contactId,
        activity_id: activityId,
        status: event.status,
        internal_extension: internalExtension ?? existingCall.internalExtension,
        owner_id: owner?.userId ?? existingCall.ownerId,
        owner_name: owner?.name ?? existingCall.ownerName,
        duration_sec: durationSec,
        recording_url: recordingUrl,
        ended_at: event.endedAt ?? existingCall.endedAt,
        updated_at: nowIso,
      })
      .eq("id", existingCall.id)
      .eq("user_id", config.userId)
      .select("*")
      .single();
    if (upd.error) throwTelephonyDbError(upd.error.message);
    savedCall = mapCallRecord(upd.data as Record<string, unknown>);
  } else {
    const ins = await supabase
      .from("crm_calls")
      .insert({
        user_id: config.userId,
        config_id: config.id,
        deal_id: dealId,
        contact_id: contactId,
        activity_id: activityId,
        external_call_id: event.externalCallId,
        provider: config.provider,
        direction: event.direction,
        status: event.status,
        caller_number: event.callerNumber,
        callee_number: event.calleeNumber,
        client_phone_normalized: clientPhoneNormalized,
        internal_extension: internalExtension,
        owner_id: owner?.userId ?? null,
        owner_name: owner?.name ?? null,
        duration_sec: durationSec,
        recording_url: recordingUrl,
        started_at: event.startedAt,
        ended_at: event.endedAt,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select("*")
      .single();
    if (ins.error) throwTelephonyDbError(ins.error.message);
    savedCall = mapCallRecord(ins.data as Record<string, unknown>);
  }

  await supabase
    .from("crm_telephony_configs")
    .update({ last_event_at: nowIso, updated_at: nowIso })
    .eq("id", config.id)
    .eq("user_id", config.userId);

  return { call: savedCall, createdDeal };
}

export async function listActiveIncomingCallsCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ telephonyEnabled: boolean; calls: CrmActiveCallItem[] }> {
  const activeConfig = await getActiveRawTelephonyConfigCore(supabase, userId);
  if (!activeConfig) {
    return { telephonyEnabled: false, calls: [] };
  }

  const sinceIso = new Date(Date.now() - 2 * 60_000).toISOString();
  const res = await supabase
    .from("crm_calls")
    .select("*")
    .eq("user_id", userId)
    .eq("direction", "inbound")
    .in("status", ["ringing", "answered"])
    .gte("started_at", sinceIso)
    .order("started_at", { ascending: false })
    .limit(5);

  if (res.error) {
    if (isCrmTelephonyMissingError(res.error.message)) {
      return { telephonyEnabled: false, calls: [] };
    }
    throwTelephonyDbError(res.error.message);
  }

  const rows = ((res.data ?? []) as Array<Record<string, unknown>>).map(mapCallRecord);
  if (rows.length === 0) return { telephonyEnabled: true, calls: [] };

  const contactIds = [...new Set(rows.map((r) => r.contactId).filter((v): v is string => Boolean(v)))];
  const dealIds = [...new Set(rows.map((r) => r.dealId).filter((v): v is string => Boolean(v)))];

  const [contactsRes, dealsRes] = await Promise.all([
    contactIds.length > 0
      ? supabase.from("crm_contacts").select("id, name").eq("user_id", userId).in("id", contactIds)
      : Promise.resolve({ data: [], error: null }),
    dealIds.length > 0
      ? supabase
          .from("crm_deals")
          .select("id, title, stage_id")
          .eq("user_id", userId)
          .in("id", dealIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const contactNames = new Map<string, string>();
  for (const row of (contactsRes.data ?? []) as Array<Record<string, unknown>>) {
    contactNames.set(str(row.id), str(row.name));
  }

  const dealsMap = new Map<string, { title: string; stageId: string }>();
  const stageIds: string[] = [];
  for (const row of (dealsRes.data ?? []) as Array<Record<string, unknown>>) {
    const sid = str(row.stage_id);
    if (sid) stageIds.push(sid);
    dealsMap.set(str(row.id), { title: str(row.title), stageId: sid });
  }

  const stageNames = new Map<string, string>();
  if (stageIds.length > 0) {
    const stagesRes = await supabase
      .from("crm_stages")
      .select("id, name")
      .eq("user_id", userId)
      .in("id", [...new Set(stageIds)]);
    for (const row of (stagesRes.data ?? []) as Array<Record<string, unknown>>) {
      stageNames.set(str(row.id), str(row.name));
    }
  }

  const calls: CrmActiveCallItem[] = rows.map((call) => {
    const deal = call.dealId ? dealsMap.get(call.dealId) ?? null : null;
    return {
      id: call.id,
      externalCallId: call.externalCallId,
      provider: call.provider,
      status: call.status,
      callerNumber: call.callerNumber,
      clientPhoneNormalized: call.clientPhoneNormalized,
      contactId: call.contactId,
      contactName: call.contactId ? (contactNames.get(call.contactId) ?? null) : null,
      dealId: call.dealId,
      dealTitle: deal?.title ?? null,
      stageName: deal?.stageId ? (stageNames.get(deal.stageId) ?? null) : null,
      startedAt: call.startedAt,
    };
  });

  return { telephonyEnabled: true, calls };
}

export async function recordOutboundClickToCallCore(
  supabase: SupabaseClient,
  input: {
    userId: string;
    config: RawTelephonyConfig;
    externalCallId: string;
    toPhone: string;
    fromExtension?: string | null;
    dealId?: string | null;
    contactId?: string | null;
    ownerId?: string | null;
    ownerName?: string | null;
  },
): Promise<CrmCallRecord> {
  const nowIso = new Date().toISOString();
  const clientPhoneNormalized = normalizePhone(input.toPhone);
  let activityId: string | null = null;

  if (input.dealId && isCrmUuid(input.dealId)) {
    const act = await recordDealActivityCore(supabase, {
      userId: input.userId,
      dealId: input.dealId,
      contactId: input.contactId ?? null,
      type: "call",
      body: `Исходящий звонок (${input.toPhone.trim()})`,
      metadata: {
        callId: input.externalCallId,
        provider: input.config.provider,
        direction: "outbound",
        status: "ringing",
        phone: input.toPhone.trim(),
        durationSec: 0,
      },
      authorId: input.ownerId ?? null,
      authorName: input.ownerName ?? input.config.name,
      createdAt: nowIso,
    });
    activityId = act?.id || null;
  }

  const ins = await supabase
    .from("crm_calls")
    .insert({
      user_id: input.userId,
      config_id: input.config.id,
      deal_id: input.dealId && isCrmUuid(input.dealId) ? input.dealId : null,
      contact_id: input.contactId && isCrmUuid(input.contactId) ? input.contactId : null,
      activity_id: activityId,
      external_call_id: input.externalCallId,
      provider: input.config.provider,
      direction: "outbound",
      status: "ringing",
      caller_number: input.fromExtension || input.config.credentials.callerNumber || "",
      callee_number: input.toPhone.trim(),
      client_phone_normalized: clientPhoneNormalized,
      internal_extension: input.fromExtension ?? null,
      owner_id: input.ownerId ?? null,
      owner_name: input.ownerName ?? null,
      duration_sec: 0,
      started_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();
  if (ins.error) throwTelephonyDbError(ins.error.message);
  return mapCallRecord(ins.data as Record<string, unknown>);
}
