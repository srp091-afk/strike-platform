/**
 * Клиентский движок двустороннего потокового WebSocket-пайплайна:
 * - Входящий канал: потоковый PCM16 -> OpenAI Realtime Transcription WS (delta + completed + semantic_vad)
 * - Исходящий канал: смысловые синтагмы LLM -> детерминированный нормализатор ->
 *   ElevenLabs Text-to-Dialogue Multi-Context WS (eleven_v4_turbo) с фолбэком на TTS WS ->
 *   нативный Web Audio PCM-плеер без ресемплинга.
 */

import {
  DEFAULT_RU_PLS_LEXEMES,
  buildElevenLabsPlsLexicon,
  normalizeTextForVoiceTts,
  resolvePronunciationDictionaryLocators,
  type ElevenLabsPronunciationLocator,
  type PlsLexemeRule,
} from "./tts-normalizer";
import { hasUnclosedMarkdownLink } from "./widget-message";

export {
  DEFAULT_RU_PLS_LEXEMES,
  buildElevenLabsPlsLexicon,
  normalizeTextForVoiceTts,
  resolvePronunciationDictionaryLocators,
  type ElevenLabsPronunciationLocator,
  type PlsLexemeRule,
};

export type SttWsTokenPayload = {
  token: string;
  expiresAt?: number;
  url: string;
  sampleRate: number;
};

export type ElevenLabsWsProtocol = "ttd" | "tts";

export type TtsWsTokenPayload = {
  token: string;
  voiceId: string;
  modelId: string;
  protocol?: ElevenLabsWsProtocol;
  outputFormat: string;
  sampleRate: number;
  voiceSettings: Record<string, number | boolean>;
  languageCode?: string | null;
  applyTextNormalization?: "auto" | "on" | "off";
  pronunciationDictionaryLocators?: ElevenLabsPronunciationLocator[];
};

export type WsTokensResponsePayload = {
  stt: SttWsTokenPayload | null;
  tts: TtsWsTokenPayload | null;
};

export interface WsLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
}

export type WsFactory = (url: string, protocols?: string | string[]) => WsLike;

const WS_READY_OPEN = 1;
const ELEVENLABS_TTD_WS_MODELS = new Set([
  "eleven_v4_turbo",
  "eleven_v4",
  "eleven_v3_conversational",
  "eleven_v3",
]);
const ELEVENLABS_LEGACY_TTS_WS_MODELS = new Set([
  "eleven_flash_v2_5",
  "eleven_multilingual_v2",
  "eleven_turbo_v2_5",
]);

const STT_HALLUCINATION_RE =
  /^(?:\W*(?:продолжение следует|субтитры\b.*|редактор субтитров.*|спасибо за просмотр|thanks? for watching|thank you for watching|subtitles by.*|amara\.org.*)\W*)$/i;

/**
 * Возвращает true для диалоговых моделей семейств v3/v4, работающих через
 * Text-to-Dialogue WebSocket (`/v1/text-to-dialogue/multi-stream-input` + токен `ttd_websocket`).
 */
export function isElevenLabsTtdModel(modelId?: string | null): boolean {
  const clean = typeof modelId === "string" ? modelId.trim() : "";
  return Boolean(clean && (ELEVENLABS_TTD_WS_MODELS.has(clean) || /^eleven_v[34]/i.test(clean)));
}

/**
 * Выбирает TTS-модель ElevenLabs для WebSocket:
 * - Модели семейств `eleven_v4*` / `eleven_v3*` сохраняются и идут на Text-to-Dialogue WS (`ttd_websocket`);
 * - Явно выбранные `eleven_flash_v2_5` / `eleven_turbo_v2_5` / `eleven_multilingual_v2` сохраняются на legacy TTS WS;
 * - Неизвестная/пустая модель по умолчанию использует `eleven_v4_turbo`.
 */
export function resolveElevenLabsWsTtsModel(requestedModel?: string | null): string {
  const clean = typeof requestedModel === "string" ? requestedModel.trim() : "";
  if (clean && (ELEVENLABS_TTD_WS_MODELS.has(clean) || ELEVENLABS_LEGACY_TTS_WS_MODELS.has(clean))) {
    return clean;
  }
  return "eleven_v4_turbo";
}

// Короткие 1–2 символьные CJK/Hangul галлюцинации («好。», «嗯», «네»), возникающие на щелчках при авто-языке
const STT_SHORT_CJK_NOISE_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{P}\p{Z}]+$/u;

export function isSttHallucination(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (STT_HALLUCINATION_RE.test(clean)) return true;
  const lettersOnly = clean.replace(/[^\p{L}\p{N}]+/gu, "");
  if (lettersOnly.length === 0) return true;
  if (lettersOnly.length <= 2 && STT_SHORT_CJK_NOISE_RE.test(clean)) return true;
  return false;
}

const INCOMPLETE_TRAILING_WORD_RE =
  /(?:\.{3}|…|(?:^|[\s,;:—–-])(?:и|а|но|или|что|чтобы|как|если|когда|потому|поэтому|получается|значит|просто|типа|ну|вот|так|о\s+том|с\s+чего|подождите|подожди|дайте\s+подумать|дай\s+подумать|секунду|секундочку|минуту|минуточку|сейчас\s+подумаю|подумаю|э+|ээ+|м+|мм+|and|but|or|so|because|that|if|when|well|wait|hold\s+on|let\s+me\s+think|um+|uh+))\s*[.,…—–-]*$/iu;

/**
 * Определяет, оборвалась ли реплика на полуслове/союзе («как вы работаете и…», «получается.»),
 * чтобы дать собеседнику короткое окно (380 мс) на продолжение мысли без преждевременного старта LLM.
 * Законченные фразы и вопросы («Привет, да, расскажи.», «Какая гарантия?») возвращают `false` (0 мс задержки).
 */
export function looksLikeIncompleteUtterance(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (/[?!]\s*$/.test(clean)) return false;
  return INCOMPLETE_TRAILING_WORD_RE.test(clean);
}

