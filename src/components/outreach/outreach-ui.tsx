"use client";

import { useSyncExternalStore } from "react";

import { useEffectiveTimeZone } from "@/components/outreach/timezone-field";
import { campaignHold, type CampaignHold } from "@/lib/outreach-schedule";
import type { OutreachLogStatus, OutreachStatus } from "@/lib/outreach-types";
import { OUTREACH_STATUS_LABEL } from "@/lib/outreach-types";
import { cn } from "@/lib/utils";

export const cardClass =
  "rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)]";
export const fieldClass =
  "w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 py-2.5 text-sm text-neutral-900 outline-none transition-colors duration-150 placeholder:text-neutral-400 hover:border-neutral-300 focus:border-strike disabled:bg-neutral-50 disabled:text-neutral-500 disabled:opacity-70";

const STATUS_TONE: Record<OutreachStatus, string> = {
  draft: "border-neutral-200 bg-neutral-100 text-neutral-700",
  active: "border-emerald-200 bg-emerald-50 text-emerald-700",
  paused: "border-amber-200 bg-amber-50 text-amber-700",
  completed: "border-neutral-200 bg-neutral-100 text-neutral-600",
};

const HOLD_BADGE: Record<CampaignHold, { label: string; tone: string }> = {
  daily_limit: { label: "Суточный лимит", tone: "border-orange-200 bg-orange-50 text-orange-700" },
  outside_hours: { label: "Вне рабочего времени", tone: "border-blue-200 bg-blue-50 text-blue-700" },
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
  const tone = hold ? HOLD_BADGE[hold].tone : STATUS_TONE[status];
  const label = hold ? HOLD_BADGE[hold].label : OUTREACH_STATUS_LABEL[status];
  const liveActive = status === "active" && hold === null;
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium leading-none",
        tone,
      )}
    >
      {liveActive ? (
        <span className="relative mr-1.5 flex size-1.5 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
        </span>
      ) : null}
      {label}
    </span>
  );
}

const LOG_TONE: Record<OutreachLogStatus, { label: string; tone: string }> = {
  queued: { label: "В очереди", tone: "border-neutral-200 bg-neutral-100 text-neutral-700" },
  success: { label: "Отправлено", tone: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  error: { label: "Ошибка", tone: "border-rose-200 bg-rose-50 text-rose-700" },
};

export function LogStatusBadge({ status, title }: { status: OutreachLogStatus; title?: string }) {
  const { label, tone } = LOG_TONE[status];
  return (
    <span
      title={title}
      className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium", tone)}
    >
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
