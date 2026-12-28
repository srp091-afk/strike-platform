import type { NextRequest } from "next/server";

import { normalizeAgentModel, readChannelDelays, readMessageLimit } from "@/lib/agent-models";
import { loadAgentHumanize } from "@/lib/agents/humanize";
import { attachSiteContext } from "@/lib/agents/link-chat";
import { pauseIfBotLoopDetected, pauseIfDialogueOverLimit, readBotFlags } from "@/lib/bot-state";
import {
  formatMediaMessageContent,
  normalizeDialogueForLlm,
  type ChatAttachmentKind,
  type ChatMessageAttachment,
} from "@/lib/chat-media";
import {
  downloadRemoteMediaWithLimit,
  isMissingAttachmentsColumn,
  makeTooLargeAttachment,
  uploadChatMedia,
} from "@/lib/chat-media-server";
import { maybeCreateDealFromChannelMessage } from "@/lib/crm/automation-server";
import { markAgentReplied, markClientReplied } from "@/lib/followup";
import { withKnowledge } from "@/lib/knowledge";
import {
  isMissingTelegramMarketingTableError,
  normalizeBroadcastButtons,
  normalizeTags,
  parseBroadcastCallbackData,
  parseTelegramStartCommand,
} from "@/lib/leads/telegram-marketing";
import { upsertTelegramSubscriber } from "@/lib/leads/telegram-marketing-server";
import {
  isMissingTelegramSequenceTableError,
  parseSequenceCallbackData,
} from "@/lib/leads/telegram-sequences";
import {
  stopActiveEnrollmentsForReply,
  triggerTelegramSequencesForEvent,
} from "@/lib/leads/telegram-sequence-server";
import { runTelegramSequenceTick } from "@/lib/leads/telegram-sequence-worker";
import { completeWithNotifyManager } from "@/lib/notify-manager";
import { replyChunks, sleep, splitPauseMs, systemPromptWithSplit } from "@/lib/reply";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { markdownToTelegramHtml } from "@/lib/telegram-format";
import { interpolatePrompt } from "@/lib/utils/prompt-parser";

export const maxDuration = 300;

type LoadedAgent = {
  id: string;
  user_id: string;
  system_prompt: unknown;
  model: unknown;
  temperature: unknown;
  is_active: unknown;
  active_channels: unknown;
  split_messages: unknown;
  split_pause_min_sec: unknown;
  split_pause_max_sec: unknown;
  limit_agent_messages: unknown;
  limit_client_messages: unknown;
  limit_total_messages: unknown;
  tg_bot_token: string | null;
  tg_is_active: unknown;
  channel_delays?: unknown;
};

type TelegramInboundEvent = {
  chatId: string;
  externalId: string;
  text: string;
  caption: string;
  media: TelegramMediaHint | null;
  contactName: string | null;
  username: string | null;
  firstName: string;
  lastName: string | null;
  languageCode: string | null;
};

export async function POST(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const { token: rawToken } = await context.params;
    const token = decodeURIComponent(rawToken);
    const body = await request.json();
    await handleUpdate(token, body);
  } catch (error) {
    console.error("[telegram webhook]", error instanceof Error ? error.message : error);
  }

  return Response.json({ ok: true });
}

async function loadAgentByTelegramToken(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  token: string,
): Promise<LoadedAgent | null> {
  const columns =
    "id, user_id, system_prompt, model, temperature, is_active, active_channels, split_messages, split_pause_min_sec, split_pause_max_sec, limit_agent_messages, limit_client_messages, limit_total_messages, tg_bot_token, tg_is_active";

  const lookupBy = async (column: "tg_bot_token" | "telegram_bot_token") => {
    const withDelays = await supabase
      .from("agents")
      .select(`${columns}, channel_delays`)
      .eq(column, token)
      .maybeSingle();
    // Пока миграция channel_delays не применена, бот продолжает отвечать без задержки.
    if (withDelays.error?.message.includes("channel_delays")) {
      return supabase.from("agents").select(columns).eq(column, token).maybeSingle();
    }
    return withDelays;
  };

  let loaded = await lookupBy("tg_bot_token");
  if (!loaded.error && !loaded.data) {
    const fallback = await lookupBy("telegram_bot_token");
    if (!fallback.error || !/telegram_bot_token/.test(fallback.error.message)) {
      loaded = fallback;
    }
  }
  if (loaded.error) throw new Error(loaded.error.message);
  if (!loaded.data?.user_id) return null;
  return loaded.data as unknown as LoadedAgent;
}