/**
 * Передискретизирует Float32 аудио с микрофона (обычно 44.1/48 кГц) в линейный PCM16 24 кГц.
 */
export function downsampleFloat32ToPcm16(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate = 24_000,
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  const safeInRate = Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? inputSampleRate : outputSampleRate;

  if (safeInRate === outputSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i] ?? 0));
      out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return out;
  }

  const ratio = safeInRate / outputSampleRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);

  for (let i = 0; i < newLength; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(input.length - 1, idx + 1)] ?? s0;
    const interpolated = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = interpolated < 0 ? Math.round(interpolated * 32768) : Math.round(interpolated * 32767);
  }

  return out;
}

export function pcm16ToBase64(pcm: Int16Array): string {
  if (pcm.length === 0) return "";
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  if (typeof btoa === "function") {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString("base64");
}

export function decodeBase64Pcm16WithCarry(
  base64: string,
  carryByte: number | null,
): { samples: Float32Array; nextCarryByte: number | null } {
  if (!base64) return { samples: new Float32Array(0), nextCarryByte: carryByte };
  let rawBytes: Uint8Array;
  if (typeof atob === "function") {
    const binary = atob(base64);
    rawBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      rawBytes[i] = binary.charCodeAt(i);
    }
  } else {
    const buf = Buffer.from(base64, "base64");
    rawBytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  let bytes = rawBytes;
  if (carryByte !== null) {
    bytes = new Uint8Array(rawBytes.length + 1);
    bytes[0] = carryByte;
    bytes.set(rawBytes, 1);
  }

  const nextCarryByte = bytes.byteLength % 2 === 1 ? bytes[bytes.byteLength - 1]! : null;
  const sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount === 0) return { samples: new Float32Array(0), nextCarryByte };
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return { samples: out, nextCarryByte };
}

export function base64ToFloat32Pcm(base64: string): Float32Array {
  return decodeBase64Pcm16WithCarry(base64, null).samples;
}

export type ContinuousResamplerState = {
  lastSample: number;
  initialized: boolean;
  phase: number;
};

/**
 * Непрерывно передискретизирует PCM-поток (например 24 кГц -> 48/44.1 кГц браузера),
 * сохраняя фазу и последний сэмпл между чанками — полностью убирает щелчки ресемплера Chrome на стыках.
 */
export function resampleFloat32Continuous(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number,
  state: ContinuousResamplerState,
): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  if (
    !Number.isFinite(inputSampleRate) ||
    !Number.isFinite(outputSampleRate) ||
    inputSampleRate <= 0 ||
    outputSampleRate <= 0 ||
    inputSampleRate === outputSampleRate
  ) {
    state.lastSample = input[input.length - 1] ?? 0;
    state.initialized = true;
    state.phase = 0;
    return input;
  }

  const step = inputSampleRate / outputSampleRate;
  const prevSample = state.initialized ? state.lastSample : (input[0] ?? 0);
  const outValues: number[] = [];
  let pos = state.phase;

  while (pos < input.length) {
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = idx === 0 ? prevSample : (input[idx - 1] ?? prevSample);
    const s1 = input[idx] ?? s0;
    outValues.push(s0 + (s1 - s0) * frac);
    pos += step;
  }

  state.phase = pos - input.length;
  state.lastSample = input[input.length - 1] ?? prevSample;
  state.initialized = true;
  return Float32Array.from(outValues);
}

const CHUNKER_ABBREVIATIONS = new Set([
  "г",
  "гг",
  "руб",
  "коп",
  "тыс",
  "млн",
  "млрд",
  "кв",
  "м",
  "ул",
  "д",
  "стр",
  "тел",
  "т.д",
  "т.п",
  "т.е",
  "т.к",
  "др",
  "пр",
  "напр",
  "mr",
  "mrs",
  "ms",
  "dr",
]);

/**
 * Накапливает потоковые токены LLM до целой законченной синтагмы или предложения (по `.`, `?`, `!`, `…`),
 * без микро-нарезки на 10–22 символа и без разрыва двуязычных RU↔EN связок или сокращений.
 */
export class StreamingTtsTextChunker {
  private buffer = "";
  private emittedCount = 0;

