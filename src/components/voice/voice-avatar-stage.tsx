"use client";

import { Mic } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import type { VoiceSphereState } from "@/components/voice/voice-sphere";
import { cn } from "@/lib/utils";
import type { VoiceWidgetVisualMode } from "@/lib/voice/types";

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

/** Общая плавающая кнопка-лаунчер для embed-виджета и Live-превью в админке. */
export function VoiceLauncherButton({
  label,
  accentColor,
  glowColor,
  visualMode,
  avatarUrl,
  showAvatarOnLauncher,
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
  onClick?: () => void;
  className?: string;
  ariaLabel?: string;
  ariaHidden?: boolean;
  tabIndex?: number;
}) {
  const hasLabel = Boolean(label.trim());
  const useAvatar = visualMode === "avatar" && Boolean(avatarUrl) && showAvatarOnLauncher;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      tabIndex={tabIndex}
      className={cn(
        "flex items-center gap-2.5 rounded-full text-[#ffffff] shadow-xl transition-all duration-300 ease-out hover:scale-105 active:scale-95",
        hasLabel ? "h-14 pr-5 pl-2.5" : "size-14 justify-center",
        className,
      )}
      style={{
        background: `radial-gradient(circle at 30% 30%, ${glowColor}, ${accentColor})`,
        boxShadow: `0 10px 28px -6px ${accentColor}`,
      }}
    >
      {useAvatar ? (
        <span className="relative block size-9 shrink-0 rounded-full ring-2 ring-[#ffffff]/80">
          <span className="block size-full overflow-hidden rounded-full bg-zinc-900">
            <AvatarImage src={avatarUrl} alt={label || "Ассистент"} fallbackLabel={label || "A"} className="text-xs" />
          </span>
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-[#09090b] bg-emerald-400"
          />
        </span>
      ) : (
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-black/25 backdrop-blur-xs">
          <Mic className="size-4 text-[#ffffff]" strokeWidth={2.2} />
        </span>
      )}
      {hasLabel ? (
        <span className="max-w-[160px] truncate text-sm font-semibold tracking-tight text-[#ffffff]">
          {label}
        </span>
      ) : null}
    </button>
  );
}
