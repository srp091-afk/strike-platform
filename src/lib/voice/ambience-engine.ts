import type { VoiceAmbiencePreset } from "@/lib/voice/types";

export const VOICE_AMBIENCE_URLS: Readonly<Record<Exclude<VoiceAmbiencePreset, "none">, string>> = {
  room_tone: "/assets/voice-ambience/room-tone.mp3",
  quiet_office: "/assets/voice-ambience/quiet-office.mp3",
  sales_floor: "/assets/voice-ambience/sales-floor.mp3",
  reception: "/assets/voice-ambience/reception.mp3",
  cozy_studio: "/assets/voice-ambience/cozy-studio.mp3",
};

export const VOICE_FOLEY_URLS = {
  keys: [
    "/assets/voice-ambience/key-1.mp3",
    "/assets/voice-ambience/key-2.mp3",
    "/assets/voice-ambience/key-3.mp3",
    "/assets/voice-ambience/key-4.mp3",
    "/assets/voice-ambience/key-5.mp3",
    "/assets/voice-ambience/key-6.mp3",
  ] as const,
  click: "/assets/voice-ambience/click.mp3",
  connect: "/assets/voice-ambience/connect.mp3",
} as const;

export const MAX_AMBIENCE_GAIN = 0.22;
export const AMBIENCE_DUCK_FACTOR = 0.72;
export const AMBIENCE_PREVIEW_FALLBACK_DURATION_SEC = 16;
export const AMBIENCE_PREVIEW_GAIN_MULTIPLIER = 2.4;

export type AmbiencePreviewStatus = "idle" | "loading" | "playing" | "error";

export type AmbiencePreviewProgress = {
  ratio: number;
  percent: number;
  elapsedSec: number;
  durationSec: number;
  completed: boolean;
};

export type StartAmbienceResult =
  | { ok: true; durationSec: number; preset: Exclude<VoiceAmbiencePreset, "none"> }
  | { ok: false; reason: "none" | "no_context" | "suspended" | "load_failed" | "cancelled" };

/**
 * Рассчитывает прогресс проигрывания фонового превью (0..1 / 0..100%).
 * При `loop: false` завершает цикл на границе длительности; при `loop: true` зацикливает внутри трека.
 */
export function computeAmbiencePreviewProgress(input: {
  elapsedSec: number;
  durationSec: number;
  loop?: boolean;
}): AmbiencePreviewProgress {
  const safeDuration =
    Number.isFinite(input.durationSec) && input.durationSec > 0
      ? input.durationSec
      : AMBIENCE_PREVIEW_FALLBACK_DURATION_SEC;
  const rawElapsed = Number.isFinite(input.elapsedSec) ? Math.max(0, input.elapsedSec) : 0;

  if (input.loop) {
    const wrapped = rawElapsed % safeDuration;
    const ratio = Math.min(1, Math.max(0, wrapped / safeDuration));
    return {
      ratio,
      percent: Math.round(ratio * 100),
      elapsedSec: wrapped,
      durationSec: safeDuration,
      completed: false,
    };
  }

  const clampedElapsed = Math.min(safeDuration, rawElapsed);
  const ratio = Math.min(1, Math.max(0, clampedElapsed / safeDuration));
  return {
    ratio,
    percent: Math.round(ratio * 100),
    elapsedSec: clampedElapsed,
    durationSec: safeDuration,
    completed: rawElapsed >= safeDuration,
  };
}

/** Рассчитывает `strokeDasharray` и `strokeDashoffset` для компактного кругового SVG-индикатора (0..1). */
export function computeCircularProgressRing(
  ratio: number,
  radius = 9,
): { circumference: number; dashOffset: number } {
  const safeRatio = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 9;
  const circumference = Number((2 * Math.PI * safeRadius).toFixed(4));
  const dashOffset = Number((circumference * (1 - safeRatio)).toFixed(4));
  return { circumference, dashOffset };
}