  push(delta: string): string[] {
    if (!delta) return [];
    this.buffer += delta;
    const out: string[] = [];

    for (;;) {
      const isFirst = this.emittedCount === 0;
      const minSentenceChars = isFirst ? 14 : 18;
      const minClauseChars = isFirst ? 58 : 85;
      const maxRunOnChars = 175;

      // 1. Приоритет — полная законченная фраза (., ?, !, …), не разрывая сокращения и десятичные дроби
      let sentenceCut = -1;
      for (const match of this.buffer.matchAll(/([.!?…]+(?:[»"')\]])?)\s/gu)) {
        const idx = match.index ?? 0;
        const punct = match[1] ?? "";
        const cut = idx + match[0].length;
        if (cut < minSentenceChars) continue;
        if (punct.startsWith(".")) {
          const beforeWord = this.buffer.slice(0, idx).split(/\s+/).pop() ?? "";
          const lower = beforeWord.toLowerCase().replace(/^[«"'„“(]+|[»"')\].,:;!?]+$/g, "");
          if (lower.includes("://") || lower.includes("@") || lower.startsWith("www.")) continue;
          if (CHUNKER_ABBREVIATIONS.has(lower)) continue;
          // Не рвём нумерацию или одиночную букву инициала
          if (/^\d+$/.test(lower) && this.buffer.slice(0, idx).trim() === beforeWord) continue;
        }
        if (this.buffer.length < 320 && hasUnclosedMarkdownLink(this.buffer.slice(0, cut))) continue;
        sentenceCut = cut;
        break;
      }

      if (sentenceCut > 0) {
        const piece = this.buffer.slice(0, sentenceCut);
        this.buffer = this.buffer.slice(sentenceCut);
        this.emittedCount += 1;
        out.push(piece);
        continue;
      }

      // 2. Длинная законченная синтагма (по ; : — или ,) — только от 58/85 символов,
      // не разрывая короткие двуязычные RU↔EN связки
      let clauseCut = -1;
      for (const match of this.buffer.matchAll(/([,:;—–])\s/gu)) {
        const idx = match.index ?? 0;
        const cut = idx + match[0].length;
        if (cut < minClauseChars) continue;
        if (this.buffer.length < 320 && hasUnclosedMarkdownLink(this.buffer.slice(0, cut))) continue;
        clauseCut = cut;
        break;
      }

      if (clauseCut > 0) {
        const piece = this.buffer.slice(0, clauseCut);
        this.buffer = this.buffer.slice(clauseCut);
        this.emittedCount += 1;
        out.push(piece);
        continue;
      }

      // 3. Аварийный предел только для сверхдлинного потока без пунктуации
      if (this.buffer.length >= maxRunOnChars && !hasUnclosedMarkdownLink(this.buffer)) {
        const lastSpace = this.buffer.lastIndexOf(" ", maxRunOnChars);
        if (lastSpace >= minClauseChars) {
          const cut = lastSpace + 1;
          const piece = this.buffer.slice(0, cut);
          this.buffer = this.buffer.slice(cut);
          this.emittedCount += 1;
          out.push(piece);
          continue;
        }
      }

      break;
    }

    return out;
  }

  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    if (!rest) return [];
    this.emittedCount += 1;
    return [`${rest} `];
  }

  reset() {
    this.buffer = "";
    this.emittedCount = 0;
  }
}

function defaultWsFactory(url: string, protocols?: string | string[]): WsLike {
  if (typeof WebSocket === "undefined") {
    throw new Error("WebSocket не поддерживается в текущем окружении.");
  }
  const ws = protocols !== undefined ? new WebSocket(url, protocols) : new WebSocket(url);
  return ws as unknown as WsLike;
}

/**
 * Клиент входящего потокового STT (OpenAI Realtime Transcription WebSocket).
 * Стримит 100-мс PCM-фреймы, держит предбуфер на время коннекта, выдаёт live-транскрипт
 * и автоматически переподключается или сигнализирует о мягком откате на HTTP STT при сбое.
 */
export class RealtimeSttWsClient {
  private readonly fetchToken: () => Promise<SttWsTokenPayload | null>;
  private readonly wsFactory: WsFactory;
  private readonly onSpeechStarted?: (nowMs: number) => void;
  private readonly onSpeechStopped?: (nowMs: number) => void;
  private readonly onInterimTranscript?: (text: string) => void;
  private readonly onFinalTranscript?: (event: { itemId: string; text: string; sttLatencyMs: number }) => void;
  private readonly onConnected?: () => void;
  private readonly onFallbackRequired?: (reason: string) => void;
  private readonly chunkSamples: number;
  private readonly maxReconnects: number;
  private readonly nowFn: () => number;

  private ws: WsLike | null = null;
  private connectPromise: Promise<boolean> | null = null;
  private sessionReady = false;
  private disposed = false;
  private muted = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackNotified = false;

  private pcmAccum = new Int16Array(0);
  private pendingChunks: string[] = [];
  private mutedRingChunks: string[] = [];
  private interimOrder: string[] = [];
  private interimByItem = new Map<string, string>();
  private completedItemIds = new Set<string>();
  private lastSpeechStoppedAtMs = 0;

  constructor(options: {
    fetchToken: () => Promise<SttWsTokenPayload | null>;
    wsFactory?: WsFactory;
    onSpeechStarted?: (nowMs: number) => void;
    onSpeechStopped?: (nowMs: number) => void;
    onInterimTranscript?: (text: string) => void;
    onFinalTranscript?: (event: { itemId: string; text: string; sttLatencyMs: number }) => void;
    onConnected?: () => void;
    onFallbackRequired?: (reason: string) => void;
    chunkSamples?: number;
    maxReconnects?: number;
    nowFn?: () => number;
  }) {
    this.fetchToken = options.fetchToken;
    this.wsFactory = options.wsFactory ?? defaultWsFactory;
    this.onSpeechStarted = options.onSpeechStarted;
    this.onSpeechStopped = options.onSpeechStopped;
    this.onInterimTranscript = options.onInterimTranscript;
    this.onFinalTranscript = options.onFinalTranscript;
    this.onConnected = options.onConnected;
    this.onFallbackRequired = options.onFallbackRequired;
    this.chunkSamples = options.chunkSamples ?? 1200; // 50 ms при 24 кГц
    this.maxReconnects = options.maxReconnects ?? 2;
    this.nowFn = options.nowFn ?? (() => performance.now());
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WS_READY_OPEN && this.sessionReady);
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean) {
    if (muted) {
      this.muted = true;
      this.pcmAccum = new Int16Array(0);
      this.pendingChunks = [];
      this.mutedRingChunks = [];
      this.interimOrder = [];
      this.interimByItem.clear();
      if (this.ws && this.ws.readyState === WS_READY_OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: "input_audio_buffer.clear" }));
        } catch {
          // ignore send errors
        }
      }
      return;
    }
    this.unmute({ flushPreRollMs: 0 });
  }

