import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizeAgentModel } from "@/lib/agent-models";
import { isCrmUuid } from "@/lib/crm/normalize";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import {
  buildLeadAgentContext,
  type LeadContextData,
} from "@/lib/crm/whatsapp-lead-automation";
import {
  checkWhatsAppNumber,
  getConnectionState,
  isEvolutionInstance,
  sendConnectedWhatsApp,
  sendTypingPresence,
} from "@/lib/evolution-api";
import { markAgentReplied } from "@/lib/followup";
import {
  DEFAULT_LEAD_WHATSAPP_TIMEZONE,
  buildStepsSnapshot,
  isMissingLeadWhatsAppTableError,
  normalizeLeadWhatsAppConfig,
  normalizePhoneDigits,
  type LeadInboundAnswer,
  type LeadInboundEvent,
  type LeadInboundSourceType,
  type LeadWhatsAppConfig,
  type LeadWhatsAppSentMessage,
  type LeadWhatsAppStats,
  type LeadWhatsAppStepSnapshot,
} from "@/lib/lead-whatsapp/config";
import {
  computeNextRunAt,
  evaluateFollowUpStopReason,
  isNoWhatsAppProviderError,
  renderLeadWhatsAppTemplate,
} from "@/lib/lead-whatsapp/scheduler";
import { isValidIanaTimeZone } from "@/lib/leads/sequence-schedule";
import { getOpenAI } from "@/lib/openai";
import { pickExactTextVariant } from "@/lib/outreach/exact-text-variants";
import { isWhatsAppOutreachChannel } from "@/lib/outreach-types";
import { parseQuizSchema } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";

const SYSTEM_BOT_MARKERS = new Set([
  "strike:bot:on",
  "strike:bot:off",
  "strike:bot:off:bot_detected",
]);

export type SiteWhatsAppChannelOption = {
  channelId: string;
  agentId: string;
  agentName: string;
  provider: "whatsapp";
  transport: "evolution" | "green";
  phoneNumber: string | null;
  connected: boolean;
  label: string;
};

