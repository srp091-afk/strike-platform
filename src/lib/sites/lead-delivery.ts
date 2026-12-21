import "server-only";

import { Resend } from "resend";

import { resolveFreeSitesLeadLimit } from "@/lib/billing/sites-plans";
import type { CrmAnswer } from "@/lib/crm/leads";
import { renderTelegramNotice } from "@/lib/sites/contact-channels";
import { parseEmailRecipients, renderSiteLeadEmail } from "@/lib/sites/email-lead";
import type { QuizIntegrations } from "@/lib/sites/quiz-schema";
import { sendTelegramNotification } from "@/lib/telegram-notify";

export type SiteLeadNotice = {
  siteId: string;
  siteTitle: string;
  name: string;
  phone: string;
  email: string;
  messenger: string;
  answers: CrmAnswer[];
  bonus: string;
  utm: Record<string, string>;
  test?: boolean;
};

export async function deliverSiteLead(integrations: QuizIntegrations | undefined, lead: SiteLeadNotice) {
  const tasks: Promise<void>[] = [];
  if (integrations?.telegram?.enabled && integrations.telegram.chatId.trim()) {
    tasks.push(sendSiteTelegram(integrations.telegram.chatId, lead, integrations.telegram.template).then((result) => {
      if (!result.ok) console.error("[site-telegram]", result.error);
    }));
  }
  if (integrations?.googleSheets?.enabled && integrations.googleSheets.webhookUrl.trim()) {
    tasks.push(sendSiteSheet(integrations.googleSheets.webhookUrl, lead).then((result) => {
      if (!result.ok) console.error("[site-sheets]", result.error);
    }));
  }
  if (integrations?.email?.enabled && integrations.email.recipients.trim()) {
    tasks.push(
      sendSiteEmail(integrations.email, lead)
        .then((result) => {
          if (!result.ok) console.error("[site-email]", result.error);
        })
        .catch((error) => {
          console.error("[site-email]", error instanceof Error ? error.message : error);
        }),
    );
  }
  await Promise.allSettled(tasks);
}

/**
 * Уведомление-тизер для 11+ заявки на тарифе Free (без телефона, email и ответов клиента).
 */
export async function deliverLockedSiteLeadTeaser(
  integrations: QuizIntegrations | undefined,
  lead: { siteId: string; siteTitle: string; freeLeadLimit?: number | null },
) {
  const cleanTitle = lead.siteTitle.trim() || "Сайт";
  const limit = resolveFreeSitesLeadLimit(lead.freeLeadLimit);
  const teaserText = `Новая заявка с сайта «${escapeHtml(cleanTitle)}»!\n\nБесплатный лимит ${limit} заявок исчерпан — подключите тариф Starter, чтобы мгновенно открыть контакты клиента.`;
  const tasks: Promise<void>[] = [];

  if (integrations?.telegram?.enabled && integrations.telegram.chatId.trim()) {
    const target = integrations.telegram.chatId.trim();
    if (/^-?\d{5,20}$/.test(target)) {
      tasks.push(
        sendTelegramNotification(target, teaserText).then((result) => {
          if (!result.ok) console.error("[site-telegram-teaser]", result.error);
        }),
      );
    }
  }

  if (integrations?.email?.enabled && integrations.email.recipients.trim()) {
    const parsed = parseEmailRecipients(integrations.email.recipients);
    const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
    if (parsed.valid.length > 0 && apiKey) {
      const resend = new Resend(apiKey);
      const plain = `Новая заявка с сайта «${cleanTitle}»! Бесплатный лимит ${limit} заявок исчерпан — подключите тариф Starter в биллинге STRIKE, чтобы мгновенно открыть контакты клиента.`;
      tasks.push(
        resend.emails
          .send({
            from: resolveLeadsEmailFrom(),
            to: parsed.valid,
            subject: `Новая заявка с сайта «${cleanTitle}» (лимит ${limit} заявок исчерпан)`,
            text: plain,
            html: `<p>${plain}</p>`,
          })
          .then(({ error }) => {
            if (error) console.error("[site-email-teaser]", error.message);
          })
          .catch((error) => {
            console.error("[site-email-teaser]", error instanceof Error ? error.message : error);
          }),
      );
    }
  }

  await Promise.allSettled(tasks);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function sendSiteTelegram(chatId: string, lead: SiteLeadNotice, template?: string) {
  const target = chatId.trim();
  if (!/^-?\d{5,20}$/.test(target)) return { ok: false as const, error: "Chat ID выглядит неверно. Нужно число с минусом, например -1001234567890." };
  const sent = await sendTelegramNotification(target, telegramCard(lead, template));
  if (sent.ok) return sent;
  return { ok: false as const, error: telegramError(sent.error) };
}

export async function sendSiteSheet(webhookUrl: string, lead: SiteLeadNotice) {
  const url = sheetsUrl(webhookUrl);
  if (!url) return { ok: false as const, error: "Нужен URL веб-приложения вида https://script.google.com/macros/s/.../exec." };
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sheetRow(lead)),
      signal: AbortSignal.timeout(20000),
    });
    const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim();
    if (detail.startsWith("{")) {
      try {
        const parsed = JSON.parse(detail) as { ok?: unknown; error?: unknown };
        if (parsed.ok === false) {
          return {
            ok: false as const,
            error: typeof parsed.error === "string" && parsed.error.trim() ? parsed.error.trim().slice(0, 180) : "Скрипт таблицы отклонил запрос.",
          };
        }
        if (parsed.ok === true) return { ok: true as const };
      } catch {
        // Fallback to raw response checks below
      }
    }
    if (/"ok"\s*:\s*true/.test(detail)) return { ok: true as const };
    if (!response.ok || looksLikeHtml(detail)) return { ok: false as const, error: sheetError(detail, response.status) };
    return { ok: true as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось отправить строку в таблицу.";
    console.error("[site-sheets]", message);
    return { ok: false as const, error: message };
  }
}

