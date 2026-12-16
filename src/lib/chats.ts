import "server-only";

import { getEffectiveUserId } from "@/lib/account-context";
import { readBotStates, writeBotFlag } from "@/lib/bot-state";
import type { ChatMessage, ChatThread } from "@/lib/chat-types";
import {
  isChatUuid,
  listConversationsCore,
  listConversationsPageCore,
  listMessagesCore,
  type ConversationsPageResult,
  type ConversationsQueryOptions,
} from "@/lib/chats-core";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function listConversationsPage(
  options: ConversationsQueryOptions,
  effectiveUserId?: string,
): Promise<ConversationsPageResult> {
  const userId = effectiveUserId ?? (await getEffectiveUserId());
  if (!userId) return { conversations: [], hasMore: false, nextOffset: null };

  const supabase = createSupabaseAdminClient();
  return listConversationsPageCore(supabase, userId, options, { readBotStates });
}

export async function listConversations(agentId?: string | null, effectiveUserId?: string): Promise<ChatThread[]> {
  const userId = effectiveUserId ?? (await getEffectiveUserId());
  if (!userId) return [];

  const supabase = createSupabaseAdminClient();
  return listConversationsCore(supabase, userId, agentId, { readBotStates });
}

export async function listMessages(
  conversationId: string,
  effectiveUserId?: string,
  options?: { after?: string | null },
): Promise<ChatMessage[]> {
  if (!isChatUuid(conversationId)) return [];
  const userId = effectiveUserId ?? (await getEffectiveUserId());
  if (!userId) return [];

  const supabase = createSupabaseAdminClient();
  return listMessagesCore(supabase, conversationId, userId, options);
}

export async function deleteConversation(conversationId: string) {
  if (!isChatUuid(conversationId)) return { ok: false as const, error: "Диалог не найден." };
  const userId = await getEffectiveUserId();
  if (!userId) return { ok: false as const, error: "Рабочее пространство не найдено." };

  const supabase = createSupabaseAdminClient();
  const { data: owned, error: ownedError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (ownedError) return { ok: false as const, error: ownedError.message };
  if (!owned) return { ok: false as const, error: "Диалог не найден." };

  const { error: messagesError } = await supabase.from("messages").delete().eq("conversation_id", conversationId);
  if (messagesError) return { ok: false as const, error: messagesError.message };

  const baseReset = {
    context_cleared_at: new Date().toISOString(),
    last_message_preview: null,
    last_message_at: null,
    unread_count: 0,
    is_bot_active: true,
    bot_paused_until: null,
    is_processing: false,
  };

  const fullClear = await supabase
    .from("conversations")
    .update({
      ...baseReset,
      link_context: null,
      bot_paused_reason: null,
      bot_resumed_at: null,
    })
    .eq("id", conversationId)
    .eq("user_id", userId);

  if (!fullClear.error) {
    return { ok: true as const };
  }

  const missingOptionalCols =
    isMissingOptionalColumn(fullClear.error.message, "link_context") ||
    isMissingOptionalColumn(fullClear.error.message, "bot_paused_reason") ||
    isMissingOptionalColumn(fullClear.error.message, "bot_resumed_at");

  if (missingOptionalCols) {
    const coreClear = await supabase
      .from("conversations")
      .update({
        ...baseReset,
        ...(isMissingOptionalColumn(fullClear.error.message, "link_context") ? {} : { link_context: null }),
      })
      .eq("id", conversationId)
      .eq("user_id", userId);

    if (!coreClear.error) {
      return { ok: true as const };
    }
    if (!coreClear.error.message.includes("context_cleared_at")) {
      return { ok: false as const, error: coreClear.error.message };
    }
    console.error("[chats] context reset", coreClear.error.message);
  } else if (!fullClear.error.message.includes("context_cleared_at")) {
    return { ok: false as const, error: fullClear.error.message };
  } else {
    console.error("[chats] context reset", fullClear.error.message);
  }

  const { error } = await supabase.from("conversations").delete().eq("id", conversationId).eq("user_id", userId);
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const };
}

export async function setConversationBotActive(conversationId: string, active: boolean) {
  if (!isChatUuid(conversationId)) return { ok: false as const, error: "Диалог не найден." };
  const userId = await getEffectiveUserId();
  if (!userId) return { ok: false as const, error: "Рабочее пространство не найдено." };

  const supabase = createSupabaseAdminClient();
  return writeBotFlag(supabase, conversationId, userId, active);
}

function isMissingOptionalColumn(message: string, column: string) {
  return message.includes(column) && (message.includes("does not exist") || message.includes("schema cache"));
}