export type LeadWhatsAppEnrollmentRow = {
  id: string;
  user_id: string;
  source_type: LeadInboundSourceType;
  source_id: string;
  submission_id: string | null;
  deal_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  agent_id: string;
  channel_id: string;
  phone_normalized: string;
  lead_name: string | null;
  lead_context: Record<string, unknown>;
  steps_snapshot: LeadWhatsAppStepSnapshot[];
  current_step: number;
  status: string;
  next_run_at: string | null;
  locked_at: string | null;
  sent_messages: LeadWhatsAppSentMessage[];
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

type AgentWhatsAppRow = {
  id: string;
  name: string;
  system_prompt: string | null;
  model: string | null;
  is_active: boolean | null;
  wa_instance_id: string | null;
  wa_api_token: string | null;
  wa_phone_number: string | null;
  wa_is_active: boolean | null;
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

function isMissingLeadContextColumn(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\blead_context\b/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

function normalizeWhatsAppExternalId(instanceId: string): string {
  const trimmed = instanceId.trim();
  if (isEvolutionInstance(trimmed)) return trimmed.toLowerCase();
  return trimmed.replace(/\D/g, "");
}

function formatDisplayPhone(raw: string | null): string | null {
  const cleaned = str(raw);
  if (!cleaned) return null;
  return /^\d+$/.test(cleaned) ? `+${cleaned}` : cleaned;
}

export async function ensureWhatsAppIntegrationRow(
  admin: SupabaseClient,
  input: { userId: string; agentId: string; instanceId: string },
): Promise<string> {
  const externalId = normalizeWhatsAppExternalId(input.instanceId);

  const existing = await admin
    .from("integrations")
    .select("id")
    .eq("provider", "whatsapp")
    .eq("external_id", externalId)
    .limit(1)
    .maybeSingle();

  if (existing.data?.id) {
    await admin
      .from("integrations")
      .update({
        user_id: input.userId,
        agent_id: input.agentId,
        status: "connected",
      })
      .eq("id", existing.data.id);
    return String(existing.data.id);
  }

  const owned = await admin
    .from("integrations")
    .select("id, external_id")
    .eq("provider", "whatsapp")
    .eq("agent_id", input.agentId);

  const reusable = (owned.data ?? []).find((row) => {
    const stored = str((row as Record<string, unknown>).external_id);
    return !stored || normalizeWhatsAppExternalId(stored) === externalId;
  });

  if (reusable?.id) {
    await admin
      .from("integrations")
      .update({
        user_id: input.userId,
        agent_id: input.agentId,
        external_id: externalId,
        status: "connected",
      })
      .eq("id", reusable.id);
    return String(reusable.id);
  }

  const inserted = await admin
    .from("integrations")
    .insert({
      user_id: input.userId,
      agent_id: input.agentId,
      provider: "whatsapp",
      name: "WhatsApp Business",
      status: "connected",
      external_id: externalId,
    })
    .select("id")
    .single();

  if (inserted.error || !inserted.data?.id) {
    throw new Error(inserted.error?.message || "Не удалось создать канал WhatsApp.");
  }
  return String(inserted.data.id);
}

export async function listSiteWhatsAppChannels(userId: string): Promise<{
  channels: SiteWhatsAppChannelOption[];
  agents: Array<{ id: string; name: string }>;
  defaultTimezone: string;
}> {
  if (!isCrmUuid(userId)) {
    return { channels: [], agents: [], defaultTimezone: DEFAULT_LEAD_WHATSAPP_TIMEZONE };
  }

  const admin = createSupabaseAdminClient();

  let agentsRes = await admin
    .from("agents")
    .select("id, name, is_active, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active")
    .eq("user_id", userId)
    .is("system_role", null)
    .order("created_at", { ascending: false });

  if (agentsRes.error && isMissingSystemRoleColumnError(agentsRes.error.message)) {
    agentsRes = await admin
      .from("agents")
      .select("id, name, is_active, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
  }

  const [integrationsRes, profileRes] = await Promise.all([
    admin
      .from("integrations")
      .select("id, agent_id, provider, name, status, external_id")
      .eq("user_id", userId),
    admin
      .from("profiles")
      .select("timezone")
      .eq("id", userId)
      .maybeSingle(),
  ]);

  const rawProfileTz = str((profileRes.data as Record<string, unknown> | null)?.timezone);
  const defaultTimezone =
    rawProfileTz && isValidIanaTimeZone(rawProfileTz)
      ? rawProfileTz
      : DEFAULT_LEAD_WHATSAPP_TIMEZONE;

  const waIntegrations = (integrationsRes.data ?? []).filter((row) =>
    isWhatsAppOutreachChannel((row as Record<string, unknown>).provider),
  );
  const integrationByAgent = new Map<string, { id: string; status: string; externalId: string }>();
  for (const row of waIntegrations) {
    const rec = row as Record<string, unknown>;
    const agentId = str(rec.agent_id);
    if (!agentId) continue;
    const id = str(rec.id);
    const status = str(rec.status);
    const externalId = str(rec.external_id);
    if (!integrationByAgent.has(agentId) || status === "connected") {
      integrationByAgent.set(agentId, { id, status, externalId });
    }
  }

  const agentRows = (agentsRes.data ?? []) as Array<Record<string, unknown>>;
  const agents = agentRows
    .filter((row) => row.is_active !== false)
    .map((row) => ({
      id: str(row.id),
      name: str(row.name) || "Agent",
    }))
    .filter((a) => Boolean(a.id));

  const channels: SiteWhatsAppChannelOption[] = [];

  for (const row of agentRows) {
    const agentId = str(row.id);
    const agentName = str(row.name) || "Agent";
    const instanceId = str(row.wa_instance_id);
    const apiToken = str(row.wa_api_token);
    if (!agentId || !instanceId || !apiToken) continue;
    if (!isWhatsAppOutreachChannel("whatsapp")) continue;

    const existing = integrationByAgent.get(agentId);
    let channelId = existing?.id ?? "";
    if (!channelId) {
      try {
        channelId = await ensureWhatsAppIntegrationRow(admin, {
          userId,
          agentId,
          instanceId,
        });
      } catch (err) {
        console.error("[lead-whatsapp] ensure channel", err instanceof Error ? err.message : err);
        continue;
      }
    }

    const isQr = isEvolutionInstance(instanceId);
    const connected = isQr
      ? (await withTimeout(getConnectionState(instanceId), 3500, row.wa_is_active === true ? "open" : "close")) === "open"
      : row.wa_is_active === true;
    const phoneNumber = formatDisplayPhone(strOrNull(row.wa_phone_number));
    const label = phoneNumber
      ? `${agentName} · ${phoneNumber}`
      : `${agentName} · WhatsApp`;

    channels.push({
      channelId,
      agentId,
      agentName,
      provider: "whatsapp",
      transport: isQr ? "evolution" : "green",
      phoneNumber,
      connected,
      label,
    });
  }

  channels.sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return a.agentName.localeCompare(b.agentName);
  });

  return { channels, agents, defaultTimezone };
}

export async function getSiteLeadWhatsAppStats(
  userId: string,
  sourceId: string,
  sourceType: LeadInboundSourceType = "funnel",
): Promise<LeadWhatsAppStats> {
  const empty: LeadWhatsAppStats = {
    migrationPending: false,
    total: 0,
    queued: 0,
    sent: 0,
    replied: 0,
    noWhatsapp: 0,
  };
  if (!isCrmUuid(userId) || !isCrmUuid(sourceId)) return empty;

  const admin = createSupabaseAdminClient();
  const [totalRes, queuedRes, sentRes, repliedRes, noWaRes] = await Promise.all([
    admin
      .from("lead_whatsapp_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("source_type", sourceType)
      .eq("source_id", sourceId),
    admin
      .from("lead_whatsapp_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("source_type", sourceType)
      .eq("source_id", sourceId)
      .in("status", ["scheduled", "processing"]),
    admin
      .from("lead_whatsapp_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("source_type", sourceType)
      .eq("source_id", sourceId)
      .gte("current_step", 1),
    admin
      .from("lead_whatsapp_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("source_type", sourceType)
      .eq("source_id", sourceId)
      .eq("status", "stopped_replied"),
    admin
      .from("lead_whatsapp_enrollments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("source_type", sourceType)
      .eq("source_id", sourceId)
      .eq("status", "failed_no_whatsapp"),
  ]);

  const anyError =
    totalRes.error || queuedRes.error || sentRes.error || repliedRes.error || noWaRes.error;
  if (anyError) {
    if (isMissingLeadWhatsAppTableError(anyError)) {
      return { ...empty, migrationPending: true };
    }
    console.error("[lead-whatsapp] stats", anyError.message);
    return empty;
  }

  return {
    migrationPending: false,
    total: totalRes.count ?? 0,
    queued: queuedRes.count ?? 0,
    sent: sentRes.count ?? 0,
    replied: repliedRes.count ?? 0,
    noWhatsapp: noWaRes.count ?? 0,
  };
}

function readSiteWhatsAppConfig(rawSchema: unknown): LeadWhatsAppConfig | null {
  const schema = parseQuizSchema(rawSchema);
  const raw = schema.integrations?.whatsapp_auto_followup;
  if (!raw) return null;
  return normalizeLeadWhatsAppConfig(raw);
}

async function resolveAgentAndChannel(
  admin: SupabaseClient,
  input: {
    userId: string;
    preferredAgentId: string | null;
    preferredChannelId: string | null;
  },
): Promise<{ agent: AgentWhatsAppRow; channelId: string; instanceId: string; apiToken: string } | null> {
  let agentId = input.preferredAgentId;
  let channelId = input.preferredChannelId;

  if (channelId && isCrmUuid(channelId)) {
    const chRes = await admin
      .from("integrations")
      .select("id, agent_id, provider, status, external_id")
      .eq("id", channelId)
      .eq("user_id", input.userId)
      .maybeSingle();

    if (chRes.data) {
      const rec = chRes.data as Record<string, unknown>;
      if (!isWhatsAppOutreachChannel(rec.provider)) {
        return null;
      }
      if (!agentId && str(rec.agent_id)) {
        agentId = str(rec.agent_id);
      }
      channelId = str(rec.id);
    } else {
      channelId = null;
    }
  }

  if (!agentId || !isCrmUuid(agentId)) return null;

  const agentRes = await admin
    .from("agents")
    .select("id, name, system_prompt, model, is_active, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active")
    .eq("id", agentId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (agentRes.error || !agentRes.data) return null;
  const agent = agentRes.data as AgentWhatsAppRow;
  const instanceId = str(agent.wa_instance_id);
  const apiToken = str(agent.wa_api_token);
  if (!instanceId || !apiToken) return null;

  const resolvedChannelId =
    channelId ||
    (await ensureWhatsAppIntegrationRow(admin, {
      userId: input.userId,
      agentId: agent.id,
      instanceId,
    }));

  return { agent, channelId: resolvedChannelId, instanceId, apiToken };
}

function buildLeadContextJson(event: LeadInboundEvent, phoneNormalized: string): Record<string, unknown> {
  const answers = (event.answers ?? [])
    .map((item) => ({
      question: str(item.question).slice(0, 240),
      answer: str(item.answer).slice(0, 1200),
      ...(item.stepId ? { stepId: str(item.stepId).slice(0, 80) } : {}),
    }))
    .filter((item) => item.question || item.answer)
    .slice(0, 40);

  return {
    source_type: event.sourceType,
    source_id: event.sourceId,
    source_title: str(event.sourceTitle).slice(0, 160),
    language: str(event.language).slice(0, 16) || "ru",
    lead_name: strOrNull(event.leadName),
    phone: strOrNull(event.phone) ?? `+${phoneNormalized}`,
    email: strOrNull(event.email),
    answers,
    fields: event.fields && typeof event.fields === "object" ? event.fields : {},
    utm: event.utm && typeof event.utm === "object" ? event.utm : {},
    bonus_title: strOrNull(event.bonusTitle),
    result_text: strOrNull(event.resultText),
    page_url: strOrNull(event.pageUrl),
  };
}

function readAnswersFromContext(ctx: Record<string, unknown>): LeadInboundAnswer[] {
  const raw = ctx.answers;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const rec = asRecord(item);
      return {
        question: str(rec.question),
        answer: str(rec.answer),
        ...(str(rec.stepId) ? { stepId: str(rec.stepId) } : {}),
      };
    })
    .filter((item) => item.question || item.answer);
}

function toConversationLeadContext(
  enrollment: LeadWhatsAppEnrollmentRow,
): LeadContextData {
  const ctx = asRecord(enrollment.lead_context);
  const answers = readAnswersFromContext(ctx);
  const crmItems = answers.map((item, index) => ({
    questionId: item.stepId || `lead_wa_q_${index + 1}`,
    questionTitle: item.question || `Ответ ${index + 1}`,
    answerText: item.answer,
  }));
  const utmObj = asRecord(ctx.utm);
  const utm: Record<string, string> = {};
  for (const [k, v] of Object.entries(utmObj)) {
    if (typeof v === "string" && v.trim()) utm[k] = v.trim();
  }
  const sourceTitle = str(ctx.source_title) || "Сайт";
  const data: LeadContextData = {
    dealId: enrollment.deal_id,
    dealTitle: enrollment.lead_name ? `${enrollment.lead_name} — ${sourceTitle}` : sourceTitle,
    name: enrollment.lead_name || strOrNull(ctx.lead_name),
    phone: strOrNull(ctx.phone) ?? `+${enrollment.phone_normalized}`,
    email: strOrNull(ctx.email),
    source: enrollment.source_type === "meta_lead_form" ? "facebook_lead_ads" : "quiz",
    sourceLabel: sourceTitle,
    formName: sourceTitle,
    utm,
    answers: crmItems,
    notes: strOrNull(ctx.result_text) || strOrNull(ctx.bonus_title),
  };
  data.formatted = buildLeadAgentContext(data);
  return data;
}

export type EnqueueLeadWhatsAppResult =
  | { enqueued: true; enrollmentId: string; nextRunAt: string }
  | {
      enqueued: false;
      reason:
        | "disabled"
        | "invalid_phone"
        | "no_channel"
        | "duplicate"
        | "migration_pending"
        | "error";
    };

/**
 * Unified entrypoint for scheduling automated WhatsApp first-touch + follow-up sequences.
 * Designed around LeadInboundEvent so future `meta_lead_form` events can call it directly.
 * Never throws: failures are logged and swallowed so form submission is never broken.
 */
export async function enqueueLeadWhatsAppSequence(
  event: LeadInboundEvent,
  overrideConfig?: LeadWhatsAppConfig | null,
): Promise<EnqueueLeadWhatsAppResult> {
  try {
    if (!isCrmUuid(event.userId) || !isCrmUuid(event.sourceId)) {
      return { enqueued: false, reason: "disabled" };
    }

    const admin = createSupabaseAdminClient();
    let config: LeadWhatsAppConfig | null = overrideConfig
      ? normalizeLeadWhatsAppConfig(overrideConfig)
      : null;
    let fallbackAgentId: string | null = null;
    let resolvedSourceTitle = str(event.sourceTitle);

    if (event.sourceType === "funnel") {
      const siteRes = await admin
        .from("landings")
        .select("id, user_id, title, agent_id, draft_schema, published_schema")
        .eq("id", event.sourceId)
        .eq("user_id", event.userId)
        .maybeSingle();
      if (siteRes.error || !siteRes.data) {
        return { enqueued: false, reason: "disabled" };
      }
      const row = siteRes.data as Record<string, unknown>;
      fallbackAgentId = strOrNull(row.agent_id);
      if (!resolvedSourceTitle) resolvedSourceTitle = str(row.title) || "Сайт";
      if (!config) {
        // Prefer published config when set, fall back to draft config (matches LeadIntegrations pattern)
        config =
          readSiteWhatsAppConfig(row.draft_schema) ??
          readSiteWhatsAppConfig(row.published_schema);
      }
    }

    if (!config || !config.enabled) {
      return { enqueued: false, reason: "disabled" };
    }

    const phoneNormalized = normalizePhoneDigits(event.phone, event.defaultCountryCode);
    if (!phoneNormalized) {
      return { enqueued: false, reason: "invalid_phone" };
    }

    const resolved = await resolveAgentAndChannel(admin, {
      userId: event.userId,
      preferredAgentId: config.agentId || fallbackAgentId,
      preferredChannelId: config.channelId,
    });
    if (!resolved) {
      return { enqueued: false, reason: "no_channel" };
    }

    if (config.dedupeWindowHours > 0) {
      const cutoffIso = new Date(
        Date.now() - config.dedupeWindowHours * 60 * 60 * 1000,
      ).toISOString();
      const dupRes = await admin
        .from("lead_whatsapp_enrollments")
        .select("id")
        .eq("source_type", event.sourceType)
        .eq("source_id", event.sourceId)
        .eq("phone_normalized", phoneNormalized)
        .neq("status", "failed")
        .gte("created_at", cutoffIso)
        .limit(1)
        .maybeSingle();

      if (dupRes.error) {
        if (isMissingLeadWhatsAppTableError(dupRes.error)) {
          console.info(
            "[lead-whatsapp] table lead_whatsapp_enrollments not migrated yet; skipping enqueue",
          );
          return { enqueued: false, reason: "migration_pending" };
        }
        console.error("[lead-whatsapp] dedupe check", dupRes.error.message);
        return { enqueued: false, reason: "error" };
      }
      if (dupRes.data?.id) {
        return { enqueued: false, reason: "duplicate" };
      }
    }

    const stepsSnapshot = buildStepsSnapshot(config);
    const step0 = stepsSnapshot[0]!;
    const now = new Date();
    const nextRunAt = computeNextRunAt({
      stepIndex: 0,
      baseTime: now,
      delaySeconds: step0.delaySeconds ?? 45,
      scheduleMode: step0.scheduleMode,
      workStartHour: step0.workStartHour,
      workEndHour: step0.workEndHour,
      timezone: step0.timezone,
    }).toISOString();

    const leadContext = buildLeadContextJson(
      { ...event, sourceTitle: resolvedSourceTitle },
      phoneNormalized,
    );

    const insertRes = await admin
      .from("lead_whatsapp_enrollments")
      .insert({
        user_id: event.userId,
        source_type: event.sourceType,
        source_id: event.sourceId,
        submission_id: strOrNull(event.submissionId),
        deal_id: isCrmUuid(event.dealId) ? event.dealId : null,
        contact_id: isCrmUuid(event.contactId) ? event.contactId : null,
        conversation_id: null,
        agent_id: resolved.agent.id,
        channel_id: resolved.channelId,
        phone_normalized: phoneNormalized,
        lead_name: strOrNull(event.leadName)?.slice(0, 160) ?? null,
        lead_context: leadContext,
        steps_snapshot: stepsSnapshot,
        current_step: 0,
        status: "scheduled",
        next_run_at: nextRunAt,
        locked_at: null,
        sent_messages: [],
      })
      .select("id")
      .single();

    if (insertRes.error) {
      if (isMissingLeadWhatsAppTableError(insertRes.error)) {
        console.info(
          "[lead-whatsapp] table lead_whatsapp_enrollments not migrated yet; skipping enqueue",
        );
        return { enqueued: false, reason: "migration_pending" };
      }
      console.error("[lead-whatsapp] enqueue insert", insertRes.error.message);
      return { enqueued: false, reason: "error" };
    }

    return {
      enqueued: true,
      enrollmentId: String(insertRes.data.id),
      nextRunAt,
    };
  } catch (error) {
    if (isMissingLeadWhatsAppTableError(error)) {
      return { enqueued: false, reason: "migration_pending" };
    }
    console.error("[lead-whatsapp] enqueue error", error instanceof Error ? error.message : error);
    return { enqueued: false, reason: "error" };
  }
}

async function findExistingConversationByPhone(
  admin: SupabaseClient,
  input: {
    userId: string;
    integrationId: string;
    agentId: string;
    phoneNormalized: string;
  },
): Promise<{ id: string; is_bot_active: boolean | null; bot_paused_until: string | null } | null> {
  const candidates = [
    `${input.phoneNormalized}@s.whatsapp.net`,
    `${input.phoneNormalized}@c.us`,
  ];

  const byJid = await admin
    .from("conversations")
    .select("id, integration_id, agent_id, external_chat_id, is_bot_active, bot_paused_until")
    .eq("user_id", input.userId)
    .in("external_chat_id", candidates)
    .limit(10);

  if (!byJid.error && byJid.data) {
    const exact = byJid.data.find(
      (r) => String(r.integration_id ?? "") === input.integrationId,
    );
    if (exact?.id) {
      return {
        id: String(exact.id),
        is_bot_active: exact.is_bot_active as boolean | null,
        bot_paused_until: strOrNull(exact.bot_paused_until),
      };
    }
  }

  const tail = input.phoneNormalized.slice(-9);
  const byTail = await admin
    .from("conversations")
    .select("id, integration_id, agent_id, external_chat_id, contact_handle, is_bot_active, bot_paused_until")
    .eq("user_id", input.userId)
    .or(`external_chat_id.ilike.%${tail}%,contact_handle.ilike.%${tail}%`)
    .limit(20);

  if (!byTail.error && byTail.data) {
    const match = byTail.data.find((r) => {
      const sameChannel =
        String(r.integration_id ?? "") === input.integrationId ||
        String(r.agent_id ?? "") === input.agentId;
      if (!sameChannel) return false;
      const extDigits = str(r.external_chat_id).replace(/@.*/, "").replace(/\D/g, "");
      const handleDigits = str(r.contact_handle).replace(/@.*/, "").replace(/\D/g, "");
      return extDigits === input.phoneNormalized || handleDigits === input.phoneNormalized;
    });
    if (match?.id) {
      return {
        id: String(match.id),
        is_bot_active: match.is_bot_active as boolean | null,
        bot_paused_until: strOrNull(match.bot_paused_until),
      };
    }
  }

  return null;
}

async function insertMessageCompat(
  admin: SupabaseClient,
  payload: {
    user_id: string;
    conversation_id: string;
    role: "assistant";
    content: string;
    status: "sent" | "failed";
    external_message_id: string | null;
  },
): Promise<string | null> {
  let res = await admin.from("messages").insert(payload).select("id").maybeSingle();
  if (
    res.error &&
    /\buser_id\b/i.test(res.error.message) &&
    /(does not exist|schema cache)/i.test(res.error.message)
  ) {
    const { user_id: _omit, ...legacy } = payload;
    void _omit;
    res = await admin.from("messages").insert(legacy).select("id").maybeSingle();
  }
  return res.data?.id ? String(res.data.id) : null;
}

async function upsertConversationForSequence(
  admin: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    integrationId: string;
    externalChatId: string;
    contactName: string | null;
    contactHandle: string;
    preview: string;
    leadContext: LeadContextData | null;
    existingConversationId: string | null;
    enableBot: boolean;
  },
): Promise<string> {
  const nowIso = new Date().toISOString();
  const baseFields: Record<string, unknown> = {
    user_id: input.userId,
    agent_id: input.agentId,
    contact_handle: input.contactHandle,
    last_message_preview: input.preview.slice(0, 140),
    last_message_at: nowIso,
  };
  if (input.contactName) baseFields.contact_name = input.contactName.slice(0, 160);
  if (input.enableBot) {
    baseFields.is_bot_active = true;
    baseFields.bot_paused_until = null;
    baseFields.bot_paused_reason = null;
  }

  const targetConvId = input.existingConversationId;
  if (targetConvId) {
    const patchWithContext = input.leadContext
      ? { ...baseFields, lead_context: input.leadContext }
      : baseFields;
    const upd = await admin.from("conversations").update(patchWithContext).eq("id", targetConvId);
    if (upd.error && input.leadContext && isMissingLeadContextColumn(upd.error.message)) {
      await admin.from("conversations").update(baseFields).eq("id", targetConvId);
    }
    return targetConvId;
  }

  const insertPayload = input.leadContext
    ? {
        ...baseFields,
        integration_id: input.integrationId,
        external_chat_id: input.externalChatId,
        lead_context: input.leadContext,
      }
    : {
        ...baseFields,
        integration_id: input.integrationId,
        external_chat_id: input.externalChatId,
      };

  let inserted = await admin
    .from("conversations")
    .upsert(insertPayload, { onConflict: "integration_id,external_chat_id" })
    .select("id")
    .single();

  if (inserted.error && input.leadContext && isMissingLeadContextColumn(inserted.error.message)) {
    inserted = await admin
      .from("conversations")
      .upsert(
        {
          ...baseFields,
          integration_id: input.integrationId,
          external_chat_id: input.externalChatId,
        },
        { onConflict: "integration_id,external_chat_id" },
      )
      .select("id")
      .single();
  }

  if (inserted.error || !inserted.data?.id) {
    throw new Error(inserted.error?.message || "Не удалось создать диалог WhatsApp.");
  }
  return String(inserted.data.id);
}

/**
 * Unified AI message generator used by both production sequence delivery and dry-run test preview.
 */
export async function generateLeadWhatsAppAiMessage(input: {
  agentSystemPrompt: string | null;
  agentModel: string | null;
  stepIndex: 0 | 1 | 2;
  aiPrompt: string;
  language: string;
  sourceTitle: string;
  leadContextFormatted: string;
  previousMessages?: string[];
}): Promise<string> {
  const openai = getOpenAI();
  const configuredModel = normalizeAgentModel(input.agentModel);
  const model = configuredModel.includes("gpt-6") ? configuredModel : "gpt-4o-mini";
  const language = str(input.language).toLowerCase() || "ru";
  const languageInstruction =
    language.startsWith("sk")
      ? "Пиши строго на словацком языке (slovenčina)."
      : language.startsWith("en")
        ? "Write strictly in English."
        : "Пиши на языке заявки клиента (по умолчанию — русский).";

  const isFollowUp = input.stepIndex > 0;
  const previousTexts = (input.previousMessages ?? [])
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text, idx) => `Сообщение №${idx + 1}: ${text}`)
    .join("\n");

  const systemParts = [
    input.agentSystemPrompt?.trim() || "You are a helpful sales assistant.",
    "",
    isFollowUp
      ? `ЗАДАЧА: Напиши мягкое, естественное FOLLOW-UP сообщение №${input.stepIndex} в WhatsApp клиенту, который оставил заявку, но пока не ответил на предыдущее сообщение.`
      : "ЗАДАЧА: Напиши ПЕРВОЕ сообщение клиенту в WhatsApp сразу после его заявки с сайта/квиза.",
    "ПРАВИЛА:",
    "- Коротко (2–3 предложения), живо, дружелюбно, без канцелярита и спама.",
    "- БЕЗ Markdown (никаких **, #, списков и буллетов).",
    "- БЕЗ кавычек и пояснений — верни только готовый текст сообщения.",
    `- ${languageInstruction}`,
    isFollowUp
      ? "- Не повторяй дословно прошлое сообщение и не дави; предложи помощь или короткий уточняющий вопрос."
      : "- Естественно упомяни 1–2 детали из заявки (сайт/ответы квиза) и задай один лёгкий вопрос.",
  ];
  if (input.aiPrompt.trim()) {
    systemParts.push(`ДОПОЛНИТЕЛЬНОЕ ПОЖЕЛАНИЕ: ${input.aiPrompt.trim()}`);
  }

  const userParts = [
    "Контекст заявки клиента:",
    input.leadContextFormatted || `Сайт: ${input.sourceTitle}`,
  ];
  if (isFollowUp && previousTexts) {
    userParts.push("", "Ранее отправленные сообщения без ответа клиента:", previousTexts);
  }
  userParts.push("", "Сформируй текст сообщения для WhatsApp.");

  const completion = await openai.chat.completions.create({
    model,
    temperature: model.includes("gpt-6") ? 1 : 0.7,
    max_completion_tokens: 320,
    messages: [
      { role: "system", content: systemParts.join("\n") },
      { role: "user", content: userParts.join("\n") },
    ],
  });

  const text = (completion.choices[0]?.message?.content ?? "")
    .trim()
    .replace(/^["«“]|["»”]$/g, "")
    .trim();

  if (!text) {
    throw new Error("ИИ не вернул текст сообщения.");
  }
  return text.slice(0, 1500);
}

async function generateStepMessageText(input: {
  agent: AgentWhatsAppRow;
  step: LeadWhatsAppStepSnapshot;
  enrollment: LeadWhatsAppEnrollmentRow;
  leadContextData: LeadContextData;
}): Promise<string> {
  const ctx = asRecord(input.enrollment.lead_context);
  const answers = readAnswersFromContext(ctx);
  const sourceTitle = str(ctx.source_title) || "Сайт";
  const fieldsObj = asRecord(ctx.fields);
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(fieldsObj)) {
    if (typeof v === "string") fields[k] = v;
  }

  if (input.step.mode === "exact") {
    const picked = pickExactTextVariant(input.step.exactVariants);
    if (!picked) {
      throw new Error("Не задан ни один вариант текста сообщения.");
    }
    const rendered = renderLeadWhatsAppTemplate(picked.text, {
      leadName: input.enrollment.lead_name || strOrNull(ctx.lead_name),
      phone: strOrNull(ctx.phone) ?? `+${input.enrollment.phone_normalized}`,
      email: strOrNull(ctx.email),
      sourceTitle,
      answers,
      fields,
    });
    if (!rendered) {
      throw new Error("После подстановки переменных текст оказался пустым.");
    }
    return rendered;
  }

  return generateLeadWhatsAppAiMessage({
    agentSystemPrompt: input.agent.system_prompt,
    agentModel: input.agent.model,
    stepIndex: input.step.stepIndex,
    aiPrompt: input.step.aiPrompt,
    language: str(ctx.language).toLowerCase() || "ru",
    sourceTitle,
    leadContextFormatted: input.leadContextData.formatted || `Сайт: ${sourceTitle}`,
    previousMessages: (input.enrollment.sent_messages ?? []).map((m) => m.text),
  });
}

async function evaluateEnrollmentStopSignals(
  admin: SupabaseClient,
  enrollment: LeadWhatsAppEnrollmentRow,
): Promise<{
  stopReason: ReturnType<typeof evaluateFollowUpStopReason>;
  conversationId: string | null;
}> {
  let conversationId = enrollment.conversation_id;
  let conversationRow: { id: string; is_bot_active: boolean | null; bot_paused_until: string | null } | null = null;

  if (conversationId && isCrmUuid(conversationId)) {
    const convRes = await admin
      .from("conversations")
      .select("id, is_bot_active, bot_paused_until")
      .eq("id", conversationId)
      .maybeSingle();
    if (convRes.data) {
      conversationRow = {
        id: String(convRes.data.id),
        is_bot_active: convRes.data.is_bot_active as boolean | null,
        bot_paused_until: strOrNull(convRes.data.bot_paused_until),
      };
    }
  } else {
    conversationRow = await findExistingConversationByPhone(admin, {
      userId: enrollment.user_id,
      integrationId: enrollment.channel_id,
      agentId: enrollment.agent_id,
      phoneNormalized: enrollment.phone_normalized,
    });
    if (conversationRow) conversationId = conversationRow.id;
  }

  let clientRepliedAfterEnrollment = false;
  let managerSentMessageAfterEnrollment = false;

  if (conversationId) {
    const sentIds = new Set<string>();
    const sentExtIds = new Set<string>();
    for (const msg of enrollment.sent_messages ?? []) {
      if (msg.messageId) sentIds.add(msg.messageId);
      if (msg.externalMessageId) sentExtIds.add(msg.externalMessageId);
    }

    const msgRes = await admin
      .from("messages")
      .select("id, role, content, external_message_id, created_at")
      .eq("conversation_id", conversationId)
      .gt("created_at", enrollment.created_at)
      .order("created_at", { ascending: false })
      .limit(30);

    if (!msgRes.error && msgRes.data) {
      for (const row of msgRes.data) {
        const content = str(row.content);
        if (SYSTEM_BOT_MARKERS.has(content)) continue;
        if (row.role === "user") {
          clientRepliedAfterEnrollment = true;
          break;
        }
        if (row.role === "assistant") {
          const msgId = str(row.id);
          const extId = str(row.external_message_id);
          const isSequenceOwnMsg =
            (msgId && sentIds.has(msgId)) || (extId && sentExtIds.has(extId));
          if (!isSequenceOwnMsg) {
            managerSentMessageAfterEnrollment = true;
          }
        }
      }
    }

    if (conversationRow && conversationRow.is_bot_active === false) {
      managerSentMessageAfterEnrollment = true;
    }
  }

  let dealIsClosed = false;
  if (enrollment.deal_id && isCrmUuid(enrollment.deal_id)) {
    const dealRes = await admin
      .from("crm_deals")
      .select("id, closed_at, stage:crm_stages(stage_type)")
      .eq("id", enrollment.deal_id)
      .maybeSingle();

    if (!dealRes.error) {
      if (!dealRes.data) {
        dealIsClosed = true;
      } else {
        const rec = dealRes.data as Record<string, unknown>;
        const stageRaw = Array.isArray(rec.stage) ? rec.stage[0] : rec.stage;
        const stageType = str(asRecord(stageRaw).stage_type);
        if (rec.closed_at || stageType === "won" || stageType === "lost") {
          dealIsClosed = true;
        }
      }
    }
  }

  let automationDisabled = false;
  if (enrollment.source_type === "funnel") {
    const siteRes = await admin
      .from("landings")
      .select("draft_schema, published_schema")
      .eq("id", enrollment.source_id)
      .eq("user_id", enrollment.user_id)
      .maybeSingle();
    if (!siteRes.error && siteRes.data) {
      const cfg =
        readSiteWhatsAppConfig(siteRes.data.draft_schema) ??
        readSiteWhatsAppConfig(siteRes.data.published_schema);
      if (!cfg || !cfg.enabled) {
        automationDisabled = true;
      }
    }
  }

  const stopReason = evaluateFollowUpStopReason({
    clientRepliedAfterEnrollment,
    managerSentMessageAfterEnrollment,
    dealIsClosed,
    automationDisabled,
  });

  return { stopReason, conversationId };
}

async function markNoWhatsApp(
  admin: SupabaseClient,
  enrollment: LeadWhatsAppEnrollmentRow,
  reason: string,
): Promise<void> {
  const nowIso = new Date().toISOString();
  await admin
    .from("lead_whatsapp_enrollments")
    .update({
      status: "failed_no_whatsapp",
      next_run_at: null,
      locked_at: null,
      last_error: reason.slice(0, 400),
      updated_at: nowIso,
    })
    .eq("id", enrollment.id);

  if (enrollment.deal_id && isCrmUuid(enrollment.deal_id)) {
    await recordDealActivityCore(admin, {
      userId: enrollment.user_id,
      dealId: enrollment.deal_id,
      contactId: enrollment.contact_id,
      type: "automation_notice",
      body: `WhatsApp: номер +${enrollment.phone_normalized} не найден в WhatsApp — рекомендуется позвонить клиенту`,
      metadata: {
        channel: "whatsapp",
        source: "lead_whatsapp_followup",
        enrollmentId: enrollment.id,
        status: "failed_no_whatsapp",
        phone: `+${enrollment.phone_normalized}`,
        reason,
      },
      authorName: "Автоотправка WhatsApp",
    }).catch(() => {});
  }
}

export type ProcessEnrollmentOutcome =
  | "sent"
  | "completed"
  | "stopped"
  | "failed_no_whatsapp"
  | "failed";

/**
 * Processes a single already-claimed (`status = 'processing'`) enrollment row.
 */
export async function processLeadWhatsAppEnrollment(
  admin: SupabaseClient,
  enrollment: LeadWhatsAppEnrollmentRow,
): Promise<ProcessEnrollmentOutcome> {
  const nowIso = new Date().toISOString();
  const steps = Array.isArray(enrollment.steps_snapshot) ? enrollment.steps_snapshot : [];
  const stepIndex = Number(enrollment.current_step ?? 0);
  const step = steps[stepIndex];

  if (!step) {
    await admin
      .from("lead_whatsapp_enrollments")
      .update({
        status: "completed",
        next_run_at: null,
        locked_at: null,
        updated_at: nowIso,
      })
      .eq("id", enrollment.id);
    return "completed";
  }

  try {
    // 1. Before follow-up steps (1 & 2), verify all auto-stop conditions
    let linkedConversationId = enrollment.conversation_id;
    if (stepIndex >= 1) {
      const { stopReason, conversationId } = await evaluateEnrollmentStopSignals(admin, enrollment);
      if (conversationId) linkedConversationId = conversationId;
      if (stopReason) {
        await admin
          .from("lead_whatsapp_enrollments")
          .update({
            status: stopReason,
            conversation_id: linkedConversationId,
            next_run_at: null,
            locked_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", enrollment.id);
        return "stopped";
      }
    }

    // 2. Load agent & channel credentials
    const resolved = await resolveAgentAndChannel(admin, {
      userId: enrollment.user_id,
      preferredAgentId: enrollment.agent_id,
      preferredChannelId: enrollment.channel_id,
    });
    if (!resolved) {
      await admin
        .from("lead_whatsapp_enrollments")
        .update({
          status: "failed",
          next_run_at: null,
          locked_at: null,
          last_error: "Канал WhatsApp или агент не найден / отключён.",
          updated_at: new Date().toISOString(),
        })
        .eq("id", enrollment.id);
      return "failed";
    }

    const { agent, channelId, instanceId, apiToken } = resolved;
    const isQr = isEvolutionInstance(instanceId);

    // 3. Before Step 0, check if the phone number is registered on WhatsApp (Evolution API)
    let externalChatId = isQr
      ? `${enrollment.phone_normalized}@s.whatsapp.net`
      : `${enrollment.phone_normalized}@c.us`;

    if (isQr && stepIndex === 0) {
      const check = await checkWhatsAppNumber(instanceId, enrollment.phone_normalized);
      if (check.supported && !check.exists) {
        await markNoWhatsApp(admin, enrollment, "Номер не найден в WhatsApp");
        return "failed_no_whatsapp";
      }
      if (check.jid) externalChatId = check.jid;
    }

    // 4. Build lead context and generate message text (AI or exact template)
    const leadContextData = toConversationLeadContext(enrollment);
    const messageText = await generateStepMessageText({
      agent,
      step,
      enrollment,
      leadContextData,
    });

    // 5. Find existing conversation to avoid splitting threads
    if (!linkedConversationId) {
      const existing = await findExistingConversationByPhone(admin, {
        userId: enrollment.user_id,
        integrationId: channelId,
        agentId: agent.id,
        phoneNormalized: enrollment.phone_normalized,
      });
      if (existing) linkedConversationId = existing.id;
    }

    if (isQr) {
      await sendTypingPresence(instanceId, enrollment.phone_normalized, 1800);
    }

    // 6. Upsert conversation with quiz answers context (Step 0 sets lead_context & enables AI bot)
    const conversationId = await upsertConversationForSequence(admin, {
      userId: enrollment.user_id,
      agentId: agent.id,
      integrationId: channelId,
      externalChatId,
      contactName: enrollment.lead_name,
      contactHandle: `+${enrollment.phone_normalized}`,
      preview: messageText,
      leadContext: stepIndex === 0 ? leadContextData : null,
      existingConversationId: linkedConversationId,
      enableBot: stepIndex === 0,
    });

    // 7. Pre-insert message BEFORE send so Evolution fromMe echo never pauses the bot
    const placeholderId = await insertMessageCompat(admin, {
      user_id: enrollment.user_id,
      conversation_id: conversationId,
      role: "assistant",
      content: messageText,
      status: "sent",
      external_message_id: null,
    });

    // 8. Send via existing WhatsApp transport (Evolution API / Green API)
    let outboundId: string | null = null;
    try {
      outboundId = await sendConnectedWhatsApp(instanceId, apiToken, externalChatId, messageText);
    } catch (sendErr) {
      if (placeholderId) {
        await admin.from("messages").delete().eq("id", placeholderId);
      }
      const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
      if (isNoWhatsAppProviderError(errMsg)) {
        await markNoWhatsApp(admin, enrollment, errMsg);
        return "failed_no_whatsapp";
      }
      await admin
        .from("lead_whatsapp_enrollments")
        .update({
          status: "failed",
          conversation_id: conversationId,
          next_run_at: null,
          locked_at: null,
          last_error: errMsg.slice(0, 400),
          updated_at: new Date().toISOString(),
        })
        .eq("id", enrollment.id);
      return "failed";
    }

    if (placeholderId && outboundId) {
      await admin
        .from("messages")
        .update({ external_message_id: outboundId })
        .eq("id", placeholderId);
    }

    const sentAtIso = new Date().toISOString();
    await admin
      .from("conversations")
      .update({
        last_message_preview: messageText.slice(0, 140),
        last_message_at: sentAtIso,
      })
      .eq("id", conversationId);

    await markAgentReplied(admin, conversationId).catch(() => {});

    // 9. Glue conversation to CRM deal so it appears in Deal Card «Переписка»
    if (enrollment.deal_id && isCrmUuid(enrollment.deal_id)) {
      const dealUpdate = await admin
        .from("crm_deals")
        .update({
          conversation_id: conversationId,
          agent_id: agent.id,
          updated_at: sentAtIso,
        })
        .eq("id", enrollment.deal_id)
        .eq("user_id", enrollment.user_id);
      if (dealUpdate.error && /\bagent_id\b/i.test(dealUpdate.error.message)) {
        await admin
          .from("crm_deals")
          .update({ conversation_id: conversationId, updated_at: sentAtIso })
          .eq("id", enrollment.deal_id)
          .eq("user_id", enrollment.user_id);
      }

      const activityText =
        stepIndex === 0
          ? "WhatsApp: отправлено первое сообщение по заявке"
          : `WhatsApp: отправлен дожим №${stepIndex}`;

      await recordDealActivityCore(admin, {
        userId: enrollment.user_id,
        dealId: enrollment.deal_id,
        contactId: enrollment.contact_id,
        type: "automation_notice",
        body: activityText,
        metadata: {
          channel: "whatsapp",
          source: "lead_whatsapp_followup",
          enrollmentId: enrollment.id,
          stepIndex,
          agentId: agent.id,
          agentName: agent.name,
          conversationId,
          messagePreview: messageText.slice(0, 300),
        },
        authorName: "Автоотправка WhatsApp",
      }).catch(() => {});
    }

    // 10. Advance enrollment state and schedule next follow-up (if any)
    const sentMessages: LeadWhatsAppSentMessage[] = [
      ...(Array.isArray(enrollment.sent_messages) ? enrollment.sent_messages : []),
      {
        stepIndex,
        text: messageText,
        sentAt: sentAtIso,
        messageId: placeholderId,
        externalMessageId: outboundId,
      },
    ];
    const nextStepIndex = stepIndex + 1;
    const nextStep = steps[nextStepIndex];

    if (nextStep) {
      const nextRunAt = computeNextRunAt({
        stepIndex: nextStepIndex,
        baseTime: new Date(sentAtIso),
        delayMinutes: nextStep.delayMinutes ?? 120,
        scheduleMode: "working_hours",
        workStartHour: nextStep.workStartHour,
        workEndHour: nextStep.workEndHour,
        timezone: nextStep.timezone,
      }).toISOString();

      await admin
        .from("lead_whatsapp_enrollments")
        .update({
          conversation_id: conversationId,
          sent_messages: sentMessages,
          current_step: nextStepIndex,
          status: "scheduled",
          next_run_at: nextRunAt,
          locked_at: null,
          last_error: null,
          updated_at: sentAtIso,
        })
        .eq("id", enrollment.id);

      return "sent";
    }

    await admin
      .from("lead_whatsapp_enrollments")
      .update({
        conversation_id: conversationId,
        sent_messages: sentMessages,
        current_step: nextStepIndex,
        status: "completed",
        next_run_at: null,
        locked_at: null,
        last_error: null,
        updated_at: sentAtIso,
      })
      .eq("id", enrollment.id);

    return "completed";
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[lead-whatsapp] process error", enrollment.id, errMsg);
    await admin
      .from("lead_whatsapp_enrollments")
      .update({
        status: "failed",
        next_run_at: null,
        locked_at: null,
        last_error: errMsg.slice(0, 400),
        updated_at: new Date().toISOString(),
      })
      .eq("id", enrollment.id);
    return "failed";
  }
}

/**
 * Lightweight non-blocking auto-stop triggered from inbound WhatsApp webhooks.
 * Stops all scheduled enrollments matching `conversationId` or `(channelId, phoneNormalized)`.
 */
export async function stopLeadWhatsAppEnrollmentsOnClientReply(
  admin: SupabaseClient,
  input: {
    conversationId?: string | null;
    channelId?: string | null;
    phoneRaw?: string | null;
  },
): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    const convId = strOrNull(input.conversationId);
    if (convId && isCrmUuid(convId)) {
      const res = await admin
        .from("lead_whatsapp_enrollments")
        .update({
          status: "stopped_replied",
          next_run_at: null,
          locked_at: null,
          updated_at: nowIso,
        })
        .eq("conversation_id", convId)
        .eq("status", "scheduled");
      if (res.error && isMissingLeadWhatsAppTableError(res.error)) return;
    }

    const channelId = strOrNull(input.channelId);
    const digits = str(input.phoneRaw).replace(/@.*/, "").replace(/\D/g, "");
    if (channelId && isCrmUuid(channelId) && digits.length >= 7) {
      const res = await admin
        .from("lead_whatsapp_enrollments")
        .update({
          status: "stopped_replied",
          next_run_at: null,
          locked_at: null,
          updated_at: nowIso,
        })
        .eq("channel_id", channelId)
        .eq("phone_normalized", digits)
        .eq("status", "scheduled");
      if (res.error && isMissingLeadWhatsAppTableError(res.error)) return;
    }
  } catch (error) {
    if (isMissingLeadWhatsAppTableError(error)) return;
    console.error("[lead-whatsapp] stop on reply", error instanceof Error ? error.message : error);
  }
}

/**
 * Lightweight non-blocking auto-stop triggered when a manager replies manually.
 */
export async function stopLeadWhatsAppEnrollmentsOnManagerReply(
  admin: SupabaseClient,
  input: { conversationId?: string | null },
): Promise<void> {
  try {
    const convId = strOrNull(input.conversationId);
    if (!convId || !isCrmUuid(convId)) return;
    const res = await admin
      .from("lead_whatsapp_enrollments")
      .update({
        status: "stopped_manager",
        next_run_at: null,
        locked_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("conversation_id", convId)
      .eq("status", "scheduled");
    if (res.error && isMissingLeadWhatsAppTableError(res.error)) return;
  } catch (error) {
    if (isMissingLeadWhatsAppTableError(error)) return;
    console.error("[lead-whatsapp] stop on manager reply", error instanceof Error ? error.message : error);
  }
}
