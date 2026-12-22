"use client";

import { Check, Loader2, Sparkles, X } from "lucide-react";
import type { MutableRefObject } from "react";

import { formatRecordingTimer } from "@/lib/demo/voice-dictation";

export const EQUALIZER_BAR_COUNT = 20;

export function VoiceRecordingBar({
  recordingSec,
  accentColor,
  accentFg,
  barRefs,
  statusLabel,
  cancelAria,
  doneAria,
  onCancel,
  onDone,
}: {
  recordingSec: number;
  accentColor: string;
  accentFg: string;
  barRefs: MutableRefObject<Array<HTMLSpanElement | null>>;
  statusLabel: string;
  cancelAria: string;
  doneAria: string;
  onCancel: () => void;
  onDone: () => void;
}) {
  return (
    <div
      className="flex min-h-[40px] w-full items-center gap-3"
      role="status"
      aria-live="polite"
      aria-label={statusLabel}
    >
      {/* Пульсирующая точка + моноширинный таймер */}
      <div className="flex shrink-0 items-center gap-2 pl-0.5">
        <span className="relative flex size-2.5">
          <span
            className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
            style={{ backgroundColor: accentColor }}
          />
          <span
            className="relative inline-flex size-2.5 rounded-full"
            style={{
              backgroundColor: accentColor,
              boxShadow: `0 0 10px ${accentColor}`,
            }}
          />
        </span>
        <span className="min-w-[34px] font-mono text-[13px] font-medium tabular-nums text-zinc-100">
          {formatRecordingTimer(recordingSec)}
        </span>
      </div>

      {/* Живой мини-эквалайзер (обновляется через refs в rAF loop без ре-рендеров) */}
      <div
        aria-hidden
        className="flex h-7 min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden px-1"
      >
        {Array.from({ length: EQUALIZER_BAR_COUNT }, (_, idx) => (
          <span
            key={idx}
            ref={(el) => {
              barRefs.current[idx] = el;
            }}
            className="w-[3px] shrink-0 rounded-full transition-opacity duration-150"
            style={{
              height: "24px",
              transform: "scaleY(0.18)",
              transformOrigin: "center",
              background: `linear-gradient(to top, ${accentColor}99, ${accentColor}, #ffffffcc)`,
              opacity: 0.72,
            }}
          />
        ))}
      </div>

      {/* Кнопки управления */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          aria-label={cancelAria}
          title={cancelAria}
          className="grid size-9 place-items-center rounded-full border border-white/12 bg-white/[0.06] text-zinc-300 transition-all hover:border-white/25 hover:bg-white/[0.12] hover:text-white active:scale-95"
        >
          <X className="size-4" strokeWidth={2.2} />
        </button>
        <button
          type="button"
          onClick={onDone}
          aria-label={doneAria}
          title={doneAria}
          style={{
            backgroundColor: accentColor,
            color: accentFg,
            boxShadow: `0 0 22px -4px ${accentColor}CC`,
          }}
          className="grid size-10 place-items-center rounded-full transition-all hover:brightness-110 active:scale-95"
        >
          <Check className="size-4" strokeWidth={2.5} />
        </button>
      </div>
    </div>
  );
}

export function VoiceTranscribingBar({
  accentColor,
  label,
}: {
  accentColor: string;
  label: string;
}) {
  return (
    <div
      className="flex min-h-[40px] w-full items-center justify-center gap-2.5 px-2"
      role="status"
      aria-live="polite"
    >
      <span
        className="relative flex size-6 shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: `${accentColor}22` }}
      >
        <Sparkles className="size-3.5" style={{ color: accentColor }} strokeWidth={2} />
      </span>
      <span className="truncate text-[13.5px] font-medium text-zinc-200">{label}</span>
      <Loader2 className="size-4 shrink-0 animate-spin text-zinc-400" strokeWidth={2} />
    </div>
  );
}
