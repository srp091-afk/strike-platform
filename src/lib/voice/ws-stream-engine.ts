/**
 * Клиентский движок двустороннего потокового WebSocket-пайплайна:
 * - Входящий канал: потоковый PCM16 -> OpenAI Realtime Transcription WS (delta + completed + server_vad)
 * - Исходящий канал: потоковые дельты текста -> ElevenLabs Multi-Context TTS WS -> бесшовный Web Audio PCM-плеер
 */

export type SttWsTokenPayload = {
  token: string;
  expiresAt?: number;
  url: string;
  sampleRate: number;
};

export type TtsWsTokenPayload = {
  token: string;
  voiceId: string;
  modelId: string;
  outputFormat: string;
  sampleRate: number;
  voiceSettings: Record<string, number | boolean>;
  languageCode?: string | null;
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
const ELEVENLABS_WS_COMPATIBLE_MODELS = new Set([
  "eleven_flash_v2_5",
  "eleven_multilingual_v2",
  "eleven_turbo_v2_5",
]);

const STT_HALLUCINATION_RE =
  /^(?:\W*(?:продолжение следует|субтитры\b.*|редактор субтитров.*|спасибо за просмотр|thanks? for watching|thank you for watching|subtitles by.*|amara\.org.*)\W*)$/i;

/**
 * Выбирает TTS-модель ElevenLabs, гарантированно поддерживающую `multi-stream-input` WebSocket.
 * Модели семейства `eleven_v4*` / `eleven_v3*` на WS-эндпоинтах ElevenLabs закрывают сокет (1006),
 * поэтому для потокового WebSocket-синтеза автоматически используется `eleven_flash_v2_5`.
 */
export function resolveElevenLabsWsTtsModel(requestedModel?: string | null): string {
  const clean = typeof requestedModel === "string" ? requestedModel.trim() : "";
  if (clean && ELEVENLABS_WS_COMPATIBLE_MODELS.has(clean)) {
    return clean;
  }
  return "eleven_flash_v2_5";
}

export function isSttHallucination(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  return STT_HALLUCINATION_RE.test(clean);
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

export function base64ToFloat32Pcm(base64: string): Float32Array {
  if (!base64) return new Float32Array(0);
  let bytes: Uint8Array;
  if (typeof atob === "function") {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else {
    const buf = Buffer.from(base64, "base64");
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  const sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount === 0) return new Float32Array(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Нарезает потоковые токены LLM на естественные речевые порции для отправки
 * в один живой `context_id` ElevenLabs WS без потери просодии и с быстрым первым звуком.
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
      const minPunctChars = isFirst ? 14 : 24;
      const minSpaceChars = isFirst ? 28 : 42;

      const punctMatch = this.buffer.match(/[.!?…,:;—–]\s/u);
      if (punctMatch && punctMatch.index !== undefined) {
        const cut = punctMatch.index + punctMatch[0].length;
        if (cut >= minPunctChars) {
          const piece = this.buffer.slice(0, cut);
          this.buffer = this.buffer.slice(cut);
          this.emittedCount += 1;
          out.push(piece);
          continue;
        }
      }

      if (this.buffer.length >= minSpaceChars) {
        const lastSpace = this.buffer.lastIndexOf(" ");
        if (lastSpace >= minPunctChars) {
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
    this.chunkSamples = options.chunkSamples ?? 2400; // 100 ms при 24 кГц
    this.maxReconnects = options.maxReconnects ?? 2;
    this.nowFn = options.nowFn ?? (() => performance.now());
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WS_READY_OPEN && this.sessionReady);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.pcmAccum = new Int16Array(0);
      this.pendingChunks = [];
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
            this.onSpeechStarted?.(this.nowFn());
            return;
          }

          if (eventType === "input_audio_buffer.speech_stopped") {
            this.lastSpeechStoppedAtMs = this.nowFn();
            this.onSpeechStopped?.(this.lastSpeechStoppedAtMs);
            return;
          }

          if (eventType === "conversation.item.input_audio_transcription.delta") {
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
    if (this.disposed || this.muted || pcm.length === 0) return;

    const merged = new Int16Array(this.pcmAccum.length + pcm.length);
    merged.set(this.pcmAccum, 0);
    merged.set(pcm, this.pcmAccum.length);

    let offset = 0;
    while (merged.length - offset >= this.chunkSamples) {
      const slice = merged.subarray(offset, offset + this.chunkSamples);
      offset += this.chunkSamples;
      const b64 = pcm16ToBase64(slice);
      if (b64) {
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
    if (this.pendingChunks.length >= 15) {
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
    return this.tokenInfo?.modelId ?? "eleven_flash_v2_5";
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

    if (this.isOpen() && (!normalizedLang || normalizedLang === this.currentLanguage || !this.currentLanguage)) {
      return true;
    }

    if (this.isOpen() && normalizedLang && normalizedLang !== this.currentLanguage) {
      this.tearDownSocket("language_switch");
    }

    if (this.connectPromise) return this.connectPromise;

    const run = (async () => {
      const payload = await this.fetchToken(normalizedLang ?? undefined).catch(() => null);
      if (this.disposed || !payload?.token || !payload.voiceId) {
        return false;
      }

      const qs = new URLSearchParams({
        model_id: payload.modelId,
        output_format: payload.outputFormat || "pcm_24000",
        inactivity_timeout: "180",
        single_use_token: payload.token,
      });
      const langToUse = payload.languageCode ?? normalizedLang;
      if (langToUse) {
        qs.set("language_code", langToUse);
      }
      const wsUrl = `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(payload.voiceId)}/multi-stream-input?${qs.toString()}`;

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
        this.tokenInfo = payload;
        this.currentLanguage = langToUse ?? null;

        ws.onopen = () => {
          if (this.disposed || this.ws !== ws) {
            finish(false);
            return;
          }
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
          if (typeof msg.audio === "string" && msg.audio.length > 0) {
            const samples = base64ToFloat32Pcm(msg.audio);
            if (samples.length > 0) {
              const isFirstChunk = meta ? !meta.receivedAudio : true;
              const firstAudioMs = meta ? Math.max(0, Math.round(this.nowFn() - meta.startedAt)) : 0;
              if (meta) {
                meta.receivedAudio = true;
                meta.chunkCount += 1;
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
            this.contextMeta.delete(cid);
            if (this.activeContextId === cid) this.activeContextId = null;
            this.onContextError?.(cid, errStr);
            return;
          }

          if (msg.isFinal === true) {
            this.contextMeta.delete(cid);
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
            this.contextMeta.clear();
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

    const ok = await this.ensureConnected(languageCode);
    if (!ok || !this.ws || this.ws.readyState !== WS_READY_OPEN || !this.tokenInfo || this.cancelledContexts.has(contextId)) {
      return false;
    }

    this.activeContextId = contextId;
    this.contextMeta.set(contextId, {
      startedAt: this.nowFn(),
      receivedAudio: false,
      chunkCount: 0,
      sampleRate: this.tokenInfo.sampleRate || 24_000,
    });

    try {
      this.ws.send(
        JSON.stringify({
          context_id: contextId,
          text: " ",
          voice_settings: this.tokenInfo.voiceSettings,
          generation_config: { chunk_length_schedule: [50, 90, 120, 150] },
        }),
      );
      return true;
    } catch {
      this.contextMeta.delete(contextId);
      if (this.activeContextId === contextId) this.activeContextId = null;
      return false;
    }
  }

  pushText(contextId: string, text: string, flush = false): boolean {
    if (this.disposed || this.cancelledContexts.has(contextId)) return false;
    if (!text || !this.ws || this.ws.readyState !== WS_READY_OPEN) return false;
    if (!this.contextMeta.has(contextId)) return false;
    try {
      this.ws.send(
        JSON.stringify({
          context_id: contextId,
          text,
          ...(flush ? { flush: true } : {}),
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  finishContext(contextId: string) {
    if (this.disposed || this.cancelledContexts.has(contextId)) return;
    if (!this.ws || this.ws.readyState !== WS_READY_OPEN) return;
    if (!this.contextMeta.has(contextId)) return;
    try {
      this.ws.send(JSON.stringify({ context_id: contextId, text: "", flush: true }));
      this.ws.send(JSON.stringify({ context_id: contextId, close_context: true }));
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
    this.contextMeta.delete(contextId);
    if (this.activeContextId === contextId) {
      this.activeContextId = null;
    }
    if (this.ws && this.ws.readyState === WS_READY_OPEN) {
      try {
        this.ws.send(JSON.stringify({ context_id: contextId, close_context: true }));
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
    this.contextMeta.clear();
    this.tearDownSocket("client_close");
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
 * Бесшовный потоковый Web Audio планировщик PCM-чанков (sample-accurate scheduling).
 * Проигрывает поступающие 24 кГц PCM-фреймы без склеек и мгновенно гасит все ноды при перебивании.
 */
export class PcmStreamAudioPlayer {
  private readonly getAudioContext: () => AudioContext | null;
  private readonly getOutputNode: () => AudioNode | null;
  private readonly getAnalyserNode?: () => AnalyserNode | null;
  private readonly onSpeakingChange: (speaking: boolean) => void;
  private readonly onFirstAudioStarted?: () => void;
  private readonly onRmsMeasured?: (samples: Float32Array) => void;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private speaking = false;
  private streamEnded = false;
  private startedInTurn = false;
  private playbackEpoch = 0;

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

  beginTurn() {
    this.playbackEpoch += 1;
    this.streamEnded = false;
    this.startedInTurn = false;
    this.nextPlayTime = 0;
  }

  enqueuePcm(samples: Float32Array, sampleRate = 24_000): boolean {
    if (samples.length === 0) return false;
    const ctx = this.getAudioContext();
    const output = this.getOutputNode();
    if (!ctx || !output) return false;

    void ctx.resume();
    this.streamEnded = false;
    this.onRmsMeasured?.(samples);

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const scheduledStart = Math.max(ctx.currentTime + 0.015, this.nextPlayTime);
    this.nextPlayTime = scheduledStart + buffer.duration;

    let clipGain: GainNode | null = null;
    if (!this.startedInTurn) {
      this.startedInTurn = true;
      clipGain = ctx.createGain();
      clipGain.gain.setValueAtTime(0.08, scheduledStart);
      clipGain.gain.linearRampToValueAtTime(1.0, scheduledStart + Math.min(0.012, buffer.duration * 0.4));
      source.connect(clipGain);
      clipGain.connect(output);
    } else {
      source.connect(output);
    }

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
      if (clipGain) {
        try {
          clipGain.disconnect();
        } catch {
          // ignore
        }
      }
      if (this.playbackEpoch !== epochAtSchedule) return;
      if (this.activeSources.size === 0 && this.streamEnded) {
        this.nextPlayTime = 0;
        if (this.speaking) {
          this.speaking = false;
          this.onSpeakingChange(false);
        }
      }
    };

    try {
      source.start(scheduledStart);
      return true;
    } catch {
      this.activeSources.delete(source);
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      if (clipGain) {
        try {
          clipGain.disconnect();
        } catch {
          // ignore
        }
      }
      return false;
    }
  }

  markStreamEnded() {
    this.streamEnded = true;
    if (this.activeSources.size === 0) {
      this.nextPlayTime = 0;
      if (this.speaking) {
        this.speaking = false;
        this.onSpeakingChange(false);
      }
    }
  }

  stopAll() {
    this.playbackEpoch += 1;
    this.streamEnded = false;
    this.startedInTurn = false;
    this.nextPlayTime = 0;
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
}