async function handleUpdate(token: string, body: unknown) {
  const callbackQuery = readCallbackQuery(body);
  const message = callbackQuery ? null : readMessage(body);
  if (!callbackQuery && !message) return;

  const supabase = createSupabaseAdminClient();
  const agent = await loadAgentByTelegramToken(supabase, token);
  if (!agent?.user_id) return;

  if (callbackQuery) {
    await handleCallbackQuery(supabase, token, agent, callbackQuery);
    return;
  }
  if (!message) return;

  const startInfo = parseTelegramStartCommand(message.text);
  let matchedDeepLink: { id: string; code: string; assign_tags: string[]; welcome_text: string | null; clicks_count: number } | null = null;

  if (startInfo.isStart && startInfo.payload) {
    try {
      const { data: linkRow, error: linkError } = await supabase
        .from("tg_deep_links")
        .select("id, code, assign_tags, welcome_text, clicks_count")
        .eq("agent_id", agent.id)
        .eq("code", startInfo.payload)
        .maybeSingle();
      if (linkError) {
        if (!isMissingTelegramMarketingTableError(linkError)) {
          console.warn("[telegram webhook] deep link lookup:", linkError.message);
        }
      } else if (linkRow?.id) {
        matchedDeepLink = {
          id: String(linkRow.id),
          code: String(linkRow.code),
          assign_tags: normalizeTags(linkRow.assign_tags ?? []),
          welcome_text: typeof linkRow.welcome_text === "string" ? linkRow.welcome_text : null,
          clicks_count: Number(linkRow.clicks_count ?? 0),
        };
      }
    } catch (error) {
      if (!isMissingTelegramMarketingTableError(error)) {
        console.warn("[telegram webhook] deep link error:", error instanceof Error ? error.message : error);
      }
    }
  }

  // Zero-downtime subscriber upsert
  const subResult = await upsertTelegramSubscriber(supabase, {
    userId: String(agent.user_id),
    agentId: String(agent.id),
    chatId: message.chatId,
    username: message.username,
    firstName: message.firstNameRaw,
    lastName: message.lastName,
    languageCode: message.languageCode,
    source: matchedDeepLink ? "deep_link" : startInfo.isStart ? "bot_start" : "message",
    deepLinkCode: matchedDeepLink?.code ?? null,
    tags: matchedDeepLink?.assign_tags ?? [],
  });

  // Stop active sequences ONLY on real subscriber replies — never on the /start command that just enrolled them.
  if (subResult.id && !startInfo.isStart) {
    await stopActiveEnrollmentsForReply(supabase, {
      userId: String(agent.user_id),
      agentId: String(agent.id),
      subscriberId: subResult.id,
    });
  }

  // Trigger matching active sequences (new_subscriber / deep_link / tag_added).
  if (subResult.id) {
    const immediateIds: string[] = [];
    if (subResult.isNew) {
      const res = await triggerTelegramSequencesForEvent(supabase, {
        userId: String(agent.user_id),
        agentId: String(agent.id),
        subscriberId: subResult.id,
        event: { type: "new_subscriber" },
      });
      immediateIds.push(...res.immediateIds);
    }
    if (matchedDeepLink) {
      const dlRes = await triggerTelegramSequencesForEvent(supabase, {
        userId: String(agent.user_id),
        agentId: String(agent.id),
        subscriberId: subResult.id,
        event: { type: "deep_link", code: matchedDeepLink.code },
      });
      immediateIds.push(...dlRes.immediateIds);

      for (const tag of matchedDeepLink.assign_tags) {
        const tagRes = await triggerTelegramSequencesForEvent(supabase, {
          userId: String(agent.user_id),
          agentId: String(agent.id),
          subscriberId: subResult.id,
          event: { type: "tag_added", tag },
        });
        immediateIds.push(...tagRes.immediateIds);
      }
    }
    for (const enrollmentId of new Set(immediateIds)) {
      void runTelegramSequenceTick({ enrollmentId });
    }
  }

  if (matchedDeepLink) {
    try {
      await supabase
        .from("tg_deep_links")
        .update({ clicks_count: matchedDeepLink.clicks_count + 1 })
        .eq("id", matchedDeepLink.id);
    } catch (error) {
      console.warn("[telegram webhook] deep link click increment:", error instanceof Error ? error.message : error);
    }

    const welcomeText = matchedDeepLink.welcome_text?.trim() ?? "";
    if (welcomeText) {
      const { data: dup } = await supabase
        .from("messages")
        .select("id")
        .eq("external_message_id", `tg:${message.messageId}`)
        .limit(1);
      if (dup && dup.length > 0) return;

      const integrationId = await ensureTelegramIntegration(supabase, {
        userId: String(agent.user_id),
        agentId: String(agent.id),
      });
      const conversation = await upsertConversation(supabase, {
        userId: String(agent.user_id),
        agentId: String(agent.id),
        integrationId,
        externalChatId: message.chatId,
        contactName: message.contactName,
        preview: message.text,
      });

      await supabase.from("messages").insert({
        conversation_id: conversation.id,
        role: "user",
        content: message.text,
        status: "sent",
        external_message_id: `tg:${message.messageId}`,
      });

      const delivered = await sendTelegramText(token, message.chatId, welcomeText);
      await supabase.from("messages").insert({
        conversation_id: conversation.id,
        role: "assistant",
        content: welcomeText,
        status: delivered ? "sent" : "failed",
      });

      await supabase
        .from("conversations")
        .update({
          last_message_preview: welcomeText.slice(0, 140),
          last_message_at: new Date().toISOString(),
          agent_id: agent.id,
        })
        .eq("id", conversation.id);

      // Avoid double AI greeting for the same /start event when custom welcome_text was sent.
      return;
    }
  }

  await processInboundAndReply(supabase, token, agent, {
    chatId: message.chatId,
    externalId: `tg:${message.messageId}`,
    text: message.text,
    caption: message.caption,
    media: message.media,
    contactName: message.contactName,
    username: message.username,
    firstName: message.firstName,
    lastName: message.lastName,
    languageCode: message.languageCode,
  });
}

