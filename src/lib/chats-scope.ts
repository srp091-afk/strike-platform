import type { SupabaseClient } from "@supabase/supabase-js";

import type { CrmScope } from "@/lib/team-permissions";

export type ConversationScopeFilter = {
  empty: boolean;
  allowedIds: string[] | null;
  excludedIds: string[] | null;
};

/**
 * Вычисляет ограничения на список диалогов в `/chats` по роли/скоупу менеджера в CRM:
 * - `all`: без ограничений;
 * - `own_only`: только диалоги, привязанные к сделкам этого менеджера;
 * - `own_and_unassigned`: его диалоги + диалоги, не закреплённые за другими менеджерами.
 */
export async function resolveConversationScopeFilter(
  supabase: SupabaseClient,
  input: { userId: string; actorId: string; crmScope: CrmScope },
): Promise<ConversationScopeFilter> {
  if (input.crmScope === "all") {
    return { empty: false, allowedIds: null, excludedIds: null };
  }

  const { data, error } = await supabase
    .from("crm_deals")
    .select("conversation_id, owner_id")
    .eq("user_id", input.userId)
    .not("conversation_id", "is", null)
    .limit(5000);

  if (error) {
    // Безопасный fallback если таблица crm_deals ещё не мигрирована
    if (/crm_deals|schema cache/i.test(error.message)) {
      return { empty: false, allowedIds: null, excludedIds: null };
    }
    throw new Error(error.message);
  }

  const ownConversations = new Set<string>();
  const otherOwnedConversations = new Set<string>();

  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const convId = typeof row.conversation_id === "string" ? row.conversation_id : "";
    if (!convId) continue;
    const ownerId = typeof row.owner_id === "string" ? row.owner_id : null;
    if (ownerId === input.actorId) {
      ownConversations.add(convId);
    } else if (ownerId) {
      otherOwnedConversations.add(convId);
    }
  }

  if (input.crmScope === "own_only") {
    const allowedIds = Array.from(ownConversations);
    return { empty: allowedIds.length === 0, allowedIds, excludedIds: null };
  }

  // own_and_unassigned: исключаем диалоги, закреплённые за чужим менеджером (если не связаны со своей сделкой)
  const excludedIds = Array.from(otherOwnedConversations).filter((id) => !ownConversations.has(id));
  return { empty: false, allowedIds: null, excludedIds: excludedIds.length > 0 ? excludedIds : null };
}

export async function canAccessConversationByScope(
  supabase: SupabaseClient,
  input: { userId: string; actorId: string; crmScope: CrmScope },
  conversationId: string,
): Promise<boolean> {
  if (input.crmScope === "all") return true;

  const { data, error } = await supabase
    .from("crm_deals")
    .select("owner_id")
    .eq("user_id", input.userId)
    .eq("conversation_id", conversationId)
    .limit(50);

  if (error) {
    if (/crm_deals|schema cache/i.test(error.message)) return true;
    throw new Error(error.message);
  }

  const rows = (data ?? []) as Array<Record<string, unknown>>;
  if (input.crmScope === "own_only") {
    return rows.some((row) => row.owner_id === input.actorId);
  }

  // own_and_unassigned
  const hasOwnDeal = rows.some((row) => row.owner_id === input.actorId);
  if (hasOwnDeal) return true;
  const assignedToOther = rows.some((row) => typeof row.owner_id === "string" && row.owner_id !== input.actorId);
  return !assignedToOther;
}
