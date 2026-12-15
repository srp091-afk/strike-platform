"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  AdaptiveVad,
  AudioPlaybackQueue,
  BackchannelTracker,
  NdjsonChatStreamParser,
  SentenceStreamSplitter,
  ThinkingFillerGate,
  UtteranceContinuationBuffer,
  VOICE_PLAYBACK_GAIN,
  VOICE_TIMEOUTS_MS,
  VoiceTurnCoordinator,
  computeGainTrimForRms,
  findVoiceClipTrimBounds,
  getBackchannelVoiceThreshold,
  linkAbortSignal,
  measureVoiceActiveRms,
  startsWithVoiceAck,
  stripRedundantLeadingAck,
  validateVoiceAudioBlobMeta,
} from "@/lib/voice/audio-engine";
import {
  ElevenLabsMultiStreamTtsClient,
  PcmStreamAudioPlayer,
  RealtimeSttWsClient,
  StreamingTtsTextChunker,
  downsampleFloat32ToPcm16,
  looksLikeIncompleteUtterance,
  type SttWsTokenPayload,
  type TtsWsTokenPayload,
  type WsTokensResponsePayload,
} from "@/lib/voice/ws-stream-engine";
import {
  BACKCHANNEL_TIMING_MS,
  type BackchannelContextKind,
  computeThinkingFillerWaitMs,
  detectUtteranceLanguage,
  extractClientNameFromHistory,
  formatSilenceReengagePhrase,
  pickNextFillerPhrase,
  resolveBackchannelPhrases,
  resolveFillerLanguage,
  resolveSilenceReengagePhrases,
  resolveThinkingFillerPhrases,
  selectContextualBackchannelPhrase,
  shouldAllowThinkingFillerForUtterance,
} from "@/lib/voice/fillers";
import {
  FOLEY_TIMINGS,
  FoleyScheduler,
  VoiceAmbienceEngine,
} from "@/lib/voice/ambience-engine";
import { VoiceSessionRecorder } from "@/lib/voice/session-recorder";
import { DEMO_LANGUAGES } from "@/lib/voice/demo-i18n";
import type { VoiceActionCardData } from "@/lib/voice/action-cards";
import { sanitizeTextForTts } from "@/lib/voice/widget-message";
import type {
  VoiceAmbiencePreset,
  VoiceBackchannelingConfig,
  VoiceSilenceReengageConfig,
  VoiceSpeechPresetId,
  VoiceThinkingFillersConfig,
} from "@/lib/voice/types";

export type VoiceChatMessage = { role: "user" | "assistant"; content: string };

export type VoiceWidgetMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  source: "voice" | "text";
  streaming?: boolean;
};

export type SpeechPlaybackSnapshot = {
  activeMessageId: string | null;
  speaking: boolean;
  elapsedSec: number;
  scheduledDurationSec: number;
  streamEnded: boolean;
  completed: boolean;
};

export type VoiceSessionTarget =
  | { kind: "widget"; agentId: string; embedOrigin?: string | null; previewMode?: boolean }
  | { kind: "demo"; slug: string };

export type VoiceSessionDemoMessages = {
  micDenied: string;
  listening: string;
  endedIdle: string;
  sessionFailed: string;
  sessionLimitReached: string;
  sttFailed: string;
  chatFailed: string;
  streamTimeout: string;
  expired: string;
  disabled: string;
};

export type UseVoiceSessionConfig = {
  target: VoiceSessionTarget;
  greetingText: string;
  allowInterruptions: boolean;
  silenceTimeoutMs: number;
  idleTimeoutSec: number;
  maxSessionSeconds: number;
  language: string;
  preferredLanguage?: string | null;
  prepareGreeting?: () => Promise<string | null>;
  demoMessages?: Partial<VoiceSessionDemoMessages>;
  voiceId?: string;
  ttsModel?: string;
  speechPreset: VoiceSpeechPresetId | null;
  thinkingFillers: VoiceThinkingFillersConfig;
  backchanneling: VoiceBackchannelingConfig;
  silenceReengage: VoiceSilenceReengageConfig;
  ambiencePreset?: VoiceAmbiencePreset;
  ambienceVolume?: number;
  foleyTypingThinking?: boolean;
  foleyTypingNotes?: boolean;
  foleyActionClick?: boolean;
  foleyCallConnect?: boolean;
  onSessionStarted?: (info: { sessionId: string }) => void;
  onLeadCaptured?: (info: { sessionId: string | null }) => void;
  onActionCardReceived?: (card: VoiceActionCardData) => void;
  onSessionEnded?: (info: { sessionId: string | null; durationSeconds: number; status: "completed" | "limit_reached" }) => void;
};

type CachedAudioClip = {
  blob: Blob;
  url: string;
  durationSec: number | null;
  activeRms: number | null;
  gainTrim: number;
  audioBuffer: AudioBuffer | null;
  trimStartSec: number;
  trimDurationSec: number | null;
};

type QueuedPlaybackClip = {
  url: string;
  gainMultiplier?: number;
  audioBuffer?: AudioBuffer | null;
  trimStartSec?: number;
  trimDurationSec?: number | null;
  streamResponse?: Response;
  isFirstChunk?: boolean;
};

type PerfMark = {
  vadSilenceMs: number;
  sttMs: number;
  sttSrvMs: number;
  sttAuthMs: number;
  sttModel: string;
  ragMs: number;
  chatAuthMs: number;
  chatStartAt: number;
  ttftMs: number;
  firstSentenceMs: number;
  tts1Ms: number;
  tts1TtfbMs: number;
  tts1SrvMs: number;
  tts1AuthMs: number;
  tts1Mode: "mse" | "buf" | "ws" | "";
  ttsModel: string;
  bridgeUsed: string;
  chunksCount: number;
  logged: boolean;
};

type ActiveWsTtsTurn = {
  contextId: string;
  receivedAudio: boolean;
  done: boolean;
  failed: boolean;
  resolveWaiter: (() => void) | null;
  onFallback: ((reason: string) => void) | null;
  pendingAudioWhileBridge: Array<{ samples: Float32Array; sampleRate: number }>;
  drainingBridge: boolean;
};

function parseServerTimingMetric(headerValue: string | null, metricName: string): number {
  if (!headerValue) return 0;
  const escaped = metricName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = headerValue.match(new RegExp(`(?:^|,)\\s*${escaped};dur=(\\d+(?:\\.\\d+)?)`, "i"));
  return match ? Math.round(Number(match[1])) : 0;
}

const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const VAD_SAMPLE_INTERVAL_MS = 40;
const MIC_DENIED = "Доступ к микрофону запрещён. Разрешите его в настройках браузера.";
const VISITOR_WIDGET_PREFIX = "strike-voice-visitor:";
const VISITOR_DEMO_PREFIX = "strike-voice-demo-visitor:";

type BrowserSpeechRecognitionResultItem = {
  transcript?: string;
};

type BrowserSpeechRecognitionResult = {
  isFinal?: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionResultItem | undefined;
};

type BrowserSpeechRecognitionEvent = {
  resultIndex?: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
};

type BrowserSpeechRecognitionErrorEvent = {
  error?: string;
};

type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const SPEECH_RECOGNITION_LANGS: Readonly<Record<string, string>> = {
  auto: "ru-RU",
  ...Object.fromEntries(DEMO_LANGUAGES.map((item) => [item.code, item.bcp47])),
};

function getBrowserSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const host = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

function resolveSpeechRecognitionLang(configLanguage: string): string {
  const key = configLanguage.trim().toLowerCase();
  return SPEECH_RECOGNITION_LANGS[key] ?? "ru-RU";
}

function normalizeEchoWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isLikelyBackchannelEcho(newTail: string, lastBackchannelPhrase: string | null): boolean {
  const tailWords = normalizeEchoWords(newTail);
  if (tailWords.length === 0) return true;
  if (tailWords.length > 2) return false;
  if (!lastBackchannelPhrase) return false;
  const bcWords = new Set(normalizeEchoWords(lastBackchannelPhrase));
  return tailWords.every((word) => bcWords.has(word));
}