export async function sendSiteEmail(
  config: { recipients: string; subject?: string; template?: string },
  lead: SiteLeadNotice,
) {
  const parsed = parseEmailRecipients(config.recipients);
  if (lead.test && parsed.invalid.length > 0) {
    return { ok: false as const, error: `Неверный формат email: ${parsed.invalid.slice(0, 3).join(", ")}` };
  }
  if (parsed.valid.length === 0) {
    return {
      ok: false as const,
      error: parsed.invalid.length > 0
        ? `Неверный формат email: ${parsed.invalid[0]}`
        : "Укажите хотя бы один корректный email получателя.",
    };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  if (!apiKey) {
    console.warn("[site-email] RESEND_API_KEY не задан.");
    return { ok: false as const, error: "Почтовый сервис не настроен: не задан RESEND_API_KEY." };
  }

  const rendered = renderSiteLeadEmail({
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
      console.error("[site-email]", error.message);
      return { ok: false as const, error: error.message };
    }
    return { ok: true as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось отправить письмо.";
    console.error("[site-email]", message);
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

function telegramCard(lead: SiteLeadNotice, template?: string) {
  const card = renderTelegramNotice(template ?? "", lead);
  if (!lead.test) return card;
  return `<i>Тестовое уведомление из Студии STRIKE.</i>\n\n${card}`;
}

function sheetRow(lead: SiteLeadNotice) {
  const files = lead.answers.map((item) => item.fileUrl).filter(Boolean).join("\n");
  const utm = Object.entries(lead.utm).filter(([, value]) => value).map(([key, value]) => `${key}=${value}`).join(", ");
  return {
    date: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
    site: lead.siteTitle,
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    messenger: lead.messenger,
    answers: lead.answers.filter((item) => item.questionTitle || item.answerText).map((item) => `${readable(item.questionTitle || "Вопрос")}: ${readable(item.answerText || "—")}`).join("\n"),
    files,
    fileUrl: files,
    bonus: lead.bonus,
    utm,
  };
}

function readable(value: string) {
  return value.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function looksLikeHtml(detail: string) {
  return /^\s*</.test(detail) || /<!doctype html/i.test(detail);
}

function sheetError(detail: string, status: number) {
  if (/accounts\.google\.com|Authorization needed/i.test(detail)) return "Веб-приложение закрыто. При развёртывании укажите доступ «Все».";
  if (looksLikeHtml(detail)) return "Google не принял строку. Проверьте URL веб-приложения и что при развёртывании выбран доступ «Все».";
  const text = detail.replace(/\s+/g, " ").trim();
  return text.slice(0, 180) || `Таблица ответила ${status}.`;
}

function sheetsUrl(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "script.google.com") return null;
    if (!url.pathname.includes("/macros/s/") || !url.pathname.endsWith("/exec")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function telegramError(error: string) {
  const text = error.toLowerCase();
  if (text.includes("telegram_bot_token")) return "Уведомления бота временно недоступны.";
  if (text.includes("chat not found") || text.includes("chat_id")) return "Telegram не нашёл группу. Проверьте Chat ID: число с минусом, например -1001234567890.";
  if (text.includes("kicked") || text.includes("not a member") || text.includes("forbidden")) return "Добавьте @StrikeNotifyBot в группу и разрешите ему отправлять сообщения.";
  return error;
}