  /**
   * Снимает mute с входящего STT-канала: сбрасывает серверный буфер эха и при barge-in
   * доотправляет последние `flushPreRollMs` мс локального предбуфера, чтобы не съедать первый слог.
   */
  unmute(options?: { flushPreRollMs?: number }) {
    const preRollMs = Math.max(0, options?.flushPreRollMs ?? 0);
    const savedRing = preRollMs > 0 ? [...this.mutedRingChunks] : [];
    this.muted = false;
    this.mutedRingChunks = [];
    this.pcmAccum = new Int16Array(0);
    this.pendingChunks = [];
    this.interimOrder = [];
    this.interimByItem.clear();

    if (this.ws && this.ws.readyState === WS_READY_OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: "input_audio_buffer.clear" }));
      } catch {
        // ignore send errors
      }
    }

    if (savedRing.length > 0) {
      const chunkMs = Math.max(10, (this.chunkSamples / 24_000) * 1000);
      const keepCount = Math.max(1, Math.min(savedRing.length, Math.ceil(preRollMs / chunkMs)));
      const slice = savedRing.slice(-keepCount);
      for (const b64 of slice) {
        this.enqueueOrSendAudioChunk(b64);
      }
    }
  }

  clearInputBuffer() {
    this.pcmAccum = new Int16Array(0);
    this.pendingChunks = [];
    this.interimOrder = [];
    this.interimByItem.clear();
    if (this.ws && this.ws.readyState === WS_READY_OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: "input_audio_buffer.clear" }));
      } catch {
        // ignore send errors
      }
    }
  }

  async connect(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.isConnected()) return true;
    if (this.connectPromise) return this.connectPromise;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const run = (async () => {
      const tokenPayload = await this.fetchToken().catch(() => null);
      if (this.disposed || !tokenPayload?.token) {
        this.triggerFallback("Не удалось получить временный токен STT WebSocket.");
        return false;
      }

      return new Promise<boolean>((resolve) => {
        let settled = false;
        let ws: WsLike;
        try {
          ws = this.wsFactory(tokenPayload.url, ["realtime", `openai-insecure-api-key.${tokenPayload.token}`]);
        } catch (err) {
          this.triggerFallback(err instanceof Error ? err.message : "Ошибка инициализации STT WebSocket.");
          resolve(false);
          return;
        }

        const finishConnect = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          resolve(ok);
        };

        const connectTimer = setTimeout(() => {
          if (!settled) {
            try {
              ws.close(4000, "connect_timeout");
            } catch {
              // ignore
            }
            finishConnect(false);
            this.scheduleReconnect("Таймаут подключения к STT WebSocket.");
          }
        }, 7000);

        this.ws = ws;
        this.sessionReady = false;

        ws.onmessage = (event) => {
          if (this.disposed || this.ws !== ws) return;
          let msg: Record<string, unknown> | null = null;
          try {
            msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          } catch {
            return;
          }
          if (!msg || typeof msg.type !== "string") return;

          const eventType = msg.type;
          if (eventType === "session.created" || eventType === "transcription_session.created") {
            this.sessionReady = true;
            this.reconnectAttempts = 0;
            this.flushPendingChunks();
            this.onConnected?.();
            finishConnect(true);
            return;
          }

          if (eventType === "input_audio_buffer.speech_started") {
            if (this.muted) return;
            this.onSpeechStarted?.(this.nowFn());
            return;
          }

          if (eventType === "input_audio_buffer.speech_stopped") {
            if (this.muted) return;
            this.lastSpeechStoppedAtMs = this.nowFn();
            this.onSpeechStopped?.(this.lastSpeechStoppedAtMs);
            return;
          }

          if (eventType === "conversation.item.input_audio_transcription.delta") {
            if (this.muted) return;
            const itemId = typeof msg.item_id === "string" ? msg.item_id : "default";
            const delta = typeof msg.delta === "string" ? msg.delta : "";
            if (!delta) return;
            if (!this.interimByItem.has(itemId)) {
              this.interimOrder.push(itemId);
            }
            this.interimByItem.set(itemId, `${this.interimByItem.get(itemId) ?? ""}${delta}`);
            const combined = this.interimOrder
              .map((id) => this.interimByItem.get(id) ?? "")
              .join("")
              .replace(/\s+/g, " ")
              .trim();
            if (combined) {
              this.onInterimTranscript?.(combined);
            }
            return;
          }

          if (eventType === "conversation.item.input_audio_transcription.completed") {
            const itemId = typeof msg.item_id === "string" ? msg.item_id : `item-${this.nowFn()}`;
            if (this.completedItemIds.has(itemId)) return;
            this.recordCompletedItem(itemId);
            this.interimByItem.delete(itemId);
            this.interimOrder = this.interimOrder.filter((id) => id !== itemId);
            if (this.muted) return;

            const transcript = typeof msg.transcript === "string" ? msg.transcript.trim() : "";
            const sttLatencyMs =
              this.lastSpeechStoppedAtMs > 0 ? Math.max(0, Math.round(this.nowFn() - this.lastSpeechStoppedAtMs)) : 0;
            if (transcript && !isSttHallucination(transcript)) {
              this.onFinalTranscript?.({ itemId, text: transcript, sttLatencyMs });
            }
            return;
          }

          if (eventType === "error") {
            const errObj = msg.error && typeof msg.error === "object" ? (msg.error as Record<string, unknown>) : null;
            const errMsg = typeof errObj?.message === "string" ? errObj.message : "STT WebSocket error";
            if (/authentication|unauthorized|invalid_api_key/i.test(errMsg)) {
              finishConnect(false);
              this.triggerFallback(errMsg);
            }
          }
        };

        ws.onerror = () => {
          if (this.disposed || this.ws !== ws) return;
          if (!settled) {
            finishConnect(false);
          }
        };

        ws.onclose = (ev) => {
          if (this.ws === ws) {
            this.ws = null;
            this.sessionReady = false;
          }
          if (!settled) {
            finishConnect(false);
          }
          if (!this.disposed) {
            this.scheduleReconnect(`STT WebSocket закрылся (${ev.code ?? 1006}).`);
          }
        };
      });
    })();

    this.connectPromise = run;
    try {
      return await run;
    } finally {
      if (this.connectPromise === run) {
        this.connectPromise = null;
      }
    }
  }

  sendPcm16(pcm: Int16Array) {
    if (this.disposed || pcm.length === 0) return;

    const merged = new Int16Array(this.pcmAccum.length + pcm.length);
    merged.set(this.pcmAccum, 0);
    merged.set(pcm, this.pcmAccum.length);

    let offset = 0;
    const maxRingChunks = Math.max(6, Math.ceil((24_000 * 0.5) / this.chunkSamples));
    while (merged.length - offset >= this.chunkSamples) {
      const slice = merged.subarray(offset, offset + this.chunkSamples);
      offset += this.chunkSamples;
      const b64 = pcm16ToBase64(slice);
      if (!b64) continue;
      if (this.muted) {
        if (this.mutedRingChunks.length >= maxRingChunks) {
          this.mutedRingChunks.shift();
        }
        this.mutedRingChunks.push(b64);
      } else {
        this.enqueueOrSendAudioChunk(b64);
      }
    }
    this.pcmAccum = merged.slice(offset);
  }

  close() {
    this.disposed = true;
    this.sessionReady = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.pcmAccum = new Int16Array(0);
    this.pendingChunks = [];
    this.mutedRingChunks = [];
    const active = this.ws;
    this.ws = null;
    if (active) {
      active.onopen = null;
      active.onmessage = null;
      active.onerror = null;
      active.onclose = null;
      try {
        active.close(1000, "client_close");
      } catch {
        // ignore
      }
    }
  }

  private enqueueOrSendAudioChunk(base64: string) {
    if (this.isConnected() && this.ws) {
      try {
        this.ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: base64 }));
        return;
      } catch {
        // fall through to buffer/reconnect
      }
    }
    if (this.pendingChunks.length >= 30) {
      this.pendingChunks.shift();
    }
    this.pendingChunks.push(base64);
  }

  private flushPendingChunks() {
    if (!this.isConnected() || !this.ws || this.pendingChunks.length === 0) return;
    const queued = this.pendingChunks;
    this.pendingChunks = [];
    for (const chunk of queued) {
      try {
        this.ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: chunk }));
      } catch {
        break;
      }
    }
  }

  private recordCompletedItem(itemId: string) {
    if (this.completedItemIds.size >= 60) {
      const oldest = this.completedItemIds.values().next().value;
      if (oldest !== undefined) this.completedItemIds.delete(oldest);
    }
    this.completedItemIds.add(itemId);
  }

  private scheduleReconnect(reason: string) {
    if (this.disposed || this.fallbackNotified || this.reconnectTimer) return;
    if (this.reconnectAttempts >= this.maxReconnects) {
      this.triggerFallback(reason);
      return;
    }
    const delayMs = this.reconnectAttempts === 0 ? 350 : 950;
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) {
        void this.connect();
      }
    }, delayMs);
  }

  private triggerFallback(reason: string) {
    if (this.disposed || this.fallbackNotified) return;
    this.fallbackNotified = true;
    this.onFallbackRequired?.(reason);
  }
}

