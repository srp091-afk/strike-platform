import type { SupabaseClient } from "@supabase/supabase-js";

import { appendLinkBlock, resolveLinkMemory, type LinkMemory } from "@/lib/agents/fetch-url-context";

export type { LinkMemory };

export function readLinkMemory(value: unknown): LinkMemory | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const url = typeof row.url === "string" ? row.url.trim() : "";
  if (!url) return null;
  return {
    url,
    ok: row.ok === true,
    text: typeof row.text === "string" ? row.text.slice(0, 9_000) : "",
    reason: typeof row.reason === "string" ? row.reason.slice(0, 300) : "",
  };
}

export async function loadReadLinks(supabase: SupabaseClient, agentId: string) {
  const { data, error } = await supabase.from("agents").select("read_links_in_chat").eq("id", agentId).maybeSingle();
  if (error || !data) return false;
  return data.read_links_in_chat === true;
}

async function loadStoredMemory(supabase: SupabaseClient, conversationId: string) {
  const { data, error } = await supabase.from("conversations").select("link_context").eq("id", conversationId).maybeSingle();
  if (error || !data) return null;
  return readLinkMemory(data.link_context);
}

async function saveStoredMemory(supabase: SupabaseClient, conversationId: string, memory: LinkMemory) {
  const { error } = await supabase.from("conversations").update({ link_context: memory }).eq("id", conversationId);
  if (error) console.error("[links] save", error.message);
}

/**
 * При выключенной опции ничего не скачивает. Память сайта живёт в диалоге:
 * новая ссылка заменяет страницу, сообщение без ссылки оставляет прежнюю.
 * `stored` задан — берём память клиента (симулятор) и в базу не пишем.
 */
export async function attachSiteContext(
  supabase: SupabaseClient,
  input: {
    agentId: string;
    conversationId?: string | null;
    userText: string;
    system: string;
    stored?: LinkMemory | null;
  },
) {
  const enabled = await loadReadLinks(supabase, input.agentId);
  if (!enabled) return { system: input.system, memory: null as LinkMemory | null };

  const fromClient = input.stored !== undefined;
  const stored = fromClient ? input.stored ?? null : input.conversationId ? await loadStoredMemory(supabase, input.conversationId) : null;
  const memory = await resolveLinkMemory(input.userText, stored);
  if (memory && !fromClient && input.conversationId && memory !== stored) {
    await saveStoredMemory(supabase, input.conversationId, memory);
  }
  return { system: appendLinkBlock(input.system, memory), memory };
}
