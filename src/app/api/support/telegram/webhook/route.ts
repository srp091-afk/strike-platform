import { after, connection, type NextRequest } from "next/server";

import { notifyAdminOfTelegramSupportMessage, recordSupportCabinetNotice } from "@/lib/support/notifications";
import {
  buildSupportTechContext,
  parseTelegramSupportUpdate,
  verifyTelegramStartPayload,
  verifyTelegramWebhookSecret,
  type SupportAttachmentMeta,
} from "@/lib/support/pure";
import {
  appendSupportTicketMessage,
  getSupportTelegramSecrets,
  resolveSupportLinkSecret,
} from "@/lib/support/server";
import {
  downloadTelegramPhotoToStorage,
  resolveStrikeUserSnapshot,
  resolveSupportAppUrl,
  telegramSupportSendMessage,
} from "@/lib/support/telegram";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  await connection();

  const secrets = await getSupportTelegramSecrets();
  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!verifyTelegramWebhookSecret(providedSecret, secrets.webhookSecret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: true });
  }

  const parsed = parseTelegramSupportUpdate(body);
  if (!parsed) {
    return Response.json({ ok: true });
  }

  const admin = createSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // 1. Обработка /start [payload] — только привязка deep-link и короткое приветствие (без ИИ и пустых тикетов)
  if (parsed.kind === "start") {
    let linkedUserId: string | null = null;
    if (parsed.payload) {
      const verified = verifyTelegramStartPayload({
        payload: parsed.payload,
        secret: resolveSupportLinkSecret(),
      });
      if (verified.valid) {
        linkedUserId = verified.userId;
        await admin.from("support_telegram_links").upsert(
          {
            telegram_chat_id: parsed.chatId,
            user_id: linkedUserId,
            telegram_username: parsed.username,
            updated_at: nowIso,
          },
          { onConflict: "telegram_chat_id" },
        );

        // Если уже есть открытое обращение из этого Telegram-чата без user_id — обогатим его профилем
        const snapshot = await resolveStrikeUserSnapshot(linkedUserId);
        if (snapshot) {
          await admin
            .from("support_tickets")
            .update({
              user_id: snapshot.userId,
              user_name: snapshot.name,
              user_email: snapshot.email,
              telegram_username: parsed.username,
              user_telegram: parsed.username,
              updated_at: nowIso,
            })
            .eq("telegram_chat_id", parsed.chatId)
            .eq("source", "telegram")
            .in("status", ["new", "in_progress"])
            .is("user_id", null);
        }
      }
    }

    if (secrets.botToken) {
      await telegramSupportSendMessage({
        token: secrets.botToken,
        chatId: parsed.chatId,
        text: secrets.startGreeting,
      });
    }

    return Response.json({ ok: true, linked: Boolean(linkedUserId) });
  }

  // 2. Входящее сообщение пользователя в Telegram-поддержку (без ИИ-автоответов)
  const { data: linkRow } = await admin
    .from("support_telegram_links")
    .select("user_id")
    .eq("telegram_chat_id", parsed.chatId)
    .maybeSingle();

  const linkedUserId = typeof linkRow?.user_id === "string" ? linkRow.user_id : null;
  const userSnapshot = linkedUserId ? await resolveStrikeUserSnapshot(linkedUserId) : null;
  const tgDisplayName =
    [parsed.firstName, parsed.lastName].filter(Boolean).join(" ").trim() ||
    parsed.username ||
    `Telegram #${parsed.chatId}`;

  const { data: openTicket } = await admin
    .from("support_tickets")
    .select("id, ticket_number, unread_count, user_name, user_email, telegram_username")
    .eq("source", "telegram")
    .eq("telegram_chat_id", parsed.chatId)
    .in("status", ["new", "in_progress"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let ticketId: string;
  let ticketNumber: string;
  let isNewTicket = false;

  if (openTicket?.id) {
    ticketId = String(openTicket.id);
    ticketNumber = String(openTicket.ticket_number);
  } else {
    isNewTicket = true;
    const techContext = buildSupportTechContext({
      userId: userSnapshot?.userId ?? `telegram:${parsed.chatId}`,
      tier: userSnapshot?.tier ?? "telegram",
      strikeCredits: userSnapshot?.strikeCredits ?? 0,
      language: "ru",
      pageUrl: "telegram-bot",
    });

    const { data: created, error: createError } = await admin
      .from("support_tickets")
      .insert({
        source: "telegram",
        user_id: userSnapshot?.userId ?? null,
        user_name: userSnapshot?.name ?? tgDisplayName,
        user_email: userSnapshot?.email ?? null,
        user_telegram: parsed.username,
        telegram_chat_id: parsed.chatId,
        telegram_username: parsed.username,
        category: "technical",
        message: parsed.text.slice(0, 4000),
        page_url: "telegram-bot",
        tech_context: techContext,
        status: "new",
        unread_count: 0,
        last_message_at: nowIso,
      })
      .select("id, ticket_number")
      .single();

    if (createError || !created) {
      console.error("[support/telegram/webhook] ticket create:", createError?.message);
      return Response.json({ ok: true });
    }

    ticketId = String(created.id);
    ticketNumber = String(created.ticket_number);
  }

  // Дедупликация повторных доставок Telegram webhook
  const { data: dupMsg } = await admin
    .from("support_ticket_messages")
    .select("id")
    .eq("ticket_id", ticketId)
    .eq("telegram_message_id", parsed.messageId)
    .maybeSingle();

  if (dupMsg?.id) {
    return Response.json({ ok: true, deduplicated: true });
  }

  let attachments: SupportAttachmentMeta[] = [];
  if (parsed.photoFileId && secrets.botToken) {
    const savedPhoto = await downloadTelegramPhotoToStorage({
      token: secrets.botToken,
      fileId: parsed.photoFileId,
      scopeKey: ticketId,
    });
    if (savedPhoto) attachments = [savedPhoto];
  }

  const savedMsg = await appendSupportTicketMessage({
    ticketId,
    senderRole: "user",
    content: parsed.text.slice(0, 4000),
    telegramMessageId: parsed.messageId,
    attachments,
  });

  const currentUnread = Number(openTicket?.unread_count ?? 0);
  const nextUnread = (Number.isFinite(currentUnread) ? currentUnread : 0) + 1;

  await admin
    .from("support_tickets")
    .update({
      unread_count: nextUnread,
      last_message_at: nowIso,
      updated_at: nowIso,
      message: parsed.text.slice(0, 4000),
      telegram_username: parsed.username ?? (openTicket?.telegram_username ? String(openTicket.telegram_username) : null),
      ...(userSnapshot
        ? {
            user_id: userSnapshot.userId,
            user_name: userSnapshot.name,
            user_email: userSnapshot.email,
          }
        : {}),
    })
    .eq("id", ticketId);

  if (isNewTicket && secrets.botToken) {
    await telegramSupportSendMessage({
      token: secrets.botToken,
      chatId: parsed.chatId,
      text: `Обращение ${ticketNumber} принято. Команда поддержки STRIKE ответит вам здесь в ближайшее время.`,
    });
  }

  const appUrl = resolveSupportAppUrl(request.nextUrl.origin);
  const senderName = userSnapshot?.name ?? tgDisplayName;
  const senderIdentity = [userSnapshot?.email, parsed.username].filter(Boolean).join(" · ");

  after(async () => {
    await Promise.allSettled([
      notifyAdminOfTelegramSupportMessage({
        adminChatId: secrets.adminNotifyTelegramChatId,
        ticketId,
        ticketNumber,
        senderName,
        senderIdentity,
        preview: parsed.text,
        appUrl,
      }),
      recordSupportCabinetNotice({
        eventType: isNewTicket ? "telegram_ticket" : "telegram_message",
        ticketId,
        ticketNumber,
        senderName,
        senderEmail: userSnapshot?.email ?? null,
        senderTelegram: parsed.username,
        messagePreview: parsed.text,
        messageId: savedMsg?.id ?? null,
        telegramMessageId: parsed.messageId,
      }),
    ]);
  });

  return Response.json({ ok: true, ticketId, ticketNumber });
}
