import "server-only";

import { Resend } from "resend";

import type { CabinetNotice } from "@/lib/cabinet-notices";
import {
  SUPPORT_CATEGORY_LABELS,
  dispatchSupportNotifications,
  isMissingAdminNotificationsSchemaError,
  recordSupportCabinetNoticeSafe,
  type NotificationTask,
  type SupportAdminTicket,
  type SupportCabinetNoticeEventInput,
  type SupportSettingsRecord,
} from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { sendTelegramNotification } from "@/lib/telegram-notify";

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function formatTicketTelegramHtml(ticket: SupportAdminTicket): string {
  const categoryLabel = SUPPORT_CATEGORY_LABELS[ticket.category]?.ru ?? ticket.category;
  const identity = ticket.userEmail ? `${ticket.userName} (${ticket.userEmail})` : ticket.userName;
  const lines = [
    `<b>Новое обращение в поддержку ${escapeHtml(ticket.ticketNumber)}</b>`,
    `<b>Категория:</b> ${escapeHtml(categoryLabel)}`,
    `<b>Пользователь:</b> ${escapeHtml(identity)}`,
  ];
  if (ticket.userTelegram) lines.push(`<b>Telegram:</b> ${escapeHtml(ticket.userTelegram)}`);
  if (ticket.pageUrl) lines.push(`<b>Раздел:</b> ${escapeHtml(ticket.pageUrl)}`);
  if (ticket.techContext.tier) {
    lines.push(
      `<b>Тариф / баланс:</b> ${escapeHtml(String(ticket.techContext.tier))} · ${escapeHtml(String(ticket.techContext.strikeCredits ?? 0))} SC`,
    );
  }
  lines.push("", `<b>Сообщение:</b>`, escapeHtml(ticket.message.slice(0, 1400)));
  if (ticket.aiSummary) {
    lines.push("", `<b>Контекст ИИ:</b>`, escapeHtml(ticket.aiSummary.slice(0, 800)));
  }
  if (ticket.attachments.length > 0) {
    lines.push("", `<b>Вложений:</b> ${ticket.attachments.length}`);
  }
  return lines.join("\n").slice(0, 4000);
}

