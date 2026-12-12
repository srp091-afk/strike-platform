import type { VoiceSessionSource, VoiceSessionStatus, VoiceTranscriptEntry } from "@/lib/voice/types";

export const VOICE_RECORDINGS_BUCKET = "voice-recordings";
export const MIN_VOICE_RECORDING_BYTES = 100;
export const MAX_VOICE_RECORDING_BYTES = 25 * 1024 * 1024;
export const STALE_ACTIVE_MIN_SECONDS = 30 * 60;

export const RECORDING_MIME_TO_EXT: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

export type VoiceSessionFilter = "all" | "with_recording" | "with_leads" | "widget" | "demo";

export type VoiceDisplayStatus = "active" | "interrupted" | "completed" | "limit_reached" | "error";

export type VoiceSessionDurationInput = {
  status: VoiceSessionStatus;
  started_at: string;
  ended_at?: string | null;
  updated_at?: string | null;
  duration_seconds: number;
  transcript?: readonly Pick<VoiceTranscriptEntry, "ts">[];
};

export function startOfUtcDayMs(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0);
}

export function startOfUtcDayIso(now = new Date()): string {
  return new Date(startOfUtcDayMs(now)).toISOString();
}

export function getLastTranscriptTimestampMs(
  transcript?: readonly Pick<VoiceTranscriptEntry, "ts">[] | null,
): number | null {
  if (!Array.isArray(transcript) || transcript.length === 0) return null;
  let maxMs: number | null = null;
  for (const item of transcript) {
    if (!item?.ts) continue;
    const parsed = Date.parse(item.ts);
    if (Number.isFinite(parsed) && (maxMs === null || parsed > maxMs)) {
      maxMs = parsed;
    }
  }
  return maxMs;
}

function getLastSessionActivityMs(session: VoiceSessionDurationInput): number | null {
  const startedMs = Date.parse(session.started_at);
  if (!Number.isFinite(startedMs)) return null;
  let lastMs = startedMs;
  if (session.updated_at) {
    const updatedMs = Date.parse(session.updated_at);
    if (Number.isFinite(updatedMs) && updatedMs > lastMs) lastMs = updatedMs;
  }
  const transcriptMs = getLastTranscriptTimestampMs(session.transcript);
  if (transcriptMs !== null && transcriptMs > lastMs) {
    lastMs = transcriptMs;
  }
  return lastMs;
}

/**
 * Определяет «зависшую» активную сессию (например, вкладку закрыли без вызова /end),
 * чтобы она не висела вечно со статусом «Активна».
 */
export function isVoiceSessionStaleActive(
  session: VoiceSessionDurationInput,
  maxSessionSeconds: number,
  nowMs = Date.now(),
): boolean {
  if (session.status !== "active") return false;
  const lastActivityMs = getLastSessionActivityMs(session);
  if (lastActivityMs === null) return false;
  const thresholdSec = Math.max(Math.max(30, maxSessionSeconds) + 120, STALE_ACTIVE_MIN_SECONDS);
  return nowMs - lastActivityMs > thresholdSec * 1000;
}

export function resolveVoiceSessionDisplayStatus(
  session: VoiceSessionDurationInput,
  maxSessionSeconds: number,
  nowMs = Date.now(),
): VoiceDisplayStatus {
  if (isVoiceSessionStaleActive(session, maxSessionSeconds, nowMs)) {
    return "interrupted";
  }
  return session.status;
}

/**
 * Возвращает эффективную длительность сессии в секундах:
 * 1) сохранённый `duration_seconds`;
 * 2) фолбэк `ended_at - started_at`, если `duration_seconds === 0`;
 * 3) для живой активной сессии — фактическое прошедшее время (в пределах maxSessionSeconds),
 *    а для оборванной (stale) активной сессии — спан до последней активности (`updated_at` / реплика).
 */
export function resolveEffectiveSessionDurationSeconds(
  session: VoiceSessionDurationInput,
  maxSessionSeconds: number,
  nowMs = Date.now(),
): number {
  const safeMax = Math.max(30, Math.round(Number.isFinite(maxSessionSeconds) ? maxSessionSeconds : 300));
  const recorded = Math.max(0, Math.round(Number(session.duration_seconds ?? 0)));
  const startedMs = Date.parse(session.started_at);

  if (recorded === 0 && session.ended_at && Number.isFinite(startedMs)) {
    const endedMs = Date.parse(session.ended_at);
    if (Number.isFinite(endedMs) && endedMs > startedMs) {
      return Math.min(safeMax + 30, Math.max(0, Math.round((endedMs - startedMs) / 1000)));
    }
  }

  if (session.status === "active" && Number.isFinite(startedMs)) {
    if (isVoiceSessionStaleActive(session, safeMax, nowMs)) {
      const lastActivityMs = getLastSessionActivityMs(session) ?? startedMs;
      const staleSpan = Math.min(safeMax, Math.max(0, Math.round((lastActivityMs - startedMs) / 1000)));
      return Math.max(recorded, staleSpan);
    }
    const elapsed = Math.min(safeMax, Math.max(0, Math.round((nowMs - startedMs) / 1000)));
    return Math.max(recorded, elapsed);
  }

  return recorded;
}

