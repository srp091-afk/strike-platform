import "server-only";

import {
  addAmoLeadNote,
  findOrCreateAmoLead,
  loadAmoAgent,
  moveAmoLeadToHandoffStage,
  updateAmoContact,
} from "@/lib/amocrm";
import {
  addBitrixLeadComment,
  findOrCreateBitrixLead,
  loadBitrixAgent,
  updateBitrixLead,
} from "@/lib/bitrix24";
import { getOpenAI } from "@/lib/openai";
import {
  addPipedriveDealNote,
  findOrCreatePipedriveDeal,
  loadPipedriveAgent,
  movePipedriveDealToHandoffStage,
  updatePipedrivePerson,
} from "@/lib/pipedrive";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  buildFallbackVoiceSummary,
  buildVoiceCrmCallNote,
  buildVoiceCrmClient,
  buildVoiceWebhookPayload,
  formatVoiceCallTranscriptText,
  isVoiceWebhookEventEnabled,
  readVoiceIntegrationsConfig,
  type VoiceCallContext,
  type VoiceIntegrationsConfig,
  type VoiceLeadSnapshot,
  type VoiceSessionBookingRecord,
  type VoiceSessionPaymentRecord,
  type VoiceWebhookEvent,
} from "@/lib/voice/integrations";
import {
  createSessionDeduplicator,
  runVoiceIntegrationsFanOut,
  sendVoiceWebhookRequest,
  type IntegrationFanOutTask,
} from "@/lib/voice/integrations-runtime";
import type { VoiceTranscriptEntry } from "@/lib/voice/types";
import { loadAgentWebhook } from "@/lib/webhooks";

const sessionEndedDeduplicator = createSessionDeduplicator();
const SUMMARY_TIMEOUT_MS = 4000;
const PROVIDER_TIMEOUT_MS = 7500;

function readTranscriptEntries(value: unknown): VoiceTranscriptEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: VoiceTranscriptEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const role = row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : null;
    const text = typeof row.text === "string" ? row.text.trim() : "";
    if (!role || !text) continue;
    entries.push({
      role,
      text,
      source: row.source === "text" ? "text" : "voice",
      ts: typeof row.ts === "string" ? row.ts : "",
    });
  }
  return entries;
}

function readLeadSnapshot(raw: unknown): VoiceLeadSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const extractedRaw =
    row.extractedData && typeof row.extractedData === "object" && !Array.isArray(row.extractedData)
      ? (row.extractedData as Record<string, unknown>)
      : {};
  const extractedData: Record<string, string> = {};
  for (const [key, value] of Object.entries(extractedRaw)) {
    if (typeof value === "string" && value.trim()) {
      extractedData[key] = value.trim();
    }
  }
  const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : null;
  const phone = typeof row.phone === "string" && row.phone.trim() ? row.phone.trim() : null;
  const email = typeof row.email === "string" && row.email.trim() ? row.email.trim() : null;
  const messenger = typeof row.messenger === "string" && row.messenger.trim() ? row.messenger.trim() : null;
  const reason = typeof row.reason === "string" && row.reason.trim() ? row.reason.trim() : null;
  if (!name && !phone && !email && !messenger && !reason && Object.keys(extractedData).length === 0) {
    return null;
  }
  return { name, phone, email, messenger, reason, extractedData };
}

function readBookingRecords(raw: unknown): VoiceSessionBookingRecord[] {
  if (!Array.isArray(raw)) return [];
  const items: VoiceSessionBookingRecord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id : "";
    const provider = row.provider === "yclients" ? "yclients" : row.provider === "google_calendar" ? "google_calendar" : null;
    const title = typeof row.title === "string" ? row.title : "";
    const dateTime = typeof row.dateTime === "string" ? row.dateTime : "";
    if (!id || !provider || !title) continue;
    items.push({
      id,
      provider,
      title,
      dateTime,
      ...(typeof row.service === "string" ? { service: row.service } : {}),
      ...(typeof row.staff === "string" ? { staff: row.staff } : {}),
      ...(typeof row.clientName === "string" ? { clientName: row.clientName } : {}),
      ...(typeof row.clientPhone === "string" ? { clientPhone: row.clientPhone } : {}),
      ...(typeof row.clientEmail === "string" ? { clientEmail: row.clientEmail } : {}),
      ...(typeof row.eventUrl === "string" ? { eventUrl: row.eventUrl } : {}),
      createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
    });
  }
  return items;
}

