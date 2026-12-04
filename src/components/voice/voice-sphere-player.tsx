"use client";

import { ArrowUp, Mic, MicOff, Volume2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";

import type { VoiceSphereState } from "@/components/voice/voice-sphere";
import { useVoiceSession } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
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
  const [draft, setDraft] = useState("");

  const {
    isRecording,
    isReplying,
    isSpeaking,
    userSpeaking,
    interim,
    lastReply,
    idleNotice,
    error,
    supported,
    limitReached,
    analyserRef,
    toggleMic,
    handleSphereClick,
    sendTextTurn,
  } = useVoiceSession({
    target: {
      kind: "widget",
      agentId: settings.agentId,
      embedOrigin,
      previewMode,
    },
    greetingText: settings.greetingText,
    allowInterruptions: settings.allowInterruptions,
    silenceTimeoutMs: settings.silenceTimeoutMs,
    idleTimeoutSec: settings.idleTimeoutSec ?? 30,
    maxSessionSeconds: settings.maxSessionSeconds,
    language: settings.language ?? "auto",
    voiceId: settings.voiceId,
    ttsModel: settings.ttsModel,
    speechPreset: settings.speechPreset ?? null,
    thinkingFillers: settings.thinkingFillers ?? DEFAULT_VOICE_THINKING_FILLERS,
    backchanneling: settings.backchanneling ?? DEFAULT_VOICE_BACKCHANNELING,
    silenceReengage: settings.silenceReengage ?? DEFAULT_VOICE_SILENCE_REENGAGE,
  });

  function handleChip(chip: string) {
    if (limitReached) return;
    void sendTextTurn(chip);
  }

  function handleSubmit() {
    if (!draft.trim() || limitReached) return;
    const text = draft;
    setDraft("");
    void sendTextTurn(text);
  }

  const isLight = settings.theme === "light";
  const sphereState: VoiceSphereState = isSpeaking
    ? "speaking"
    : isReplying
      ? "thinking"
      : userSpeaking
        ? "listening"
        : "idle";

  const canInterruptNow = isRecording && (isSpeaking || isReplying) && settings.allowInterruptions;
  const sphereClickable = !limitReached && supported && (!isRecording || canInterruptNow);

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
        isLight ? "border-zinc-200 bg-white text-zinc-900" : "border-zinc-800 bg-zinc-950 text-white",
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
        <button
          type="button"
          onClick={handleSphereClick}
          disabled={!sphereClickable}
          aria-label={
            canInterruptNow
              ? "Перебить агента и начать говорить"
              : !isRecording
                ? "Начать голосовой диалог"
                : "Сфера голосового ассистента"
          }
          className={cn(
            "w-full rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:pointer-events-none",
            sphereClickable ? "cursor-pointer" : "cursor-default",
          )}
        >
          <div className="pointer-events-none">
            <VoiceSphere
              state={sphereState}
              analyserRef={analyserRef}
              sphereColor={settings.sphereColor}
              className="h-44 w-full shrink-0"
            />
          </div>
        </button>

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
