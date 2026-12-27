import "server-only";

import type OpenAI from "openai";

import { ingestLeadToCrm } from "@/lib/crm/ingest";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { dispatchVoiceLeadCaptured } from "@/lib/voice/integrations-dispatch";
import { sendVoiceEmail, sendVoiceSheet, sendVoiceTelegram } from "@/lib/voice/lead-delivery";
import {
  isVoiceTelegramEnabled,
  resolveVoiceEmailRecipients,
  type VoiceLeadTemplateData,
} from "@/lib/voice/lead-integrations";
import type { VoiceAgentConfig, VoiceTranscriptEntry } from "@/lib/voice/types";

const notifyDescription =
  "Сохранить лид клиента в CRM и уведомить менеджера. Вызывай, когда клиент оставил контакт (телефон, email, мессенджер), записался или попросил связаться с живым менеджером.";

const notifyParameters = {
  type: "object",
  additionalProperties: false,
  properties: {
    event_reason: {
      type: "string",
      description: "Краткая причина передачи лида менеджеру.",
    },
    extracted_data: {
      type: "object",
      description: "Собранные из диалога данные: name (имя), phone (телефон), email, интерес/услуга и любые другие поля.",
      additionalProperties: { type: "string" },
    },
  },
  required: ["event_reason", "extracted_data"],
};

export const VOICE_NOTIFY_MANAGER_CHAT_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "notify_manager",
    description: notifyDescription,
    parameters: notifyParameters,
  },
};

export const VOICE_NOTIFY_MANAGER_RESPONSE_TOOL: OpenAI.Responses.FunctionTool = {
  type: "function",
  name: "notify_manager",
  description: notifyDescription,
  parameters: notifyParameters,
  strict: false,
};

export const VOICE_LEAD_SYSTEM_RULE = `ПРАВИЛО ФИКСАЦИИ ЛИДОВ:
Тебе доступна функция notify_manager. Вызывай её, как только клиент назвал контактные данные (телефон, email или мессенджер) либо попросил передать заявку менеджеру. В extracted_data передавай ключи name, phone, email и дополнительные детали запроса. После вызова коротко подтверди клиенту устно, что заявка передана.`;

export type VoiceLeadAgentInfo = {
  id: string;
  userId: string;
  name: string;
  telegramChatId: string | null;
  notifyEmailEnabled: boolean;
  notifyEmailAddress: string | null;
  config: VoiceAgentConfig;
};

export type VoiceLeadSessionInfo = {
  id: string;
  source?: "widget" | "demo";
  originHost: string | null;
  pageUrl: string | null;
  startedAt?: string;
  language?: string | null;
};

function parseArgs(raw: string): { event_reason: string; extracted_data: Record<string, string> } | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const event_reason =
      typeof record.event_reason === "string" && record.event_reason.trim()
        ? record.event_reason.trim().slice(0, 500)
        : "Заявка из голосового виджета";

    const rawData =
      record.extracted_data && typeof record.extracted_data === "object" && !Array.isArray(record.extracted_data)
        ? (record.extracted_data as Record<string, unknown>)
        : {};
    const extracted_data: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawData)) {
      const k = key.trim().slice(0, 80);
      const v =
        typeof value === "string"
          ? value.trim()
          : typeof value === "number" || typeof value === "boolean"
            ? String(value)
            : "";
      if (k && v) extracted_data[k] = v.slice(0, 500);
    }
    return { event_reason, extracted_data };
  } catch {
    return null;
  }
}

function pickField(fields: Record<string, string>, candidates: string[]): string {
  for (const [key, value] of Object.entries(fields)) {
    const lower = key.toLowerCase();
    if (candidates.some((candidate) => lower === candidate || lower.includes(candidate))) {
      return value.trim();
    }
  }
  return "";
}

function formatSummaryText(reason: string, fields: Record<string, string>): string {
  const detailPairs = Object.entries(fields).map(([key, value]) => `${key}: ${value}`);
  return [reason, ...detailPairs].filter(Boolean).join("\n").slice(0, 1200);
}

/**
 * Обрабатывает фиксацию лида в голосовом диалоге:
 * - сохраняет лид в `site_submissions` (`source_type = 'voice'`, `agent_id`), обновляя запись при повторном вызове в сессии;
 * - параллельно доставляет уведомления в Telegram, на Email (до 10 получателей) и в Google Таблицы без блокировки устного ответа.
 */
