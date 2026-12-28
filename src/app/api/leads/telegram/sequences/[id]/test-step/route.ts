import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  normalizeBroadcastButtons,
  renderTelegramBroadcastText,
  validateBroadcastContent,
  type TelegramBroadcastMediaType,
  type TelegramSubscriberTemplateData,
} from "@/lib/leads/telegram-marketing";
import { getOwnedTelegramBot, sendTelegramBotMessage } from "@/lib/leads/telegram-marketing-server";
import { getOwnedSequence } from "@/lib/leads/telegram-sequence-server";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      chatId?: unknown;
      step?: {
        message_text?: unknown;
        media_type?: unknown;
        media_url?: unknown;
        buttons?: unknown;
      };
    };

    const sequence = await getOwnedSequence(gate.access.userId, id);
    if (!sequence) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const bot = await getOwnedTelegramBot(gate.access.userId, sequence.agent_id);
    if (!bot) return Response.json({ error: "Telegram-бот агента не подключён." }, { status: 400 });

    const chatId = typeof body.chatId === "string" ? body.chatId.trim() : "";
    if (!chatId || !/^-?[0-9]+$/.test(chatId)) {
      return Response.json({ error: "Укажите корректный Telegram chat_id (число)." }, { status: 400 });
    }

    const rawStep = body.step ?? {};
    const messageText = typeof rawStep.message_text === "string" ? rawStep.message_text : "";
    const mediaType: TelegramBroadcastMediaType =
      rawStep.media_type === "photo" || rawStep.media_type === "document" ? rawStep.media_type : "none";
    const mediaUrl = typeof rawStep.media_url === "string" ? rawStep.media_url.trim() || null : null;
    const buttons = normalizeBroadcastButtons(rawStep.buttons);

    const validation = validateBroadcastContent({
      message_text: messageText,
      media_type: mediaType,
      media_url: mediaUrl,
      buttons,
    });
    if (!validation.ok) return Response.json({ error: validation.error }, { status: 400 });

    const sampleSub: TelegramSubscriberTemplateData = {
      first_name: "Александр",
      last_name: "Иванов",
      username: "client",
    };

    const previewMarkup =
      buttons.length > 0
        ? {
            inline_keyboard: buttons.map((btn) =>
              btn.type === "url"
                ? [{ text: btn.text, url: btn.url }]
                : [{ text: btn.text, callback_data: "tgseq:preview:0" }],
            ),
          }
        : undefined;

    const result = await sendTelegramBotMessage(bot.token, {
      chatId,
      htmlText: renderTelegramBroadcastText(messageText, sampleSub, { html: true }),
      plainText: renderTelegramBroadcastText(messageText, sampleSub, { html: false }),
      mediaType,
      mediaUrl,
      customReplyMarkup: previewMarkup,
    });
    if (!result.ok) {
      return Response.json({ error: result.classified.message }, { status: 400 });
    }
    return Response.json({ ok: true, messageId: result.messageId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить тест шага." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