async function handleCallbackQuery(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  token: string,
  agent: LoadedAgent,
  cb: NonNullable<ReturnType<typeof readCallbackQuery>>,
) {
  // Always dismiss the loading spinner in Telegram immediately.
  await answerCallbackQuery(token, cb.id);

  const subResult = await upsertTelegramSubscriber(supabase, {
    userId: String(agent.user_id),
    agentId: String(agent.id),
    chatId: cb.chatId,
    username: cb.username,
    firstName: cb.firstNameRaw,
    lastName: cb.lastName,
    languageCode: cb.languageCode,
    source: "message",
  });

  // Check if this is a Telegram sequence inline button (tgseq:...)
  const seqParsed = parseSequenceCallbackData(cb.data);
  if (seqParsed) {
    let seqButtonText = "";
    let seqButtonPrompt = "";
    let isSeqCallbackButton = false;

    try {
      const { data: logRow, error: logErr } = await supabase
        .from("tg_sequence_step_logs")
        .select("id, sequence_id, step_id, subscriber_id, clicked_at")
        .eq("id", seqParsed.stepLogId)
        .maybeSingle();

      if (logErr) {
        if (!isMissingTelegramSequenceTableError(logErr)) {
          console.warn("[telegram webhook] sequence callback log lookup:", logErr.message);
        }
        return;
      }
      if (!logRow?.id) return;

      const { data: seqRow } = await supabase
        .from("tg_sequences")
        .select("id, agent_id, stop_config")
        .eq("id", logRow.sequence_id)
        .eq("agent_id", agent.id)
        .maybeSingle();
      if (!seqRow?.id) return;

      if (logRow.step_id) {
        const { data: stepRow } = await supabase
          .from("tg_sequence_steps")
          .select("id, buttons, clicks_count")
          .eq("id", logRow.step_id)
          .maybeSingle();

        if (stepRow?.id) {
          if (!logRow.clicked_at) {
            const { data: marked } = await supabase
              .from("tg_sequence_step_logs")
              .update({ clicked_at: new Date().toISOString() })
              .eq("id", logRow.id)
              .is("clicked_at", null)
              .select("id");
            if (marked && marked.length > 0) {
              await supabase
                .from("tg_sequence_steps")
                .update({ clicks_count: Number(stepRow.clicks_count ?? 0) + 1 })
                .eq("id", stepRow.id);
            }
          }

          const buttons = normalizeBroadcastButtons(stepRow.buttons);
          const targetBtn = buttons[seqParsed.buttonIndex];
          if (targetBtn && targetBtn.type === "callback") {
            isSeqCallbackButton = true;
            seqButtonText = targetBtn.text.trim();
            seqButtonPrompt = targetBtn.prompt?.trim() ?? "";
          }
        }
      }

      if (isSeqCallbackButton && subResult.id) {
        await stopActiveEnrollmentsForReply(supabase, {
          userId: String(agent.user_id),
          agentId: String(agent.id),
          subscriberId: subResult.id,
        });
      }
    } catch (error) {
      if (!isMissingTelegramSequenceTableError(error)) {
        console.warn("[telegram webhook] sequence callback error:", error instanceof Error ? error.message : error);
      }
      return;
    }

    if (!isSeqCallbackButton) return;
    const intentText = seqButtonPrompt || seqButtonText;
    if (!intentText) return;

    await processInboundAndReply(supabase, token, agent, {
      chatId: cb.chatId,
      externalId: `tgseqcb:${cb.id}`,
      text: intentText.slice(0, 8000),
      caption: "",
      media: null,
      contactName: cb.contactName,
      username: cb.username,
      firstName: cb.firstName,
      lastName: cb.lastName,
      languageCode: cb.languageCode,
    });
    return;
  }

  const parsed = parseBroadcastCallbackData(cb.data);
  if (!parsed) return;

  let buttonText = "";
  let buttonPrompt = "";
  let isCallbackButton = false;

  try {
    const { data: broadcastRow, error: bcError } = await supabase
      .from("tg_broadcasts")
      .select("id, buttons, clicks_count")
      .eq("id", parsed.broadcastId)
      .eq("agent_id", agent.id)
      .maybeSingle();

    if (bcError) {
      if (!isMissingTelegramMarketingTableError(bcError)) {
        console.warn("[telegram webhook] broadcast callback lookup:", bcError.message);
      }
      return;
    }
    if (!broadcastRow?.id) return;

    // Track unique click per recipient strictly once.
    const { data: clickedRows } = await supabase
      .from("tg_broadcast_recipients")
      .update({ clicked_at: new Date().toISOString() })
      .eq("broadcast_id", broadcastRow.id)
      .eq("chat_id", cb.chatId)
      .is("clicked_at", null)
      .select("id");

    if (clickedRows && clickedRows.length > 0) {
      await supabase
        .from("tg_broadcasts")
        .update({ clicks_count: Number(broadcastRow.clicks_count ?? 0) + 1 })
        .eq("id", broadcastRow.id);
    }

    const buttons = normalizeBroadcastButtons(broadcastRow.buttons);
    const targetButton = buttons[parsed.buttonIndex];
    if (targetButton && targetButton.type === "callback") {
      isCallbackButton = true;
      buttonText = targetButton.text.trim();
      buttonPrompt = targetButton.prompt?.trim() ?? "";
    }
  } catch (error) {
    if (!isMissingTelegramMarketingTableError(error)) {
      console.warn("[telegram webhook] callback tracking error:", error instanceof Error ? error.message : error);
    }
    return;
  }

  if (!isCallbackButton) return;
  const intentText = buttonPrompt || buttonText;
  if (!intentText) return;

  await processInboundAndReply(supabase, token, agent, {
    chatId: cb.chatId,
    externalId: `tgcb:${cb.id}`,
    text: intentText.slice(0, 8000),
    caption: "",
    media: null,
    contactName: cb.contactName,
    username: cb.username,
    firstName: cb.firstName,
    lastName: cb.lastName,
    languageCode: cb.languageCode,
  });
}