function readPaymentRecords(raw: unknown): VoiceSessionPaymentRecord[] {
  if (!Array.isArray(raw)) return [];
  const items: VoiceSessionPaymentRecord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id : "";
    const provider =
      row.provider === "stripe" || row.provider === "yookassa" || row.provider === "prodamus" ? row.provider : null;
    const amount = Number(row.amount);
    const currency = typeof row.currency === "string" ? row.currency : "";
    const description = typeof row.description === "string" ? row.description : "";
    if (!id || !provider || !Number.isFinite(amount)) continue;
    items.push({
      id,
      provider,
      amount,
      currency,
      description,
      ...(typeof row.paymentUrl === "string" ? { paymentUrl: row.paymentUrl } : {}),
      status: row.status === "paid" ? "paid" : "pending",
      createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
      ...(typeof row.paidAt === "string" ? { paidAt: row.paidAt } : {}),
    });
  }
  return items;
}

export async function recordVoiceSessionBooking(sessionId: string, booking: VoiceSessionBookingRecord): Promise<void> {
  const current = await readSessionSyncState(sessionId);
  const existing = readBookingRecords(current.bookings).filter((item) => item.id !== booking.id);
  await mergeSessionSyncState(sessionId, {
    bookings: [...existing, booking].slice(-20),
  });
}

export async function recordVoiceSessionPayment(sessionId: string, payment: VoiceSessionPaymentRecord): Promise<void> {
  const current = await readSessionSyncState(sessionId);
  const existing = readPaymentRecords(current.payments);
  const idx = existing.findIndex((item) => item.id === payment.id);
  const next =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? { ...item, ...payment } : item))
      : [...existing, payment].slice(-20);
  await mergeSessionSyncState(sessionId, {
    payments: next,
  });
}

async function sendSingleSessionEventWebhook(input: {
  agentId: string;
  sessionId: string;
  event: VoiceWebhookEvent;
  booking?: VoiceSessionBookingRecord;
  payment?: VoiceSessionPaymentRecord;
}) {
  try {
    const admin = createSupabaseAdminClient();
    const [agentRes, configRes, sessionRes] = await Promise.all([
      admin.from("agents").select("name").eq("id", input.agentId).maybeSingle(),
      admin.from("voice_agent_configs").select("language, integrations_config").eq("agent_id", input.agentId).maybeSingle(),
      admin
        .from("voice_sessions")
        .select("source, origin_host, page_url, language_detected, started_at, duration_seconds")
        .eq("id", input.sessionId)
        .eq("agent_id", input.agentId)
        .maybeSingle(),
    ]);
    const configRow =
      configRes.error && /integrations_config|schema cache/i.test(configRes.error.message)
        ? null
        : (configRes.data as Record<string, unknown> | null);
    const integrationsConfig = readVoiceIntegrationsConfig(configRow?.integrations_config);
    if (!isVoiceWebhookEventEnabled(integrationsConfig, input.event)) return;

    const webhook = await loadAgentWebhook(input.agentId);
    if (!webhook) return;

    const sRow = (sessionRes.data as Record<string, unknown> | null) ?? {};
    const ctx: VoiceCallContext = {
      sessionId: input.sessionId,
      agentId: input.agentId,
      agentName:
        typeof agentRes.data?.name === "string" && agentRes.data.name.trim()
          ? agentRes.data.name.trim()
          : "Голосовой агент",
      source: sRow.source === "demo" ? "demo" : "widget",
      originHost: typeof sRow.origin_host === "string" ? sRow.origin_host : null,
      pageUrl: typeof sRow.page_url === "string" ? sRow.page_url : null,
      language:
        typeof sRow.language_detected === "string" && sRow.language_detected
          ? sRow.language_detected
          : typeof configRow?.language === "string"
            ? configRow.language
            : "auto",
      durationSec: Number(sRow.duration_seconds ?? 0) || 0,
      status: "active",
      startedAt: typeof sRow.started_at === "string" ? sRow.started_at : new Date().toISOString(),
      endedAt: null,
      lead: null,
      summary: "",
      transcript: [],
    };

    const payload = buildVoiceWebhookPayload(input.event, ctx, {
      booking: input.booking,
      payment: input.payment,
    });
    const res = await sendVoiceWebhookRequest({
      url: webhook.webhook_url,
      secret: webhook.webhook_secret,
      payload,
    });
    if (!res.ok) {
      console.error("[voice webhook]", input.event, input.agentId, res.status, res.error);
    }
  } catch (error) {
    console.error("[voice webhook]", input.event, input.agentId, error instanceof Error ? error.message : error);
  }
}

