"use client";

import { Check, CheckCircle2, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { crmFetch, presetDueDate, taskTypeLabel, toLocalDateTimeInput } from "@/components/crm/crm-api";
import {
  CRM_TASK_TYPES,
  type CrmTask,
  type CrmTaskType,
  type CrmTeamMember,
} from "@/lib/crm/phase3-types";
import { getDefaultTaskTitleForType, resolveTaskTitle } from "@/lib/crm/task-helpers";
import { useI18n } from "@/lib/i18n/locale-provider";

type TaskCompleteModalProps = {
  task: CrmTask;
  teamMembers: CrmTeamMember[];
  onClose: () => void;
  onCompleted: (result: { task: CrmTask; nextTask: CrmTask | null; nextTaskAt: string | null }) => void;
};

export function TaskCompleteModal({
  task,
  teamMembers,
  onClose,
  onCompleted,
}: TaskCompleteModalProps) {
  const { locale, t } = useI18n();
  const [resultNote, setResultNote] = useState("");
  const [scheduleNext, setScheduleNext] = useState(true);
  const [nextType, setNextType] = useState<CrmTaskType>("follow_up");
  const [nextTitle, setNextTitle] = useState("");
  const [nextDueLocal, setNextDueLocal] = useState(() =>
    toLocalDateTimeInput(presetDueDate("tomorrow10")),
  );
  const [activePreset, setActivePreset] = useState<"2h" | "tomorrow10" | "3d" | null>("tomorrow10");
  const [dueFlash, setDueFlash] = useState(false);
  const dueFlashTimerRef = useRef<number | null>(null);
  const [nextAssigneeId, setNextAssigneeId] = useState(task.assigneeId ?? "");

  useEffect(() => {
    return () => {
      if (dueFlashTimerRef.current !== null) {
        window.clearTimeout(dueFlashTimerRef.current);
      }
    };
  }, []);

  function applyNextDuePreset(preset: "2h" | "tomorrow10" | "3d") {
    setNextDueLocal(toLocalDateTimeInput(presetDueDate(preset)));
    setActivePreset(preset);
    if (dueFlashTimerRef.current !== null) {
      window.clearTimeout(dueFlashTimerRef.current);
    }
    setDueFlash(true);
    dueFlashTimerRef.current = window.setTimeout(() => {
      setDueFlash(false);
      dueFlashTimerRef.current = null;
    }, 400);
  }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const defaultNextTitle = useMemo(() => {
    switch (nextType) {
      case "call":
        return t("crm.tasks.defaultTitleCall");
      case "meeting":
        return t("crm.tasks.defaultTitleMeeting");
      case "proposal":
        return t("crm.tasks.defaultTitleProposal");
      case "follow_up":
        return t("crm.tasks.defaultTitleFollowUp");
      case "other":
        return t("crm.tasks.defaultTitleOther");
      default:
        return getDefaultTaskTitleForType(nextType, locale);
    }
  }, [nextType, locale, t]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError("");

    const nextAssignee = teamMembers.find((m) => m.userId === nextAssigneeId) ?? null;

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        resultNote: resultNote.trim() || null,
      };
      if (scheduleNext) {
        const dueMs = Date.parse(nextDueLocal);
        if (!Number.isFinite(dueMs)) {
          setError(t("crm.tasks.errDueInvalid"));
          setSaving(false);
          return;
        }
        payload.nextTask = {
          type: nextType,
          title: resolveTaskTitle(nextTitle, nextType, defaultNextTitle, locale),
          dueAt: new Date(dueMs).toISOString(),
          assigneeId: nextAssignee?.userId ?? null,
          assigneeName: nextAssignee?.name ?? null,
        };
      }

      const res = await crmFetch<{
        task: CrmTask;
        nextTask: CrmTask | null;
        nextTaskAt: string | null;
      }>(`/api/crm/tasks/${task.id}/complete`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onCompleted(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.tasks.errComplete"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 font-sans [&_h2]:font-sans [&_h3]:font-sans [&_h4]:font-sans">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative w-full max-w-[480px] rounded-2xl border border-neutral-200 bg-[#ffffff] p-5 text-neutral-950 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-emerald-600">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.06em]">
                {t("crm.tasks.completeHeader")}
              </span>
            </div>
            <h3 className="mt-1 truncate font-sans text-[16px] font-semibold tracking-[-0.015em] text-neutral-950">
              <span>{task.title}</span>
            </h3>
          </div>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={onClose}
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">
              <span>{t("crm.tasks.resultLabel")}</span>
            </label>
            <textarea
              value={resultNote}
              rows={2}
              onChange={(e) => setResultNote(e.target.value)}
              placeholder={t("crm.tasks.resultPlaceholder")}
              className="mt-1.5 w-full resize-none rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 py-2.5 text-[13px] text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/5"
              autoFocus
            />
          </div>

          <div className="rounded-2xl border border-neutral-200/80 bg-neutral-50/50 p-4">
            <label className="flex w-full cursor-pointer select-none items-center justify-between gap-3">
              <span className="text-[13px] font-semibold text-neutral-900">
                {t("crm.tasks.scheduleNextStep")}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={scheduleNext}
                onClick={() => setScheduleNext((prev) => !prev)}
                style={{ backgroundColor: scheduleNext ? "#171717" : "#d4d4d4" }}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/20 focus-visible:ring-offset-1 ${
                  scheduleNext ? "bg-[#171717]" : "bg-[#d4d4d4]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-4 w-4 rounded-full bg-[#ffffff] shadow-sm ring-1 ring-black/5 transition-transform duration-150 ${
                    scheduleNext ? "translate-x-[18px]" : "translate-x-[2px]"
                  }`}
                />
              </button>
            </label>

            {scheduleNext ? (
              <div className="mt-3.5 space-y-3 border-t border-neutral-200/70 pt-3.5">
                <div className="flex items-center gap-2">
                  <select
                    value={nextType}
                    onChange={(e) => setNextType(e.target.value as CrmTaskType)}
                    className="h-9 w-[150px] shrink-0 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                  >
                    {CRM_TASK_TYPES.map((taskTypeItem) => (
                      <option key={taskTypeItem} value={taskTypeItem}>
                        {taskTypeLabel(taskTypeItem, locale)}
                      </option>
                    ))}
                  </select>
                  <div className="relative min-w-0 flex-1">
                    <input
                      value={nextTitle}
                      onChange={(e) => setNextTitle(e.target.value)}
                      placeholder={defaultNextTitle}
                      className="h-9 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 pr-24 text-[13px] text-neutral-950 outline-none placeholder:text-neutral-500 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                    />
                    {!nextTitle.trim() ? (
                      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">
                        {t("crm.tasks.defaultTitleBadge")}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["2h", t("crm.tasks.preset2h")],
                      ["tomorrow10", t("crm.tasks.presetTomorrow10")],
                      ["3d", t("crm.tasks.preset3d")],
                    ] as const
                  ).map(([preset, label]) => {
                    const isActive = activePreset === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => applyNextDuePreset(preset)}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] transition-all duration-150 active:scale-[0.96] ${
                          isActive
                            ? "border-[#171717] bg-neutral-100/80 font-medium text-neutral-950"
                            : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:text-neutral-900"
                        }`}
                      >
                        {isActive ? (
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#171717]"
                          />
                        ) : null}
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  className={`grid grid-cols-1 gap-2 ${
                    teamMembers.length > 1 ? "sm:grid-cols-2" : ""
                  }`}
                >
                  <input
                    type="datetime-local"
                    value={nextDueLocal}
                    onChange={(e) => {
                      setNextDueLocal(e.target.value);
                      setActivePreset(null);
                    }}
                    className={`h-9 w-full rounded-lg border px-2.5 text-[12.5px] tabular-nums text-neutral-900 outline-none transition-all duration-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5 ${
                      dueFlash
                        ? "border-neutral-400 bg-neutral-50 ring-2 ring-neutral-900/12"
                        : "border-neutral-200 bg-[#ffffff]"
                    }`}
                  />
                  {teamMembers.length > 1 ? (
                    <select
                      value={nextAssigneeId}
                      onChange={(e) => setNextAssigneeId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                    >
                      <option value="">{t("crm.tasks.noAssignee")}</option>
                      {teamMembers.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}

          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
            >
              <span>{t("common.cancel")}</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{t("crm.tasks.completeButton")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