/**
 * Считает суммарно использованные минуты и секунды агента за текущие UTC-сутки.
 * Не обнуляет короткие (< 60 сек) разговоры: при `todaySeconds > 0` возвращает минимум `0.1` мин.
 */
export function calculateTodayUsedMinutes(
  sessions: readonly VoiceSessionDurationInput[],
  options: { dailyMinutesLimit: number; maxSessionSeconds: number; now?: Date },
): {
  todaySeconds: number;
  todayMinutes: number;
  dailyMinutesLimit: number;
  percentOfLimit: number;
} {
  const nowDate = options.now ?? new Date();
  const nowMs = nowDate.getTime();
  const dayStartMs = startOfUtcDayMs(nowDate);
  const dayEndMs = dayStartMs + 86_400_000;
  const safeLimit = Math.max(0, Math.round(Number.isFinite(options.dailyMinutesLimit) ? options.dailyMinutesLimit : 0));

  let todaySeconds = 0;
  for (const session of sessions) {
    const startedMs = Date.parse(session.started_at);
    if (!Number.isFinite(startedMs)) continue;

    const effectiveDuration = resolveEffectiveSessionDurationSeconds(session, options.maxSessionSeconds, nowMs);
    if (effectiveDuration <= 0) continue;

    const endedMsRaw = session.ended_at ? Date.parse(session.ended_at) : NaN;
    const sessionEndMs =
      Number.isFinite(endedMsRaw) && endedMsRaw > startedMs
        ? Math.max(endedMsRaw, startedMs + effectiveDuration * 1000)
        : startedMs + effectiveDuration * 1000;

    if (sessionEndMs <= dayStartMs || startedMs >= dayEndMs) {
      continue;
    }

    if (startedMs >= dayStartMs && startedMs < dayEndMs) {
      todaySeconds += effectiveDuration;
    } else {
      const overlapMs = Math.min(dayEndMs, sessionEndMs) - Math.max(dayStartMs, startedMs);
      if (overlapMs > 0) {
        todaySeconds += Math.min(effectiveDuration, Math.round(overlapMs / 1000));
      }
    }
  }

  const todayMinutes = todaySeconds <= 0 ? 0 : Math.max(0.1, Number((todaySeconds / 60).toFixed(1)));
  const percentOfLimit =
    safeLimit > 0 ? Math.min(100, Math.round((todaySeconds / (safeLimit * 60)) * 100)) : 0;

  return {
    todaySeconds,
    todayMinutes,
    dailyMinutesLimit: safeLimit,
    percentOfLimit,
  };
}

export function formatVoiceMinutesValue(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0";
  const rounded = Number(minutes.toFixed(1));
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function filterVoiceSessions<
  T extends { source: VoiceSessionSource; lead_captured: boolean; has_recording?: boolean },
>(sessions: readonly T[], filter: VoiceSessionFilter): T[] {
  switch (filter) {
    case "with_recording":
      return sessions.filter((item) => Boolean(item.has_recording));
    case "with_leads":
      return sessions.filter((item) => item.lead_captured);
    case "widget":
      return sessions.filter((item) => item.source !== "demo");
    case "demo":
      return sessions.filter((item) => item.source === "demo");
    case "all":
    default:
      return [...sessions];
  }
}

export function normalizeRecordingMimeType(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/x-m4a" || base === "audio/m4a") return "audio/mp4";
  if (base === "audio/x-wav" || base === "audio/wave") return "audio/wav";
  if (base === "audio/mp3") return "audio/mpeg";
  return base;
}

export function validateRecordingUpload(input: {
  size: number;
  mimeType: string | null | undefined;
}): { ok: true; mimeType: string; ext: string } | { ok: false; error: string } {
  if (!Number.isFinite(input.size) || input.size < MIN_VOICE_RECORDING_BYTES) {
    return { ok: false, error: "Аудиозапись слишком короткая или пустая." };
  }
  if (input.size > MAX_VOICE_RECORDING_BYTES) {
    return { ok: false, error: "Размер аудиозаписи превышает допустимый лимит 25 МБ." };
  }
  const normalized = normalizeRecordingMimeType(input.mimeType);
  const ext = RECORDING_MIME_TO_EXT[normalized];
  if (!ext) {
    return { ok: false, error: "Неподдерживаемый формат аудиозаписи." };
  }
  return { ok: true, mimeType: normalized, ext };
}

export function buildRecordingDownloadFilename(input: {
  sessionId: string;
  startedAt: string;
  mimeType?: string | null;
}): string {
  const parsed = new Date(input.startedAt);
  const datePart = Number.isNaN(parsed.getTime()) ? "unknown-date" : parsed.toISOString().slice(0, 10);
  const shortId = input.sessionId.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "session";
  const normalized = normalizeRecordingMimeType(input.mimeType);
  const ext = RECORDING_MIME_TO_EXT[normalized] ?? "webm";
  return `voice-session-${datePart}-${shortId}.${ext}`;
}

export function formatRecordingBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} КБ`;
  return `${(kb / 1024).toFixed(1)} МБ`;
}
