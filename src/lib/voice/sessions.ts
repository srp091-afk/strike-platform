import "server-only";

import { getEffectiveUserId } from "@/lib/account-context";
import { readStrikeWallet } from "@/lib/strike-credits";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getDailyVoiceSecondsUsed } from "@/lib/voice/billing";
import { calculateTodayUsedMinutes, resolveEffectiveSessionDurationSeconds } from "@/lib/voice/sessions-utils";
import type { VoiceSessionRecord, VoiceSessionStatus, VoiceTranscriptEntry } from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VoiceSessionsSummary = {
  totalSessions: number;
  todaySeconds: number;
  todayMinutes: number;
  dailyMinutesLimit: number;
  recordingsCount: number;
  maxSessionSeconds: number;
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

const FULL_SESSIONS_SELECT =
  "id, agent_id, user_id, visitor_id, source, origin_host, page_url, language_detected, status, started_at, ended_at, updated_at, duration_seconds, turns_count, tokens_used, tts_chars_used, sc_spent, lead_captured, lead_submission_id, recording_path, recording_mime_type, recording_duration_sec, recording_size_bytes, transcript";

const LEGACY_SESSIONS_SELECT =
  "id, agent_id, user_id, visitor_id, origin_host, page_url, language_detected, status, started_at, ended_at, duration_seconds, turns_count, tokens_used, tts_chars_used, sc_spent, lead_captured, lead_submission_id, transcript";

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

  const safeLimit = Math.min(200, Math.max(1, limit));

  const primarySessionsQuery = admin
    .from("voice_sessions")
    .select(FULL_SESSIONS_SELECT)
    .eq("agent_id", agentId)
    .eq("user_id", userId)
    .order("started_at", { ascending: false })
    .limit(safeLimit);

  const [configRes, primarySessionsRes, wallet] = await Promise.all([
    admin.from("voice_agent_configs").select("daily_minutes_limit, max_session_seconds").eq("agent_id", agentId).maybeSingle(),
    primarySessionsQuery,
    readStrikeWallet(userId),
  ]);

  let sessionsRes = primarySessionsRes;
  if (sessionsRes.error && /recording_|source|updated_at|schema cache/i.test(sessionsRes.error.message)) {
    const midSelect =
      "id, agent_id, user_id, visitor_id, source, origin_host, page_url, language_detected, status, started_at, ended_at, duration_seconds, turns_count, tokens_used, tts_chars_used, sc_spent, lead_captured, lead_submission_id, transcript";
    const midRes = await admin
      .from("voice_sessions")
      .select(midSelect)
      .eq("agent_id", agentId)
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .limit(safeLimit);
    if (midRes.error && /source|schema cache/i.test(midRes.error.message)) {
      sessionsRes = (await admin
        .from("voice_sessions")
        .select(LEGACY_SESSIONS_SELECT)
        .eq("agent_id", agentId)
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .limit(safeLimit)) as typeof primarySessionsRes;
    } else {
      sessionsRes = midRes as typeof primarySessionsRes;
    }
  }

  if (sessionsRes.error) {
    throw new Error(sessionsRes.error.message);
  }

  const dailyMinutesLimit = Math.max(0, Number(configRes.data?.daily_minutes_limit ?? 60));
  const maxSessionSeconds = Math.max(30, Number(configRes.data?.max_session_seconds ?? 300));
  const nowMs = Date.now();

  const sessions: VoiceSessionRecord[] = (sessionsRes.data ?? []).map((row) => {
    const raw = row as Record<string, unknown>;
    const transcript = readTranscript(raw.transcript);
    const status = readStatus(raw.status);
    const started_at = String(raw.started_at);
    const ended_at = typeof raw.ended_at === "string" ? raw.ended_at : null;
    const updated_at = typeof raw.updated_at === "string" ? raw.updated_at : null;
    const rawDuration = Math.max(0, Number(raw.duration_seconds ?? 0));
    const effectiveDuration = resolveEffectiveSessionDurationSeconds(
      { status, started_at, ended_at, updated_at, duration_seconds: rawDuration, transcript },
      maxSessionSeconds,
      nowMs,
    );
    const recordingPath = typeof raw.recording_path === "string" ? raw.recording_path.trim() : "";

    return {
      id: String(raw.id),
      agent_id: String(raw.agent_id),
      user_id: String(raw.user_id),
      visitor_id: String(raw.visitor_id ?? ""),
      source: raw.source === "demo" ? "demo" : "widget",
      origin_host: typeof raw.origin_host === "string" && raw.origin_host ? raw.origin_host : null,
      page_url: typeof raw.page_url === "string" && raw.page_url ? raw.page_url : null,
      language_detected: typeof raw.language_detected === "string" && raw.language_detected ? raw.language_detected : null,
      status,
      started_at,
      ended_at,
      updated_at,
      duration_seconds: effectiveDuration,
      turns_count: Math.max(0, Number(raw.turns_count ?? 0)),
      tokens_used: Math.max(0, Number(raw.tokens_used ?? 0)),
      tts_chars_used: Math.max(0, Number(raw.tts_chars_used ?? 0)),
      sc_spent: Math.max(0, Number(raw.sc_spent ?? 0)),
      lead_captured: raw.lead_captured === true,
      lead_submission_id: typeof raw.lead_submission_id === "string" ? raw.lead_submission_id : null,
      has_recording: Boolean(recordingPath),
      recording_mime_type: typeof raw.recording_mime_type === "string" ? raw.recording_mime_type : null,
      recording_duration_sec:
        typeof raw.recording_duration_sec === "number" && Number.isFinite(raw.recording_duration_sec)
          ? Math.max(0, Math.round(raw.recording_duration_sec))
          : null,
      recording_size_bytes:
        typeof raw.recording_size_bytes === "number" && Number.isFinite(raw.recording_size_bytes)
          ? Math.max(0, Math.round(raw.recording_size_bytes))
          : null,
      transcript,
    };
  });

  const dbTodaySeconds = await getDailyVoiceSecondsUsed(agentId, maxSessionSeconds);
  const localTodayStats = calculateTodayUsedMinutes(sessions, {
    dailyMinutesLimit,
    maxSessionSeconds,
    now: new Date(nowMs),
  });
  const todaySeconds = Math.max(dbTodaySeconds, localTodayStats.todaySeconds);
  const todayMinutes = todaySeconds <= 0 ? 0 : Math.max(0.1, Number((todaySeconds / 60).toFixed(1)));

  const totalScSpent = sessions.reduce((acc, item) => acc + item.sc_spent, 0);
  const leadsCaptured = sessions.reduce((acc, item) => acc + (item.lead_captured ? 1 : 0), 0);
  const recordingsCount = sessions.reduce((acc, item) => acc + (item.has_recording ? 1 : 0), 0);

  return {
    sessions,
    summary: {
      totalSessions: sessions.length,
      todaySeconds,
      todayMinutes,
      dailyMinutesLimit,
      recordingsCount,
      maxSessionSeconds,
      totalScSpent,
      leadsCaptured,
      walletCredits: wallet.credits,
    },
  };
}
