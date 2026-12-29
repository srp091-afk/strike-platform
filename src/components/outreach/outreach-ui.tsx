"use client";

import { ArrowLeft, RotateCw } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { useEffectiveTimeZone } from "@/components/outreach/timezone-field";
import { useI18n } from "@/lib/i18n/locale-provider";
import { campaignHold, type CampaignHold } from "@/lib/outreach-schedule";
import type { OutreachLogStatus, OutreachStatus } from "@/lib/outreach-types";
import { OUTREACH_STATUS_LABEL } from "@/lib/outreach-types";
import { cn } from "@/lib/utils";

export const cardClass =
  "rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)]";
export const fieldClass =
  "w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 py-2.5 text-sm text-neutral-900 outline-none transition-colors duration-150 placeholder:text-neutral-400 hover:border-neutral-300 focus:border-strike disabled:bg-neutral-50 disabled:text-neutral-500 disabled:opacity-70";

export function BackToCampaignsLink({ className }: { className?: string }) {
  const { dict } = useI18n();
  return (
    <Link
      href="/leads/whatsapp"
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-neutral-200/80 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-600 shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-strike/30",
        className,
      )}
    >
      <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{dict.leadsOutreach.backToWhatsappCampaigns}</span>
    </Link>
  );
}

const STATUS_BADGE: Record<OutreachStatus, { tone: string; dot: string }> = {
  draft: { tone: "border-neutral-200/80 bg-neutral-100/90 text-neutral-600", dot: "bg-neutral-400" },
  active: { tone: "border-emerald-200/80 bg-emerald-50/90 text-emerald-700", dot: "bg-emerald-500" },
  paused: { tone: "border-amber-200/80 bg-amber-50/80 text-amber-800", dot: "bg-amber-500/80" },
  completed: { tone: "border-neutral-200/80 bg-neutral-100 text-neutral-600", dot: "bg-neutral-400" },
};

const HOLD_BADGE: Record<CampaignHold, { label: string; tone: string; dot: string }> = {
  daily_limit: {
    label: "Суточный лимит",
    tone: "border-amber-200/80 bg-amber-50/90 text-amber-800",
    dot: "bg-amber-500",
  },
  outside_hours: {
    label: "Вне рабочего времени",
    tone: "border-indigo-200/80 bg-indigo-50/80 text-indigo-700",
    dot: "bg-indigo-500",
  },
};

let cachedNow = 0;

function readClientNow() {
  if (!cachedNow) cachedNow = Date.now();
  return cachedNow;
}

function useClientNow() {
  return useSyncExternalStore(
    (onStoreChange) => {
      const id = setInterval(() => {
        cachedNow = Date.now();
        onStoreChange();
      }, 30_000);
      return () => clearInterval(id);
    },
    readClientNow,
    () => 0,
  );
}

export function CampaignStatusBadge({
  status,
  sentToday = 0,
  dailyLimit = 0,
  workTimeStart,
  workTimeEnd,
  timezone,
  timezoneIsDefault = null,
}: {
  status: OutreachStatus;
  sentToday?: number;
  dailyLimit?: number;
  workTimeStart?: string;
  workTimeEnd?: string;
  timezone?: string;
  timezoneIsDefault?: boolean | null;
}) {
  const now = useClientNow();
  const zone = useEffectiveTimeZone(timezone, timezoneIsDefault);
  const hold =
    now > 0
      ? campaignHold({
          status,
          sentToday,
          dailyLimit,
          workTimeStart,
          workTimeEnd,
          timezone: zone,
          now: new Date(now),
        })
      : null;
  const badge = hold ? HOLD_BADGE[hold] : STATUS_BADGE[status];
  const label = hold ? HOLD_BADGE[hold].label : OUTREACH_STATUS_LABEL[status];
  const liveActive = status === "active" && hold === null;
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11.5px] font-medium leading-none tracking-[-0.005em]",
        badge.tone,
      )}
    >
      {liveActive ? (
        <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60 opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
        </span>
      ) : (
        <span className={cn("size-1.5 shrink-0 rounded-full", badge.dot)} aria-hidden="true" />
      )}
      {label}
    </span>
  );
}

const LOG_TONE: Record<OutreachLogStatus, { label: string; tone: string; dot: string }> = {
  queued: { label: "В очереди", tone: "border-neutral-200/80 bg-neutral-100 text-neutral-600", dot: "bg-neutral-400" },
  success: { label: "Отправлено", tone: "border-emerald-200/80 bg-emerald-50/90 text-emerald-700", dot: "bg-emerald-500" },
  error: { label: "Ошибка", tone: "border-rose-200/90 bg-rose-50/90 text-rose-700", dot: "bg-rose-500" },
};

export function ForceActivateBadge({ className }: { className?: string }) {
  const { dict } = useI18n();
  return (
    <span
      title={dict.leadsOutreach.forceActivateBadgeTooltip}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-rose-200/80 bg-rose-50/70 px-2.5 text-[11px] font-medium leading-none text-[#a30128]",
        className,
      )}
    >
      <RotateCw className="size-3 shrink-0" aria-hidden="true" />
      <span>{dict.leadsOutreach.forceActivateBadge}</span>
    </span>
  );
}

export function LogStatusBadge({ status, title }: { status: OutreachLogStatus; title?: string }) {
  const { label, tone, dot } = LOG_TONE[status];
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11.5px] font-medium leading-none",
        tone,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />
      {label}
    </span>
  );
}

export function RatioBar({
  value,
  max,
  barClassName = "bg-strike",
}: {
  value: number;
  max: number;
  barClassName?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
      <div className={cn("h-full rounded-full transition-all duration-500", barClassName)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ProgressBar({
  sent,
  failed,
  total,
  barClassName,
}: {
  sent: number;
  failed: number;
  total: number;
  barClassName?: string;
}) {
  return <RatioBar value={sent + failed} max={total} barClassName={barClassName} />;
}