function formatTicketEmailHtml(ticket: SupportAdminTicket): string {
  const categoryLabel = SUPPORT_CATEGORY_LABELS[ticket.category]?.ru ?? ticket.category;
  const identity = ticket.userEmail ? `${ticket.userName} (${ticket.userEmail})` : ticket.userName;
  const rows = [
    ["Номер", ticket.ticketNumber],
    ["Категория", categoryLabel],
    ["Пользователь", identity],
    ticket.userTelegram ? ["Telegram", ticket.userTelegram] : null,
    ticket.pageUrl ? ["Страница", ticket.pageUrl] : null,
    ticket.techContext.tier
      ? ["Тариф и SC", `${ticket.techContext.tier} · ${ticket.techContext.strikeCredits ?? 0} SC`]
      : null,
  ]
    .filter((item): item is [string, string] => item !== null)
    .map(
      ([label, val]) =>
        `<tr><td style="padding:6px 12px 6px 0;font-size:13px;color:#71717a;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:6px 0;font-size:14px;color:#111113;">${escapeHtml(val)}</td></tr>`,
    )
    .join("");

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Inter,Arial,sans-serif;color:#111113;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:14px;">
      <tr><td style="padding:20px 24px;background:#111113;color:#ffffff;border-radius:14px 14px 0 0;font-size:16px;font-weight:600;">STRIKE<span style="color:#cf0234;">.</span> Поддержка · ${escapeHtml(ticket.ticketNumber)}</td></tr>
      <tr><td style="padding:18px 24px 8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>
      <tr><td style="padding:12px 24px 0;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#71717a;">Сообщение</td></tr>
      <tr><td style="padding:8px 24px 16px;font-size:14px;line-height:1.55;color:#18181b;white-space:pre-wrap;">${escapeHtml(ticket.message)}</td></tr>
      ${
        ticket.aiSummary
          ? `<tr><td style="padding:8px 24px 0;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#71717a;">Выжимка диалога с ИИ</td></tr>
             <tr><td style="padding:8px 24px 18px;font-size:13px;line-height:1.5;color:#3f3f46;white-space:pre-wrap;">${escapeHtml(ticket.aiSummary)}</td></tr>`
          : ""
      }
    </table>
  </body>
</html>`;
}

async function sendSupportEmailRaw(input: { to: string; subject: string; html: string; text: string }) {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const to = input.to.trim();
  if (!apiKey || !to) {
    return {
      ok: false as const,
      error: !apiKey ? "RESEND_API_KEY не задан." : "Email получателя не указан.",
    };
  }
  const from =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    process.env.LEADS_EMAIL_FROM?.trim() ||
    process.env.RESEND_FROM?.trim() ||
    "STRIKE <onboarding@resend.dev>";

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from,
      to: [to],
      subject: input.subject.slice(0, 180),
      html: input.html,
      text: input.text,
    });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Не удалось отправить email.",
    };
  }
}

export async function notifyAdminOfSupportTicket(
  ticket: SupportAdminTicket,
  settings: Pick<SupportSettingsRecord, "adminNotifyTelegramChatId" | "adminNotifyEmail">,
) {
  const tasks: NotificationTask[] = [];
  const chatId = settings.adminNotifyTelegramChatId?.trim() ?? "";
  const email = settings.adminNotifyEmail?.trim() ?? "";

  if (chatId) {
    tasks.push({
      channel: "telegram",
      send: () => sendTelegramNotification(chatId, formatTicketTelegramHtml(ticket)),
    });
  }

  if (email) {
    const categoryLabel = SUPPORT_CATEGORY_LABELS[ticket.category]?.ru ?? ticket.category;
    tasks.push({
      channel: "email",
      send: () =>
        sendSupportEmailRaw({
          to: email,
          subject: `[STRIKE Support ${ticket.ticketNumber}] ${categoryLabel} — ${ticket.userName}`,
          html: formatTicketEmailHtml(ticket),
          text: `${ticket.ticketNumber} (${categoryLabel})\nОт: ${ticket.userName}${ticket.userEmail ? ` <${ticket.userEmail}>` : ""}\n\n${ticket.message}`,
        }),
    });
  }

  if (tasks.length === 0) return [];
  const results = await dispatchSupportNotifications(tasks);
  for (const item of results) {
    if (!item.ok) {
      console.warn(`[support-notify:${item.channel}]`, item.error);
    }
  }
  return results;
}

export async function sendAdminTestNotification(input: {
  telegramChatId?: string | null;
  email?: string | null;
}) {
  const tasks: NotificationTask[] = [];
  const chatId = input.telegramChatId?.trim() ?? "";
  const email = input.email?.trim() ?? "";

  if (chatId) {
    tasks.push({
      channel: "telegram",
      send: () =>
        sendTelegramNotification(
          chatId,
          "<b>STRIKE Concierge · Тест уведомлений</b>\nКанал уведомлений о новых обращениях в поддержку подключён корректно.",
        ),
    });
  }

  if (email) {
    tasks.push({
      channel: "email",
      send: () =>
        sendSupportEmailRaw({
          to: email,
          subject: "STRIKE Concierge — тестовое уведомление",
          html: `<div style="font-family:Inter,Arial,sans-serif;padding:24px;color:#111113;"><strong>STRIKE<span style="color:#cf0234;">.</span> Поддержка</strong><p style="margin-top:8px;color:#52525b;">Тестовое уведомление о новых обращениях в поддержку доставлено успешно.</p></div>`,
          text: "STRIKE Concierge: тестовое уведомление о новых обращениях в поддержку доставлено успешно.",
        }),
    });
  }

  if (tasks.length === 0) {
    return {
      ok: false as const,
      error: "Укажите Telegram Chat ID или Email для тестовой отправки.",
      results: [],
    };
  }

  const results = await dispatchSupportNotifications(tasks);
  return {
    ok: results.some((item) => item.ok),
    results,
  };
}

export async function notifyAdminOfTelegramSupportMessage(input: {
  adminChatId: string | null;
  ticketId: string;
  ticketNumber: string;
  senderName: string;
  senderIdentity: string;
  preview: string;
  appUrl: string;
}) {
  const chatId = input.adminChatId?.trim() ?? "";
  if (!chatId) return;

  const inboxUrl = `${input.appUrl.replace(/\/+$/, "")}/admin/support?tab=tickets&ticket=${encodeURIComponent(input.ticketId)}`;
  const html = [
    `<b>Сообщение в Telegram-поддержку ${escapeHtml(input.ticketNumber)}</b>`,
    `<b>От:</b> ${escapeHtml(input.senderName)}${input.senderIdentity ? ` (${escapeHtml(input.senderIdentity)})` : ""}`,
    "",
    escapeHtml(input.preview.slice(0, 1200)),
    "",
    `<a href="${inboxUrl}">Открыть в Inbox →</a>`,
  ].join("\n");

  await sendTelegramNotification(chatId, html).catch(() => undefined);
}

export async function sendSupportWidgetReplyEmail(input: {
  to: string;
  ticketNumber: string;
  content: string;
}) {
  return sendSupportEmailRaw({
    to: input.to,
    subject: `Ответ поддержки STRIKE по обращению ${input.ticketNumber}`,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Inter,Arial,sans-serif;color:#111113;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:14px;"><tr><td style="padding:18px 24px;background:#111113;color:#ffffff;border-radius:14px 14px 0 0;font-size:15px;font-weight:600;">STRIKE<span style="color:#cf0234;">.</span> Поддержка · ${escapeHtml(input.ticketNumber)}</td></tr><tr><td style="padding:20px 24px;font-size:14px;line-height:1.6;color:#18181b;white-space:pre-wrap;">${escapeHtml(input.content)}</td></tr></table></body></html>`,
    text: `Ответ команды поддержки STRIKE (${input.ticketNumber}):\n\n${input.content}`,
  });
}

