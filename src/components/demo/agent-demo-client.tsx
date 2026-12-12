"use client";

import { ArrowUp, Globe, Mic, MicOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { DemoBrandHeader } from "@/components/demo/demo-brand-header";
import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { PlasmaSphere, type PlasmaState } from "@/components/demo/plasma-sphere";
import { useVoiceSession } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
import type { PublicDemoPayload } from "@/lib/voice/demo";
import { resolveMicButtonVisualState } from "@/lib/voice/widget-message";

function getAccentContrastText(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.68 ? "#09090b" : "#ffffff";
}

export function AgentDemoClient({ demo }: { demo: PublicDemoPayload }) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (demo.brandName) {
      document.title = `${demo.brandName} — Голосовой ИИ-агент`;
    }
  }, [demo.brandName]);

  const {
    isRecording,
    isBooting,
    isReplying,
    isSpeaking,
    userSpeaking,
    interim,
    lastReply,
    isMicPaused,
    micDenied,
    idleNotice,
    error,
    supported,
    limitReached,
    analyserRef,
    toggleMic,
    handleSphereClick,
    sendTextTurn,
  } = useVoiceSession({
    target: { kind: "demo", slug: demo.slug },
    greetingText: demo.greetingText,
    allowInterruptions: demo.allowInterruptions,
    silenceTimeoutMs: demo.silenceTimeoutMs,
    idleTimeoutSec: demo.idleTimeoutSec,
    maxSessionSeconds: demo.maxSessionSeconds,
    language: demo.language,
    voiceId: demo.voiceId,
    ttsModel: demo.ttsModel,
    speechPreset: demo.speechPreset,
    thinkingFillers: demo.thinkingFillers,
    backchanneling: demo.backchanneling,
    silenceReengage: demo.silenceReengage,
    ambiencePreset: demo.ambiencePreset,
    ambienceVolume: demo.ambienceVolume,
    foleyTypingThinking: demo.foleyTypingThinking,
    foleyTypingNotes: demo.foleyTypingNotes,
    foleyActionClick: demo.foleyActionClick,
    foleyCallConnect: demo.foleyCallConnect,
  });

  function handleChip(chip: string) {
    if (limitReached) return;
    void sendTextTurn(chip);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || limitReached) return;
    const text = draft;
    setDraft("");
    void sendTextTurn(text);
  }

  const isLight = demo.theme === "light";
  const accentFg = getAccentContrastText(demo.accentColor);
  const micVisual = resolveMicButtonVisualState({
    supported,
    micDenied,
    isConnecting: isBooting,
    isRecording,
    isMicPaused,
    limitReached,
  });
  const sphereState: PlasmaState = isSpeaking
    ? "speaking"
    : isReplying
      ? "thinking"
      : userSpeaking
        ? "listening"
        : "idle";

  const canInterruptNow = isRecording && (isSpeaking || isReplying) && demo.allowInterruptions;
  const sphereClickable = !limitReached && supported && (!isRecording || canInterruptNow);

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

  const hasHeader = Boolean(demo.logoUrl || demo.brandName.trim());

  return (
    <div
      className={cn(
        "fixed inset-0 z-30 flex flex-col items-center overflow-hidden px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]",
        hasHeader ? "pt-16 sm:pt-20" : "pt-4",
        isLight
          ? "bg-gradient-to-b from-[#ffffff] to-[#f8fafc] text-[#0f172a]"
          : "bg-[#050507] text-white",
      )}
    >
      {/* Шапка клиента в левом верхнем углу */}
      <DemoBrandHeader logoUrl={demo.logoUrl} brandName={demo.brandName} theme={demo.theme} />

      {/* Центральная сцена со сферой */}
      <div className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-2">
        {isLight ? (
          <div
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 size-72 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-20 blur-3xl sm:size-96"
            style={{ backgroundColor: demo.accentColor }}
          />
        ) : null}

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
            "flex h-full max-h-[26rem] min-h-40 w-full max-w-6xl items-center justify-center rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:pointer-events-none",
            sphereClickable ? "cursor-pointer" : "cursor-default",
          )}
        >
          <div className="pointer-events-none flex h-full w-full items-center justify-center">
            <PlasmaSphere state={sphereState} analyserRef={analyserRef} accentColor={demo.accentColor} theme={demo.theme} />
          </div>
        </button>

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
      <div className="flex w-full max-w-3xl shrink-0 flex-col items-center gap-3">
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
              aria-pressed={micVisual.state === "active"}
              aria-label={micVisual.label}
              title={micVisual.tooltip}
              style={
                micVisual.state === "idle" || micVisual.state === "connecting" || micVisual.state === "active"
                  ? {
                      backgroundColor: demo.accentColor,
                      color: accentFg,
                      boxShadow: isLight
                        ? `0 10px 26px -8px ${demo.accentColor}99`
                        : `0 0 28px -4px ${demo.accentColor}CC`,
                    }
                  : undefined
              }
              className={cn(
                "relative grid size-12 place-items-center rounded-full transition-all hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
                micVisual.state === "muted"
                  ? isLight
                    ? "bg-slate-200 text-slate-700"
                    : "bg-zinc-800 text-zinc-300"
                  : micVisual.state === "denied"
                    ? isLight
                      ? "bg-rose-100 text-rose-600"
                      : "bg-rose-950/70 text-rose-300"
                    : "",
              )}
            >
              {micVisual.state === "idle" || micVisual.state === "connecting" || userSpeaking ? (
                <span
                  aria-hidden
                  className="absolute inset-0 animate-ping rounded-full opacity-40"
                  style={{ backgroundColor: demo.accentColor }}
                />
              ) : null}
              {micVisual.showMicOffIcon ? (
                <MicOff className="relative size-5" strokeWidth={1.75} />
              ) : (
                <Mic className="relative size-5" strokeWidth={1.75} />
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
          <div className="pt-0.5">
            <DemoPoweredBadge theme={demo.theme} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
