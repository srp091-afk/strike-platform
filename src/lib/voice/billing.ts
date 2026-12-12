import "server-only";

import { readStrikeWallet } from "@/lib/strike-credits";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { calculateTodayUsedMinutes, startOfUtcDayMs, type VoiceSessionDurationInput } from "@/lib/voice/sessions-utils";
import type { VoiceAgentConfig, VoiceSessionStatus, VoiceTranscriptEntry } from "@/lib/voice/types";

const MIN_BILLABLE_SECONDS_WITHOUT_TURNS = 5;

/** Минимальный остаток SC, необходимый для старта голосовой сессии (не менее 1 минуты тарифа). */
export function minStartScForAgent(scPerMinute: number): number {
  return Math.max(1, Math.round(Number.isFinite(scPerMinute) && scPerMinute > 0 ? scPerMinute : 10));
}

/**
 * Расчёт стоимости сессии в SC по фактической длительности разговора.
 * При случайном открытии и мгновенном закрытии (< 5 сек и 0 реплик) списание = 0 SC.
 */
export function calculateVoiceSessionSc(durationSeconds: number, scPerMinute: number, turnsCount: number): number {
  const safeDuration = Math.max(0, Math.round(Number.isFinite(durationSeconds) ? durationSeconds : 0));
  const rate = minStartScForAgent(scPerMinute);
  if (turnsCount <= 0 && safeDuration < MIN_BILLABLE_SECONDS_WITHOUT_TURNS) {
    return 0;
  }
  if (safeDuration <= 0 && turnsCount <= 0) {
    return 0;
  }
  return Math.max(1, Math.ceil((Math.max(1, safeDuration) / 60) * rate));
}

function lookbackUtcIso(now = new Date()): string {
  return new Date(startOfUtcDayMs(now) - 86_400_000).toISOString();
}

function readRowStatus(value: unknown): VoiceSessionStatus {
  if (value === "completed" || value === "limit_reached" || value === "error") return value;
  return "active";
}

/**
 * Суммарная длительность (в секундах) голосовых сессий агента за текущие UTC-сутки.
 * Учитывает сохранённый duration_seconds, фолбэк ended_at - started_at, а также живые и зависшие active-сессии.
 */
export async function getDailyVoiceSecondsUsed(agentId: string, maxSessionSeconds: number): Promise<number> {
  const admin = createSupabaseAdminClient();
  const sinceIso = lookbackUtcIso();

  let { data, error } = await admin
    .from("voice_sessions")
    .select("status, started_at, ended_at, updated_at, duration_seconds, transcript")
    .eq("agent_id", agentId)
    .gte("started_at", sinceIso)
    .limit(2000);

  if (error && /updated_at|schema cache/i.test(error.message)) {
    const fallback = await admin
      .from("voice_sessions")
      .select("status, started_at, ended_at, duration_seconds, transcript")
      .eq("agent_id", agentId)
      .gte("started_at", sinceIso)
      .limit(2000);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || !data) return 0;

  const normalized: VoiceSessionDurationInput[] = (data as Array<Record<string, unknown>>).map((row) => ({
    status: readRowStatus(row.status),
    started_at: String(row.started_at ?? ""),
    ended_at: typeof row.ended_at === "string" ? row.ended_at : null,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    duration_seconds: Math.max(0, Number(row.duration_seconds ?? 0)),
    transcript: Array.isArray(row.transcript) ? (row.transcript as VoiceTranscriptEntry[]) : [],
  }));

  return calculateTodayUsedMinutes(normalized, {
    dailyMinutesLimit: 0,
    maxSessionSeconds,
  }).todaySeconds;
}

export type VoiceStartAllowanceResult =
  | {
      ok: true;
      walletCredits: number;
      dailyUsedSeconds: number;
      effectiveMaxSessionSeconds: number;
    }
  | { ok: false; status: number; error: string };

/**
 * Предстартовая проверка:
 * 1) минимальный остаток SC владельца (не меньше 1 минуты тарифа, чтобы не уходить в минус);
 * 2) суточный лимит минут (`daily_minutes_limit`), если он > 0.
 */
export async function checkVoiceStartAllowance(input: {
  agentId: string;
  userId: string;
  config: VoiceAgentConfig;
}): Promise<VoiceStartAllowanceResult> {
  const minRequired = minStartScForAgent(input.config.sc_per_minute);
  const wallet = await readStrikeWallet(input.userId);
  if (wallet.credits < minRequired) {
    return {
      ok: false,
      status: 402,
      error: `Недостаточно STRIKE Credits для запуска голосового разговора (требуется минимум ${minRequired} SC).`,
    };
  }

  const dailyUsedSeconds = await getDailyVoiceSecondsUsed(input.agentId, input.config.max_session_seconds);
  let effectiveMaxSessionSeconds = input.config.max_session_seconds;

  if (input.config.daily_minutes_limit > 0) {
    const dailyLimitSeconds = input.config.daily_minutes_limit * 60;
    const remainingDailySeconds = dailyLimitSeconds - dailyUsedSeconds;
    if (remainingDailySeconds <= 0) {
      return {
        ok: false,
        status: 429,
        error: "Достигнут суточный лимит минут для этого голосового агента.",
      };
    }
    effectiveMaxSessionSeconds = Math.min(effectiveMaxSessionSeconds, Math.max(30, remainingDailySeconds));
  }

  // Также ограничиваем длительность сессии доступным балансом владельца.
  const maxAffordableSeconds = Math.max(30, Math.floor((wallet.credits / minRequired) * 60));
  effectiveMaxSessionSeconds = Math.min(effectiveMaxSessionSeconds, maxAffordableSeconds);

  return {
    ok: true,
    walletCredits: wallet.credits,
    dailyUsedSeconds,
    effectiveMaxSessionSeconds,
  };
}

