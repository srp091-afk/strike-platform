"use client";

import { ArrowRight, Loader2 } from "lucide-react";

import { InlineEditableText } from "@/components/sites/inline-editable-text";
import { resolveCtaAnimation, type CtaAnimation } from "@/lib/sites/quiz-schema";
import { contrastInk } from "@/lib/sites/theme";

export function QuizCtaButton({
  label,
  accent,
  radius,
  animation,
  onClick,
  type = "button",
  disabled = false,
  loading = false,
  fluid = false,
  compact = false,
  editorial = false,
  className = "",
  editable = false,
  rawLabel,
  onLabelChange,
}: {
  label: string;
  accent: string;
  radius: number;
  animation?: CtaAnimation;
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  loading?: boolean;
  /** На всю ширину колонки: экран «Контакт» и узкие стопки. */
  fluid?: boolean;
  compact?: boolean;
  editorial?: boolean;
  className?: string;
  editable?: boolean;
  rawLabel?: string;
  onLabelChange?: (next: string) => void;
}) {
  const motion = resolveCtaAnimation(animation);
  const beam = motion === "beam";
  const frame = compact || fluid
    ? "flex w-full"
    : editorial
      ? "flex w-full @min-[1080px]/stage:w-auto"
      : "flex w-full @min-[640px]/quiz:w-auto";
  const face = compact
    ? "min-h-[56px] w-full px-8 text-[16px]"
    : fluid
      ? "min-h-[56px] w-full px-8 text-[16px] sm:min-h-[62px] sm:px-10 sm:text-[17px]"
      : editorial
        ? "min-h-[58px] w-full px-8 text-[16px] sm:px-10 sm:text-[17px] @min-[1080px]/stage:min-h-[62px] @min-[1080px]/stage:min-w-[264px]"
        : "min-h-[56px] w-full px-8 text-[16px] font-semibold @min-[640px]/quiz:min-h-[62px] @min-[640px]/quiz:min-w-[240px] @min-[640px]/quiz:px-10 @min-[640px]/quiz:text-[17px]";
  const faceClass = `cta-face relative inline-flex items-center justify-center gap-2.5 overflow-hidden font-semibold tracking-[-0.01em] transition-[filter] duration-200 group-hover/cta:brightness-105 disabled:cursor-default disabled:opacity-70 ${face}`;
  const faceStyle = {
    background: accent,
    color: contrastInk(accent),
    borderRadius: beam ? Math.max(8, radius - 2) : radius,
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), 0 12px 28px -10px color-mix(in srgb, var(--cta-accent) 45%, transparent)",
  };
  const isInlineEditable = editable && Boolean(onLabelChange);

  return (
    <span
      className={`cta-shell cta-shell-${motion} group/cta inline-flex max-w-full items-stretch ${beam ? "p-[1.5px]" : ""} ${frame} ${className} transition-transform duration-200 hover:-translate-y-[1px] has-[:active]:translate-y-0 has-[:active]:scale-[0.985] has-[:disabled]:hover:translate-y-0`}
      style={{ ["--cta-accent" as string]: accent, borderRadius: radius }}
    >
      {isInlineEditable ? (
        <div className={faceClass} style={faceStyle}>
          <span className="relative z-[1] inline-flex min-w-0 items-center justify-center gap-2.5">
            <InlineEditableText
              inline
              editable
              value={rawLabel ?? label}
              renderDisplay={() => label}
              onChange={onLabelChange}
              placeholder="Текст кнопки"
              ariaLabel="Текст кнопки"
            />
            <ArrowRight className="h-[18px] w-[18px] shrink-0 transition-transform duration-200 group-hover/cta:translate-x-1" />
          </span>
        </div>
      ) : (
        <button
          type={type}
          disabled={disabled || loading}
          aria-busy={loading || undefined}
          onClick={onClick}
          className={faceClass}
          style={faceStyle}
        >
          <span className="relative z-[1] inline-flex items-center justify-center gap-2.5">
            <span>{label}</span>
            {loading ? (
              <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowRight className="h-[18px] w-[18px] shrink-0 transition-transform duration-200 group-hover/cta:translate-x-1" />
            )}
          </span>
        </button>
      )}
    </span>
  );
}
