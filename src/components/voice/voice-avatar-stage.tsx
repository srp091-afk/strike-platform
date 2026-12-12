"use client";

import { Mic, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import type { VoiceSphereState } from "@/components/voice/voice-sphere";
import { cn } from "@/lib/utils";
import {
  advanceHookDisplayPhase,
  HOOK_TYPING_INTRO_MS,
  resolveInitialHookDisplayPhase,
} from "@/lib/voice/hook-generator";
import type {
  VoiceWidgetHookStyle,
  VoiceWidgetLauncherAnimation,
  VoiceWidgetLauncherStyle,
  VoiceWidgetPosition,
  VoiceWidgetVisualMode,
} from "@/lib/voice/types";

function getInitial(title: string): string {
  const clean = title.trim();
  return clean ? clean.charAt(0).toUpperCase() : "А";
}

function AvatarImage({
  src,
  alt,
  fallbackLabel,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  fallbackLabel: string;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const validSrc = src && src !== failedSrc ? src : null;

  if (!validSrc) {
    return (
      <span
        className={cn(
          "grid size-full place-items-center bg-gradient-to-br from-zinc-700 to-zinc-900 font-semibold text-[#ffffff]",
          className,
        )}
      >
        {getInitial(fallbackLabel)}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={validSrc}
      alt={alt}
      onError={() => setFailedSrc(validSrc)}
      className={cn("size-full object-cover object-center", className)}
    />
  );
}

/** Крупный живой портрет в центре режима «Сцена» с концентрическими кольцами и реакцией на уровень звука. */
export function VoiceAvatarStage({
  avatarUrl,
  title,
  state,
  analyserRef,
  glowColor,
  accentColor,
  isLight,
}: {
  avatarUrl: string | null | undefined;
  title: string;
  state: VoiceSphereState;
  analyserRef: RefObject<AnalyserNode | null>;
  glowColor: string;
  accentColor: string;
  isLight: boolean;
}) {
  const ringOuterRef = useRef<HTMLSpanElement | null>(null);
  const ringInnerRef = useRef<HTMLSpanElement | null>(null);
  const haloRef = useRef<HTMLSpanElement | null>(null);
  const portraitRef = useRef<HTMLSpanElement | null>(null);
  const dataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    let rafId = 0;
    let level = 0;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const t = (now - startedAt) / 1000;
      let target = 0.04;

      if (state === "speaking") {
        const analyser = analyserRef.current;
        let measured = 0;
        if (analyser) {
          const bins = analyser.frequencyBinCount;
          if (!dataRef.current || dataRef.current.length !== bins) {
            dataRef.current = new Uint8Array(new ArrayBuffer(bins));
          }
          analyser.getByteFrequencyData(dataRef.current);
          let sum = 0;
          const limit = Math.min(36, dataRef.current.length);
          for (let i = 0; i < limit; i += 1) {
            sum += dataRef.current[i] ?? 0;
          }
          measured = limit > 0 ? sum / (limit * 255) : 0;
        }
        const fallbackWave = 0.24 + 0.16 * Math.abs(Math.sin(t * 7.2)) + 0.1 * Math.abs(Math.sin(t * 11.4));
        target = Math.min(1, Math.max(measured * 1.65, analyser ? 0.18 : fallbackWave));
      } else if (state === "listening") {
        target = 0.18 + 0.1 * (0.5 + 0.5 * Math.sin(t * 3.1));
      } else if (state === "thinking") {
        target = 0.22 + 0.14 * (0.5 + 0.5 * Math.sin(t * 5.2));
      } else {
        target = 0.05 + 0.04 * (0.5 + 0.5 * Math.sin(t * 1.4));
      }

      level += (target - level) * 0.2;

      if (portraitRef.current) {
        const s = 1 + level * 0.055;
        portraitRef.current.style.transform = `scale(${s.toFixed(4)})`;
      }
      if (ringInnerRef.current) {
        const s = 1 + level * 0.16;
        ringInnerRef.current.style.transform = `scale(${s.toFixed(4)})`;
        ringInnerRef.current.style.opacity = (0.28 + level * 0.52).toFixed(3);
      }
      if (ringOuterRef.current) {
        const s = 1 + level * 0.28;
        ringOuterRef.current.style.transform = `scale(${s.toFixed(4)})`;
        ringOuterRef.current.style.opacity = (0.14 + level * 0.36).toFixed(3);
      }
      if (haloRef.current) {
        haloRef.current.style.opacity = (0.22 + level * 0.48).toFixed(3);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [analyserRef, state]);

  const effectiveGlow = glowColor || accentColor || "#cf0234";

  return (
    <div className="relative flex size-44 items-center justify-center">
      {/* Рассеянное мягкое свечение */}
      <span
        ref={haloRef}
        aria-hidden="true"
        className="pointer-events-none absolute size-36 rounded-full blur-2xl transition-colors duration-300"
        style={{ background: effectiveGlow, opacity: 0.26 }}
      />

      {/* Внешнее аудио-кольцо */}
      <span
        ref={ringOuterRef}
        aria-hidden="true"
        className="pointer-events-none absolute size-[156px] rounded-full border"
        style={{
          borderColor: effectiveGlow,
          opacity: 0.18,
        }}
      />

      {/* Внутреннее аудио-кольцо */}
      <span
        ref={ringInnerRef}
        aria-hidden="true"
        className="pointer-events-none absolute size-[138px] rounded-full border-2"
        style={{
          borderColor: effectiveGlow,
          opacity: 0.34,
        }}
      />

      {/* Живой портрет */}
      <span
        ref={portraitRef}
        className={cn(
          "relative block size-[122px] overflow-hidden rounded-full border-2 shadow-xl transition-shadow duration-300",
          isLight ? "border-white/95 bg-zinc-100" : "border-white/20 bg-zinc-900",
        )}
        style={{
          boxShadow: `0 12px 34px -8px ${effectiveGlow}66`,
        }}
      >
        <AvatarImage src={avatarUrl} alt={title} fallbackLabel={title} />
      </span>
    </div>
  );
}

/** Компактный круглый аватар / мини-сфера 38×38 px для шапки в режиме «Чат». */
export function VoiceHeaderAvatar({
  visualMode,
  avatarUrl,
  title,
  state,
  accentColor,
  glowColor,
  isLight,
}: {
  visualMode: VoiceWidgetVisualMode;
  avatarUrl: string | null | undefined;
  title: string;
  state: VoiceSphereState;
  accentColor: string;
  glowColor: string;
  isLight: boolean;
}) {
  const effectiveColor = glowColor || accentColor || "#cf0234";
  const ringActive = state === "speaking" || state === "listening" || state === "thinking";

  return (
    <div className="relative flex size-[38px] shrink-0 items-center justify-center">
      {/* Светящееся кольцо состояния */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -inset-[3px] rounded-full border-2 transition-all duration-300",
          state === "speaking" && "animate-pulse opacity-90",
          state === "listening" && "opacity-75",
          state === "thinking" && "animate-pulse opacity-65",
          !ringActive && "opacity-25",
        )}
        style={{
          borderColor: state === "speaking" || state === "thinking" ? effectiveColor : "#10b981",
          boxShadow: ringActive ? `0 0 12px ${state === "listening" ? "rgba(16,185,129,0.45)" : `${effectiveColor}66`}` : undefined,
        }}
      />

      <span
        className={cn(
          "relative block size-[38px] overflow-hidden rounded-full border",
          isLight ? "border-zinc-200 bg-zinc-100" : "border-white/15 bg-zinc-900",
        )}
      >
        {visualMode === "avatar" && avatarUrl ? (
          <AvatarImage src={avatarUrl} alt={title} fallbackLabel={title} className="text-xs" />
        ) : (
          <span
            aria-hidden="true"
            className="block size-full rounded-full"
            style={{
              background: `radial-gradient(circle at 32% 28%, #ffffff66 0%, ${effectiveColor} 42%, #09090b 100%)`,
            }}
          />
        )}
      </span>

      {/* Точка онлайн-статуса */}
      <span
        aria-hidden="true"
        className={cn(
          "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2",
          isLight ? "border-white" : "border-zinc-950",
          state === "speaking" ? "bg-rose-500" : "bg-emerald-400",
        )}
        style={state === "speaking" ? { backgroundColor: accentColor } : undefined}
      />
    </div>
  );
}

function EqualizerBars({ color }: { color: string }) {
  return (
    <span aria-hidden="true" className="inline-flex h-3.5 items-end gap-[2.5px] shrink-0">
      <span className="h-2.5 w-[2.5px] rounded-full animate-voice-eq" style={{ backgroundColor: color, animationDelay: "0ms" }} />
      <span className="h-3.5 w-[2.5px] rounded-full animate-voice-eq" style={{ backgroundColor: color, animationDelay: "180ms" }} />
      <span className="h-2 w-[2.5px] rounded-full animate-voice-eq" style={{ backgroundColor: color, animationDelay: "360ms" }} />
      <span className="h-3 w-[2.5px] rounded-full animate-voice-eq" style={{ backgroundColor: color, animationDelay: "120ms" }} />
    </span>
  );
}

/** Общая плавающая кнопка-лаунчер для embed-виджета и Live-превью в админке. */
export function VoiceLauncherButton({
  label,
  accentColor,
  glowColor,
  visualMode,
  avatarUrl,
  showAvatarOnLauncher,
  launcherStyle = "accent",
  launcherAnimation = "none",
  onClick,
  className,
  ariaLabel = "Открыть голосовой виджет",
  ariaHidden,
  tabIndex,
}: {
  label: string;
  accentColor: string;
  glowColor: string;
  visualMode: VoiceWidgetVisualMode;
  avatarUrl: string | null | undefined;
  showAvatarOnLauncher: boolean;
  launcherStyle?: VoiceWidgetLauncherStyle;
  launcherAnimation?: VoiceWidgetLauncherAnimation;
  onClick?: () => void;
  className?: string;
  ariaLabel?: string;
  ariaHidden?: boolean;
  tabIndex?: number;
}) {
  const hasLabel = Boolean(label.trim());
  const useAvatar = visualMode === "avatar" && Boolean(avatarUrl) && showAvatarOnLauncher;
  const isDarkGlass = launcherStyle === "dark_glass";
  const isLightCapsule = launcherStyle === "light";
  const eqColor = launcherStyle === "accent" ? "#ffffff" : accentColor;
  const effectivePulseColor = launcherStyle === "accent" ? "#ffffff" : glowColor || accentColor;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      tabIndex={tabIndex}
      className={cn(
        "relative flex items-center gap-2.5 rounded-full transition-all duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.98]",
        hasLabel ? "h-14 pr-5 pl-2.5" : "size-14 justify-center",
        isDarkGlass
          ? "border border-white/15 bg-zinc-950/90 text-[#ffffff] shadow-[0_14px_34px_-10px_rgba(0,0,0,0.65)] ring-1 ring-inset ring-white/[0.06] backdrop-blur-md"
          : isLightCapsule
            ? "border border-neutral-200/90 bg-[#ffffff] text-neutral-900 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.18)] ring-1 ring-inset ring-black/[0.03]"
            : "text-[#ffffff] ring-1 ring-inset ring-white/20",
        className,
      )}
      style={
        launcherStyle === "accent"
          ? {
              backgroundColor: accentColor,
              boxShadow: `0 12px 28px -10px rgba(15,23,42,0.42), 0 6px 16px -6px ${accentColor}66`,
            }
          : undefined
      }
    >
      {launcherAnimation === "shimmer" ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
          <span
            className={cn(
              "animate-voice-shimmer absolute -inset-y-2 left-0 w-1/3",
              isLightCapsule
                ? "bg-gradient-to-r from-transparent via-black/[0.06] to-transparent"
                : "bg-gradient-to-r from-transparent via-white/25 to-transparent",
            )}
          />
        </span>
      ) : null}

      {useAvatar ? (
        <span className="relative block size-9 shrink-0 rounded-full">
          {launcherAnimation === "pulse" ? (
            <span
              aria-hidden="true"
              className="animate-voice-pulse pointer-events-none absolute -inset-0.5 rounded-full border-2"
              style={{ borderColor: effectivePulseColor }}
            />
          ) : null}
          <span
            className={cn(
              "relative block size-full overflow-hidden rounded-full bg-zinc-900 ring-2",
              launcherStyle === "accent" ? "ring-[#ffffff]/80" : "",
            )}
            style={launcherStyle !== "accent" ? { boxShadow: `0 0 0 2px ${accentColor}` } : undefined}
          >
            <AvatarImage src={avatarUrl} alt={label || "Ассистент"} fallbackLabel={label || "A"} className="text-xs" />
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 bg-emerald-400",
              isLightCapsule ? "border-[#ffffff]" : "border-[#09090b]",
            )}
          />
        </span>
      ) : (
        <span
          className={cn(
            "relative grid size-9 shrink-0 place-items-center rounded-full",
            launcherStyle === "accent" ? "bg-black/20 backdrop-blur-xs" : "",
          )}
          style={
            launcherStyle !== "accent"
              ? {
                  backgroundColor: isLightCapsule ? `${accentColor}14` : `${accentColor}24`,
                  color: accentColor,
                }
              : undefined
          }
        >
          {launcherAnimation === "pulse" ? (
            <span
              aria-hidden="true"
              className="animate-voice-pulse pointer-events-none absolute -inset-0.5 rounded-full border-2"
              style={{ borderColor: effectivePulseColor }}
            />
          ) : null}
          {!hasLabel && launcherAnimation === "equalizer" ? (
            <EqualizerBars color={eqColor} />
          ) : (
            <Mic className="size-4" strokeWidth={2.2} />
          )}
        </span>
      )}

      {hasLabel ? (
        <span className="relative flex min-w-0 items-center gap-2">
          <span className="max-w-[160px] truncate text-sm font-semibold tracking-tight">{label}</span>
          {launcherAnimation === "equalizer" ? <EqualizerBars color={eqColor} /> : null}
        </span>
      ) : null}
    </button>
  );
}