export async function dispatchVoiceBookingCreated(input: {
  agentId: string;
  sessionId: string;
  booking: VoiceSessionBookingRecord;
}): Promise<void> {
  await recordVoiceSessionBooking(input.sessionId, input.booking).catch(() => undefined);
  await sendSingleSessionEventWebhook({
    agentId: input.agentId,
    sessionId: input.sessionId,
    event: "voice.booking.created",
    booking: input.booking,
  });
}

export async function dispatchVoicePaymentCreated(input: {
  agentId: string;
  sessionId: string;
  payment: VoiceSessionPaymentRecord;
}): Promise<void> {
  await recordVoiceSessionPayment(input.sessionId, input.payment).catch(() => undefined);
  await sendSingleSessionEventWebhook({
    agentId: input.agentId,
    sessionId: input.sessionId,
    event: "voice.payment.created",
    payment: input.payment,
  });
}

export async function dispatchVoicePaymentSucceeded(input: {
  agentId: string;
  sessionId: string;
  payment: VoiceSessionPaymentRecord;
}): Promise<void> {
  await recordVoiceSessionPayment(input.sessionId, input.payment).catch(() => undefined);
  await sendSingleSessionEventWebhook({
    agentId: input.agentId,
    sessionId: input.sessionId,
    event: "voice.payment.succeeded",
    payment: input.payment,
  });
}

async function readSessionSyncState(sessionId: string): Promise<Record<string, unknown>> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("voice_sessions")
    .select("integrations_sync")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) return {};
  const raw = data?.integrations_sync;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

async function mergeSessionSyncState(sessionId: string, patch: Record<string, unknown>): Promise<void> {
  const admin = createSupabaseAdminClient();
  const current = await readSessionSyncState(sessionId);
  const { error } = await admin
    .from("voice_sessions")
    .update({ integrations_sync: { ...current, ...patch } })
    .eq("id", sessionId);
  if (error && !/integrations_sync|schema cache/i.test(error.message)) {
    console.error("[voice integrations] sync state update", sessionId, error.message);
  }
}

export async function generateVoiceCallSummary(
  transcript: VoiceTranscriptEntry[],
  lead: VoiceLeadSnapshot | null,
): Promise<string> {
  const fallback = buildFallbackVoiceSummary({ lead, transcript });
  const text = formatVoiceCallTranscriptText(transcript, 4000);
  if (!text) return fallback;

  try {
    const client = getOpenAI();
    const completion = await client.chat.completions.create(
      {
        model: "gpt-4o-mini",
        temperature: 0.3,
        max_tokens: 180,
        messages: [
          {
            role: "system",
            content:
              "Ты составляешь краткое CRM-резюме голосового звонка на русском языке (2–3 предложения, без markdown). Укажи задачу клиента, договорённости и итог.",
          },
          {
            role: "user",
            content: `${lead?.reason ? `Повод лида: ${lead.reason}\n` : ""}Транскрипт:\n${text}`,
          },
        ],
      },
      { signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS) },
    );
    const summary = completion.choices[0]?.message?.content?.trim();
    return summary ? summary.slice(0, 1200) : fallback;
  } catch {
    return fallback;
  }
}

