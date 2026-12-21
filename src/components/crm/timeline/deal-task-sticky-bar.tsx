"use client";

import { ArrowRight, Check, Loader2 } from "lucide-react";

import type { CrmTask } from "@/lib/crm/phase3-types";
import {
  DEAL_TASK_PRESETS,
  type DealTaskBarState,
  type DealTaskPresetKey,
} from "@/lib/crm/task-presets";
import { useI18n } from "@/lib/i18n/locale-provider";

type DealTaskStickyBarProps = {
  state: DealTaskBarState<CrmTask>;
  nowMs: number | null;
  busyAction: string | null;
  onSelectPreset: (preset: DealTaskPresetKey) => void;
  onOpenCustomTask: () => void;
  onCompleteTask: (task: CrmTask) => void;
  onRescheduleTomorrow: (task: CrmTask) => void;
};

export function DealTaskStickyBar({
  state,
  nowMs,
  busyAction,
  onSelectPreset,
  onOpenCustomTask,
  onCompleteTask,
  onRescheduleTomorrow,
}: DealTaskStickyBarProps) {
  const { t } = useI18n();
  if (state.kind === "hidden") return null;

  const isBusy = busyAction !== null;

  function presetLabel(key: DealTaskPresetKey): string {
    if (key === "in_2h") return t("crm.drawer.presetLabel2h");
    if (key === "tomorrow_10") return t("crm.drawer.presetLabelTomorrow10");
    return t("crm.drawer.presetLabel3d");
  }

  function localizedOverdueDelta(dueAt: string, currentMs: number): string {
    const due = new Date(dueAt);
    if (Number.isNaN(due.getTime())) return "";
    const diffMs = currentMs - due.getTime();
    if (diffMs <= 0) return "";
    if (diffMs < 3_600_000) {
      const mins = Math.max(1, Math.floor(diffMs / 60_000));
      return t("crm.drawer.overdueMinutes", { count: mins });
    }
    const now = new Date(currentMs);
    const nowDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dueDayStart = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
    const calendarDayDiff = Math.round((nowDayStart - dueDayStart) / 86_400_000);
    if (calendarDayDiff <= 0 && diffMs < 86_400_000) {
      const hours = Math.max(1, Math.floor(diffMs / 3_600_000));
      return t("crm.drawer.overdueHours", { count: hours });
    }
    if (calendarDayDiff === 1) {
      const hh = String(due.getHours()).padStart(2, "0");
      const mm = String(due.getMinutes()).padStart(2, "0");
      return t("crm.drawer.overdueYesterday", { time: `${hh}:${mm}` });
    }
    return t("crm.drawer.overdueDaysAgo", { count: Math.max(2, calendarDayDiff) });
  }

  return (
    <div className="mx-4 mb-2.5 shrink-0 rounded-xl border border-black/[0.08] bg-white/95 px-3.5 py-2.5 shadow-[0_4px_16px_-4px_rgba(0,0,0,0.06)] backdrop-blur-sm transition-all">
      {state.kind === "missing" ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500 ring-4 ring-amber-500/15" />
            <span className="text-[12.5px] font-medium text-neutral-900">{t("crm.drawer.taskBarMissing")}</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {DEAL_TASK_PRESETS.map((preset) => {
              const loadingThis = busyAction === `preset:${preset.key}`;
              return (
                <button
                  key={preset.key}
                  type="button"
                  disabled={isBusy}
                  onClick={() => onSelectPreset(preset.key)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-neutral-50/80 px-2.5 text-[12px] font-medium text-neutral-700 transition-colors hover:border-neutral-900 hover:bg-neutral-900 hover:text-white disabled:opacity-50"
                >
                  {loadingThis ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  <span>{presetLabel(preset.key)}</span>
                </button>
              );
            })}

            <button
              type="button"
              disabled={isBusy}
              onClick={onOpenCustomTask}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 disabled:opacity-50"
            >
              <span>{t("crm.drawer.taskBarCustom")}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#cf0234] ring-4 ring-[#cf0234]/12" />
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="max-w-[260px] truncate text-[12.5px] font-medium text-neutral-900">
                {state.task.title}
              </span>
              {nowMs !== null ? (
                <span className="text-[11.5px] tabular-nums text-[#cf0234]/80">
                  {localizedOverdueDelta(state.task.dueAt, nowMs)}
                </span>
              ) : null}
              {state.extraOverdueCount > 0 ? (
                <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-neutral-600">
                  +{state.extraOverdueCount}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onCompleteTask(state.task)}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-neutral-900 px-2.5 text-[12px] font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50"
            >
              {busyAction === "complete" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Check className="h-3 w-3" />
              )}
              <span>{t("crm.drawer.completeTask")}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => onRescheduleTomorrow(state.task)}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-50"
            >
              {busyAction === "reschedule" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : null}
              <span>{t("crm.drawer.taskBarTomorrow")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
