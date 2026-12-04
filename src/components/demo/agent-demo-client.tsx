"use client";

import { ArrowUp, Globe, Mic, MicOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { PlasmaSphere, type PlasmaState } from "@/components/demo/plasma-sphere";
import { cn } from "@/lib/utils";
import type { PublicDemoPayload } from "@/lib/voice/demo";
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

type ChatMessage = { role: "user" | "assistant"; content: string };

const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const VOICE_GAIN = 1.8;
const MIN_VOICE_MS = 250;
const VAD_TICK_MS = 80;
const IDLE_RESTART_MS = 6000;
const MIN_SENTENCE_CHARS = 12;
const MIN_CLAUSE_CHARS = 45;
const MIC_DENIED = "Доступ к микрофону запрещён. Разрешите его в настройках браузера.";
const VISITOR_STORAGE_PREFIX = "strike-voice-demo-visitor:";

function getDemoVisitorId(slug: string): string {
  try {
    const key = `${VISITOR_STORAGE_PREFIX}${slug}`;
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

function getAccentContrastText(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.68 ? "#09090b" : "#ffffff";
}

function subscribeNoop() {
  return () => undefined;
}

function getClientMediaSupport() {
  return typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export function AgentDemoClient({ demo }: { demo: PublicDemoPayload }) {
  const [isRecording, setIsRecording] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [interim, setInterim] = useState("");
  const [draft, setDraft] = useState("");
  const [lastReply, setLastReply] = useState("");
  const [idleNotice, setIdleNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [checkInAttempts, setCheckInAttempts] = useState(0);

  const supported = useSyncExternalStore(subscribeNoop, getClientMediaSupport, () => true);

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
    if (demo.brandName) {
      document.title = `${demo.brandName} — Голосовой ИИ-агент`;
    }
  }, [demo.brandName]);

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

  const endRemoteSession = useCallback((status: "completed" | "limit_reached" = "completed", beacon = false) => {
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
  }, []);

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

  const fetchFillerBlob = useCallback(async (phrase: string, token: string, signal: AbortSignal): Promise<Blob | null> => {
    const cached = fillerCacheRef.current.get(phrase);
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
      fillerCacheRef.current.set(phrase, blob);
      return blob;
    } catch {
      return null;
    }
  }, []);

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
    if (limitReached) return null;
    if (sessionTokenRef.current) return sessionTokenRef.current;
    if (sessionPromiseRef.current) return sessionPromiseRef.current;

    const run = (async () => {
      const response = await fetch("/api/voice/public/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          demoSlug: demo.slug,
          visitorId: getDemoVisitorId(demo.slug),
          pageUrl: typeof window !== "undefined" ? window.location.href : undefined,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        sessionToken?: string;
        error?: string;
        reason?: string;
        maxSessionSeconds?: number;
      } | null;

      if (!response.ok || !payload?.sessionToken) {
        if (payload?.reason === "limit_reached" || payload?.reason === "expired" || response.status === 403 || response.status === 404) {
          setLimitReached(true);
          releaseMic();
          stopSpeaking();
        }
        throw new Error(payload?.error ?? "Не удалось запустить демо-сессию.");
      }

      sessionTokenRef.current = payload.sessionToken;
      sessionStartRef.current = Date.now();
      const maxSec = payload.maxSessionSeconds ?? demo.maxSessionSeconds;
      if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
      sessionTimerRef.current = setTimeout(() => {
        setLimitReached(true);
        releaseMic();
        chatAbortRef.current?.abort();
        stopSpeaking();
        endRemoteSession("limit_reached");
        setError("Достигнут лимит длительности демо-звонка.");
      }, Math.max(15, maxSec) * 1000);

      return payload.sessionToken;
    })();

    sessionPromiseRef.current = run;
    try {
      return await run;
    } finally {
      sessionPromiseRef.current = null;
    }
  }, [demo.maxSessionSeconds, demo.slug, endRemoteSession, limitReached, releaseMic, stopSpeaking]);

  const interruptAgent = useCallback(() => {
    chatAbortRef.current?.abort();
    stopSpeaking();
  }, [stopSpeaking]);

  const sendToAgent = useCallback(
    async (text: string, source: "voice" | "text") => {
      const trimmed = text.trim();
      if (!trimmed || limitReached) return;
      if (!demo.allowInterruptions && !isCheckInTurnRef.current && (isReplying || isSpeaking)) return;

      cancelBackchannel();
      cancelCheckIn();
      userIdleSinceRef.current = null;
      setCheckInAttempts(0);
      if (demo.allowInterruptions || isCheckInTurnRef.current) interruptAgent();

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

        if (demo.thinkingFillers.enabled) {
          const phrases = resolveThinkingFillerPhrases({
            fillers: demo.thinkingFillers,
            speechPreset: demo.speechPreset,
            language: demo.language,
            lastUserText: trimmed,
          });
          const phrase = pickNextFillerPhrase(phrases, lastFillerRef.current);
          if (phrase) {
            const delayMs = THINKING_FILLER_DELAY_MS[demo.thinkingFillers.mode];
            const fillerAbort = new AbortController();
            let cancelled = false;
            let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
            let playTimer: ReturnType<typeof setTimeout> | null = null;
            let fetchPromise: Promise<Blob | null> | null = fillerCacheRef.current.has(phrase)
              ? Promise.resolve(fillerCacheRef.current.get(phrase)!)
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
          const payload = (await response.json().catch(() => null)) as { error?: string; reason?: string } | null;
          if (response.status === 401) sessionTokenRef.current = null;
          if (response.status === 403 || payload?.reason === "limit_reached" || payload?.reason === "expired") {
            setLimitReached(true);
            releaseMic();
            stopSpeaking();
          }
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
      demo.allowInterruptions,
      demo.language,
      demo.speechPreset,
      demo.thinkingFillers,
      enqueueSpeech,
      ensureSession,
      fetchFillerBlob,
      interruptAgent,
      isReplying,
      isSpeaking,
      limitReached,
      playQueue,
      releaseMic,
      stopSpeaking,
    ],
  );

  const transcribeAudio = useCallback(
    async (blob: Blob) => {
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
        const payload = (await response.json().catch(() => null)) as { text?: string; error?: string; reason?: string } | null;
        if (!response.ok) {
          if (response.status === 403 || payload?.reason === "limit_reached" || payload?.reason === "expired") {
            setLimitReached(true);
            releaseMic();
            stopSpeaking();
          }
          throw new Error(payload?.error ?? "Не удалось распознать речь.");
        }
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
    [cancelBackchannel, cancelCheckIn, ensureSession, releaseMic, sendToAgent, stopSpeaking],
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
      return;
    }

    const chunks: Blob[] = [];
    const samples = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let spokeAt = 0;
    let silentAt = 0;
    let active = true;
    let sendOnStop = true;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };

    const finish = (send: boolean) => {
      if (!active) return;
      active = false;
      sendOnStop = send;
      window.clearInterval(vad);
      if (sessionRecRef.current === controller) sessionRecRef.current = null;
      if (recorder.state !== "inactive") recorder.stop();
    };
    const controller = { stop: finish };
    sessionRecRef.current = controller;

    recorder.onstop = () => {
      active = false;
      window.clearInterval(vad);
      if (sessionRecRef.current === controller) sessionRecRef.current = null;
      setInterim("");

      if (sendOnStop && spokeAt > 0 && micOnRef.current) {
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
        void transcribeAudio(blob);
      } else if (micOnRef.current && !busyRef.current) {
        restartTimerRef.current = setTimeout(() => startListeningRef.current(), 120);
      }
    };

    const silenceMs = Math.max(500, demo.silenceTimeoutMs);
    const vad = window.setInterval(() => {
      if (!active) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const rms = Math.sqrt(sum / samples.length);
      const now = performance.now();

      if (rms > 0.028) {
        if (spokeAt === 0) {
          userIdleSinceRef.current = null;
          setCheckInAttempts(0);
          setInterim("Говорите…");
        }
        spokeAt = now;
        silentAt = 0;
        return;
      }

      if (spokeAt > 0) {
        if (silentAt === 0) silentAt = now;
        if (now - silentAt >= silenceMs) {
          finish(now - startedAt >= MIN_VOICE_MS && chunks.length > 0);
        }
      } else if (now - startedAt >= IDLE_RESTART_MS) {
        finish(false);
      }
    }, VAD_TICK_MS);

    recorder.start(250);
  }, [demo.silenceTimeoutMs, limitReached, transcribeAudio]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Перебивание (Barge-In) во время ответа агента или напоминания
  useEffect(() => {
    const canInterrupt = demo.allowInterruptions || isCheckInTurnRef.current;
    if (!canInterrupt || !isRecording || (!isSpeaking && !isReplying) || limitReached) {
      return;
    }
    const analyser = micAnalyserRef.current;
    if (!analyser) return;

    const samples = new Float32Array(analyser.fftSize);
    let loudMs = 0;
    const timer = window.setInterval(() => {
      if (performance.now() - speechStartedAtRef.current < 450) return;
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
  }, [demo.allowInterruptions, interruptAgent, isRecording, isReplying, isSpeaking, limitReached]);

  const userSpeaking = isRecording && interim !== "";

  // Поддакивание во время длинной речи клиента (backchanneling)
  useEffect(() => {
    const bc = demo.backchanneling;
    if (!bc.enabled || !isRecording || !userSpeaking || isSpeaking || isReplying || limitReached) {
      return;
    }

    const timing = BACKCHANNEL_TIMING_MS[bc.frequency];
    let cancelled = false;
    let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
    let fireTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (delayMs: number) => {
      const phrases = resolveBackchannelPhrases({
        backchanneling: bc,
        speechPreset: demo.speechPreset,
        language: demo.language,
      });
      const phrase = pickNextFillerPhrase(phrases, lastBackchannelPhraseRef.current);
      if (!phrase) return;

      const token = sessionTokenRef.current;
      if (!token) return;

      const abort = new AbortController();
      backchannelAbortRef.current = abort;
      let fetchPromise: Promise<Blob | null> | null = fillerCacheRef.current.has(phrase)
        ? Promise.resolve(fillerCacheRef.current.get(phrase)!)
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
    demo.backchanneling,
    demo.language,
    demo.speechPreset,
    fetchFillerBlob,
    isRecording,
    isReplying,
    isSpeaking,
    limitReached,
    userSpeaking,
  ]);

  const triggerSilenceCheckIn = useCallback(
    async (attempt: number, silenceSec: number) => {
      if (limitReached || !micOnRef.current) return;
      const reengage = demo.silenceReengage;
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
            speechPreset: demo.speechPreset,
            language: demo.language,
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
        // Игнорируем ошибку генерации/озвучки напоминания, чтобы не ломать диалог
      } finally {
        if (checkInAbortRef.current === controller) checkInAbortRef.current = null;
        setIsReplying(false);
      }
    },
    [
      demo.language,
      demo.silenceReengage,
      demo.speechPreset,
      enqueueSpeech,
      ensureSession,
      fetchFillerBlob,
      limitReached,
      playQueue,
    ],
  );

  // Единый контур тишины: напоминания о себе + общий idle_timeout_sec по тишине пользователя
  useEffect(() => {
    if (!isRecording || isSpeaking || isReplying || userSpeaking || limitReached) {
      return;
    }

    isCheckInTurnRef.current = false;
    if (userIdleSinceRef.current === null) {
      userIdleSinceRef.current = performance.now();
    }

    const idleTimeoutSec = Math.max(10, demo.idleTimeoutSec);
    const totalIdleMs = idleTimeoutSec * 1000;
    const elapsedIdleMs = Math.max(0, performance.now() - userIdleSinceRef.current);
    const remainingIdleMs = Math.max(0, totalIdleMs - elapsedIdleMs);

    const idleTimer = window.setTimeout(() => {
      releaseMic();
      endRemoteSession("completed");
      setIdleNotice("Разговор завершён из-за тишины. Нажмите на микрофон, чтобы продолжить.");
    }, remainingIdleMs);

    const reengage = demo.silenceReengage;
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
    demo.idleTimeoutSec,
    demo.silenceReengage,
    endRemoteSession,
    isRecording,
    isReplying,
    isSpeaking,
    limitReached,
    releaseMic,
    triggerSilenceCheckIn,
    userSpeaking,
  ]);

  function toggleMic() {
    if (limitReached || !supported) return;
    ensureAudio();

    if (isRecording && (isSpeaking || isReplying)) {
      if (demo.allowInterruptions || isCheckInTurnRef.current) interruptAgent();
      return;
    }
    if (isRecording) {
      releaseMic();
      return;
    }

    userIdleSinceRef.current = null;
    setCheckInAttempts(0);

    setIdleNotice(null);
    setError(null);
    micOnRef.current = true;
    setIsRecording(true);

    void (async () => {
      try {
        const token = await ensureSession();
        if (!token || !micOnRef.current) return;

        if (historyRef.current.length === 0 && demo.greetingText.trim()) {
          const greeting = demo.greetingText.trim();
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

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || limitReached) return;
    ensureAudio();
    const text = draft;
    setDraft("");
    void sendToAgent(text, "text");
  }

  const isLight = demo.theme === "light";
  const accentFg = getAccentContrastText(demo.accentColor);
  const sphereState: PlasmaState = isSpeaking
    ? "speaking"
    : isReplying
      ? "thinking"
      : userSpeaking
        ? "listening"
        : "idle";

  const caption = error
    ? null
    : userSpeaking
      ? interim
      : isReplying && !isSpeaking
        ? "Думаю…"
        : isSpeaking
          ? "Говорю…"
          : isRecording
            ? "Слушаю…"
            : idleNotice || lastReply;

  return (
    <div
      className={cn(
        "fixed inset-0 z-30 flex flex-col items-center overflow-hidden px-4 pt-5 pb-6",
        isLight
          ? "bg-gradient-to-b from-[#ffffff] to-[#f8fafc] text-[#0f172a]"
          : "bg-[#050507] text-white",
      )}
    >
      {/* Шапка клиента */}
      {demo.logoUrl || demo.brandName ? (
        <header className="relative z-10 flex max-w-2xl shrink-0 items-center justify-center gap-3 px-3 py-1">
          {demo.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={demo.logoUrl}
              alt={demo.brandName || "Логотип компании"}
              className="max-h-9 w-auto max-w-[140px] rounded-md object-contain"
            />
          ) : null}
          {demo.brandName ? (
            <h1 className={cn("truncate text-base font-semibold tracking-tight sm:text-lg", isLight ? "text-slate-900" : "text-white")}>
              {demo.brandName}
            </h1>
          ) : null}
        </header>
      ) : null}

      {/* Центральная сцена со сферой */}
      <div className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-2">
        {isLight ? (
          <div
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 size-72 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-20 blur-3xl sm:size-96"
            style={{ backgroundColor: demo.accentColor }}
          />
        ) : null}

        <PlasmaSphere state={sphereState} analyserRef={analyserRef} accentColor={demo.accentColor} theme={demo.theme} />

        <div className="flex min-h-10 max-w-xl shrink-0 flex-col items-center justify-center gap-1 px-2 text-center">
          {error ? (
            <p role="alert" className={cn("text-sm font-medium", isLight ? "text-rose-600" : "text-red-400")}>
              {error}
            </p>
          ) : null}
          {!supported ? (
            <p role="alert" className={cn("text-sm", isLight ? "text-amber-700" : "text-amber-400")}>
              Голосовой ввод недоступен в этом браузере — используйте Chrome, Edge или Safari, либо пишите текстом.
            </p>
          ) : null}
          {caption ? (
            <p className={cn("line-clamp-2 text-sm transition-opacity", isLight ? "text-slate-600" : "text-zinc-300")}>
              {caption}
            </p>
          ) : null}
        </div>
      </div>

      {/* Нижняя панель управления */}
      <div className="flex w-full max-w-3xl shrink-0 flex-col items-center gap-3.5">
        <p className={cn("flex items-center gap-1.5 text-xs tracking-wide", isLight ? "text-slate-500" : "text-zinc-500")}>
          <Globe className="size-3.5" strokeWidth={1.5} />
          Говорю на любом языке
        </p>

        {demo.suggestedQuestions.length > 0 ? (
          <div className="flex w-full flex-nowrap gap-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {demo.suggestedQuestions.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleChip(chip)}
                disabled={limitReached}
                className={cn(
                  "shrink-0 rounded-full border px-4 py-2 text-sm transition-all duration-200 first:ml-auto last:mr-auto active:scale-95 disabled:pointer-events-none disabled:opacity-40",
                  isLight
                    ? "border-slate-200 bg-white text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950"
                    : "border-white/10 text-zinc-300 hover:border-white/30 hover:bg-white/5 hover:text-white",
                )}
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="flex w-full max-w-xl items-center gap-2">
          <input
            type="text"
            autoComplete="off"
            value={draft}
            disabled={limitReached}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Спросите о чем угодно…"
            aria-label="Сообщение агенту"
            className={cn(
              "min-w-0 flex-1 border-b bg-transparent px-1 py-2.5 text-sm outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              isLight
                ? "border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-slate-700"
                : "border-white/10 text-white placeholder:text-zinc-500 focus:border-white/40",
            )}
          />

          <button
            type="submit"
            disabled={!draft.trim() || limitReached}
            aria-label="Отправить"
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full transition-all",
              draft.trim()
                ? isLight
                  ? "bg-slate-900 text-white hover:bg-slate-800 active:scale-95"
                  : "bg-white/15 text-white hover:bg-white/25 active:scale-95"
                : isLight
                  ? "cursor-default bg-transparent text-slate-300"
                  : "cursor-default bg-transparent text-zinc-600",
            )}
          >
            <ArrowUp className="size-4" strokeWidth={2} />
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={toggleMic}
              disabled={!supported || limitReached}
              aria-pressed={isRecording}
              aria-label={isRecording ? "Выключить микрофон" : "Включить микрофон"}
              style={{
                backgroundColor: demo.accentColor,
                color: accentFg,
                boxShadow: isLight
                  ? `0 10px 26px -8px ${demo.accentColor}99`
                  : `0 0 28px -4px ${demo.accentColor}CC`,
              }}
              className="relative grid size-12 place-items-center rounded-full transition-all hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {!isRecording || userSpeaking ? (
                <span
                  aria-hidden
                  className="absolute inset-0 animate-ping rounded-full opacity-40"
                  style={{ backgroundColor: demo.accentColor }}
                />
              ) : null}
              {isRecording && !limitReached ? (
                <Mic className="relative size-5" strokeWidth={1.75} />
              ) : (
                <MicOff className="relative size-5" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </form>

        {/* Подсказка под строкой ввода — никогда не перекрывает чипсы */}
        <div className="flex min-h-7 w-full max-w-xl items-center justify-end">
          {!isRecording && supported && !limitReached ? (
            <span
              role="tooltip"
              style={{
                backgroundColor: demo.accentColor,
                color: accentFg,
                boxShadow: `0 8px 20px -6px ${demo.accentColor}AA`,
              }}
              className="pointer-events-none relative inline-flex animate-bounce items-center whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium"
            >
              <span
                aria-hidden
                style={{ backgroundColor: demo.accentColor }}
                className="absolute -top-1 right-5 size-2 rotate-45"
              />
              Нажмите, чтобы начать диалог
            </span>
          ) : null}
        </div>

        {demo.showPoweredBy ? (
          <div className="pt-1">
            <DemoPoweredBadge theme={demo.theme} accentColor={demo.accentColor} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