/** Возвращает состояние, подпись и подсказку кнопки «Прослушать фон» для всех кейсов UX. */
export function resolveAmbiencePreviewButtonState(input: {
  preset: VoiceAmbiencePreset;
  status: AmbiencePreviewStatus;
  volumePercent: number;
}): { disabled: boolean; label: string; hint: string | null } {
  if (input.preset === "none") {
    return {
      disabled: true,
      label: "Прослушать фон",
      hint: "Выберите фоновую сцену ниже, чтобы прослушать её звучание",
    };
  }

  const volumeHint =
    input.volumePercent <= 0
      ? "Громкость на 0% — передвиньте ползунок правее, чтобы услышать фон"
      : null;

  if (input.status === "loading") {
    return { disabled: true, label: "Загрузка…", hint: null };
  }
  if (input.status === "playing") {
    return { disabled: false, label: "Остановить", hint: volumeHint };
  }
  return { disabled: false, label: "Прослушать фон", hint: volumeHint };
}

export const FOLEY_TIMINGS = {
  thinkingTypingDelayMs: 900,
  thinkingTypingMinDurMs: 1000,
  thinkingTypingMaxDurMs: 1550,
  notesMinSpeechMs: 3800,
  notesCooldownMs: 18000,
  notesBackchannelGuardMs: 2500,
  actionClickCooldownMs: 2000,
  regularClickInitialMinMs: 2800,
  regularClickInitialMaxMs: 6200,
  regularClickMinDelayMs: 3600,
  regularClickMaxDelayMs: 9800,
  regularClickSpeakingDeferMinMs: 1200,
  regularClickSpeakingDeferMaxMs: 2200,
  regularClickDoubleGapMinMs: 140,
  regularClickDoubleGapMaxMs: 250,
  regularClickDoubleChance: 0.24,
} as const;

/**
 * Рассчитывает неравномерный, живой интервал до следующего мягкого клика.
 * Исключает «метрономность» за счёт минимального разброса от предыдущего интервала.
 */
export function computeNextRegularClickDelayMs(options?: {
  previousDelayMs?: number | null;
  isInitial?: boolean;
  rng?: () => number;
}): number {
  const rng = options?.rng ?? Math.random;
  const minMs = options?.isInitial ? FOLEY_TIMINGS.regularClickInitialMinMs : FOLEY_TIMINGS.regularClickMinDelayMs;
  const maxMs = options?.isInitial ? FOLEY_TIMINGS.regularClickInitialMaxMs : FOLEY_TIMINGS.regularClickMaxDelayMs;
  const span = maxMs - minMs;
  let candidate = minMs + Math.round(rng() * span);

  const prev = options?.previousDelayMs;
  if (typeof prev === "number" && Number.isFinite(prev) && Math.abs(candidate - prev) < 1100) {
    const mid = minMs + span / 2;
    candidate = prev >= mid
      ? minMs + Math.round(rng() * Math.max(400, span * 0.42))
      : maxMs - Math.round(rng() * Math.max(400, span * 0.42));
  }

  return Math.max(minMs, Math.min(maxMs, candidate));
}

export function shouldPlayDoubleRegularClick(rng: () => number = Math.random): boolean {
  return rng() < FOLEY_TIMINGS.regularClickDoubleChance;
}

/**
 * Безопасная перцептуальная кривая громкости атмосферы:
 * потолок 0.22 на 100%, мягкий деликатный уровень ~0.034 на 25% по умолчанию,
 * плюс автоматический дакинг (на ~28% тише), когда агент говорит.
 */
export function computeAmbienceGain(volumePercent: number, ducked = false): number {
  const safe = Number.isFinite(volumePercent) ? Math.min(100, Math.max(0, volumePercent)) : 25;
  if (safe <= 0) return 0;
  const curved = MAX_AMBIENCE_GAIN * Math.pow(safe / 100, 1.35);
  return Number((ducked ? curved * AMBIENCE_DUCK_FACTOR : curved).toFixed(5));
}

export type TypingBurstMode = "thinking" | "notes";

export type TypingKeyStep = {
  delayMs: number;
  keyIndex: number;
  playbackRate: number;
  gain: number;
};