function buildCrmSyncTasks(
  ctx: VoiceCallContext,
  options: { noteText: string; applyHandoff: boolean },
): IntegrationFanOutTask[] {
  const crmClient = buildVoiceCrmClient(ctx);

  return [
    {
      name: "amocrm",
      timeoutMs: PROVIDER_TIMEOUT_MS,
      run: async () => {
        const amo = await loadAmoAgent(ctx.agentId);
        if (!amo) return;
        const link = await findOrCreateAmoLead(amo, crmClient);
        if (!link) return;
        if (ctx.lead) {
          await updateAmoContact(amo, link.contactId, crmClient);
        }
        if (options.applyHandoff) {
          await moveAmoLeadToHandoffStage(amo, link.leadId);
        }
        await addAmoLeadNote(amo, link.leadId, options.noteText);
      },
    },
    {
      name: "pipedrive",
      timeoutMs: PROVIDER_TIMEOUT_MS,
      run: async () => {
        const pipedrive = await loadPipedriveAgent(ctx.agentId);
        if (!pipedrive) return;
        const link = await findOrCreatePipedriveDeal(pipedrive, crmClient);
        if (!link) return;
        if (ctx.lead) {
          await updatePipedrivePerson(pipedrive, link.personId, crmClient);
        }
        if (options.applyHandoff) {
          await movePipedriveDealToHandoffStage(pipedrive, link.dealId);
        }
        await addPipedriveDealNote(pipedrive, link.dealId, link.personId, options.noteText);
      },
    },
    {
      name: "bitrix24",
      timeoutMs: PROVIDER_TIMEOUT_MS,
      run: async () => {
        const bitrix = await loadBitrixAgent(ctx.agentId);
        if (!bitrix) return;
        const link = await findOrCreateBitrixLead(bitrix, crmClient);
        if (!link) return;
        if (ctx.lead || options.applyHandoff) {
          await updateBitrixLead(bitrix, link.leadId, {
            clientName: crmClient.clientName,
            clientPhone: crmClient.clientPhone,
            clientEmail: crmClient.clientEmail,
            statusId: options.applyHandoff ? bitrix.handoffStatusId : null,
          });
        }
        await addBitrixLeadComment(bitrix, link.leadId, options.noteText);
      },
    },
  ];
}

export async function dispatchVoiceSessionStarted(input: {
  agentId: string;
  agentName: string;
  sessionId: string;
  source: "widget" | "demo";
  originHost: string | null;
  pageUrl: string | null;
  language: string | null;
  startedAt: string;
  integrationsConfig: VoiceIntegrationsConfig;
}): Promise<void> {
  if (!isVoiceWebhookEventEnabled(input.integrationsConfig, "voice.session.started")) return;
  try {
    const webhook = await loadAgentWebhook(input.agentId);
    if (!webhook) return;
    const payload = buildVoiceWebhookPayload("voice.session.started", {
      sessionId: input.sessionId,
      agentId: input.agentId,
      agentName: input.agentName,
      source: input.source,
      originHost: input.originHost,
      pageUrl: input.pageUrl,
      language: input.language,
      durationSec: 0,
      status: "active",
      startedAt: input.startedAt,
      endedAt: null,
      lead: null,
      summary: "",
      transcript: [],
    });
    const res = await sendVoiceWebhookRequest({
      url: webhook.webhook_url,
      secret: webhook.webhook_secret,
      payload,
    });
    if (!res.ok) {
      console.error("[voice webhook] session.started", input.agentId, res.status, res.error);
    }
  } catch (error) {
    console.error("[voice webhook] session.started", input.agentId, error instanceof Error ? error.message : error);
  }
}

