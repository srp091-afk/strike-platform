export type BotPauseReason = "bot_detected";

export type AntiBotSettings = {
  antiBotEnabled: boolean;
  /** Сколько быстрых ответных циклов нужно для срабатывания (2–10). */
  antiBotMaxFastReplies: number;
  /** Временное окно в минутах, за которое считаются циклы (1–10). */
  antiBotWindowMinutes: number;
  /** Максимальная пауза (сек) от сообщения агента до ответа собеседника (3–60). */
  antiBotMaxReplySeconds: number;
};

export const DEFAULT_ANTI_BOT: AntiBotSettings = {
  antiBotEnabled: false,
  antiBotMaxFastReplies: 3,
  antiBotWindowMinutes: 2,
  antiBotMaxReplySeconds: 15,
};

export const ANTI_BOT_LIMITS = {
  maxFastReplies: { min: 2, max: 10 },
  windowMinutes: { min: 1, max: 10 },
  maxReplySeconds: { min: 3, max: 60 },
} as const;

/** Минимальная суммарная длина входящего хода (или склеенной серии), чтобы не трогать «Да», «Ок», «Понял». */
export const ANTI_BOT_MIN_REPLY_CHARS = 25;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function readAntiBot(value: unknown): AntiBotSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_ANTI_BOT };
  }
  const row = value as Record<string, unknown>;
  return {
    antiBotEnabled: row.antiBotEnabled === true,
    antiBotMaxFastReplies: clampInt(
      row.antiBotMaxFastReplies,
      DEFAULT_ANTI_BOT.antiBotMaxFastReplies,
      ANTI_BOT_LIMITS.maxFastReplies.min,
      ANTI_BOT_LIMITS.maxFastReplies.max,
    ),
    antiBotWindowMinutes: clampInt(
      row.antiBotWindowMinutes,
      DEFAULT_ANTI_BOT.antiBotWindowMinutes,
      ANTI_BOT_LIMITS.windowMinutes.min,
      ANTI_BOT_LIMITS.windowMinutes.max,
    ),
    antiBotMaxReplySeconds: clampInt(
      row.antiBotMaxReplySeconds,
      DEFAULT_ANTI_BOT.antiBotMaxReplySeconds,
      ANTI_BOT_LIMITS.maxReplySeconds.min,
      ANTI_BOT_LIMITS.maxReplySeconds.max,
    ),
  };
}

export function sameAntiBot(left: AntiBotSettings, right: AntiBotSettings): boolean {
  return (
    left.antiBotEnabled === right.antiBotEnabled &&
    left.antiBotMaxFastReplies === right.antiBotMaxFastReplies &&
    left.antiBotWindowMinutes === right.antiBotWindowMinutes &&
    left.antiBotMaxReplySeconds === right.antiBotMaxReplySeconds
  );
}

export function readBotPauseReason(value: unknown): BotPauseReason | null {
  return value === "bot_detected" ? "bot_detected" : null;
}

export type BotLoopMessage = {
  role: string;
  content: string;
  createdAt: string | Date;
};

export type BotLoopDetectionResult = {
  triggered: boolean;
  fastReplyCycles: number;
  reason: BotPauseReason | null;
  detail: string | null;
};

function toMillis(value: string | Date | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

type Turn =
  | { role: "assistant"; lastTs: number }
  | { role: "user"; firstTs: number; combinedLength: number };

/**
 * Определяет цикл «бот против бота» по истории диалога:
 * - считает ответные циклы (последнее сообщение агента -> первый ответ собеседника);
 * - группирует подряд идущие сообщения собеседника без ответа агента в один ход;
 * - игнорирует короткие односложные реплики (< 25 символов суммарно на ход);
 * - учитывает только сообщения внутри окна и строго после ручного возобновления (resumedAt).
 */
export function detectBotLoop(input: {
  messages: BotLoopMessage[];
  settings: AntiBotSettings;
  resumedAt?: string | Date | null;
  now?: string | Date | number;
}): BotLoopDetectionResult {
  const settings = readAntiBot(input.settings);
  if (!settings.antiBotEnabled) {
    return { triggered: false, fastReplyCycles: 0, reason: null, detail: null };
  }

  const resumedMs = toMillis(input.resumedAt);
  const timeline: Array<{ role: "user" | "assistant"; content: string; ts: number }> = [];

  for (const msg of input.messages) {
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const ts = toMillis(msg.createdAt);
    if (ts === null) continue;
    if (resumedMs !== null && ts <= resumedMs) continue;
    timeline.push({ role: msg.role, content: String(msg.content ?? ""), ts });
  }

  if (timeline.length < 2) {
    return { triggered: false, fastReplyCycles: 0, reason: null, detail: null };
  }

  timeline.sort((a, b) => a.ts - b.ts);

  const nowMs = toMillis(input.now) ?? Math.max(Date.now(), timeline[timeline.length - 1]!.ts);
  const windowStartMs = nowMs - settings.antiBotWindowMinutes * 60_000;
  const maxGapMs = settings.antiBotMaxReplySeconds * 1000;

  const turns: Turn[] = [];
  let userBuffer: string[] = [];

  for (const item of timeline) {
    const prev = turns[turns.length - 1];
    if (item.role === "assistant") {
      if (prev && prev.role === "assistant") {
        prev.lastTs = item.ts;
      } else {
        userBuffer = [];
        turns.push({ role: "assistant", lastTs: item.ts });
      }
      continue;
    }

    const piece = item.content.trim();
    if (prev && prev.role === "user") {
      if (piece) userBuffer.push(piece);
      prev.combinedLength = userBuffer.join(" ").trim().length;
    } else {
      userBuffer = piece ? [piece] : [];
      turns.push({
        role: "user",
        firstTs: item.ts,
        combinedLength: userBuffer.join(" ").trim().length,
      });
    }
  }

  let fastReplyCycles = 0;
  for (let i = 1; i < turns.length; i += 1) {
    const prev = turns[i - 1]!;
    const curr = turns[i]!;
    if (prev.role !== "assistant" || curr.role !== "user") continue;
    if (curr.firstTs < windowStartMs || curr.firstTs > nowMs) continue;
    const gapMs = curr.firstTs - prev.lastTs;
    if (gapMs < 0 || gapMs > maxGapMs) continue;
    if (curr.combinedLength < ANTI_BOT_MIN_REPLY_CHARS) continue;
    fastReplyCycles += 1;
  }

  if (fastReplyCycles >= settings.antiBotMaxFastReplies) {
    return {
      triggered: true,
      fastReplyCycles,
      reason: "bot_detected",
      detail: `${fastReplyCycles} быстрых ответов (≤ ${settings.antiBotMaxReplySeconds} сек за ${settings.antiBotWindowMinutes} мин)`,
    };
  }

  return { triggered: false, fastReplyCycles, reason: null, detail: null };
}