export async function captureVoiceLead(input: {
  agent: VoiceLeadAgentInfo;
  session: VoiceLeadSessionInfo;
  argsRaw: string;
  transcript: VoiceTranscriptEntry[];
}): Promise<{ ok: boolean; crmSaved: boolean; notified: boolean }> {
  const parsed = parseArgs(input.argsRaw);
  if (!parsed) {
    return { ok: false, crmSaved: false, notified: false };
  }

  const { agent, session } = input;
  const contactName = pickField(parsed.extracted_data, ["name", "имя", "клиент", "фио"]).slice(0, 120);
  const contactPhone = pickField(parsed.extracted_data, ["phone", "телефон", "тел", "номер", "whatsapp"]).slice(0, 32);
  const contactEmail = pickField(parsed.extracted_data, ["email", "e-mail", "почта", "mail"]).slice(0, 160);
  const messenger = pickField(parsed.extracted_data, ["messenger", "мессенджер", "telegram"]).slice(0, 40);

  const answers = [
    {
      questionId: "voice_reason",
      questionTitle: "Причина обращения",
      answerText: parsed.event_reason,
    },
    ...Object.entries(parsed.extracted_data).map(([key, value], index) => ({
      questionId: `voice_field_${index}`,
      questionTitle: key,
      answerText: value,
    })),
  ];

  const transcriptText = input.transcript
    .slice(-20)
    .map((item) => `${item.role === "user" ? "Клиент" : "Агент"}: ${item.text}`)
    .join("\n")
    .slice(0, 3500);

  const notes = [
    `Причина: ${parsed.event_reason}`,
    session.originHost ? `Домен: ${session.originHost}` : "",
    transcriptText ? `\nТранскрипт:\n${transcriptText}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);

  const leadData: VoiceLeadTemplateData = {
    agentId: agent.id,
    agentName: agent.name,
    name: contactName,
    phone: contactPhone,
    email: contactEmail,
    summary: formatSummaryText(parsed.event_reason, parsed.extracted_data),
    transcript: input.transcript
      .slice(-12)
      .map((item) => `${item.role === "user" ? "Клиент" : "Агент"}: ${item.text.slice(0, 260)}`)
      .join("\n")
      .slice(0, 2200),
    date: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
    source: session.pageUrl || session.originHost || "Голосовой виджет",
  };

  let crmSaved = false;
  let notified = false;
  const admin = createSupabaseAdminClient();
  const startedAtIso = session.startedAt || new Date().toISOString();
  const startedMs = Date.parse(startedAtIso);
  const durationSec = Number.isFinite(startedMs) ? Math.max(0, Math.round((Date.now() - startedMs) / 1000)) : 0;

  const crmTask = (async () => {
    if (!agent.config.crm_leads_enabled) {
      await admin.from("voice_sessions").update({ lead_captured: true }).eq("id", session.id);
      return;
    }

    const existingSession = await admin
      .from("voice_sessions")
      .select("lead_submission_id")
      .eq("id", session.id)
      .maybeSingle();

    const existingLeadId =
      typeof existingSession.data?.lead_submission_id === "string" ? existingSession.data.lead_submission_id : null;

    if (existingLeadId) {
      const updated = await admin
        .from("site_submissions")
        .update({
          ...(contactName ? { contact_name: contactName } : {}),
          ...(contactPhone ? { contact_phone: contactPhone } : {}),
          ...(contactEmail ? { contact_email: contactEmail } : {}),
          ...(messenger ? { preferred_messenger: messenger } : {}),
          answers,
          notes,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingLeadId)
        .eq("user_id", agent.userId);
      crmSaved = !updated.error;
      if (crmSaved) {
        await ingestLeadToCrm({
          userId: agent.userId,
          agentId: agent.id,
          pipelineId: agent.config.crm_pipeline_id,
          stageId: agent.config.crm_stage_id,
          dedupeOpenDeal: agent.config.crm_dedupe_open_deal,
          legacyLeadId: existingLeadId,
          source: "voice_agent",
          sourceLabel: `Голосовой агент: ${agent.name}`.slice(0, 160),
          name: contactName,
          phone: contactPhone,
          email: contactEmail,
          messenger,
          answers: {
            items: answers,
            ...(session.pageUrl ? { pageUrl: session.pageUrl } : {}),
            ...(messenger ? { messenger } : {}),
            eventReason: parsed.event_reason,
            extractedData: parsed.extracted_data,
          },
          notes,
          voiceSessionId: session.id,
          callDurationSec: durationSec,
          callTranscript: input.transcript,
        });
      }
      return;
    }

    const inserted = await admin
      .from("site_submissions")
      .insert({
        site_id: null,
        agent_id: agent.id,
        user_id: agent.userId,
        site_type: "voice",
        source_type: "voice",
        source_title: `Голосовой агент: ${agent.name}`.slice(0, 160),
        status: "new",
        contact_name: contactName || null,
        contact_phone: contactPhone || null,
        contact_email: contactEmail || null,
        preferred_messenger: messenger || null,
        answers,
        notes,
        page_url: session.pageUrl?.slice(0, 500) || null,
        meta: {
          voiceSessionId: session.id,
          originHost: session.originHost,
          eventReason: parsed.event_reason,
        },
        updated_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (!inserted.error && inserted.data?.id) {
      crmSaved = true;
      const newLeadId = String(inserted.data.id);
      await admin
        .from("voice_sessions")
        .update({
          lead_captured: true,
          lead_submission_id: newLeadId,
        })
        .eq("id", session.id);
      await ingestLeadToCrm({
        userId: agent.userId,
        agentId: agent.id,
        pipelineId: agent.config.crm_pipeline_id,
        stageId: agent.config.crm_stage_id,
        dedupeOpenDeal: agent.config.crm_dedupe_open_deal,
        legacyLeadId: newLeadId,
        source: "voice_agent",
        sourceLabel: `Голосовой агент: ${agent.name}`.slice(0, 160),
        name: contactName,
        phone: contactPhone,
        email: contactEmail,
        messenger,
        answers: {
          items: answers,
          ...(session.pageUrl ? { pageUrl: session.pageUrl } : {}),
          ...(messenger ? { messenger } : {}),
          eventReason: parsed.event_reason,
          extractedData: parsed.extracted_data,
        },
        notes,
        voiceSessionId: session.id,
        callDurationSec: durationSec,
        callTranscript: input.transcript,
      });
    } else if (inserted.error) {
      console.error("[voice lead] site_submissions insert", inserted.error.message);
    }
  })().catch((error) => {
    console.error("[voice lead] crm", error instanceof Error ? error.message : error);
  });

  const tasks: Promise<void>[] = [crmTask];

  if (isVoiceTelegramEnabled(agent.config, agent.telegramChatId) && agent.telegramChatId?.trim()) {
    tasks.push(
      sendVoiceTelegram(agent.telegramChatId, leadData, agent.config.telegram_template)
        .then((res) => {
          if (res.ok) notified = true;
          else console.error("[voice-telegram]", res.error);
        })
        .catch((error) => {
          console.error("[voice-telegram]", error instanceof Error ? error.message : error);
        }),
    );
  }

  const emailRecipients = resolveVoiceEmailRecipients(agent.config.email_recipients, agent.notifyEmailAddress);
  if (agent.notifyEmailEnabled && emailRecipients) {
    tasks.push(
      sendVoiceEmail(
        {
          recipients: emailRecipients,
          subject: agent.config.email_subject,
          template: agent.config.email_template,
        },
        leadData,
      )
        .then((res) => {
          if (res.ok) notified = true;
          else console.error("[voice-email]", res.error);
        })
        .catch((error) => {
          console.error("[voice-email]", error instanceof Error ? error.message : error);
        }),
    );
  }

  if (agent.config.sheets_enabled && agent.config.sheets_webhook_url.trim()) {
    tasks.push(
      sendVoiceSheet(agent.config.sheets_webhook_url, leadData)
        .then((res) => {
          if (res.ok) notified = true;
          else console.error("[voice-sheets]", res.error);
        })
        .catch((error) => {
          console.error("[voice-sheets]", error instanceof Error ? error.message : error);
        }),
    );
  }

  tasks.push(
    dispatchVoiceLeadCaptured({
      agentId: agent.id,
      agentName: agent.name,
      sessionId: session.id,
      source: session.source === "demo" ? "demo" : "widget",
      originHost: session.originHost,
      pageUrl: session.pageUrl,
      language: session.language ?? agent.config.language,
      durationSec,
      startedAt: startedAtIso,
      lead: {
        name: contactName || null,
        phone: contactPhone || null,
        email: contactEmail || null,
        messenger: messenger || null,
        reason: parsed.event_reason || null,
        extractedData: parsed.extracted_data,
      },
      summary: leadData.summary,
      transcript: input.transcript,
      integrationsConfig: agent.config.integrations,
    })
      .then((ok) => {
        if (ok) notified = true;
      })
      .catch((error) => {
        console.error("[voice-external-crm]", error instanceof Error ? error.message : error);
      }),
  );

  await Promise.allSettled(tasks);

  return { ok: true, crmSaved, notified };
}