async function processInboundAndReply(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  token: string,
  agent: LoadedAgent,
  event: TelegramInboundEvent,
) {
  const { data: duplicate, error: duplicateError } = await supabase
    .from("messages")
    .select("id")
    .eq("external_message_id", event.externalId)
    .limit(1);
  if (duplicateError) throw new Error(duplicateError.message);
  if (duplicate && duplicate.length > 0) return;

  const integrationId = await ensureTelegramIntegration(supabase, {
    userId: String(agent.user_id),
    agentId: String(agent.id),
  });
  const conversation = await upsertConversation(supabase, {
    userId: String(agent.user_id),
    agentId: String(agent.id),
    integrationId,
    externalChatId: event.chatId,
    contactName: event.contactName,
    preview: event.text,
  });

  let storedAttachments: ChatMessageAttachment[] = [];
  let messageText = event.text;
  if (event.media) {
    const resolved = await resolveTelegramMedia(supabase, token, {
      userId: String(agent.user_id),
      conversationId: conversation.id,
      media: event.media,
      caption: event.caption,
    });
    if (resolved.attachment) storedAttachments = [resolved.attachment];
    messageText = resolved.text;
    await supabase
      .from("conversations")
      .update({ last_message_preview: messageText.slice(0, 140) })
      .eq("id", conversation.id);
  }

  const inboundPayload: {
    conversation_id: string;
    role: "user";
    content: string;
    status: "sent";
    external_message_id: string;
    attachments?: ChatMessageAttachment[];
  } = {
    conversation_id: conversation.id,
    role: "user",
    content: messageText,
    status: "sent",
    external_message_id: event.externalId,
  };
  if (storedAttachments.length > 0) inboundPayload.attachments = storedAttachments;

  let { error: inboundError } = await supabase.from("messages").insert(inboundPayload);
  if (inboundError && inboundPayload.attachments && isMissingAttachmentsColumn(inboundError.message)) {
    delete inboundPayload.attachments;
    ({ error: inboundError } = await supabase.from("messages").insert(inboundPayload));
  }
  if (inboundError) throw new Error(inboundError.message);

  const { retireTasksForConversation } = await import("@/lib/proactive/stale");
  await retireTasksForConversation(supabase, {
    userId: String(agent.user_id),
    conversationId: conversation.id,
    contact: event.chatId,
  });
  await markClientReplied(supabase, conversation.id);

  const channelOn =
    !agent.active_channels ||
    typeof agent.active_channels !== "object" ||
    Array.isArray(agent.active_channels) ||
    (agent.active_channels as { telegram?: unknown }).telegram !== false;

  if (agent.tg_is_active === true && agent.is_active === true && channelOn) {
    await maybeCreateDealFromChannelMessage({
      userId: String(agent.user_id),
      provider: "telegram",
      agentId: String(agent.id),
      conversationId: conversation.id,
      contactName: event.contactName,
      contactHandle: event.username || event.chatId,
      messagePreview: messageText,
    });
  }

  if (agent.tg_is_active !== true || agent.is_active !== true || !channelOn) return;
  if (!conversation.botActive) {
    const { data: pause } = await supabase
      .from("conversations")
      .select("bot_paused_until")
      .eq("id", conversation.id)
      .maybeSingle();
    const until = pause?.bot_paused_until ? String(pause.bot_paused_until) : "неизвестно";
    console.log(`Остановка: чат на паузе до ${until}`);
    return;
  }
  if (
    await pauseIfDialogueOverLimit(supabase, conversation.id, {
      agent: readMessageLimit(agent.limit_agent_messages),
      client: readMessageLimit(agent.limit_client_messages),
      total: readMessageLimit(agent.limit_total_messages),
    })
  ) {
    console.log("Остановка: превышен лимит сообщений");
    return;
  }
  if (await pauseIfBotLoopDetected(supabase, conversation.id, String(agent.id))) {
    return;
  }

  const { data: history, error: historyError } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .limit(40);
  if (historyError) throw new Error(historyError.message);

  const dialogue = normalizeDialogueForLlm(
    (history ?? [])
      .reverse()
      .filter((item) => item.role === "user" || item.role === "assistant")
      .map((item) => ({
        role: item.role as "user" | "assistant",
        content: item.content as string,
      })),
  );

  // Имя клиента для ИИ: в БД хранится чистый текст, а в контекст модели последнее
  // сообщение клиента уходит с языко-нейтральной системной заметкой.
  const lastUserIndex = dialogue.map((item) => item.role).lastIndexOf("user");
  const question = lastUserIndex >= 0 ? dialogue[lastUserIndex].content : messageText;
  if (lastUserIndex >= 0) {
    const original = dialogue[lastUserIndex];
    dialogue[lastUserIndex] = {
      ...original,
      content: `[SYSTEM_EVENT: customer_name=${event.firstName}]\n${original.content}`,
    };
  }

  const model = normalizeAgentModel(agent.model);
  const humanize = await loadAgentHumanize(supabase, String(agent.id));
  const linked = await attachSiteContext(supabase, {
    agentId: String(agent.id),
    conversationId: conversation.id,
    userText: question,
    system: await withKnowledge(
      systemPromptWithSplit(
        interpolatePrompt((agent.system_prompt as string) || "You are a STRIKE agent.", {
          source: "telegram",
          client_name: event.firstName,
        }),
        agent.split_messages,
        humanize,
      ),
      String(agent.id),
      question,
    ),
  });
  const completion = await completeWithNotifyManager({
    model,
    temperature: model.includes("gpt-6") ? 1 : clampTemperature(agent.temperature),
    messages: [
      {
        role: "system",
        content: linked.system,
      },
      ...dialogue,
    ],
    chat: {
      supabase,
      conversationId: conversation.id,
      agentId: String(agent.id),
      channel: "telegram",
      clientHandle: event.username ? `@${event.username}` : event.chatId,
      clientName: event.contactName,
    },
  });

  const reply = completion.text;
  if (!reply) return;

  // Задержка канала: одна пауза перед отправкой ответа; между частями — только пауза «на печать».
  const responseDelay = readChannelDelays(agent.channel_delays).telegram;
  const chunks = replyChunks(reply, agent.split_messages, humanize);
  let preview = chunks[0] ?? reply;
  let repliedOk = false;

  for (const [index, chunk] of chunks.entries()) {
    let delivered = false;
    try {
      // Пауза «на печать» между сообщениями одного ответа (2–4 с).
      if (index > 0) await sleep(splitPauseMs(agent));
      else if (responseDelay > 0) await sleep(responseDelay * 1000);
      delivered = await sendTelegramText(token, event.chatId, chunk);
    } catch (sendError) {
      console.error("[telegram webhook] send", sendError instanceof Error ? sendError.message : sendError);
    }

    const { error: storedError } = await supabase.from("messages").insert({
      conversation_id: conversation.id,
      role: "assistant",
      content: chunk,
      status: delivered ? "sent" : "failed",
    });
    if (storedError) throw new Error(storedError.message);
    preview = chunk;
    repliedOk = delivered;
    if (!delivered) break;
  }

  await supabase
    .from("conversations")
    .update({
      last_message_preview: preview.slice(0, 140),
      last_message_at: new Date().toISOString(),
      agent_id: agent.id,
    })
    .eq("id", conversation.id);

  // Ответ ушёл клиенту — запускаем отсчёт для умного follow-up.
  if (repliedOk) await markAgentReplied(supabase, conversation.id);
}

