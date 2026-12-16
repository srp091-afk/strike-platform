import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { sendSupportWidgetReplyEmail } from "@/lib/support/notifications";
import { isMissingTelegramInboxSchemaError } from "@/lib/support/pure";
import {
  appendSupportTicketMessage,
  getSupportTelegramSecrets,
  mapAdminTicketRow,
  signSupportTicketAttachments,
} from "@/lib/support/server";
import { telegramSupportSendMessage } from "@/lib/support/telegram";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    await requirePlatformAdmin();
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return Response.json({ error: "Некорректный ID обращения." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as { content?: unknown } | null;
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!content) {
      return Response.json({ error: "Введите текст ответа." }, { status: 400 });
    }
    if (content.length > 4000) {
      return Response.json({ error: "Сообщение не должно превышать 4000 символов." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.from("support_tickets").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return Response.json({ error: "Обращение не найдено." }, { status: 404 });

    const attachments = await signSupportTicketAttachments(data.attachments);
    const ticket = mapAdminTicketRow(data as Record<string, unknown>, attachments);

    let telegramMessageId: number | null = null;
    let emailDelivered: boolean | null = null;

    if (ticket.source === "telegram") {
      if (!ticket.telegramChatId) {
        return Response.json({ error: "У обращения не указан telegram_chat_id." }, { status: 400 });
      }
      const secrets = await getSupportTelegramSecrets();
      if (!secrets.botToken) {
        return Response.json(
          { error: "Telegram-бот поддержки не подключён. Подключите его в разделе «Настройки виджета»." },
          { status: 400 },
        );
      }
      const sent = await telegramSupportSendMessage({
        token: secrets.botToken,
        chatId: ticket.telegramChatId,
        text: content,
      });
      if (!sent.ok) {
        return Response.json({ error: sent.error }, { status: 502 });
      }
      telegramMessageId = sent.messageId;
    } else if (ticket.userEmail) {
      const emailRes = await sendSupportWidgetReplyEmail({
        to: ticket.userEmail,
        ticketNumber: ticket.ticketNumber,
        content,
      });
      emailDelivered = emailRes.ok;
    }

    const savedMessage = await appendSupportTicketMessage({
      ticketId: ticket.id,
      senderRole: "admin",
      content,
      telegramMessageId,
    });

    if (!savedMessage) {
      return Response.json(
        { error: "Примените миграцию 20261217_support_telegram_inbox.sql для сохранения истории ответов." },
        { status: 503 },
      );
    }

    const nowIso = new Date().toISOString();
    const nextStatus = ticket.status === "new" ? "in_progress" : ticket.status;
    let updateRes = await admin
      .from("support_tickets")
      .update({
        unread_count: 0,
        last_message_at: nowIso,
        updated_at: nowIso,
        status: nextStatus,
      })
      .eq("id", ticket.id)
      .select("*")
      .single();

    if (updateRes.error && isMissingTelegramInboxSchemaError(updateRes.error.message)) {
      updateRes = await admin
        .from("support_tickets")
        .update({ updated_at: nowIso, status: nextStatus })
        .eq("id", ticket.id)
        .select("*")
        .single();
    }

    const updatedTicket = updateRes.data
      ? mapAdminTicketRow(updateRes.data as Record<string, unknown>, attachments)
      : { ...ticket, unreadCount: 0, lastMessageAt: nowIso, status: nextStatus };

    return Response.json(
      { message: savedMessage, ticket: updatedTicket, emailDelivered },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить ответ." },
      { status: error instanceof PlatformAdminError ? error.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
