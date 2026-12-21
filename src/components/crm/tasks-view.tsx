"use client";

import {
  Briefcase,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  ListChecks,
  Loader2,
  Phone,
  Plus,
  Repeat,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  crmFetch,
  formatMoney,
  formatTaskDueShort,
  presetDueDate,
  taskTypeLabel,
  toLocalDateTimeInput,
} from "@/components/crm/crm-api";
import { TaskCompleteModal } from "@/components/crm/task-complete-modal";
import {
  CRM_TASK_TYPES,
  type CrmTask,
  type CrmTaskBucket,
  type CrmTaskCounts,
  type CrmTaskType,
  type CrmTasksPageResult,
  type CrmTeamMember,
} from "@/lib/crm/phase3-types";
import { getIntlLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

const BUCKETS: Array<{ id: CrmTaskBucket; key?: keyof CrmTaskCounts }> = [
  { id: "overdue", key: "overdue" },
  { id: "today", key: "today" },
  { id: "tomorrow", key: "tomorrow" },
  { id: "week", key: "week" },
  { id: "all", key: "allOpen" },
  { id: "completed" },
];

type TasksViewProps = {
  teamMembers: CrmTeamMember[];
  onOpenDeal: (dealId: string) => void;
  onCountsChanged?: (counts: CrmTaskCounts) => void;
};

function toDayIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function TasksView({
  teamMembers,
  onOpenDeal,
  onCountsChanged,
}: TasksViewProps) {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<"list" | "day">("list");

  const bucketLabel = (id: CrmTaskBucket): string => {
    switch (id) {
      case "overdue":
        return t("crm.tasks.overdue");
      case "today":
        return t("crm.tasks.today");
      case "tomorrow":
        return t("crm.tasks.tomorrow");
      case "week":
        return t("crm.tasks.week");
      case "all":
        return t("crm.tasks.allOpen");
      case "completed":
        return t("crm.tasks.completed");
    }
  };
  const [bucket, setBucket] = useState<CrmTaskBucket>("today");
  const [dayDate, setDayDate] = useState(() => toDayIso(new Date()));
  const [assigneeId, setAssigneeId] = useState("");
  const [taskType, setTaskType] = useState("");

  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [counts, setCounts] = useState<CrmTaskCounts>({
    overdue: 0,
    today: 0,
    tomorrow: 0,
    week: 0,
    allOpen: 0,
  });
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [completeTarget, setCompleteTarget] = useState<CrmTask | null>(null);
  const [newTaskOpen, setNewTaskOpen] = useState(false);

  const buildUrl = useCallback(
    (offset: number) => {
      const params = new URLSearchParams();
      if (mode === "day") {
        params.set("date", dayDate);
      } else {
        params.set("bucket", bucket);
      }
      if (assigneeId) params.set("assigneeId", assigneeId);
      if (taskType) params.set("type", taskType);
      params.set("limit", "60");
      params.set("offset", String(offset));
      return `/api/crm/tasks?${params.toString()}`;
    },
    [mode, dayDate, bucket, assigneeId, taskType],
  );

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<CrmTasksPageResult>(buildUrl(0), { signal: controller.signal })
      .then((res) => {
        setTasks(res.tasks);
        setCounts(res.counts);
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setNowMs(Date.now());
        setError("");
        setLoading(false);
        onCountsChanged?.(res.counts);
      })
      .catch((err) => {
        if ((err as { name?: string }).name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.errors.loadTasks"));
        setLoading(false);
      });
    return () => controller.abort();
  }, [buildUrl, refreshNonce, onCountsChanged, t]);

  async function loadMore() {
    if (nextOffset === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await crmFetch<CrmTasksPageResult>(buildUrl(nextOffset));
      setTasks((prev) => [...prev, ...res.tasks]);
      setHasMore(res.hasMore);
      setNextOffset(res.nextOffset);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.errors.loadTasks"));
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleDelete(taskId: string) {
    const prev = tasks;
    setTasks((curr) => curr.filter((tItem) => tItem.id !== taskId));
    try {
      await crmFetch(`/api/crm/tasks/${taskId}`, { method: "DELETE" });
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setTasks(prev);
      setError(err instanceof Error ? err.message : t("crm.tasks.errDelete"));
    }
  }

  function shiftDay(delta: number) {
    const [y, m, d] = dayDate.split("-").map(Number);
    const next = new Date(y!, m! - 1, d!);
    next.setDate(next.getDate() + delta);
    setDayDate(toDayIso(next));
  }

  return (
    <div className="mt-5">
      {/* Панель управления Задачами */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNewTaskOpen(true)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#cf0234] px-3.5 text-[13px] font-medium text-white hover:bg-[#b5022d]"
          >
            <Plus className="h-4 w-4" />
            <span>{t("crm.tasks.newTask")}</span>
          </button>

          {teamMembers.length > 1 ? (
            <select
              aria-label={t("crm.tasks.assigneeFilter")}
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
            >
              <option value="">{t("crm.filters.allManagers")}</option>
              <option value="unassigned">{t("crm.deals.unassigned")}</option>
              {teamMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : null}

          <select
            aria-label={t("crm.tasks.typeFilter")}
            value={taskType}
            onChange={(e) => setTaskType(e.target.value)}
            className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
          >
            <option value="">{t("crm.tasks.allTypes")}</option>
            {CRM_TASK_TYPES.map((type) => (
              <option key={type} value={type}>
                {taskTypeLabel(type, locale)}
              </option>
            ))}
          </select>
        </div>

        <div className="inline-flex rounded-xl bg-zinc-100 p-0.5 text-[13px]">
          {(
            [
              ["list", t("crm.tasks.modeList")],
              ["day", t("crm.tasks.modeDay")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`rounded-[10px] px-3 py-1.5 transition-colors ${
                mode === id
                  ? "bg-white font-medium text-zinc-950 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Сегменты по срокам (Список) или Календарь дня */}
      {mode === "list" ? (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {BUCKETS.map((item) => {
            const count = item.key ? counts[item.key] : null;
            const active = bucket === item.id;
            const isOverdue = item.id === "overdue";

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setBucket(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? isOverdue
                      ? "border-[#cf0234] bg-[#cf0234] text-white"
                      : "border-zinc-900 bg-zinc-900 text-white"
                    : isOverdue && (count ?? 0) > 0
                      ? "border-rose-200 bg-rose-50 text-[#cf0234] hover:bg-rose-100"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
                }`}
              >
                <span>{bucketLabel(item.id)}</span>
                {count !== null && count > 0 ? (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[11px] ${
                      active ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-700"
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200/80 bg-white px-4 py-2.5">
          <button
            type="button"
            onClick={() => shiftDay(-1)}
            className="grid h-8 w-8 place-items-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setDayDate(toDayIso(new Date()))}
            className="h-8 rounded-lg border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-800 hover:bg-zinc-50"
          >
            <span>{t("crm.tasks.today")}</span>
          </button>
          <button
            type="button"
            onClick={() => shiftDay(1)}
            className="grid h-8 w-8 place-items-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <input
            type="date"
            value={dayDate}
            onChange={(e) => e.target.value && setDayDate(e.target.value)}
            className="ml-auto h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
          />
        </div>
      )}

      {error ? <p className="mt-4 text-sm text-[#cf0234]">{error}</p> : null}

      {loading && tasks.length === 0 ? (
        <div className="mt-8 flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      ) : null}

      {!loading && tasks.length === 0 ? (
        <div className="mt-5 rounded-2xl border border-dashed border-zinc-200 bg-white px-6 py-16 text-center">
          <ListChecks className="mx-auto h-5 w-5 text-zinc-400" />
          <p className="mt-3 text-sm text-zinc-500">
            <span>
              {mode === "day" ? t("crm.tasks.emptyDay") : t("crm.tasks.empty")}
            </span>
          </p>
        </div>
      ) : null}

      {tasks.length > 0 ? (
        <div className="mt-4 space-y-2">
          {tasks.map((task) => {
            const isCompleted = Boolean(task.completedAt);
            const isOverdue =
              !isCompleted && nowMs !== null && Date.parse(task.dueAt) < nowMs;

            return (
              <div
                key={task.id}
                className={`group flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3 transition-colors ${
                  isOverdue ? "border-rose-200/90" : "border-zinc-200/80"
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <button
                    type="button"
                    disabled={isCompleted}
                    aria-label={t("crm.tasks.completeTitle")}
                    onClick={() => setCompleteTarget(task)}
                    className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors ${
                      isCompleted
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : isOverdue
                          ? "border-[#cf0234] hover:bg-rose-50"
                          : "border-zinc-300 hover:border-zinc-500"
                    }`}
                  >
                    {isCompleted ? <Check className="h-3 w-3" /> : null}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                        <TaskTypeIcon type={task.type} />
                        <span>{taskTypeLabel(task.type, locale)}</span>
                      </span>
                      <p
                        className={`text-[14px] font-medium ${
                          isCompleted ? "text-zinc-400 line-through" : "text-zinc-950"
                        }`}
                      >
                        <span>{task.title}</span>
                      </p>
                    </div>

                    {task.resultNote ? (
                      <p className="mt-1 text-[12.5px] text-zinc-500">
                        <span>{t("crm.tasks.resultPrefix", { note: task.resultNote })}</span>
                      </p>
                    ) : null}

                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[12px] text-zinc-500">
                      {task.dealId && task.dealTitle ? (
                        <button
                          type="button"
                          onClick={() => onOpenDeal(task.dealId!)}
                          className="inline-flex items-center gap-1 font-medium text-zinc-800 hover:text-[#cf0234]"
                        >
                          <Briefcase className="h-3 w-3 text-zinc-400" />
                          <span>{task.dealTitle}</span>
                          {task.dealAmount && task.dealAmount > 0 ? (
                            <span className="text-zinc-400">
                              · {formatMoney(task.dealAmount, task.dealCurrency ?? "USD")}
                            </span>
                          ) : null}
                        </button>
                      ) : null}
                      {task.contactName ? (
                        <span>
                          {task.contactName}
                          {task.contactPhone ? ` (${task.contactPhone})` : ""}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  {task.assigneeName ? (
                    <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11.5px] font-medium text-zinc-700">
                      {task.assigneeName}
                    </span>
                  ) : null}

                  <span
                    className={`inline-flex items-center gap-1 text-[12.5px] font-medium ${
                      isOverdue
                        ? "text-[#cf0234]"
                        : isCompleted
                          ? "text-zinc-400"
                          : "text-zinc-700"
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      {mode === "day"
                        ? new Date(task.dueAt).toLocaleTimeString(getIntlLocale(locale), {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : formatTaskDueShort(task.dueAt, nowMs, locale)}
                    </span>
                  </span>

                  <button
                    type="button"
                    aria-label={t("common.delete")}
                    onClick={() => void handleDelete(task.id)}
                    className="text-zinc-300 opacity-0 transition-opacity hover:text-[#cf0234] group-hover:opacity-100"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {hasMore && nextOffset !== null ? (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50"
          >
            {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{loadingMore ? t("common.loading") : t("crm.deals.loadMore")}</span>
          </button>
        </div>
      ) : null}

      {completeTarget ? (
        <TaskCompleteModal
          task={completeTarget}
          teamMembers={teamMembers}
          onClose={() => setCompleteTarget(null)}
          onCompleted={() => {
            setCompleteTarget(null);
            setRefreshNonce((n) => n + 1);
          }}
        />
      ) : null}

      {newTaskOpen ? (
        <NewTaskModal
          teamMembers={teamMembers}
          onClose={() => setNewTaskOpen(false)}
          onCreated={() => {
            setNewTaskOpen(false);
            setRefreshNonce((n) => n + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function TaskTypeIcon({ type }: { type: CrmTaskType }) {
  switch (type) {
    case "call":
      return <Phone className="h-3 w-3" />;
    case "meeting":
      return <Users className="h-3 w-3" />;
    case "proposal":
      return <FileText className="h-3 w-3" />;
    case "follow_up":
      return <Repeat className="h-3 w-3" />;
    default:
      return <Calendar className="h-3 w-3" />;
  }
}

function NewTaskModal({
  teamMembers,
  onClose,
  onCreated,
}: {
  teamMembers: CrmTeamMember[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const { locale, t } = useI18n();
  const [type, setType] = useState<CrmTaskType>("call");
  const [title, setTitle] = useState("");
  const [dueLocal, setDueLocal] = useState(() =>
    toLocalDateTimeInput(presetDueDate("2h")),
  );
  const [assigneeId, setAssigneeId] = useState(teamMembers[0]?.userId ?? "");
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
    if (!title.trim()) {
      setError(t("crm.tasks.errTitleRequired"));
      return;
    }
    const dueMs = Date.parse(dueLocal);
    if (!Number.isFinite(dueMs)) {
      setError(t("crm.tasks.errDueInvalid"));
      return;
    }

    setSaving(true);
    setError("");
    const assignee = teamMembers.find((m) => m.userId === assigneeId) ?? null;
    try {
      await crmFetch<{ task: CrmTask }>("/api/crm/tasks", {
        method: "POST",
        body: JSON.stringify({
          type,
          title: title.trim(),
          dueAt: new Date(dueMs).toISOString(),
          assigneeId: assignee?.userId ?? null,
          assigneeName: assignee?.name ?? null,
        }),
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.tasks.errCreate"));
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

      <div className="studio-ink relative w-full max-w-[460px] rounded-2xl border border-zinc-200 bg-white p-5 text-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-[17px] font-semibold">
            <span>{t("crm.tasks.createTitle")}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <select
              value={type}
              onChange={(e) => setType(e.target.value as CrmTaskType)}
              className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
            >
              {CRM_TASK_TYPES.map((taskTypeItem) => (
                <option key={taskTypeItem} value={taskTypeItem}>
                  {taskTypeLabel(taskTypeItem, locale)}
                </option>
              ))}
            </select>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("crm.tasks.taskTitlePlaceholder")}
              className="h-9 rounded-xl border border-zinc-200 px-3 text-[13.5px] outline-none"
              autoFocus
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
                onClick={() => setDueLocal(toLocalDateTimeInput(presetDueDate(preset)))}
                className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 hover:border-zinc-300"
              >
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="datetime-local"
              value={dueLocal}
              onChange={(e) => setDueLocal(e.target.value)}
              className="h-9 rounded-xl border border-zinc-200 px-3 text-[12.5px] outline-none"
            />
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
            >
              <option value="">{t("crm.tasks.noAssignee")}</option>
              {teamMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}

          <div className="flex justify-end gap-2 pt-1">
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
              <span>{t("common.create")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