const HOOK_TAIL_ALIGN: Record<VoiceWidgetPosition, string> = {
  "bottom-right": "right-6",
  "bottom-left": "left-6",
  "bottom-center": "left-1/2 -translate-x-1/2",
};

type VoiceHookBubbleContentProps = {
  text: string;
  subtext?: string;
  hookStyle: VoiceWidgetHookStyle;
  accentColor: string;
  typingIntro: boolean;
  typingDurationMs: number;
  showWave: boolean;
  isLight: boolean;
  position: VoiceWidgetPosition;
  onOpen?: () => void;
  onDismiss?: () => void;
  className?: string;
};

function VoiceHookBubbleContent({
  text,
  subtext,
  hookStyle,
  accentColor,
  typingIntro,
  typingDurationMs,
  showWave,
  isLight,
  position,
  onOpen,
  onDismiss,
  className,
}: VoiceHookBubbleContentProps) {
  const [phase, setPhase] = useState(() => resolveInitialHookDisplayPhase(text, typingIntro));
  const latestRef = useRef({ text, typingIntro, typingDurationMs });

  useEffect(() => {
    latestRef.current = { text, typingIntro, typingDurationMs };
  }, [text, typingIntro, typingDurationMs]);

  useEffect(() => {
    const initial = latestRef.current;
    if (!initial.typingIntro || !initial.text.trim()) return;

    const clampedMs = Math.max(200, Math.min(2000, initial.typingDurationMs));
    const timer = window.setTimeout(() => {
      setPhase((current) => advanceHookDisplayPhase(current, latestRef.current.text));
    }, clampedMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  const isTyping = typingIntro && phase === "typing";
  const isMinimal = hookStyle === "minimal";
  const effectiveAccent = accentColor || "#cf0234";

  return (
    <div
      role="dialog"
      aria-label="Приглашение к диалогу"
      onClick={onOpen}
      className={cn(
        "animate-voice-hook group relative w-max max-w-[295px] cursor-pointer rounded-2xl border px-4 py-3 text-left backdrop-blur-md transition-transform duration-150 hover:-translate-y-0.5 sm:max-w-[310px]",
        onDismiss ? "pr-9" : "pr-4",
        isMinimal
          ? isLight
            ? "studio-ink border-neutral-200/85 bg-[#ffffff]/96 text-neutral-900 shadow-[0_14px_34px_-12px_rgba(15,23,42,0.22)] ring-1 ring-black/[0.03]"
            : "theme-dark border-white/12 bg-zinc-950/92 text-[#ffffff] shadow-[0_18px_38px_-14px_rgba(0,0,0,0.72)] ring-1 ring-white/[0.05]"
          : isLight
            ? "studio-ink border-neutral-200/90 bg-[#ffffff]/95 text-neutral-900 shadow-2xl"
            : "theme-dark border-white/15 bg-zinc-950/92 text-[#ffffff] shadow-2xl",
        className,
      )}
    >
      {onDismiss ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDismiss();
          }}
          aria-label="Скрыть подсказку"
          className={cn(
            "absolute top-2 right-2 grid size-6 place-items-center rounded-full transition-colors",
            isLight
              ? "text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              : "text-zinc-400 hover:bg-white/10 hover:text-white",
          )}
        >
          <X className="size-3.5" strokeWidth={2} />
        </button>
      ) : null}

      {isMinimal ? (
        <div className="flex items-start gap-3">
          {/* Живой пульсирующий индикатор в цвет акцента без дублирования аватара */}
          <span
            aria-hidden="true"
            className="relative mt-1.5 flex size-2.5 shrink-0 items-center justify-center"
          >
            <span
              className="animate-voice-hook-dot absolute inset-0 rounded-full"
              style={{ backgroundColor: effectiveAccent }}
            />
            <span
              className="relative size-2 rounded-full"
              style={{ backgroundColor: effectiveAccent }}
            />
          </span>

          {isTyping ? (
            <div className="flex h-6 items-center gap-1.5" aria-label="Ассистент печатает">
              <span className="size-1.5 animate-bounce rounded-full bg-current opacity-70 [animation-delay:-0.2s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-current opacity-70 [animation-delay:-0.1s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-current opacity-70" />
            </div>
          ) : (
            <div className="grid min-w-0 gap-1">
              <p className="text-[13.5px] font-semibold leading-[1.35] tracking-[-0.01em]">
                {text}
              </p>
              {subtext?.trim() ? (
                <p
                  className={cn(
                    "truncate text-[11px] font-normal leading-snug",
                    isLight ? "text-neutral-500" : "text-zinc-400",
                  )}
                >
                  {subtext}
                </p>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        <>
          {isTyping ? (
            <div className="flex h-6 items-center gap-1.5 px-1" aria-label="Ассистент печатает">
              <span className="size-1.5 animate-bounce rounded-full bg-current opacity-70 [animation-delay:-0.2s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-current opacity-70 [animation-delay:-0.1s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-current opacity-70" />
            </div>
          ) : (
            <div className="grid gap-1">
              <p className="text-[13.5px] font-semibold leading-[1.35] tracking-[-0.01em]">
                {showWave ? (
                  <span aria-hidden="true" className="animate-voice-wave mr-1.5">
                    👋
                  </span>
                ) : null}
                <span>{text}</span>
              </p>
              {subtext?.trim() ? (
                <p
                  className={cn(
                    "flex items-center gap-1.5 text-[11px] font-normal leading-snug",
                    isLight ? "text-neutral-500" : "text-zinc-400",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-current opacity-55"
                  />
                  <span className="truncate">{subtext}</span>
                </p>
              ) : null}
            </div>
          )}

          {/* Аккуратный хвостик-привязка к кнопке */}
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute -bottom-1.5 size-3 rotate-45 border-r border-b",
              HOOK_TAIL_ALIGN[position],
              isLight
                ? "border-neutral-200/90 bg-[#ffffff]/95"
                : "border-white/15 bg-zinc-950/92",
            )}
          />
        </>
      )}
    </div>
  );
}

/** Всплывающее облачко-хук над кнопкой-лаунчером. */
export function VoiceHookBubble({
  text,
  subtext,
  hookStyle = "classic",
  accentColor = "#cf0234",
  visible = true,
  typingIntro = false,
  replayKey = 0,
  typingDurationMs = HOOK_TYPING_INTRO_MS,
  showWave = true,
  isLight,
  position = "bottom-right",
  onOpen,
  onDismiss,
  className,
}: {
  text: string;
  subtext?: string;
  hookStyle?: VoiceWidgetHookStyle;
  accentColor?: string;
  visible?: boolean;
  typingIntro?: boolean;
  replayKey?: number;
  typingDurationMs?: number;
  showWave?: boolean;
  isLight: boolean;
  position?: VoiceWidgetPosition;
  onOpen?: () => void;
  onDismiss?: () => void;
  className?: string;
}) {
  const cleanText = text.trim();
  if (!visible || !cleanText) return null;

  return (
    <VoiceHookBubbleContent
      key={`${hookStyle}-${replayKey}`}
      text={cleanText}
      subtext={subtext}
      hookStyle={hookStyle}
      accentColor={accentColor}
      typingIntro={typingIntro}
      typingDurationMs={typingDurationMs}
      showWave={showWave}
      isLight={isLight}
      position={position}
      onOpen={onOpen}
      onDismiss={onDismiss}
      className={className}
    />
  );
}

export type VoiceLiveBarState = "connecting" | "listening" | "thinking" | "speaking" | "paused";

const LIVE_BAR_LABELS: Record<VoiceLiveBarState, string> = {
  connecting: "Подключаю микрофон…",
  listening: "Слушаю вас…",
  thinking: "Думает…",
  speaking: "Говорит…",
  paused: "Микрофон на паузе",
};

const BAR_FACTORS = [0.58, 0.92, 0.72, 1.0, 0.76, 0.88, 0.54] as const;

/** Компактная живая полоса подтверждения речи над полем ввода с реальной волной от микрофона/аудио. */
export function VoiceLiveStatusBar({
  visible,
  state,
  micAnalyserRef,
  playbackAnalyserRef,
  accentColor,
  isLight,
  onResume,
}: {
  visible: boolean;
  state: VoiceLiveBarState;
  micAnalyserRef: RefObject<AnalyserNode | null>;
  playbackAnalyserRef: RefObject<AnalyserNode | null>;
  accentColor: string;
  isLight: boolean;
  onResume?: () => void;
}) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const timeDataRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    if (!visible) return;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || state === "paused") {
      BAR_FACTORS.forEach((factor, idx) => {
        const el = barRefs.current[idx];
        if (!el) return;
        const scale = state === "paused" ? 0.24 : 0.35 + factor * 0.35;
        el.style.transform = `scaleY(${scale.toFixed(3)})`;
      });
      return;
    }

    let rafId = 0;
    let smoothed = 0.08;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const t = (now - startedAt) / 1000;
      let target = 0.1;

      if (state === "listening") {
        const micAnalyser = micAnalyserRef.current;
        if (micAnalyser) {
          const size = micAnalyser.fftSize;
          if (!timeDataRef.current || timeDataRef.current.length !== size) {
            timeDataRef.current = new Float32Array(new ArrayBuffer(size * 4));
          }
          micAnalyser.getFloatTimeDomainData(timeDataRef.current);
          let sumSq = 0;
          for (let i = 0; i < timeDataRef.current.length; i += 1) {
            const sample = timeDataRef.current[i] ?? 0;
            sumSq += sample * sample;
          }
          const rms = Math.sqrt(sumSq / Math.max(1, timeDataRef.current.length));
          const normalized = Math.min(1, rms * 10);
          target = Math.max(0.12, normalized);
        } else {
          target = 0.14 + 0.08 * (0.5 + 0.5 * Math.sin(t * 2.8));
        }
      } else if (state === "speaking") {
        const playbackAnalyser = playbackAnalyserRef.current;
        if (playbackAnalyser) {
          const bins = playbackAnalyser.frequencyBinCount;
          if (!freqDataRef.current || freqDataRef.current.length !== bins) {
            freqDataRef.current = new Uint8Array(new ArrayBuffer(bins));
          }
          playbackAnalyser.getByteFrequencyData(freqDataRef.current);
          let sum = 0;
          const limit = Math.min(32, freqDataRef.current.length);
          for (let i = 0; i < limit; i += 1) {
            sum += freqDataRef.current[i] ?? 0;
          }
          const level = limit > 0 ? sum / (limit * 255) : 0;
          target = Math.min(1, Math.max(0.2, level * 1.6));
        } else {
          target = 0.42 + 0.22 * Math.abs(Math.sin(t * 6.4));
        }
      } else {
        target = 0.2 + 0.14 * (0.5 + 0.5 * Math.sin(t * 4.2));
      }

      smoothed += (target - smoothed) * 0.28;

      for (let i = 0; i < BAR_FACTORS.length; i += 1) {
        const el = barRefs.current[i];
        if (!el) continue;
        const ripple = 0.5 + 0.5 * Math.sin(t * (state === "speaking" ? 8.5 : 4.2) + i * 0.85);
        const factor = BAR_FACTORS[i] ?? 0.7;
        const scale = Math.min(1, Math.max(0.2, 0.18 + smoothed * factor * (0.55 + 0.45 * ripple)));
        el.style.transform = `scaleY(${scale.toFixed(3)})`;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [micAnalyserRef, playbackAnalyserRef, state, visible]);

  if (!visible) return null;

  const effectiveAccent = accentColor || "#cf0234";

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2.5 rounded-xl border px-3 py-1.5 transition-colors",
        isLight
          ? "border-zinc-200/80 bg-zinc-50/90 text-zinc-700"
          : "border-white/10 bg-white/[0.04] text-zinc-200",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden="true" className="flex h-4 shrink-0 items-center gap-[2.5px]">
          {BAR_FACTORS.map((_, idx) => (
            <span
              key={idx}
              ref={(el) => {
                barRefs.current[idx] = el;
              }}
              className={cn(
                "h-3.5 w-[2.5px] origin-center rounded-full transition-opacity",
                state === "paused" ? "opacity-40" : "opacity-90",
              )}
              style={{
                backgroundColor: state === "paused" ? (isLight ? "#71717a" : "#71717a") : effectiveAccent,
                transform: "scaleY(0.28)",
              }}
            />
          ))}
        </span>
        <span className="truncate text-[11.5px] font-medium leading-tight">
          {LIVE_BAR_LABELS[state]}
        </span>
      </div>

      {state === "paused" && onResume ? (
        <button
          type="button"
          onClick={onResume}
          className={cn(
            "shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-semibold transition-colors",
            isLight
              ? "bg-zinc-900 text-[#ffffff] hover:bg-zinc-700"
              : "bg-white/12 text-[#ffffff] hover:bg-white/20",
          )}
        >
          Включить
        </button>
      ) : null}
    </div>
  );
}
