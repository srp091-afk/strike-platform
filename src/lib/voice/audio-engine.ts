import { analyzeBackchannelTranscript, type BackchannelContextKind } from "@/lib/voice/fillers";
import { validateVoiceActionCard, type VoiceActionCardData } from "@/lib/voice/action-cards";

export type VoiceEngineStatus = "idle" | "listening" | "thinking" | "speaking";

export type VoiceChatChunkEvent =
  | { type: "delta"; text: string }
  | { type: "lead_captured" }
  | { type: "action_card"; card: VoiceActionCardData }
  | { type: "done"; text?: string; tokens?: number; ttftMs?: number; ragMs?: number }
  | { type: "error"; error: string };

import { hasUnclosedMarkdownLink } from "@/lib/voice/widget-message";

export const VOICE_TIMEOUTS_MS = {
  session: 10_000,
  stt: 28_000,
  chatTtft: 12_000,
  tts: 10_000,
  recorderStop: 1_500,
  clipPlayback: 35_000,
} as const;

const SENTENCE_PREFIX_ABBREVIATIONS = new Set([
  "г",
  "гг",
  "ул",
  "пр",
  "д",
  "кв",
  "оф",
  "стр",
  "им",
  "пл",
  "пер",
  "корп",
  "эт",
  "тел",
  "напр",
  "т.д",
  "т.п",
  "т.е",
  "т.к",
  "руб",
  "коп",
  "тыс",
  "млн",
  "млрд",
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "st",
]);

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function linkAbortSignal(parent?: AbortSignal, timeoutMs?: number) {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener("abort", onParentAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | null =
    typeof timeoutMs === "number" && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    controller,
    signal: controller.signal,
    isTimedOut: () => timedOut,
    clearTimer,
    cleanup: () => {
      clearTimer();
      if (parent) parent.removeEventListener("abort", onParentAbort);
    },
  };
}

/**
 * Потоково нарезает дельты LLM на законченные предложения (или естественные клаузы)
 * без разрыва десятичных дробей, URL и сокращений.
 */
export class SentenceStreamSplitter {
  private buffer = "";
  private emittedCount = 0;
  private readonly minSentenceChars: number;
  private readonly firstClauseChars: number;
  private readonly nextClauseChars: number;

  constructor(options?: {
    minSentenceChars?: number;
    firstClauseChars?: number;
    nextClauseChars?: number;
  }) {
    this.minSentenceChars = options?.minSentenceChars ?? 12;
    this.firstClauseChars = options?.firstClauseChars ?? 75;
    this.nextClauseChars = options?.nextClauseChars ?? 110;
  }