/**
 * Записывает уведомление о событии поддержки в колокольчик администраторов (идемпотентно по dedup_key).
 * Никогда не бросает исключение: при ошибке записи только логирует предупреждение.
 */
export async function recordSupportCabinetNotice(input: SupportCabinetNoticeEventInput) {
  const result = await recordSupportCabinetNoticeSafe(input, async (payload) => {
    const admin = createSupabaseAdminClient();
    const { error } = await admin.from("platform_admin_notifications").upsert(
      {
        dedup_key: payload.dedupKey,
        notice_id: payload.noticeId,
        event_type: payload.eventType,
        ticket_id: payload.ticketId,
        tone: payload.tone,
        title: payload.title,
        detail: payload.detail,
        href: payload.href,
      },
      { onConflict: "dedup_key", ignoreDuplicates: true },
    );
    if (error) {
      if (isMissingAdminNotificationsSchemaError(error.message)) return;
      throw new Error(error.message);
    }
  });

  if (!result.ok) {
    console.warn("[support-cabinet-notice]", result.error);
  }
  return result;
}

/** Читает последние уведомления поддержки для колокольчика администратора платформы. */
export async function readPlatformAdminSupportNotices(limit = 20): Promise<CabinetNotice[]> {
  try {
    const admin = createSupabaseAdminClient();
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await admin
      .from("platform_admin_notifications")
      .select("notice_id, tone, title, detail, href, created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      if (!isMissingAdminNotificationsSchemaError(error.message)) {
        console.warn("[support-cabinet-notice:read]", error.message);
      }
      return [];
    }

    return (data ?? []).map((row) => ({
      id: String(row.notice_id),
      tone: row.tone === "warning" ? "warning" : "info",
      category: "support",
      title: String(row.title ?? ""),
      detail: String(row.detail ?? ""),
      href: String(row.href ?? "/admin/support?tab=tickets"),
      createdAt:
        typeof row.created_at === "string" && row.created_at
          ? row.created_at
          : new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}
