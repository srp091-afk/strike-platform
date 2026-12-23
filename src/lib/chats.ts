import "server-only";

import { getEffectiveUserId, getWorkspaceContext } from "@/lib/account-context";
import { readBotStates, writeBotFlag } from "@/lib/bot-state";
import type { ChatMessage, ChatThread } from "@/lib/chat-types";
import {
  isChatUuid,
  listConversationsPageCore,
  listMessagesCore,
  type ConversationsPageResult,
  type ConversationsQueryOptions,
} from "@/lib/chats-core";
import { canAccessConversationByScope, resolveConversationScopeFilter } from "@/lib/chats-scope";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function listConversationsPage(
  options: ConversationsQueryOptions,
  effectiveUserId?: string,
): Promise<ConversationsPageResult> {
  const ctx = await getWorkspaceContext().catch(() => null);
  const userId = effectiveUserId ?? ctx?.effectiveUserId ?? (await getEffectiveUserId());
  if (!userId) return { conversations: [], hasMore: false, nextOffset: null };

  const supabase = createSupabaseAdminClient();
  let scopedOptions = options;
  if (ctx && ctx.effectiveUserId === userId && ctx.permissions.crmScope !== "all") {
    const scope = await resolveConversationScopeFilter(supabase, {
      userId,
      actorId: ctx.sessionUserId,
      crmScope: ctx.permissions.crmScope,
    });
    if (scope.empty) return { conversations: [], hasMore: false, nextOffset: null };
    scopedOptions = { ...options, allowedIds: scope.allowedIds, excludedIds: scope.excludedIds };
  }
  return listConversationsPageCore(supabase, userId, scopedOptions, { readBotStates });
}

export async function listConversations(agentId?: string | null, effectiveUserId?: string): Promise<ChatThread[]> {
  const result = await listConversationsPage({ agentId }, effectiveUserId);
  return result.conversations;
}

export async function listMessages(
  conversationId: string,
  effectiveUserId?: string,
  options?: { after?: string | null },
): Promise<ChatMessage[]> {
  if (!isChatUuid(conversationId)) return [];
  const ctx = await getWorkspaceContext().catch(() => null);
  const userId = effectiveUserId ?? ctx?.effectiveUserId ?? (await getEffectiveUserId());
  if (!userId) return [];

  const supabase = createSupabaseAdminClient();
  if (ctx && ctx.effectiveUserId === userId && ctx.permissions.crmScope !== "all") {
    const allowed = await canAccessConversationByScope(
      supabase,
      { userId, actorId: ctx.sessionUserId, crmScope: ctx.permissions.crmScope },
      conversationId,
    );
    if (!allowed) return [];
  }
  return listMessagesCore(supabase, conversationId, userId, options);
}

export async function deleteConversation(conversationId: string) {
  if (!isChatUuid(conversationId)) return { ok: false as const, error: "Диалог не найден." };
  const ctx = await getWorkspaceContext();
  const userId = ctx.effectiveUserId;
  if (!userId) return { ok: false as const, error: "Рабочее пространство не найдено." };

  const supabase = createSupabaseAdminClient();
  if (ctx.permissions.crmScope !== "all") {
    const allowed = await canAccessConversationByScope(
      supabase,
      { userId, actorId: ctx.sessionUserId, crmScope: ctx.permissions.crmScope },
      conversationId,
    );
    if (!allowed) return { ok: false as const, error: "Нет доступа к диалогу другого менеджера." };
  }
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
      lead_context: null,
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
    isMissingOptionalColumn(fullClear.error.message, "lead_context") ||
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
  const ctx = await getWorkspaceContext();
  const userId = ctx.effectiveUserId;
  if (!userId) return { ok: false as const, error: "Рабочее пространство не найдено." };

  const supabase = createSupabaseAdminClient();
  if (ctx.permissions.crmScope !== "all") {
    const allowed = await canAccessConversationByScope(
      supabase,
      { userId, actorId: ctx.sessionUserId, crmScope: ctx.permissions.crmScope },
      conversationId,
    );
    if (!allowed) return { ok: false as const, error: "Нет доступа к диалогу другого менеджера." };
  }
  return writeBotFlag(supabase, conversationId, userId, active);
}

function isMissingOptionalColumn(message: string, column: string) {
  return message.includes(column) && (message.includes("does not exist") || message.includes("schema cache"));
}