/**
 * Генерирует живой, немеханический ритм нажатий клавиатуры:
 * - "thinking": ровный деловой темп поиска ответа (1.0–1.5 сек);
 * - "notes": редкие, приглушённые и неторопливые пометки во время речи клиента.
 */
export function buildTypingBurstPlan(
  keyCount: number,
  modeOrRng: TypingBurstMode | (() => number) = "thinking",
  maybeRng?: () => number,
): TypingKeyStep[] {
  const mode: TypingBurstMode = typeof modeOrRng === "function" ? "thinking" : modeOrRng;
  const rng: () => number = typeof modeOrRng === "function" ? modeOrRng : (maybeRng ?? Math.random);
  const safeCount = Math.max(1, Math.min(20, Math.round(keyCount)));
  const plan: TypingKeyStep[] = [];
  let cursorMs = 0;
  let lastKey = -1;

  for (let i = 0; i < safeCount; i += 1) {
    if (i > 0) {
      if (mode === "notes") {
        const isPause = i % 2 === 0 && rng() < 0.45;
        const step = isPause ? 260 + rng() * 100 : 145 + rng() * 130;
        cursorMs += Math.round(step);
      } else {
        const isWordGap = i % 5 === 0 && rng() < 0.55;
        const step = isWordGap ? 135 + rng() * 50 : 68 + rng() * 44;
        cursorMs += Math.round(step);
      }
    }

    let keyIndex = Math.floor(rng() * VOICE_FOLEY_URLS.keys.length);
    if (keyIndex === lastKey) {
      keyIndex = (keyIndex + 1 + Math.floor(rng() * 4)) % VOICE_FOLEY_URLS.keys.length;
    }
    lastKey = keyIndex;

    const playbackRate =
      mode === "notes"
        ? Number((0.9 + rng() * 0.12).toFixed(3))
        : Number((0.95 + rng() * 0.12).toFixed(3));
    const gain =
      mode === "notes"
        ? Number((0.5 + rng() * 0.24).toFixed(3))
        : Number((0.78 + rng() * 0.22).toFixed(3));
    plan.push({ delayMs: cursorMs, keyIndex, playbackRate, gain });
  }

  return plan;
}

/**
 * Чистый анти-спам планировщик событийных звуков присутствия (Foley).
 * Жёстко разводит заметки во время речи клиента и печать в паузе ожидания ответа,
 * гарантируя отсутствие наложений на речь ассистента и поддакивания.
 */
export class FoleyScheduler {
  private thinkingFiredForTurn = false;
  private speechStartedForTurn = false;
  private lastNotesAtMs = 0;
  private lastActionClickAtMs = 0;
  private callConnectFired = false;

  resetSession() {
    this.thinkingFiredForTurn = false;
    this.speechStartedForTurn = false;
    this.lastNotesAtMs = 0;
    this.lastActionClickAtMs = 0;
    this.callConnectFired = false;
  }

  beginTurn() {
    this.thinkingFiredForTurn = false;
    this.speechStartedForTurn = false;
  }

  markSpeechStarted() {
    this.speechStartedForTurn = true;
  }

  canFireThinkingTyping(input: {
    enabled: boolean;
    elapsedWaitMs: number;
    isAssistantSpeaking?: boolean;
    isUserSpeaking?: boolean;
    awaitingResponse?: boolean;
  }): boolean {
    if (!input.enabled) return false;
    if (input.isAssistantSpeaking === true) return false;
    if (input.isUserSpeaking === true) return false;
    if (input.awaitingResponse === false) return false;
    if (this.thinkingFiredForTurn || this.speechStartedForTurn) return false;
    if (input.elapsedWaitMs < FOLEY_TIMINGS.thinkingTypingDelayMs - 50) return false;
    this.thinkingFiredForTurn = true;
    return true;
  }

