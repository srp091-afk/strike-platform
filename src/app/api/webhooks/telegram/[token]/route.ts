import type { NextRequest } from "next/server";

import { normalizeAgentModel, readChannelDelays, readMessageLimit } from "@/lib/agent-models";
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
import { interpolatePrompt } from "@/lib/utils/prompt-parser";
import { completeWithNotifyManager } from "@/lib/notify-manager";
import { loadAgentHumanize } from "@/lib/agents/humanize";
import { attachSiteContext } from "@/lib/agents/link-chat";
import { replyChunks, sleep, splitPauseMs, systemPromptWithSplit } from "@/lib/reply";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { markdownToTelegramHtml } from "@/lib/telegram-format";

export const maxDuration = 300;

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

async function handleUpdate(token: string, body: unknown) {
  const message = readMessage(body);
  if (!message) return;

  const supabase = createSupabaseAdminClient();
  const columns =
    "id, user_id, system_prompt, model, temperature, is_active, active_channels, split_messages, split_pause_min_sec, split_pause_max_sec, limit_agent_messages, limit_client_messages, limit_total_messages, tg_bot_token, tg_is_active";
  const withDelays = await supabase
    .from("agents")
    .select(`${columns}, channel_delays`)
    .eq("tg_bot_token", token)
    .maybeSingle();
  // Пока миграция channel_delays не применена, бот продолжает отвечать без задержки.
  const loaded = withDelays.error?.message.includes("channel_delays")
    ? await supabase.from("agents").select(columns).eq("tg_bot_token", token).maybeSingle()
    : withDelays;
  const agent = loaded.data as ((typeof withDelays)["data"] & { channel_delays?: unknown }) | null;
  const error = loaded.error;

  if (error) throw new Error(error.message);
  if (!agent?.user_id || !agent.tg_bot_token) return;

  const externalId = `tg:${message.messageId}`;
  const { data: duplicate, error: duplicateError } = await supabase
    .from("messages")
    .select("id")
    .eq("external_message_id", externalId)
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
    externalChatId: message.chatId,
    contactName: message.contactName,
    preview: message.text,
  });

  let storedAttachments: ChatMessageAttachment[] = [];
  let messageText = message.text;
  if (message.media) {
    const resolved = await resolveTelegramMedia(supabase, token, {
      userId: String(agent.user_id),
      conversationId: conversation.id,
      media: message.media,
      caption: message.caption,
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
    external_message_id: externalId,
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
    contact: message.chatId,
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
      contactName: message.contactName,
      contactHandle: message.username || message.chatId,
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
      content: `[SYSTEM_EVENT: customer_name=${message.firstName}]\n${original.content}`,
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
          client_name: message.firstName,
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
      clientHandle: message.username ? `@${message.username}` : message.chatId,
      clientName: message.contactName,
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
      let response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Ответ ИИ — Markdown (**жирный**): конвертируем в HTML под parse_mode.
        body: JSON.stringify({ chat_id: message.chatId, text: markdownToTelegramHtml(chunk), parse_mode: "HTML" }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) {
        // Telegram строго валидирует HTML: при отклонении разметки повторяем plain text.
        response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: message.chatId, text: chunk }),
          signal: AbortSignal.timeout(20000),
        });
      }
      delivered = response.ok;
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

  const name = [stringValue(from.first_name), stringValue(from.last_name)].filter(Boolean).join(" ");
  const username = stringValue(from.username).replace(/^@/, "");
  const firstName = stringValue(from.first_name).replace(/\s+/g, " ").slice(0, 80) || "Customer";
  return { chatId, messageId, text, caption, media, contactName: name || null, username: username || null, firstName };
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
