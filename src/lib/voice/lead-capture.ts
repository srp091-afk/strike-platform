import "server-only";

import type OpenAI from "openai";

import { sendLeadEmail } from "@/lib/email-notify";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { sendTelegramNotification } from "@/lib/telegram-notify";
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
  originHost: string | null;
  pageUrl: string | null;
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

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function formatTelegramMessage(input: {
  agentName: string;
  reason: string;
  originHost: string | null;
  fields: Record<string, string>;
  transcript: VoiceTranscriptEntry[];
}) {
  const lines = [
    "<b>Новый лид (Голосовой агент)</b>",
    `<b>Агент:</b> ${escapeHtml(input.agentName)}`,
    `<b>Причина:</b> ${escapeHtml(input.reason)}`,
  ];
  if (input.originHost) lines.push(`<b>Сайт:</b> ${escapeHtml(input.originHost)}`);

  const entries = Object.entries(input.fields);
  if (entries.length > 0) {
    lines.push("", "<b>Собранные данные</b>");
    for (const [key, value] of entries) {
      lines.push(`• ${escapeHtml(key)}: ${escapeHtml(value)}`);
    }
  }

  const recent = input.transcript.slice(-8);
  if (recent.length > 0) {
    lines.push("", "<b>Транскрипт</b>");
    for (const item of recent) {
      const who = item.role === "user" ? "Клиент" : "Агент";
      lines.push(`${who}: ${escapeHtml(item.text.slice(0, 220))}`);
    }
  }

  return lines.join("\n").slice(0, 3900);
}

/**
 * Обрабатывает вызов `notify_manager` в голосовом диалоге:
 * - сохраняет лид в `site_submissions` (`source_type = 'voice'`, `agent_id`), обновляя запись при повторном вызове в сессии;
 * - отправляет уведомление в Telegram и/или Email с транскриптом разговора;
 * - не бросает исключение наружу, чтобы не прервать устный ответ клиенту.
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

  let crmSaved = false;
  let notified = false;
  const admin = createSupabaseAdminClient();

  if (agent.config.crm_leads_enabled) {
    try {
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
      } else {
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
          await admin
            .from("voice_sessions")
            .update({
              lead_captured: true,
              lead_submission_id: String(inserted.data.id),
            })
            .eq("id", session.id);
        } else if (inserted.error) {
          console.error("[voice lead] site_submissions insert", inserted.error.message);
        }
      }
    } catch (error) {
      console.error("[voice lead] crm", error instanceof Error ? error.message : error);
    }
  } else {
    await admin.from("voice_sessions").update({ lead_captured: true }).eq("id", session.id);
  }

  if (agent.config.notify_on_lead) {
    try {
      if (agent.telegramChatId) {
        const tg = await sendTelegramNotification(
          agent.telegramChatId,
          formatTelegramMessage({
            agentName: agent.name,
            reason: parsed.event_reason,
            originHost: session.originHost,
            fields: parsed.extracted_data,
            transcript: input.transcript,
          }),
        );
        if (tg.ok) notified = true;
      }

      if (agent.notifyEmailEnabled && agent.notifyEmailAddress) {
        const email = await sendLeadEmail({
          to: agent.notifyEmailAddress,
          agentName: agent.name,
          reason: parsed.event_reason,
          channel: "Голосовой виджет",
          clientName: contactName || null,
          contact: contactPhone || contactEmail || session.originHost || "Посетитель сайта",
          contactUrl: session.pageUrl || null,
          fields: parsed.extracted_data,
          paused: false,
          history: input.transcript.slice(-14).map((item) => ({
            role: item.role,
            content: item.text,
          })),
        });
        if (email.ok) notified = true;
      }
    } catch (error) {
      console.error("[voice lead] notify", error instanceof Error ? error.message : error);
    }
  }

  return { ok: true, crmSaved, notified };
}