  canFireUserSpeechNotes(input: {
    enabled: boolean;
    isUserSpeaking?: boolean;
    isAssistantSpeaking?: boolean;
    isAssistantReplying?: boolean;
    speechMs: number;
    nowMs: number;
    lastBackchannelAtMs: number;
    backchannelPlaying: boolean;
  }): boolean {
    if (!input.enabled) return false;
    if (input.isUserSpeaking === false) return false;
    if (input.isAssistantSpeaking === true || input.isAssistantReplying === true) return false;
    if (input.speechMs < FOLEY_TIMINGS.notesMinSpeechMs) return false;
    if (input.backchannelPlaying) return false;
    if (input.lastBackchannelAtMs > 0 && input.nowMs - input.lastBackchannelAtMs < FOLEY_TIMINGS.notesBackchannelGuardMs) {
      return false;
    }
    if (this.lastNotesAtMs > 0 && input.nowMs - this.lastNotesAtMs < FOLEY_TIMINGS.notesCooldownMs) {
      return false;
    }
    this.lastNotesAtMs = input.nowMs;
    return true;
  }

  canFireActionClick(input: { enabled: boolean; nowMs: number }): boolean {
    if (!input.enabled) return false;
    if (this.lastActionClickAtMs > 0 && input.nowMs - this.lastActionClickAtMs < FOLEY_TIMINGS.actionClickCooldownMs) {
      return false;
    }
    this.lastActionClickAtMs = input.nowMs;
    return true;
  }

  canFireCallConnect(input: { enabled: boolean }): boolean {
    if (!input.enabled || this.callConnectFired) return false;
    this.callConnectFired = true;
    return true;
  }
}

const decodedBufferCache = new Map<string, AudioBuffer>();
const pendingDecodeMap = new Map<string, Promise<AudioBuffer | null>>();

async function loadAudioBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  const cached = decodedBufferCache.get(url);
  if (cached) return cached;

  const inflight = pendingDecodeMap.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) return null;
      const arr = await response.arrayBuffer();
      const buffer = await ctx.decodeAudioData(arr.slice(0));
      decodedBufferCache.set(url, buffer);
      return buffer;
    } catch {
      return null;
    } finally {
      pendingDecodeMap.delete(url);
    }
  })();

  pendingDecodeMap.set(url, promise);
  return promise;
}

/**
 * Клиентский Web Audio микшер атмосферы помещения (Ambience) и событийных звуков (Foley).
 * Подключается к существующему `masterOutGain` или `ctx.destination`, чтобы кнопка звука
 * виджета мгновенно управляла всеми слоями присутствия.
 */
export class VoiceAmbienceEngine {
  private readonly getContext: () => AudioContext | null;
  private readonly getDestination: (ctx: AudioContext) => AudioNode;

  private currentPreset: VoiceAmbiencePreset = "none";
  private volumePercent = 25;
  private ducked = false;
  private ambienceLoop = true;
  private ambienceGainMultiplier = 1;
  private ambienceStartedAtCtxSec = 0;
  private loopSource: AudioBufferSourceNode | null = null;
  private loopGain: GainNode | null = null;
  private ambienceEpoch = 0;

  private thinkingGain: GainNode | null = null;
  private thinkingTimers: Array<ReturnType<typeof setTimeout>> = [];
  private thinkingEpoch = 0;
  private notesGain: GainNode | null = null;
  private notesTimers: Array<ReturnType<typeof setTimeout>> = [];
  private notesEpoch = 0;

  private regularClicksActive = false;
  private regularClickTimer: ReturnType<typeof setTimeout> | null = null;
  private regularClickFollowupTimer: ReturnType<typeof setTimeout> | null = null;
  private regularClickEpoch = 0;
  private lastRegularClickDelayMs: number | null = null;
  private regularClickDeferCount = 0;

  constructor(options: {
    getContext: () => AudioContext | null;
    getDestination?: (ctx: AudioContext) => AudioNode;
  }) {
    this.getContext = options.getContext;
    this.getDestination = options.getDestination ?? ((ctx) => ctx.destination);
  }

