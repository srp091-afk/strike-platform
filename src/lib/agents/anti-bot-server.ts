import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_ANTI_BOT, readAntiBot, type AntiBotSettings } from "@/lib/agents/anti-bot";

/** Отдельный запрос: пока колонки нет, вебхуки не падают и защита просто выключена. */
export async function loadAgentAntiBot(supabase: SupabaseClient, agentId: string): Promise<AntiBotSettings> {
  const { data, error } = await supabase.from("agents").select("anti_bot").eq("id", agentId).maybeSingle();
  if (error || !data) return { ...DEFAULT_ANTI_BOT };
  return readAntiBot(data.anti_bot);
}