async function sendTelegramText(token: string, chatId: string, text: string): Promise<boolean> {
  try {
    let response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: markdownToTelegramHtml(text), parse_mode: "HTML" }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(20000),
      });
    }
    return response.ok;
  } catch (error) {
    console.error("[telegram webhook] sendTelegramText", error instanceof Error ? error.message : error);
    return false;
  }
}

async function answerCallbackQuery(token: string, callbackQueryId: string): Promise<void> {
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackQueryId }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.warn("[telegram webhook] answerCallbackQuery", error instanceof Error ? error.message : error);
  }
}

type TelegramMediaHint = {
  kind: Extract<ChatAttachmentKind, "video" | "image" | "audio" | "document">;
  fileId: string;
  mimeType: string;
  fileName: string;
};

async function resolveTelegramMedia(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  botToken: string,
  input: {
    userId: string;
    conversationId: string;
    media: TelegramMediaHint;
    caption: string;
  },
): Promise<{ text: string; attachment: ChatMessageAttachment | null }> {
  const fallbackText = (status?: ChatMessageAttachment["status"]) =>
    formatMediaMessageContent(input.media.kind, input.caption, {
      fileName: input.media.kind === "document" ? input.media.fileName : null,
      status,
    }).slice(0, 8000);

  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(input.media.fileId)}`,
      { cache: "no-store", signal: AbortSignal.timeout(15_000) },
    );
    const metaJson = (await metaRes.json().catch(() => null)) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    } | null;
    const filePath = metaJson?.result?.file_path?.trim();
    if (!metaRes.ok || !metaJson?.ok || !filePath) {
      return {
        text: fallbackText("failed"),
        attachment: {
          id: crypto.randomUUID(),
          kind: input.media.kind,
          status: "failed",
          mimeType: input.media.mimeType,
          fileName: input.media.fileName,
        },
      };
    }

    const download = await downloadRemoteMediaWithLimit(
      `https://api.telegram.org/file/bot${botToken}/${filePath}`,
    );
    if (!download.ok) {
      const attachment =
        download.reason === "too_large"
          ? makeTooLargeAttachment({
              kind: input.media.kind,
              mimeType: input.media.mimeType,
              fileName: input.media.fileName,
              sizeBytes: download.sizeBytes ?? metaJson.result?.file_size ?? null,
            })
          : {
              id: crypto.randomUUID(),
              kind: input.media.kind,
              status: "failed" as const,
              mimeType: input.media.mimeType,
              fileName: input.media.fileName,
            };
      return { text: fallbackText(attachment.status), attachment };
    }

    const mimeType =
      download.mimeType && download.mimeType !== "application/octet-stream"
        ? download.mimeType
        : input.media.mimeType;
    const attachment = await uploadChatMedia(supabase, {
      userId: input.userId,
      conversationId: input.conversationId,
      kind: input.media.kind,
      bytes: download.bytes,
      mimeType,
      fileName: input.media.fileName,
    });
    return { text: fallbackText(attachment.status), attachment };
  } catch (error) {
    console.error("[telegram media]", error instanceof Error ? error.message : error);
    return {
      text: fallbackText("failed"),
      attachment: {
        id: crypto.randomUUID(),
        kind: input.media.kind,
        status: "failed",
        mimeType: input.media.mimeType,
        fileName: input.media.fileName,
      },
    };
  }
}