export type VoiceBillingSyncResult = {
  charged: number;
  totalSpent: number;
  remainingCredits: number | null;
  exhausted: boolean;
};

/**
 * Инкрементальное и идемпотентное списание SC за голосовую сессию через RPC `spend_strike_credits`.
 * Защита от двойного списания двойная:
 * 1) оптимистичная блокировка `voice_sessions.sc_spent` (`update ... where sc_spent = currentSpent`);
 * 2) детерминированный `p_order_id = voice_<sessionId>_to_<targetSc>` в `spend_strike_credits`.
 */
export async function syncVoiceSessionBilling(input: {
  sessionId: string;
  userId: string;
  agentName: string;
  scPerMinute: number;
  durationSeconds: number;
  turnsCount: number;
}): Promise<VoiceBillingSyncResult> {
  const admin = createSupabaseAdminClient();
  const { data: row, error: readError } = await admin
    .from("voice_sessions")
    .select("sc_spent, duration_seconds, turns_count")
    .eq("id", input.sessionId)
    .maybeSingle();

  if (readError || !row) {
    return { charged: 0, totalSpent: 0, remainingCredits: null, exhausted: false };
  }

  const currentSpent = Math.max(0, Number(row.sc_spent ?? 0));
  const effectiveDuration = Math.max(Number(row.duration_seconds ?? 0), Math.max(0, Math.round(input.durationSeconds)));
  const effectiveTurns = Math.max(Number(row.turns_count ?? 0), Math.max(0, input.turnsCount));
  const targetSc = calculateVoiceSessionSc(effectiveDuration, input.scPerMinute, effectiveTurns);

  if (targetSc <= currentSpent) {
    return { charged: 0, totalSpent: currentSpent, remainingCredits: null, exhausted: false };
  }

  const delta = targetSc - currentSpent;

  const { data: locked, error: lockError } = await admin
    .from("voice_sessions")
    .update({ sc_spent: targetSc, duration_seconds: effectiveDuration })
    .eq("id", input.sessionId)
    .eq("sc_spent", currentSpent)
    .select("sc_spent")
    .maybeSingle();

  if (lockError || !locked) {
    const reread = await admin.from("voice_sessions").select("sc_spent").eq("id", input.sessionId).maybeSingle();
    return {
      charged: 0,
      totalSpent: Number(reread.data?.sc_spent ?? currentSpent),
      remainingCredits: null,
      exhausted: false,
    };
  }

  const description = `Голосовой агент «${input.agentName.slice(0, 60)}» · ${effectiveDuration} сек · ${delta} SC`;
  const { data: rpcResult, error: rpcError } = await admin.rpc("spend_strike_credits", {
    p_user_id: input.userId,
    p_credits: delta,
    p_order_id: `voice_${input.sessionId}_to_${targetSc}`,
    p_description: description,
  });

  if (rpcError) {
    console.error("[voice billing] spend_strike_credits", rpcError.message);
    await admin.from("voice_sessions").update({ sc_spent: currentSpent }).eq("id", input.sessionId).eq("sc_spent", targetSc);
    return { charged: 0, totalSpent: currentSpent, remainingCredits: null, exhausted: false };
  }

  const remaining = Number(rpcResult);
  if (remaining >= 0) {
    return {
      charged: delta,
      totalSpent: targetSc,
      remainingCredits: remaining,
      exhausted: remaining <= 0,
    };
  }

  // Баланса не хватило на полную дельту: откатываем резерв и пробуем списать остаток до нуля.
  await admin.from("voice_sessions").update({ sc_spent: currentSpent }).eq("id", input.sessionId).eq("sc_spent", targetSc);
  const wallet = await readStrikeWallet(input.userId);
  if (wallet.credits > 0 && wallet.credits < delta) {
    const partialTarget = currentSpent + wallet.credits;
    const partialLock = await admin
      .from("voice_sessions")
      .update({ sc_spent: partialTarget })
      .eq("id", input.sessionId)
      .eq("sc_spent", currentSpent)
      .select("sc_spent")
      .maybeSingle();

    if (partialLock.data) {
      const partialRpc = await admin.rpc("spend_strike_credits", {
        p_user_id: input.userId,
        p_credits: wallet.credits,
        p_order_id: `voice_${input.sessionId}_drain_${partialTarget}`,
        p_description: `Голосовой агент «${input.agentName.slice(0, 60)}» · списание остатка ${wallet.credits} SC`,
      });
      if (!partialRpc.error && Number(partialRpc.data) >= 0) {
        return {
          charged: wallet.credits,
          totalSpent: partialTarget,
          remainingCredits: Number(partialRpc.data),
          exhausted: true,
        };
      }
      await admin.from("voice_sessions").update({ sc_spent: currentSpent }).eq("id", input.sessionId).eq("sc_spent", partialTarget);
    }
  }

  return {
    charged: 0,
    totalSpent: currentSpent,
    remainingCredits: wallet.credits,
    exhausted: true,
  };
}
