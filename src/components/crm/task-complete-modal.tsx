"use client";

import { CheckCircle2, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch, presetDueDate, taskTypeLabel, toLocalDateTimeInput } from "@/components/crm/crm-api";
import {
  CRM_TASK_TYPES,
  type CrmTask,
  type CrmTaskType,
  type CrmTeamMember,
} from "@/lib/crm/phase3-types";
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
  const [nextTitle, setNextTitle] = useState(() => t("crm.tasks.nextStepDefaultTitle"));
  const [nextDueLocal, setNextDueLocal] = useState(() =>
    toLocalDateTimeInput(presetDueDate("tomorrow10")),
  );
  const [nextAssigneeId, setNextAssigneeId] = useState(task.assigneeId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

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
    if (scheduleNext && !nextTitle.trim()) {
      setError(t("crm.tasks.errNextTitleRequired"));
      return;
    }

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
          title: nextTitle.trim(),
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
    <div className="fixed inset-0 z-[95] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative w-full max-w-[480px] rounded-2xl border border-zinc-200 bg-white p-5 text-zinc-950 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
              <span className="text-[12px] font-semibold uppercase tracking-wider">
                {t("crm.tasks.completeHeader")}
              </span>
            </div>
            <h3 className="mt-1 truncate text-[16px] font-semibold text-zinc-950">
              <span>{task.title}</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">
              <span>{t("crm.tasks.resultLabel")}</span>
            </label>
            <textarea
              value={resultNote}
              rows={2}
              onChange={(e) => setResultNote(e.target.value)}
              placeholder={t("crm.tasks.resultPlaceholder")}
              className="mt-1 w-full resize-none rounded-xl border border-zinc-200 px-3 py-2 text-[13px] outline-none"
              autoFocus
            />
          </div>

          <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/60 p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-zinc-900">
                {t("crm.tasks.scheduleNextStep")}
              </span>
              <input
                type="checkbox"
                checked={scheduleNext}
                onChange={(e) => setScheduleNext(e.target.checked)}
                className="h-4 w-4 accent-[#cf0234]"
              />
            </label>

            {scheduleNext ? (
              <div className="mt-3 space-y-2.5">
                <div className="grid grid-cols-[140px_1fr] gap-2">
                  <select
                    value={nextType}
                    onChange={(e) => setNextType(e.target.value as CrmTaskType)}
                    className="h-9 rounded-lg border border-zinc-200 bg-white px-2 text-[12.5px] outline-none"
                  >
                    {CRM_TASK_TYPES.map((taskTypeItem) => (
                      <option key={taskTypeItem} value={taskTypeItem}>
                        {taskTypeLabel(taskTypeItem, locale)}
                      </option>
                    ))}
                  </select>
                  <input
                    value={nextTitle}
                    onChange={(e) => setNextTitle(e.target.value)}
                    placeholder={t("crm.tasks.nextStepPlaceholder")}
                    className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["2h", t("crm.tasks.preset2h")],
                      ["tomorrow10", t("crm.tasks.presetTomorrow10")],
                      ["3d", t("crm.tasks.preset3d")],
                    ] as const
                  ).map(([preset, label]) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setNextDueLocal(toLocalDateTimeInput(presetDueDate(preset)))}
                      className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 hover:border-zinc-300"
                    >
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="datetime-local"
                    value={nextDueLocal}
                    onChange={(e) => setNextDueLocal(e.target.value)}
                    className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                  />
                  {teamMembers.length > 1 ? (
                    <select
                      value={nextAssigneeId}
                      onChange={(e) => setNextAssigneeId(e.target.value)}
                      className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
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

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-700"
            >
              <span>{t("common.cancel")}</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{t("crm.tasks.completeButton")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