function readCallbackQuery(body: unknown) {
  const record = asRecord(body);
  const cb = asRecord(record.callback_query);
  const id = stringValue(cb.id);
  const data = stringValue(cb.data);
  const from = asRecord(cb.from);
  const message = asRecord(cb.message);
  const chat = asRecord(message.chat);
  const chatId = stringValue(chat.id) || stringValue(from.id);
  if (!id || !chatId || !data) return null;

  const firstNameRaw = stringValue(from.first_name).slice(0, 120) || null;
  const lastName = stringValue(from.last_name).slice(0, 120) || null;
  const name = [firstNameRaw, lastName].filter(Boolean).join(" ");
  const username = stringValue(from.username).replace(/^@/, "") || null;
  const languageCode = stringValue(from.language_code).slice(0, 16) || null;
  const firstName = (firstNameRaw ?? "").replace(/\s+/g, " ").slice(0, 80) || "Customer";

  return {
    id,
    data,
    chatId,
    contactName: name || null,
    username,
    firstName,
    firstNameRaw,
    lastName,
    languageCode,
  };
}

function readMessage(body: unknown) {
  const record = asRecord(body);
  const message = asRecord(record.message);
  const chat = asRecord(message.chat);
  const from = asRecord(message.from);
  const chatId = stringValue(chat.id);
  const messageId = stringValue(message.message_id);
  if (!chatId || !messageId) return null;

  const caption = stringValue(message.caption).slice(0, 8000);
  const plainText = stringValue(message.text).slice(0, 8000);
  const media = readTelegramMedia(message);
  if (!plainText && !media) return null;

  const text = media
    ? formatMediaMessageContent(media.kind, caption, {
        fileName: media.kind === "document" ? media.fileName : null,
      }).slice(0, 8000)
    : plainText;

  const firstNameRaw = stringValue(from.first_name).slice(0, 120) || null;
  const lastName = stringValue(from.last_name).slice(0, 120) || null;
  const name = [firstNameRaw, lastName].filter(Boolean).join(" ");
  const username = stringValue(from.username).replace(/^@/, "") || null;
  const languageCode = stringValue(from.language_code).slice(0, 16) || null;
  const firstName = (firstNameRaw ?? "").replace(/\s+/g, " ").slice(0, 80) || "Customer";
  return {
    chatId,
    messageId,
    text,
    caption,
    media,
    contactName: name || null,
    username,
    firstName,
    firstNameRaw,
    lastName,
    languageCode,
  };
}