export async function dispatchVoiceLeadCaptured(input: {
  agentId: string;
  agentName: string;
  sessionId: string;
  source: "widget" | "demo";
  originHost: string | null;
  pageUrl: string | null;
  language: string | null;
  durationSec: number;
  startedAt: string;
  lead: VoiceLeadSnapshot;
  summary: string;
  transcript: VoiceTranscriptEntry[];
  integrationsConfig: VoiceIntegrationsConfig;
}): Promise<boolean> {
  await mergeSessionSyncState(input.sessionId, {
    lead_snapshot: input.lead,
    lead_captured_at: new Date().toISOString(),
  }).catch(() => undefined);

  const ctx: VoiceCallContext = {
    sessionId: input.sessionId,
    agentId: input.agentId,
    agentName: input.agentName,
    source: input.source,
    originHost: input.originHost,
    pageUrl: input.pageUrl,
    language: input.language,
    durationSec: input.durationSec,
    status: "active",
    startedAt: input.startedAt,
    endedAt: null,
    lead: input.lead,
    summary: input.summary,
    transcript: input.transcript,
  };

  const noteText = buildVoiceCrmCallNote(ctx);
  const tasks: IntegrationFanOutTask[] = buildCrmSyncTasks(ctx, {
    noteText,
    applyHandoff: true,
  });

  if (isVoiceWebhookEventEnabled(input.integrationsConfig, "voice.lead.captured")) {
    tasks.push({
      name: "webhook",
      timeoutMs: PROVIDER_TIMEOUT_MS,
      run: async () => {
        const webhook = await loadAgentWebhook(input.agentId);
        if (!webhook) return;
        const payload = buildVoiceWebhookPayload("voice.lead.captured", ctx);
        const res = await sendVoiceWebhookRequest({
          url: webhook.webhook_url,
          secret: webhook.webhook_secret,
          payload,
        });
        if (!res.ok) {
          console.error("[voice webhook] lead.captured", input.agentId, res.status, res.error);
        }
      },
    });
  }

  const results = await runVoiceIntegrationsFanOut(tasks);
  for (const item of results) {
    if (!item.ok) {
      console.error("[voice integrations] lead_captured", input.agentId, item.name, item.error);
    }
  }
  return results.some((item) => item.ok);
}