type TtsContextMeta = {
  startedAt: number;
  receivedAudio: boolean;
  chunkCount: number;
  sampleRate: number;
  pendingOddByte: number | null;
  finishTimer: ReturnType<typeof setTimeout> | null;
};

/**
 * Потоковый клиент ElevenLabs Multi-Context Text-to-Speech WebSocket.
 * Держит тёплое соединение на всю сессию, принимает потоковые дельты текста в `context_id`
 * и умеет мгновенно отменять активный контекст при перебивании (barge-in) без разрыва сокета.
 */
export class ElevenLabsMultiStreamTtsClient {
  private readonly fetchToken: (languageCode?: string) => Promise<TtsWsTokenPayload | null>;
  private readonly wsFactory: WsFactory;
  private readonly onAudioChunk?: (event: {
    contextId: string;
    samples: Float32Array;
    sampleRate: number;
    isFirstChunk: boolean;
    firstAudioMs: number;
  }) => void;
  private readonly onContextDone?: (contextId: string) => void;
  private readonly onContextError?: (contextId: string, error: string) => void;
  private readonly nowFn: () => number;

  private ws: WsLike | null = null;
  private tokenInfo: TtsWsTokenPayload | null = null;
  private currentLanguage: string | null = null;
  private lastActivityAt = 0;
  private connectPromise: Promise<boolean> | null = null;
  private disposed = false;

  private activeContextId: string | null = null;
  private contextMeta = new Map<string, TtsContextMeta>();
  private cancelledContexts = new Set<string>();

  constructor(options: {
    fetchToken: (languageCode?: string) => Promise<TtsWsTokenPayload | null>;
    wsFactory?: WsFactory;
    onAudioChunk?: (event: {
      contextId: string;
      samples: Float32Array;
      sampleRate: number;
      isFirstChunk: boolean;
      firstAudioMs: number;
    }) => void;
    onContextDone?: (contextId: string) => void;
    onContextError?: (contextId: string, error: string) => void;
    nowFn?: () => number;
  }) {
    this.fetchToken = options.fetchToken;
    this.wsFactory = options.wsFactory ?? defaultWsFactory;
    this.onAudioChunk = options.onAudioChunk;
    this.onContextDone = options.onContextDone;
    this.onContextError = options.onContextError;
    this.nowFn = options.nowFn ?? (() => performance.now());
  }

  getActiveModelId(): string {
    return this.tokenInfo?.modelId ?? "eleven_v4_turbo";
  }

  getActiveProtocol(): ElevenLabsWsProtocol {
    if (!this.tokenInfo) return "ttd";
    return this.tokenInfo.protocol ?? (isElevenLabsTtdModel(this.tokenInfo.modelId) ? "ttd" : "tts");
  }

  getSampleRate(): number {
    return this.tokenInfo?.sampleRate ?? 24_000;
  }