function readTelegramMedia(message: Record<string, unknown>): TelegramMediaHint | null {
  const video = asRecord(message.video);
  if (stringValue(video.file_id)) {
    return {
      kind: "video",
      fileId: stringValue(video.file_id),
      mimeType: stringValue(video.mime_type) || "video/mp4",
      fileName: stringValue(video.file_name) || "video.mp4",
    };
  }
  const videoNote = asRecord(message.video_note);
  if (stringValue(videoNote.file_id)) {
    return {
      kind: "video",
      fileId: stringValue(videoNote.file_id),
      mimeType: "video/mp4",
      fileName: "video_note.mp4",
    };
  }
  const photos = Array.isArray(message.photo) ? message.photo : [];
  if (photos.length > 0) {
    const largest = asRecord(photos[photos.length - 1]);
    if (stringValue(largest.file_id)) {
      return {
        kind: "image",
        fileId: stringValue(largest.file_id),
        mimeType: "image/jpeg",
        fileName: "photo.jpg",
      };
    }
  }
  const voice = asRecord(message.voice);
  if (stringValue(voice.file_id)) {
    return {
      kind: "audio",
      fileId: stringValue(voice.file_id),
      mimeType: stringValue(voice.mime_type) || "audio/ogg",
      fileName: "voice.ogg",
    };
  }
  const audio = asRecord(message.audio);
  if (stringValue(audio.file_id)) {
    return {
      kind: "audio",
      fileId: stringValue(audio.file_id),
      mimeType: stringValue(audio.mime_type) || "audio/mpeg",
      fileName: stringValue(audio.file_name) || "audio.mp3",
    };
  }
  const doc = asRecord(message.document);
  if (stringValue(doc.file_id)) {
    const mimeType = stringValue(doc.mime_type) || "application/octet-stream";
    const kind: TelegramMediaHint["kind"] = mimeType.startsWith("video/")
      ? "video"
      : mimeType.startsWith("image/")
        ? "image"
        : mimeType.startsWith("audio/")
          ? "audio"
          : "document";
    return {
      kind,
      fileId: stringValue(doc.file_id),
      mimeType,
      fileName: stringValue(doc.file_name) || "file",
    };
  }
  return null;
}