export async function dispatchVoiceSessionEnded(input: {
  agentId: string;
  sessionId: string;
  status?: string;
  durationSec?: number;
}): Promise<void> {
  try {
    await sessionEndedDeduplicator.runOnce(
      `session-end:${input.sessionId}`,
      async () => {
        const admin = createSupabaseAdminClient();
        let sessionQuery = await admin
          .from("voice_sessions")
          .select(
            "id, source, origin_host, page_url, language_detected, status, started_at, ended_at, duration_seconds, lead_captured, lead_submission_id, transcript, integrations_sync",
          )
          .eq("id", input.sessionId)
          .eq("agent_id", input.agentId)
          .maybeSingle();

        if (
          sessionQuery.error &&
          /integrations_sync|source|schema cache/i.test(sessionQuery.error.message)
        ) {
          sessionQuery = (await admin
            .from("voice_sessions")
            .select(
              "id, origin_host, page_url, language_detected, status, started_at, ended_at, duration_seconds, lead_captured, lead_submission_id, transcript",
            )
            .eq("id", input.sessionId)
            .eq("agent_id", input.agentId)
            .maybeSingle()) as typeof sessionQuery;
        }

        if (sessionQuery.error || !sessionQuery.data) return false;
        const sessionRow = sessionQuery.data as Record<string, unknown>;
        const syncState =
          sessionRow.integrations_sync &&
          typeof sessionRow.integrations_sync === "object" &&
          !Array.isArray(sessionRow.integrations_sync)
            ? (sessionRow.integrations_sync as Record<string, unknown>)
            : {};
        if (typeof syncState.session_ended_synced_at === "string" && syncState.session_ended_synced_at) {
          return true;
        }

        const transcript = readTranscriptEntries(sessionRow.transcript);
        let lead = readLeadSnapshot(syncState.lead_snapshot);
        const bookings = readBookingRecords(syncState.bookings);
        const payments = readPaymentRecords(syncState.payments);

        if (!lead && typeof sessionRow.lead_submission_id === "string" && sessionRow.lead_submission_id) {
          const { data: sub } = await admin
            .from("site_submissions")
            .select("contact_name, contact_phone, contact_email, preferred_messenger, meta")
            .eq("id", sessionRow.lead_submission_id)
            .maybeSingle();
          if (sub) {
            const meta =
              sub.meta && typeof sub.meta === "object" && !Array.isArray(sub.meta)
                ? (sub.meta as Record<string, unknown>)
                : {};
            lead = {
              name: typeof sub.contact_name === "string" ? sub.contact_name : null,
              phone: typeof sub.contact_phone === "string" ? sub.contact_phone : null,
              email: typeof sub.contact_email === "string" ? sub.contact_email : null,
              messenger: typeof sub.preferred_messenger === "string" ? sub.preferred_messenger : null,
              reason: typeof meta.eventReason === "string" ? meta.eventReason : null,
              extractedData: {},
            };
          }
        }

        const [agentRes, configRes] = await Promise.all([
          admin.from("agents").select("name").eq("id", input.agentId).maybeSingle(),
          admin.from("voice_agent_configs").select("language, integrations_config").eq("agent_id", input.agentId).maybeSingle(),
        ]);

        const configRow =
          configRes.error && /integrations_config|schema cache/i.test(configRes.error.message)
            ? null
            : (configRes.data as Record<string, unknown> | null);
        const integrationsConfig = readVoiceIntegrationsConfig(configRow?.integrations_config);
        const agentName =
          typeof agentRes.data?.name === "string" && agentRes.data.name.trim()
            ? agentRes.data.name.trim()
            : "Голосовой агент";

        if (transcript.length === 0 && !lead && bookings.length === 0 && payments.length === 0) {
          return true;
        }

        const summary = await generateVoiceCallSummary(transcript, lead);
        const durationSec = Math.max(
          0,
          Math.round(
            typeof input.durationSec === "number" && Number.isFinite(input.durationSec)
              ? Math.max(input.durationSec, Number(sessionRow.duration_seconds ?? 0))
              : Number(sessionRow.duration_seconds ?? 0),
          ),
        );

        const ctx: VoiceCallContext = {
          sessionId: input.sessionId,
          agentId: input.agentId,
          agentName,
          source: sessionRow.source === "demo" ? "demo" : "widget",
          originHost: typeof sessionRow.origin_host === "string" ? sessionRow.origin_host : null,
          pageUrl: typeof sessionRow.page_url === "string" ? sessionRow.page_url : null,
          language:
            typeof sessionRow.language_detected === "string" && sessionRow.language_detected
              ? sessionRow.language_detected
              : typeof configRow?.language === "string"
                ? configRow.language
                : "auto",
          durationSec,
          status: input.status || (typeof sessionRow.status === "string" ? sessionRow.status : "completed"),
          startedAt: typeof sessionRow.started_at === "string" ? sessionRow.started_at : new Date().toISOString(),
          endedAt: typeof sessionRow.ended_at === "string" ? sessionRow.ended_at : new Date().toISOString(),
          lead,
          bookings,
          payments,
          summary,
          transcript,
        };

        const noteText = buildVoiceCrmCallNote(ctx);
        const tasks: IntegrationFanOutTask[] = buildCrmSyncTasks(ctx, {
          noteText,
          applyHandoff: false,
        });

        if (isVoiceWebhookEventEnabled(integrationsConfig, "voice.session.ended")) {
          tasks.push({
            name: "webhook",
            timeoutMs: PROVIDER_TIMEOUT_MS,
            run: async () => {
              const webhook = await loadAgentWebhook(input.agentId);
              if (!webhook) return;
              const payload = buildVoiceWebhookPayload("voice.session.ended", ctx);
              const res = await sendVoiceWebhookRequest({
                url: webhook.webhook_url,
                secret: webhook.webhook_secret,
                payload,
              });
              if (!res.ok) {
                console.error("[voice webhook] session.ended", input.agentId, res.status, res.error);
              }
            },
          });
        }

        const results = await runVoiceIntegrationsFanOut(tasks);
        for (const item of results) {
          if (!item.ok) {
            console.error("[voice integrations] session_ended", input.agentId, item.name, item.error);
          }
        }
        return true;
      },
      {
        hasSynced: async () => {
          const state = await readSessionSyncState(input.sessionId);
          return typeof state.session_ended_synced_at === "string" && Boolean(state.session_ended_synced_at);
        },
        markSynced: async () => {
          await mergeSessionSyncState(input.sessionId, {
            session_ended_synced_at: new Date().toISOString(),
          });
        },
      },
    );
  } catch (error) {
    console.error("[voice integrations] session_ended", input.agentId, error instanceof Error ? error.message : error);
  }
}
