import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  renderTelegramBroadcastText,
  validateBroadcastContent,
  type TelegramSubscriberTemplateData,
} from "@/lib/leads/telegram-marketing";
import { getOwnedBroadcast, getOwnedTelegramBot, sendTelegramBotMessage } from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      chatId?: unknown;
      subscriberId?: unknown;
    };

    const broadcast = await getOwnedBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });

    const bot = await getOwnedTelegramBot(gate.access.userId, broadcast.agent_id);
    if (!bot) return Response.json({ error: "Telegram-бот агента не подключён." }, { status: 400 });

    const validation = validateBroadcastContent({
      message_text: broadcast.message_text,
      media_type: broadcast.media_type,
      media_url: broadcast.media_url,
      buttons: broadcast.buttons,
    });
    if (!validation.ok) return Response.json({ error: validation.error }, { status: 400 });

    const chatId = typeof body.chatId === "string" ? body.chatId.trim() : "";
    if (!chatId || !/^-?[0-9]+$/.test(chatId)) {
      return Response.json({ error: "Укажите корректный Telegram chat_id (число)." }, { status: 400 });
    }

    let subData: TelegramSubscriberTemplateData = { first_name: "Александр", last_name: "Иванов", username: "client" };
    if (typeof body.subscriberId === "string" && body.subscriberId.trim()) {
      const supabase = createSupabaseAdminClient();
      const { data } = await supabase
        .from("tg_subscribers")
        .select("first_name, last_name, username")
        .eq("id", body.subscriberId.trim())
        .eq("user_id", gate.access.userId)
        .maybeSingle();
      if (data) subData = data as TelegramSubscriberTemplateData;
    }

    const result = await sendTelegramBotMessage(bot.token, {
      chatId,
      htmlText: renderTelegramBroadcastText(broadcast.message_text, subData, { html: true }),
      plainText: renderTelegramBroadcastText(broadcast.message_text, subData, { html: false }),
      mediaType: broadcast.media_type,
      mediaUrl: broadcast.media_url,
      broadcastId: broadcast.id,
      buttons: broadcast.buttons,
    });

    if (!result.ok) {
      return Response.json({ error: result.classified.message }, { status: 400 });
    }
    return Response.json({ ok: true, messageId: result.messageId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить тестовое сообщение." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
