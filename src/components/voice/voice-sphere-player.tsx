"use client";

import { ArrowUp, Mic, MicOff, Volume2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import type { VoiceSphereState } from "@/components/voice/voice-sphere";
import { cn } from "@/lib/utils";
import {
  BACKCHANNEL_TIMING_MS,
  extractClientNameFromHistory,
  formatSilenceReengagePhrase,
  pickNextFillerPhrase,
  resolveBackchannelPhrases,
  resolveSilenceReengagePhrases,
  resolveThinkingFillerPhrases,
  THINKING_FILLER_DELAY_MS,
} from "@/lib/voice/fillers";
import {
  DEFAULT_VOICE_BACKCHANNELING,
  DEFAULT_VOICE_SILENCE_REENGAGE,
  DEFAULT_VOICE_THINKING_FILLERS,
  type VoiceBackchannelingConfig,
  type VoiceSilenceReengageConfig,
  type VoiceSpeechPresetId,
  type VoiceThinkingFillersConfig,
} from "@/lib/voice/types";

const VoiceSphere = dynamic(() => import("@/components/voice/voice-sphere").then((mod) => mod.VoiceSphere), {
  ssr: false,
});

export type VoicePlayerTheme = "dark" | "light";

export type VoicePlayerSettings = {
  agentId: string;
  title: string;
  subtitle: string;
  theme: VoicePlayerTheme;
  accentColor: string;
  sphereColor: string;
  greetingText: string;
  chips: string[];
  allowTextInput: boolean;
  allowInterruptions: boolean;
  silenceTimeoutMs: number;
  idleTimeoutSec?: number;
  maxSessionSeconds: number;
  language?: string;
  voiceId?: string;
  ttsModel?: string;
  speechPreset?: VoiceSpeechPresetId | null;
  thinkingFillers?: VoiceThinkingFillersConfig;
  backchanneling?: VoiceBackchannelingConfig;
  silenceReengage?: VoiceSilenceReengageConfig;
};

type ChatMessage = { role: "user" | "assistant"; content: string };

const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const VOICE_GAIN = 1.8;
const MIN_VOICE_MS = 250;
const VAD_TICK_MS = 80;
const IDLE_RESTART_MS = 6000;
const MIN_SENTENCE_CHARS = 12;
const MIN_CLAUSE_CHARS = 45;

const MIC_DENIED = "Доступ к микрофону запрещён. Разрешите его в настройках браузера.";
const VISITOR_STORAGE_PREFIX = "strike-voice-visitor:";

function getVisitorId(agentId: string): string {
  try {
    const key = `${VISITOR_STORAGE_PREFIX}${agentId}`;
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  let pending = "";
  for (const match of buffer.matchAll(/([.!?…]+["»”')]*|[,;:])\s/g)) {
    const end = match.index + match[0].length;
    pending += buffer.slice(start, end);
    start = end;
    const soft = /^[,;:]$/.test(match[1]!);
    if (pending.trim().length >= (soft ? MIN_CLAUSE_CHARS : MIN_SENTENCE_CHARS)) {
      sentences.push(pending.trim());
      pending = "";
    }
  }
  return { sentences, rest: pending + buffer.slice(start) };
}

export function VoiceSpherePlayer({
  settings,
  embedOrigin = null,
  previewMode = false,
  onClose,
}: {
  settings: VoicePlayerSettings;
  embedOrigin?: string | null;
  previewMode?: boolean;
  onClose?: () => void;
}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [interim, setInterim] = useState("");
  const [draft, setDraft] = useState("");
  const [lastReply, setLastReply] = useState("");
  const [idleNotice, setIdleNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const [limitReached, setLimitReached] = useState(false);
  const [checkInAttempts, setCheckInAttempts] = useState(0);

  const historyRef = useRef<ChatMessage[]>([]);
  const sessionTokenRef = useRef<string | null>(null);
  const sessionStartRef = useRef<number | null>(null);
  const sessionPromiseRef = useRef<Promise<string | null> | null>(null);
  const sessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);

  const micOnRef = useRef(false);
  const busyRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const sessionRecRef = useRef<{ stop: (send: boolean) => void } | null>(null);
  const startListeningRef = useRef<() => void>(() => undefined);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const queueRef = useRef<Promise<string | null>[]>([]);
  const playingRef = useRef(false);
  const epochRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const finishPlayRef = useRef<(() => void) | null>(null);
  const speechStartedAtRef = useRef(0);

  const fillerCacheRef = useRef<Map<string, Blob>>(new Map());
  const lastFillerRef = useRef<string | null>(null);
  const cancelFillerRef = useRef<(() => void) | null>(null);

  const backchannelAudioRef = useRef<HTMLAudioElement | null>(null);
  const backchannelAbortRef = useRef<AbortController | null>(null);
  const backchannelUrlRef = useRef<string | null>(null);
  const lastBackchannelAtRef = useRef(0);
  const lastBackchannelPhraseRef = useRef<string | null>(null);

  const userIdleSinceRef = useRef<number | null>(null);
  const isCheckInTurnRef = useRef(false);
  const checkInAbortRef = useRef<AbortController | null>(null);
  const lastCheckInPhraseRef = useRef<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia));
  }, []);

  /** Инициализирует и разблокирует AudioContext + HTMLAudioElement в обработчике пользовательского клика (важно для Safari/iOS). */
  const ensureAudio = useCallback(() => {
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
          const context = new Ctx();
          const analyser = context.createAnalyser();
          analyser.fftSize = 256;
          const gain = context.createGain();
          gain.gain.value = VOICE_GAIN;
          const limiter = context.createDynamicsCompressor();
          limiter.threshold.value = -6;
          limiter.knee.value = 6;
          limiter.ratio.value = 12;
          const source = context.createMediaElementSource(audio);
          source.connect(analyser);
          source.connect(gain);
          gain.connect(limiter);
          limiter.connect(context.destination);
          audioCtxRef.current = context;
          analyserRef.current = analyser;
        }
      } catch {
        analyserRef.current = null;
      }
    }
    void audioCtxRef.current?.resume();
    if (!backchannelAudioRef.current) {
      const bcAudio = new Audio();
      bcAudio.preload = "auto";
      bcAudio.volume = 0.7;
      bcAudio.src = SILENT_WAV;
      void bcAudio.play().catch(() => undefined);
      backchannelAudioRef.current = bcAudio;
    }
    return audioRef.current;
  }, []);

  const cancelBackchannel = useCallback(() => {
    backchannelAbortRef.current?.abort();
    backchannelAbortRef.current = null;
    const bcAudio = backchannelAudioRef.current;
    if (bcAudio) {
      bcAudio.onended = null;
      bcAudio.onerror = null;
      bcAudio.pause();
    }
    if (backchannelUrlRef.current) {
      URL.revokeObjectURL(backchannelUrlRef.current);
      backchannelUrlRef.current = null;
    }
  }, []);

  const cancelCheckIn = useCallback(() => {
    checkInAbortRef.current?.abort();
    checkInAbortRef.current = null;
    isCheckInTurnRef.current = false;
  }, []);

  const stopSpeaking = useCallback(() => {
    cancelFillerRef.current?.();
    cancelFillerRef.current = null;
    cancelBackchannel();
    cancelCheckIn();
    epochRef.current += 1;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;

    const pending = queueRef.current;
    queueRef.current = [];
    for (const item of pending) void item.then((url) => (url ? URL.revokeObjectURL(url) : undefined));

    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
    }
    finishPlayRef.current?.();
    finishPlayRef.current = null;
    playingRef.current = false;
    setIsSpeaking(false);
  }, [cancelBackchannel, cancelCheckIn]);

  const releaseMic = useCallback(() => {
    micOnRef.current = false;
    cancelBackchannel();
    cancelCheckIn();
    userIdleSinceRef.current = null;
    setCheckInAttempts(0);
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    sessionRecRef.current?.stop(false);
    micStreamRef.current?.getTracks().forEach((track) => track.stop());
    micStreamRef.current = null;
    micAnalyserRef.current = null;
    void micCtxRef.current?.close().catch(() => undefined);
    micCtxRef.current = null;
    setIsRecording(false);
    setInterim("");
  }, [cancelBackchannel, cancelCheckIn]);

  const endRemoteSession = useCallback(
    (status: "completed" | "limit_reached" = "completed", beacon = false) => {
      const token = sessionTokenRef.current;
      if (!token) return;
      sessionTokenRef.current = null;
      if (sessionTimerRef.current) {
        clearTimeout(sessionTimerRef.current);
        sessionTimerRef.current = null;
      }
      const durationSeconds = sessionStartRef.current
        ? Math.max(0, Math.round((Date.now() - sessionStartRef.current) / 1000))
        : 0;
      sessionStartRef.current = null;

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
    [],
  );

  useEffect(() => {
    const onUnload = () => endRemoteSession("completed", true);
    const fillerCache = fillerCacheRef.current;
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      releaseMic();
      chatAbortRef.current?.abort();
      stopSpeaking();
      fillerCache.clear();
      endRemoteSession("completed", true);
    };
  }, [endRemoteSession, releaseMic, stopSpeaking]);

  // Автопереключение микрофона: пока агент думает или говорит, микрофон ждёт.
  useEffect(() => {
    const busy = isSpeaking || isReplying;
    busyRef.current = busy;
    if (!isRecording) return;

    if (busy) {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      sessionRecRef.current?.stop(false);
      return;
    }

    restartTimerRef.current = setTimeout(() => startListeningRef.current(), 350);
    return () => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    };
  }, [isSpeaking, isReplying, isRecording]);

  const playQueue = useCallback(async () => {
    if (playingRef.current) return;
    playingRef.current = true;
    const epoch = epochRef.current;
    const audio = ensureAudio();

    while (queueRef.current.length > 0) {
      const url = await queueRef.current.shift()!;
      if (epoch !== epochRef.current) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      if (!url) continue;

      await new Promise<void>((resolve) => {
        finishPlayRef.current = resolve;
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
        speechStartedAtRef.current = performance.now();
        audio.src = url;
        audio.play().catch(() => resolve());
      });
      finishPlayRef.current = null;
      URL.revokeObjectURL(url);
      if (epoch !== epochRef.current) return;
    }

    playingRef.current = false;
    setIsSpeaking(false);
  }, [ensureAudio]);

  const fetchSpeech = useCallback(async (sentence: string, token: string, signal: AbortSignal): Promise<string | null> => {
    try {
      const response = await fetch("/api/voice/public/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: sentence }),
        signal,
      });
      if (!response.ok) return null;
      return URL.createObjectURL(await response.blob());
    } catch {
      return null;
    }
  }, []);

  const fetchFillerBlob = useCallback(
    async (phrase: string, token: string, signal: AbortSignal): Promise<Blob | null> => {
      const cacheKey = `${settings.voiceId ?? ""}|${settings.ttsModel ?? ""}|${phrase}`;
      const cached = fillerCacheRef.current.get(cacheKey);
      if (cached) return cached;

      try {
        const response = await fetch("/api/voice/public/tts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text: phrase, filler: true }),
          signal,
        });
        if (!response.ok) return null;
        const blob = await response.blob();
        if (fillerCacheRef.current.size >= 20) {
          const firstKey = fillerCacheRef.current.keys().next().value;
          if (firstKey !== undefined) fillerCacheRef.current.delete(firstKey);
        }
        fillerCacheRef.current.set(cacheKey, blob);
        return blob;
      } catch {
        return null;
      }
    },
    [settings.ttsModel, settings.voiceId],
  );

  const enqueueSpeech = useCallback(
    (sentence: string, token: string) => {
      const controller = (ttsAbortRef.current ??= new AbortController());
      queueRef.current.push(fetchSpeech(sentence, token, controller.signal));
      setIsSpeaking(true);
      void playQueue();
    },
    [fetchSpeech, playQueue],
  );

  const ensureSession = useCallback(async (): Promise<string | null> => {
    if (previewMode) return "preview-session";
    if (limitReached) return null;
    if (sessionTokenRef.current) return sessionTokenRef.current;
    if (sessionPromiseRef.current) return sessionPromiseRef.current;

    const run = (async () => {
      let resolvedEmbedOrigin = embedOrigin;
      if (!resolvedEmbedOrigin && typeof window !== "undefined" && window.parent !== window && document.referrer) {
        try {
          resolvedEmbedOrigin = new URL(document.referrer).origin;
        } catch {
          // ignore invalid referrer
        }
      }

      const response = await fetch("/api/voice/public/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId: settings.agentId,
          visitorId: getVisitorId(settings.agentId),
          embedOrigin: resolvedEmbedOrigin ?? undefined,
          pageUrl: typeof window !== "undefined" ? window.location.href : undefined,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        sessionToken?: string;
        error?: string;
        widgetConfig?: { max_session_seconds?: number };
      } | null;

      if (!response.ok || !payload?.sessionToken) {
        throw new Error(payload?.error ?? "Не удалось запустить голосовую сессию.");
      }

      sessionTokenRef.current = payload.sessionToken;
      sessionStartRef.current = Date.now();
      const maxSec = payload.widgetConfig?.max_session_seconds ?? settings.maxSessionSeconds;
      if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
      sessionTimerRef.current = setTimeout(() => {
        setLimitReached(true);
        releaseMic();
        chatAbortRef.current?.abort();
        stopSpeaking();
        endRemoteSession("limit_reached");
        setError("Достигнут лимит длительности разговора.");
      }, Math.max(30, maxSec) * 1000);

      return payload.sessionToken;
    })();

    sessionPromiseRef.current = run;
    try {
      return await run;
    } finally {
      sessionPromiseRef.current = null;
    }
  }, [embedOrigin, endRemoteSession, limitReached, previewMode, releaseMic, settings.agentId, settings.maxSessionSeconds, stopSpeaking]);

  const interruptAgent = useCallback(() => {
    chatAbortRef.current?.abort();
    stopSpeaking();
  }, [stopSpeaking]);

  const sendToAgent = useCallback(
    async (text: string, source: "voice" | "text") => {
      const trimmed = text.trim();
      if (!trimmed || limitReached) return;
      if (!settings.allowInterruptions && !isCheckInTurnRef.current && (isReplying || isSpeaking)) return;

      cancelBackchannel();
      cancelCheckIn();
      userIdleSinceRef.current = null;
      setCheckInAttempts(0);
      if (settings.allowInterruptions || isCheckInTurnRef.current) interruptAgent();

      if (previewMode) {
        setError(null);
        setIsReplying(true);
        historyRef.current = [...historyRef.current, { role: "user", content: trimmed }];
        window.setTimeout(() => {
          const demoAnswer = settings.greetingText.trim() || "Спасибо за вопрос! В рабочем виджете я отвечу голосом по вашей базе знаний.";
          historyRef.current = [...historyRef.current, { role: "assistant", content: demoAnswer }];
          setLastReply(demoAnswer);
          setIsReplying(false);
          setIsSpeaking(true);
          window.setTimeout(() => setIsSpeaking(false), 1800);
        }, 550);
        return;
      }

      const controller = new AbortController();
      chatAbortRef.current = controller;
      const reply: ChatMessage = { role: "assistant", content: "" };
      let sentenceBuffer = "";
      let cancelPendingFiller = () => {};
      setIsReplying(true);
      setIdleNotice(null);
      setError(null);

      try {
        const token = await ensureSession();
        if (!token) return;

        const fillerConfig = settings.thinkingFillers ?? DEFAULT_VOICE_THINKING_FILLERS;
        if (fillerConfig.enabled) {
          const phrases = resolveThinkingFillerPhrases({
            fillers: fillerConfig,
            speechPreset: settings.speechPreset ?? null,
            language: settings.language ?? "auto",
            lastUserText: trimmed,
          });
          const phrase = pickNextFillerPhrase(phrases, lastFillerRef.current);
          if (phrase) {
            const delayMs = THINKING_FILLER_DELAY_MS[fillerConfig.mode];
            const cacheKey = `${settings.voiceId ?? ""}|${settings.ttsModel ?? ""}|${phrase}`;
            const fillerAbort = new AbortController();
            let cancelled = false;
            let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
            let playTimer: ReturnType<typeof setTimeout> | null = null;
            let fetchPromise: Promise<Blob | null> | null = fillerCacheRef.current.has(cacheKey)
              ? Promise.resolve(fillerCacheRef.current.get(cacheKey)!)
              : null;

            cancelPendingFiller = () => {
              if (cancelled) return;
              cancelled = true;
              if (prefetchTimer) clearTimeout(prefetchTimer);
              if (playTimer) clearTimeout(playTimer);
              fillerAbort.abort();
            };
            cancelFillerRef.current = cancelPendingFiller;

            if (!fetchPromise) {
              prefetchTimer = setTimeout(() => {
                if (cancelled || controller.signal.aborted) return;
                fetchPromise = fetchFillerBlob(phrase, token, fillerAbort.signal);
              }, Math.max(150, delayMs - 500));
            }

            playTimer = setTimeout(() => {
              void (async () => {
                if (cancelled || controller.signal.aborted) return;
                const blob = await (fetchPromise ?? fetchFillerBlob(phrase, token, fillerAbort.signal));
                if (cancelled || controller.signal.aborted || !blob) return;
                lastFillerRef.current = phrase;
                queueRef.current.push(Promise.resolve(URL.createObjectURL(blob)));
                setIsSpeaking(true);
                void playQueue();
              })();
            }, delayMs);
          }
        }

        historyRef.current = [...historyRef.current, { role: "user", content: trimmed }];

        const response = await fetch("/api/voice/public/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages: historyRef.current,
            source,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const payload = (await response.json().catch(() => null)) as { error?: string } | null;
          if (response.status === 401) sessionTokenRef.current = null;
          throw new Error(payload?.error ?? "Не удалось получить ответ агента.");
        }

        historyRef.current = [...historyRef.current, reply];
        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (!chunk) continue;
          reply.content += chunk;
          setLastReply(reply.content);

          const taken = takeSentences(sentenceBuffer + chunk);
          sentenceBuffer = taken.rest;
          if (taken.sentences.length > 0) {
            cancelPendingFiller();
            for (const sentence of taken.sentences) enqueueSpeech(sentence, token);
          }
        }

        const tail = sentenceBuffer.trim();
        if (tail && !controller.signal.aborted) {
          cancelPendingFiller();
          enqueueSpeech(tail, token);
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : "Ошибка соединения с агентом.");
      } finally {
        cancelPendingFiller();
        if (cancelFillerRef.current === cancelPendingFiller) cancelFillerRef.current = null;
        if (!reply.content) {
          historyRef.current = historyRef.current.filter((item) => item !== reply);
        }
        if (chatAbortRef.current === controller) chatAbortRef.current = null;
        setIsReplying(false);
      }
    },
    [
      cancelBackchannel,
      cancelCheckIn,
      ensureSession,
      enqueueSpeech,
      fetchFillerBlob,
      interruptAgent,
      isReplying,
      isSpeaking,
      limitReached,
      playQueue,
      previewMode,
      settings.allowInterruptions,
      settings.greetingText,
      settings.language,
      settings.speechPreset,
      settings.thinkingFillers,
      settings.ttsModel,
      settings.voiceId,
    ],
  );

  const transcribeAudio = useCallback(
    async (blob: Blob) => {
      if (previewMode) return;
      cancelBackchannel();
      cancelCheckIn();
      userIdleSinceRef.current = null;
      setCheckInAttempts(0);
      setIsReplying(true);
      let recognized = "";
      try {
        const token = await ensureSession();
        if (!token) {
          setIsReplying(false);
          return;
        }
        const form = new FormData();
        form.append("audio", blob, "speech");
        const response = await fetch("/api/voice/public/stt", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        const payload = (await response.json().catch(() => null)) as { text?: string; error?: string } | null;
        if (!response.ok) throw new Error(payload?.error ?? "Не удалось распознать речь.");
        recognized = payload?.text?.trim() ?? "";
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Не удалось распознать речь.");
      }

      if (recognized && micOnRef.current) {
        await sendToAgent(recognized, "voice");
      } else {
        setIsReplying(false);
      }
    },
    [cancelBackchannel, cancelCheckIn, ensureSession, previewMode, sendToAgent],
  );

  const startListening = useCallback(() => {
    const stream = micStreamRef.current;
    const analyser = micAnalyserRef.current;
    if (!micOnRef.current || busyRef.current || sessionRecRef.current || !stream || !analyser || limitReached) return;

    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      setSupported(false);
      return;
    }

    const chunks: Blob[] = [];
    const samples = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let noise = 0.01;
    let voiced = 0;
    let lastVoice = 0;
    let speaking = false;
    let send = false;
    let finished = false;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => {
      sessionRecRef.current = null;
      setInterim("");
      if (send && chunks.length > 0) {
        void transcribeAudio(new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }));
      } else if (micOnRef.current && !busyRef.current) {
        restartTimerRef.current = setTimeout(() => startListeningRef.current(), 150);
      }
    };

    const finish = (sendIt: boolean) => {
      if (finished) return;
      finished = true;
      send = sendIt;
      window.clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
      else recorder.onstop?.(new Event("stop"));
    };

    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const rms = Math.sqrt(sum / samples.length);
      const now = performance.now();

      if (rms > Math.max(0.02, noise * 2.5)) {
        voiced += VAD_TICK_MS;
        lastVoice = now;
        if (!speaking && voiced >= MIN_VOICE_MS) {
          speaking = true;
          userIdleSinceRef.current = null;
          setCheckInAttempts(0);
          setInterim("Слушаю…");
        }
      } else {
        noise += (rms - noise) * 0.05;
        if (!speaking && now - lastVoice > 600) voiced = 0;
      }

      if (speaking && now - lastVoice > settings.silenceTimeoutMs) finish(true);
      else if (!speaking && now - startedAt > IDLE_RESTART_MS) finish(false);
    }, VAD_TICK_MS);

    sessionRecRef.current = { stop: finish };
    try {
      recorder.start();
    } catch {
      finish(false);
    }
  }, [limitReached, settings.silenceTimeoutMs, transcribeAudio]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Голосовое перебивание (barge-in): если клиент заговорил поверх заполнителя, напоминания или ответа, останавливаем озвучку и слушаем.
  useEffect(() => {
    const canInterrupt = settings.allowInterruptions || isCheckInTurnRef.current;
    if (!isRecording || !canInterrupt || (!isSpeaking && !isReplying) || previewMode || limitReached) {
      return;
    }
    const analyser = micAnalyserRef.current;
    if (!analyser) return;

    const samples = new Float32Array(analyser.fftSize);
    let loudMs = 0;

    const timer = window.setInterval(() => {
      if (performance.now() - speechStartedAtRef.current < 350) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const rms = Math.sqrt(sum / samples.length);

      if (rms > 0.06) {
        loudMs += VAD_TICK_MS;
        if (loudMs >= 240) {
          window.clearInterval(timer);
          interruptAgent();
          if (micOnRef.current) {
            busyRef.current = false;
            if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
            restartTimerRef.current = setTimeout(() => startListeningRef.current(), 60);
          }
        }
      } else {
        loudMs = 0;
      }
    }, VAD_TICK_MS);

    return () => window.clearInterval(timer);
  }, [interruptAgent, isRecording, isReplying, isSpeaking, limitReached, previewMode, settings.allowInterruptions]);

  const userSpeaking = isRecording && interim !== "";

  // Поддакивание во время длинной речи клиента (backchanneling): не прерывает запись и не попадает в диалог.
  useEffect(() => {
    const bc = settings.backchanneling ?? DEFAULT_VOICE_BACKCHANNELING;
    if (!bc.enabled || !isRecording || !userSpeaking || isSpeaking || isReplying || previewMode || limitReached) {
      return;
    }

    const timing = BACKCHANNEL_TIMING_MS[bc.frequency];
    let cancelled = false;
    let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
    let fireTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (delayMs: number) => {
      const phrases = resolveBackchannelPhrases({
        backchanneling: bc,
        speechPreset: settings.speechPreset ?? null,
        language: settings.language ?? "auto",
      });
      const phrase = pickNextFillerPhrase(phrases, lastBackchannelPhraseRef.current);
      if (!phrase) return;

      const token = sessionTokenRef.current;
      if (!token) return;

      const cacheKey = `${settings.voiceId ?? ""}|${settings.ttsModel ?? ""}|${phrase}`;
      const abort = new AbortController();
      backchannelAbortRef.current = abort;
      let fetchPromise: Promise<Blob | null> | null = fillerCacheRef.current.has(cacheKey)
        ? Promise.resolve(fillerCacheRef.current.get(cacheKey)!)
        : null;

      if (!fetchPromise) {
        prefetchTimer = setTimeout(() => {
          if (cancelled || !micOnRef.current || busyRef.current) return;
          fetchPromise = fetchFillerBlob(phrase, token, abort.signal);
        }, Math.max(250, delayMs - 650));
      }

      fireTimer = setTimeout(() => {
        void (async () => {
          if (cancelled || !micOnRef.current || busyRef.current || !sessionRecRef.current) return;
          const blob = await (fetchPromise ?? fetchFillerBlob(phrase, token, abort.signal));
          if (cancelled || !micOnRef.current || busyRef.current || !sessionRecRef.current || !blob) return;

          const bcAudio = backchannelAudioRef.current;
          if (!bcAudio) return;

          if (backchannelUrlRef.current) {
            URL.revokeObjectURL(backchannelUrlRef.current);
            backchannelUrlRef.current = null;
          }

          const url = URL.createObjectURL(blob);
          backchannelUrlRef.current = url;
          lastBackchannelAtRef.current = performance.now();
          lastBackchannelPhraseRef.current = phrase;

          bcAudio.volume = 0.7;
          bcAudio.onended = () => {
            if (backchannelUrlRef.current === url) {
              URL.revokeObjectURL(url);
              backchannelUrlRef.current = null;
            }
          };
          bcAudio.onerror = () => {
            if (backchannelUrlRef.current === url) {
              URL.revokeObjectURL(url);
              backchannelUrlRef.current = null;
            }
          };
          bcAudio.src = url;
          await bcAudio.play().catch(() => undefined);

          if (!cancelled && micOnRef.current && !busyRef.current && sessionRecRef.current) {
            scheduleNext(timing.cooldownMs);
          }
        })();
      }, delayMs);
    };

    const remainingCooldown =
      lastBackchannelAtRef.current > 0
        ? Math.max(0, lastBackchannelAtRef.current + timing.cooldownMs - performance.now())
        : 0;
    scheduleNext(Math.max(timing.triggerMs, remainingCooldown));

    return () => {
      cancelled = true;
      if (prefetchTimer) clearTimeout(prefetchTimer);
      if (fireTimer) clearTimeout(fireTimer);
      cancelBackchannel();
    };
  }, [
    cancelBackchannel,
    fetchFillerBlob,
    isRecording,
    isReplying,
    isSpeaking,
    limitReached,
    previewMode,
    settings.backchanneling,
    settings.language,
    settings.speechPreset,
    settings.ttsModel,
    settings.voiceId,
    userSpeaking,
  ]);

  const triggerSilenceCheckIn = useCallback(
    async (attempt: number, silenceSec: number) => {
      if (previewMode || limitReached || !micOnRef.current) return;
      const reengage = settings.silenceReengage ?? DEFAULT_VOICE_SILENCE_REENGAGE;
      if (!reengage.enabled) return;

      const controller = new AbortController();
      checkInAbortRef.current = controller;
      isCheckInTurnRef.current = true;
      setIsReplying(true);

      try {
        const token = await ensureSession();
        if (!token || controller.signal.aborted || !micOnRef.current) return;

        if (reengage.mode === "phrases") {
          const templates = resolveSilenceReengagePhrases({
            reengage,
            speechPreset: settings.speechPreset ?? null,
            language: settings.language ?? "auto",
          });
          const pickedTemplate = pickNextFillerPhrase(templates, lastCheckInPhraseRef.current);
          if (!pickedTemplate) return;

          const clientName = extractClientNameFromHistory(historyRef.current);
          const phrase = formatSilenceReengagePhrase(pickedTemplate, clientName);
          if (!phrase) return;

          const blob = await fetchFillerBlob(phrase, token, controller.signal);
          if (!blob || controller.signal.aborted || !micOnRef.current) return;

          lastCheckInPhraseRef.current = pickedTemplate;
          historyRef.current = [...historyRef.current, { role: "assistant", content: phrase }];
          setLastReply(phrase);
          queueRef.current.push(Promise.resolve(URL.createObjectURL(blob)));
          setIsSpeaking(true);
          void playQueue();
          return;
        }

        const response = await fetch("/api/voice/public/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages: historyRef.current,
            silenceCheckIn: true,
            attempt,
            silenceSec,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body || controller.signal.aborted) return;

        const reply: ChatMessage = { role: "assistant", content: "" };
        historyRef.current = [...historyRef.current, reply];
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let sentenceBuffer = "";

        for (;;) {
          const { done, value } = await reader.read();
          if (done || controller.signal.aborted) break;
          const chunk = decoder.decode(value, { stream: true });
          if (!chunk) continue;
          reply.content += chunk;
          setLastReply(reply.content);

          const taken = takeSentences(sentenceBuffer + chunk);
          sentenceBuffer = taken.rest;
          if (taken.sentences.length > 0) {
            for (const sentence of taken.sentences) enqueueSpeech(sentence, token);
          }
        }

        const tail = sentenceBuffer.trim();
        if (tail && !controller.signal.aborted && micOnRef.current) {
          enqueueSpeech(tail, token);
        }
        if (!reply.content.trim()) {
          historyRef.current = historyRef.current.filter((item) => item !== reply);
        } else {
          lastCheckInPhraseRef.current = reply.content.trim();
        }
      } catch {
        // Ошибка генерации или озвучки напоминания не должна ломать основную сессию
      } finally {
        if (checkInAbortRef.current === controller) checkInAbortRef.current = null;
        setIsReplying(false);
      }
    },
    [
      enqueueSpeech,
      ensureSession,
      fetchFillerBlob,
      limitReached,
      playQueue,
      previewMode,
      settings.language,
      settings.silenceReengage,
      settings.speechPreset,
    ],
  );

  // Единый контур тишины: напоминания о себе + финальный таймаут завершения (idle_timeout_sec) по общей тишине пользователя.
  useEffect(() => {
    if (!isRecording || isSpeaking || isReplying || userSpeaking || previewMode || limitReached) {
      return;
    }

    isCheckInTurnRef.current = false;
    if (userIdleSinceRef.current === null) {
      userIdleSinceRef.current = performance.now();
    }

    const idleTimeoutSec = Math.max(10, settings.idleTimeoutSec ?? 30);
    const totalIdleMs = idleTimeoutSec * 1000;
    const elapsedIdleMs = Math.max(0, performance.now() - userIdleSinceRef.current);
    const remainingIdleMs = Math.max(0, totalIdleMs - elapsedIdleMs);

    const idleTimer = window.setTimeout(() => {
      releaseMic();
      endRemoteSession("completed");
      setIdleNotice("Разговор завершён из-за тишины. Нажмите на микрофон, чтобы продолжить.");
    }, remainingIdleMs);

    const reengage = settings.silenceReengage ?? DEFAULT_VOICE_SILENCE_REENGAGE;
    let checkInTimer: number | null = null;

    if (
      reengage.enabled &&
      checkInAttempts < reengage.max_attempts &&
      reengage.delay_sec < idleTimeoutSec
    ) {
      const delayMs = reengage.delay_sec * 1000;
      if (delayMs + 1500 < remainingIdleMs) {
        checkInTimer = window.setTimeout(() => {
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
    endRemoteSession,
    isRecording,
    isReplying,
    isSpeaking,
    limitReached,
    previewMode,
    releaseMic,
    settings.idleTimeoutSec,
    settings.silenceReengage,
    triggerSilenceCheckIn,
    userSpeaking,
  ]);

  function toggleMic() {
    if (limitReached) return;
    ensureAudio();

    if (isRecording && (isSpeaking || isReplying)) {
      if (settings.allowInterruptions || isCheckInTurnRef.current) interruptAgent();
      return;
    }
    if (isRecording) {
      releaseMic();
      return;
    }

    userIdleSinceRef.current = null;
    setCheckInAttempts(0);

    if (previewMode) {
      setIsRecording(true);
      setIdleNotice(null);
      setError(null);
      const greeting = settings.greetingText.trim();
      if (greeting) setLastReply(greeting);
      return;
    }

    setIdleNotice(null);
    setError(null);
    micOnRef.current = true;
    setIsRecording(true);

    void (async () => {
      try {
        const token = await ensureSession();
        if (!token || !micOnRef.current) return;

        // Озвучиваем приветственную фразу при первом старте диалога.
        if (historyRef.current.length === 0 && settings.greetingText.trim()) {
          const greeting = settings.greetingText.trim();
          historyRef.current = [{ role: "assistant", content: greeting }];
          setLastReply(greeting);
          enqueueSpeech(greeting, token);
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (!micOnRef.current) {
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
        startListening();
      } catch (failure) {
        releaseMic();
        setError(failure instanceof DOMException ? MIC_DENIED : failure instanceof Error ? failure.message : MIC_DENIED);
      }
    })();
  }

  function handleChip(chip: string) {
    if (limitReached) return;
    ensureAudio();
    void sendToAgent(chip, "text");
  }

  function handleSubmit() {
    if (!draft.trim() || limitReached) return;
    ensureAudio();
    const text = draft;
    setDraft("");
    void sendToAgent(text, "text");
  }

  const isLight = settings.theme === "light";
  const sphereState: VoiceSphereState = isSpeaking
    ? "speaking"
    : isReplying
      ? "thinking"
      : userSpeaking
        ? "listening"
        : "idle";

  const statusText = error
    ? null
    : userSpeaking
      ? interim
      : isReplying && !isSpeaking
        ? "Думаю…"
        : isSpeaking
          ? "Говорю…"
          : isRecording
            ? "Слушаю…"
            : idleNotice || lastReply || settings.greetingText;

  return (
    <div
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-2xl border shadow-2xl",
        isLight
          ? "border-zinc-200 bg-white text-zinc-900"
          : "border-zinc-800 bg-zinc-950 text-white",
      )}
    >
      {/* Шапка */}
      <div
        className={cn(
          "flex items-center justify-between gap-3 border-b px-4 py-3",
          isLight ? "border-zinc-200 bg-zinc-50" : "border-zinc-800/80 bg-black/60",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="grid size-8 shrink-0 place-items-center rounded-full text-white"
            style={{ backgroundColor: settings.accentColor }}
          >
            <Volume2 className="size-4" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">{settings.title || "Голосовой ассистент"}</p>
            {settings.subtitle ? (
              <p className={cn("truncate text-[11px]", isLight ? "text-zinc-500" : "text-zinc-400")}>
                {settings.subtitle}
              </p>
            ) : null}
          </div>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Свернуть голосовой виджет"
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg transition-colors",
              isLight
                ? "text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900"
                : "text-zinc-400 hover:bg-zinc-800 hover:text-white",
            )}
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        ) : null}
      </div>

      {/* Центр со сферой и подписью */}
      <div
        className={cn(
          "relative flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-2",
          isLight ? "bg-gradient-to-b from-zinc-950 via-zinc-900 to-zinc-950 text-white" : "bg-black",
        )}
      >
        <VoiceSphere
          state={sphereState}
          analyserRef={analyserRef}
          sphereColor={settings.sphereColor}
          className="h-44 w-full shrink-0"
        />

        <div className="mt-1 flex min-h-10 max-w-full flex-col items-center justify-center px-2 text-center">
          {error ? (
            <p role="alert" className="text-xs leading-snug text-red-400">
              {error}
            </p>
          ) : !supported ? (
            <p role="alert" className="text-xs leading-snug text-amber-400">
              Микрофон недоступен в этом браузере — используйте Chrome/Safari или текстовый ввод.
            </p>
          ) : statusText ? (
            <p className="line-clamp-2 text-xs leading-relaxed text-zinc-300">{statusText}</p>
          ) : null}
        </div>
      </div>

      {/* Нижняя панель: чипсы + ввод + микрофон */}
      <div
        className={cn(
          "flex shrink-0 flex-col gap-2.5 border-t px-4 py-3",
          isLight ? "border-zinc-200 bg-white" : "border-zinc-800/80 bg-zinc-950",
        )}
      >
        {settings.chips.length > 0 ? (
          <div className="flex w-full flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {settings.chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={limitReached}
                onClick={() => handleChip(chip)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-40",
                  isLight
                    ? "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-400 hover:bg-zinc-100"
                    : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600 hover:text-white",
                )}
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          {settings.allowTextInput ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <input
                type="text"
                autoComplete="off"
                value={draft}
                disabled={limitReached}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="Или напишите вопрос..."
                aria-label="Сообщение голосовому агенту"
                className={cn(
                  "min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs outline-none transition-colors disabled:opacity-40",
                  isLight
                    ? "border-zinc-200 bg-zinc-50 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400"
                    : "border-zinc-800 bg-black text-white placeholder:text-zinc-500 focus:border-zinc-600",
                )}
              />
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!draft.trim() || limitReached}
                aria-label="Отправить"
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-xl transition-all disabled:opacity-35",
                  isLight ? "bg-zinc-900 text-white hover:bg-zinc-700" : "bg-zinc-800 text-white hover:bg-zinc-700",
                )}
              >
                <ArrowUp className="size-4" strokeWidth={2} />
              </button>
            </div>
          ) : (
            <p className={cn("flex-1 text-xs", isLight ? "text-zinc-500" : "text-zinc-400")}>
              {isRecording ? "Нажмите, чтобы завершить" : "Нажмите на микрофон для разговора"}
            </p>
          )}

          <button
            type="button"
            onClick={toggleMic}
            disabled={!supported || limitReached}
            aria-pressed={isRecording}
            aria-label={isRecording ? "Выключить микрофон" : "Включить микрофон"}
            className="relative grid size-10 shrink-0 place-items-center rounded-full text-white shadow-lg transition-transform active:scale-95 disabled:opacity-40"
            style={{ backgroundColor: settings.accentColor }}
          >
            {isRecording && !limitReached ? (
              <Mic className="size-4" strokeWidth={2} />
            ) : (
              <MicOff className="size-4" strokeWidth={2} />
            )}
          </button>
        </div>

        <p className={cn("text-center text-[10px]", isLight ? "text-zinc-400" : "text-zinc-500")}>
          Работает на платформе{" "}
          <a href="/" target="_blank" rel="noreferrer" className="font-semibold hover:underline">
            STRIKE
          </a>
        </p>
      </div>
    </div>
  );
}