async function ensureTelegramIntegration(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  input: { userId: string; agentId: string },
) {
  const externalId = `tg:${input.agentId}`;
  const { data: existing, error: lookupError } = await supabase
    .from("integrations")
    .select("id")
    .eq("provider", "telegram")
    .eq("external_id", externalId)
    .limit(1)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);
  if (existing?.id) {
    await supabase.from("integrations").update({ agent_id: input.agentId, status: "connected" }).eq("id", existing.id);
    return existing.id as string;
  }

  const { data, error } = await supabase
    .from("integrations")
    .insert({
      user_id: input.userId,
      agent_id: input.agentId,
      provider: "telegram",
      name: "Telegram",
      status: "connected",
      external_id: externalId,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Не удалось привязать Telegram.");
  return data.id as string;
}

async function upsertConversation(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  input: {
    userId: string;
    agentId: string;
    integrationId: string;
    externalChatId: string;
    contactName: string | null;
    preview: string;
  },
) {
  const { data: existing, error: lookupError } = await supabase
    .from("conversations")
    .select("id")
    .eq("integration_id", input.integrationId)
    .eq("external_chat_id", input.externalChatId)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);

  const patch = {
    user_id: input.userId,
    agent_id: input.agentId,
    last_message_preview: input.preview.slice(0, 140),
    last_message_at: new Date().toISOString(),
    ...(input.contactName ? { contact_name: input.contactName } : {}),
  };

  if (existing?.id) {
    const { error } = await supabase.from("conversations").update(patch).eq("id", existing.id);
    if (error) throw new Error(error.message);
    const flags = await readBotFlags(supabase, [existing.id as string]);
    return { id: existing.id as string, botActive: flags.get(existing.id as string) ?? true };
  }

  const { data, error } = await supabase
    .from("conversations")
    .insert({ ...patch, integration_id: input.integrationId, external_chat_id: input.externalChatId })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Не удалось создать диалог.");
  return { id: data.id as string, botActive: true };
}

function clampTemperature(value: unknown) {
  const temperature = Number(value);
  if (!Number.isFinite(temperature)) return 0.7;
  return Math.min(2, Math.max(0, temperature));
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function stringValue(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}