  push(delta: string): string[] {
    if (!delta) return [];
    this.buffer += delta;
    const out: string[] = [];
    let start = 0;
    let pending = "";

    for (const match of this.buffer.matchAll(/([.!?…]+(?:[»"')\]])?|[;:,—])\s/gu)) {
      const idx = match.index ?? 0;
      const token = match[1] ?? "";
      const end = idx + match[0].length;
      const soft = /^[;:,—]$/.test(token);

      if (!soft && token.startsWith(".")) {
        const segment = this.buffer.slice(start, idx);
        const beforeRaw = segment.split(/\s+/).pop() ?? "";
        const lowerRaw = beforeRaw.toLowerCase();
        if (lowerRaw.includes("://") || lowerRaw.includes("@") || lowerRaw.startsWith("www.")) {
          continue;
        }
        const cleanWord = lowerRaw.replace(/^[«"'„“(]+|[»"')\].,:;!?]+$/g, "");
        if (SENTENCE_PREFIX_ABBREVIATIONS.has(cleanWord)) {
          continue;
        }
        // Не рвём нумерованные пункты в начале строки ("1. Первый"), но закрываем "ул. Ленина 15. Следующее..."
        if (/^\d+$/.test(cleanWord) && (pending + segment).trim() === beforeRaw) {
          continue;
        }
        const nextChar = this.buffer[end] ?? "";
        if (nextChar && !/^[A-ZА-ЯЁ0-9«"'„“(\p{Extended_Pictographic}]/u.test(nextChar)) {
          continue;
        }
      }

      const candidateText = pending + this.buffer.slice(start, end);
      if (candidateText.length < 320 && hasUnclosedMarkdownLink(candidateText)) {
        continue;
      }

      pending = candidateText;
      start = end;

      const trimmed = pending.trim();
      const threshold = soft
        ? this.emittedCount === 0
          ? this.firstClauseChars
          : this.nextClauseChars
        : this.minSentenceChars;

      if (trimmed.length >= threshold) {
        out.push(trimmed);
        this.emittedCount += 1;
        pending = "";
      }
    }

    this.buffer = pending + this.buffer.slice(start);
    return out;
  }

  flush(): string[] {
    const tail = this.buffer.trim();
    this.buffer = "";
    if (!tail) return [];
    this.emittedCount += 1;
    return [tail];
  }

  reset() {
    this.buffer = "";
    this.emittedCount = 0;
  }
}

const VOICE_ACK_TOKEN_PATTERN =
  "(?:поняла|понял|понимаю|угу|ага|хорошо|ладно|ясно|так|да-да|да|отлично|конечно|принято|зрозуміла|зрозумів|розумію|got\\s+it|understood|okay|right|sure|uh-huh)";

const LEADING_VOICE_ACK_SEPARATOR_RE = new RegExp(
  `^(${VOICE_ACK_TOKEN_PATTERN})(?:[,!.—–]+\\s+|\\s+[—–-]\\s+)(.+)$`,
  "i",
);

const LEADING_VOICE_ACK_ONLY_RE = new RegExp(`^(${VOICE_ACK_TOKEN_PATTERN})[,!.…—–\\s]*$`, "i");

/**
 * Определяет, начинается ли реплика LLM с короткого вводного поддакивания/подтверждения
 * («Поняла, ...», «Угу, ...», «Хорошо, ...»), которое может продублировать голосовой мостик.
 */
export function startsWithVoiceAck(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return LEADING_VOICE_ACK_SEPARATOR_RE.test(clean) || LEADING_VOICE_ACK_ONLY_RE.test(clean);
}

/**
 * Удаляет дублирующее начальное подтверждение («Поняла, ...», «Угу, ...») из первой озвучиваемой фразы,
 * если в этом ходу уже прозвучал постречевой мостик (сохраняя смысл при остатке >= 8 символов).
 */
export function stripRedundantLeadingAck(text: string, recentAckPhrase?: string | null): string {
  if (!recentAckPhrase?.trim()) return text;
  const clean = text.trim();
  if (!clean) return text;
  const match = clean.match(LEADING_VOICE_ACK_SEPARATOR_RE);
  if (!match) return text;
  const remainder = (match[2] ?? "").replace(/^[\s,—–-]+/, "").trim();
  if (remainder.length < 8) return text;
  return remainder.charAt(0).toUpperCase() + remainder.slice(1);
}

/**
 * Разбирает чанковый поток NDJSON (или plain-text fallback) от `/api/voice/public/chat`.
 */
export class NdjsonChatStreamParser {
  private readonly mode: "ndjson" | "plain";
  private lineBuffer = "";

  constructor(mode: "ndjson" | "plain" = "ndjson") {
    this.mode = mode;
  }

  push(chunk: string): VoiceChatChunkEvent[] {
    if (!chunk) return [];
    if (this.mode === "plain") {
      return [{ type: "delta", text: chunk }];
    }

    this.lineBuffer += chunk;
    const events: VoiceChatChunkEvent[] = [];

    let newlineIndex = this.lineBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.lineBuffer.slice(0, newlineIndex).trim();
      this.lineBuffer = this.lineBuffer.slice(newlineIndex + 1);
      if (line) {
        const parsed = this.parseLine(line);
        if (parsed) events.push(parsed);
      }
      newlineIndex = this.lineBuffer.indexOf("\n");
    }

    return events;
  }

  flush(): VoiceChatChunkEvent[] {
    const rest = this.lineBuffer.trim();
    this.lineBuffer = "";
    if (!rest) return [];
    if (this.mode === "plain") {
      return [{ type: "delta", text: rest }];
    }
    const parsed = this.parseLine(rest);
    return parsed ? [parsed] : [];
  }

  private parseLine(line: string): VoiceChatChunkEvent | null {
    try {
      const data = JSON.parse(line) as {
        type?: unknown;
        text?: unknown;
        card?: unknown;
        tokens?: unknown;
        ttftMs?: unknown;
        ragMs?: unknown;
        error?: unknown;
      };
      if (data.type === "delta" && typeof data.text === "string" && data.text.length > 0) {
        return { type: "delta", text: data.text };
      }
      if (data.type === "lead_captured") {
        return { type: "lead_captured" };
      }
      if (data.type === "action_card") {
        const card = validateVoiceActionCard(data.card);
        return card ? { type: "action_card", card } : null;
      }
      if (data.type === "done") {
        return {
          type: "done",
          text: typeof data.text === "string" ? data.text : undefined,
          tokens: typeof data.tokens === "number" ? data.tokens : undefined,
          ttftMs: typeof data.ttftMs === "number" ? data.ttftMs : undefined,
          ragMs: typeof data.ragMs === "number" ? data.ragMs : undefined,
        };
      }
      if (data.type === "error" && typeof data.error === "string") {
        return { type: "error", error: data.error };
      }
      return null;
    } catch {
      return { type: "delta", text: line };
    }
  }
}

export type VadListeningAction =
  | "calibrating"
  | "none"
  | "speech_start"
  | "voice"
  | "commit"
  | "discard"
  | "idle_restart";

/**
 * Адаптивный VAD с калибровкой шума (~500 мс), гистерезисом конца речи (`speechEnergyEma`)
 * и фильтром кратковременных щелчков (`resumeVoiceHoldMs = 100 мс`), чтобы настройка тишины 0.5 с
 * отрабатывала точно без растягивания до 2–5 с из-за фонового гула или AGC.
 */
export class AdaptiveVad {
  private readonly calibrationMs: number;
  private readonly minSpeechFloor: number;
  private readonly speechMultiplier: number;
  private readonly speechStartHoldMs: number;
  private readonly minVoiceMs: number;
  private readonly resumeVoiceHoldMs: number;
  private readonly idleRestartMs: number;
  private silenceTimeoutMs: number;
  private readonly bargeInFloor: number;
  private readonly bargeInMultiplier: number;
  private readonly bargeInHoldMs: number;

  private calibratedMs = 0;
  private calibrationSum = 0;
  private calibrationWeight = 0;
  private noiseFloor = 0.012;

  private elapsedListeningMs = 0;
  private voicedMs = 0;
  private peakRms = 0;
  private speechEnergyEma = 0;
  private silenceMs = 0;
  private resumeVoiceMs = 0;
  private speaking = false;
  private bargeInHold = 0;

  constructor(options?: {
    calibrationMs?: number;
    minSpeechFloor?: number;
    speechMultiplier?: number;
    speechStartHoldMs?: number;
    minVoiceMs?: number;
    resumeVoiceHoldMs?: number;
    idleRestartMs?: number;
    silenceTimeoutMs?: number;
    bargeInFloor?: number;
    bargeInMultiplier?: number;
    bargeInHoldMs?: number;
  }) {
    this.calibrationMs = options?.calibrationMs ?? 500;
    this.minSpeechFloor = options?.minSpeechFloor ?? 0.018;
    this.speechMultiplier = options?.speechMultiplier ?? 2.15;
    this.speechStartHoldMs = options?.speechStartHoldMs ?? 140;
    this.minVoiceMs = options?.minVoiceMs ?? 260;
    this.resumeVoiceHoldMs = options?.resumeVoiceHoldMs ?? 100;
    this.idleRestartMs = options?.idleRestartMs ?? 4500;
    this.silenceTimeoutMs = Math.max(450, options?.silenceTimeoutMs ?? 650);
    this.bargeInFloor = options?.bargeInFloor ?? 0.028;
    this.bargeInMultiplier = options?.bargeInMultiplier ?? 3.0;
    this.bargeInHoldMs = options?.bargeInHoldMs ?? 220;
  }

  setSilenceTimeoutMs(ms: number) {
    this.silenceTimeoutMs = Math.max(450, ms);
  }

  getThresholds() {
    const speechThreshold = clamp(
      Math.max(this.minSpeechFloor, this.noiseFloor * this.speechMultiplier),
      this.minSpeechFloor,
      0.074,
    );
    const speechEndThreshold = clamp(
      Math.max(speechThreshold, this.speechEnergyEma * 0.25),
      speechThreshold,
      0.064,
    );
    const bargeInThreshold = clamp(
      Math.max(this.bargeInFloor, this.noiseFloor * this.bargeInMultiplier),
      this.bargeInFloor,
      0.095,
    );
    return {
      noiseFloor: this.noiseFloor,
      speechThreshold,
      speechEndThreshold,
      bargeInThreshold,
      isCalibrated: this.calibratedMs >= this.calibrationMs,
    };
  }

  isUserSpeaking() {
    return this.speaking;
  }

  seedVoiceStart() {
    this.speaking = true;
    this.voicedMs = Math.max(this.voicedMs, this.minVoiceMs);
    this.silenceMs = 0;
    this.resumeVoiceMs = 0;
    const { speechThreshold } = this.getThresholds();
    this.peakRms = Math.max(this.peakRms, speechThreshold * 1.25);
    this.speechEnergyEma = Math.max(this.speechEnergyEma, speechThreshold * 1.25);
  }

  /** Внешнее подтверждение речи (например, от Web Speech API) пробуждает VAD и сбрасывает таймер тишины. */
  notifyExternalSpeechActivity() {
    if (!this.speaking) {
      this.seedVoiceStart();
      return;
    }
    this.voicedMs += 120;
    this.silenceMs = 0;
    this.resumeVoiceMs = 0;
  }

  resetSession() {
    this.calibratedMs = 0;
    this.calibrationSum = 0;
    this.calibrationWeight = 0;
    this.noiseFloor = 0.012;
    this.bargeInHold = 0;
    this.resetUtterance();
  }

  resetUtterance() {
    this.elapsedListeningMs = 0;
    this.voicedMs = 0;
    this.peakRms = 0;
    this.speechEnergyEma = 0;
    this.silenceMs = 0;
    this.resumeVoiceMs = 0;
    this.speaking = false;
  }

  resetBargeIn() {
    this.bargeInHold = 0;
  }

  calibrate(rms: number, dtMs: number): boolean {
    if (this.calibratedMs >= this.calibrationMs) return true;
    const safeDt = Math.max(1, dtMs);
    this.calibratedMs += safeDt;
    this.calibrationSum += rms * safeDt;
    this.calibrationWeight += safeDt;
    this.noiseFloor = clamp(this.calibrationSum / this.calibrationWeight, 0.004, 0.036);
    return this.calibratedMs >= this.calibrationMs;
  }

  /**
   * Обновляет уровень фонового шума в режиме потокового WebSocket STT (когда локальный
   * цикл `processListeningTick` не ведёт запись), чтобы пороги barge-in и поддакиваний
   * адаптировались под реальный микрофон и комнатный фон.
   */
  updateAmbientNoiseFloor(rms: number, dtMs: number) {
    const safeDt = Math.max(1, dtMs);
    if (!this.calibrate(rms, safeDt)) return;
    if (this.speaking) return;
    const { speechThreshold } = this.getThresholds();
    if (rms < this.noiseFloor) {
      this.noiseFloor = clamp(this.noiseFloor + (rms - this.noiseFloor) * 0.08, 0.004, 0.036);
    } else if (rms < speechThreshold * 0.75) {
      this.noiseFloor = clamp(this.noiseFloor + (rms - this.noiseFloor) * 0.01, 0.004, 0.036);
    }
  }

  processListeningTick(rms: number, dtMs: number): VadListeningAction {
    const safeDt = Math.max(1, dtMs);
    if (!this.calibrate(rms, safeDt)) {
      return "calibrating";
    }

    this.elapsedListeningMs += safeDt;
    const { speechThreshold, speechEndThreshold } = this.getThresholds();

    if (!this.speaking) {
      if (rms > speechThreshold) {
        this.voicedMs += safeDt;
        this.peakRms = Math.max(this.peakRms, rms);
        this.speechEnergyEma =
          this.speechEnergyEma > 0 ? this.speechEnergyEma * 0.8 + rms * 0.2 : rms;
        this.silenceMs = 0;
        if (this.voicedMs >= this.speechStartHoldMs) {
          this.speaking = true;
          this.resumeVoiceMs = 0;
          return "speech_start";
        }
        return "none";
      }

      // В тишине быстро снижаем noiseFloor при затухании фона и лишь минимально поднимаем ниже 0.75 * порога,
      // чтобы тихий голос собеседника не отравлял порог и не сбрасывал длинный монолог.
      if (this.voicedMs === 0) {
        if (rms < this.noiseFloor) {
          this.noiseFloor = clamp(this.noiseFloor + (rms - this.noiseFloor) * 0.08, 0.004, 0.036);
        } else if (rms < speechThreshold * 0.75) {
          this.noiseFloor = clamp(this.noiseFloor + (rms - this.noiseFloor) * 0.008, 0.004, 0.036);
        }
      }

      this.silenceMs += safeDt;
      if (this.voicedMs > 0 && this.silenceMs >= 500) {
        this.voicedMs = 0;
        this.peakRms = 0;
        this.speechEnergyEma = 0;
      }
      if (this.elapsedListeningMs >= this.idleRestartMs) {
        return "idle_restart";
      }
      return "none";
    }

    // Пользователь уже говорит: отделяем реальное продолжение речи от пост-речевого шума/AGC и щелчков
    if (rms > speechEndThreshold) {
      if (this.silenceMs === 0) {
        this.voicedMs += safeDt;
        this.peakRms = Math.max(this.peakRms, rms);
        this.speechEnergyEma = this.speechEnergyEma * 0.8 + rms * 0.2;
        this.resumeVoiceMs = 0;
        return "voice";
      }

      this.resumeVoiceMs += safeDt;
      if (this.resumeVoiceMs >= this.resumeVoiceHoldMs) {
        this.voicedMs += this.resumeVoiceMs;
        this.peakRms = Math.max(this.peakRms, rms);
        this.speechEnergyEma = this.speechEnergyEma * 0.8 + rms * 0.2;
        this.silenceMs = 0;
        this.resumeVoiceMs = 0;
        return "voice";
      }

      this.silenceMs += safeDt;
      if (this.silenceMs >= this.silenceTimeoutMs) {
        const hasValidEnergy = this.voicedMs >= this.minVoiceMs && this.peakRms >= speechThreshold * 1.15;
        return hasValidEnergy ? "commit" : "discard";
      }
      return "none";
    }

    this.resumeVoiceMs = 0;
    this.silenceMs += safeDt;
    if (this.silenceMs >= this.silenceTimeoutMs) {
      const hasValidEnergy = this.voicedMs >= this.minVoiceMs && this.peakRms >= speechThreshold * 1.15;
      return hasValidEnergy ? "commit" : "discard";
    }

    return "none";
  }

  processBargeInTick(rms: number, dtMs: number, options?: { thresholdOverride?: number }): boolean {
    const safeDt = Math.max(1, dtMs);
    const threshold = options?.thresholdOverride ?? this.getThresholds().bargeInThreshold;
    if (rms > threshold) {
      this.bargeInHold += safeDt;
      if (this.bargeInHold >= this.bargeInHoldMs) {
        this.bargeInHold = 0;
        return true;
      }
      return false;
    }
    this.bargeInHold = Math.max(0, this.bargeInHold - safeDt * 0.5);
    return false;
  }
}

/**
 * Единые уровни громкости, фейд-ин и нормализация RMS между основным голосом,
 * фразами раздумья и поддакиваниями для ровного «живого» звучания без скачков.
 */
export const VOICE_PLAYBACK_GAIN = {
  main: 1.05,
  thinkingFillerRelative: 0.95,
  backchannelRelative: 0.76,
  fadeInSec: 0.018,
  targetRms: 0.036,
  minRmsGainTrim: 0.72,
  maxRmsGainTrim: 1.35,
} as const;

/**
 * Измеряет активный RMS аудиоклипа (без пауз тишины) для выравнивания громкости между репликами.
 */
export function measureVoiceActiveRms(samples: Float32Array, activeFloor = 0.012): number | null {
  if (samples.length === 0) return null;
  let activeSum = 0;
  let activeCount = 0;
  let totalSum = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    if (!Number.isFinite(s)) continue;
    const sq = s * s;
    totalSum += sq;
    if (Math.abs(s) >= activeFloor) {
      activeSum += sq;
      activeCount += 1;
    }
  }

  const activeRms =
    activeCount >= Math.min(64, Math.floor(samples.length * 0.05))
      ? Math.sqrt(activeSum / activeCount)
      : Math.sqrt(totalSum / samples.length);

  if (!Number.isFinite(activeRms) || activeRms <= 0.005) {
    return null;
  }
  return activeRms;
}

/**
 * Вычисляет мягкую подстройку громкости (gain trim) по активному RMS аудиоклипа,
 * чтобы короткие филлеры и поддакивания не звучали тише или громче основной речи.
 */
export function computeGainTrimForRms(
  activeRms: number | null,
  options?: { targetRms?: number; minTrim?: number; maxTrim?: number },
): number {
  if (activeRms === null || !Number.isFinite(activeRms) || activeRms <= 0.005) {
    return 1.0;
  }
  const targetRms = options?.targetRms ?? VOICE_PLAYBACK_GAIN.targetRms;
  const minTrim = options?.minTrim ?? VOICE_PLAYBACK_GAIN.minRmsGainTrim;
  const maxTrim = options?.maxTrim ?? VOICE_PLAYBACK_GAIN.maxRmsGainTrim;
  return clamp(targetRms / activeRms, minTrim, maxTrim);
}

export function computeVoiceClipGainTrim(
  samples: Float32Array,
  options?: { targetRms?: number; minTrim?: number; maxTrim?: number; activeFloor?: number },
): number {
  const activeRms = measureVoiceActiveRms(samples, options?.activeFloor ?? 0.012);
  return computeGainTrimForRms(activeRms, options);
}

/**
 * Порог активности речи для трекера поддакивания, пока VAD уже подтвердил монолог:
 * мягче стартового порога, чтобы согласные и переходы между словами не вычитались из речи.
 */
export function getBackchannelVoiceThreshold(thresholds: { noiseFloor: number; speechThreshold: number }): number {
  return Math.max(thresholds.noiseFloor * 1.6, thresholds.speechThreshold * 0.72);
}

/**
 * Находит границы реальной речи в аудиоклипе (обрезая ведущую и хвостовую MP3-тишину),
 * чтобы поддакивание стартовало мгновенно в микропаузе без паузы перед звуком.
 */
export function findVoiceClipTrimBounds(
  samples: Float32Array,
  sampleRate: number,
  options?: { startThreshold?: number; endThreshold?: number; leadPadSec?: number; tailPadSec?: number },
): { trimStartSec: number; trimDurationSec: number } {
  if (samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { trimStartSec: 0, trimDurationSec: 0 };
  }

  const totalDurationSec = samples.length / sampleRate;
  const startThreshold = options?.startThreshold ?? 0.008;
  const endThreshold = options?.endThreshold ?? 0.006;
  const leadPadSec = options?.leadPadSec ?? 0.01;
  const tailPadSec = options?.tailPadSec ?? 0.035;

  let firstIdx = -1;
  for (let i = 0; i < samples.length; i += 1) {
    if (Math.abs(samples[i]!) >= startThreshold) {
      firstIdx = i;
      break;
    }
  }

  if (firstIdx === -1) {
    return { trimStartSec: 0, trimDurationSec: totalDurationSec };
  }

  let lastIdx = firstIdx;
  for (let i = samples.length - 1; i >= firstIdx; i -= 1) {
    if (Math.abs(samples[i]!) >= endThreshold) {
      lastIdx = i;
      break;
    }
  }

  const trimStartSec = Math.max(0, firstIdx / sampleRate - leadPadSec);
  const trimEndSec = Math.min(totalDurationSec, (lastIdx + 1) / sampleRate + tailPadSec);
  const trimDurationSec = trimEndSec - trimStartSec;

  if (!Number.isFinite(trimDurationSec) || trimDurationSec < 0.12) {
    return { trimStartSec: 0, trimDurationSec: totalDurationSec };
  }

  return { trimStartSec, trimDurationSec };
}

const ELEVENLABS_MODEL_FALLBACKS: Record<string, readonly string[]> = {
  eleven_v4_turbo: ["eleven_flash_v2_5", "eleven_v3_conversational", "eleven_v3", "eleven_multilingual_v2"],
  eleven_v4: ["eleven_v3", "eleven_flash_v2_5", "eleven_multilingual_v2"],
  eleven_v3_conversational: ["eleven_flash_v2_5", "eleven_v3", "eleven_multilingual_v2"],
  eleven_v3: ["eleven_flash_v2_5", "eleven_multilingual_v2"],
  eleven_flash_v2_5: ["eleven_multilingual_v2"],
  eleven_multilingual_v2: ["eleven_flash_v2_5"],
  eleven_turbo_v2_5: ["eleven_flash_v2_5", "eleven_multilingual_v2"],
};

export function selectElevenLabsCandidateModels(
  requestedModel: string,
  prioritizeFlash = false,
  unsupportedModels?: Map<string, number>,
  unsupportedTtlMs = 30 * 60 * 1000,
): string[] {
  const baseFallbacks = ELEVENLABS_MODEL_FALLBACKS[requestedModel] ?? [
    "eleven_flash_v2_5",
    "eleven_v3_conversational",
    "eleven_v3",
    "eleven_multilingual_v2",
  ];
  const ordered = prioritizeFlash
    ? [...new Set(["eleven_flash_v2_5", requestedModel, ...baseFallbacks])]
    : [...new Set([requestedModel, ...baseFallbacks])];
  if (!unsupportedModels) return ordered;

  const now = Date.now();
  const active = ordered.filter((modelId) => {
    const failedAt = unsupportedModels.get(modelId);
    if (!failedAt) return true;
    if (now - failedAt >= unsupportedTtlMs) {
      unsupportedModels.delete(modelId);
      return true;
    }
    return false;
  });
  return active.length > 0 ? active : [ordered[ordered.length - 1] ?? "eleven_v4_turbo"];
}

function snapV3Stability(value: number): number {
  if (value < 0.25) return 0;
  if (value < 0.75) return 0.5;
  return 1;
}

export function buildElevenLabsVoiceSettings(
  modelId: string,
  input: { stability?: number; similarity?: number; style?: number; speechRate?: number; filler?: boolean },
  minimal: boolean,
) {
  const isV3Base = modelId === "eleven_v3";
  const isV4 = modelId === "eleven_v4_turbo" || modelId === "eleven_v4";
  const isFastV25 = modelId === "eleven_flash_v2_5" || modelId === "eleven_turbo_v2_5";
  const minStability = isV4 ? 0.3 : isFastV25 ? 0.48 : 0.44;
  const defaultStability = isV4 ? 0.36 : 0.52;
  const stability = clamp(Math.max(minStability, input.stability ?? defaultStability), 0, isV4 ? 0.75 : 1);
  const similarity = clamp(input.similarity ?? 0.75, 0, 1);
  // Для TTD v4 и Flash/Turbo v2.5 style = 0 даёт чистую естественную просодию без искажений согласных;
  // для Multilingual v2 ограничиваем style <= 0.25.
  const style = isV4 || isFastV25 ? 0 : clamp(input.style ?? 0.12, 0, 0.25);
  const speed = clamp(input.speechRate ?? 1.0, 0.85, 1.12);

  if (minimal) {
    return {
      stability: isV3Base ? snapV3Stability(stability) : stability,
    };
  }
  if (isV3Base) {
    return {
      stability: snapV3Stability(stability),
      similarity_boost: similarity,
      speed,
    };
  }
  return {
    stability,
    similarity_boost: similarity,
    style,
    speed,
    use_speaker_boost: true,
  };
}

export type BackchannelDecision = {
  context: BackchannelContextKind;
  segment: string;
  reason: string;
};

/**
 * Трекер живого монолога клиента для поддакивания (backchanneling).
 * Основной сигнал — смысловая завершённость фрагмента транскрипта (через `analyzeBackchannelTranscript`)
 * в сочетании с естественной паузой (140–360 мс), без срабатывания вслепую на случайных паузах дыхания
 * и без наезда поверх активной речи.
 */
export class BackchannelTracker {
  private readonly breathToleranceMs: number;
  private readonly microGapBridgeMs: number;
  private readonly minVoicedRatio: number;
  private readonly pauseTriggerMinMs: number;
  private readonly pauseTriggerMaxMs: number;
  private accumulatedSpeechMs = 0;
  private voicedMs = 0;
  private pauseMs = 0;
  private lastFiredAtMs = 0;
  private fullTranscript = "";
  private transcriptIsFinal = false;
  private lastTranscriptAtMs = 0;
  private acknowledgedWordCount = 0;

  constructor(
    options:
      | number
      | {
          breathToleranceMs?: number;
          microGapBridgeMs?: number;
          minVoicedRatio?: number;
          pauseTriggerMinMs?: number;
          pauseTriggerMaxMs?: number;
        } = 800,
  ) {
    if (typeof options === "number") {
      this.breathToleranceMs = options;
      this.microGapBridgeMs = 200;
      this.minVoicedRatio = 0.42;
      this.pauseTriggerMinMs = 180;
      this.pauseTriggerMaxMs = 340;
    } else {
      this.breathToleranceMs = options.breathToleranceMs ?? 800;
      this.microGapBridgeMs = options.microGapBridgeMs ?? 200;
      this.minVoicedRatio = options.minVoicedRatio ?? 0.42;
      this.pauseTriggerMinMs = options.pauseTriggerMinMs ?? 180;
      this.pauseTriggerMaxMs = options.pauseTriggerMaxMs ?? 340;
    }
  }

  getAccumulatedSpeechMs() {
    return this.accumulatedSpeechMs;
  }

  getLastTranscriptAtMs() {
    return this.lastTranscriptAtMs;
  }

  seedSpeech(ms: number) {
    const safeMs = Math.max(0, ms);
    if (safeMs === 0) return;
    this.accumulatedSpeechMs += safeMs;
    this.voicedMs += safeMs;
    this.pauseMs = 0;
  }

  updateTranscript(input: { text: string; isFinal?: boolean; nowMs: number }) {
    const clean = input.text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length < this.acknowledgedWordCount) {
      this.acknowledgedWordCount = Math.max(0, words.length - 1);
    }
    if (clean !== this.fullTranscript) {
      this.fullTranscript = clean;
      this.lastTranscriptAtMs = input.nowMs;
    }
    this.transcriptIsFinal = Boolean(input.isFinal);
  }

  getTranscriptWordCount(): number {
    if (!this.fullTranscript) return 0;
    return this.fullTranscript.split(/\s+/).filter(Boolean).length;
  }

  getUnacknowledgedSegment(): string {
    if (!this.fullTranscript) return "";
    const words = this.fullTranscript.split(/\s+/).filter(Boolean);
    if (this.acknowledgedWordCount >= words.length) return "";
    return words.slice(this.acknowledgedWordCount).join(" ").trim();
  }

  evaluate(input: {
    isVoiceActive: boolean;
    dtMs: number;
    nowMs: number;
    silenceTimeoutMs: number;
    triggerMs: number;
    cooldownMs: number;
    ready?: boolean;
    preferMicroPause?: boolean;
  }): BackchannelDecision | null {
    const safeDt = Math.max(0, input.dtMs);
    if (input.isVoiceActive) {
      if (this.accumulatedSpeechMs > 0 && this.pauseMs > 0 && this.pauseMs <= this.microGapBridgeMs) {
        this.accumulatedSpeechMs += this.pauseMs;
      }
      this.accumulatedSpeechMs += safeDt;
      this.voicedMs += safeDt;
      this.pauseMs = 0;
      return null;
    }

    this.pauseMs += safeDt;
    const resetPauseMs = Math.max(this.breathToleranceMs, input.silenceTimeoutMs);
    if (this.pauseMs > resetPauseMs) {
      this.accumulatedSpeechMs = 0;
      this.voicedMs = 0;
      this.fullTranscript = "";
      this.transcriptIsFinal = false;
      this.lastTranscriptAtMs = 0;
      this.acknowledgedWordCount = 0;
      return null;
    }

    const effectiveMinPauseMs = input.preferMicroPause ? 130 : this.pauseTriggerMinMs;
    const effectiveMaxPauseMs = Math.min(
      this.pauseTriggerMaxMs,
      Math.max(effectiveMinPauseMs + 40, input.silenceTimeoutMs - 140),
    );
    if (this.pauseMs < effectiveMinPauseMs || this.pauseMs > effectiveMaxPauseMs) {
      return null;
    }

    const segment = this.getUnacknowledgedSegment();
    const analysis = analyzeBackchannelTranscript(segment, { isFinal: this.transcriptIsFinal });
    if (!analysis.ready) {
      return null;
    }

    const effectiveTriggerMs =
      analysis.reason === "complete_punctuation" || analysis.reason === "complete_final"
        ? Math.round(input.triggerMs * 0.75)
        : input.triggerMs;

    if (this.accumulatedSpeechMs < effectiveTriggerMs) {
      return null;
    }
    if (this.voicedMs < effectiveTriggerMs * this.minVoicedRatio) {
      return null;
    }
    if (input.ready === false) {
      return null;
    }
    if (this.lastFiredAtMs > 0 && input.nowMs - this.lastFiredAtMs < input.cooldownMs) {
      return null;
    }

    this.lastFiredAtMs = input.nowMs;
    this.accumulatedSpeechMs = 0;
    this.voicedMs = 0;
    this.acknowledgedWordCount = this.getTranscriptWordCount();
    this.transcriptIsFinal = false;
    return {
      context: analysis.context,
      segment: analysis.segment,
      reason: analysis.reason,
    };
  }

  update(input: {
    isVoiceActive: boolean;
    dtMs: number;
    nowMs: number;
    silenceTimeoutMs: number;
    triggerMs: number;
    cooldownMs: number;
    ready?: boolean;
  }): boolean {
    return this.evaluate(input) !== null;
  }

  resetTurn() {
    this.accumulatedSpeechMs = 0;
    this.voicedMs = 0;
    this.pauseMs = 0;
    this.fullTranscript = "";
    this.transcriptIsFinal = false;
    this.lastTranscriptAtMs = 0;
    this.acknowledgedWordCount = 0;
  }

  resetAll() {
    this.resetTurn();
    this.lastFiredAtMs = 0;
  }
}

/**
 * Упорядоченная очередь воспроизведения аудио-чанков с эпохами, прерыванием
 * и гарантированным сбросом состояния при любых ошибках/блокировках.
 */
export class AudioPlaybackQueue<TClip> {
  private queue: Array<Promise<TClip | null>> = [];
  private playing = false;
  private speaking = false;
  private epoch = 0;
  private activePlaybackAbort: AbortController | null = null;
  private readonly playClip: (clip: TClip, signal: AbortSignal) => Promise<void>;
  private readonly disposeClip: (clip: TClip) => void;
  private readonly onSpeakingChange: (speaking: boolean) => void;
  private readonly onFirstClipStarted?: () => void;

  constructor(options: {
    playClip: (clip: TClip, signal: AbortSignal) => Promise<void>;
    disposeClip: (clip: TClip) => void;
    onSpeakingChange: (speaking: boolean) => void;
    onFirstClipStarted?: () => void;
  }) {
    this.playClip = options.playClip;
    this.disposeClip = options.disposeClip;
    this.onSpeakingChange = options.onSpeakingChange;
    this.onFirstClipStarted = options.onFirstClipStarted;
  }

  getEpoch() {
    return this.epoch;
  }

  isPlaying() {
    return this.playing;
  }

  isSpeaking() {
    return this.speaking;
  }

  pendingCount() {
    return this.queue.length;
  }

  enqueue(clipPromise: Promise<TClip | null>) {
    this.queue.push(clipPromise);
    void this.drain();
  }

  stop() {
    this.epoch += 1;
    this.activePlaybackAbort?.abort();
    this.activePlaybackAbort = null;

    const remaining = this.queue;
    this.queue = [];
    for (const item of remaining) {
      void item
        .then((clip) => {
          if (clip !== null) this.disposeClip(clip);
        })
        .catch(() => undefined);
    }

    this.playing = false;
    if (this.speaking) {
      this.speaking = false;
      this.onSpeakingChange(false);
    }
  }

  private async drain() {
    if (this.playing) return;
    this.playing = true;
    const currentEpoch = this.epoch;
    let firstStartedInDrain = false;

    try {
      while (this.queue.length > 0) {
        const nextPromise = this.queue.shift()!;
        let clip: TClip | null = null;
        try {
          clip = await nextPromise;
        } catch {
          clip = null;
        }

        if (currentEpoch !== this.epoch) {
          if (clip !== null) this.disposeClip(clip);
          return;
        }
        if (clip === null) continue;

        if (!this.speaking) {
          this.speaking = true;
          this.onSpeakingChange(true);
        }
        if (!firstStartedInDrain) {
          firstStartedInDrain = true;
          this.onFirstClipStarted?.();
        }

        const clipAbort = new AbortController();
        this.activePlaybackAbort = clipAbort;
        try {
          await this.playClip(clip, clipAbort.signal);
        } catch {
          // Ошибка воспроизведения одного чанка не должна вешать очередь
        } finally {
          if (this.activePlaybackAbort === clipAbort) {
            this.activePlaybackAbort = null;
          }
          this.disposeClip(clip);
        }

        if (currentEpoch !== this.epoch) return;
      }
    } finally {
      if (currentEpoch === this.epoch) {
        this.playing = false;
        if (this.speaking) {
          this.speaking = false;
          this.onSpeakingChange(false);
        }
      }
    }
  }
}

/**
 * Контролирует частоту филлеров раздумья: ~45% на медленных ходах и обязательный кулдаун,
 * чтобы агент никогда не вставлял «Секунду...» подряд на каждом ходе.
 */
export class ThinkingFillerGate {
  private readonly probability: number;
  private readonly cooldownTurns: number;
  private readonly cooldownMs: number;
  private readonly random: () => number;

  private turnIndex = 0;
  private lastFiredTurnIndex = -100;
  private lastFiredAtMs = 0;

  constructor(options?: {
    probability?: number;
    cooldownTurns?: number;
    cooldownMs?: number;
    random?: () => number;
  }) {
    this.probability = clamp(options?.probability ?? 0.45, 0, 1);
    this.cooldownTurns = Math.max(0, Math.round(options?.cooldownTurns ?? 1));
    this.cooldownMs = Math.max(0, options?.cooldownMs ?? 12_000);
    this.random = options?.random ?? Math.random;
  }

  beginTurn(nowMs: number): boolean {
    this.turnIndex += 1;
    if (this.turnIndex - this.lastFiredTurnIndex <= this.cooldownTurns) {
      return false;
    }
    if (this.lastFiredAtMs > 0 && nowMs - this.lastFiredAtMs < this.cooldownMs) {
      return false;
    }
    return this.random() < this.probability;
  }

  markFired(nowMs: number) {
    this.lastFiredTurnIndex = this.turnIndex;
    this.lastFiredAtMs = nowMs;
  }

  reset() {
    this.turnIndex = 0;
    this.lastFiredTurnIndex = -100;
    this.lastFiredAtMs = 0;
  }
}

export function validateVoiceAudioBlobMeta(meta: {
  byteLength: number;
  contentType?: string;
  durationSec?: number | null;
}): boolean {
  if (!Number.isFinite(meta.byteLength) || meta.byteLength < 1500) {
    return false;
  }
  const mime = (meta.contentType ?? "").trim().toLowerCase();
  if (mime && !mime.startsWith("audio/") && mime !== "application/octet-stream") {
    return false;
  }
  if (typeof meta.durationSec === "number") {
    if (!Number.isFinite(meta.durationSec) || meta.durationSec < 0.14 || meta.durationSec > 4.0) {
      return false;
    }
  }
  return true;
}

/**
 * Буфер склейки прерванного длинного монолога пользователя: если клиент договорил продолжение фразы,
 * пока прошлый кусок ещё распознавался или ждал ответа в thinking, части объединяются в один запрос без потери контекста.
 */
export class UtteranceContinuationBuffer {
  private pendingTexts: string[] = [];
  private pendingSttPromises: Array<Promise<string>> = [];

  stashPendingText(text: string) {
    const clean = text.trim();
    if (clean) this.pendingTexts.push(clean);
  }

  stashPendingStt(promise: Promise<string> | null) {
    if (promise) this.pendingSttPromises.push(promise);
  }

  hasPending() {
    return this.pendingTexts.length > 0 || this.pendingSttPromises.length > 0;
  }

  async consumeMerged(currentText: string, maxWaitMs = 3500): Promise<string> {
    const texts = [...this.pendingTexts];
    const promises = [...this.pendingSttPromises];
    this.pendingTexts = [];
    this.pendingSttPromises = [];

    if (promises.length > 0) {
      const resolved = await Promise.race([
        Promise.all(promises.map((item) => item.catch(() => ""))),
        new Promise<string[]>((resolve) => setTimeout(() => resolve([]), maxWaitMs)),
      ]);
      for (const item of resolved) {
        const clean = item.trim();
        if (clean) texts.push(clean);
      }
    }

    const tail = currentText.trim();
    if (tail) texts.push(tail);
    return texts.join(" ").replace(/\s{2,}/g, " ").trim();
  }

  clear() {
    this.pendingTexts = [];
    this.pendingSttPromises = [];
  }
}

/**
 * Координатор жизненного цикла голосового хода:
 * гарантирует отмену всех активных fetch/audio при barge-in и возврат из thinking при любых сбоях.
 */
export class VoiceTurnCoordinator {
  private status: VoiceEngineStatus = "idle";
  private readonly onStatusChange?: (status: VoiceEngineStatus) => void;

  private sttAbort: AbortController | null = null;
  private chatAbort: AbortController | null = null;
  private ttsAbort: AbortController | null = null;
  private fillerAbort: AbortController | null = null;
  private activeTurnId = 0;

  constructor(onStatusChange?: (status: VoiceEngineStatus) => void) {
    this.onStatusChange = onStatusChange;
  }

  getStatus() {
    return this.status;
  }

  setStatus(next: VoiceEngineStatus) {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  getTtsSignal(): AbortSignal {
    if (!this.ttsAbort || this.ttsAbort.signal.aborted) {
      this.ttsAbort = new AbortController();
    }
    return this.ttsAbort.signal;
  }

  registerFillerAbort(controller: AbortController | null) {
    if (this.fillerAbort && this.fillerAbort !== controller) {
      this.fillerAbort.abort();
    }
    this.fillerAbort = controller;
  }

  abortAllInFlight(options?: { keepSttAlive?: boolean }) {
    this.activeTurnId += 1;
    if (options?.keepSttAlive) {
      this.sttAbort = null;
    } else {
      this.sttAbort?.abort();
      this.sttAbort = null;
    }
    this.chatAbort?.abort();
    this.chatAbort = null;
    this.ttsAbort?.abort();
    this.ttsAbort = null;
    this.fillerAbort?.abort();
    this.fillerAbort = null;
  }

  interrupt(options: { stopPlayback: () => void; resumeListening: boolean; keepSttAlive?: boolean }) {
    this.abortAllInFlight({ keepSttAlive: options.keepSttAlive });
    options.stopPlayback();
    this.setStatus(options.resumeListening ? "listening" : "idle");
  }

  async runVoicePipeline<TClip>(input: {
    hasMic: () => boolean;
    recognize: (signal: AbortSignal) => Promise<string>;
    streamChatAndSynthesize: (
      recognizedText: string,
      controllers: { chatSignal: AbortSignal; getTtsSignal: () => AbortSignal },
    ) => Promise<void>;
    queue: AudioPlaybackQueue<TClip>;
    onError: (message: string) => void;
    sttTimeoutMs?: number;
  }) {
    const turnId = ++this.activeTurnId;
    this.setStatus("thinking");

    const sttLinked = linkAbortSignal(undefined, input.sttTimeoutMs ?? VOICE_TIMEOUTS_MS.stt);
    this.sttAbort = sttLinked.controller;

    let recognized = "";
    try {
      recognized = (await input.recognize(sttLinked.signal)).trim();
    } catch (error) {
      if (turnId !== this.activeTurnId) return;
      if (sttLinked.isTimedOut()) {
        input.onError("Распознавание речи заняло слишком много времени. Попробуйте ещё раз.");
      } else if (!sttLinked.signal.aborted) {
        input.onError(error instanceof Error ? error.message : "Не удалось распознать речь.");
      }
      this.setStatus(input.hasMic() ? "listening" : "idle");
      return;
    } finally {
      sttLinked.cleanup();
      if (this.sttAbort === sttLinked.controller) this.sttAbort = null;
    }

    if (turnId !== this.activeTurnId || !recognized || !input.hasMic()) {
      if (turnId === this.activeTurnId) {
        this.setStatus(input.hasMic() ? "listening" : "idle");
      }
      return;
    }

    await this.runChatOnlyPipeline({
      turnId,
      hasMic: input.hasMic,
      streamChatAndSynthesize: (controllers) => input.streamChatAndSynthesize(recognized, controllers),
      queue: input.queue,
      onError: input.onError,
    });
  }

  async runChatOnlyPipeline<TClip>(input: {
    turnId?: number;
    hasMic: () => boolean;
    streamChatAndSynthesize: (controllers: { chatSignal: AbortSignal; getTtsSignal: () => AbortSignal }) => Promise<void>;
    queue: AudioPlaybackQueue<TClip>;
    isExternalSpeaking?: () => boolean;
    onError: (message: string) => void;
  }) {
    const turnId = input.turnId ?? ++this.activeTurnId;
    this.setStatus("thinking");

    const chatAbort = new AbortController();
    this.chatAbort = chatAbort;

    try {
      await input.streamChatAndSynthesize({
        chatSignal: chatAbort.signal,
        getTtsSignal: () => this.getTtsSignal(),
      });
    } catch (error) {
      if (turnId === this.activeTurnId && !chatAbort.signal.aborted) {
        input.onError(error instanceof Error ? error.message : "Ошибка соединения с агентом.");
      }
    } finally {
      if (this.chatAbort === chatAbort) this.chatAbort = null;
      this.fillerAbort?.abort();
      this.fillerAbort = null;
      if (turnId === this.activeTurnId) {
        const externalSpeaking = input.isExternalSpeaking?.() ?? false;
        if (externalSpeaking || input.queue.isSpeaking() || input.queue.isPlaying() || input.queue.pendingCount() > 0) {
          this.setStatus("speaking");
        } else {
          this.setStatus(input.hasMic() ? "listening" : "idle");
        }
      }
    }
  }
}
