import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_HUMANIZE, readHumanize, type HumanizeSettings } from "@/lib/agents/humanize-text";

/** Отдельный запрос: пока колонки нет, ответ агента идёт как раньше и вебхук не падает. */
export async function loadAgentHumanize(supabase: SupabaseClient, agentId: string): Promise<HumanizeSettings> {
  const { data, error } = await supabase.from("agents").select("humanize").eq("id", agentId).maybeSingle();
  if (error || !data) return { ...DEFAULT_HUMANIZE };
  return readHumanize(data.humanize);
}
