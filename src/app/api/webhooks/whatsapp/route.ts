import { revalidatePath } from "next/cache";
import { after, type NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { normalizeAgentModel, readChannelDelays, readHandoffDuration, readMessageLimit } from "@/lib/agent-models";
import { pauseBotForHandoff, pauseIfBotLoopDetected, pauseIfDialogueOverLimit, readBotFlags } from "@/lib/bot-state";
import { maybeCreateDealFromChannelMessage } from "@/lib/crm/automation-server";
import { loadConversationLeadContext } from "@/lib/crm/whatsapp-lead-automation-server";
import {
  stopLeadWhatsAppEnrollmentsOnClientReply,
  stopLeadWhatsAppEnrollmentsOnManagerReply,
} from "@/lib/lead-whatsapp/server";
import {
  buildMediaSystemMarker,
  normalizeDialogueForLlm,
  parseStoredAttachments,
  type ChatMessageAttachment,
} from "@/lib/chat-media";
import { isMissingAttachmentsColumn } from "@/lib/chat-media-server";
import { isEvolutionInstance, sendTextMessage } from "@/lib/evolution-api";
import { readEvolutionContent, type EvolutionInboundMedia } from "@/lib/evolution-inbound";
import { markAgentReplied, markClientReplied } from "@/lib/followup";
import { getGreenChatHistory, sendGreenMessage, type GreenCredentials } from "@/lib/green-api";
import { withKnowledge } from "@/lib/knowledge";
import { interpolatePrompt, phoneFromHandle } from "@/lib/utils/prompt-parser";
import { completeWithNotifyManager } from "@/lib/notify-manager";
import { loadAgentHumanize } from "@/lib/agents/humanize";
import { attachSiteContext } from "@/lib/agents/link-chat";
import { replyChunks, sleep, splitPauseMs, systemPromptWithSplit } from "@/lib/reply";
import { readGreenMedia, resolveEvolutionMedia, resolveWhatsAppMedia, visionModel, type VisionImage, type WhatsAppMedia } from "@/lib/whatsapp-media";

type AdminClient = SupabaseClient;

/** Vercel Pro max — OpenAI + Green delivery can exceed the default 60/180s window. */
export const maxDuration = 300;

type IncomingJob = {
  userId: string;
  agentId: string;
  integrationId: string;
  conversationId: string;
  credentials: GreenCredentials;
  from: string;
  contactName: string | null;
  messageId: string | null;
  sentAt: string | null;
  text: string;
  media: WhatsAppMedia | null;
  evolutionMedia: EvolutionInboundMedia | null;
  passiveAttachment: ChatMessageAttachment | null;
  dbMessageId: string | null;
  shouldReply: boolean;
  transport: "green" | "evolution";
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    // Реакция (эмодзи на сообщение) — не реплика: ни в историю, ни в LLM, ни на паузу бота.
    if (isReactionEvent(body)) {
      return Response.json({ ok: true, success: true, status: "ok" }, { status: 200 });
    }
    const type = stringValue(asRecord(body).typeWebhook);
    if (type === "incomingMessageReceived") {
      // Ack GREEN-API immediately; heavy OpenAI/media work runs in after().
      const job = await enqueueIncoming(request, body);
      if (job) {
        after(() =>
          processIncomingAi(job).catch((error) => {
            console.error("[whatsapp webhook] after", error instanceof Error ? error.message : error);
          }),
        );
      }
    } else if (readOutgoing(body)) {
      after(() =>
        handleOutgoing(request, body).catch((error) => {
          console.error("[whatsapp webhook] outgoing", error instanceof Error ? error.message : error);
        }),
      );
    }
  } catch (error) {
    console.error("[whatsapp webhook]", error);
  }

  return Response.json({ ok: true, success: true }, { status: 200 });
}

async function handleOutgoing(request: NextRequest, body: unknown) {
  const outgoing = readOutgoing(body);
  if (!outgoing) return;

  const supabase = createWebhookAdmin();
  const duplicate = outgoing.messageId ? await messageExists(supabase, outgoing.messageId) : false;
  const channel = await resolveWhatsAppAccount(request, body, supabase);
  if (!channel) return;

  let conversationId: string | null = null;
  if (!duplicate && outgoing.text) {
    const conversation = await upsertConversation(supabase, {
      userId: channel.userId,
      agentId: channel.agentId,
      integrationId: channel.integrationId,
      externalChatId: outgoing.from,
      contactName: outgoing.contactName,
      preview: outgoing.text,
    });
    conversationId = conversation.id;
    await insertMessage(supabase, {
      userId: channel.userId,
      conversationId: conversation.id,
      role: "assistant",
      content: outgoing.text,
      status: "sent",
      externalMessageId: outgoing.messageId,
      createdAt: outgoing.sentAt,
    });
  } else {
    conversationId = await findConversationId(supabase, channel.integrationId, outgoing.from);
  }

  if (!outgoing.operator) return;
  if (!conversationId) {
    const conversation = await upsertConversation(supabase, {
      userId: channel.userId,
      agentId: channel.agentId,
      integrationId: channel.integrationId,
      externalChatId: outgoing.from,
      contactName: outgoing.contactName,
      preview: outgoing.text || "Сообщение оператора",
      touchPreview: Boolean(outgoing.text),
    });
    conversationId = conversation.id;
  }

  await pauseBotForHandoff(supabase, conversationId, await readAgentHandoffDuration(supabase, channel.agentId));
  void stopLeadWhatsAppEnrollmentsOnManagerReply(supabase, { conversationId });
}

/**
 * Fast path: resolve channel, claim message id in DB (stops GREEN-API retries),
 * return a job for after() or null when nothing else to do.
 */
async function enqueueIncoming(request: NextRequest, body: unknown): Promise<IncomingJob | null> {
  const parsed = readIncoming(body);
  if (!parsed) return null;

  const supabase = createWebhookAdmin();
  const channel = await resolveWhatsAppAccount(request, body, supabase);
  if (!channel) return null;

  const priorId = await findConversationId(supabase, channel.integrationId, parsed.from);
  // Scope dedup by conversation_id when conversation exists so two connected instances never collide.
  if (parsed.messageId && priorId && (await messageExists(supabase, parsed.messageId, priorId))) {
    console.log("[whatsapp webhook] skip duplicate idMessage", parsed.messageId);
    return null;
  }

  const previewSeed =
    parsed.text.trim() ||
    (parsed.media
      ? buildMediaSystemMarker(parsed.media.kind, {
          fileName: parsed.media.kind === "document" ? parsed.media.fileName : null,
        })
      : "");
  if (!previewSeed && !parsed.media) return null;

  const conversation = await upsertConversation(supabase, {
    userId: channel.userId,
    agentId: channel.agentId,
    integrationId: channel.integrationId,
    externalChatId: parsed.from,
    contactName: parsed.contactName,
    preview: previewSeed || "Сообщение",
  });
  const conversationId = conversation.id;

  const dbMessageId = await claimUserMessage(supabase, {
    userId: channel.userId,
    conversationId,
    content: previewSeed || "Сообщение",
    externalMessageId: parsed.messageId,
    createdAt: parsed.sentAt,
  });
  if (!dbMessageId) {
    console.log("[whatsapp webhook] skip duplicate claim", parsed.messageId);
    return null;
  }
  await markClientReplied(supabase, conversationId);
  void stopLeadWhatsAppEnrollmentsOnClientReply(supabase, {
    conversationId,
    channelId: channel.integrationId,
    phoneRaw: parsed.from,
  });
  if (channel.crmAutoCreateAllowed) {
    await maybeCreateDealFromChannelMessage({
      userId: channel.userId,
      provider: "whatsapp",
      agentId: channel.agentId,
      conversationId,
      contactName: parsed.contactName,
      contactPhone: phoneFromHandle(parsed.from),
      contactHandle: parsed.from,
      messagePreview: previewSeed || "Сообщение",
    });
  }

  let shouldReply = true;
  if (!channel.canReply) {
    console.log("Остановка: ответы WhatsApp выключены");
    shouldReply = false;
  } else if (await processingLockIsFresh(supabase, conversationId)) {
    console.log("Остановка: is_processing = true (enqueue)");
    await bindConversationAgent(supabase, conversationId, channel.agentId);
    shouldReply = false;
  } else if (priorId) {
    const assistantAt = await latestAssistantAt(supabase, priorId);
    if (isLateClientMessage(parsed.sentAt, assistantAt)) {
      console.log("Остановка: позднее сообщение клиента (enqueue)");
      shouldReply = false;
    }
  }
  if (shouldReply && !conversation.botActive) {
    await logChatPause(supabase, conversationId);
    shouldReply = false;
  }

  // Always run after() when media is present so files are stored even if the bot is paused.
  if (!shouldReply && !parsed.media) return null;

  return {
    userId: channel.userId,
    agentId: channel.agentId,
    integrationId: channel.integrationId,
    conversationId,
    credentials: channel.credentials,
    from: parsed.from,
    contactName: parsed.contactName,
    messageId: parsed.messageId,
    sentAt: parsed.sentAt,
    text: parsed.text,
    media: parsed.media,
    evolutionMedia: null,
    passiveAttachment: null,
    dbMessageId,
    shouldReply,
    transport: "green",
  };
}