function getVisitorId(target: VoiceSessionTarget): string {
  const key =
    target.kind === "demo"
      ? `${VISITOR_DEMO_PREFIX}${target.slug}`
      : `${VISITOR_WIDGET_PREFIX}${target.agentId}`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

function subscribeNoop() {
  return () => undefined;
}

function getClientMediaSupport() {
  return typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

async function readChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
  parentSignal: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    if (parentSignal.aborted) {
      onAbort();
      return;
    }
    parentSignal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      reject(new Error("Превышено время ожидания потока ответа."));
    }, timeoutMs);
  });

  try {
    return await Promise.race([reader.read(), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function useVoiceSession(config: UseVoiceSessionConfig) {
  const [isRecording, setIsRecording] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [interim, setInterim] = useState("");
  const [lastReply, setLastReply] = useState("");
  const [idleNotice, setIdleNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [checkInAttempts, setCheckInAttempts] = useState(0);
  const [isBooting, setIsBooting] = useState(false);
  const [messages, setMessages] = useState<VoiceWidgetMessage[]>([]);
  const [isMuted, setIsMuted] = useState(false);
  const [isMicPaused, setIsMicPaused] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const [activeSpokenMessageId, setActiveSpokenMessageId] = useState<string | null>(null);
  const [activeActionCard, setActiveActionCard] = useState<VoiceActionCardData | null>(null);

  const dismissActionCard = useCallback(() => {
    setActiveActionCard(null);
  }, []);

  const supported = useSyncExternalStore(subscribeNoop, getClientMediaSupport, () => true);

  const configRef = useRef(config);
  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const historyRef = useRef<VoiceChatMessage[]>([]);
  const msgSeqRef = useRef(0);
  const pendingUserMsgIdRef = useRef<string | null>(null);
  const isMutedRef = useRef(false);
  const masterOutGainRef = useRef<GainNode | null>(null);
  const activeSpokenMessageIdRef = useRef<string | null>(null);
  const speechPlaybackModeRef = useRef<"ws" | "http" | "preview" | "none">("none");
  const speechCompletedRef = useRef(true);
  const httpElapsedCompletedSecRef = useRef(0);
  const httpClipStartedAtCtxRef = useRef<number | null>(null);
  const httpClipStartedAtPerfRef = useRef<number | null>(null);
  const httpClipDurationSecRef = useRef(0);
  const httpQueuedTotalSecRef = useRef(0);
  const httpStreamEndedRef = useRef(false);
  const previewSpeechStartedAtRef = useRef<number | null>(null);
  const previewSpeechDurationSecRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const sessionStartRef = useRef<number | null>(null);
  const sessionPromiseRef = useRef<Promise<string | null> | null>(null);
  const sessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRecorderRef = useRef<VoiceSessionRecorder | null>(null);

  const limitReachedRef = useRef(false);
  const micOnRef = useRef(false);
  const isBootingRef = useRef(false);
  const isRecordingRef = useRef(false);
  const isReplyingRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const userSpeakingRef = useRef(false);
  const isCheckInTurnRef = useRef(false);

  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micRafRef = useRef<number | null>(null);
  const recorderCtrlRef = useRef<{ stop: (send: boolean) => void; getSnapshotBlob?: () => Blob | null } | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mainGainRef = useRef<GainNode | null>(null);
  const bcGainRef = useRef<GainNode | null>(null);
  const limiterRef = useRef<DynamicsCompressorNode | null>(null);
  const bcAudioConnectedRef = useRef(false);
  const lastPlaybackStartAtRef = useRef(0);

  const fillerCacheRef = useRef<Map<string, CachedAudioClip>>(new Map());
  const lastFillerRef = useRef<string | null>(null);
  const cancelFillerRef = useRef<(() => void) | null>(null);
  const preloadInFlightRef = useRef(false);
  const thinkingBridgeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const thinkingBridgeGainRef = useRef<GainNode | null>(null);
  const thinkingBridgeDoneRef = useRef<Promise<void> | null>(null);
  const thinkingBridgeResolveRef = useRef<(() => void) | null>(null);
  const thinkingBridgeWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const backchannelAudioRef = useRef<HTMLAudioElement | null>(null);
  const backchannelSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const backchannelShotGainRef = useRef<GainNode | null>(null);
  const backchannelAbortRef = useRef<AbortController | null>(null);
  const backchannelPlayingRef = useRef(false);
  const backchannelGuardUntilRef = useRef(0);
  const backchannelWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backchannelFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backchannelStartedAtRef = useRef(0);
  const backchannelResumeHoldMsRef = useRef(0);
  const lastBackchannelPhraseRef = useRef<string | null>(null);
  const lastBackchannelAtRef = useRef(0);
  const lastAckPhraseRef = useRef<string | null>(null);
  const lastCommittedSpeechMsRef = useRef(0);
  const lastCommittedAtRef = useRef(0);
  const mainVoiceActiveRmsRef = useRef<number | null>(null);

  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const srHadResultRef = useRef(false);
  const srFatalErrorRef = useRef(false);
  const srBaselineWordsBeforeBcRef = useRef(0);
  const partialSttAbortRef = useRef<AbortController | null>(null);
  const partialSttInFlightRef = useRef(false);
  const lastPartialSttAtRef = useRef(0);

  const activeSttPromiseRef = useRef<Promise<string> | null>(null);
  const pendingUserMessageRef = useRef<VoiceChatMessage | null>(null);
  const continuationBufferRef = useRef<UtteranceContinuationBuffer>(new UtteranceContinuationBuffer());

  const userIdleSinceRef = useRef<number | null>(null);
  const lastUserSpeechActivityAtRef = useRef(0);
  const activeLanguageRef = useRef<string>(
    resolveFillerLanguage(config.preferredLanguage || config.language, config.greetingText, "ru"),
  );
  const lastCheckInPhraseRef = useRef<string | null>(null);
  const perfRef = useRef<PerfMark | null>(null);

  const sttWsClientRef = useRef<RealtimeSttWsClient | null>(null);
  const ttsWsClientRef = useRef<ElevenLabsMultiStreamTtsClient | null>(null);
  const pcmPlayerRef = useRef<PcmStreamAudioPlayer | null>(null);
  const wsSttActiveRef = useRef(false);
  const wsTtsEnabledRef = useRef(false);
  const wsTtsConsecutiveFailsRef = useRef(0);
  const echoTailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsMergeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsSpeechStoppedAtRef = useRef(0);
  const latestMicRmsRef = useRef(0);
  const wsTurnSeqRef = useRef(0);
  const activeWsTtsTurnRef = useRef<ActiveWsTtsTurn | null>(null);
  const micCaptureCleanupRef = useRef<(() => void) | null>(null);
  const runWsUserTurnRef = useRef<(text: string, sttLatencyMs: number) => void>(() => undefined);
  const interruptAgentRef = useRef<(options?: { resumeListening?: boolean; preSeedVoice?: boolean }) => void>(
    () => undefined,
  );
  const markSessionLimitRef = useRef<(message: string) => void>(() => undefined);

  const vadRef = useRef<AdaptiveVad>(new AdaptiveVad({ silenceTimeoutMs: config.silenceTimeoutMs }));
  const backchannelTrackerRef = useRef<BackchannelTracker>(new BackchannelTracker());
  const thinkingFillerGateRef = useRef<ThinkingFillerGate>(
    new ThinkingFillerGate({ probability: 0.55, cooldownTurns: 1, cooldownMs: 8_000 }),
  );
  const foleySchedulerRef = useRef<FoleyScheduler>(new FoleyScheduler());
  const ambienceEngineRef = useRef<VoiceAmbienceEngine | null>(null);
  const userSpeechStartedAtRef = useRef(0);

  const getAmbienceEngine = useCallback(() => {
    if (!ambienceEngineRef.current) {
      ambienceEngineRef.current = new VoiceAmbienceEngine({
        getContext: () => audioCtxRef.current,
        getDestination: (ctx) => masterOutGainRef.current ?? ctx.destination,
      });
    }
    return ambienceEngineRef.current;
  }, []);

  useEffect(() => {
    if (!isRecordingRef.current) return;
    ambienceEngineRef.current?.updateAmbience(config.ambiencePreset ?? "none", config.ambienceVolume ?? 25);
  }, [config.ambiencePreset, config.ambienceVolume]);

  useEffect(() => {
    if (!isRecordingRef.current) return;
    const preview = config.target.kind === "widget" && config.target.previewMode;
    if (config.foleyActionClick && !isMuted && !preview) {
      getAmbienceEngine().startRegularClicks();
    } else {
      ambienceEngineRef.current?.stopRegularClicks();
    }
  }, [config.foleyActionClick, config.target, getAmbienceEngine, isMuted]);

  useEffect(() => {
    vadRef.current.setSilenceTimeoutMs(config.silenceTimeoutMs);
  }, [config.silenceTimeoutMs]);

  useEffect(() => {
    const nextLang = resolveFillerLanguage(
      config.preferredLanguage || config.language,
      historyRef.current.length === 0 ? config.greetingText : "",
      activeLanguageRef.current,
    );
    activeLanguageRef.current = nextLang;
    if (speechRecRef.current) {
      speechRecRef.current.lang = resolveSpeechRecognitionLang(nextLang);
    }
  }, [config.greetingText, config.language, config.preferredLanguage]);

  const setReplyingState = useCallback((next: boolean) => {
    isReplyingRef.current = next;
    setIsReplying(next);
    if (next) {
      ambienceEngineRef.current?.cancelNotesBurst(60);
    }
  }, []);

  const setSpeakingState = useCallback((next: boolean) => {
    isSpeakingRef.current = next;
    setIsSpeaking(next);
    ambienceEngineRef.current?.setDucked(next);
    if (next) {
      foleySchedulerRef.current.markSpeechStarted();
      ambienceEngineRef.current?.cancelThinkingTyping(95);
      ambienceEngineRef.current?.cancelNotesBurst(60);
    }
  }, []);

  const syncSttEchoShield = useCallback((speaking: boolean) => {
    const sttClient = sttWsClientRef.current;
    if (!sttClient || !wsSttActiveRef.current) return;
    if (echoTailTimerRef.current) {
      clearTimeout(echoTailTimerRef.current);
      echoTailTimerRef.current = null;
    }
    if (wsMergeTimerRef.current) {
      clearTimeout(wsMergeTimerRef.current);
      wsMergeTimerRef.current = null;
    }
    if (speaking) {
      sttClient.setMuted(true);
      return;
    }
    // Короткий 140-мс хвост затухания динамика перед снятием mute, чтобы эхо последней фразы не улетело в STT.
    echoTailTimerRef.current = setTimeout(() => {
      echoTailTimerRef.current = null;
      if (!micOnRef.current || !wsSttActiveRef.current) return;
      if (
        pcmPlayerRef.current?.isSpeaking() ||
        playbackQueueRef.current?.isSpeaking() ||
        Boolean(thinkingBridgeDoneRef.current)
      ) {
        return;
      }
      sttWsClientRef.current?.unmute({ flushPreRollMs: 0 });
    }, 140);
  }, []);

  const beginSpokenMessage = useCallback(
    (messageId: string, mode: "ws" | "http" | "preview", previewDurationSec = 0) => {
      activeSpokenMessageIdRef.current = messageId;
      setActiveSpokenMessageId(messageId);
      speechPlaybackModeRef.current = mode;
      speechCompletedRef.current = false;
      httpElapsedCompletedSecRef.current = 0;
      httpClipStartedAtCtxRef.current = null;
      httpClipStartedAtPerfRef.current = null;
      httpClipDurationSecRef.current = 0;
      httpQueuedTotalSecRef.current = 0;
      httpStreamEndedRef.current = false;
      previewSpeechStartedAtRef.current = mode === "preview" ? performance.now() : null;
      previewSpeechDurationSecRef.current = mode === "preview" ? previewDurationSec : 0;
    },
    [],
  );

  const completeSpokenMessage = useCallback(() => {
    speechCompletedRef.current = true;
    httpClipStartedAtCtxRef.current = null;
    httpClipStartedAtPerfRef.current = null;
    httpClipDurationSecRef.current = 0;
    previewSpeechStartedAtRef.current = null;
  }, []);

  const getSpeechPlaybackSnapshot = useCallback((): SpeechPlaybackSnapshot => {
    const activeId = activeSpokenMessageIdRef.current;
    const mode = speechPlaybackModeRef.current;
    if (!activeId || mode === "none" || speechCompletedRef.current) {
      return {
        activeMessageId: activeId,
        speaking: false,
        elapsedSec: 0,
        scheduledDurationSec: 0,
        streamEnded: true,
        completed: speechCompletedRef.current,
      };
    }

    if (mode === "ws") {
      const metrics = pcmPlayerRef.current?.getPlaybackMetrics();
      if (!metrics) {
        return {
          activeMessageId: activeId,
          speaking: isSpeakingRef.current,
          elapsedSec: 0,
          scheduledDurationSec: 0,
          streamEnded: false,
          completed: false,
        };
      }
      return {
        activeMessageId: activeId,
        speaking: metrics.speaking || isSpeakingRef.current,
        elapsedSec: metrics.elapsedSec,
        scheduledDurationSec: metrics.scheduledDurationSec,
        streamEnded: metrics.streamEnded,
        completed: false,
      };
    }

    if (mode === "preview") {
      const started = previewSpeechStartedAtRef.current;
      const elapsedSec = started !== null ? Math.max(0, (performance.now() - started) / 1000) : 0;
      return {
        activeMessageId: activeId,
        speaking: isSpeakingRef.current,
        elapsedSec,
        scheduledDurationSec: previewSpeechDurationSecRef.current,
        streamEnded: true,
        completed: false,
      };
    }

    const ctx = audioCtxRef.current;
    let currentClipElapsed = 0;
    if (httpClipStartedAtCtxRef.current !== null && ctx) {
      currentClipElapsed = Math.max(0, ctx.currentTime - httpClipStartedAtCtxRef.current);
    } else if (httpClipStartedAtPerfRef.current !== null) {
      currentClipElapsed = Math.max(0, (performance.now() - httpClipStartedAtPerfRef.current) / 1000);
    }
    if (httpClipDurationSecRef.current > 0) {
      currentClipElapsed = Math.min(httpClipDurationSecRef.current, currentClipElapsed);
    }
    return {
      activeMessageId: activeId,
      speaking: isSpeakingRef.current,
      elapsedSec: httpElapsedCompletedSecRef.current + currentClipElapsed,
      scheduledDurationSec: httpQueuedTotalSecRef.current,
      streamEnded: httpStreamEndedRef.current,
      completed: false,
    };
  }, []);

  const syncCombinedSpeakingState = useCallback(() => {
    const wasSpeaking = isSpeakingRef.current;
    const queueSpeaking = playbackQueueRef.current?.isSpeaking() ?? false;
    const pcmSpeaking = pcmPlayerRef.current?.isSpeaking() ?? false;
    const anySpeaking = queueSpeaking || pcmSpeaking;
    setSpeakingState(anySpeaking);
    syncSttEchoShield(anySpeaking);
    if (wasSpeaking && !anySpeaking && !isReplyingRef.current) {
      completeSpokenMessage();
    }
  }, [completeSpokenMessage, setSpeakingState, syncSttEchoShield]);

  const setUserSpeakingState = useCallback((next: boolean, label = "") => {
    userSpeakingRef.current = next;
    setUserSpeaking(next);
    setInterim(next ? label || configRef.current.demoMessages?.listening || "Слушаю…" : "");
  }, []);

  const applyFadeInGain = useCallback((gainNode: GainNode | null, targetGain: number) => {
    const context = audioCtxRef.current;
    if (!context || !gainNode) return;
    const now = context.currentTime;
    gainNode.gain.cancelScheduledValues(now);
    gainNode.gain.setValueAtTime(Math.max(0.001, targetGain * 0.12), now);
    gainNode.gain.linearRampToValueAtTime(targetGain, now + VOICE_PLAYBACK_GAIN.fadeInSec);
  }, []);

  const ensureAudio = useCallback((preferredSampleRate = 24_000) => {
    if (!audioRef.current) {
      const audio = new Audio();
      audio.preload = "auto";
      audio.src = SILENT_WAV;
      void audio.play().catch(() => undefined);
      audioRef.current = audio;

      try {
        const Ctx =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          let context: AudioContext;
          try {
            // Инициализируем AudioContext строго под нативную частоту PCM ElevenLabs (24000 Гц),
            // чтобы полностью исключить принудительный ресемплинг в 48 кГц внутри браузера.
            context = new Ctx({ sampleRate: preferredSampleRate });
          } catch {
            context = new Ctx();
          }
          const analyser = context.createAnalyser();
          analyser.fftSize = 256;
          const gain = context.createGain();
          gain.gain.value = VOICE_PLAYBACK_GAIN.main;
          const limiter = context.createDynamicsCompressor();
          limiter.threshold.value = -1.5;
          limiter.knee.value = 4;
          limiter.ratio.value = 4;
          limiter.attack.value = 0.005;
          limiter.release.value = 0.08;
          const masterOut = context.createGain();
          masterOut.gain.value = isMutedRef.current ? 0 : 1;
          const source = context.createMediaElementSource(audio);
          source.connect(analyser);
          source.connect(gain);
          gain.connect(limiter);
          limiter.connect(masterOut);
          masterOut.connect(context.destination);
          audioCtxRef.current = context;
          analyserRef.current = analyser;
          mainGainRef.current = gain;
          limiterRef.current = limiter;
          masterOutGainRef.current = masterOut;
        }
      } catch {
        analyserRef.current = null;
        mainGainRef.current = null;
        limiterRef.current = null;
        masterOutGainRef.current = null;
      }
      if (!audioCtxRef.current) {
        audio.muted = isMutedRef.current;
      }
    }
    void audioCtxRef.current?.resume();

    if (!backchannelAudioRef.current) {
      const bcAudio = new Audio();
      bcAudio.preload = "auto";
      bcAudio.src = SILENT_WAV;
      void bcAudio.play().catch(() => undefined);
      backchannelAudioRef.current = bcAudio;

      const context = audioCtxRef.current;
      const limiter = limiterRef.current;
      if (context && limiter) {
        try {
          const bcSource = context.createMediaElementSource(bcAudio);
          const bcGain = context.createGain();
          bcGain.gain.value = VOICE_PLAYBACK_GAIN.main * VOICE_PLAYBACK_GAIN.backchannelRelative;
          bcSource.connect(bcGain);
          bcGain.connect(limiter);
          bcGainRef.current = bcGain;
          bcAudioConnectedRef.current = true;
          bcAudio.volume = 1;
        } catch {
          bcGainRef.current = null;
          bcAudioConnectedRef.current = false;
          bcAudio.volume = VOICE_PLAYBACK_GAIN.backchannelRelative;
          bcAudio.muted = isMutedRef.current;
        }
      } else {
        bcAudioConnectedRef.current = false;
        bcAudio.volume = VOICE_PLAYBACK_GAIN.backchannelRelative;
        bcAudio.muted = isMutedRef.current;
      }
    }

    return audioRef.current;
  }, []);

  const toggleMute = useCallback(() => {
    const next = !isMutedRef.current;
    isMutedRef.current = next;
    setIsMuted(next);
    const context = audioCtxRef.current;
    if (context && masterOutGainRef.current) {
      masterOutGainRef.current.gain.setValueAtTime(next ? 0 : 1, context.currentTime);
    }
    if (audioRef.current && !audioCtxRef.current) {
      audioRef.current.muted = next;
    }
    if (backchannelAudioRef.current && !bcAudioConnectedRef.current) {
      backchannelAudioRef.current.muted = next;
    }
  }, []);

  if (!pcmPlayerRef.current) {
    pcmPlayerRef.current = new PcmStreamAudioPlayer({
      getAudioContext: () => audioCtxRef.current,
      getOutputNode: () => mainGainRef.current ?? limiterRef.current,
      getAnalyserNode: () => analyserRef.current,
      onSpeakingChange: () => {
        syncCombinedSpeakingState();
      },
      onFirstAudioStarted: () => {
        lastPlaybackStartAtRef.current = performance.now();
        const mark = perfRef.current;
        if (mark && !mark.logged) {
          mark.logged = true;
          const totalFromStop =
            wsSpeechStoppedAtRef.current > 0
              ? Math.round(performance.now() - wsSpeechStoppedAtRef.current)
              : Math.round(performance.now() - mark.chatStartAt) + mark.sttMs;
          console.info(
            `[VoicePerfWS] transport=ws speech_end_to_stt=${mark.sttMs}ms chat_auth=${mark.chatAuthMs}ms rag=${mark.ragMs}ms ttft=${mark.ttftMs}ms tts_ws_first_audio=${mark.tts1TtfbMs}ms(${mark.ttsModel}) speech_end_to_audio=${totalFromStop}ms${mark.bridgeUsed ? ` bridge=${JSON.stringify(mark.bridgeUsed)}` : ""}`,
          );
        }
      },
      onRmsMeasured: (samples) => {
        const measured = measureVoiceActiveRms(samples);
        if (measured !== null) {
          mainVoiceActiveRmsRef.current =
            mainVoiceActiveRmsRef.current === null
              ? measured
              : mainVoiceActiveRmsRef.current * 0.65 + measured * 0.35;
        }
      },
    });
  }

  const playbackQueueRef = useRef<AudioPlaybackQueue<QueuedPlaybackClip> | null>(null);
  if (!playbackQueueRef.current) {
    playbackQueueRef.current = new AudioPlaybackQueue<QueuedPlaybackClip>({
      playClip: async (
        { url, gainMultiplier = 1, audioBuffer, trimStartSec = 0, trimDurationSec = null, streamResponse },
        signal,
      ) => {
        if (signal.aborted) return;

        const bridgePromise = thinkingBridgeDoneRef.current;
        if (bridgePromise) {
          await Promise.race([
            bridgePromise,
            new Promise<void>((resolve) => {
              if (signal.aborted) {
                resolve();
                return;
              }
              signal.addEventListener("abort", () => resolve(), { once: true });
            }),
          ]);
          if (signal.aborted) return;
        }

        const audio = ensureAudio();
        const targetGain = VOICE_PLAYBACK_GAIN.main * gainMultiplier;
        const context = audioCtxRef.current;
        const limiter = limiterRef.current;

        if (streamResponse?.body && typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg")) {
          if (context && mainGainRef.current) {
            mainGainRef.current.gain.setValueAtTime(targetGain, context.currentTime);
          }
          await new Promise<void>((resolve) => {
            let settled = false;
            let msUrl = "";
            let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
            const ms = new MediaSource();
            let sb: SourceBuffer | null = null;
            let playStarted = false;

            const cleanupListeners = () => {
              window.clearTimeout(watchdog);
              signal.removeEventListener("abort", onAbort);
              audio.onplaying = null;
              audio.onended = null;
              audio.onerror = null;
              if (msUrl) {
                URL.revokeObjectURL(msUrl);
                msUrl = "";
              }
            };

            const done = () => {
              if (settled) return;
              settled = true;
              const activeReader = reader;
              reader = null;
              if (activeReader) {
                void activeReader.cancel().catch(() => undefined);
              }
              cleanupListeners();
              resolve();
            };

            const onAbort = () => {
              audio.pause();
              audio.removeAttribute("src");
              audio.load();
              done();
            };

            const watchdog = window.setTimeout(() => {
              audio.pause();
              done();
            }, VOICE_TIMEOUTS_MS.clipPlayback);

            if (signal.aborted) {
              done();
              return;
            }

            const waitForUpdateEnd = (sourceBuffer: SourceBuffer) =>
              new Promise<void>((res, rej) => {
                if (!sourceBuffer.updating || settled || signal.aborted) {
                  res();
                  return;
                }
                const onEnd = () => {
                  sourceBuffer.removeEventListener("updateend", onEnd);
                  sourceBuffer.removeEventListener("error", onErr);
                  res();
                };
                const onErr = () => {
                  sourceBuffer.removeEventListener("updateend", onEnd);
                  sourceBuffer.removeEventListener("error", onErr);
                  rej(new Error("SourceBuffer error"));
                };
                sourceBuffer.addEventListener("updateend", onEnd, { once: true });
                sourceBuffer.addEventListener("error", onErr, { once: true });
              });

            const pumpStream = async () => {
              try {
                if (settled || signal.aborted || ms.readyState !== "open") return;
                sb = ms.addSourceBuffer("audio/mpeg");
                reader = streamResponse.body!.getReader();
                for (;;) {
                  if (settled || signal.aborted) break;
                  const { done: streamDone, value } = await readChunkWithTimeout(
                    reader,
                    VOICE_TIMEOUTS_MS.tts,
                    signal,
                  );
                  if (settled || signal.aborted) break;
                  if (streamDone) {
                    await waitForUpdateEnd(sb);
                    if (!settled && !signal.aborted && ms.readyState === "open") {
                      ms.endOfStream();
                    }
                    break;
                  }
                  if (!value || value.byteLength === 0) continue;
                  await waitForUpdateEnd(sb);
                  if (settled || signal.aborted || ms.readyState !== "open") break;
                  const chunkCopy = new Uint8Array(value.byteLength);
                  chunkCopy.set(value);
                  sb.appendBuffer(chunkCopy);
                  await waitForUpdateEnd(sb);
                  if (!playStarted && !settled && !signal.aborted) {
                    playStarted = true;
                    lastPlaybackStartAtRef.current = performance.now();
                    httpClipStartedAtPerfRef.current = performance.now();
                    void audio.play().catch(done);
                  }
                }
                if (!playStarted && !settled) {
                  done();
                }
              } catch {
                done();
              }
            };

            signal.addEventListener("abort", onAbort, { once: true });
            audio.onplaying = () => {
              if (httpClipStartedAtPerfRef.current === null) {
                httpClipStartedAtPerfRef.current = performance.now();
              }
              applyFadeInGain(mainGainRef.current, targetGain);
            };
            audio.onended = () => {
              if (httpClipStartedAtPerfRef.current !== null) {
                httpElapsedCompletedSecRef.current += Math.max(
                  0,
                  (performance.now() - httpClipStartedAtPerfRef.current) / 1000,
                );
                httpClipStartedAtPerfRef.current = null;
              }
              done();
            };
            audio.onerror = done;
            ms.addEventListener(
              "sourceopen",
              () => {
                void pumpStream();
              },
              { once: true },
            );
            msUrl = URL.createObjectURL(ms);
            audio.src = msUrl;
          });
          return;
        }

        if (audioBuffer && context && limiter) {
          await new Promise<void>((resolve) => {
            let settled = false;
            let watchdog = 0;
            const source = context.createBufferSource();
            const clipGain = context.createGain();

            const cleanup = () => {
              if (watchdog) window.clearTimeout(watchdog);
              signal.removeEventListener("abort", onAbort);
              source.onended = null;
              try {
                source.disconnect();
              } catch {
                // ignore
              }
              try {
                clipGain.disconnect();
              } catch {
                // ignore
              }
            };

            const done = () => {
              if (settled) return;
              settled = true;
              if (!signal.aborted && httpClipDurationSecRef.current > 0) {
                httpElapsedCompletedSecRef.current += httpClipDurationSecRef.current;
              }
              httpClipStartedAtCtxRef.current = null;
              httpClipStartedAtPerfRef.current = null;
              httpClipDurationSecRef.current = 0;
              cleanup();
              resolve();
            };

            const onAbort = () => {
              try {
                source.stop();
              } catch {
                // already stopped
              }
              done();
            };

            if (signal.aborted) {
              cleanup();
              resolve();
              return;
            }

            void context.resume();
            source.buffer = audioBuffer;
            const nowTime = context.currentTime;
            const playDurationSec = trimDurationSec ?? Math.max(0, audioBuffer.duration - trimStartSec);

            clipGain.gain.setValueAtTime(Math.max(0.001, targetGain * 0.12), nowTime);
            clipGain.gain.linearRampToValueAtTime(targetGain, nowTime + VOICE_PLAYBACK_GAIN.fadeInSec);
            if (playDurationSec >= 0.08) {
              const fadeOutSec = 0.014;
              const fadeOutStart = nowTime + Math.max(VOICE_PLAYBACK_GAIN.fadeInSec, playDurationSec - fadeOutSec);
              clipGain.gain.setValueAtTime(targetGain, fadeOutStart);
              clipGain.gain.linearRampToValueAtTime(0.001, fadeOutStart + fadeOutSec);
            }

            if (analyserRef.current) {
              source.connect(analyserRef.current);
            }
            source.connect(clipGain);
            clipGain.connect(limiter);

            signal.addEventListener("abort", onAbort, { once: true });
            watchdog = window.setTimeout(
              onAbort,
              Math.min(VOICE_TIMEOUTS_MS.clipPlayback, Math.max(4000, Math.round((playDurationSec + 2.5) * 1000))),
            );
            source.onended = done;
            lastPlaybackStartAtRef.current = performance.now();
            httpClipStartedAtCtxRef.current = nowTime;
            httpClipStartedAtPerfRef.current = performance.now();
            httpClipDurationSecRef.current = playDurationSec;
            httpQueuedTotalSecRef.current += playDurationSec;
            try {
              source.start(0, trimStartSec, trimDurationSec ?? undefined);
            } catch {
              done();
            }
          });
          return;
        }

        if (context && mainGainRef.current) {
          mainGainRef.current.gain.setValueAtTime(targetGain, context.currentTime);
        }
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(watchdog);
            signal.removeEventListener("abort", onAbort);
            audio.onplaying = null;
            audio.onended = null;
            audio.onerror = null;
            resolve();
          };
          const onAbort = () => {
            audio.pause();
            done();
          };
          const watchdog = window.setTimeout(() => {
            audio.pause();
            done();
          }, VOICE_TIMEOUTS_MS.clipPlayback);

          if (signal.aborted) {
            done();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
          audio.onplaying = () => {
            httpClipStartedAtPerfRef.current = performance.now();
            applyFadeInGain(mainGainRef.current, targetGain);
          };
          audio.onended = () => {
            if (httpClipStartedAtPerfRef.current !== null) {
              httpElapsedCompletedSecRef.current += Math.max(
                0,
                (performance.now() - httpClipStartedAtPerfRef.current) / 1000,
              );
              httpClipStartedAtPerfRef.current = null;
            }
            done();
          };
          audio.onerror = done;
          lastPlaybackStartAtRef.current = performance.now();
          audio.src = url;
          audio.play().catch(done);
        });
      },
      disposeClip: ({ url }) => {
        if (url) URL.revokeObjectURL(url);
      },
      onSpeakingChange: () => {
        syncCombinedSpeakingState();
      },
      onFirstClipStarted: () => {
        const mark = perfRef.current;
        if (mark && !mark.logged) {
          mark.logged = true;
          const totalToAudio = Math.round(performance.now() - mark.chatStartAt) + mark.sttMs;
          const vadInfo = mark.vadSilenceMs > 0 ? `vad=${mark.vadSilenceMs}ms ` : "";
          const sttInfo = mark.sttModel ? `(${mark.sttSrvMs || mark.sttMs}ms,auth=${mark.sttAuthMs}ms,${mark.sttModel})` : "";
          const ragInfo = `chat_auth=${mark.chatAuthMs}ms${mark.ragMs > 0 ? `,rag=${mark.ragMs}ms` : ""}`;
          const ttsInfo = mark.ttsModel
            ? `(ttfb=${mark.tts1TtfbMs}ms,srv=${mark.tts1SrvMs}ms,auth=${mark.tts1AuthMs}ms,${mark.tts1Mode || "buf"},${mark.ttsModel})`
            : "";
          const bridgeInfo = mark.bridgeUsed ? ` bridge=${JSON.stringify(mark.bridgeUsed)}` : "";
          console.info(
            `[VoicePerf] transport=http ${vadInfo}stt=${mark.sttMs}ms${sttInfo} ttft=${mark.ttftMs}ms(${ragInfo}) first_sentence=${mark.firstSentenceMs}ms tts1=${mark.tts1Ms}ms${ttsInfo} chunks=${mark.chunksCount}${bridgeInfo} total_to_audio=${totalToAudio}ms`,
          );
        }
      },
    });
  }

  const coordinatorRef = useRef<VoiceTurnCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = new VoiceTurnCoordinator((nextStatus) => {
      setReplyingState(nextStatus === "thinking");
      if (nextStatus === "listening") {
        userIdleSinceRef.current = null;
      }
    });
  }

  const stopLiveBackchannelTranscript = useCallback(() => {
    const rec = speechRecRef.current;
    speechRecRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore abort errors
      }
    }
    partialSttAbortRef.current?.abort();
    partialSttAbortRef.current = null;
    partialSttInFlightRef.current = false;
    srHadResultRef.current = false;
  }, []);

  const fadeOutAndCancelBackchannel = useCallback((fadeMs = 35) => {
    if (backchannelWatchdogRef.current) {
      clearTimeout(backchannelWatchdogRef.current);
      backchannelWatchdogRef.current = null;
    }
    if (backchannelFadeTimerRef.current) {
      clearTimeout(backchannelFadeTimerRef.current);
      backchannelFadeTimerRef.current = null;
    }
    backchannelAbortRef.current?.abort();
    backchannelAbortRef.current = null;
    backchannelPlayingRef.current = false;
    backchannelGuardUntilRef.current = 0;
    backchannelResumeHoldMsRef.current = 0;
    backchannelStartedAtRef.current = 0;

    const activeSource = backchannelSourceRef.current;
    const activeShotGain = backchannelShotGainRef.current;
    backchannelSourceRef.current = null;
    backchannelShotGainRef.current = null;

    const context = audioCtxRef.current;
    if (activeSource && activeShotGain && context) {
      activeSource.onended = null;
      try {
        const nowTime = context.currentTime;
        activeShotGain.gain.cancelScheduledValues(nowTime);
        activeShotGain.gain.setValueAtTime(Math.max(0.001, activeShotGain.gain.value), nowTime);
        activeShotGain.gain.linearRampToValueAtTime(0.001, nowTime + fadeMs / 1000);
      } catch {
        // ignore gain ramp errors
      }
      backchannelFadeTimerRef.current = setTimeout(() => {
        backchannelFadeTimerRef.current = null;
        try {
          activeSource.stop();
        } catch {
          // already stopped
        }
        try {
          activeSource.disconnect();
        } catch {
          // ignore disconnect errors
        }
        try {
          activeShotGain.disconnect();
        } catch {
          // ignore disconnect errors
        }
      }, fadeMs + 10);
    } else {
      if (activeSource) {
        activeSource.onended = null;
        try {
          activeSource.stop();
        } catch {
          // already stopped
        }
        try {
          activeSource.disconnect();
        } catch {
          // ignore disconnect errors
        }
      }
      if (activeShotGain) {
        try {
          activeShotGain.disconnect();
        } catch {
          // ignore disconnect errors
        }
      }
    }

    const bcAudio = backchannelAudioRef.current;
    if (bcAudio) {
      bcAudio.onplaying = null;
      bcAudio.onended = null;
      bcAudio.onerror = null;
      bcAudio.pause();
    }
  }, []);

  const cancelBackchannel = useCallback(() => {
    if (backchannelWatchdogRef.current) {
      clearTimeout(backchannelWatchdogRef.current);
      backchannelWatchdogRef.current = null;
    }
    if (backchannelFadeTimerRef.current) {
      clearTimeout(backchannelFadeTimerRef.current);
      backchannelFadeTimerRef.current = null;
    }
    backchannelAbortRef.current?.abort();
    backchannelAbortRef.current = null;
    backchannelPlayingRef.current = false;
    backchannelGuardUntilRef.current = 0;
    backchannelResumeHoldMsRef.current = 0;
    backchannelStartedAtRef.current = 0;

    const activeSource = backchannelSourceRef.current;
    backchannelSourceRef.current = null;
    if (activeSource) {
      activeSource.onended = null;
      try {
        activeSource.stop();
      } catch {
        // already stopped
      }
      try {
        activeSource.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }
    const activeShotGain = backchannelShotGainRef.current;
    backchannelShotGainRef.current = null;
    if (activeShotGain) {
      try {
        activeShotGain.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }

    const bcAudio = backchannelAudioRef.current;
    if (bcAudio) {
      bcAudio.onplaying = null;
      bcAudio.onended = null;
      bcAudio.onerror = null;
      bcAudio.pause();
    }
  }, []);

  const stopThinkingBridge = useCallback(() => {
    if (thinkingBridgeWatchdogRef.current) {
      clearTimeout(thinkingBridgeWatchdogRef.current);
      thinkingBridgeWatchdogRef.current = null;
    }
    const activeSource = thinkingBridgeSourceRef.current;
    thinkingBridgeSourceRef.current = null;
    if (activeSource) {
      activeSource.onended = null;
      try {
        activeSource.stop();
      } catch {
        // already stopped
      }
      try {
        activeSource.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }
    const activeGain = thinkingBridgeGainRef.current;
    thinkingBridgeGainRef.current = null;
    if (activeGain) {
      try {
        activeGain.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }
    const resolveBridge = thinkingBridgeResolveRef.current;
    thinkingBridgeResolveRef.current = null;
    thinkingBridgeDoneRef.current = null;
    resolveBridge?.();
  }, []);

  const stopSpeaking = useCallback(() => {
    cancelFillerRef.current?.();
    cancelFillerRef.current = null;
    stopThinkingBridge();
    cancelBackchannel();
    isCheckInTurnRef.current = false;
    activeWsTtsTurnRef.current = null;
    ttsWsClientRef.current?.cancelActiveContext();
    pcmPlayerRef.current?.stopAll();
    playbackQueueRef.current?.stop();
    completeSpokenMessage();
    setSpeakingState(false);
    ambienceEngineRef.current?.cancelThinkingTyping(100);
  }, [cancelBackchannel, completeSpokenMessage, setSpeakingState, stopThinkingBridge]);

  const stopVadMonitorLoop = useCallback(() => {
    if (micRafRef.current !== null) {
      window.cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
  }, []);

  const releaseMic = useCallback(() => {
    micOnRef.current = false;
    isBootingRef.current = false;
    setIsBooting(false);
    isRecordingRef.current = false;
    wsSttActiveRef.current = false;
    wsTtsEnabledRef.current = false;
    wsTtsConsecutiveFailsRef.current = 0;
    wsSpeechStoppedAtRef.current = 0;
    if (echoTailTimerRef.current) {
      clearTimeout(echoTailTimerRef.current);
      echoTailTimerRef.current = null;
    }
    if (wsMergeTimerRef.current) {
      clearTimeout(wsMergeTimerRef.current);
      wsMergeTimerRef.current = null;
    }
    latestMicRmsRef.current = 0;
    activeWsTtsTurnRef.current = null;
    stopVadMonitorLoop();
    stopLiveBackchannelTranscript();
    micCaptureCleanupRef.current?.();
    micCaptureCleanupRef.current = null;
    sttWsClientRef.current?.close();
    sttWsClientRef.current = null;
    ttsWsClientRef.current?.close();
    ttsWsClientRef.current = null;
    pcmPlayerRef.current?.stopAll();
    stopThinkingBridge();
    cancelBackchannel();
    isCheckInTurnRef.current = false;
    userIdleSinceRef.current = null;
    setCheckInAttempts(0);
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    recorderCtrlRef.current?.stop(false);
    recorderCtrlRef.current = null;
    micStreamRef.current?.getTracks().forEach((track) => track.stop());
    micStreamRef.current = null;
    micAnalyserRef.current = null;
    void micCtxRef.current?.close().catch(() => undefined);
    micCtxRef.current = null;
    vadRef.current.resetSession();
    backchannelTrackerRef.current.resetAll();
    thinkingFillerGateRef.current.reset();
    continuationBufferRef.current.clear();
    preloadInFlightRef.current = false;
    lastCommittedSpeechMsRef.current = 0;
    lastCommittedAtRef.current = 0;
    lastBackchannelAtRef.current = 0;
    lastAckPhraseRef.current = null;
    lastUserSpeechActivityAtRef.current = 0;
    activeLanguageRef.current = resolveFillerLanguage(
      configRef.current.preferredLanguage || configRef.current.language,
      configRef.current.greetingText,
      "ru",
    );
    mainVoiceActiveRmsRef.current = null;
    activeSttPromiseRef.current = null;
    pendingUserMessageRef.current = null;
    userSpeechStartedAtRef.current = 0;
    foleySchedulerRef.current.resetSession();
    ambienceEngineRef.current?.stopAmbience(450);
    ambienceEngineRef.current?.cancelThinkingTyping(80);
    ambienceEngineRef.current?.cancelNotesBurst(60);
    ambienceEngineRef.current?.stopRegularClicks();
    setIsRecording(false);
    setUserSpeakingState(false);
  }, [cancelBackchannel, setUserSpeakingState, stopLiveBackchannelTranscript, stopThinkingBridge, stopVadMonitorLoop]);

  const flushAndUploadRecording = useCallback(
    async (sessionId: string | null, token: string, fallbackDurationSec: number) => {
      const recorder = sessionRecorderRef.current;
      sessionRecorderRef.current = null;
      if (!recorder) return;
      try {
        const result = await recorder.stop();
        if (!result || result.blob.size < 100 || !sessionId || !token) return;
        const formData = new FormData();
        formData.set("file", result.blob, `session.${result.mimeType.split("/")[1] ?? "webm"}`);
        formData.set("durationSec", String(Math.max(result.durationSec, fallbackDurationSec)));
        formData.set("sessionToken", token);
        await fetch(`/api/voice/sessions/${encodeURIComponent(sessionId)}/recording`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
          keepalive: result.blob.size <= 55_000,
        }).catch(() => undefined);
      } catch {
        // Ошибка сохранения записи не должна ломать завершение диалога
      }
    },
    [],
  );

  const endRemoteSession = useCallback(
    (status: "completed" | "limit_reached" = "completed", beacon = false) => {
      const token = sessionTokenRef.current;
      const sessionId = sessionIdRef.current;
      if (!token) return;
      sessionTokenRef.current = null;
      sessionIdRef.current = null;
      if (sessionTimerRef.current) {
        clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = null;
      }
      const durationSeconds = sessionStartRef.current
        ? Math.max(0, Math.round((Date.now() - sessionStartRef.current) / 1000))
        : 0;
      sessionStartRef.current = null;

      void flushAndUploadRecording(sessionId, token, durationSeconds);
      configRef.current.onSessionEnded?.({ sessionId, durationSeconds, status });

      const payload = JSON.stringify({ sessionToken: token, status, durationSeconds });
      if (beacon && typeof navigator !== "undefined" && navigator.sendBeacon) {
        navigator.sendBeacon("/api/voice/public/session/end", new Blob([payload], { type: "application/json" }));
        return;
      }
      void fetch("/api/voice/public/session/end", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => undefined);
    },
    [flushAndUploadRecording],
  );

  const markSessionLimit = useCallback(
    (message: string) => {
      limitReachedRef.current = true;
      setLimitReached(true);
      releaseMic();
      coordinatorRef.current?.interrupt({
        stopPlayback: stopSpeaking,
        resumeListening: false,
      });
      setError(message);
    },
    [releaseMic, stopSpeaking],
  );

  useEffect(() => {
    markSessionLimitRef.current = markSessionLimit;
  }, [markSessionLimit]);

  useEffect(() => {
    const onUnload = () => endRemoteSession("completed", true);
    const fillerCache = fillerCacheRef.current;
    const coordinator = coordinatorRef.current;
    const queue = playbackQueueRef.current;
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      releaseMic();
      coordinator?.interrupt({
        stopPlayback: () => queue?.stop(),
        resumeListening: false,
      });
      for (const entry of fillerCache.values()) {
        URL.revokeObjectURL(entry.url);
      }
      fillerCache.clear();
      ambienceEngineRef.current?.dispose();
      ambienceEngineRef.current = null;
      endRemoteSession("completed", true);
      sessionRecorderRef.current?.dispose();
      sessionRecorderRef.current = null;
    };
  }, [endRemoteSession, releaseMic]);

  const getFillerCacheKey = useCallback((phrase: string, langOverride?: string) => {
    const cfg = configRef.current;
    const scope = cfg.target.kind === "demo" ? cfg.target.slug : cfg.target.agentId;
    const langKey = langOverride ?? activeLanguageRef.current;
    return `${scope}|${langKey}|${cfg.voiceId ?? ""}|${cfg.ttsModel ?? ""}|${cfg.speechPreset ?? ""}|${phrase}`;
  }, []);

  const fetchSpeech = useCallback(
    async (
      sentence: string,
      token: string,
      parentSignal: AbortSignal,
      isFirstChunk = false,
      previousText?: string,
      languageCode?: string,
    ): Promise<QueuedPlaybackClip | null> => {
      const linked = linkAbortSignal(parentSignal, VOICE_TIMEOUTS_MS.tts);
      const startedAt = performance.now();
      const effectiveLang = (languageCode ?? activeLanguageRef.current).trim().toLowerCase();
      try {
        const response = await fetch("/api/voice/public/tts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            text: sentence,
            ...(previousText ? { previousText } : {}),
            ...(effectiveLang && effectiveLang !== "auto" ? { languageCode: effectiveLang } : {}),
          }),
          signal: linked.signal,
        });
        if (!response.ok) return null;
        const headerElapsed = Math.round(performance.now() - startedAt);
        if (isFirstChunk && perfRef.current) {
          const srvTiming = response.headers.get("server-timing");
          perfRef.current.tts1SrvMs = parseServerTimingMetric(srvTiming, "tts");
          perfRef.current.tts1AuthMs = parseServerTimingMetric(srvTiming, "auth");
          perfRef.current.tts1TtfbMs = headerElapsed;
          perfRef.current.ttsModel = response.headers.get("x-voice-tts-model") ?? "";
        }

        if (
          isFirstChunk &&
          response.body &&
          typeof MediaSource !== "undefined" &&
          MediaSource.isTypeSupported("audio/mpeg")
        ) {
          linked.cleanup();
          if (linked.signal.aborted) return null;
          if (perfRef.current) {
            perfRef.current.tts1Ms = headerElapsed;
            perfRef.current.tts1Mode = "mse";
          }
          return {
            url: "",
            gainMultiplier: 1,
            streamResponse: response,
            isFirstChunk: true,
          };
        }

        const blob = await response.blob();
        if (linked.signal.aborted) return null;
        if (isFirstChunk && perfRef.current) {
          perfRef.current.tts1Ms = Math.round(performance.now() - startedAt);
          perfRef.current.tts1Mode = "buf";
        }

        let audioBuffer: AudioBuffer | null = null;
        let trimStartSec = 0;
        let trimDurationSec: number | null = null;
        const context = audioCtxRef.current;
        if (context) {
          try {
            const decoded = await context.decodeAudioData(await blob.slice().arrayBuffer());
            if (linked.signal.aborted) return null;
            audioBuffer = decoded;
            if (decoded.numberOfChannels > 0) {
              const ch0 = decoded.getChannelData(0);
              const measured = measureVoiceActiveRms(ch0);
              if (measured !== null) {
                mainVoiceActiveRmsRef.current =
                  mainVoiceActiveRmsRef.current === null
                    ? measured
                    : mainVoiceActiveRmsRef.current * 0.65 + measured * 0.35;
              }
              const bounds = findVoiceClipTrimBounds(ch0, decoded.sampleRate, {
                leadPadSec: 0.01,
                tailPadSec: 0.045,
              });
              trimStartSec = bounds.trimStartSec;
              trimDurationSec = bounds.trimDurationSec;
            }
          } catch {
            audioBuffer = null;
            trimStartSec = 0;
            trimDurationSec = null;
          }
        }

        return {
          url: URL.createObjectURL(blob),
          gainMultiplier: 1,
          audioBuffer,
          trimStartSec,
          trimDurationSec,
        };
      } catch {
        return null;
      } finally {
        linked.cleanup();
      }
    },
    [],
  );

  const fetchFillerBlob = useCallback(
    async (phrase: string, token: string, signal?: AbortSignal, languageCode?: string): Promise<CachedAudioClip | null> => {
      const effectiveLang = (languageCode ?? activeLanguageRef.current).trim().toLowerCase();
      const cacheKey = getFillerCacheKey(phrase, effectiveLang);
      const cached = fillerCacheRef.current.get(cacheKey);
      if (cached) return cached;

      const linked = linkAbortSignal(signal, VOICE_TIMEOUTS_MS.tts);
      try {
        const response = await fetch("/api/voice/public/tts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            text: phrase,
            filler: true,
            ...(effectiveLang && effectiveLang !== "auto" ? { languageCode: effectiveLang } : {}),
          }),
          signal: linked.signal,
        });
        if (!response.ok) return null;
        const blob = await response.blob();
        if (linked.signal.aborted) return null;

        const mime = blob.type || response.headers.get("content-type") || "audio/mpeg";
        if (!validateVoiceAudioBlobMeta({ byteLength: blob.size, contentType: mime })) {
          return null;
        }

        let durationSec: number | null = null;
        let activeRms: number | null = null;
        let gainTrim = 1.0;
        let audioBuffer: AudioBuffer | null = null;
        let trimStartSec = 0;
        let trimDurationSec: number | null = null;
        if (audioCtxRef.current) {
          try {
            const decoded = await audioCtxRef.current.decodeAudioData(await blob.slice().arrayBuffer());
            durationSec = decoded.duration;
            audioBuffer = decoded;
            if (decoded.numberOfChannels > 0) {
              const ch0 = decoded.getChannelData(0);
              activeRms = measureVoiceActiveRms(ch0);
              gainTrim = computeGainTrimForRms(activeRms, {
                targetRms: mainVoiceActiveRmsRef.current ?? VOICE_PLAYBACK_GAIN.targetRms,
              });
              const bounds = findVoiceClipTrimBounds(ch0, decoded.sampleRate);
              trimStartSec = bounds.trimStartSec;
              trimDurationSec = bounds.trimDurationSec;
            }
          } catch {
            durationSec = null;
            activeRms = null;
            gainTrim = 1.0;
            audioBuffer = null;
            trimStartSec = 0;
            trimDurationSec = null;
          }
        }
        if (!validateVoiceAudioBlobMeta({ byteLength: blob.size, contentType: mime, durationSec })) {
          return null;
        }

        if (fillerCacheRef.current.size >= 24) {
          const firstKey = fillerCacheRef.current.keys().next().value;
          if (firstKey !== undefined) {
            const evicted = fillerCacheRef.current.get(firstKey);
            if (evicted) URL.revokeObjectURL(evicted.url);
            fillerCacheRef.current.delete(firstKey);
          }
        }

        const entry: CachedAudioClip = {
          blob,
          url: URL.createObjectURL(blob),
          durationSec,
          activeRms,
          gainTrim,
          audioBuffer,
          trimStartSec,
          trimDurationSec,
        };
        fillerCacheRef.current.set(cacheKey, entry);
        return entry;
      } catch {
        return null;
      } finally {
        linked.cleanup();
      }
    },
    [getFillerCacheKey],
  );

  const enqueueSpeech = useCallback(
    (sentence: string, token: string, isFirstChunk = false) => {
      const spoken = sanitizeTextForTts(sentence).trim();
      if (!spoken) return;
      const signal = coordinatorRef.current?.getTtsSignal() ?? new AbortController().signal;
      playbackQueueRef.current?.enqueue(fetchSpeech(spoken, token, signal, isFirstChunk));
    },
    [fetchSpeech],
  );

  const preloadFillersAndBackchannels = useCallback(
    (token: string) => {
      if (preloadInFlightRef.current || token === "preview-session") return;
      const cfg = configRef.current;

      const activeLang = activeLanguageRef.current;
      const effectiveCfgLang = cfg.preferredLanguage?.trim().toLowerCase() || cfg.language;
      const phrases: string[] = [];
      if (cfg.backchanneling.enabled) {
        phrases.push(
          ...resolveBackchannelPhrases({
            backchanneling: cfg.backchanneling,
            speechPreset: cfg.speechPreset,
            language: effectiveCfgLang,
            fallbackLanguage: activeLang,
            voiceId: cfg.voiceId,
          }).slice(0, 3),
        );
      }
      if (cfg.thinkingFillers.enabled) {
        phrases.push(
          ...resolveThinkingFillerPhrases({
            fillers: cfg.thinkingFillers,
            speechPreset: cfg.speechPreset,
            language: effectiveCfgLang,
            fallbackLanguage: activeLang,
            voiceId: cfg.voiceId,
          }).slice(0, 2),
        );
      }

      const missing = [...new Set(phrases)].filter(
        (phrase) => !fillerCacheRef.current.has(getFillerCacheKey(phrase, activeLang)),
      );
      if (missing.length === 0) return;

      preloadInFlightRef.current = true;
      void (async () => {
        try {
          await new Promise((resolve) => setTimeout(resolve, 2600));
          for (const phrase of missing) {
            while (
              micOnRef.current &&
              (isBootingRef.current || isReplyingRef.current || isSpeakingRef.current)
            ) {
              await new Promise((resolve) => setTimeout(resolve, 320));
            }
            if (!micOnRef.current || limitReachedRef.current) break;
            await fetchFillerBlob(phrase, token, undefined, activeLang);
            await new Promise((resolve) => setTimeout(resolve, 320));
          }
        } finally {
          preloadInFlightRef.current = false;
        }
      })();
    },
    [fetchFillerBlob, getFillerCacheKey],
  );

  const ensureSession = useCallback(async (): Promise<string | null> => {
    const cfg = configRef.current;
    if (cfg.target.kind === "widget" && cfg.target.previewMode) return "preview-session";
    if (limitReachedRef.current) return null;
    if (sessionTokenRef.current) return sessionTokenRef.current;
    if (sessionPromiseRef.current) return sessionPromiseRef.current;

    const run = (async () => {
      let bodyPayload: Record<string, unknown>;
      if (cfg.target.kind === "demo") {
        bodyPayload = {
          demoSlug: cfg.target.slug,
          visitorId: getVisitorId(cfg.target),
          pageUrl: typeof window !== "undefined" ? window.location.href : undefined,
          ...(cfg.preferredLanguage ? { preferredLanguage: cfg.preferredLanguage } : {}),
        };
      } else {
        let resolvedEmbedOrigin = cfg.target.embedOrigin ?? null;
        if (!resolvedEmbedOrigin && typeof window !== "undefined" && window.parent !== window && document.referrer) {
          try {
            resolvedEmbedOrigin = new URL(document.referrer).origin;
          } catch {
            // ignore invalid referrer
          }
        }
        bodyPayload = {
          agentId: cfg.target.agentId,
          visitorId: getVisitorId(cfg.target),
          embedOrigin: resolvedEmbedOrigin ?? undefined,
          pageUrl: typeof window !== "undefined" ? window.location.href : undefined,
        };
      }

      const linked = linkAbortSignal(undefined, VOICE_TIMEOUTS_MS.session);
      try {
        const response = await fetch("/api/voice/public/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
          signal: linked.signal,
        });
        const payload = (await response.json().catch(() => null)) as {
          sessionId?: string;
          sessionToken?: string;
          error?: string;
          reason?: string;
          maxSessionSeconds?: number;
          widgetConfig?: { max_session_seconds?: number };
        } | null;

        if (!response.ok || !payload?.sessionToken) {
          const demoMsgs = cfg.demoMessages;
          const mappedReasonMsg =
            payload?.reason === "limit_reached"
              ? demoMsgs?.sessionLimitReached
              : payload?.reason === "expired"
                ? demoMsgs?.expired
                : payload?.reason === "disabled"
                  ? demoMsgs?.disabled
                  : undefined;
          const fallbackErr = mappedReasonMsg ?? demoMsgs?.sessionFailed ?? payload?.error;
          if (
            cfg.target.kind === "demo" &&
            (payload?.reason === "limit_reached" ||
              payload?.reason === "expired" ||
              response.status === 403 ||
              response.status === 404)
          ) {
            markSessionLimit(fallbackErr ?? "Не удалось запустить демо-сессию.");
          }
          throw new Error(fallbackErr ?? "Не удалось запустить голосовую сессию.");
        }

        sessionIdRef.current = typeof payload.sessionId === "string" ? payload.sessionId : null;
        sessionTokenRef.current = payload.sessionToken;
        sessionStartRef.current = Date.now();
        if (sessionIdRef.current) {
          cfg.onSessionStarted?.({ sessionId: sessionIdRef.current });
        }
        const maxSec =
          payload.maxSessionSeconds ?? payload.widgetConfig?.max_session_seconds ?? cfg.maxSessionSeconds;
        if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = setTimeout(() => {
          endRemoteSession("limit_reached");
          markSessionLimit(
            cfg.target.kind === "demo"
              ? cfg.demoMessages?.sessionLimitReached ?? "Достигнут лимит длительности демо-звонка."
              : "Достигнут лимит длительности разговора.",
          );
        }, Math.max(15, maxSec) * 1000);

        return payload.sessionToken;
      } finally {
        linked.cleanup();
      }
    })();

    sessionPromiseRef.current = run;
    try {
      return await run;
    } finally {
      sessionPromiseRef.current = null;
    }
  }, [endRemoteSession, markSessionLimit]);

  const startRecorderRef = useRef<(options?: { preSeedVoice?: boolean }) => void>(() => undefined);

  const interruptAgent = useCallback(
    (options?: { resumeListening?: boolean; preSeedVoice?: boolean }) => {
      const shouldResume = options?.resumeListening ?? micOnRef.current;
      const preserveContinuation =
        Boolean(options?.preSeedVoice) && isReplyingRef.current && !isSpeakingRef.current && !isCheckInTurnRef.current;

      if (preserveContinuation) {
        if (activeSttPromiseRef.current) {
          continuationBufferRef.current.stashPendingStt(activeSttPromiseRef.current);
          activeSttPromiseRef.current = null;
        }
        if (pendingUserMessageRef.current) {
          const pendingMsg = pendingUserMessageRef.current;
          const pendingId = pendingUserMsgIdRef.current;
          pendingUserMessageRef.current = null;
          pendingUserMsgIdRef.current = null;
          historyRef.current = historyRef.current.filter((item) => item !== pendingMsg);
          if (pendingId) {
            setMessages((current) => current.filter((item) => item.id !== pendingId));
          }
          continuationBufferRef.current.stashPendingText(pendingMsg.content);
        }
      } else {
        continuationBufferRef.current.clear();
        activeSttPromiseRef.current = null;
        pendingUserMessageRef.current = null;
        pendingUserMsgIdRef.current = null;
      }

      coordinatorRef.current?.interrupt({
        stopPlayback: stopSpeaking,
        resumeListening: shouldResume,
        keepSttAlive: preserveContinuation,
      });
      setReplyingState(false);
      setSpeakingState(false);
      if (restartTimerRef.current) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      if (echoTailTimerRef.current) {
        clearTimeout(echoTailTimerRef.current);
        echoTailTimerRef.current = null;
      }
      if (shouldResume && micOnRef.current && !limitReachedRef.current) {
        if (wsSttActiveRef.current && sttWsClientRef.current) {
          sttWsClientRef.current.unmute({ flushPreRollMs: options?.preSeedVoice ? 380 : 0 });
        } else {
          startRecorderRef.current({ preSeedVoice: options?.preSeedVoice });
        }
      }
    },
    [setReplyingState, setSpeakingState, stopSpeaking],
  );

  useEffect(() => {
    interruptAgentRef.current = interruptAgent;
  }, [interruptAgent]);

  const fetchWsTokens = useCallback(
    async (
      token: string,
      channels: Array<"stt" | "tts">,
      languageCode?: string,
    ): Promise<WsTokensResponsePayload> => {
      if (!token || token === "preview-session") {
        return { stt: null, tts: null };
      }
      const linked = linkAbortSignal(undefined, 8000);
      try {
        const response = await fetch("/api/voice/public/ws-token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            channels,
            ...(languageCode && languageCode !== "auto" ? { languageCode } : {}),
          }),
          signal: linked.signal,
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as { error?: string; reason?: string } | null;
          if (
            configRef.current.target.kind === "demo" &&
            (response.status === 403 || payload?.reason === "limit_reached" || payload?.reason === "expired")
          ) {
            markSessionLimitRef.current(
              configRef.current.demoMessages?.sessionLimitReached ?? payload?.error ?? "Лимит демо-звонка исчерпан.",
            );
          }
          return { stt: null, tts: null };
        }
        const data = (await response.json().catch(() => null)) as WsTokensResponsePayload | null;
        return data ?? { stt: null, tts: null };
      } catch {
        return { stt: null, tts: null };
      } finally {
        linked.cleanup();
      }
    },
    [],
  );

  const ensureTtsWsClient = useCallback(
    (token: string, preMintedTts?: TtsWsTokenPayload | null) => {
      if (ttsWsClientRef.current) {
        return ttsWsClientRef.current;
      }
      let nextPreMinted: TtsWsTokenPayload | null = preMintedTts ?? null;
      const client = new ElevenLabsMultiStreamTtsClient({
        fetchToken: async (langCode) => {
          if (nextPreMinted && (!langCode || nextPreMinted.languageCode === langCode || !nextPreMinted.languageCode)) {
            const picked = nextPreMinted;
            nextPreMinted = null;
            return picked;
          }
          nextPreMinted = null;
          const res = await fetchWsTokens(token, ["tts"], langCode);
          return res.tts;
        },
        onAudioChunk: ({ contextId, samples, sampleRate, isFirstChunk, firstAudioMs }) => {
          const activeTurn = activeWsTtsTurnRef.current;
          if (!activeTurn || activeTurn.contextId !== contextId || activeTurn.failed) return;
          activeTurn.receivedAudio = true;
          wsTtsConsecutiveFailsRef.current = 0;
          if (isFirstChunk && perfRef.current) {
            perfRef.current.tts1TtfbMs = firstAudioMs;
            perfRef.current.tts1Ms = firstAudioMs;
            perfRef.current.ttsModel = ttsWsClientRef.current?.getActiveModelId() ?? "eleven_flash_v2_5";
          }
          const bridgePromise = thinkingBridgeDoneRef.current;
          if (bridgePromise) {
            activeTurn.pendingAudioWhileBridge.push({ samples, sampleRate });
            if (!activeTurn.drainingBridge) {
              activeTurn.drainingBridge = true;
              void bridgePromise.then(() => {
                const current = activeWsTtsTurnRef.current;
                if (!current || current.contextId !== contextId || current.failed) return;
                current.drainingBridge = false;
                ensureAudio(sampleRate);
                const queued = current.pendingAudioWhileBridge.splice(0);
                for (const item of queued) {
                  pcmPlayerRef.current?.enqueuePcm(item.samples, item.sampleRate);
                }
                if (current.done) {
                  pcmPlayerRef.current?.markStreamEnded();
                }
                current.resolveWaiter?.();
              });
            }
            return;
          }
          ensureAudio(sampleRate);
          pcmPlayerRef.current?.enqueuePcm(samples, sampleRate);
          activeTurn.resolveWaiter?.();
        },
        onContextDone: (contextId) => {
          const activeTurn = activeWsTtsTurnRef.current;
          if (!activeTurn || activeTurn.contextId !== contextId) return;
          activeTurn.done = true;
          if (!activeTurn.drainingBridge) {
            pcmPlayerRef.current?.markStreamEnded();
          }
          activeTurn.resolveWaiter?.();
        },
        onContextError: (contextId, reason) => {
          const activeTurn = activeWsTtsTurnRef.current;
          if (!activeTurn || activeTurn.contextId !== contextId || activeTurn.failed) return;
          activeTurn.failed = true;
          if (!activeTurn.receivedAudio) {
            activeTurn.onFallback?.(reason);
          } else {
            pcmPlayerRef.current?.markStreamEnded();
          }
          activeTurn.resolveWaiter?.();
        },
      });
      ttsWsClientRef.current = client;
      return client;
    },
    [ensureAudio, fetchWsTokens],
  );

  const speakGreetingViaWs = useCallback(
    async (greeting: string, token: string, langCode: string): Promise<boolean> => {
      const spokenGreeting = sanitizeTextForTts(greeting).trim();
      if (!spokenGreeting) return true;
      if (!wsTtsEnabledRef.current || !ttsWsClientRef.current || !pcmPlayerRef.current) {
        return false;
      }
      const contextId = `greet-${++wsTurnSeqRef.current}`;
      const turn: ActiveWsTtsTurn = {
        contextId,
        receivedAudio: false,
        done: false,
        failed: false,
        resolveWaiter: null,
        onFallback: null,
        pendingAudioWhileBridge: [],
        drainingBridge: false,
      };
      activeWsTtsTurnRef.current = turn;
      pcmPlayerRef.current.beginTurn();
      const ok = await ttsWsClientRef.current.beginContext(contextId, langCode);
      if (!ok || !micOnRef.current || activeWsTtsTurnRef.current !== turn) {
        if (activeWsTtsTurnRef.current === turn) activeWsTtsTurnRef.current = null;
        pcmPlayerRef.current.stopAll();
        return false;
      }
      ttsWsClientRef.current.pushText(contextId, `${spokenGreeting} `, true);
      ttsWsClientRef.current.finishContext(contextId);

      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2600);
        turn.resolveWaiter = () => {
          if (turn.receivedAudio || turn.done || turn.failed) {
            clearTimeout(timer);
            resolve();
          }
        };
        if (turn.receivedAudio || turn.done || turn.failed) {
          clearTimeout(timer);
          resolve();
        }
      });

      if (!turn.receivedAudio || turn.failed) {
        wsTtsConsecutiveFailsRef.current += 1;
        if (wsTtsConsecutiveFailsRef.current >= 3) {
          wsTtsEnabledRef.current = false;
        }
        activeWsTtsTurnRef.current = null;
        ttsWsClientRef.current.cancelContext(contextId);
        pcmPlayerRef.current.stopAll();
        void token;
        return false;
      }
      return true;
    },
    [],
  );

  const startMicPcmCapture = useCallback((stream: MediaStream, context: AudioContext) => {
    micCaptureCleanupRef.current?.();
    micCaptureCleanupRef.current = null;

    let cancelled = false;
    const source = context.createMediaStreamSource(stream);
    const silentGain = context.createGain();
    silentGain.gain.value = 0;
    let workletNode: AudioWorkletNode | null = null;
    let scriptNode: ScriptProcessorNode | null = null;
    let workletUrl = "";

    const handleSamples = (raw: Float32Array) => {
      if (cancelled || !micOnRef.current || !wsSttActiveRef.current) return;
      const client = sttWsClientRef.current;
      if (!client) return;
      const pcm = downsampleFloat32ToPcm16(raw, context.sampleRate, 24_000);
      if (pcm.length > 0) {
        client.sendPcm16(pcm);
      }
    };

    const attachScriptFallback = () => {
      if (cancelled) return;
      try {
        const proc = context.createScriptProcessor(2048, 1, 1);
        scriptNode = proc;
        proc.onaudioprocess = (event) => {
          const ch0 = event.inputBuffer.getChannelData(0);
          handleSamples(ch0);
        };
        source.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(context.destination);
      } catch {
        // fallback to HTTP MediaRecorder will take over on STT timeout if needed
      }
    };

    const canWorklet =
      typeof AudioWorkletNode !== "undefined" &&
      Boolean(context.audioWorklet) &&
      typeof Blob !== "undefined" &&
      typeof URL.createObjectURL === "function";

    if (canWorklet) {
      const processorCode = `class StrikePcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(new Float32Array(ch));
    return true;
  }
}
registerProcessor("strike-pcm-capture", StrikePcmCapture);`;
      workletUrl = URL.createObjectURL(new Blob([processorCode], { type: "application/javascript" }));
      void context.audioWorklet
        .addModule(workletUrl)
        .then(() => {
          if (cancelled || !micOnRef.current || !wsSttActiveRef.current) return;
          const node = new AudioWorkletNode(context, "strike-pcm-capture");
          workletNode = node;
          node.port.onmessage = (event) => {
            const payload = event.data as Float32Array | undefined;
            if (payload instanceof Float32Array) {
              handleSamples(payload);
            }
          };
          source.connect(node);
          node.connect(silentGain);
          silentGain.connect(context.destination);
        })
        .catch(() => {
          attachScriptFallback();
        });
    } else {
      attachScriptFallback();
    }

    micCaptureCleanupRef.current = () => {
      cancelled = true;
      if (workletNode) {
        workletNode.port.onmessage = null;
        try {
          workletNode.disconnect();
        } catch {
          // ignore
        }
        workletNode = null;
      }
      if (scriptNode) {
        scriptNode.onaudioprocess = null;
        try {
          scriptNode.disconnect();
        } catch {
          // ignore
        }
        scriptNode = null;
      }
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      try {
        silentGain.disconnect();
      } catch {
        // ignore
      }
      if (workletUrl) {
        URL.revokeObjectURL(workletUrl);
        workletUrl = "";
      }
    };
  }, []);

  const playPostSpeechBridgeClip = useCallback(
    (clip: CachedAudioClip): boolean => {
      if (
        !micOnRef.current ||
        !isReplyingRef.current ||
        playbackQueueRef.current?.isSpeaking() ||
        playbackQueueRef.current?.isPlaying() ||
        pcmPlayerRef.current?.isSpeaking() ||
        activeWsTtsTurnRef.current?.receivedAudio
      ) {
        return false;
      }
      ensureAudio();
      stopThinkingBridge();

      const effectiveTrim =
        clip.activeRms !== null
          ? computeGainTrimForRms(clip.activeRms, {
              targetRms: mainVoiceActiveRmsRef.current ?? VOICE_PLAYBACK_GAIN.targetRms,
            })
          : clip.gainTrim;
      const targetGain = VOICE_PLAYBACK_GAIN.main * VOICE_PLAYBACK_GAIN.thinkingFillerRelative * effectiveTrim;

      const context = audioCtxRef.current;
      const limiter = limiterRef.current;
      if (context && limiter && clip.audioBuffer) {
        void context.resume();
        const source = context.createBufferSource();
        source.buffer = clip.audioBuffer;
        const bridgeGain = context.createGain();
        const nowTime = context.currentTime;
        const trimStart = clip.trimStartSec;
        const playDurationSec = clip.trimDurationSec ?? Math.max(0, clip.audioBuffer.duration - trimStart);

        bridgeGain.gain.setValueAtTime(Math.max(0.001, targetGain * 0.12), nowTime);
        bridgeGain.gain.linearRampToValueAtTime(targetGain, nowTime + VOICE_PLAYBACK_GAIN.fadeInSec);
        if (playDurationSec >= 0.08) {
          const fadeOutSec = 0.014;
          const fadeOutStart = nowTime + Math.max(VOICE_PLAYBACK_GAIN.fadeInSec, playDurationSec - fadeOutSec);
          bridgeGain.gain.setValueAtTime(targetGain, fadeOutStart);
          bridgeGain.gain.linearRampToValueAtTime(0.001, fadeOutStart + fadeOutSec);
        }

        if (analyserRef.current) {
          source.connect(analyserRef.current);
        }
        source.connect(bridgeGain);
        bridgeGain.connect(limiter);

        thinkingBridgeSourceRef.current = source;
        thinkingBridgeGainRef.current = bridgeGain;

        let settled = false;
        let resolveDone!: () => void;
        const donePromise = new Promise<void>((resolve) => {
          resolveDone = resolve;
        });
        thinkingBridgeDoneRef.current = donePromise;
        thinkingBridgeResolveRef.current = () => {
          if (settled) return;
          settled = true;
          resolveDone();
        };

        const finishBridge = () => {
          if (thinkingBridgeWatchdogRef.current) {
            clearTimeout(thinkingBridgeWatchdogRef.current);
            thinkingBridgeWatchdogRef.current = null;
          }
          source.onended = null;
          if (thinkingBridgeSourceRef.current === source) thinkingBridgeSourceRef.current = null;
          if (thinkingBridgeGainRef.current === bridgeGain) thinkingBridgeGainRef.current = null;
          try {
            source.disconnect();
          } catch {
            // ignore
          }
          try {
            bridgeGain.disconnect();
          } catch {
            // ignore
          }
          if (thinkingBridgeDoneRef.current === donePromise) {
            thinkingBridgeDoneRef.current = null;
            const resolver = thinkingBridgeResolveRef.current;
            thinkingBridgeResolveRef.current = null;
            resolver?.();
          }
          if (!pcmPlayerRef.current?.isSpeaking() && !playbackQueueRef.current?.isSpeaking()) {
            syncSttEchoShield(false);
          }
        };

        thinkingBridgeWatchdogRef.current = setTimeout(
          finishBridge,
          Math.max(2500, Math.round((playDurationSec + 1.2) * 1000)),
        );
        source.onended = finishBridge;
        lastPlaybackStartAtRef.current = performance.now();
        syncSttEchoShield(true);
        try {
          source.start(0, trimStart, clip.trimDurationSec ?? undefined);
          return true;
        } catch {
          finishBridge();
          return false;
        }
      }

      if (
        playbackQueueRef.current &&
        playbackQueueRef.current.pendingCount() === 0 &&
        !playbackQueueRef.current.isPlaying()
      ) {
        playbackQueueRef.current.enqueue(
          Promise.resolve({
            url: URL.createObjectURL(clip.blob),
            gainMultiplier: VOICE_PLAYBACK_GAIN.thinkingFillerRelative * effectiveTrim,
          }),
        );
        return true;
      }
      return false;
    },
    [ensureAudio, stopThinkingBridge, syncSttEchoShield],
  );

  const streamChatTurn = useCallback(
    async (
      trimmed: string,
      source: "voice" | "text",
      controllers: { chatSignal: AbortSignal; getTtsSignal: () => AbortSignal },
    ) => {
      const cfg = configRef.current;
      if (cfg.target.kind === "widget" && cfg.target.previewMode) {
        const userId = `user-${++msgSeqRef.current}`;
        historyRef.current = [...historyRef.current, { role: "user", content: trimmed }];
        setMessages((current) => [...current, { id: userId, role: "user", content: trimmed, source }]);
        await new Promise((resolve) => setTimeout(resolve, 450));
        if (controllers.chatSignal.aborted) return;
        const demoAnswer =
          cfg.greetingText.trim() || "Спасибо за вопрос! В рабочем виджете я отвечу голосом по вашей базе знаний.";
        const replyId = `assistant-${++msgSeqRef.current}`;
        historyRef.current = [...historyRef.current, { role: "assistant", content: demoAnswer }];
        setMessages((current) => [...current, { id: replyId, role: "assistant", content: demoAnswer, source: "voice" }]);
        setLastReply(demoAnswer);
        beginSpokenMessage(replyId, "preview", 1.8);
        setSpeakingState(true);
        window.setTimeout(() => {
          completeSpokenMessage();
          setSpeakingState(false);
        }, 1800);
        return;
      }

      const token = await ensureSession();
      if (!token || controllers.chatSignal.aborted) return;

      const reply: VoiceChatMessage = { role: "assistant", content: "" };
      const splitter = new SentenceStreamSplitter();
      const wsChunker = new StreamingTtsTextChunker();
      let cancelPendingFiller = () => {};
      let ttsEnqueued = 0;
      let gotFirstToken = false;
      let firstMainClipReady = false;
      let firstChunkDispatched = false;
      let firstChunkStartsWithAck = false;
      let turnBridgePhrase: string | null = null;
      let previousSpokenText = "";

      const useWsTts =
        Boolean(wsTtsEnabledRef.current && ttsWsClientRef.current && pcmPlayerRef.current) &&
        !(cfg.target.kind === "widget" && cfg.target.previewMode);

      if (!perfRef.current) {
        perfRef.current = {
          vadSilenceMs: 0,
          sttMs: 0,
          sttSrvMs: 0,
          sttAuthMs: 0,
          sttModel: "",
          ragMs: 0,
          chatAuthMs: 0,
          chatStartAt: performance.now(),
          ttftMs: 0,
          firstSentenceMs: 0,
          tts1Ms: 0,
          tts1TtfbMs: 0,
          tts1SrvMs: 0,
          tts1AuthMs: 0,
          tts1Mode: useWsTts ? "ws" : "",
          ttsModel: useWsTts ? ttsWsClientRef.current?.getActiveModelId() ?? "eleven_flash_v2_5" : "",
          bridgeUsed: "",
          chunksCount: 0,
          logged: false,
        };
      } else {
        perfRef.current.chatStartAt = performance.now();
        if (useWsTts) {
          perfRef.current.tts1Mode = "ws";
          perfRef.current.ttsModel = ttsWsClientRef.current?.getActiveModelId() ?? "eleven_flash_v2_5";
        }
      }
      const chatStartAt = perfRef.current.chatStartAt;

      const effectiveCfgLang = cfg.preferredLanguage?.trim().toLowerCase() || cfg.language;
      const turnLang = resolveFillerLanguage(effectiveCfgLang, trimmed, activeLanguageRef.current);
      activeLanguageRef.current = turnLang;

      const fillerCfg = cfg.thinkingFillers;
      const recentBackchannelPlayed = performance.now() - lastBackchannelAtRef.current < 2500;
      foleySchedulerRef.current.beginTurn();
      ambienceEngineRef.current?.cancelNotesBurst(60);

      let thinkingTypingTimer: ReturnType<typeof setTimeout> | null = null;
      const stopTurnThinkingFoley = () => {
        if (thinkingTypingTimer) {
          clearTimeout(thinkingTypingTimer);
          thinkingTypingTimer = null;
        }
        foleySchedulerRef.current.markSpeechStarted();
        ambienceEngineRef.current?.cancelThinkingTyping(95);
      };

      if (cfg.foleyTypingThinking && !(cfg.target.kind === "widget" && cfg.target.previewMode)) {
        thinkingTypingTimer = setTimeout(() => {
          if (controllers.chatSignal.aborted || firstMainClipReady) return;
          if (
            foleySchedulerRef.current.canFireThinkingTyping({
              enabled: Boolean(configRef.current.foleyTypingThinking),
              elapsedWaitMs: FOLEY_TIMINGS.thinkingTypingDelayMs,
              isAssistantSpeaking: isSpeakingRef.current,
              isUserSpeaking: userSpeakingRef.current,
              awaitingResponse: isReplyingRef.current && !firstMainClipReady,
            })
          ) {
            void getAmbienceEngine().playThinkingTypingBurst();
          }
        }, FOLEY_TIMINGS.thinkingTypingDelayMs);
      }

      if (
        fillerCfg.enabled &&
        !recentBackchannelPlayed &&
        shouldAllowThinkingFillerForUtterance(trimmed) &&
        thinkingFillerGateRef.current.beginTurn(performance.now())
      ) {
        const phrases = resolveThinkingFillerPhrases({
          fillers: fillerCfg,
          speechPreset: cfg.speechPreset,
          language: effectiveCfgLang,
          lastUserText: trimmed,
          fallbackLanguage: turnLang,
          voiceId: cfg.voiceId,
        });
        const phrase = pickNextFillerPhrase(phrases, lastAckPhraseRef.current ?? lastFillerRef.current);
        if (phrase) {
          const delayMs = computeThinkingFillerWaitMs(fillerCfg.mode, perfRef.current?.sttMs ?? 0);
          const fillerAbort = new AbortController();
          coordinatorRef.current?.registerFillerAbort(fillerAbort);
          let cancelled = false;
          let playTimer: ReturnType<typeof setTimeout> | null = null;
          let fetchPromise: Promise<CachedAudioClip | null> | null = fillerCacheRef.current.has(
            getFillerCacheKey(phrase, turnLang),
          )
            ? Promise.resolve(fillerCacheRef.current.get(getFillerCacheKey(phrase, turnLang))!)
            : null;

          const prefetchTimer = fetchPromise
            ? null
            : setTimeout(() => {
                if (cancelled || controllers.chatSignal.aborted || firstMainClipReady) return;
                fetchPromise = fetchFillerBlob(phrase, token, fillerAbort.signal, turnLang);
              }, Math.max(250, delayMs - 700));

          cancelPendingFiller = () => {
            if (cancelled) return;
            cancelled = true;
            if (prefetchTimer) clearTimeout(prefetchTimer);
            if (playTimer) clearTimeout(playTimer);
            fillerAbort.abort();
          };
          cancelFillerRef.current = cancelPendingFiller;

          playTimer = setTimeout(() => {
            void (async () => {
              if (
                cancelled ||
                controllers.chatSignal.aborted ||
                firstMainClipReady ||
                (firstChunkDispatched && firstChunkStartsWithAck) ||
                playbackQueueRef.current?.isSpeaking() ||
                playbackQueueRef.current?.isPlaying() ||
                pcmPlayerRef.current?.isSpeaking() ||
                activeWsTtsTurnRef.current?.receivedAudio
              ) {
                return;
              }
              const clip = await (fetchPromise ?? fetchFillerBlob(phrase, token, fillerAbort.signal, turnLang));
              if (
                cancelled ||
                controllers.chatSignal.aborted ||
                firstMainClipReady ||
                (firstChunkDispatched && firstChunkStartsWithAck) ||
                playbackQueueRef.current?.isSpeaking() ||
                playbackQueueRef.current?.isPlaying() ||
                pcmPlayerRef.current?.isSpeaking() ||
                activeWsTtsTurnRef.current?.receivedAudio ||
                !clip
              ) {
                return;
              }
              if (playPostSpeechBridgeClip(clip)) {
                turnBridgePhrase = phrase;
                thinkingFillerGateRef.current.markFired(performance.now());
                lastFillerRef.current = phrase;
                lastAckPhraseRef.current = phrase;
                if (perfRef.current) {
                  perfRef.current.bridgeUsed = phrase;
                }
              }
            })();
          }, delayMs);
        }
      }

      const userEntry: VoiceChatMessage = { role: "user", content: trimmed };
      const userMsgId = `user-${++msgSeqRef.current}`;
      const replyMsgId = `assistant-${++msgSeqRef.current}`;
      pendingUserMessageRef.current = userEntry;
      pendingUserMsgIdRef.current = userMsgId;
      historyRef.current = [...historyRef.current, userEntry];
      setMessages((current) => [...current, { id: userMsgId, role: "user", content: trimmed, source }]);
      const ttftLinked = linkAbortSignal(controllers.chatSignal, VOICE_TIMEOUTS_MS.chatTtft);

      let activeHttpMode = !useWsTts;
      let wsTurnState: ActiveWsTtsTurn | null = null;
      let wsBeginPromise: Promise<boolean> | null = null;
      let wsPendingChunks: Array<{ text: string; flush: boolean }> = [];
      let wsLeadBuffer = "";
      let wsLeadFlushed = false;

      const enqueueHttpSentences = (sentences: string[]) => {
        if (sentences.length === 0 || controllers.chatSignal.aborted) return;
        for (const sentence of sentences) {
          const isFirst = ttsEnqueued === 0;
          const candidate = isFirst ? stripRedundantLeadingAck(sentence, turnBridgePhrase) : sentence;
          const sentenceToSpeak = sanitizeTextForTts(candidate).trim();
          if (!sentenceToSpeak) continue;
          if (isFirst) {
            firstChunkDispatched = true;
            firstChunkStartsWithAck = startsWithVoiceAck(sentenceToSpeak);
            if (perfRef.current) {
              perfRef.current.firstSentenceMs = Math.round(performance.now() - chatStartAt);
            }
          }
          ttsEnqueued += 1;
          if (perfRef.current) {
            perfRef.current.chunksCount = ttsEnqueued;
          }
          const ttsSignal = controllers.getTtsSignal();
          const prevContext = previousSpokenText || undefined;
          previousSpokenText = [previousSpokenText, sentenceToSpeak].filter(Boolean).join(" ").slice(-280);
          const clipPromise = fetchSpeech(sentenceToSpeak, token, ttsSignal, isFirst, prevContext, turnLang).then((clip) => {
            if (isFirst && clip) {
              firstMainClipReady = true;
              cancelPendingFiller();
              stopTurnThinkingFoley();
            }
            return clip;
          });
          playbackQueueRef.current?.enqueue(clipPromise);
        }
      };

      const switchTurnToHttpFallback = () => {
        if (activeHttpMode) return;
        activeHttpMode = true;
        speechPlaybackModeRef.current = "http";
        wsTtsConsecutiveFailsRef.current += 1;
        if (wsTtsConsecutiveFailsRef.current >= 3) {
          wsTtsEnabledRef.current = false;
        }
        wsPendingChunks = [];
        if (wsTurnState && activeWsTtsTurnRef.current === wsTurnState) {
          ttsWsClientRef.current?.cancelContext(wsTurnState.contextId);
          activeWsTtsTurnRef.current = null;
        }
        pcmPlayerRef.current?.stopAll();
        if (perfRef.current) {
          perfRef.current.tts1Mode = "buf";
        }
        if (reply.content.trim() && !controllers.chatSignal.aborted) {
          splitter.reset();
          const accumulatedSentences = splitter.push(reply.content);
          enqueueHttpSentences(accumulatedSentences);
        }
      };

      // Открываем/прогреваем контекст ElevenLabs WS ПАРАЛЛЕЛЬНО с HTTP-запросом /chat (экономия 600-1200 мс на реконнекте).
      if (useWsTts && ttsWsClientRef.current && pcmPlayerRef.current) {
        const contextId = `turn-${++wsTurnSeqRef.current}`;
        wsTurnState = {
          contextId,
          receivedAudio: false,
          done: false,
          failed: false,
          resolveWaiter: null,
          onFallback: () => switchTurnToHttpFallback(),
          pendingAudioWhileBridge: [],
          drainingBridge: false,
        };
        activeWsTtsTurnRef.current = wsTurnState;
        pcmPlayerRef.current.beginTurn();
        wsBeginPromise = ttsWsClientRef.current
          .beginContext(contextId, turnLang)
          .then((ok) => {
            if (!ok || controllers.chatSignal.aborted || activeWsTtsTurnRef.current !== wsTurnState) {
              if (!ok && !controllers.chatSignal.aborted) {
                switchTurnToHttpFallback();
              }
              return false;
            }
            const queued = wsPendingChunks.splice(0);
            for (const item of queued) {
              ttsWsClientRef.current?.pushText(contextId, item.text, item.flush);
            }
            return true;
          })
          .catch(() => {
            if (!controllers.chatSignal.aborted) {
              switchTurnToHttpFallback();
            }
            return false;
          });
      }

      try {
        const response = await fetch("/api/voice/public/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/x-ndjson, text/plain",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages: historyRef.current,
            source,
            stream: true,
            ...(useWsTts ? { wsTts: true } : {}),
            ...(cfg.preferredLanguage ? { preferredLanguage: cfg.preferredLanguage } : {}),
          }),
          signal: ttftLinked.signal,
        });

        if (!response.ok || !response.body) {
          const payload = (await response.json().catch(() => null)) as { error?: string; reason?: string } | null;
          if (response.status === 401) sessionTokenRef.current = null;
          if (
            cfg.target.kind === "demo" &&
            (response.status === 403 || payload?.reason === "limit_reached" || payload?.reason === "expired")
          ) {
            markSessionLimit(cfg.demoMessages?.sessionLimitReached ?? payload?.error ?? "Лимит демо-звонка исчерпан.");
          }
          throw new Error(cfg.demoMessages?.chatFailed ?? payload?.error ?? "Не удалось получить ответ агента.");
        }

        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        if (perfRef.current) {
          const srvTiming = response.headers.get("server-timing");
          perfRef.current.ragMs = parseServerTimingMetric(srvTiming, "rag");
          perfRef.current.chatAuthMs = parseServerTimingMetric(srvTiming, "auth");
        }
        const parser = new NdjsonChatStreamParser(contentType.includes("ndjson") ? "ndjson" : "plain");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        historyRef.current = [...historyRef.current, reply];
        beginSpokenMessage(replyMsgId, activeHttpMode ? "http" : "ws");
        setMessages((current) => [
          ...current,
          { id: replyMsgId, role: "assistant", content: "", source: "voice", streaming: true },
        ]);

        const sendWsPiece = (piece: string, isFirstPiece: boolean) => {
          if (!piece || activeHttpMode || !wsTurnState || controllers.chatSignal.aborted) return;
          const cleanedPiece = sanitizeTextForTts(piece);
          if (!cleanedPiece.trim()) return;
          if (isFirstPiece) {
            firstChunkDispatched = true;
            firstChunkStartsWithAck = startsWithVoiceAck(cleanedPiece);
            firstMainClipReady = true;
            cancelPendingFiller();
            stopTurnThinkingFoley();
            if (perfRef.current) {
              perfRef.current.firstSentenceMs = Math.round(performance.now() - chatStartAt);
            }
          }
          ttsEnqueued += 1;
          if (perfRef.current) {
            perfRef.current.chunksCount = ttsEnqueued;
          }
          const spokenPayload = piece.endsWith(" ") && !cleanedPiece.endsWith(" ") ? `${cleanedPiece} ` : cleanedPiece;
          const flushNow =
            /[.!?…][»"')\]\s]*$/u.test(spokenPayload) ||
            (isFirstPiece && /[,:;—–]\s*$/u.test(spokenPayload) && spokenPayload.trim().length >= 58);
          if (ttsWsClientRef.current?.isOpen()) {
            const sent = ttsWsClientRef.current.pushText(wsTurnState.contextId, spokenPayload, flushNow);
            if (sent) return;
          }
          wsPendingChunks.push({ text: spokenPayload, flush: flushNow });
        };

        const pushDeltaToOutput = (deltaText: string) => {
          if (!firstMainClipReady && startsWithVoiceAck(reply.content)) {
            firstChunkStartsWithAck = true;
            cancelPendingFiller();
          }
          if (activeHttpMode) {
            enqueueHttpSentences(splitter.push(deltaText));
            return;
          }
          if (!wsLeadFlushed) {
            wsLeadBuffer += deltaText;
            const readyToStrip =
              !turnBridgePhrase ||
              wsLeadBuffer.length >= 22 ||
              /[.!?…,:;—–]\s/u.test(wsLeadBuffer);
            if (!readyToStrip) return;
            wsLeadFlushed = true;
            const normalizedHead = stripRedundantLeadingAck(wsLeadBuffer, turnBridgePhrase);
            wsLeadBuffer = "";
            for (const piece of wsChunker.push(normalizedHead)) {
              sendWsPiece(piece, ttsEnqueued === 0);
            }
            return;
          }
          for (const piece of wsChunker.push(deltaText)) {
            sendWsPiece(piece, ttsEnqueued === 0);
          }
        };

        for (;;) {
          const activeTimeout = gotFirstToken ? 15_000 : VOICE_TIMEOUTS_MS.chatTtft;
          const { done, value } = await readChunkWithTimeout(reader, activeTimeout, controllers.chatSignal);
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (!chunk) continue;

          for (const ev of parser.push(chunk)) {
            if (ev.type === "delta") {
              if (!gotFirstToken) {
                gotFirstToken = true;
                pendingUserMessageRef.current = null;
                ttftLinked.clearTimer();
                if (perfRef.current) {
                  perfRef.current.ttftMs = Math.round(performance.now() - chatStartAt);
                }
              }
              reply.content += ev.text;
              setLastReply(reply.content);
              setMessages((current) =>
                current.map((item) => (item.id === replyMsgId ? { ...item, content: reply.content } : item)),
              );
              pushDeltaToOutput(ev.text);
            } else if (ev.type === "lead_captured") {
              configRef.current.onLeadCaptured?.({ sessionId: sessionIdRef.current });
            } else if (ev.type === "action_card") {
              setActiveActionCard(ev.card);
              configRef.current.onActionCardReceived?.(ev.card);
            } else if (ev.type === "error") {
              throw new Error(ev.error);
            }
          }
        }

        for (const ev of parser.flush()) {
          if (ev.type === "delta") {
            reply.content += ev.text;
            setLastReply(reply.content);
            setMessages((current) =>
              current.map((item) => (item.id === replyMsgId ? { ...item, content: reply.content } : item)),
            );
            pushDeltaToOutput(ev.text);
          } else if (ev.type === "lead_captured") {
            configRef.current.onLeadCaptured?.({ sessionId: sessionIdRef.current });
          } else if (ev.type === "action_card") {
            setActiveActionCard(ev.card);
            configRef.current.onActionCardReceived?.(ev.card);
          }
        }

        if (!controllers.chatSignal.aborted) {
          if (activeHttpMode) {
            enqueueHttpSentences(splitter.flush());
            httpStreamEndedRef.current = true;
          } else if (wsTurnState) {
            if (!wsLeadFlushed && wsLeadBuffer.trim()) {
              wsLeadFlushed = true;
              const normalizedTail = stripRedundantLeadingAck(wsLeadBuffer, turnBridgePhrase);
              wsLeadBuffer = "";
              for (const piece of wsChunker.push(normalizedTail)) {
                sendWsPiece(piece, ttsEnqueued === 0);
              }
            }
            for (const piece of wsChunker.flush()) {
              sendWsPiece(piece, ttsEnqueued === 0);
            }
            if (wsBeginPromise) {
              await wsBeginPromise;
            }
            if (!activeHttpMode && !controllers.chatSignal.aborted && activeWsTtsTurnRef.current === wsTurnState) {
              ttsWsClientRef.current?.finishContext(wsTurnState.contextId);
              if (!wsTurnState.receivedAudio && !wsTurnState.done && !wsTurnState.failed) {
                await new Promise<void>((resolve) => {
                  const waitTimer = setTimeout(() => {
                    if (wsTurnState && !wsTurnState.receivedAudio && !wsTurnState.failed && !controllers.chatSignal.aborted) {
                      switchTurnToHttpFallback();
                    }
                    resolve();
                  }, 2500);
                  const onAbort = () => {
                    clearTimeout(waitTimer);
                    resolve();
                  };
                  controllers.chatSignal.addEventListener("abort", onAbort, { once: true });
                  if (wsTurnState) {
                    wsTurnState.resolveWaiter = () => {
                      if (wsTurnState && (wsTurnState.receivedAudio || wsTurnState.done || wsTurnState.failed)) {
                        clearTimeout(waitTimer);
                        controllers.chatSignal.removeEventListener("abort", onAbort);
                        resolve();
                      }
                    };
                    if (wsTurnState.receivedAudio || wsTurnState.done || wsTurnState.failed) {
                      clearTimeout(waitTimer);
                      controllers.chatSignal.removeEventListener("abort", onAbort);
                      resolve();
                    }
                  }
                });
              }
            }
          }
        }
      } catch (failure) {
        if (wsTurnState && activeWsTtsTurnRef.current === wsTurnState && !wsTurnState.receivedAudio) {
          ttsWsClientRef.current?.cancelContext(wsTurnState.contextId);
          activeWsTtsTurnRef.current = null;
          pcmPlayerRef.current?.stopAll();
        }
        if (ttftLinked.isTimedOut()) {
          throw new Error(cfg.demoMessages?.streamTimeout ?? "Агент отвечает слишком долго. Попробуйте ещё раз.");
        }
        throw failure;
      } finally {
        ttftLinked.cleanup();
        stopTurnThinkingFoley();
        cancelPendingFiller();
        if (cancelFillerRef.current === cancelPendingFiller) cancelFillerRef.current = null;
        if (pendingUserMessageRef.current === userEntry) {
          pendingUserMessageRef.current = null;
          pendingUserMsgIdRef.current = null;
        }
        if (!reply.content.trim()) {
          historyRef.current = historyRef.current.filter((item) => item !== reply);
          setMessages((current) => current.filter((item) => item.id !== replyMsgId));
          completeSpokenMessage();
        } else {
          setMessages((current) =>
            current.map((item) => (item.id === replyMsgId ? { ...item, content: reply.content, streaming: false } : item)),
          );
          if (controllers.chatSignal.aborted) {
            completeSpokenMessage();
          } else if (!isSpeakingRef.current && !playbackQueueRef.current?.isSpeaking() && !pcmPlayerRef.current?.isSpeaking()) {
            httpStreamEndedRef.current = true;
          }
          if (cfg.language === "auto") {
            activeLanguageRef.current = detectUtteranceLanguage(reply.content, activeLanguageRef.current);
          }
        }
      }
    },
    [
      beginSpokenMessage,
      completeSpokenMessage,
      ensureSession,
      fetchFillerBlob,
      fetchSpeech,
      getAmbienceEngine,
      getFillerCacheKey,
      markSessionLimit,
      playPostSpeechBridgeClip,
      setSpeakingState,
    ],
  );

  const sendTextTurn = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      const cfg = configRef.current;
      if (!trimmed || limitReachedRef.current) return;
      if (!cfg.allowInterruptions && !isCheckInTurnRef.current && (isReplyingRef.current || isSpeakingRef.current)) {
        return;
      }

      ensureAudio();
      cancelBackchannel();
      continuationBufferRef.current.clear();
      isCheckInTurnRef.current = false;
      userIdleSinceRef.current = null;
      setCheckInAttempts(0);
      setIdleNotice(null);
      setError(null);
      perfRef.current = null;

      if (cfg.allowInterruptions || isReplyingRef.current || isSpeakingRef.current) {
        coordinatorRef.current?.interrupt({
          stopPlayback: stopSpeaking,
          resumeListening: micOnRef.current,
        });
      }

      const queue = playbackQueueRef.current;
      if (!coordinatorRef.current || !queue) return;

      await coordinatorRef.current.runChatOnlyPipeline({
        hasMic: () => micOnRef.current,
        streamChatAndSynthesize: (controllers) => streamChatTurn(trimmed, "text", controllers),
        queue,
        isExternalSpeaking: () => Boolean(pcmPlayerRef.current?.isSpeaking()),
        onError: (msg) => setError(msg),
      });
    },
    [cancelBackchannel, ensureAudio, stopSpeaking, streamChatTurn],
  );

  const runWsUserTurn = useCallback(
    async (recognizedText: string, sttLatencyMs: number) => {
      const trimmed = recognizedText.trim();
      const cfg = configRef.current;
      if (
        (!trimmed && !continuationBufferRef.current.hasPending()) ||
        (cfg.target.kind === "widget" && cfg.target.previewMode) ||
        limitReachedRef.current
      ) {
        return;
      }

      cancelBackchannel();
      isCheckInTurnRef.current = false;
      userIdleSinceRef.current = null;
      setCheckInAttempts(0);
      setIdleNotice(null);
      setError(null);

      const queue = playbackQueueRef.current;
      if (!coordinatorRef.current || !queue) return;

      perfRef.current = {
        vadSilenceMs: cfg.silenceTimeoutMs,
        sttMs: sttLatencyMs,
        sttSrvMs: sttLatencyMs,
        sttAuthMs: 0,
        sttModel: "gpt-4o-mini-transcribe-ws",
        ragMs: 0,
        chatAuthMs: 0,
        chatStartAt: performance.now(),
        ttftMs: 0,
        firstSentenceMs: 0,
        tts1Ms: 0,
        tts1TtfbMs: 0,
        tts1SrvMs: 0,
        tts1AuthMs: 0,
        tts1Mode: wsTtsEnabledRef.current ? "ws" : "",
        ttsModel: wsTtsEnabledRef.current ? ttsWsClientRef.current?.getActiveModelId() ?? "eleven_flash_v2_5" : "",
        bridgeUsed: "",
        chunksCount: 0,
        logged: false,
      };

      await coordinatorRef.current.runChatOnlyPipeline({
        hasMic: () => micOnRef.current,
        streamChatAndSynthesize: async (controllers) => {
          const mergedText = await continuationBufferRef.current.consumeMerged(trimmed, 8000);
          if (!mergedText || controllers.chatSignal.aborted) return;
          await streamChatTurn(mergedText, "voice", controllers);
        },
        queue,
        isExternalSpeaking: () => Boolean(pcmPlayerRef.current?.isSpeaking()),
        onError: (msg) => setError(msg),
      });
    },
    [cancelBackchannel, streamChatTurn],
  );

  useEffect(() => {
    runWsUserTurnRef.current = (text, sttLatencyMs) => {
      void runWsUserTurn(text, sttLatencyMs);
    };
  }, [runWsUserTurn]);

  const transcribeAndRespond = useCallback(
    async (blob: Blob) => {
      const cfg = configRef.current;
      if ((cfg.target.kind === "widget" && cfg.target.previewMode) || limitReachedRef.current) return;

      cancelBackchannel();
      stopLiveBackchannelTranscript();
      isCheckInTurnRef.current = false;
      userIdleSinceRef.current = null;
      setCheckInAttempts(0);
      setIdleNotice(null);
      setError(null);

      const queue = playbackQueueRef.current;
      if (!coordinatorRef.current || !queue) return;

      perfRef.current = {
        vadSilenceMs: cfg.silenceTimeoutMs,
        sttMs: 0,
        sttSrvMs: 0,
        sttAuthMs: 0,
        sttModel: "",
        ragMs: 0,
        chatAuthMs: 0,
        chatStartAt: performance.now(),
        ttftMs: 0,
        firstSentenceMs: 0,
        tts1Ms: 0,
        tts1TtfbMs: 0,
        tts1SrvMs: 0,
        tts1AuthMs: 0,
        tts1Mode: "",
        ttsModel: "",
        bridgeUsed: "",
        chunksCount: 0,
        logged: false,
      };
      const sttStartedAt = performance.now();

      await coordinatorRef.current.runVoicePipeline({
        hasMic: () => micOnRef.current,
        sttTimeoutMs: VOICE_TIMEOUTS_MS.stt,
        recognize: (signal) => {
          const sttPromise = (async () => {
            const token = await ensureSession();
            if (!token || signal.aborted) return "";
            const form = new FormData();
            form.append("audio", blob, "speech");
            if (cfg.preferredLanguage) {
              form.append("languageCode", cfg.preferredLanguage);
            }
            const response = await fetch("/api/voice/public/stt", {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` },
              body: form,
              signal,
            });
            const payload = (await response.json().catch(() => null)) as {
              text?: string;
              error?: string;
              reason?: string;
            } | null;
            if (!response.ok) {
              if (
                cfg.target.kind === "demo" &&
                (response.status === 403 || payload?.reason === "limit_reached" || payload?.reason === "expired")
              ) {
                markSessionLimit(cfg.demoMessages?.sessionLimitReached ?? payload?.error ?? "Лимит демо-звонка исчерпан.");
              }
              throw new Error(cfg.demoMessages?.sttFailed ?? payload?.error ?? "Не удалось распознать речь.");
            }
            if (perfRef.current) {
              const srvTiming = response.headers.get("server-timing");
              perfRef.current.sttMs = Math.round(performance.now() - sttStartedAt);
              perfRef.current.sttSrvMs = parseServerTimingMetric(srvTiming, "stt");
              perfRef.current.sttAuthMs = parseServerTimingMetric(srvTiming, "auth");
              perfRef.current.sttModel = response.headers.get("x-voice-stt-model") ?? "";
            }
            return payload?.text?.trim() ?? "";
          })();
          activeSttPromiseRef.current = sttPromise;
          void sttPromise.finally(() => {
            if (activeSttPromiseRef.current === sttPromise) {
              activeSttPromiseRef.current = null;
            }
          });
          return sttPromise;
        },
        streamChatAndSynthesize: async (recognizedText, controllers) => {
          const mergedText = await continuationBufferRef.current.consumeMerged(recognizedText, 8000);
          if (!mergedText || controllers.chatSignal.aborted) return;
          await streamChatTurn(mergedText, "voice", controllers);
        },
        queue,
        onError: (msg) => setError(msg),
      });
    },
    [cancelBackchannel, ensureSession, markSessionLimit, stopLiveBackchannelTranscript, streamChatTurn],
  );

  const scheduleRecorderRestart = useCallback((delayMs = 45) => {
    if (wsSttActiveRef.current) return;
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = setTimeout(() => {
      restartTimerRef.current = null;
      if (micOnRef.current && !wsSttActiveRef.current && !isReplyingRef.current && !isSpeakingRef.current && !limitReachedRef.current) {
        startRecorderRef.current();
      }
    }, delayMs);
  }, []);

  const startRecorder = useCallback(
    (options?: { preSeedVoice?: boolean }) => {
      const stream = micStreamRef.current;
      const analyser = micAnalyserRef.current;
      if (
        wsSttActiveRef.current ||
        !micOnRef.current ||
        !stream ||
        !analyser ||
        limitReachedRef.current ||
        recorderCtrlRef.current ||
        isReplyingRef.current ||
        isSpeakingRef.current
      ) {
        return;
      }

      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: 32_000,
        });
      } catch {
        try {
          recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        } catch {
          return;
        }
      }

      const chunks: Blob[] = [];
      let handledStop = false;
      let sendOnStop = false;
      let stopWatchdog: ReturnType<typeof setTimeout> | null = null;
      let srRestartTimer: ReturnType<typeof setTimeout> | null = null;
      let srFinalPrefix = "";
      let latestInstanceFinal = "";
      let srRestartCount = 0;

      const clearSrRestartTimer = () => {
        if (srRestartTimer) {
          clearTimeout(srRestartTimer);
          srRestartTimer = null;
        }
      };

      vadRef.current.resetUtterance();
      backchannelTrackerRef.current.resetTurn();
      stopLiveBackchannelTranscript();
      lastPartialSttAtRef.current = 0;

      if (options?.preSeedVoice) {
        vadRef.current.seedVoiceStart();
        lastUserSpeechActivityAtRef.current = performance.now();
        if (continuationBufferRef.current.hasPending() && performance.now() - lastCommittedAtRef.current < 3000) {
          const triggerMs = BACKCHANNEL_TIMING_MS[configRef.current.backchanneling.frequency].triggerMs;
          backchannelTrackerRef.current.seedSpeech(
            Math.min(lastCommittedSpeechMsRef.current, Math.max(0, triggerMs - 600)),
          );
        }
        setUserSpeakingState(true, "Слушаю…");
        userIdleSinceRef.current = null;
        setCheckInAttempts(0);
      } else {
        setUserSpeakingState(false);
      }

      const finalizeStop = () => {
        if (handledStop) return;
        handledStop = true;
        clearSrRestartTimer();
        stopLiveBackchannelTranscript();
        if (stopWatchdog) {
          clearTimeout(stopWatchdog);
          stopWatchdog = null;
        }
        if (recorderCtrlRef.current === ctrl) {
          recorderCtrlRef.current = null;
        }
        setUserSpeakingState(false);

        if (sendOnStop && chunks.length > 0 && micOnRef.current && !limitReachedRef.current) {
          const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
          if (blob.size >= 800) {
            void transcribeAndRespond(blob);
            return;
          }
        }
        if (micOnRef.current && !isReplyingRef.current && !isSpeakingRef.current && !limitReachedRef.current) {
          scheduleRecorderRestart(45);
        }
      };

      const stopRecorder = (send: boolean) => {
        if (handledStop) return;
        sendOnStop = send;
        clearSrRestartTimer();
        stopLiveBackchannelTranscript();
        if (recorderCtrlRef.current === ctrl) {
          recorderCtrlRef.current = null;
        }
        if (recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            finalizeStop();
            return;
          }
          if (!stopWatchdog) {
            stopWatchdog = setTimeout(() => {
              stopWatchdog = null;
              finalizeStop();
            }, VOICE_TIMEOUTS_MS.recorderStop);
          }
        } else {
          finalizeStop();
        }
      };

      const ctrl = {
        stop: stopRecorder,
        getSnapshotBlob: () =>
          chunks.length >= 12 ? new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }) : null,
      };
      recorderCtrlRef.current = ctrl;

      const cfgNow = configRef.current;
      const shouldRunLiveSr =
        cfgNow.backchanneling.enabled &&
        !(cfgNow.target.kind === "widget" && cfgNow.target.previewMode) &&
        !srFatalErrorRef.current;

      const attachSpeechRecognition = () => {
        const Recognition = getBrowserSpeechRecognitionCtor();
        if (!Recognition || handledStop || recorderCtrlRef.current !== ctrl || srFatalErrorRef.current) {
          return;
        }
        try {
          const rec = new Recognition();
          rec.continuous = true;
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          rec.lang = resolveSpeechRecognitionLang(activeLanguageRef.current);

          rec.onresult = (event) => {
            if (handledStop || recorderCtrlRef.current !== ctrl) return;
            let instanceFinal = "";
            let interimText = "";
            for (let i = 0; i < event.results.length; i += 1) {
              const res = event.results[i];
              const transcript = res?.[0]?.transcript?.trim() ?? "";
              if (!transcript) continue;
              if (res?.isFinal) {
                instanceFinal = instanceFinal ? `${instanceFinal} ${transcript}` : transcript;
              } else {
                interimText = interimText ? `${interimText} ${transcript}` : transcript;
              }
            }
            latestInstanceFinal = instanceFinal;
            const combined = [srFinalPrefix, instanceFinal, interimText].filter(Boolean).join(" ").trim();
            if (!combined) return;

            const isSegmentFinal = Boolean((srFinalPrefix || instanceFinal) && !interimText);
            const words = combined.split(/\s+/).filter(Boolean);
            const nowMs = performance.now();

            const markSrSpeechActivity = () => {
              lastUserSpeechActivityAtRef.current = nowMs;
              userIdleSinceRef.current = null;
              setCheckInAttempts(0);
              const wasSpeaking = vadRef.current.isUserSpeaking();
              vadRef.current.notifyExternalSpeechActivity();
              if (!wasSpeaking || !userSpeakingRef.current) {
                setUserSpeakingState(true, "Слушаю…");
              }
            };

            if (backchannelPlayingRef.current) {
              const tail = words.slice(srBaselineWordsBeforeBcRef.current).join(" ");
              if (tail && !isLikelyBackchannelEcho(tail, lastBackchannelPhraseRef.current)) {
                fadeOutAndCancelBackchannel(25);
                srHadResultRef.current = true;
                markSrSpeechActivity();
                backchannelTrackerRef.current.updateTranscript({
                  text: combined,
                  isFinal: isSegmentFinal,
                  nowMs,
                });
              }
              return;
            }

            if (nowMs < backchannelGuardUntilRef.current) {
              const tail = words.slice(srBaselineWordsBeforeBcRef.current).join(" ");
              if (tail && !isLikelyBackchannelEcho(tail, lastBackchannelPhraseRef.current)) {
                backchannelGuardUntilRef.current = 0;
                srHadResultRef.current = true;
                markSrSpeechActivity();
                backchannelTrackerRef.current.updateTranscript({
                  text: combined,
                  isFinal: isSegmentFinal,
                  nowMs,
                });
              }
              return;
            }

            srHadResultRef.current = true;
            markSrSpeechActivity();
            backchannelTrackerRef.current.updateTranscript({
              text: combined,
              isFinal: isSegmentFinal,
              nowMs,
            });
          };

          rec.onerror = (event) => {
            const errCode = event?.error ?? "";
            if (errCode === "not-allowed" || errCode === "service-not-allowed" || errCode === "audio-capture") {
              srFatalErrorRef.current = true;
            }
          };

          rec.onend = () => {
            if (speechRecRef.current !== rec) return;
            speechRecRef.current = null;
            if (latestInstanceFinal) {
              srFinalPrefix = [srFinalPrefix, latestInstanceFinal].filter(Boolean).join(" ").trim();
              latestInstanceFinal = "";
            }
            if (
              handledStop ||
              recorderCtrlRef.current !== ctrl ||
              !micOnRef.current ||
              srFatalErrorRef.current ||
              isReplyingRef.current ||
              isSpeakingRef.current ||
              srRestartCount >= 4
            ) {
              return;
            }
            srRestartCount += 1;
            clearSrRestartTimer();
            srRestartTimer = setTimeout(() => {
              srRestartTimer = null;
              attachSpeechRecognition();
            }, 200);
          };

          speechRecRef.current = rec;
          rec.start();
        } catch {
          speechRecRef.current = null;
        }
      };

      if (shouldRunLiveSr) {
        attachSpeechRecognition();
      }

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = finalizeStop;

      try {
        recorder.start(80);
      } catch {
        stopRecorder(false);
      }
    },
    [fadeOutAndCancelBackchannel, scheduleRecorderRestart, setUserSpeakingState, stopLiveBackchannelTranscript, transcribeAndRespond],
  );

  useEffect(() => {
    startRecorderRef.current = startRecorder;
  }, [startRecorder]);

  // Когда агент закончил говорить/думать, автоматически возобновляем HTTP-запись микрофона (если WS STT не активен)
  useEffect(() => {
    if (!isRecording || wsSttActiveRef.current) return;
    if (isSpeaking || isReplying) {
      if (restartTimerRef.current) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      recorderCtrlRef.current?.stop(false);
      return;
    }
    scheduleRecorderRestart(45);
  }, [isRecording, isReplying, isSpeaking, scheduleRecorderRestart]);

  const requestPartialTranscriptSnapshot = useCallback((token: string, nowMs: number) => {
    if (partialSttInFlightRef.current || nowMs - lastPartialSttAtRef.current < 4500) {
      return;
    }
    if (backchannelTrackerRef.current.getAccumulatedSpeechMs() < 2200) {
      return;
    }
    const activeCtrl = recorderCtrlRef.current;
    const blob = activeCtrl?.getSnapshotBlob?.();
    if (!blob || blob.size < 4000 || blob.size > 512_000) {
      return;
    }

    lastPartialSttAtRef.current = nowMs;
    partialSttInFlightRef.current = true;
    partialSttAbortRef.current?.abort();
    const controller = new AbortController();
    partialSttAbortRef.current = controller;

    const form = new FormData();
    form.append("audio", blob, "speech");
    form.append("partial", "1");
    if (configRef.current.preferredLanguage) {
      form.append("languageCode", configRef.current.preferredLanguage);
    }

    void (async () => {
      try {
        const response = await fetch("/api/voice/public/stt", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: form,
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const payload = (await response.json().catch(() => null)) as { text?: string } | null;
        const text = payload?.text?.trim() ?? "";
        if (
          text &&
          micOnRef.current &&
          !isReplyingRef.current &&
          !isSpeakingRef.current &&
          !backchannelPlayingRef.current &&
          recorderCtrlRef.current === activeCtrl
        ) {
          const nowMs = performance.now();
          lastUserSpeechActivityAtRef.current = nowMs;
          userIdleSinceRef.current = null;
          setCheckInAttempts(0);
          vadRef.current.notifyExternalSpeechActivity();
          if (!userSpeakingRef.current) {
            setUserSpeakingState(true, "Слушаю…");
          }
          backchannelTrackerRef.current.updateTranscript({
            text,
            isFinal: /[.!…]$/.test(text),
            nowMs,
          });
        }
      } catch {
        // Игнорируем отмену/ошибку фонового partial STT
      } finally {
        if (partialSttAbortRef.current === controller) {
          partialSttAbortRef.current = null;
        }
        partialSttInFlightRef.current = false;
      }
    })();
  }, [setUserSpeakingState]);

  const fireBackchannelClip = useCallback(
    (contextKind: BackchannelContextKind): boolean => {
      const cfg = configRef.current;
      if (!micOnRef.current || isReplyingRef.current || isSpeakingRef.current || backchannelPlayingRef.current) {
        return false;
      }
      const activeLang = activeLanguageRef.current;
      const effectiveCfgLang = cfg.preferredLanguage?.trim().toLowerCase() || cfg.language;
      const phrases = resolveBackchannelPhrases({
        backchanneling: cfg.backchanneling,
        speechPreset: cfg.speechPreset,
        language: effectiveCfgLang,
        fallbackLanguage: activeLang,
        voiceId: cfg.voiceId,
      });
      const cachedPhrases = phrases.filter((item) => fillerCacheRef.current.has(getFillerCacheKey(item, activeLang)));
      if (cachedPhrases.length === 0) {
        return false;
      }

      const phrase = selectContextualBackchannelPhrase({
        backchanneling: cfg.backchanneling,
        speechPreset: cfg.speechPreset,
        language: effectiveCfgLang,
        fallbackLanguage: activeLang,
        voiceId: cfg.voiceId,
        context: contextKind,
        lastPhrase: lastAckPhraseRef.current ?? lastBackchannelPhraseRef.current,
        allowedPhrases: cachedPhrases,
      });
      if (!phrase) return false;

      const clip = fillerCacheRef.current.get(getFillerCacheKey(phrase, activeLang));
      ensureAudio();
      const bcAudio = backchannelAudioRef.current;
      if (!clip) return false;

      srBaselineWordsBeforeBcRef.current = backchannelTrackerRef.current.getTranscriptWordCount();
      backchannelStartedAtRef.current = performance.now();
      backchannelResumeHoldMsRef.current = 0;
      lastBackchannelPhraseRef.current = phrase;
      lastAckPhraseRef.current = phrase;
      lastBackchannelAtRef.current = performance.now();
      backchannelPlayingRef.current = true;
      const effectiveTrim =
        clip.activeRms !== null
          ? computeGainTrimForRms(clip.activeRms, {
              targetRms: mainVoiceActiveRmsRef.current ?? VOICE_PLAYBACK_GAIN.targetRms,
            })
          : clip.gainTrim;
      const targetGain = VOICE_PLAYBACK_GAIN.main * VOICE_PLAYBACK_GAIN.backchannelRelative * effectiveTrim;

      const context = audioCtxRef.current;
      const limiter = limiterRef.current;
      if (context && limiter && clip.audioBuffer) {
        void context.resume();
        const source = context.createBufferSource();
        source.buffer = clip.audioBuffer;
        const shotGain = context.createGain();
        const nowTime = context.currentTime;
        const playDurationSec = clip.trimDurationSec ?? clip.durationSec ?? 1.2;
        shotGain.gain.setValueAtTime(Math.max(0.001, targetGain * 0.12), nowTime);
        shotGain.gain.linearRampToValueAtTime(targetGain, nowTime + VOICE_PLAYBACK_GAIN.fadeInSec);
        if (playDurationSec >= 0.08) {
          const fadeOutSec = 0.014;
          const fadeOutStart = nowTime + Math.max(VOICE_PLAYBACK_GAIN.fadeInSec, playDurationSec - fadeOutSec);
          shotGain.gain.setValueAtTime(targetGain, fadeOutStart);
          shotGain.gain.linearRampToValueAtTime(0.001, fadeOutStart + fadeOutSec);
        }
        source.connect(shotGain);
        shotGain.connect(limiter);

        backchannelSourceRef.current = source;
        backchannelShotGainRef.current = shotGain;

        let finished = false;
        const finishBufferBc = () => {
          if (finished) return;
          finished = true;
          if (backchannelWatchdogRef.current) {
            clearTimeout(backchannelWatchdogRef.current);
            backchannelWatchdogRef.current = null;
          }
          source.onended = null;
          if (backchannelSourceRef.current === source) backchannelSourceRef.current = null;
          if (backchannelShotGainRef.current === shotGain) backchannelShotGainRef.current = null;
          try {
            source.disconnect();
          } catch {
            // ignore
          }
          try {
            shotGain.disconnect();
          } catch {
            // ignore
          }
          backchannelGuardUntilRef.current = performance.now() + 120;
          backchannelPlayingRef.current = false;
        };

        if (backchannelWatchdogRef.current) {
          clearTimeout(backchannelWatchdogRef.current);
        }
        backchannelWatchdogRef.current = setTimeout(
          finishBufferBc,
          Math.max(3000, Math.round((playDurationSec + 1.5) * 1000)),
        );
        source.onended = finishBufferBc;
        try {
          source.start(0, clip.trimStartSec, clip.trimDurationSec ?? undefined);
          return true;
        } catch {
          finishBufferBc();
        }
      }

      if (!bcAudio) {
        backchannelPlayingRef.current = false;
        return false;
      }

      if (bcAudioConnectedRef.current && context && bcGainRef.current) {
        bcGainRef.current.gain.setValueAtTime(targetGain, context.currentTime);
        bcAudio.volume = 1;
      } else {
        bcAudio.volume = Math.min(1, VOICE_PLAYBACK_GAIN.backchannelRelative * effectiveTrim);
      }

      let finished = false;
      const finishBc = () => {
        if (finished) return;
        finished = true;
        if (backchannelWatchdogRef.current) {
          clearTimeout(backchannelWatchdogRef.current);
          backchannelWatchdogRef.current = null;
        }
        bcAudio.onplaying = null;
        bcAudio.onended = null;
        bcAudio.onerror = null;
        backchannelGuardUntilRef.current = performance.now() + 120;
        backchannelPlayingRef.current = false;
      };

      if (backchannelWatchdogRef.current) {
        clearTimeout(backchannelWatchdogRef.current);
      }
      backchannelWatchdogRef.current = setTimeout(
        finishBc,
        Math.max(4500, Math.round(((clip.durationSec ?? 2) + 2) * 1000)),
      );

      bcAudio.onplaying = () => applyFadeInGain(bcGainRef.current, targetGain);
      bcAudio.onended = finishBc;
      bcAudio.onerror = finishBc;
      bcAudio.src = clip.url;
      bcAudio.currentTime = 0;
      void bcAudio.play().catch(finishBc);
      return true;
    },
    [applyFadeInGain, ensureAudio, getFillerCacheKey],
  );

  // Непрерывный RAF-монитор: калибровка шума, VAD записи, поддакивание и перебивание (barge-in)
  const startVadMonitorLoop = useCallback(() => {
    stopVadMonitorLoop();
    const analyser = micAnalyserRef.current;
    if (!analyser) return;

    const samples = new Float32Array(analyser.fftSize);
    let lastTickAt = performance.now();

    const tick = (now: number) => {
      if (!micOnRef.current || !micAnalyserRef.current || limitReachedRef.current) {
        micRafRef.current = null;
        return;
      }
      const dtMs = now - lastTickAt;
      if (dtMs < VAD_SAMPLE_INTERVAL_MS) {
        micRafRef.current = window.requestAnimationFrame(tick);
        return;
      }
      lastTickAt = now;

      micAnalyserRef.current.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const s = samples[i]!;
        sum += s * s;
      }
      const rms = Math.sqrt(sum / samples.length);
      latestMicRmsRef.current = rms;
      const thresholds = vadRef.current.getThresholds();
      const resumeThreshold = Math.max(thresholds.bargeInThreshold, thresholds.speechThreshold * 1.45);

      if (backchannelPlayingRef.current) {
        if (now - backchannelStartedAtRef.current >= 55) {
          if (rms > resumeThreshold) {
            backchannelResumeHoldMsRef.current += dtMs;
            if (backchannelResumeHoldMsRef.current >= 60) {
              fadeOutAndCancelBackchannel(25);
            }
          } else {
            backchannelResumeHoldMsRef.current = Math.max(0, backchannelResumeHoldMsRef.current - dtMs * 0.5);
          }
        }
        if (backchannelPlayingRef.current) {
          micRafRef.current = window.requestAnimationFrame(tick);
          return;
        }
      }

      if (now < backchannelGuardUntilRef.current) {
        if (rms > resumeThreshold) {
          backchannelGuardUntilRef.current = 0;
        } else {
          micRafRef.current = window.requestAnimationFrame(tick);
          return;
        }
      }

      const cfg = configRef.current;
      const busy = isReplyingRef.current || isSpeakingRef.current;

      if (busy) {
        userSpeechStartedAtRef.current = 0;
        ambienceEngineRef.current?.cancelNotesBurst(60);
        const allowBargeIn = cfg.allowInterruptions || isCheckInTurnRef.current;
        const speakerGuardOk = !isSpeakingRef.current || now - lastPlaybackStartAtRef.current >= 320;
        const preview = cfg.target.kind === "widget" && cfg.target.previewMode;
        if (!preview && allowBargeIn && speakerGuardOk && !backchannelPlayingRef.current) {
          const thresholdOverride =
            isReplyingRef.current && !isSpeakingRef.current
              ? Math.max(thresholds.speechThreshold * 1.25, 0.024)
              : undefined;
          if (vadRef.current.processBargeInTick(rms, dtMs, thresholdOverride ? { thresholdOverride } : undefined)) {
            interruptAgent({ resumeListening: true, preSeedVoice: true });
          }
        }
      } else if (recorderCtrlRef.current) {
        vadRef.current.resetBargeIn();
        const action = vadRef.current.processListeningTick(rms, dtMs);
        if (action === "speech_start") {
          lastUserSpeechActivityAtRef.current = now;
          backchannelTrackerRef.current.seedSpeech(140);
          userIdleSinceRef.current = null;
          setCheckInAttempts(0);
          setUserSpeakingState(true, "Слушаю…");
        } else if (action === "voice") {
          lastUserSpeechActivityAtRef.current = now;
          userIdleSinceRef.current = null;
        } else if (action === "commit") {
          lastUserSpeechActivityAtRef.current = now;
          lastCommittedSpeechMsRef.current = backchannelTrackerRef.current.getAccumulatedSpeechMs();
          lastCommittedAtRef.current = now;
          userSpeechStartedAtRef.current = 0;
          ambienceEngineRef.current?.cancelNotesBurst(60);
          backchannelTrackerRef.current.resetTurn();
          recorderCtrlRef.current?.stop(true);
        } else if (action === "idle_restart" && srHadResultRef.current) {
          lastUserSpeechActivityAtRef.current = now;
          userIdleSinceRef.current = null;
          vadRef.current.notifyExternalSpeechActivity();
          setUserSpeakingState(true, "Слушаю…");
        } else if (action === "discard" || action === "idle_restart") {
          lastCommittedSpeechMsRef.current = 0;
          userSpeechStartedAtRef.current = 0;
          ambienceEngineRef.current?.cancelNotesBurst(60);
          backchannelTrackerRef.current.resetTurn();
          recorderCtrlRef.current?.stop(false);
        }

        const isActiveUserSpeech = vadRef.current.isUserSpeaking();
        if (isActiveUserSpeech && !isSpeakingRef.current && !isReplyingRef.current) {
          if (userSpeechStartedAtRef.current === 0) userSpeechStartedAtRef.current = now;
          const continuousSpeechMs = now - userSpeechStartedAtRef.current;
          if (
            cfg.foleyTypingNotes &&
            !(cfg.target.kind === "widget" && cfg.target.previewMode) &&
            foleySchedulerRef.current.canFireUserSpeechNotes({
              enabled: true,
              isUserSpeaking: true,
              isAssistantSpeaking: isSpeakingRef.current,
              isAssistantReplying: isReplyingRef.current,
              speechMs: continuousSpeechMs,
              nowMs: now,
              lastBackchannelAtMs: lastBackchannelAtRef.current,
              backchannelPlaying: backchannelPlayingRef.current,
            })
          ) {
            void getAmbienceEngine().playNotesBurst();
          }
        } else {
          userSpeechStartedAtRef.current = 0;
          ambienceEngineRef.current?.cancelNotesBurst(60);
        }

        if (
          cfg.backchanneling.enabled &&
          isActiveUserSpeech &&
          !backchannelPlayingRef.current &&
          !(cfg.target.kind === "widget" && cfg.target.previewMode)
        ) {
          const activeLang = activeLanguageRef.current;
          const timing = BACKCHANNEL_TIMING_MS[cfg.backchanneling.frequency];
          const phrases = resolveBackchannelPhrases({
            backchanneling: cfg.backchanneling,
            speechPreset: cfg.speechPreset,
            language: cfg.preferredLanguage?.trim().toLowerCase() || cfg.language,
            fallbackLanguage: activeLang,
            voiceId: cfg.voiceId,
          });
          const hasCached = phrases.some((item) => fillerCacheRef.current.has(getFillerCacheKey(item, activeLang)));
          if (!hasCached && sessionTokenRef.current && backchannelTrackerRef.current.getAccumulatedSpeechMs() >= 800) {
            preloadFillersAndBackchannels(sessionTokenRef.current);
          }
          if (!srHadResultRef.current && sessionTokenRef.current) {
            requestPartialTranscriptSnapshot(sessionTokenRef.current, now);
          }
          const isVoiceActive = rms > getBackchannelVoiceThreshold(thresholds);
          const decision = backchannelTrackerRef.current.evaluate({
            isVoiceActive,
            dtMs,
            nowMs: now,
            silenceTimeoutMs: cfg.silenceTimeoutMs,
            triggerMs: timing.triggerMs,
            cooldownMs: timing.cooldownMs,
            ready: hasCached,
            preferMicroPause: cfg.backchanneling.frequency === "active",
          });
          if (decision) {
            fireBackchannelClip(decision.context);
          }
        }
      } else if (wsSttActiveRef.current) {
        vadRef.current.resetBargeIn();
        if (!userSpeakingRef.current && !vadRef.current.isUserSpeaking()) {
          vadRef.current.updateAmbientNoiseFloor(rms, dtMs);
        }
        if (echoTailTimerRef.current !== null && rms > thresholds.speechThreshold * 1.35) {
          clearTimeout(echoTailTimerRef.current);
          echoTailTimerRef.current = null;
          sttWsClientRef.current?.unmute({ flushPreRollMs: 250 });
        }
        const wsUserSpeaking = userSpeakingRef.current || vadRef.current.isUserSpeaking();
        if (wsUserSpeaking && !isSpeakingRef.current && !isReplyingRef.current) {
          if (userSpeechStartedAtRef.current === 0) userSpeechStartedAtRef.current = now;
          const continuousSpeechMs = now - userSpeechStartedAtRef.current;
          if (
            cfg.foleyTypingNotes &&
            !(cfg.target.kind === "widget" && cfg.target.previewMode) &&
            foleySchedulerRef.current.canFireUserSpeechNotes({
              enabled: true,
              isUserSpeaking: true,
              isAssistantSpeaking: isSpeakingRef.current,
              isAssistantReplying: isReplyingRef.current,
              speechMs: continuousSpeechMs,
              nowMs: now,
              lastBackchannelAtMs: lastBackchannelAtRef.current,
              backchannelPlaying: backchannelPlayingRef.current,
            })
          ) {
            void getAmbienceEngine().playNotesBurst();
          }
        } else {
          userSpeechStartedAtRef.current = 0;
          ambienceEngineRef.current?.cancelNotesBurst(60);
        }
        if (
          cfg.backchanneling.enabled &&
          wsUserSpeaking &&
          !backchannelPlayingRef.current &&
          !(cfg.target.kind === "widget" && cfg.target.previewMode)
        ) {
          const activeLang = activeLanguageRef.current;
          const timing = BACKCHANNEL_TIMING_MS[cfg.backchanneling.frequency];
          const phrases = resolveBackchannelPhrases({
            backchanneling: cfg.backchanneling,
            speechPreset: cfg.speechPreset,
            language: cfg.preferredLanguage?.trim().toLowerCase() || cfg.language,
            fallbackLanguage: activeLang,
            voiceId: cfg.voiceId,
          });
          const hasCached = phrases.some((item) => fillerCacheRef.current.has(getFillerCacheKey(item, activeLang)));
          if (!hasCached && sessionTokenRef.current && backchannelTrackerRef.current.getAccumulatedSpeechMs() >= 800) {
            preloadFillersAndBackchannels(sessionTokenRef.current);
          }
          const isVoiceActive = rms > getBackchannelVoiceThreshold(thresholds);
          const decision = backchannelTrackerRef.current.evaluate({
            isVoiceActive,
            dtMs,
            nowMs: now,
            silenceTimeoutMs: cfg.silenceTimeoutMs,
            triggerMs: timing.triggerMs,
            cooldownMs: timing.cooldownMs,
            ready: hasCached,
            preferMicroPause: cfg.backchanneling.frequency === "active",
          });
          if (decision) {
            fireBackchannelClip(decision.context);
          }
        }
      }

      micRafRef.current = window.requestAnimationFrame(tick);
    };

    micRafRef.current = window.requestAnimationFrame(tick);
  }, [
    fadeOutAndCancelBackchannel,
    fireBackchannelClip,
    getAmbienceEngine,
    getFillerCacheKey,
    interruptAgent,
    preloadFillersAndBackchannels,
    requestPartialTranscriptSnapshot,
    setUserSpeakingState,
    stopVadMonitorLoop,
  ]);

  const triggerSilenceCheckIn = useCallback(
    async (attempt: number, silenceSec: number) => {
      const cfg = configRef.current;
      if ((cfg.target.kind === "widget" && cfg.target.previewMode) || limitReachedRef.current || !micOnRef.current) {
        return;
      }
      const reengage = cfg.silenceReengage;
      if (!reengage.enabled) return;

      const recentActivityGuardMs = Math.max(3000, reengage.delay_sec * 1000 - 500);
      if (
        isBootingRef.current ||
        userSpeakingRef.current ||
        vadRef.current.isUserSpeaking() ||
        isReplyingRef.current ||
        isSpeakingRef.current ||
        backchannelTrackerRef.current.getAccumulatedSpeechMs() > 0 ||
        (lastUserSpeechActivityAtRef.current > 0 &&
          performance.now() - lastUserSpeechActivityAtRef.current < recentActivityGuardMs)
      ) {
        return;
      }

      const queue = playbackQueueRef.current;
      const coordinator = coordinatorRef.current;
      if (!queue || !coordinator) return;

      isCheckInTurnRef.current = true;

      await coordinator.runChatOnlyPipeline({
        hasMic: () => micOnRef.current,
        queue,
        isExternalSpeaking: () => Boolean(pcmPlayerRef.current?.isSpeaking()),
        onError: () => undefined,
        streamChatAndSynthesize: async (controllers) => {
          const token = await ensureSession();
          if (!token || controllers.chatSignal.aborted || !micOnRef.current) return;

          if (reengage.mode === "phrases") {
            const activeLang = activeLanguageRef.current;
            const templates = resolveSilenceReengagePhrases({
              reengage,
              speechPreset: cfg.speechPreset,
              language: cfg.preferredLanguage?.trim().toLowerCase() || cfg.language,
              fallbackLanguage: activeLang,
            });
            const pickedTemplate = pickNextFillerPhrase(templates, lastCheckInPhraseRef.current);
            if (!pickedTemplate) return;

            const clientName = extractClientNameFromHistory(historyRef.current);
            const phrase = formatSilenceReengagePhrase(pickedTemplate, clientName);
            if (!phrase) return;

            const clip = await fetchFillerBlob(phrase, token, controllers.chatSignal, activeLang);
            if (!clip || controllers.chatSignal.aborted || !micOnRef.current) return;

            lastCheckInPhraseRef.current = pickedTemplate;
            const checkInId = `assistant-${++msgSeqRef.current}`;
            historyRef.current = [...historyRef.current, { role: "assistant", content: phrase }];
            setMessages((current) => [...current, { id: checkInId, role: "assistant", content: phrase, source: "voice" }]);
            setLastReply(phrase);
            beginSpokenMessage(checkInId, "http");
            httpStreamEndedRef.current = true;
            const effectiveTrim =
              clip.activeRms !== null
                ? computeGainTrimForRms(clip.activeRms, {
                    targetRms: mainVoiceActiveRmsRef.current ?? VOICE_PLAYBACK_GAIN.targetRms,
                  })
                : clip.gainTrim;
            queue.enqueue(
              Promise.resolve({
                url: URL.createObjectURL(clip.blob),
                audioBuffer: clip.audioBuffer,
                trimStartSec: clip.trimStartSec,
                trimDurationSec: clip.trimDurationSec,
                gainMultiplier: VOICE_PLAYBACK_GAIN.thinkingFillerRelative * effectiveTrim,
              }),
            );
            return;
          }

          const ttftLinked = linkAbortSignal(controllers.chatSignal, VOICE_TIMEOUTS_MS.chatTtft);
          const reply: VoiceChatMessage = { role: "assistant", content: "" };
          const splitter = new SentenceStreamSplitter();
          try {
            const response = await fetch("/api/voice/public/chat", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/x-ndjson, text/plain",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                messages: historyRef.current,
                silenceCheckIn: true,
                attempt,
                silenceSec,
                stream: true,
                ...(cfg.preferredLanguage ? { preferredLanguage: cfg.preferredLanguage } : {}),
              }),
              signal: ttftLinked.signal,
            });
            if (!response.ok || !response.body || controllers.chatSignal.aborted) return;

            const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
            const parser = new NdjsonChatStreamParser(contentType.includes("ndjson") ? "ndjson" : "plain");
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let gotFirst = false;

            const checkInMsgId = `assistant-${++msgSeqRef.current}`;
            historyRef.current = [...historyRef.current, reply];
            beginSpokenMessage(checkInMsgId, wsTtsEnabledRef.current ? "ws" : "http");
            setMessages((current) => [
              ...current,
              { id: checkInMsgId, role: "assistant", content: "", source: "voice", streaming: true },
            ]);
            for (;;) {
              const { done, value } = await readChunkWithTimeout(
                reader,
                gotFirst ? 10_000 : VOICE_TIMEOUTS_MS.chatTtft,
                controllers.chatSignal,
              );
              if (done || controllers.chatSignal.aborted) break;
              const chunk = decoder.decode(value, { stream: true });
              if (!chunk) continue;
              for (const ev of parser.push(chunk)) {
                if (ev.type === "delta") {
                  if (!gotFirst) {
                    gotFirst = true;
                    ttftLinked.clearTimer();
                  }
                  reply.content += ev.text;
                  setLastReply(reply.content);
                  setMessages((current) =>
                    current.map((item) => (item.id === checkInMsgId ? { ...item, content: reply.content } : item)),
                  );
                }
              }
            }
            const finalCheckIn = reply.content.trim();
            if (!finalCheckIn) {
              historyRef.current = historyRef.current.filter((item) => item !== reply);
              setMessages((current) => current.filter((item) => item.id !== checkInMsgId));
              completeSpokenMessage();
            } else {
              setMessages((current) =>
                current.map((item) =>
                  item.id === checkInMsgId ? { ...item, content: finalCheckIn, streaming: false } : item,
                ),
              );
              lastCheckInPhraseRef.current = finalCheckIn;
              if (!controllers.chatSignal.aborted && micOnRef.current) {
                const spokeViaWs = await speakGreetingViaWs(finalCheckIn, token, activeLanguageRef.current);
                if (!spokeViaWs && !controllers.chatSignal.aborted && micOnRef.current) {
                  speechPlaybackModeRef.current = "http";
                  for (const s of splitter.push(finalCheckIn)) enqueueSpeech(s, token);
                  for (const s of splitter.flush()) enqueueSpeech(s, token);
                  httpStreamEndedRef.current = true;
                }
              } else {
                completeSpokenMessage();
              }
            }
          } finally {
            ttftLinked.cleanup();
          }
        },
      });
    },
    [beginSpokenMessage, completeSpokenMessage, enqueueSpeech, ensureSession, fetchFillerBlob, speakGreetingViaWs],
  );

  // Контур тишины: напоминания о себе + общий idle_timeout_sec
  useEffect(() => {
    const preview = config.target.kind === "widget" && config.target.previewMode;
    if (!isRecording || isBooting || isSpeaking || isReplying || userSpeaking || preview || limitReached) {
      return;
    }

    isCheckInTurnRef.current = false;
    if (userIdleSinceRef.current === null) {
      userIdleSinceRef.current = performance.now();
    }

    const idleTimeoutSec = Math.max(10, config.idleTimeoutSec || 30);
    const totalIdleMs = idleTimeoutSec * 1000;
    const elapsedIdleMs = Math.max(0, performance.now() - userIdleSinceRef.current);
    const remainingIdleMs = Math.max(0, totalIdleMs - elapsedIdleMs);

    const idleTimer = window.setTimeout(() => {
      if (
        userSpeakingRef.current ||
        vadRef.current.isUserSpeaking() ||
        isReplyingRef.current ||
        isSpeakingRef.current ||
        (lastUserSpeechActivityAtRef.current > 0 && performance.now() - lastUserSpeechActivityAtRef.current < 4000)
      ) {
        userIdleSinceRef.current = null;
        return;
      }
      releaseMic();
      endRemoteSession("completed");
      setIdleNotice(
        configRef.current.demoMessages?.endedIdle ??
          "Разговор завершён из-за тишины. Нажмите на микрофон, чтобы продолжить.",
      );
    }, remainingIdleMs);

    const reengage = config.silenceReengage;
    let checkInTimer: number | null = null;

    if (
      reengage.enabled &&
      checkInAttempts < reengage.max_attempts &&
      reengage.delay_sec < idleTimeoutSec
    ) {
      const delayMs = reengage.delay_sec * 1000;
      if (delayMs + 1500 < remainingIdleMs) {
        checkInTimer = window.setTimeout(() => {
          const recentActivityGuardMs = Math.max(3000, delayMs - 500);
          if (
            userSpeakingRef.current ||
            vadRef.current.isUserSpeaking() ||
            isReplyingRef.current ||
            isSpeakingRef.current ||
            backchannelTrackerRef.current.getAccumulatedSpeechMs() > 0 ||
            (lastUserSpeechActivityAtRef.current > 0 &&
              performance.now() - lastUserSpeechActivityAtRef.current < recentActivityGuardMs)
          ) {
            userIdleSinceRef.current = null;
            return;
          }
          const nextAttempt = checkInAttempts + 1;
          setCheckInAttempts(nextAttempt);
          const silenceSec = Math.max(
            reengage.delay_sec,
            Math.round((performance.now() - (userIdleSinceRef.current ?? performance.now())) / 1000),
          );
          void triggerSilenceCheckIn(nextAttempt, silenceSec);
        }, delayMs);
      }
    }

    return () => {
      window.clearTimeout(idleTimer);
      if (checkInTimer !== null) window.clearTimeout(checkInTimer);
    };
  }, [
    checkInAttempts,
    config.idleTimeoutSec,
    config.silenceReengage,
    config.target,
    endRemoteSession,
    isBooting,
    isRecording,
    isReplying,
    isSpeaking,
    limitReached,
    releaseMic,
    triggerSilenceCheckIn,
    userSpeaking,
  ]);

  const toggleMic = useCallback(() => {
    if (limitReachedRef.current || !supported) return;
    ensureAudio();
    const cfg = configRef.current;

    if (isRecordingRef.current && (isSpeakingRef.current || isReplyingRef.current)) {
      if (cfg.allowInterruptions || isCheckInTurnRef.current) {
        interruptAgent({ resumeListening: true });
      }
      return;
    }
    if (isRecordingRef.current) {
      releaseMic();
      setIsMicPaused(true);
      return;
    }

    userIdleSinceRef.current = null;
    setCheckInAttempts(0);
    setIdleNotice(null);
    setError(null);
    setIsMicPaused(false);
    setMicDenied(false);

    if (cfg.target.kind === "widget" && cfg.target.previewMode) {
      micOnRef.current = true;
      isRecordingRef.current = true;
      setIsRecording(true);
      const greeting = cfg.greetingText.trim();
      if (greeting) {
        setLastReply(greeting);
        if (historyRef.current.length === 0) {
          const greetId = `assistant-${++msgSeqRef.current}`;
          historyRef.current = [{ role: "assistant", content: greeting }];
          setMessages([{ id: greetId, role: "assistant", content: greeting, source: "voice" }]);
        }
      }
      return;
    }

    micOnRef.current = true;
    isBootingRef.current = true;
    setIsBooting(true);
    isRecordingRef.current = true;
    setIsRecording(true);

    void (async () => {
      let localStream: MediaStream | null = null;
      try {
        const prepareGreetingPromise = cfg.prepareGreeting
          ? Promise.race([
              cfg.prepareGreeting().catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
            ])
          : Promise.resolve(null);

        const [token, stream, preparedGreeting] = await Promise.all([
          ensureSession(),
          navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          }),
          prepareGreetingPromise,
        ]);
        localStream = stream;
        if (!token || !micOnRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        const Ctx =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        const context = new Ctx();
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(stream).connect(analyser);
        void context.resume();

        micStreamRef.current = stream;
        micCtxRef.current = context;
        micAnalyserRef.current = analyser;
        vadRef.current.resetSession();

        // Параллельная запись единого двустороннего аудио (клиент + ассистент) без влияния на динамики.
        if (!sessionRecorderRef.current && sessionIdRef.current && audioCtxRef.current) {
          const rec = new VoiceSessionRecorder();
          const started = rec.start({
            audioContext: audioCtxRef.current,
            assistantNode: limiterRef.current ?? mainGainRef.current,
            micStream: stream,
          });
          if (started) {
            sessionRecorderRef.current = rec;
          }
        }

        // Слой присутствия и атмосферы стартует перед приветствием, после успешного доступа к микрофону.
        const activeCfg = configRef.current;
        const ambienceEngine = getAmbienceEngine();
        if (foleySchedulerRef.current.canFireCallConnect({ enabled: Boolean(activeCfg.foleyCallConnect) })) {
          void ambienceEngine.playCallConnect();
        }
        if ((activeCfg.ambiencePreset ?? "none") !== "none") {
          void ambienceEngine.startAmbience(activeCfg.ambiencePreset ?? "none", activeCfg.ambienceVolume ?? 25);
        }
        if (
          activeCfg.foleyActionClick &&
          !isMutedRef.current &&
          !(activeCfg.target.kind === "widget" && activeCfg.target.previewMode)
        ) {
          ambienceEngine.startRegularClicks();
        }

        // Мониторинг стартует сразу до приветствия, чтобы перебивание (barge-in) работало даже на стартовой реплике.
        startVadMonitorLoop();

        const wsTokens = await fetchWsTokens(token, ["stt", "tts"], activeLanguageRef.current);
        if (!micOnRef.current) return;

        if (wsTokens.tts) {
          wsTtsEnabledRef.current = true;
          wsTtsConsecutiveFailsRef.current = 0;
          const ttsClient = ensureTtsWsClient(token, wsTokens.tts);
          void ttsClient.ensureConnected(activeLanguageRef.current);
        } else {
          wsTtsEnabledRef.current = false;
        }

        if (wsTokens.stt) {
          let preMintedStt: SttWsTokenPayload | null = wsTokens.stt;
          wsSttActiveRef.current = true;
          const sttClient = new RealtimeSttWsClient({
            fetchToken: async () => {
              if (preMintedStt) {
                const picked = preMintedStt;
                preMintedStt = null;
                return picked;
              }
              const refreshed = await fetchWsTokens(token, ["stt"], activeLanguageRef.current);
              return refreshed.stt;
            },
            onSpeechStarted: (nowMs) => {
              if (!micOnRef.current) return;
              if (wsMergeTimerRef.current) {
                clearTimeout(wsMergeTimerRef.current);
                wsMergeTimerRef.current = null;
              }
              lastUserSpeechActivityAtRef.current = nowMs;
              userIdleSinceRef.current = null;
              setCheckInAttempts(0);

              const cfgNow = configRef.current;
              const busyNow = isSpeakingRef.current || isReplyingRef.current;
              if (busyNow) {
                const allowBargeIn = cfgNow.allowInterruptions || isCheckInTurnRef.current;
                const thresholdsNow = vadRef.current.getThresholds();
                const speakerGuardOk =
                  !isSpeakingRef.current ||
                  (nowMs - lastPlaybackStartAtRef.current >= 320 &&
                    latestMicRmsRef.current > thresholdsNow.speechThreshold * 1.15);
                if (allowBargeIn && speakerGuardOk) {
                  interruptAgentRef.current({ resumeListening: true, preSeedVoice: true });
                }
                return;
              }

              vadRef.current.notifyExternalSpeechActivity();
              backchannelTrackerRef.current.seedSpeech(180);
              setUserSpeakingState(true, configRef.current.demoMessages?.listening ?? "Слушаю…");
            },
            onInterimTranscript: (interimText) => {
              if (!micOnRef.current || isSpeakingRef.current) return;
              const nowMs = performance.now();
              lastUserSpeechActivityAtRef.current = nowMs;
              userIdleSinceRef.current = null;
              setCheckInAttempts(0);
              if (userSpeakingRef.current) {
                setInterim(interimText.length > 72 ? `…${interimText.slice(-70)}` : interimText);
              }
              backchannelTrackerRef.current.updateTranscript({
                text: interimText,
                isFinal: false,
                nowMs,
              });
            },
            onSpeechStopped: (stoppedAtMs) => {
              wsSpeechStoppedAtRef.current = stoppedAtMs;
              lastCommittedSpeechMsRef.current = backchannelTrackerRef.current.getAccumulatedSpeechMs();
              lastCommittedAtRef.current = stoppedAtMs;
              backchannelTrackerRef.current.resetTurn();
              vadRef.current.resetUtterance();
              if (!isSpeakingRef.current) {
                setUserSpeakingState(false);
              }
            },
            onFinalTranscript: ({ text, sttLatencyMs }) => {
              if (!micOnRef.current || limitReachedRef.current || !text) return;
              if (isSpeakingRef.current) return;
              backchannelTrackerRef.current.resetTurn();
              vadRef.current.resetUtterance();
              setUserSpeakingState(false);
              if (wsMergeTimerRef.current) {
                clearTimeout(wsMergeTimerRef.current);
                wsMergeTimerRef.current = null;
              }
              if (isReplyingRef.current) {
                // Прерываем незавершённый thinking (сохранив предыдущую часть монолога в continuationBuffer)
                // и сразу запускаем объединённый ход, чтобы диалог не зависал в тишине.
                interruptAgentRef.current({ resumeListening: true, preSeedVoice: true });
                runWsUserTurnRef.current(text, sttLatencyMs);
                return;
              }
              if (looksLikeIncompleteUtterance(text)) {
                // Собеседник взял паузу раздумья («подождите, дайте подумать», «ну…») или оборвал мысль на союзе —
                // даём окно на продолжение, не теряя фрагмент (если продолжит говорить, onSpeechStarted отменит таймер и склеит).
                const isExplicitThinkingPause =
                  /(?:подождит|подожди|дайте\s+подумать|дай\s+подумать|секунд|минут|подумаю|wait|hold\s+on|let\s+me\s+think)/iu.test(
                    text,
                  );
                const holdMs = isExplicitThinkingPause ? 1150 : 420;
                continuationBufferRef.current.stashPendingText(text);
                wsMergeTimerRef.current = setTimeout(() => {
                  wsMergeTimerRef.current = null;
                  if (!micOnRef.current || limitReachedRef.current || isSpeakingRef.current || isReplyingRef.current) {
                    return;
                  }
                  runWsUserTurnRef.current("", sttLatencyMs);
                }, holdMs);
                return;
              }
              runWsUserTurnRef.current(text, sttLatencyMs);
            },
            onFallbackRequired: (reason) => {
              console.warn(`[VoiceWS] STT fallback to HTTP: ${reason}`);
              wsSttActiveRef.current = false;
              micCaptureCleanupRef.current?.();
              micCaptureCleanupRef.current = null;
              if (sttWsClientRef.current === sttClient) {
                sttWsClientRef.current.close();
                sttWsClientRef.current = null;
              }
              if (micOnRef.current && !isReplyingRef.current && !isSpeakingRef.current && !limitReachedRef.current) {
                startRecorderRef.current();
              }
            },
          });
          sttWsClientRef.current = sttClient;
          startMicPcmCapture(stream, context);
          void sttClient.connect();
        } else {
          wsSttActiveRef.current = false;
        }

        const resolvedGreeting = (preparedGreeting?.trim() || configRef.current.greetingText.trim());
        if (historyRef.current.length === 0 && resolvedGreeting) {
          const greetId = `assistant-${++msgSeqRef.current}`;
          historyRef.current = [{ role: "assistant", content: resolvedGreeting }];
          setMessages([{ id: greetId, role: "assistant", content: resolvedGreeting, source: "voice" }]);
          setLastReply(resolvedGreeting);
          beginSpokenMessage(greetId, wsTtsEnabledRef.current ? "ws" : "http");
          const spokeViaWs = await speakGreetingViaWs(resolvedGreeting, token, activeLanguageRef.current);
          if (!spokeViaWs && micOnRef.current) {
            speechPlaybackModeRef.current = "http";
            enqueueSpeech(resolvedGreeting, token);
            httpStreamEndedRef.current = true;
          }
        } else if (!wsSttActiveRef.current) {
          startRecorder();
        }

        preloadFillersAndBackchannels(token);
      } catch (failure) {
        localStream?.getTracks().forEach((track) => track.stop());
        releaseMic();
        const deniedMsg = configRef.current.demoMessages?.micDenied ?? MIC_DENIED;
        if (failure instanceof DOMException) {
          setMicDenied(true);
        }
        setError(failure instanceof DOMException ? deniedMsg : failure instanceof Error ? failure.message : deniedMsg);
      } finally {
        isBootingRef.current = false;
        setIsBooting(false);
        userIdleSinceRef.current = null;
        lastUserSpeechActivityAtRef.current = performance.now();
      }
    })();
  }, [
    beginSpokenMessage,
    enqueueSpeech,
    ensureAudio,
    ensureSession,
    ensureTtsWsClient,
    fetchWsTokens,
    getAmbienceEngine,
    interruptAgent,
    preloadFillersAndBackchannels,
    releaseMic,
    setUserSpeakingState,
    speakGreetingViaWs,
    startMicPcmCapture,
    startRecorder,
    startVadMonitorLoop,
    supported,
  ]);

  const handleSphereClick = useCallback(() => {
    if (limitReachedRef.current || !supported) return;
    const cfg = configRef.current;
    if (isRecordingRef.current && (isSpeakingRef.current || isReplyingRef.current)) {
      if (cfg.allowInterruptions || isCheckInTurnRef.current) {
        ensureAudio();
        interruptAgent({ resumeListening: true });
      }
      return;
    }
    if (!isRecordingRef.current) {
      toggleMic();
    }
  }, [ensureAudio, interruptAgent, supported, toggleMic]);

  return {
    isRecording,
    isBooting,
    isReplying,
    isSpeaking,
    userSpeaking,
    interim,
    lastReply,
    messages,
    isMuted,
    isMicPaused,
    micDenied,
    activeSpokenMessageId,
    activeActionCard,
    dismissActionCard,
    idleNotice,
    error,
    supported,
    limitReached,
    analyserRef,
    micAnalyserRef,
    toggleMic,
    toggleMute,
    getSpeechPlaybackSnapshot,
    handleSphereClick,
    sendTextTurn,
    interruptAgent,
  };
}
