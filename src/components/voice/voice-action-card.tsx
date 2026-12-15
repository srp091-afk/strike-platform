"use client";

import { ArrowUpRight, Calendar, CalendarCheck2, CheckCircle2, CreditCard, X } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  getDefaultActionCardCta,
  normalizeActionCardUrl,
  type VoiceActionCardData,
  type VoiceActionCardProvider,
} from "@/lib/voice/action-cards";

const PROVIDER_LABELS: Record<VoiceActionCardProvider, string> = {
  stripe: "Stripe",
  yookassa: "ЮKassa",
  prodamus: "Продамус",
  dikidi: "DIKIDI",
  google_calendar: "Google Calendar",
  yclients: "YCLIENTS",
};

export function VoiceActionCard({
  card,
  variant = "widget",
  theme = "dark",
  accentColor = "#cf0234",
  dir = "ltr",
  onDismiss,
  onActionClick,
  className,
}: {
  card: VoiceActionCardData;
  variant?: "widget" | "demo";
  theme?: "dark" | "light";
  accentColor?: string;
  dir?: "ltr" | "rtl";
  onDismiss: () => void;
  onActionClick?: (card: VoiceActionCardData) => void;
  className?: string;
}) {
  const isLight = theme === "light";
  const isCompact = variant === "widget";
  const safeUrl = normalizeActionCardUrl(card.url);
  const providerLabel = PROVIDER_LABELS[card.provider] ?? card.provider;
  const isConfirmed = card.type === "booking_confirmed";
  const isPayment = card.type === "payment_link";
  const ctaLabel = card.ctaLabel || getDefaultActionCardCta(card.type);

  const Icon = isPayment ? CreditCard : isConfirmed ? CalendarCheck2 : Calendar;

  return (
    <div
      dir={dir}
      role="region"
      aria-label={card.title}
      className={cn(
        "relative w-full rounded-xl border transition-all duration-200",
        isCompact ? "p-2.5" : "p-3.5 shadow-lg",
        isLight
          ? "border-zinc-200 bg-white text-zinc-900 shadow-xs"
          : "border-white/15 bg-zinc-900/95 text-white shadow-black/40",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "grid shrink-0 place-items-center rounded-lg",
            isCompact ? "size-8" : "size-9",
            isConfirmed
              ? isLight
                ? "bg-emerald-50 text-emerald-600"
                : "bg-emerald-500/15 text-emerald-300"
              : isLight
                ? "bg-zinc-100 text-zinc-800"
                : "bg-white/10 text-white",
          )}
        >
          <Icon className={isCompact ? "size-4" : "size-4.5"} strokeWidth={1.9} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                isConfirmed
                  ? isLight
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-emerald-500/15 text-emerald-300"
                  : isLight
                    ? "bg-zinc-100 text-zinc-600"
                    : "bg-white/10 text-zinc-300",
              )}
            >
              {providerLabel}
            </span>

            {isConfirmed ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-[10px] font-semibold",
                  isLight ? "text-emerald-700" : "text-emerald-300",
                )}
              >
                <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                <span>Подтверждено</span>
              </span>
            ) : null}

            {card.amountFormatted ? (
              <span
                className={cn(
                  "ms-auto truncate text-xs font-bold tabular-nums",
                  isLight ? "text-zinc-950" : "text-white",
                )}
              >
                {card.amountFormatted}
              </span>
            ) : null}
          </div>

          <p
            className={cn(
              "mt-1 truncate font-semibold leading-snug",
              isCompact ? "text-xs" : "text-sm",
              isLight ? "text-zinc-950" : "text-white",
            )}
          >
            {card.title}
          </p>

          {card.subtitle ? (
            <p
              className={cn(
                "mt-0.5 line-clamp-2 leading-snug",
                isCompact ? "text-[11px]" : "text-xs",
                isLight ? "text-zinc-500" : "text-zinc-400",
              )}
            >
              {card.subtitle}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Скрыть карточку"
          className={cn(
            "grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors",
            isLight
              ? "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              : "text-zinc-400 hover:bg-white/10 hover:text-white",
          )}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>

      {safeUrl ? (
        <div className={isCompact ? "mt-2" : "mt-2.5"}>
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onActionClick?.(card)}
            style={
              !isConfirmed
                ? { backgroundColor: accentColor, color: "#ffffff" }
                : undefined
            }
            className={cn(
              "inline-flex w-full items-center justify-center gap-1.5 rounded-lg font-semibold transition-opacity hover:opacity-95",
              isCompact ? "h-8 px-3 text-xs" : "h-9 px-4 text-xs",
              isConfirmed
                ? isLight
                  ? "border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  : "border border-emerald-500/30 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                : "shadow-xs",
            )}
          >
            <span>{ctaLabel}</span>
            <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
          </a>
        </div>
      ) : null}
    </div>
  );
}