  private computeScaledAmbienceGain(volumePercent: number, ducked: boolean): number {
    return Math.min(0.75, computeAmbienceGain(volumePercent, ducked) * this.ambienceGainMultiplier);
  }

  getAmbienceElapsedSec(): number | null {
    const ctx = this.getContext();
    if (!ctx || !this.loopSource) return null;
    return Math.max(0, ctx.currentTime - this.ambienceStartedAtCtxSec);
  }

  async startAmbience(
    preset: VoiceAmbiencePreset,
    volumePercent: number,
    options?: { loop?: boolean; gainMultiplier?: number; onEnded?: () => void },
  ): Promise<StartAmbienceResult> {
    this.currentPreset = preset;
    this.volumePercent = volumePercent;
    this.ambienceLoop = options?.loop ?? true;
    this.ambienceGainMultiplier = options?.gainMultiplier ?? 1;

    if (preset === "none") {
      this.stopAmbience(250);
      return { ok: false, reason: "none" };
    }

    const ctx = this.getContext();
    if (!ctx) {
      this.currentPreset = "none";
      return { ok: false, reason: "no_context" };
    }

    const epoch = ++this.ambienceEpoch;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // обработаем состояние ниже
      }
      if (epoch !== this.ambienceEpoch || this.currentPreset !== preset) {
        return { ok: false, reason: "cancelled" };
      }
      if (ctx.state === "suspended") {
        this.currentPreset = "none";
        return { ok: false, reason: "suspended" };
      }
    }

    const url = VOICE_AMBIENCE_URLS[preset];
    const buffer = await loadAudioBuffer(ctx, url);
    if (epoch !== this.ambienceEpoch || this.currentPreset !== preset) {
      return { ok: false, reason: "cancelled" };
    }
    if (!buffer) {
      this.currentPreset = "none";
      return { ok: false, reason: "load_failed" };
    }

    this.teardownLoopNodes(180);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = this.ambienceLoop;

    const gain = ctx.createGain();
    const targetGain = this.computeScaledAmbienceGain(this.volumePercent, this.ducked);
    const now = ctx.currentTime;
    try {
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(targetGain, now + 0.32);
    } catch {
      gain.gain.value = targetGain;
    }

    if (!this.ambienceLoop) {
      source.onended = () => {
        if (epoch === this.ambienceEpoch && this.loopSource === source) {
          this.loopSource = null;
          this.loopGain = null;
          this.currentPreset = "none";
          options?.onEnded?.();
        }
      };
    }

    source.connect(gain);
    gain.connect(this.getDestination(ctx));
    source.start(now);

    this.ambienceStartedAtCtxSec = now;
    this.loopSource = source;
    this.loopGain = gain;
    return { ok: true, durationSec: buffer.duration, preset };
  }

  updateAmbience(preset: VoiceAmbiencePreset, volumePercent: number): void {
    const presetChanged = preset !== this.currentPreset;
    this.volumePercent = volumePercent;
    if (presetChanged) {
      void this.startAmbience(preset, volumePercent, {
        loop: this.ambienceLoop,
        gainMultiplier: this.ambienceGainMultiplier,
      });
      return;
    }
    const ctx = this.getContext();
    if (!ctx || !this.loopGain) return;
    const targetGain = this.computeScaledAmbienceGain(volumePercent, this.ducked);
    const now = ctx.currentTime;
    try {
      this.loopGain.gain.cancelScheduledValues(now);
      this.loopGain.gain.setValueAtTime(this.loopGain.gain.value, now);
      this.loopGain.gain.linearRampToValueAtTime(targetGain, now + 0.14);
    } catch {
      this.loopGain.gain.value = targetGain;
    }
  }

  setDucked(ducked: boolean): void {
    if (this.ducked === ducked) return;
    this.ducked = ducked;
    const ctx = this.getContext();
    if (!ctx || !this.loopGain) return;
    const targetGain = this.computeScaledAmbienceGain(this.volumePercent, ducked);
    const now = ctx.currentTime;
    try {
      this.loopGain.gain.cancelScheduledValues(now);
      this.loopGain.gain.setValueAtTime(this.loopGain.gain.value, now);
      this.loopGain.gain.linearRampToValueAtTime(targetGain, now + (ducked ? 0.22 : 0.36));
    } catch {
      this.loopGain.gain.value = targetGain;
    }
  }

  stopAmbience(fadeMs = 450): void {
    this.ambienceEpoch += 1;
    this.currentPreset = "none";
    this.teardownLoopNodes(fadeMs);
  }

  private teardownLoopNodes(fadeMs: number) {
    const prevSource = this.loopSource;
    const prevGain = this.loopGain;
    this.loopSource = null;
    this.loopGain = null;
    if (!prevSource || !prevGain) return;

    const ctx = this.getContext();
    if (!ctx) {
      try {
        prevSource.stop();
        prevSource.disconnect();
      } catch {
        // ignore
      }
      return;
    }

    const fadeSec = Math.max(0.05, fadeMs / 1000);
    const now = ctx.currentTime;
    try {
      prevGain.gain.cancelScheduledValues(now);
      prevGain.gain.setValueAtTime(Math.max(0.0001, prevGain.gain.value), now);
      prevGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      prevSource.stop(now + fadeSec + 0.04);
    } catch {
      try {
        prevSource.stop();
      } catch {
        // ignore
      }
    }
  }

  /** Деловой ровный набор на клавиатуре (1.0–1.5 сек) строго в паузе ожидания ответа, мгновенно гаснет при старте речи. */
  async playThinkingTypingBurst(): Promise<void> {
    this.cancelThinkingTyping(60);
    const epoch = ++this.thinkingEpoch;
    const ctx = this.getContext();
    if (!ctx) return;

    const buffers = await Promise.all(VOICE_FOLEY_URLS.keys.map((url) => loadAudioBuffer(ctx, url)));
    if (epoch !== this.thinkingEpoch) return;
    const availableKeys = buffers.filter((b): b is AudioBuffer => Boolean(b));
    if (availableKeys.length === 0) return;

    const bus = ctx.createGain();
    bus.gain.value = 0.21;
    bus.connect(this.getDestination(ctx));
    this.thinkingGain = bus;

    const keyCount = 10 + Math.floor(Math.random() * 4);
    const plan = buildTypingBurstPlan(keyCount, "thinking");
    const lastDelay = plan[plan.length - 1]?.delayMs ?? 0;

    for (const step of plan) {
      const timer = setTimeout(() => {
        if (this.thinkingGain !== bus || epoch !== this.thinkingEpoch) return;
        const buf = buffers[step.keyIndex] ?? availableKeys[0];
        if (!buf) return;
        this.playOneShot(ctx, bus, buf, step.gain, step.playbackRate);
      }, step.delayMs);
      this.thinkingTimers.push(timer);
    }

    const cleanupTimer = setTimeout(() => {
      if (this.thinkingGain === bus && epoch === this.thinkingEpoch) {
        this.cancelThinkingTyping(120);
      }
    }, Math.min(FOLEY_TIMINGS.thinkingTypingMaxDurMs, lastDelay + 180));
    this.thinkingTimers.push(cleanupTimer);
  }

  cancelThinkingTyping(fadeMs = 100): void {
    this.thinkingEpoch += 1;
    for (const timer of this.thinkingTimers) clearTimeout(timer);
    this.thinkingTimers = [];
    const bus = this.thinkingGain;
    this.thinkingGain = null;
    if (!bus) return;
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    try {
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), now);
      bus.gain.linearRampToValueAtTime(0.0001, now + Math.max(0.02, fadeMs / 1000));
    } catch {
      bus.gain.value = 0;
    }
  }

  /** Редкие тихие 3–5 нажатий клавиш (заметки) строго во время активной речи клиента. */
  async playNotesBurst(): Promise<void> {
    this.cancelNotesBurst(50);
    const epoch = ++this.notesEpoch;
    const ctx = this.getContext();
    if (!ctx) return;

    const buffers = await Promise.all(VOICE_FOLEY_URLS.keys.map((url) => loadAudioBuffer(ctx, url)));
    if (epoch !== this.notesEpoch) return;
    const availableKeys = buffers.filter((b): b is AudioBuffer => Boolean(b));
    if (availableKeys.length === 0) return;

    const bus = ctx.createGain();
    bus.gain.value = 0.13;
    bus.connect(this.getDestination(ctx));
    this.notesGain = bus;

    const keyCount = 3 + Math.floor(Math.random() * 3);
    const plan = buildTypingBurstPlan(keyCount, "notes");
    const lastDelay = plan[plan.length - 1]?.delayMs ?? 0;

    for (const step of plan) {
      const timer = setTimeout(() => {
        if (this.notesGain !== bus || epoch !== this.notesEpoch) return;
        const buf = buffers[step.keyIndex] ?? availableKeys[0];
        if (!buf) return;
        this.playOneShot(ctx, bus, buf, step.gain, step.playbackRate);
      }, step.delayMs);
      this.notesTimers.push(timer);
    }

    const cleanupTimer = setTimeout(() => {
      if (this.notesGain === bus && epoch === this.notesEpoch) {
        this.cancelNotesBurst(140);
      }
    }, lastDelay + 220);
    this.notesTimers.push(cleanupTimer);
  }

  cancelNotesBurst(fadeMs = 80): void {
    this.notesEpoch += 1;
    for (const timer of this.notesTimers) clearTimeout(timer);
    this.notesTimers = [];
    const bus = this.notesGain;
    this.notesGain = null;
    if (!bus) return;
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    try {
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), now);
      bus.gain.linearRampToValueAtTime(0.0001, now + Math.max(0.02, fadeMs / 1000));
    } catch {
      bus.gain.value = 0;
    }
  }

  /** Запускает цикл мягких кликов с разными неравномерными интервалами на время активного звонка. */
  startRegularClicks(): void {
    if (this.regularClicksActive) return;
    this.regularClicksActive = true;
    this.regularClickEpoch += 1;
    this.lastRegularClickDelayMs = null;
    this.regularClickDeferCount = 0;
    this.scheduleNextRegularClick(true);
  }

  /** Мгновенно останавливает цикл регулярных кликов и очищает отложенные таймеры. */
  stopRegularClicks(): void {
    this.regularClicksActive = false;
    this.regularClickEpoch += 1;
    this.regularClickDeferCount = 0;
    if (this.regularClickTimer) {
      clearTimeout(this.regularClickTimer);
      this.regularClickTimer = null;
    }
    if (this.regularClickFollowupTimer) {
      clearTimeout(this.regularClickFollowupTimer);
      this.regularClickFollowupTimer = null;
    }
  }

  isRegularClicksRunning(): boolean {
    return this.regularClicksActive;
  }

  private scheduleNextRegularClick(isInitial: boolean, customDelayMs?: number): void {
    if (!this.regularClicksActive) return;
    if (this.regularClickTimer) {
      clearTimeout(this.regularClickTimer);
      this.regularClickTimer = null;
    }
    const delayMs =
      customDelayMs ??
      computeNextRegularClickDelayMs({
        previousDelayMs: this.lastRegularClickDelayMs,
        isInitial,
      });
    if (customDelayMs === undefined) {
      this.lastRegularClickDelayMs = delayMs;
    }
    const epoch = this.regularClickEpoch;
    this.regularClickTimer = setTimeout(() => {
      void this.handleRegularClickTick(epoch);
    }, delayMs);
  }

  private async handleRegularClickTick(epoch: number): Promise<void> {
    this.regularClickTimer = null;
    if (!this.regularClicksActive || epoch !== this.regularClickEpoch) return;

    // Во время активной речи ассистента стараемся отложить клик до ближайшей естественной паузы.
    if (this.ducked && this.regularClickDeferCount < 2) {
      this.regularClickDeferCount += 1;
      const deferMs =
        FOLEY_TIMINGS.regularClickSpeakingDeferMinMs +
        Math.round(
          Math.random() *
            (FOLEY_TIMINGS.regularClickSpeakingDeferMaxMs - FOLEY_TIMINGS.regularClickSpeakingDeferMinMs),
        );
      this.scheduleNextRegularClick(false, deferMs);
      return;
    }
    this.regularClickDeferCount = 0;

    const ctx = this.getContext();
    if (!ctx) {
      this.scheduleNextRegularClick(false);
      return;
    }

    const buf = await loadAudioBuffer(ctx, VOICE_FOLEY_URLS.click);
    if (!this.regularClicksActive || epoch !== this.regularClickEpoch) return;

    if (buf) {
      const baseGain = this.ducked ? 0.075 : 0.135;
      const clickGain = Number((baseGain * (0.86 + Math.random() * 0.18)).toFixed(4));
      const clickRate = Number((0.94 + Math.random() * 0.12).toFixed(3));
      this.playOneShot(ctx, this.getDestination(ctx), buf, clickGain, clickRate);

      if (!this.ducked && shouldPlayDoubleRegularClick()) {
        if (this.regularClickFollowupTimer) {
          clearTimeout(this.regularClickFollowupTimer);
        }
        const gapMs =
          FOLEY_TIMINGS.regularClickDoubleGapMinMs +
          Math.round(
            Math.random() * (FOLEY_TIMINGS.regularClickDoubleGapMaxMs - FOLEY_TIMINGS.regularClickDoubleGapMinMs),
          );
        this.regularClickFollowupTimer = setTimeout(() => {
          this.regularClickFollowupTimer = null;
          if (!this.regularClicksActive || epoch !== this.regularClickEpoch) return;
          this.playOneShot(ctx, this.getDestination(ctx), buf, Number((clickGain * 0.76).toFixed(4)), 1.04);
        }, gapMs);
      }
    }

    this.scheduleNextRegularClick(false);
  }

  /** Наглядное превью в настройках: два мягких клика с короткой естественной паузой. */
  async playRegularClickPreview(): Promise<void> {
    const ctx = this.getContext();
    if (!ctx) return;
    if (this.regularClickFollowupTimer) {
      clearTimeout(this.regularClickFollowupTimer);
      this.regularClickFollowupTimer = null;
    }
    const buf = await loadAudioBuffer(ctx, VOICE_FOLEY_URLS.click);
    if (!buf) return;
    this.playOneShot(ctx, this.getDestination(ctx), buf, 0.145, 0.99);
    const previewEpoch = this.regularClickEpoch;
    this.regularClickFollowupTimer = setTimeout(() => {
      this.regularClickFollowupTimer = null;
      if (previewEpoch !== this.regularClickEpoch) return;
      this.playOneShot(ctx, this.getDestination(ctx), buf, 0.115, 1.05);
    }, 220);
  }

  async playActionClick(): Promise<void> {
    const ctx = this.getContext();
    if (!ctx) return;
    const buf = await loadAudioBuffer(ctx, VOICE_FOLEY_URLS.click);
    if (!buf) return;
    this.playOneShot(ctx, this.getDestination(ctx), buf, 0.14, 1.0);
  }

  async playCallConnect(): Promise<void> {
    const ctx = this.getContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    const buf = await loadAudioBuffer(ctx, VOICE_FOLEY_URLS.connect);
    if (!buf) return;
    this.playOneShot(ctx, this.getDestination(ctx), buf, 0.26, 1.0);
  }

  private playOneShot(
    ctx: AudioContext,
    destination: AudioNode,
    buffer: AudioBuffer,
    gainValue: number,
    playbackRate: number,
  ) {
    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = playbackRate;
      const gain = ctx.createGain();
      gain.gain.value = gainValue;
      source.connect(gain);
      gain.connect(destination);
      source.start();
    } catch {
      // ignore closed AudioContext
    }
  }

  dispose(): void {
    this.stopAmbience(120);
    this.cancelThinkingTyping(60);
    this.cancelNotesBurst(60);
    this.stopRegularClicks();
  }
}
