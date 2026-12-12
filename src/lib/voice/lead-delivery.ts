import "server-only";

import { Resend } from "resend";

import { sendTelegramNotification } from "@/lib/telegram-notify";
import {
  normalizeGoogleAppsScriptUrl,
  parseEmailRecipients,
  renderVoiceLeadEmail,
  renderVoiceTelegramMessage,
  type VoiceLeadTemplateData,
} from "@/lib/voice/lead-integrations";

export async function sendVoiceTelegram(chatId: string, lead: VoiceLeadTemplateData, template?: string) {
  const target = chatId.trim();
  if (!/^-?\d{5,20}$/.test(target)) {
    return {
      ok: false as const,
      error: "Chat ID выглядит неверно. Нужно число с минусом, например -1001234567890.",
    };
  }
  const sent = await sendTelegramNotification(target, renderVoiceTelegramMessage(template, lead));
  if (sent.ok) return sent;
  return { ok: false as const, error: mapTelegramError(sent.error) };
}

export async function sendVoiceEmail(
  config: { recipients: string; subject?: string; template?: string },
  lead: VoiceLeadTemplateData,
) {
  const parsed = parseEmailRecipients(config.recipients);
  if (lead.test && parsed.invalid.length > 0) {
    return { ok: false as const, error: `Неверный формат email: ${parsed.invalid.slice(0, 3).join(", ")}` };
  }
  if (parsed.valid.length === 0) {
    return {
      ok: false as const,
      error:
        parsed.invalid.length > 0
          ? `Неверный формат email: ${parsed.invalid[0]}`
          : "Укажите хотя бы один корректный email получателя.",
    };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  if (!apiKey) {
    console.warn("[voice-email] RESEND_API_KEY не задан.");
    return { ok: false as const, error: "Почтовый сервис не настроен: не задан RESEND_API_KEY." };
  }

  const rendered = renderVoiceLeadEmail({
    subject: config.subject,
    template: config.template,
    lead,
  });

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from: resolveLeadsEmailFrom(),
      to: parsed.valid,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      ...(rendered.replyTo ? { replyTo: rendered.replyTo } : {}),
    });
    if (error) {
      console.error("[voice-email]", error.message);
      return { ok: false as const, error: error.message };
    }
    return { ok: true as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось отправить письмо.";
    console.error("[voice-email]", message);
    return { ok: false as const, error: message };
  }
}

export async function sendVoiceSheet(webhookUrl: string, lead: VoiceLeadTemplateData) {
  const url = normalizeGoogleAppsScriptUrl(webhookUrl);
  if (!url) {
    return {
      ok: false as const,
      error: "Нужен URL веб-приложения вида https://script.google.com/macros/s/.../exec.",
    };
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: lead.date,
        agent: lead.agentName,
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        summary: lead.summary,
        transcript: lead.transcript,
        source: lead.source,
      }),
      signal: AbortSignal.timeout(12000),
    });

    const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim();
    if (detail.startsWith("{")) {
      try {
        const parsed = JSON.parse(detail) as { ok?: unknown; error?: unknown };
        if (parsed.ok === false) {
          return {
            ok: false as const,
            error:
              typeof parsed.error === "string" && parsed.error.trim()
                ? parsed.error.trim().slice(0, 180)
                : "Скрипт таблицы отклонил запрос.",
          };
        }
        if (parsed.ok === true) return { ok: true as const };
      } catch {
        // Fallback to raw response checks below
      }
    }
    if (/"ok"\s*:\s*true/.test(detail)) return { ok: true as const };
    if (!response.ok || looksLikeHtml(detail)) {
      return { ok: false as const, error: mapSheetError(detail, response.status) };
    }
    return { ok: true as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось отправить строку в таблицу.";
    console.error("[voice-sheets]", message);
    return { ok: false as const, error: message };
  }
}

function resolveLeadsEmailFrom() {
  return (
    process.env.LEADS_EMAIL_FROM?.trim() ||
    process.env.RESEND_FROM_EMAIL?.trim() ||
    process.env.RESEND_FROM?.trim() ||
    "STRIKE <leads@strikeplatform.io>"
  );
}

function looksLikeHtml(detail: string) {
  return /^\s*</.test(detail) || /<!doctype html/i.test(detail);
}

function mapSheetError(detail: string, status: number) {
  if (/accounts\.google\.com|Authorization needed/i.test(detail)) {
    return "Веб-приложение закрыто. При развёртывании укажите доступ «Все».";
  }
  if (looksLikeHtml(detail)) {
    return "Google не принял строку. Проверьте URL веб-приложения и что при развёртывании выбран доступ «Все».";
  }
  const text = detail.replace(/\s+/g, " ").trim();
  return text.slice(0, 180) || `Таблица ответила ${status}.`;
}

function mapTelegramError(error: string) {
  const text = error.toLowerCase();
  if (text.includes("telegram_bot_token")) return "Уведомления бота временно недоступны.";
  if (text.includes("chat not found") || text.includes("chat_id")) {
    return "Telegram не нашёл группу. Проверьте Chat ID: число с минусом, например -1001234567890.";
  }
  if (text.includes("kicked") || text.includes("not a member") || text.includes("forbidden")) {
    return "Добавьте @StrikeNotifyBot в группу и разрешите ему отправлять сообщения.";
  }
  return error;
}