/** Slow path (after ack): media download/upload (always runs even if bot is off), OpenAI, send. */
async function processIncomingAi(job: IncomingJob) {
  const supabase = createWebhookAdmin();

  // Second line of defense if a retry slipped past enqueue.
  if (job.messageId && !(await messageExists(supabase, job.messageId, job.conversationId))) {
    console.log("[whatsapp webhook] message claim missing, abort", job.messageId);
    return;
  }

  let text = job.text;
  let image: VisionImage | null = null;
  if (job.media || job.evolutionMedia) {
    const storage = {
      supabase,
      userId: job.userId,
      conversationId: job.conversationId,
    };
    const resolved = job.evolutionMedia
      ? await resolveEvolutionMedia(job.credentials.idInstance, job.evolutionMedia, storage).catch((error) => {
          console.error(
            "[chat-media]",
            JSON.stringify({
              stage: "evolution_download",
              conversationId: job.conversationId,
              messageId: job.messageId,
              instance: job.credentials.idInstance,
              kind: job.evolutionMedia!.kind,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          const fallbackAttachment: ChatMessageAttachment = {
            id: crypto.randomUUID(),
            kind: job.evolutionMedia!.kind,
            status: "failed",
            mimeType: job.evolutionMedia!.mimeType,
            fileName: job.evolutionMedia!.fileName,
          };
          return { text: job.text, image: null as VisionImage | null, attachment: fallbackAttachment };
        })
      : await resolveWhatsAppMedia(job.media!, job.credentials, storage).catch((error) => {
          console.error(
            "[chat-media]",
            JSON.stringify({
              stage: "whatsapp_media",
              conversationId: job.conversationId,
              messageId: job.messageId,
              instance: job.credentials.idInstance,
              kind: job.media!.kind,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          const fallbackAttachment: ChatMessageAttachment = {
            id: crypto.randomUUID(),
            kind: job.media!.kind,
            status: "failed",
            mimeType: job.media!.mimeType,
            fileName: job.media!.fileName,
          };
          return { text: job.text, image: null as VisionImage | null, attachment: fallbackAttachment };
        });
    text = resolved.text;
    image = resolved.image;
    if (text.trim() || resolved.attachment) {
      await storeResolvedInbound(supabase, job, text, resolved.attachment);
    }
  }

  if (!job.shouldReply) return;
  if (!text.trim()) return;

  const { data: agent, error: agentError } = await loadWhatsAppAgent(supabase, job.agentId);
  if (agentError) throw new Error(agentError.message);
  if (!agent || !agent.is_active) {
    throw new Error("Агент не найден или выключен.");
  }
  if (!whatsappChannelEnabled(agent.active_channels)) return;

  const assistantAt = await latestAssistantAt(supabase, job.conversationId);
  if (isLateClientMessage(job.sentAt, assistantAt)) {
    console.log("Остановка: позднее сообщение клиента");
    return;
  }

  if (job.transport !== "evolution") {
    await syncOpeningHistory(supabase, job.conversationId, job.userId, job.from, job.credentials);
  }
  if (!(await readBotActive(supabase, job.conversationId))) {
    await logChatPause(supabase, job.conversationId);
    return;
  }

  const locked = await acquireProcessingLock(supabase, job.conversationId);
  if (!locked) {
    console.log("Остановка: is_processing = true");
    return;
  }

  try {
    await new Promise((resolve) => setTimeout(resolve, INBOUND_WINDOW_MS));
    if (!(await readBotActive(supabase, job.conversationId))) {
      await logChatPause(supabase, job.conversationId);
      return;
    }
    if (await dialogueOverLimit(supabase, job.conversationId, agent)) {
      console.log("Остановка: превышен лимит сообщений");
      return;
    }
    if (await pauseIfBotLoopDetected(supabase, job.conversationId, String(agent.id))) {
      return;
    }

    const historyWithAttachments = await supabase
      .from("messages")
      .select("role, content, attachments, created_at")
      .eq("conversation_id", job.conversationId)
      .order("created_at", { ascending: false })
      .limit(40);

    const historyRes =
      historyWithAttachments.error && isMissingAttachmentsColumn(historyWithAttachments.error.message)
        ? await supabase
            .from("messages")
            .select("role, content, created_at")
            .eq("conversation_id", job.conversationId)
            .order("created_at", { ascending: false })
            .limit(40)
        : historyWithAttachments;

    if (historyRes.error) throw new Error(historyRes.error.message);

    const dialogue = normalizeDialogueForLlm(
      collapseTrailingUserMessages(
        (historyRes.data ?? []) as Array<{ role?: string; content?: string; attachments?: unknown }>,
      ),
    );
    const latest = dialogue[dialogue.length - 1];
    if (!latest || latest.role !== "user" || !latest.content.trim()) return;

    const configuredModel = normalizeAgentModel(agent.model);
    const model = image ? visionModel(configuredModel) : configuredModel;
    const humanize = await loadAgentHumanize(supabase, String(agent.id));
    const linked = await attachSiteContext(supabase, {
      agentId: String(agent.id),
      conversationId: job.conversationId,
      userText: latest.content,
      system: await withKnowledge(
        systemPromptWithSplit(
          interpolatePrompt((agent.system_prompt as string) || "You are a STRIKE agent.", {
            source: "whatsapp",
            ...(job.contactName ? { client_name: job.contactName } : {}),
            ...(phoneFromHandle(job.from) ? { client_phone: phoneFromHandle(job.from) } : {}),
          }),
          agent.split_messages,
          humanize,
        ),
        String(agent.id),
        latest.content,
      ),
    });
    const leadContextBlock = await loadConversationLeadContext(
      supabase,
      job.conversationId,
    ).catch(() => null);
    const systemWithLeadContext = leadContextBlock
      ? `${linked.system}\n\n${leadContextBlock}`
      : linked.system;

    const completion = await completeWithNotifyManager({
      model,
      temperature: model.includes("gpt-6") ? 1 : clampTemperature(agent.temperature),
      messages: [
        {
          role: "system",
          content: systemWithLeadContext,
        },
        ...completionMessages(dialogue, image),
      ],
      chat: {
        supabase,
        conversationId: job.conversationId,
        agentId: String(agent.id),
        channel: "whatsapp",
        clientHandle: job.from,
        clientName: job.contactName,
      },
    });

    const reply = completion.text;
    if (!reply) throw new Error("Модель вернула пустой ответ.");
    if (!completion.pausedByTool && !(await readBotActive(supabase, job.conversationId))) return;

    // Задержка канала — одна пауза перед отправкой ответа (дальше только пауза «на печать» между частями).
    const responseDelay = readChannelDelays(agent.channel_delays).whatsapp;
    const chunks = replyChunks(reply, agent.split_messages, humanize);
    if (chunks.length === 0) throw new Error("Модель вернула пустой ответ.");

    let preview = chunks[0]!;
    let repliedOk = false;
    for (const [index, chunk] of chunks.entries()) {
      let delivered = false;
      let outboundId: string | null = null;
      if (index > 0) await sleep(splitPauseMs(agent));
      else if (responseDelay > 0) await sleep(responseDelay * 1000);

      if (job.transport === "evolution") {
        // Строка появляется до отправки: эхо fromMe с тем же текстом не ставит бота на паузу.
        const placeholder = await supabase
          .from("messages")
          .insert({
            user_id: job.userId,
            conversation_id: job.conversationId,
            role: "assistant",
            content: chunk,
            status: "sent",
            external_message_id: null,
          })
          .select("id")
          .maybeSingle();
        try {
          outboundId = await sendChunkWithRetry(
            () => sendTextMessage(job.credentials.idInstance, job.from, chunk),
            "evolution",
          );
          delivered = true;
          if (placeholder.data?.id && outboundId) {
            await supabase.from("messages").update({ external_message_id: outboundId }).eq("id", placeholder.data.id);
          }
        } catch (error) {
          console.error("[whatsapp webhook] send", error instanceof Error ? error.message : error);
          if (placeholder.data?.id) {
            await supabase.from("messages").update({ status: "failed" }).eq("id", placeholder.data.id);
          }
        }
      } else {
        try {
          outboundId = await sendChunkWithRetry(() => sendGreenMessage(job.from, chunk, job.credentials), "green");
          delivered = true;
        } catch (error) {
          console.error("[whatsapp webhook] send", error instanceof Error ? error.message : error);
        }
        await insertMessage(supabase, {
          userId: job.userId,
          conversationId: job.conversationId,
          role: "assistant",
          content: chunk,
          status: delivered ? "sent" : "failed",
          externalMessageId: outboundId,
          createdAt: null,
        });
      }
      preview = chunk;
      repliedOk = delivered;
      if (!delivered) break;
    }

    const { error: previewError } = await supabase
      .from("conversations")
      .update({
        user_id: job.userId,
        last_message_preview: preview.slice(0, 140),
        last_message_at: new Date().toISOString(),
        agent_id: agent.id,
      })
      .eq("id", job.conversationId);

    if (previewError) {
      console.error("[whatsapp webhook] conversations update", previewError);
      throw new Error(previewError.message);
    }
    // Ответ ушёл клиенту — запускаем отсчёт для умного follow-up.
    if (repliedOk) await markAgentReplied(supabase, job.conversationId);
  } finally {
    await releaseProcessingLock(supabase, job.conversationId);
  }
}

const TRANSIENT_SEND_RETRY_MS = 1500;

function isRetryableSendError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const statusMatch = message.match(/\b(4\d\d)\b/);
  if (!statusMatch) return true;
  const status = Number(statusMatch[1]);
  return status === 408 || status === 429;
}

async function sendChunkWithRetry(send: () => Promise<string | null>, transport: string) {
  try {
    return await send();
  } catch (error) {
    if (!isRetryableSendError(error)) throw error;
    console.warn(`[whatsapp webhook] ${transport} send retry`, error instanceof Error ? error.message : error);
    await sleep(TRANSIENT_SEND_RETRY_MS);
    return send();
  }
}

type ChatText = {
  from: string;
  text: string;
  messageId: string | null;
  contactName: string | null;
  sentAt: string | null;
  media: WhatsAppMedia | null;
};

async function storeResolvedInbound(
  supabase: AdminClient,
  job: IncomingJob,
  text: string,
  attachment: ChatMessageAttachment | null,
) {
  const content = text.slice(0, 8000);
  const fullPatch: Record<string, unknown> = { content };
  if (attachment) fullPatch.attachments = [attachment];

  const applyUpdate = async (patch: Record<string, unknown>) => {
    if (job.dbMessageId) {
      return supabase
        .from("messages")
        .update(patch)
        .eq("id", job.dbMessageId)
        .eq("conversation_id", job.conversationId)
        .select("id");
    }
    if (job.messageId) {
      const byExt = await supabase
        .from("messages")
        .update(patch)
        .eq("external_message_id", job.messageId)
        .eq("conversation_id", job.conversationId)
        .select("id");
      if (!byExt.error && byExt.data && byExt.data.length > 0) return byExt;
    }
    const latest = await supabase
      .from("messages")
      .select("id")
      .eq("conversation_id", job.conversationId)
      .eq("role", "user")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!latest.data?.id) return { data: [], error: null };
    return supabase.from("messages").update(patch).eq("id", latest.data.id).select("id");
  };

  let res = await applyUpdate(fullPatch);
  if (res.error && attachment && isMissingAttachmentsColumn(res.error.message)) {
    res = await applyUpdate({ content });
  }
  if (res.error) {
    console.error("[whatsapp webhook] storeResolvedInbound", res.error.message);
  }
  if (content) {
    await supabase
      .from("conversations")
      .update({ last_message_preview: content.slice(0, 140) })
      .eq("id", job.conversationId);
  }
}

function completionMessages(
  dialogue: { role: "user" | "assistant"; content: string }[],
  image: VisionImage | null,
) {
  return dialogue.map((message, index) => {
    const last = index === dialogue.length - 1;
    if (!image || !last || message.role !== "user") return message;
    return {
      role: "user" as const,
      content: [
        { type: "text" as const, text: message.content.trim() || buildMediaSystemMarker("image") },
        {
          type: "image_url" as const,
          image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
        },
      ],
    };
  });
}

async function syncOpeningHistory(
  supabase: AdminClient,
  conversationId: string,
  userId: string,
  chatId: string,
  credentials: GreenCredentials,
) {
  const { count, error } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("role", "assistant");

  if (error) {
    console.error("[whatsapp webhook] messages count", error);
    throw new Error(error.message);
  }
  if ((count ?? 0) > 0) return;

  let journal: unknown[] = [];
  try {
    journal = await getGreenChatHistory(chatId, 10, credentials);
  } catch (historyError) {
    console.error(
      "[whatsapp webhook] history",
      historyError instanceof Error ? historyError.message : historyError,
    );
    return;
  }

  const clearedAt = await readContextClearedAt(supabase, conversationId);
  const outgoing = journal
    .map(readHistoryOutgoing)
    .filter((item): item is HistoryOutgoing => item !== null)
    .filter((item) => isAfterContextReset(item.sentAt, clearedAt))
    .reverse();
  const fallbackBase = Date.now() - outgoing.length * 1000;

  for (const [index, item] of outgoing.entries()) {
    await insertMessage(supabase, {
      userId,
      conversationId,
      role: "assistant",
      content: item.text,
      status: "sent",
      externalMessageId: item.messageId,
      createdAt: item.sentAt ?? new Date(fallbackBase + index * 1000).toISOString(),
    });
  }
}

async function readContextClearedAt(supabase: AdminClient, conversationId: string) {
  const { data, error } = await supabase
    .from("conversations")
    .select("context_cleared_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) {
    if (error.message.includes("context_cleared_at")) {
      console.error("[whatsapp webhook] context_cleared_at", error.message);
      return null;
    }
    throw new Error(error.message);
  }
  return typeof data?.context_cleared_at === "string" ? data.context_cleared_at : null;
}

function isAfterContextReset(sentAt: string | null, clearedAt: string | null) {
  if (!clearedAt) return true;
  if (!sentAt) return false;
  const sent = Date.parse(sentAt);
  const cleared = Date.parse(clearedAt);
  if (!Number.isFinite(sent) || !Number.isFinite(cleared)) return false;
  return sent > cleared;
}

type HistoryOutgoing = {
  messageId: string | null;
  text: string;
  sentAt: string | null;
};

function readHistoryOutgoing(value: unknown): HistoryOutgoing | null {
  const record = asRecord(value);
  if (record.type !== "outgoing" || record.isDeleted === true) return null;

  const extended = asRecord(record.extendedTextMessage);
  const text = (stringValue(record.textMessage) || stringValue(extended.text)).slice(0, 8000);
  if (!text) return null;

  return {
    messageId: stringValue(record.idMessage) || null,
    text,
    sentAt: timestampToIso(record.timestamp),
  };
}

async function messageExists(
  supabase: AdminClient,
  messageId: string | null,
  conversationId?: string | null,
) {
  if (!messageId) return false;
  let query = supabase
    .from("messages")
    .select("id")
    .eq("external_message_id", messageId);
  if (conversationId) {
    query = query.eq("conversation_id", conversationId);
  }
  const { data, error } = await query.limit(1);

  if (error) {
    console.error("[whatsapp webhook] messages lookup", error);
    throw new Error(error.message);
  }
  return Boolean(data && data.length > 0);
}

/**
 * Atomically claim an incoming WhatsApp message id.
 * Returns the inserted message UUID, or null when this messageId was already stored (retry / race).
 */
async function claimUserMessage(
  supabase: AdminClient,
  row: {
    userId: string;
    conversationId: string;
    content: string;
    externalMessageId: string | null;
    createdAt: string | null;
    attachments?: ChatMessageAttachment[] | null;
  },
): Promise<string | null> {
  if (!row.userId) throw new Error("У сообщения нет user_id владельца.");
  if (row.externalMessageId && (await messageExists(supabase, row.externalMessageId, row.conversationId))) {
    return null;
  }

  const basePayload: {
    user_id: string;
    conversation_id: string;
    role: "user";
    content: string;
    status: "sent";
    external_message_id: string | null;
    created_at?: string;
    attachments?: ChatMessageAttachment[];
  } = {
    user_id: row.userId,
    conversation_id: row.conversationId,
    role: "user",
    content: row.content.slice(0, 8000),
    status: "sent",
    external_message_id: row.externalMessageId,
  };
  if (row.createdAt) basePayload.created_at = row.createdAt;
  if (row.attachments && row.attachments.length > 0) basePayload.attachments = row.attachments;

  let res = await supabase.from("messages").insert(basePayload).select("id").maybeSingle();
  if (res.error && basePayload.attachments && isMissingAttachmentsColumn(res.error.message)) {
    const legacy = { ...basePayload };
    delete legacy.attachments;
    res = await supabase.from("messages").insert(legacy).select("id").maybeSingle();
  }
  if (!res.error) return res.data?.id ? String(res.data.id) : row.conversationId;
  if (res.error.code === "23505") return null;
  console.error("[whatsapp webhook] claim insert", res.error);
  throw new Error(res.error.message);
}

async function insertMessage(
  supabase: AdminClient,
  row: {
    userId: string;
    conversationId: string;
    role: "user" | "assistant";
    content: string;
    status: "sent" | "failed";
    externalMessageId: string | null;
    createdAt: string | null;
    attachments?: ChatMessageAttachment[] | null;
  },
) {
  try {
    if (!row.userId) throw new Error("У сообщения нет user_id владельца.");
    if (await messageExists(supabase, row.externalMessageId, row.conversationId)) return;

    const payload: {
      user_id: string;
      conversation_id: string;
      role: "user" | "assistant";
      content: string;
      status: "sent" | "failed";
      external_message_id: string | null;
      created_at?: string;
      attachments?: ChatMessageAttachment[];
    } = {
      user_id: row.userId,
      conversation_id: row.conversationId,
      role: row.role,
      content: row.content,
      status: row.status,
      external_message_id: row.externalMessageId,
    };
    if (row.createdAt) payload.created_at = row.createdAt;
    if (row.attachments && row.attachments.length > 0) payload.attachments = row.attachments;

    let res = await supabase.from("messages").insert(payload);
    if (res.error && payload.attachments && isMissingAttachmentsColumn(res.error.message)) {
      const legacy = { ...payload };
      delete legacy.attachments;
      res = await supabase.from("messages").insert(legacy);
    }
    if (res.error && res.error.code !== "23505") throw res.error;
    if (!res.error) {
      const { retireTasksForConversation } = await import("@/lib/proactive/stale");
      await retireTasksForConversation(supabase, {
        userId: row.userId,
        conversationId: row.conversationId,
        reason: row.role === "user" ? undefined : "Менеджер ответил в диалоге — задача снята с отправки",
      });
    }
  } catch (error) {
    console.error("[whatsapp webhook] messages insert", error);
    throw error instanceof Error ? error : new Error("Не удалось записать сообщение.");
  }
}

/**
 * GREEN-API шлёт реакцию как обычное входящее/исходящее событие с
 * messageData.typeMessage = "reactionMessage", а сам эмодзи кладёт в
 * extendedTextMessageData.text — поэтому по тексту её не отличить от сообщения.
 */
function isReactionEvent(body: unknown) {
  const message = asRecord(asRecord(body).messageData);
  return stringValue(message.typeMessage).toLowerCase().includes("reaction");
}

function readIncoming(body: unknown): ChatText | null {
  const record = asRecord(body);
  if (record.typeWebhook !== "incomingMessageReceived") return null;

  const sender = asRecord(record.senderData);
  const text = readWebhookText(record);
  const from = stringValue(sender.sender);
  const messageId = stringValue(record.idMessage) || null;
  const chatId = stringValue(sender.chatId) || from;
  const media = readGreenMedia(asRecord(record.messageData), chatId, messageId ?? "");
  if ((!text && !media) || !from) return null;
  if (text.length > 8000) throw new Error("Сообщение слишком длинное.");

  return {
    from,
    text,
    messageId,
    contactName:
      stringValue(asRecord(sender.profile).name) ||
      stringValue(sender.senderName) ||
      stringValue(sender.senderContactName) ||
      null,
    sentAt: readMessageTimestamp(record),
    media,
  };
}

function readOutgoing(body: unknown): (ChatText & { operator: boolean }) | null {
  const record = asRecord(body);
  const type = stringValue(record.typeWebhook);
  if (type.toLowerCase().includes("status")) return null;

  const kind = stringValue(record.type).toLowerCase();
  const apiEcho = type === "outgoingAPIMessageReceived" || record.sendByApi === true;
  const message = asRecord(record.messageData);
  const hasMessage = Boolean(readWebhookText(record)) || Boolean(stringValue(message.typeMessage));
  const operator =
    type === "outgoingMessageReceived" ||
    (!apiEcho && hasMessage && (record.fromMe === true || kind === "outgoing"));
  if (!apiEcho && !operator) return null;

  const sender = asRecord(record.senderData);
  const text = readWebhookText(record).slice(0, 8000);
  const from = stringValue(sender.chatId) || stringValue(record.chatId) || stringValue(sender.sender);
  if (!from || (!text && !operator)) return null;

  return {
    from,
    text,
    messageId: stringValue(record.idMessage) || null,
    contactName: stringValue(sender.chatName) || stringValue(sender.senderName) || null,
    sentAt: readMessageTimestamp(record),
    media: null,
    operator,
  };
}

function readMessageTimestamp(record: Record<string, unknown>) {
  const message = asRecord(record.messageData);
  return (
    timestampToIso(record.timestamp) ||
    timestampToIso(record.time) ||
    timestampToIso(message.timestamp) ||
    timestampToIso(message.time)
  );
}

function isLateClientMessage(sentAt: string | null, assistantAt: string | null) {
  if (!sentAt || !assistantAt) return false;
  const writtenAt = Date.parse(sentAt);
  const repliedAt = Date.parse(assistantAt);
  if (!Number.isFinite(writtenAt) || !Number.isFinite(repliedAt)) return false;
  return writtenAt < repliedAt;
}

async function findConversationId(
  supabase: AdminClient,
  integrationId: string,
  externalChatId: string,
) {
  const { data, error } = await supabase
    .from("conversations")
    .select("id")
    .eq("integration_id", integrationId)
    .eq("external_chat_id", externalChatId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ? String(data.id) : null;
}

async function latestAssistantAt(
  supabase: AdminClient,
  conversationId: string,
) {
  const { data, error } = await supabase
    .from("messages")
    .select("created_at")
    .eq("conversation_id", conversationId)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.created_at ? String(data.created_at) : null;
}

function readWebhookText(record: Record<string, unknown>) {
  const message = asRecord(record.messageData);
  const textMessage = asRecord(message.textMessageData);
  const extended = asRecord(message.extendedTextMessageData);
  return stringValue(textMessage.textMessage) || stringValue(extended.text);
}

function timestampToIso(value: unknown) {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const millis = timestamp > 1e12 ? timestamp : timestamp * 1000;
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

async function dialogueOverLimit(
  supabase: AdminClient,
  conversationId: string,
  agent: {
    limit_agent_messages?: unknown;
    limit_client_messages?: unknown;
    limit_total_messages?: unknown;
  },
) {
  return pauseIfDialogueOverLimit(supabase, conversationId, {
    agent: readMessageLimit(agent.limit_agent_messages),
    client: readMessageLimit(agent.limit_client_messages),
    total: readMessageLimit(agent.limit_total_messages),
  });
}

async function readAgentHandoffDuration(
  supabase: AdminClient,
  agentId: string,
) {
  const { data, error } = await supabase
    .from("agents")
    .select("human_handoff_duration")
    .eq("id", agentId)
    .maybeSingle();
  if (error) {
    const missing =
      error.message.includes("human_handoff_duration") &&
      (error.message.includes("does not exist") || error.message.includes("schema cache"));
    if (missing) return readHandoffDuration(null);
    throw new Error(error.message);
  }
  return readHandoffDuration(data?.human_handoff_duration);
}

async function loadWhatsAppAgent(
  supabase: AdminClient,
  agentId: string,
) {
  const withChannels = await supabase
    .from("agents")
    .select("id, system_prompt, model, temperature, is_active, active_channels, channel_delays, split_messages, split_pause_min_sec, split_pause_max_sec, limit_agent_messages, limit_client_messages, limit_total_messages")
    .eq("id", agentId)
    .maybeSingle();

  if (
    !withChannels.error ||
    (!withChannels.error.message.includes("channel_delays") &&
      !withChannels.error.message.includes("split_messages") &&
      !withChannels.error.message.includes("limit_agent_messages"))
  ) {
    return withChannels;
  }

  const fallback = await supabase
    .from("agents")
    .select("id, system_prompt, model, temperature, is_active, active_channels")
    .eq("id", agentId)
    .maybeSingle();

  return {
    data: fallback.data
      ? {
          ...fallback.data,
          channel_delays: null,
          split_messages: false,
          limit_agent_messages: 0,
          limit_client_messages: 0,
          limit_total_messages: 0,
        }
      : null,
    error: fallback.error,
  };
}

async function processingLockIsFresh(
  supabase: AdminClient,
  conversationId: string,
) {
  const current = await supabase
    .from("conversations")
    .select("is_processing, updated_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (current.error) throw new Error(current.error.message);
  if (current.data?.is_processing !== true) return false;

  const updatedAt = Date.parse(String(current.data.updated_at ?? ""));
  const fresh = Number.isFinite(updatedAt) && Date.now() - updatedAt <= 3 * 60 * 1000;
  if (fresh) return true;

  await releaseProcessingLock(supabase, conversationId);
  return false;
}

async function logChatPause(
  supabase: AdminClient,
  conversationId: string,
) {
  const { data } = await supabase
    .from("conversations")
    .select("bot_paused_until")
    .eq("id", conversationId)
    .maybeSingle();
  const until = data?.bot_paused_until ? String(data.bot_paused_until) : "неизвестно";
  console.log(`Остановка: чат на паузе до ${until}`);
}

async function acquireProcessingLock(
  supabase: AdminClient,
  conversationId: string,
) {
  const claimed = await supabase
    .from("conversations")
    .update({ is_processing: true })
    .eq("id", conversationId)
    .eq("is_processing", false)
    .select("id");

  if (claimed.error) throw new Error(claimed.error.message);
  if (claimed.data && claimed.data.length > 0) return true;

  const current = await supabase
    .from("conversations")
    .select("is_processing, updated_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (current.error) throw new Error(current.error.message);

  const updatedAt = current.data?.updated_at ? Date.parse(String(current.data.updated_at)) : 0;
  const stale = current.data?.is_processing === true && Date.now() - updatedAt > 3 * 60 * 1000;
  if (!stale) return false;

  await supabase.from("conversations").update({ is_processing: false }).eq("id", conversationId);
  const retry = await supabase
    .from("conversations")
    .update({ is_processing: true })
    .eq("id", conversationId)
    .eq("is_processing", false)
    .select("id");
  if (retry.error) throw new Error(retry.error.message);
  return Boolean(retry.data && retry.data.length > 0);
}

async function releaseProcessingLock(
  supabase: AdminClient,
  conversationId: string,
) {
  const { error } = await supabase
    .from("conversations")
    .update({ is_processing: false })
    .eq("id", conversationId);
  if (error) console.error("[whatsapp webhook] unlock", error.message);
}

/** Окно тишины: ждём, пока клиент допишет подряд идущие сообщения. Не зависит от задержки ответа. */
const INBOUND_WINDOW_MS = 8000;

function collapseTrailingUserMessages(
  history: { role?: string; content?: string; attachments?: unknown }[],
) {
  const dialogue = [...history]
    .reverse()
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({
      role: message.role as "user" | "assistant",
      content: String(message.content ?? ""),
      attachments: parseStoredAttachments(message.attachments),
    }));

  let splitAt = dialogue.length;
  while (splitAt > 0 && dialogue[splitAt - 1]?.role === "user") splitAt -= 1;

  const burstItems = dialogue.slice(splitAt);
  const burstTexts = burstItems
    .map((message) => message.content.trim())
    .filter((content) => content !== "");
  const burstAttachments = burstItems.flatMap((message) => message.attachments);
  if (burstTexts.length === 0 && burstAttachments.length === 0) return dialogue;

  return [
    ...dialogue.slice(0, splitAt),
    { role: "user" as const, content: burstTexts.join("\n"), attachments: burstAttachments },
  ];
}

function whatsappChannelEnabled(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return true;
  return (value as { whatsapp?: unknown }).whatsapp !== false;
}

function createWebhookAdmin(): AdminClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!url || !serviceRoleKey) {
    const error = new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
    console.error("[whatsapp webhook]", error);
    throw error;
  }

  const role = readJwtRole(serviceRoleKey);
  if (role && role !== "service_role") {
    const error = new Error("SUPABASE_SERVICE_ROLE_KEY is not a service_role key");
    console.error("[whatsapp webhook]", error);
    throw error;
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    },
  });
}

function readJwtRole(key: string) {
  const payload = key.split(".")[1];
  if (!payload) return "";
  try {
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { role?: unknown };
    return typeof json.role === "string" ? json.role : "";
  } catch {
    return "";
  }
}

async function resolveWhatsAppAccount(
  request: NextRequest,
  body: unknown,
  supabase: AdminClient,
) {
  const instanceId = normalizeInstanceId(readInstanceId(request, body));
  const phone = readAccountPhone(body);
  const token = readAccountToken(request, body);
  if (!instanceId && !phone && !token) {
    console.error("[whatsapp webhook] WhatsApp account was not in the payload");
    return null;
  }

  const { data, error } = await findWhatsAppAgent(supabase, { instanceId, phone, token });
  if (error) {
    console.error("[whatsapp webhook] agent lookup", error);
    throw new Error(error.message);
  }
  if (!data?.user_id) {
    console.error("[whatsapp webhook] agent owner was not found");
    return null;
  }

  const userId = String(data.user_id);
  const agentId = String(data.id);
  const resolvedInstance = normalizeInstanceId(String(data.wa_instance_id ?? "")) || instanceId;
  if (!resolvedInstance) {
    console.error("[whatsapp webhook] agent has no WhatsApp instance");
    return null;
  }

  const integration = await ensureWhatsAppIntegration(supabase, {
    userId,
    agentId,
    instanceId: resolvedInstance,
  });
  const apiToken = String(data.wa_api_token ?? "");

  const channelOn = whatsappChannelEnabled(data.active_channels);
  return {
    integrationId: integration.id,
    userId,
    agentId,
    canReply: data.wa_is_active === true && apiToken.length > 0 && channelOn,
    crmAutoCreateAllowed: data.is_active === true && channelOn,
    credentials: {
      idInstance: String(data.wa_instance_id ?? resolvedInstance),
      apiToken,
    } satisfies GreenCredentials,
  };
}

function readInstanceId(request: NextRequest, body: unknown) {
  const record = asRecord(body);
  const instance = asRecord(record.instanceData);
  const fromBody = stringValue(instance.idInstance) || stringValue(record.idInstance);
  if (fromBody) return fromBody;
  return request.headers.get("x-id-instance")?.trim() || request.headers.get("id-instance")?.trim() || "";
}

function readAccountPhone(body: unknown) {
  const record = asRecord(body);
  const instance = asRecord(record.instanceData);
  return normalizeInstanceId(stringValue(instance.wid) || stringValue(instance.phone) || stringValue(record.wid));
}

function readAccountToken(request: NextRequest, body: unknown) {
  const record = asRecord(body);
  const instance = asRecord(record.instanceData);
  const fromQuery = request.nextUrl.searchParams.get("token")?.trim() ?? "";
  const fromHeader = request.headers.get("x-api-token")?.trim() || request.headers.get("x-green-token")?.trim() || "";
  const fromBody =
    stringValue(instance.apiTokenInstance) || stringValue(record.apiTokenInstance) || stringValue(record.token);
  return fromQuery || fromHeader || fromBody;
}

async function findWhatsAppAgent(
  supabase: AdminClient,
  hints: { instanceId: string; phone: string; token: string },
) {
  const columns = "id, user_id, is_active, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, active_channels";

  if (hints.instanceId) {
    const exact = await supabase.from("agents").select(columns).eq("wa_instance_id", hints.instanceId).limit(1);
    if (exact.error) return { data: null, error: exact.error };
    const row = exact.data?.[0];
    if (row?.user_id) return { data: row, error: null };
  }

  if (hints.token) {
    const byToken = await supabase.from("agents").select(columns).eq("wa_api_token", hints.token).limit(1);
    if (byToken.error) return { data: null, error: byToken.error };
    const row = byToken.data?.[0];
    if (row?.user_id) return { data: row, error: null };
  }

  const listed = await supabase
    .from("agents")
    .select(columns)
    .or("wa_api_token.not.is.null,wa_phone_number.not.is.null,wa_instance_id.not.is.null");
  if (listed.error) return { data: null, error: listed.error };
  const match = (listed.data ?? []).find((agent) => {
    const instance = normalizeInstanceId(String(agent.wa_instance_id ?? ""));
    const phone = normalizeInstanceId(String(agent.wa_phone_number ?? ""));
    const token = String(agent.wa_api_token ?? "");
    if (hints.instanceId && instance === hints.instanceId) return true;
    if (hints.token && token === hints.token) return true;
    if (hints.phone && phone === hints.phone) return true;
    return false;
  });
  return { data: match ?? null, error: null };
}

function normalizeInstanceId(value: string) {
  return value.replace(/\D/g, "");
}

function whatsappExternalId(value: string) {
  const trimmed = value.trim();
  if (isEvolutionInstance(trimmed)) return trimmed.toLowerCase();
  return normalizeInstanceId(trimmed);
}

async function bindConversationAgent(
  supabase: AdminClient,
  conversationId: string,
  agentId: string,
) {
  const { error } = await supabase.from("conversations").update({ agent_id: agentId }).eq("id", conversationId);
  if (error) {
    console.error("[whatsapp webhook] conversations update", error);
    throw new Error(error.message);
  }
}

async function ensureWhatsAppIntegration(
  supabase: AdminClient,
  input: { userId: string; agentId: string | null; instanceId: string },
) {
  const instanceId = whatsappExternalId(input.instanceId);
  const { data: existing, error: lookupError } = await supabase
    .from("integrations")
    .select("id")
    .eq("provider", "whatsapp")
    .eq("external_id", instanceId)
    .limit(1)
    .maybeSingle();

  if (lookupError) {
    console.error("[whatsapp webhook] integrations lookup", lookupError);
    throw new Error(lookupError.message);
  }
  if (existing?.id) {
    const { error } = await supabase
      .from("integrations")
      .update({ agent_id: input.agentId, user_id: input.userId, status: "connected", external_id: instanceId })
      .eq("id", existing.id);
    if (error) {
      console.error("[whatsapp webhook] integrations update", error);
      throw new Error(error.message);
    }
    return { id: existing.id as string };
  }

  if (input.agentId) {
    const owned = await supabase
      .from("integrations")
      .select("id, external_id")
      .eq("provider", "whatsapp")
      .eq("agent_id", input.agentId);
    if (owned.error) {
      console.error("[whatsapp webhook] integrations lookup", owned.error);
      throw new Error(owned.error.message);
    }
    const reusable = (owned.data ?? []).find((row) => {
      const stored = String(row.external_id ?? "");
      if (!stored) return true;
      return whatsappExternalId(stored) === instanceId;
    });
    if (reusable?.id) {
      const { error } = await supabase
        .from("integrations")
        .update({ agent_id: input.agentId, user_id: input.userId, status: "connected", external_id: instanceId })
        .eq("id", reusable.id);
      if (error) {
        console.error("[whatsapp webhook] integrations update", error);
        throw new Error(error.message);
      }
      return { id: reusable.id as string };
    }
  }

  const { data, error } = await supabase
    .from("integrations")
    .insert({
      user_id: input.userId,
      agent_id: input.agentId,
      provider: "whatsapp",
      name: "WhatsApp Business",
      status: "connected",
      external_id: instanceId,
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("[whatsapp webhook] integrations insert", error);
    throw new Error(error?.message ?? "Не удалось привязать номер.");
  }
  return { id: data.id as string };
}

async function upsertConversation(
  supabase: AdminClient,
  input: {
    userId: string;
    agentId: string | null;
    integrationId: string;
    externalChatId: string;
    contactName: string | null;
    preview: string;
    touchPreview?: boolean;
  },
) {
  try {
    if (!input.userId) throw new Error("У диалога нет user_id владельца.");

    const { data: existing, error: lookupError } = await supabase
      .from("conversations")
      .select("id")
      .eq("integration_id", input.integrationId)
      .eq("external_chat_id", input.externalChatId)
      .maybeSingle();

    if (lookupError) throw lookupError;

    const patch: {
      user_id: string;
      agent_id: string | null;
      contact_name?: string;
      last_message_preview?: string;
      last_message_at?: string;
    } = {
      user_id: input.userId,
      agent_id: input.agentId,
    };
    if (input.touchPreview !== false) {
      patch.last_message_preview = input.preview.slice(0, 140);
      patch.last_message_at = new Date().toISOString();
    }

    if (input.contactName) patch.contact_name = input.contactName;

    if (existing?.id) {
      const { error } = await supabase.from("conversations").update(patch).eq("id", existing.id);
      if (error) throw error;
      return { id: existing.id as string, botActive: await readBotActive(supabase, existing.id as string) };
    }

    const { data, error } = await supabase
      .from("conversations")
      .upsert(
        {
          ...patch,
          integration_id: input.integrationId,
          external_chat_id: input.externalChatId,
        },
        { onConflict: "integration_id,external_chat_id" },
      )
      .select("id")
      .single();

    if (error) throw error;
    if (!data) throw new Error("Не удалось создать диалог.");
    return { id: data.id as string, botActive: true };
  } catch (error) {
    console.error("[whatsapp webhook] conversations upsert", error);
    throw error instanceof Error ? error : new Error("Не удалось записать диалог.");
  }
}

async function readBotActive(
  supabase: AdminClient,
  conversationId: string,
) {
  const flags = await readBotFlags(supabase, [conversationId]);
  return flags.get(conversationId) ?? true;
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

/** Вебхук Evolution API v2. Green-события сюда не приходят. */
export async function handleEvolutionWebhook(body: unknown) {
  const event = evolutionEventName(body);
  if (event === "connection.update") {
    await applyEvolutionConnection(body);
    return;
  }
  if (event !== "messages.upsert") return;

  const instanceName = evolutionInstanceFrom(body);
  if (!instanceName) return;
  const supabase = createWebhookAdmin();

  for (const message of evolutionMessages(body)) {
    const remoteJid = evolutionRemoteJid(message);
    if (!remoteJid || ignoredWhatsAppJid(remoteJid)) continue;
    const messageType = stringValue(asRecord(message).messageType).toLowerCase();
    if (["protocol", "reaction", "senderkey", "pollupdate"].some((part) => messageType.includes(part))) continue;

    const content = readEvolutionContent(message);
    const text = content.text.slice(0, 8000);
    const fromMe = evolutionFromMe(message);
    const messageId = stringValue(asRecord(asRecord(message).key).id) || null;
    const sentAt = timestampToIso(asRecord(message).messageTimestamp);

    if (fromMe) {
      // Deduplication happens inside handleEvolutionFromMe scoped by conversation_id
      // so two STRIKE instances talking to each other don't drop each other's media/messages.
      after(() =>
        handleEvolutionFromMe(supabase, instanceName, {
          from: remoteJid,
          text,
          messageId,
          sentAt,
          evolutionMedia: content.media,
          passiveAttachment: content.passiveAttachment,
        }).catch((error) => {
          console.error("[evolution webhook] fromMe", error instanceof Error ? error.message : error);
        }),
      );
      continue;
    }

    const contactName = stringValue(asRecord(message).pushName) || null;

    if (!text && !content.media && !content.passiveAttachment) continue;
    const job = await enqueueEvolutionIncoming(supabase, instanceName, {
      from: remoteJid,
      text: text || "Сообщение",
      messageId,
      contactName,
      sentAt,
      evolutionMedia: content.media,
      passiveAttachment: content.passiveAttachment,
    });
    if (!job) continue;
    after(() =>
      processIncomingAi(job).catch((error) => {
        console.error("[evolution webhook] ai", error instanceof Error ? error.message : error);
      }),
    );
  }
}

function evolutionEventName(body: unknown) {
  const record = asRecord(body);
  return (stringValue(record.event) || stringValue(record.type)).toLowerCase().replace(/_/g, ".");
}

function evolutionInstanceFrom(body: unknown) {
  const record = asRecord(body);
  const data = asRecord(record.data);
  const nested = asRecord(record.instance);
  const name =
    (typeof record.instance === "string" ? record.instance : "") ||
    (typeof data.instance === "string" ? data.instance : "") ||
    stringValue(nested.instanceName) ||
    stringValue(record.instanceName);
  return name.trim().toLowerCase();
}

function evolutionMessages(body: unknown) {
  const data = asRecord(body).data;
  if (Array.isArray(data)) return data;
  const record = asRecord(data);
  if (Array.isArray(record.messages)) return record.messages;
  if (record.key) return [data];
  return [];
}

function evolutionRemoteJid(message: unknown) {
  // Собеседник только из key. Корневой sender в Evolution v2 — номер самого подключённого аккаунта.
  const key = asRecord(asRecord(message).key);
  const remoteJid = stringValue(key.remoteJid);
  if (!remoteJid || ignoredWhatsAppJid(remoteJid)) return "";
  const alt = stringValue(key.remoteJidAlt);
  if (remoteJid.toLowerCase().endsWith("@lid") && alt && !ignoredWhatsAppJid(alt)) return alt;
  return remoteJid;
}

function ignoredWhatsAppJid(jid: string) {
  const value = jid.toLowerCase();
  return value.endsWith("@g.us") || value.endsWith("@broadcast") || value === "status@broadcast";
}

function evolutionFromMe(message: unknown) {
  const fromMe = asRecord(asRecord(message).key).fromMe;
  return fromMe === true || fromMe === "true";
}

async function applyEvolutionConnection(body: unknown) {
  const instanceName = evolutionInstanceFrom(body);
  if (!instanceName) return;
  const data = asRecord(asRecord(body).data);
  const nested = asRecord(data.instance);
  const state = (stringValue(data.state) || stringValue(nested.state)).toLowerCase();
  if (state !== "open" && state !== "close") return;

  const wuid = stringValue(data.wuid) || stringValue(nested.wuid) || stringValue(data.ownerJid);
  const phone = wuid.replace(/\D/g, "");
  const supabase = createWebhookAdmin();
  const patch: { wa_is_active: boolean; wa_phone_number?: string } = { wa_is_active: state === "open" };
  if (state === "open" && phone) patch.wa_phone_number = phone.slice(0, 40);
  const { error } = await supabase.from("agents").update(patch).eq("wa_instance_id", instanceName);
  if (error) console.error("[evolution webhook] connection", error.message);
  const integration = await supabase
    .from("integrations")
    .update({ status: state === "open" ? "connected" : "disconnected" })
    .eq("provider", "whatsapp")
    .eq("external_id", instanceName.toLowerCase());
  if (integration.error) console.error("[evolution webhook] connection", integration.error.message);
  if (!error) revalidatePath("/agents");
}

async function resolveEvolutionAccount(supabase: AdminClient, instanceName: string) {
  const { data, error } = await supabase
    .from("agents")
    .select("id, user_id, is_active, wa_instance_id, wa_api_token, wa_is_active, active_channels")
    .eq("wa_instance_id", instanceName)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.user_id) return null;

  const userId = String(data.user_id);
  const agentId = String(data.id);
  const integration = await ensureWhatsAppIntegration(supabase, { userId, agentId, instanceId: instanceName });
  const channelOn = whatsappChannelEnabled(data.active_channels);
  return {
    integrationId: integration.id,
    userId,
    agentId,
    canReply: data.wa_is_active === true && channelOn,
    crmAutoCreateAllowed: data.is_active === true && channelOn,
    credentials: {
      idInstance: instanceName,
      apiToken: String(data.wa_api_token ?? "evolution"),
    } satisfies GreenCredentials,
  };
}

async function handleEvolutionFromMe(
  supabase: AdminClient,
  instanceName: string,
  message: {
    from: string;
    text: string;
    messageId: string | null;
    sentAt: string | null;
    evolutionMedia: EvolutionInboundMedia | null;
    passiveAttachment: ChatMessageAttachment | null;
  },
) {
  const channel = await resolveEvolutionAccount(supabase, instanceName);
  if (!channel) return;

  const priorId = await findConversationId(supabase, channel.integrationId, message.from);
  if (message.messageId && priorId && (await messageExists(supabase, message.messageId, priorId))) {
    return;
  }

  const conversation = await upsertConversation(supabase, {
    userId: channel.userId,
    agentId: channel.agentId,
    integrationId: channel.integrationId,
    externalChatId: message.from,
    // pushName при fromMe — имя владельца телефона, имя клиента не трогаем.
    contactName: null,
    preview: message.text || "Сообщение оператора",
    touchPreview: Boolean(message.text),
  });
  if (message.messageId && (await messageExists(supabase, message.messageId, conversation.id))) return;
  if (!message.evolutionMedia && (await isOwnApiEcho(supabase, conversation.id, message.text))) return;

  let text = message.text;
  let attachments: ChatMessageAttachment[] | null = message.passiveAttachment
    ? [message.passiveAttachment]
    : null;

  if (message.evolutionMedia) {
    const resolved = await resolveEvolutionMedia(instanceName, message.evolutionMedia, {
      supabase,
      userId: channel.userId,
      conversationId: conversation.id,
    }).catch((error) => {
      console.error(
        "[chat-media]",
        JSON.stringify({
          stage: "evolution_download",
          direction: "fromMe",
          conversationId: conversation.id,
          messageId: message.messageId,
          instance: instanceName,
          kind: message.evolutionMedia!.kind,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      const fallbackAttachment: ChatMessageAttachment = {
        id: crypto.randomUUID(),
        kind: message.evolutionMedia!.kind,
        status: "failed",
        mimeType: message.evolutionMedia!.mimeType,
        fileName: message.evolutionMedia!.fileName,
      };
      return { text: message.text, image: null as VisionImage | null, attachment: fallbackAttachment };
    });
    text = resolved.text || message.text;
    if (resolved.attachment) attachments = [resolved.attachment];
  }

  if (text || (attachments && attachments.length > 0)) {
    await insertMessage(supabase, {
      userId: channel.userId,
      conversationId: conversation.id,
      role: "assistant",
      content: text || buildMediaSystemMarker(attachments![0]!.kind),
      status: "sent",
      externalMessageId: message.messageId,
      createdAt: message.sentAt,
      attachments,
    });
    if (text) {
      await supabase
        .from("conversations")
        .update({ last_message_preview: text.slice(0, 140) })
        .eq("id", conversation.id);
    }
  }
  await pauseBotForHandoff(supabase, conversation.id, await readAgentHandoffDuration(supabase, channel.agentId));
  void stopLeadWhatsAppEnrollmentsOnManagerReply(supabase, { conversationId: conversation.id });
}

async function isOwnApiEcho(supabase: AdminClient, conversationId: string, text: string) {
  const trimmed = text.replace(/\r\n/g, "\n").trim();
  if (!trimmed) return false;
  const { data, error } = await supabase
    .from("messages")
    .select("content, created_at")
    .eq("conversation_id", conversationId)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(5);
  if (error || !data?.length) return false;
  const now = Date.now();
  return data.some((row) => {
    const content = String(row.content ?? "").replace(/\r\n/g, "\n").trim();
    if (content !== trimmed) return false;
    const age = now - Date.parse(String(row.created_at ?? ""));
    return Number.isFinite(age) && age >= -30_000 && age < 120_000;
  });
}

async function enqueueEvolutionIncoming(
  supabase: AdminClient,
  instanceName: string,
  parsed: {
    from: string;
    text: string;
    messageId: string | null;
    contactName: string | null;
    sentAt: string | null;
    evolutionMedia: EvolutionInboundMedia | null;
    passiveAttachment: ChatMessageAttachment | null;
  },
): Promise<IncomingJob | null> {
  const channel = await resolveEvolutionAccount(supabase, instanceName);
  if (!channel) return null;

  const priorId = await findConversationId(supabase, channel.integrationId, parsed.from);
  if (parsed.messageId && priorId && (await messageExists(supabase, parsed.messageId, priorId))) return null;

  const conversation = await upsertConversation(supabase, {
    userId: channel.userId,
    agentId: channel.agentId,
    integrationId: channel.integrationId,
    externalChatId: parsed.from,
    contactName: parsed.contactName,
    preview: parsed.text,
  });
  const dbMessageId = await claimUserMessage(supabase, {
    userId: channel.userId,
    conversationId: conversation.id,
    content: parsed.text,
    externalMessageId: parsed.messageId,
    createdAt: parsed.sentAt,
    attachments: parsed.passiveAttachment ? [parsed.passiveAttachment] : null,
  });
  if (!dbMessageId) return null;
  await markClientReplied(supabase, conversation.id);
  void stopLeadWhatsAppEnrollmentsOnClientReply(supabase, {
    conversationId: conversation.id,
    channelId: channel.integrationId,
    phoneRaw: parsed.from,
  });
  if (channel.crmAutoCreateAllowed) {
    await maybeCreateDealFromChannelMessage({
      userId: channel.userId,
      provider: "whatsapp",
      agentId: channel.agentId,
      conversationId: conversation.id,
      contactName: parsed.contactName,
      contactPhone: phoneFromHandle(parsed.from),
      contactHandle: parsed.from,
      messagePreview: parsed.text,
    });
  }

  let shouldReply = true;
  if (!channel.canReply) {
    shouldReply = false;
  } else if (await processingLockIsFresh(supabase, conversation.id)) {
    await bindConversationAgent(supabase, conversation.id, channel.agentId);
    shouldReply = false;
  } else if (priorId) {
    const assistantAt = await latestAssistantAt(supabase, priorId);
    if (isLateClientMessage(parsed.sentAt, assistantAt)) shouldReply = false;
  }
  if (shouldReply && !conversation.botActive) {
    await logChatPause(supabase, conversation.id);
    shouldReply = false;
  }

  // Always run after() when media is present so videos/photos/audio/docs are stored even when paused.
  if (!shouldReply && !parsed.evolutionMedia) return null;

  return {
    userId: channel.userId,
    agentId: channel.agentId,
    integrationId: channel.integrationId,
    conversationId: conversation.id,
    credentials: channel.credentials,
    from: parsed.from,
    contactName: parsed.contactName,
    messageId: parsed.messageId,
    sentAt: parsed.sentAt,
    text: parsed.text,
    media: null,
    evolutionMedia: parsed.evolutionMedia,
    passiveAttachment: parsed.passiveAttachment,
    dbMessageId,
    shouldReply,
    transport: "evolution",
  };
}
