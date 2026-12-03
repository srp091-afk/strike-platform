import "server-only";

import { getEffectiveUserId } from "@/lib/account-context";
import { readStrikeWallet } from "@/lib/strike-credits";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getDailyVoiceSecondsUsed } from "@/lib/voice/billing";
import type { VoiceSessionRecord, VoiceSessionStatus, VoiceTranscriptEntry } from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VoiceSessionsSummary = {
  totalSessions: number;
  todayMinutes: number;
  dailyMinutesLimit: number;
  totalScSpent: number;
  leadsCaptured: number;
  walletCredits: number;
};

export type VoiceSessionsResponse = {
  sessions: VoiceSessionRecord[];
  summary: VoiceSessionsSummary;
};

function readTranscript(value: unknown): VoiceTranscriptEntry[] {
  if (!Array.isArray(value)) return [];
  const items: VoiceTranscriptEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const role = row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : null;
    const text = typeof row.text === "string" ? row.text.trim() : "";
    if (!role || !text) continue;
    items.push({
      role,
      text,
      source: row.source === "text" ? "text" : "voice",
      ts: typeof row.ts === "string" ? row.ts : "",
    });
  }
  return items;
}

function readStatus(value: unknown): VoiceSessionStatus {
  if (value === "completed" || value === "limit_reached" || value === "error") return value;
  return "active";
}

/**
 * Список голосовых сессий агента и агрегированная статистика для вкладки «Сессии».
 */
export async function listVoiceAgentSessions(agentId: string, limit = 50): Promise<VoiceSessionsResponse | null> {
  if (!UUID_PATTERN.test(agentId)) return null;
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();

  const agentRow = await admin
    .from("agents")
    .select("id, agent_type")
    .eq("id", agentId)
    .eq("user_id", userId)
    .maybeSingle();

  if (agentRow.error || !agentRow.data || agentRow.data.agent_type !== "voice") {
    return null;
  }

  const [configRes, sessionsRes, wallet] = await Promise.all([
    admin.from("voice_agent_configs").select("daily_minutes_limit, max_session_seconds").eq("agent_id", agentId).maybeSingle(),
    admin
      .from("voice_sessions")
      .select(
        "id, agent_id, user_id, visitor_id, origin_host, page_url, language_detected, status, started_at, ended_at, duration_seconds, turns_count, tokens_used, tts_chars_used, sc_spent, lead_captured, lead_submission_id, transcript",
      )
      .eq("agent_id", agentId)
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .limit(Math.min(200, Math.max(1, limit))),
    readStrikeWallet(userId),
  ]);

  if (sessionsRes.error) {
    throw new Error(sessionsRes.error.message);
  }

  const dailyMinutesLimit = Math.max(0, Number(configRes.data?.daily_minutes_limit ?? 60));
  const maxSessionSeconds = Math.max(30, Number(configRes.data?.max_session_seconds ?? 300));
  const todaySeconds = await getDailyVoiceSecondsUsed(agentId, maxSessionSeconds);

  const sessions: VoiceSessionRecord[] = (sessionsRes.data ?? []).map((row) => ({
    id: String(row.id),
    agent_id: String(row.agent_id),
    user_id: String(row.user_id),
    visitor_id: String(row.visitor_id ?? ""),
    origin_host: typeof row.origin_host === "string" && row.origin_host ? row.origin_host : null,
    page_url: typeof row.page_url === "string" && row.page_url ? row.page_url : null,
    language_detected: typeof row.language_detected === "string" && row.language_detected ? row.language_detected : null,
    status: readStatus(row.status),
    started_at: String(row.started_at),
    ended_at: typeof row.ended_at === "string" ? row.ended_at : null,
    duration_seconds: Math.max(0, Number(row.duration_seconds ?? 0)),
    turns_count: Math.max(0, Number(row.turns_count ?? 0)),
    tokens_used: Math.max(0, Number(row.tokens_used ?? 0)),
    tts_chars_used: Math.max(0, Number(row.tts_chars_used ?? 0)),
    sc_spent: Math.max(0, Number(row.sc_spent ?? 0)),
    lead_captured: row.lead_captured === true,
    lead_submission_id: typeof row.lead_submission_id === "string" ? row.lead_submission_id : null,
    transcript: readTranscript(row.transcript),
  }));

  const totalScSpent = sessions.reduce((acc, item) => acc + item.sc_spent, 0);
  const leadsCaptured = sessions.reduce((acc, item) => acc + (item.lead_captured ? 1 : 0), 0);

  return {
    sessions,
    summary: {
      totalSessions: sessions.length,
      todayMinutes: Number((todaySeconds / 60).toFixed(1)),
      dailyMinutesLimit,
      totalScSpent,
      leadsCaptured,
      walletCredits: wallet.credits,
    },
  };
}