  getActiveContextId(): string | null {
    return this.activeContextId;
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WS_READY_OPEN && this.tokenInfo);
  }

  async ensureConnected(languageCode?: string): Promise<boolean> {
    if (this.disposed) return false;
    const normalizedLang =
      languageCode && languageCode.trim() && languageCode.trim().toLowerCase() !== "auto"
        ? languageCode.trim().toLowerCase()
        : null;

    const isStaleIdle = this.lastActivityAt > 0 && this.nowFn() - this.lastActivityAt > 145_000;
    if (
      this.isOpen() &&
      !isStaleIdle &&
      (!normalizedLang || !this.currentLanguage || normalizedLang === this.currentLanguage)
    ) {
      return true;
    }

    if (this.isOpen() && (isStaleIdle || (this.currentLanguage && normalizedLang && normalizedLang !== this.currentLanguage))) {
      this.tearDownSocket(isStaleIdle ? "idle_refresh" : "language_switch");
    }

    if (this.connectPromise) return this.connectPromise;

    const run = (async () => {
      const payload = await this.fetchToken(normalizedLang ?? undefined).catch(() => null);
      if (this.disposed || !payload?.token || !payload.voiceId) {
        return false;
      }

      const protocol: ElevenLabsWsProtocol =
        payload.protocol ?? (isElevenLabsTtdModel(payload.modelId) ? "ttd" : "tts");
      const qs = new URLSearchParams({
        model_id: payload.modelId,
        output_format: payload.outputFormat || "pcm_24000",
        inactivity_timeout: "180",
        single_use_token: payload.token,
      });
      if (payload.applyTextNormalization) {
        qs.set("apply_text_normalization", payload.applyTextNormalization);
      }
      const langToUse = payload.languageCode === undefined ? normalizedLang : payload.languageCode;
      if (langToUse) {
        qs.set("language_code", langToUse);
      }
      const wsUrl =
        protocol === "ttd"
          ? `wss://api.elevenlabs.io/v1/text-to-dialogue/multi-stream-input?${qs.toString()}`
          : `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(payload.voiceId)}/multi-stream-input?${qs.toString()}`;

      return new Promise<boolean>((resolve) => {
        let settled = false;
        let ws: WsLike;
        try {
          ws = this.wsFactory(wsUrl);
        } catch {
          resolve(false);
          return;
        }

        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(ok);
        };

        const timer = setTimeout(() => {
          try {
            ws.close(4000, "connect_timeout");
          } catch {
            // ignore
          }
          finish(false);
        }, 7000);

        this.ws = ws;
        this.tokenInfo = { ...payload, protocol };
        this.currentLanguage = langToUse ?? null;

        ws.onopen = () => {
          if (this.disposed || this.ws !== ws) {
            finish(false);
            return;
          }
          this.lastActivityAt = this.nowFn();
          finish(true);
        };

        ws.onmessage = (event) => {
          if (this.disposed || this.ws !== ws) return;
          let msg: Record<string, unknown> | null = null;
          try {
            msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          } catch {
            return;
          }
          if (!msg) return;

          const cid =
            typeof msg.contextId === "string"
              ? msg.contextId
              : typeof msg.context_id === "string"
                ? msg.context_id
                : this.activeContextId;
          if (!cid || this.cancelledContexts.has(cid)) return;

          const meta = this.contextMeta.get(cid);
          this.lastActivityAt = this.nowFn();
          const audioBase64 =
            typeof msg.audio === "string" && msg.audio.length > 0
              ? msg.audio
              : typeof msg.audio_base64 === "string" && msg.audio_base64.length > 0
                ? msg.audio_base64
                : "";
          if (audioBase64) {
            const decoded = decodeBase64Pcm16WithCarry(audioBase64, meta?.pendingOddByte ?? null);
            if (meta) {
              meta.pendingOddByte = decoded.nextCarryByte;
            }
            const samples = decoded.samples;
            if (samples.length > 0) {
              const isFirstChunk = meta ? !meta.receivedAudio : true;
              const firstAudioMs = meta ? Math.max(0, Math.round(this.nowFn() - meta.startedAt)) : 0;
              if (meta) {
                meta.receivedAudio = true;
                meta.chunkCount += 1;
                if (meta.finishTimer) {
                  this.armFinishWatchdog(cid, meta, 6000);
                }
              }
              this.onAudioChunk?.({
                contextId: cid,
                samples,
                sampleRate: meta?.sampleRate ?? payload.sampleRate ?? 24_000,
                isFirstChunk,
                firstAudioMs,
              });
            }
          }

          if (msg.error) {
            const errStr = typeof msg.error === "string" ? msg.error : JSON.stringify(msg.error);
            this.clearContextMeta(cid);
            if (this.activeContextId === cid) this.activeContextId = null;
            this.onContextError?.(cid, errStr);
            return;
          }

          if (msg.isFinal === true || msg.is_final === true) {
            this.clearContextMeta(cid);
            if (this.activeContextId === cid) this.activeContextId = null;
            this.onContextDone?.(cid);
          }
        };

        ws.onerror = () => {
          if (!settled) {
            finish(false);
          }
        };

        ws.onclose = (ev) => {
          const inflight = [...this.contextMeta.keys()];
          if (this.ws === ws) {
            this.ws = null;
            this.activeContextId = null;
            this.clearAllContextMetas();
          }
          if (!settled) {
            finish(false);
          }
          if (!this.disposed) {
            for (const cid of inflight) {
              if (!this.cancelledContexts.has(cid)) {
                this.onContextError?.(cid, `TTS WebSocket закрылся (${ev.code ?? 1006}).`);
              }
            }
          }
        };
      });
    })();

    this.connectPromise = run;
    try {
      return await run;
    } finally {
      if (this.connectPromise === run) {
        this.connectPromise = null;
      }
    }
  }

  async beginContext(contextId: string, languageCode?: string): Promise<boolean> {
    if (this.disposed || this.cancelledContexts.has(contextId)) return false;
    if (this.activeContextId && this.activeContextId !== contextId) {
      this.cancelContext(this.activeContextId);
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ok = await this.ensureConnected(languageCode);
      if (
        !ok ||
        !this.ws ||
        this.ws.readyState !== WS_READY_OPEN ||
        !this.tokenInfo ||
        this.cancelledContexts.has(contextId)
      ) {
        return false;
      }

      this.activeContextId = contextId;
      this.contextMeta.set(contextId, {
        startedAt: this.nowFn(),
        receivedAudio: false,
        chunkCount: 0,
        sampleRate: this.tokenInfo.sampleRate || 24_000,
        pendingOddByte: null,
        finishTimer: null,
      });

      try {
        const locators = this.tokenInfo.pronunciationDictionaryLocators;
        const hasLocators = Array.isArray(locators) && locators.length > 0;
        if (this.getActiveProtocol() === "ttd") {
          this.ws.send(
            JSON.stringify({
              context_id: contextId,
              voices: [this.tokenInfo.voiceId],
              voice_settings: this.tokenInfo.voiceSettings,
              ...(hasLocators ? { pronunciation_dictionary_locators: locators } : {}),
            }),
          );
        } else {
          this.ws.send(
            JSON.stringify({
              context_id: contextId,
              text: " ",
              voice_settings: this.tokenInfo.voiceSettings,
              ...(hasLocators ? { pronunciation_dictionary_locators: locators } : {}),
            }),
          );
        }
        this.lastActivityAt = this.nowFn();
        return true;
      } catch {
        this.clearContextMeta(contextId);
        if (this.activeContextId === contextId) this.activeContextId = null;
        this.tearDownSocket("send_failed");
        if (attempt === 1) return false;
      }
    }
    return false;
  }

  pushText(contextId: string, text: string, flush = false): boolean {
    if (this.disposed || this.cancelledContexts.has(contextId)) return false;
    if (!text || !this.ws || this.ws.readyState !== WS_READY_OPEN || !this.tokenInfo) return false;
    if (!this.contextMeta.has(contextId)) return false;
    const normalized = normalizeTextForVoiceTts(text);
    if (!normalized.trim()) return true;
    try {
      if (this.getActiveProtocol() === "ttd") {
        this.ws.send(
          JSON.stringify({
            context_id: contextId,
            inputs: [{ text: normalized, voice_id: this.tokenInfo.voiceId }],
            ...(flush ? { flush: true } : {}),
          }),
        );
      } else {
        this.ws.send(
          JSON.stringify({
            context_id: contextId,
            text: normalized,
            ...(flush ? { flush: true } : {}),
          }),
        );
      }
      this.lastActivityAt = this.nowFn();
      return true;
    } catch {
      return false;
    }
  }

  finishContext(contextId: string) {
    if (this.disposed || this.cancelledContexts.has(contextId)) return;
    if (!this.ws || this.ws.readyState !== WS_READY_OPEN) return;
    const meta = this.contextMeta.get(contextId);
    if (!meta) return;
    try {
      if (this.getActiveProtocol() === "ttd") {
        this.ws.send(JSON.stringify({ context_id: contextId, flush: true }));
        this.ws.send(JSON.stringify({ context_id: contextId, close_context: true }));
      } else {
        this.ws.send(JSON.stringify({ context_id: contextId, text: "", flush: true }));
        this.ws.send(JSON.stringify({ context_id: contextId, close_context: true }));
      }
      this.lastActivityAt = this.nowFn();
      this.armFinishWatchdog(contextId, meta, meta.receivedAudio ? 6000 : 4000);
    } catch {
      // ignore close errors
    }
  }

  cancelContext(contextId: string) {
    if (this.cancelledContexts.size >= 40) {
      const oldest = this.cancelledContexts.values().next().value;
      if (oldest !== undefined) this.cancelledContexts.delete(oldest);
    }
    this.cancelledContexts.add(contextId);
    this.clearContextMeta(contextId);
    if (this.activeContextId === contextId) {
      this.activeContextId = null;
    }
    if (this.ws && this.ws.readyState === WS_READY_OPEN) {
      try {
        this.ws.send(JSON.stringify({ context_id: contextId, close_context: true }));
        this.lastActivityAt = this.nowFn();
      } catch {
        // ignore cancel errors
      }
    }
  }

  cancelActiveContext() {
    if (this.activeContextId) {
      this.cancelContext(this.activeContextId);
    }
  }

  close() {
    this.disposed = true;
    this.activeContextId = null;
    this.clearAllContextMetas();
    this.tearDownSocket("client_close");
  }

  private armFinishWatchdog(contextId: string, meta: TtsContextMeta, timeoutMs: number) {
    if (meta.finishTimer) clearTimeout(meta.finishTimer);
    meta.finishTimer = setTimeout(() => {
      const current = this.contextMeta.get(contextId);
      if (!current || this.disposed || this.cancelledContexts.has(contextId)) return;
      this.clearContextMeta(contextId);
      if (this.activeContextId === contextId) this.activeContextId = null;
      if (current.receivedAudio) {
        this.onContextDone?.(contextId);
      } else {
        this.onContextError?.(contextId, "Таймаут ожидания завершения TTS WebSocket.");
      }
    }, timeoutMs);
  }

  private clearContextMeta(contextId: string) {
    const meta = this.contextMeta.get(contextId);
    if (meta?.finishTimer) {
      clearTimeout(meta.finishTimer);
      meta.finishTimer = null;
    }
    this.contextMeta.delete(contextId);
  }

  private clearAllContextMetas() {
    for (const meta of this.contextMeta.values()) {
      if (meta.finishTimer) {
        clearTimeout(meta.finishTimer);
        meta.finishTimer = null;
      }
    }
    this.contextMeta.clear();
  }

  private tearDownSocket(reason: string) {
    const active = this.ws;
    this.ws = null;
    this.tokenInfo = null;
    if (active) {
      active.onopen = null;
      active.onmessage = null;
      active.onerror = null;
      active.onclose = null;
      try {
        active.close(1000, reason);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Бесшовный потоковый Web Audio планировщик нативного PCM-потока без принудительного ресемплинга:
 * - Воспроизводит PCM строго на нативной частоте потока ElevenLabs (`24000` Гц),
 *   совпадающей с `new AudioContext({ sampleRate })`.
 * - Планирует чанки бесшовно через `nextStartTime = Math.max(nextStartTime, ctx.currentTime)`.
 * - Мгновенно гасит и отключает всю очередь активных `AudioBufferSourceNode` при перебивании (barge-in).
 */
export type PcmPlaybackMetrics = {
  speaking: boolean;
  elapsedSec: number;
  scheduledDurationSec: number;
  streamEnded: boolean;
};

export class PcmStreamAudioPlayer {
  private readonly getAudioContext: () => AudioContext | null;
  private readonly getOutputNode: () => AudioNode | null;
  private readonly getAnalyserNode?: () => AnalyserNode | null;
  private readonly onSpeakingChange: (speaking: boolean) => void;
  private readonly onFirstAudioStarted?: () => void;
  private readonly onRmsMeasured?: (samples: Float32Array) => void;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private turnStartTime: number | null = null;
  private totalScheduledSec = 0;
  private speaking = false;
  private streamEnded = false;
  private startedInTurn = false;
  private playbackEpoch = 0;
  private endWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    getAudioContext: () => AudioContext | null;
    getOutputNode: () => AudioNode | null;
    getAnalyserNode?: () => AnalyserNode | null;
    onSpeakingChange: (speaking: boolean) => void;
    onFirstAudioStarted?: () => void;
    onRmsMeasured?: (samples: Float32Array) => void;
  }) {
    this.getAudioContext = options.getAudioContext;
    this.getOutputNode = options.getOutputNode;
    this.getAnalyserNode = options.getAnalyserNode;
    this.onSpeakingChange = options.onSpeakingChange;
    this.onFirstAudioStarted = options.onFirstAudioStarted;
    this.onRmsMeasured = options.onRmsMeasured;
  }

  isSpeaking(): boolean {
    return this.speaking;
  }

  hasScheduledAudio(): boolean {
    return this.activeSources.size > 0;
  }

  getPlaybackMetrics(): PcmPlaybackMetrics {
    const ctx = this.getAudioContext();
    const elapsedSec =
      this.turnStartTime !== null && ctx ? Math.max(0, ctx.currentTime - this.turnStartTime) : 0;
    return {
      speaking: this.speaking,
      elapsedSec,
      scheduledDurationSec: this.totalScheduledSec,
      streamEnded: this.streamEnded,
    };
  }

  beginTurn() {
    this.playbackEpoch += 1;
    this.streamEnded = false;
    this.startedInTurn = false;
    this.nextPlayTime = 0;
    this.turnStartTime = null;
    this.totalScheduledSec = 0;
    if (this.endWatchdogTimer) {
      clearTimeout(this.endWatchdogTimer);
      this.endWatchdogTimer = null;
    }
  }

  enqueuePcm(samples: Float32Array, sampleRate = 24_000): boolean {
    if (samples.length === 0) return false;
    const ctx = this.getAudioContext();
    const output = this.getOutputNode();
    if (!ctx || !output) return false;

    void ctx.resume();
    this.streamEnded = false;
    if (this.endWatchdogTimer) {
      clearTimeout(this.endWatchdogTimer);
      this.endWatchdogTimer = null;
    }
    this.onRmsMeasured?.(samples);

    const nativeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24_000;
    const buffer = ctx.createBuffer(1, samples.length, nativeRate);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const leadSec = !this.startedInTurn ? 0.025 : 0;
    const scheduledStart = Math.max(this.nextPlayTime, ctx.currentTime + leadSec);
    if (this.turnStartTime === null) {
      this.turnStartTime = scheduledStart;
    }
    this.nextPlayTime = scheduledStart + buffer.duration;
    this.totalScheduledSec += buffer.duration;
    this.startedInTurn = true;

    source.connect(output);
    const analyser = this.getAnalyserNode?.();
    if (analyser) {
      source.connect(analyser);
    }

    const epochAtSchedule = this.playbackEpoch;
    this.activeSources.add(source);
    if (!this.speaking) {
      this.speaking = true;
      this.onSpeakingChange(true);
    }
    if (this.activeSources.size === 1) {
      this.onFirstAudioStarted?.();
    }

    source.onended = () => {
      source.onended = null;
      this.activeSources.delete(source);
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      if (this.playbackEpoch !== epochAtSchedule) return;
      if (this.activeSources.size === 0 && this.streamEnded) {
        this.finishTurnPlayback();
      }
    };

    try {
      source.start(scheduledStart);
      return true;
    } catch {
      this.activeSources.delete(source);
      this.totalScheduledSec = Math.max(0, this.totalScheduledSec - buffer.duration);
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      return false;
    }
  }

  markStreamEnded() {
    this.streamEnded = true;
    if (this.activeSources.size === 0) {
      this.finishTurnPlayback();
      return;
    }
    const ctx = this.getAudioContext();
    const remainingMs = ctx ? Math.max(0, Math.round((this.nextPlayTime - ctx.currentTime) * 1000)) : 0;
    const epochAtMark = this.playbackEpoch;
    if (this.endWatchdogTimer) {
      clearTimeout(this.endWatchdogTimer);
    }
    this.endWatchdogTimer = setTimeout(() => {
      if (this.playbackEpoch !== epochAtMark || !this.streamEnded) return;
      this.endWatchdogTimer = null;
      this.stopAll();
    }, Math.max(1500, remainingMs + 1000));
  }

  stopAll() {
    this.playbackEpoch += 1;
    this.streamEnded = false;
    this.startedInTurn = false;
    this.nextPlayTime = 0;
    this.turnStartTime = null;
    this.totalScheduledSec = 0;
    if (this.endWatchdogTimer) {
      clearTimeout(this.endWatchdogTimer);
      this.endWatchdogTimer = null;
    }
    const sources = [...this.activeSources];
    this.activeSources.clear();
    for (const source of sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // already stopped
      }
      try {
        source.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.speaking) {
      this.speaking = false;
      this.onSpeakingChange(false);
    }
  }

  private finishTurnPlayback() {
    if (this.endWatchdogTimer) {
      clearTimeout(this.endWatchdogTimer);
      this.endWatchdogTimer = null;
    }
    this.nextPlayTime = 0;
    this.turnStartTime = null;
    this.totalScheduledSec = 0;
    if (this.speaking) {
      this.speaking = false;
      this.onSpeakingChange(false);
    }
  }
}
