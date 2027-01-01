"use client";

import {
  AlertCircle,
  ArrowUpRight,
  Briefcase,
  Calendar,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  List,
  ListChecks,
  Loader2,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Repeat,
  Search,
  Tag,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  crmFetch,
  formatMoney,
  formatTaskDueShort,
  taskTypeLabel,
  toLocalDateTimeInput,
} from "@/components/crm/crm-api";
import { TaskCompleteModal } from "@/components/crm/task-complete-modal";
import { toast } from "@/components/ui/toaster";
import {
  CRM_TASK_TYPES,
  type CrmTask,
  type CrmTaskBucket,
  type CrmTaskCounts,
  type CrmTaskType,
  type CrmTasksPageResult,
  type CrmTeamMember,
} from "@/lib/crm/phase3-types";
import {
  filterDealsForTaskPicker,
  formatAssigneeDisplayName,
  getDefaultTaskTitleForType,
  groupDayTasks,
  groupOpenTasksByDue,
  matchesTaskSearch,
  presetDueDateExtended,
  resolveTaskTitle,
  type CrmDealPickerItem,
  type CrmExtendedDuePreset,
} from "@/lib/crm/task-helpers";
import { getIntlLocale, localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

const OPEN_HORIZON_BUCKETS: Array<{ id: CrmTaskBucket; key: keyof CrmTaskCounts }> = [
  { id: "all", key: "allOpen" },
  { id: "today", key: "today" },
  { id: "tomorrow", key: "tomorrow" },
  { id: "week", key: "week" },
];

const DUE_PRESETS: CrmExtendedDuePreset[] = ["2h", "today18", "tomorrow10", "3d"];

type TasksViewProps = {
  teamMembers: CrmTeamMember[];
  refreshNonce?: number;
  onOpenDeal: (dealId: string) => void;
  onCountsChanged?: (counts: CrmTaskCounts) => void;
  onTasksMutated?: () => void;
};

function toDayIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isSameLocalDay(iso: string, baseMs: number): boolean {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  return toDayIso(new Date(ts)) === toDayIso(new Date(baseMs));
}

function taskTypeTone(type: CrmTaskType): string {
  switch (type) {
    case "call":
      return "bg-sky-50 text-sky-600 ring-1 ring-sky-200/60";
    case "meeting":
      return "bg-violet-50 text-violet-600 ring-1 ring-violet-200/60";
    case "proposal":
      return "bg-amber-50 text-amber-600 ring-1 ring-amber-200/60";
    case "follow_up":
      return "bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/60";
    default:
      return "bg-neutral-100 text-neutral-600 ring-1 ring-neutral-200/80";
  }
}

function TaskTypeIcon({ type, className = "h-3 w-3" }: { type: CrmTaskType; className?: string }) {
  switch (type) {
    case "call":
      return <Phone className={className} strokeWidth={1.9} aria-hidden="true" />;
    case "meeting":
      return <Calendar className={className} strokeWidth={1.9} aria-hidden="true" />;
    case "proposal":
      return <FileText className={className} strokeWidth={1.9} aria-hidden="true" />;
    case "follow_up":
      return <Repeat className={className} strokeWidth={1.9} aria-hidden="true" />;
    default:
      return <MessageSquare className={className} strokeWidth={1.9} aria-hidden="true" />;
  }
}

export function TasksView({
  teamMembers,
  refreshNonce = 0,
  onOpenDeal,
  onCountsChanged,
  onTasksMutated,
}: TasksViewProps) {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<"list" | "day">("list");
  const [bucket, setBucket] = useState<CrmTaskBucket>("all");
  const [dayDate, setDayDate] = useState(() => toDayIso(new Date()));
  const [assigneeId, setAssigneeId] = useState("");
  const [taskType, setTaskType] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [dayOverdueTasks, setDayOverdueTasks] = useState<CrmTask[]>([]);
  const [counts, setCounts] = useState<CrmTaskCounts>({
    overdue: 0,
    today: 0,
    tomorrow: 0,
    week: 0,
    allOpen: 0,
    completed: 0,
  });
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [localRefreshNonce, setLocalRefreshNonce] = useState(0);

  const [completeTarget, setCompleteTarget] = useState<CrmTask | null>(null);
  const [editorState, setEditorState] = useState<{ open: boolean; task: CrmTask | null }>({
    open: false,
    task: null,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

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

  const presetLabel = useCallback(
    (preset: CrmExtendedDuePreset): string => {
      switch (preset) {
        case "2h":
          return t("crm.tasks.preset2h");
        case "today18":
          return t("crm.tasks.presetToday18");
        case "tomorrow10":
          return t("crm.tasks.presetTomorrow10");
        case "3d":
          return t("crm.tasks.preset3d");
      }
    },
    [t],
  );

  const buildUrl = useCallback(
    (offset: number, overrideBucket?: CrmTaskBucket, customLimit = 60) => {
      const params = new URLSearchParams();
      if (overrideBucket) {
        params.set("bucket", overrideBucket);
      } else if (mode === "day") {
        params.set("date", dayDate);
      } else {
        params.set("bucket", bucket);
      }
      if (assigneeId) params.set("assigneeId", assigneeId);
      if (taskType) params.set("type", taskType);
      if (debouncedQuery) params.set("q", debouncedQuery);
      params.set("limit", String(customLimit));
      params.set("offset", String(offset));
      return `/api/crm/tasks?${params.toString()}`;
    },
    [mode, dayDate, bucket, assigneeId, taskType, debouncedQuery],
  );

  const todayIso = toDayIso(new Date(nowMs));
  const combinedRefresh = refreshNonce + localRefreshNonce;

  useEffect(() => {
    const controller = new AbortController();
    const shouldFetchOverdue = mode === "day" && dayDate === toDayIso(new Date());

    const mainPromise = crmFetch<CrmTasksPageResult>(buildUrl(0), { signal: controller.signal });
    const overduePromise = shouldFetchOverdue
      ? crmFetch<CrmTasksPageResult>(buildUrl(0, "overdue", 50), { signal: controller.signal }).catch(
          () => null,
        )
      : Promise.resolve(null);

    void Promise.all([mainPromise, overduePromise])
      .then(([res, overdueRes]) => {
        setTasks(res.tasks);
        setDayOverdueTasks(overdueRes ? overdueRes.tasks : []);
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
  }, [buildUrl, mode, dayDate, combinedRefresh, onCountsChanged, t]);

  const visibleTasks = useMemo(
    () => (searchInput.trim() ? tasks.filter((item) => matchesTaskSearch(item, searchInput)) : tasks),
    [tasks, searchInput],
  );

  const visibleOverdueTasks = useMemo(
    () =>
      searchInput.trim()
        ? dayOverdueTasks.filter((item) => matchesTaskSearch(item, searchInput))
        : dayOverdueTasks,
    [dayOverdueTasks, searchInput],
  );

  const groupedDay = useMemo(
    () => groupDayTasks(visibleTasks, visibleOverdueTasks, dayDate, nowMs),
    [visibleTasks, visibleOverdueTasks, dayDate, nowMs],
  );

  const groupedOpen = useMemo(
    () => groupOpenTasksByDue(visibleTasks, nowMs),
    [visibleTasks, nowMs],
  );

  const dayTotalCount =
    groupedDay.overdue.length +
    groupedDay.morning.length +
    groupedDay.afternoon.length +
    groupedDay.evening.length;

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
    const prevTasks = tasks;
    const prevOverdue = dayOverdueTasks;
    setTasks((curr) => curr.filter((item) => item.id !== taskId));
    setDayOverdueTasks((curr) => curr.filter((item) => item.id !== taskId));
    try {
      await crmFetch(`/api/crm/tasks/${taskId}`, { method: "DELETE" });
      setLocalRefreshNonce((n) => n + 1);
      onTasksMutated?.();
    } catch (err) {
      setTasks(prevTasks);
      setDayOverdueTasks(prevOverdue);
      setError(err instanceof Error ? err.message : t("crm.tasks.errDelete"));
    }
  }

  async function handleReschedule(taskId: string, preset: CrmExtendedDuePreset) {
    const dueIso = presetDueDateExtended(preset).toISOString();
    try {
      await crmFetch(`/api/crm/tasks/${taskId}`, {
        method: "PATCH",
        body: JSON.stringify({ dueAt: dueIso }),
      });
      setLocalRefreshNonce((n) => n + 1);
      onTasksMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.tasks.errUpdate"));
    }
  }

  function shiftDay(delta: number) {
    const [y, m, d] = dayDate.split("-").map(Number);
    const next = new Date(y!, m! - 1, d!);
    next.setDate(next.getDate() + delta);
    setDayDate(toDayIso(next));
  }

  function resetFilters() {
    setSearchInput("");
    setDebouncedQuery("");
    setAssigneeId("");
    setTaskType("");
  }

  const hasActiveFilters = Boolean(searchInput.trim() || assigneeId || taskType);

  const formattedDayTitle = useMemo(() => {
    const [y, m, d] = dayDate.split("-").map(Number);
    if (!y || !m || !d) return dayDate;
    return new Date(y, m - 1, d).toLocaleDateString(getIntlLocale(locale), {
      weekday: "short",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }, [dayDate, locale]);

  const showEmptyState =
    !loading && (mode === "day" ? dayTotalCount === 0 : visibleTasks.length === 0);

  return (
    <div className="mt-4 font-sans [&_h2]:font-sans [&_h3]:font-sans [&_h4]:font-sans">
      {/* Единый премиальный тулбар раздела «Задачи» */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("crm.tasks.searchPlaceholder")}
            className="h-10 w-full rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-8 text-[13.5px] text-neutral-950 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
          />
          {searchInput ? (
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={() => {
                setSearchInput("");
                setDebouncedQuery("");
              }}
              className="absolute right-2.5 top-1/2 grid h-5 w-5 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </label>

        {teamMembers.length > 0 ? (
          <div className="relative inline-flex shrink-0 items-center">
            <Users
              className="pointer-events-none absolute left-3 h-4 w-4 text-neutral-400"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <select
              aria-label={t("crm.tasks.assigneeFilter")}
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="h-10 max-w-[190px] cursor-pointer rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-3 text-[13px] font-medium text-neutral-800 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
            >
              <option value="">{t("crm.filters.allManagers")}</option>
              <option value="unassigned">{t("crm.deals.unassigned")}</option>
              {teamMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {formatAssigneeDisplayName(m.name, teamMembers, m.userId).displayName ?? m.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="relative inline-flex shrink-0 items-center">
          <Tag
            className="pointer-events-none absolute left-3 h-4 w-4 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <select
            aria-label={t("crm.tasks.typeFilter")}
            value={taskType}
            onChange={(e) => setTaskType(e.target.value)}
            className="h-10 max-w-[175px] cursor-pointer rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-3 text-[13px] font-medium text-neutral-800 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
          >
            <option value="">{t("crm.tasks.allTypes")}</option>
            {CRM_TASK_TYPES.map((type) => (
              <option key={type} value={type}>
                {taskTypeLabel(type, locale)}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setEditorState({ open: true, task: null })}
          className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-neutral-900 px-3.5 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800"
        >
          <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          <span>{t("crm.tasks.newTask")}</span>
        </button>

        <span
          className="mx-0.5 hidden h-5 w-px shrink-0 bg-neutral-200/90 sm:block"
          aria-hidden="true"
        />

        {/* Премиальный segmented-переключатель Список | День */}
        <div
          role="group"
          aria-label={`${t("crm.tasks.modeList")} / ${t("crm.tasks.modeDay")}`}
          className="inline-flex h-10 shrink-0 items-center rounded-xl bg-neutral-100/90 p-1 ring-1 ring-inset ring-neutral-200/80"
        >
          {(
            [
              { id: "list", label: t("crm.tasks.modeList"), Icon: List },
              { id: "day", label: t("crm.tasks.modeDay"), Icon: CalendarDays },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                title={label}
                onClick={() => setMode(id)}
                className={`inline-flex h-full cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/15 ${
                  active
                    ? "bg-[#ffffff] font-medium text-neutral-950 ring-1 ring-neutral-950/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.06),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-neutral-500 hover:bg-[#ffffff]/60 hover:text-neutral-900"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    active ? "text-[#D91E48]" : "text-neutral-400"
                  }`}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3-зонная панель фильтров (Список) или панель выбора дня (День) */}
      {mode === "list" ? (
        <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
          {/* Зона 1: Горизонт открытых задач (segmented bar) */}
          <div
            role="group"
            aria-label={t("crm.tasks.allOpen")}
            className="inline-flex flex-wrap items-center rounded-xl border border-neutral-200/80 bg-neutral-100/80 p-1"
          >
            {OPEN_HORIZON_BUCKETS.map((item) => {
              const count = counts[item.key] ?? 0;
              const active = bucket === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBucket(item.id)}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[13px] transition-all ${
                    active
                      ? "bg-[#ffffff] font-medium text-neutral-950 shadow-xs ring-1 ring-neutral-900/5"
                      : "text-neutral-600 hover:text-neutral-900"
                  }`}
                >
                  <span>{bucketLabel(item.id)}</span>
                  <span
                    className={`text-[12px] tabular-nums ${
                      active ? "text-neutral-500" : "text-neutral-400"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <span className="hidden h-5 w-px bg-neutral-200 sm:block" aria-hidden="true" />

          {/* Зона 2: Вкладки «Выполненные» и «Просроченные» рядом в компактной строке */}
          <div className="flex flex-wrap items-center gap-2">
            {(() => {
              const completedCount = counts.completed ?? 0;
              const active = bucket === "completed";
              return (
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBucket("completed")}
                  className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3 text-[13px] font-medium transition-colors ${
                    active
                      ? "border-emerald-200 bg-emerald-50/90 text-emerald-800 shadow-xs"
                      : "border-neutral-200/80 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:text-neutral-900"
                  }`}
                >
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  <span>{bucketLabel("completed")}</span>
                  <span
                    className={`text-[12px] tabular-nums ${
                      active ? "text-emerald-700" : "text-neutral-400"
                    }`}
                  >
                    {completedCount}
                  </span>
                </button>
              );
            })()}

            {(() => {
              const overdueCount = counts.overdue ?? 0;
              const active = bucket === "overdue";
              const hasOverdue = overdueCount > 0;
              return (
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBucket("overdue")}
                  className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3 text-[13px] font-medium transition-colors ${
                    hasOverdue
                      ? active
                        ? "border-rose-300 bg-rose-600 text-[#ffffff]"
                        : "border-rose-200/80 bg-rose-50/70 text-rose-700 hover:bg-rose-50"
                      : active
                        ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                        : "border-neutral-200/80 bg-[#ffffff] text-neutral-400 hover:text-neutral-600"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      active
                        ? "bg-[#ffffff]"
                        : hasOverdue
                          ? "bg-rose-500"
                          : "bg-neutral-300"
                    }`}
                  />
                  <span>{bucketLabel("overdue")}</span>
                  <span
                    className={`text-[12px] tabular-nums ${
                      active
                        ? hasOverdue
                          ? "text-[#ffffff]/90"
                          : "text-[#ffffff]/80"
                        : hasOverdue
                          ? "text-rose-600"
                          : "text-neutral-400"
                    }`}
                  >
                    {overdueCount}
                  </span>
                </button>
              );
            })()}
          </div>
        </div>
      ) : (
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200/90 bg-[#ffffff] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Previous day"
              onClick={() => shiftDay(-1)}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-950"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setDayDate(todayIso)}
              className={`h-8 cursor-pointer rounded-lg border px-3 text-[12.5px] font-medium transition-colors ${
                dayDate === todayIso
                  ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                  : "border-neutral-200 bg-[#ffffff] text-neutral-800 hover:bg-neutral-50"
              }`}
            >
              <span>{t("crm.tasks.today")}</span>
            </button>
            <button
              type="button"
              aria-label="Next day"
              onClick={() => shiftDay(1)}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-950"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-2 text-[14px] font-semibold capitalize text-neutral-900">
              {formattedDayTitle}
            </span>
          </div>

          <input
            type="date"
            value={dayDate}
            onChange={(e) => e.target.value && setDayDate(e.target.value)}
            className="h-8 cursor-pointer rounded-lg border border-neutral-200/90 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-800 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400"
          />
        </div>
      )}

      {error ? (
        <div className="mt-3.5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] text-[#cf0234]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {loading && tasks.length === 0 ? (
        <div className="mt-8 flex items-center justify-center gap-2 py-10 text-sm text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      ) : null}

      {showEmptyState ? (
        <div className="mt-5 flex flex-col items-center justify-center rounded-2xl border border-neutral-200/80 bg-[#ffffff] px-6 py-16 text-center">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-neutral-100 text-neutral-500">
            <ListChecks className="h-6 w-6" strokeWidth={1.6} aria-hidden="true" />
          </div>
          <h3 className="mt-4 font-sans text-[15px] font-semibold tracking-[-0.01em] text-neutral-900">
            <span>
              {hasActiveFilters
                ? t("crm.tasks.emptySearch")
                : mode === "day"
                  ? t("crm.tasks.emptyDay")
                  : t("crm.tasks.empty")}
            </span>
          </h3>
          <p className="mt-1.5 max-w-[380px] text-[13px] text-neutral-500">
            <span>{t("crm.tasks.emptyHint")}</span>
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50"
              >
                <span>{t("crm.tasks.resetFilters")}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setEditorState({ open: true, task: null })}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-neutral-900 px-3.5 text-[13px] font-medium text-[#ffffff] hover:bg-neutral-800"
            >
              <Plus className="h-4 w-4" />
              <span>{t("crm.tasks.newTask")}</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Вид «Список»: для «Все открытые» — хронологические группы, для узких фильтров — плоский список */}
      {mode === "list" && visibleTasks.length > 0 ? (
        bucket === "all" ? (
          <div className="mt-5 space-y-5">
            {(
              [
                {
                  id: "overdue",
                  label: t("crm.tasks.overdue"),
                  items: groupedOpen.overdue,
                  dotClass: "bg-rose-500",
                  titleClass: "text-rose-700",
                },
                {
                  id: "today",
                  label: t("crm.tasks.today"),
                  items: groupedOpen.today,
                  dotClass: "bg-amber-500",
                  titleClass: "text-neutral-500",
                },
                {
                  id: "tomorrow",
                  label: t("crm.tasks.tomorrow"),
                  items: groupedOpen.tomorrow,
                  dotClass: "bg-neutral-400",
                  titleClass: "text-neutral-500",
                },
                {
                  id: "later",
                  label: t("crm.tasks.later"),
                  items: groupedOpen.later,
                  dotClass: "bg-neutral-400",
                  titleClass: "text-neutral-500",
                },
              ] as const
            )
              .filter((section) => section.items.length > 0)
              .map((section) => (
                <section key={section.id}>
                  <div className="mb-2 flex items-center gap-2 px-1">
                    <span className={`h-1.5 w-1.5 rounded-full ${section.dotClass}`} />
                    <h3
                      className={`font-sans text-[11px] font-semibold uppercase tracking-[0.06em] ${section.titleClass}`}
                    >
                      <span>{section.label}</span>
                    </h3>
                    <span className="text-[11px] font-medium tabular-nums text-neutral-400">
                      {section.items.length}
                    </span>
                  </div>
                  <div className="divide-y divide-neutral-100 rounded-2xl border border-neutral-200/80 bg-[#ffffff] shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                    {section.items.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        mode="list"
                        nowMs={nowMs}
                        teamMembers={teamMembers}
                        presetLabel={presetLabel}
                        onComplete={() => setCompleteTarget(task)}
                        onEdit={() => setEditorState({ open: true, task })}
                        onOpenDeal={onOpenDeal}
                        onReschedule={(preset) => void handleReschedule(task.id, preset)}
                        onDelete={() => void handleDelete(task.id)}
                      />
                    ))}
                  </div>
                </section>
              ))}
          </div>
        ) : (
          <div className="mt-4 divide-y divide-neutral-100 rounded-2xl border border-neutral-200/80 bg-[#ffffff] shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            {visibleTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                mode="list"
                nowMs={nowMs}
                teamMembers={teamMembers}
                presetLabel={presetLabel}
                onComplete={() => setCompleteTarget(task)}
                onEdit={() => setEditorState({ open: true, task })}
                onOpenDeal={onOpenDeal}
                onReschedule={(preset) => void handleReschedule(task.id, preset)}
                onDelete={() => void handleDelete(task.id)}
              />
            ))}
          </div>
        )
      ) : null}

      {/* Вид «День» с группировкой Просроченные / Утро / День / Вечер */}
      {mode === "day" && dayTotalCount > 0 ? (
        <div className="mt-5 space-y-5">
          {(
            [
              {
                id: "overdue",
                label: t("crm.tasks.overdue"),
                sub: "",
                items: groupedDay.overdue,
                dotClass: "bg-rose-500",
                titleClass: "text-rose-700",
              },
              {
                id: "morning",
                label: t("crm.tasks.dayMorning"),
                sub: "00:00 – 12:00",
                items: groupedDay.morning,
                dotClass: "bg-neutral-400",
                titleClass: "text-neutral-500",
              },
              {
                id: "afternoon",
                label: t("crm.tasks.dayAfternoon"),
                sub: "12:00 – 17:00",
                items: groupedDay.afternoon,
                dotClass: "bg-neutral-400",
                titleClass: "text-neutral-500",
              },
              {
                id: "evening",
                label: t("crm.tasks.dayEvening"),
                sub: "17:00 – 24:00",
                items: groupedDay.evening,
                dotClass: "bg-neutral-400",
                titleClass: "text-neutral-500",
              },
            ] as const
          )
            .filter((section) => section.items.length > 0)
            .map((section) => (
              <section key={section.id}>
                <div className="mb-2 flex items-center gap-2 px-1">
                  <span className={`h-1.5 w-1.5 rounded-full ${section.dotClass}`} />
                  <h3
                    className={`font-sans text-[11px] font-semibold uppercase tracking-[0.06em] ${section.titleClass}`}
                  >
                    {section.label}
                  </h3>
                  {section.sub ? (
                    <span className="text-[11px] tabular-nums text-neutral-400">
                      {section.sub}
                    </span>
                  ) : null}
                  <span className="text-[11px] font-medium tabular-nums text-neutral-400">
                    {section.items.length}
                  </span>
                </div>
                <div className="divide-y divide-neutral-100 rounded-2xl border border-neutral-200/80 bg-[#ffffff] shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {section.items.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      mode="day"
                      nowMs={nowMs}
                      teamMembers={teamMembers}
                      presetLabel={presetLabel}
                      onComplete={() => setCompleteTarget(task)}
                      onEdit={() => setEditorState({ open: true, task })}
                      onOpenDeal={onOpenDeal}
                      onReschedule={(preset) => void handleReschedule(task.id, preset)}
                      onDelete={() => void handleDelete(task.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
        </div>
      ) : null}

      {mode === "list" && hasMore && nextOffset !== null ? (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-neutral-200 bg-[#ffffff] px-4 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50"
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
            setLocalRefreshNonce((n) => n + 1);
            onTasksMutated?.();
          }}
        />
      ) : null}

      {editorState.open ? (
        <TaskEditorModal
          task={editorState.task}
          teamMembers={teamMembers}
          presetLabel={presetLabel}
          onClose={() => setEditorState({ open: false, task: null })}
          onSaved={(action, savedTask) => {
            setEditorState({ open: false, task: null });
            if (action === "created") {
              toast.success(t("crm.tasks.created"));
              if (mode === "list" && bucket !== "all") {
                setBucket("all");
              } else if (
                mode === "day" &&
                Number.isFinite(Date.parse(savedTask.dueAt)) &&
                toDayIso(new Date(savedTask.dueAt)) !== dayDate
              ) {
                setMode("list");
                setBucket("all");
              }
            }
            setLocalRefreshNonce((n) => n + 1);
            onTasksMutated?.();
          }}
        />
      ) : null}
    </div>
  );
}

function TaskRow({
  task,
  mode,
  nowMs,
  teamMembers,
  presetLabel,
  onComplete,
  onEdit,
  onOpenDeal,
  onReschedule,
  onDelete,
}: {
  task: CrmTask;
  mode: "list" | "day";
  nowMs: number;
  teamMembers: CrmTeamMember[];
  presetLabel: (preset: CrmExtendedDuePreset) => string;
  onComplete: () => void;
  onEdit: () => void;
  onOpenDeal: (dealId: string) => void;
  onReschedule: (preset: CrmExtendedDuePreset) => void;
  onDelete: () => void;
}) {
  const { locale, t } = useI18n();
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const rescheduleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!rescheduleOpen) return;
    function onClickOutside(event: MouseEvent) {
      if (rescheduleRef.current && !rescheduleRef.current.contains(event.target as Node)) {
        setRescheduleOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [rescheduleOpen]);

  const isCompleted = Boolean(task.completedAt);
  const dueMs = Date.parse(task.dueAt);
  const isOverdue = !isCompleted && Number.isFinite(dueMs) && dueMs < nowMs;
  const isDueToday = !isCompleted && !isOverdue && isSameLocalDay(task.dueAt, nowMs);
  const assignee = formatAssigneeDisplayName(task.assigneeName, teamMembers, task.assigneeId);

  const dueDisplay =
    mode === "day" && !isOverdue
      ? new Date(task.dueAt).toLocaleTimeString(getIntlLocale(locale), {
          hour: "2-digit",
          minute: "2-digit",
        })
      : formatTaskDueShort(task.dueAt, nowMs, locale);

  return (
    <div className="group flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-neutral-50/70">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          disabled={isCompleted}
          aria-label={t("crm.tasks.completeTitle")}
          onClick={onComplete}
          className={`grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-full border-[1.5px] transition-colors disabled:cursor-default ${
            isCompleted
              ? "border-emerald-600 bg-emerald-600 text-[#ffffff]"
              : isOverdue
                ? "border-rose-400 hover:border-emerald-500 hover:bg-emerald-50"
                : "border-neutral-300 hover:border-emerald-500 hover:bg-emerald-50"
          }`}
        >
          {isCompleted ? <Check className="h-3 w-3" strokeWidth={2.5} /> : null}
        </button>

        <span
          title={taskTypeLabel(task.type, locale)}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${taskTypeTone(task.type)}`}
        >
          <TaskTypeIcon type={task.type} className="h-3.5 w-3.5" />
        </span>

        <div className="min-w-0 flex-1">
          <p
            className={`truncate text-[14px] font-medium leading-snug ${
              isCompleted ? "text-neutral-400 line-through" : "text-neutral-950"
            }`}
          >
            <span>{task.title}</span>
          </p>

          {task.dealId && task.dealTitle ? (
            <button
              type="button"
              onClick={() => onOpenDeal(task.dealId!)}
              className="mt-0.5 inline-flex max-w-full cursor-pointer items-center gap-1.5 text-left text-[12px] text-neutral-500 transition-colors hover:text-neutral-900"
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: task.stageColor || "#737373" }}
              />
              <span className="truncate font-medium">{task.dealTitle}</span>
              {task.stageName ? (
                <span className="hidden shrink-0 text-neutral-400 sm:inline">
                  · {localizeDefaultCrmLabel(task.stageName, locale)}
                </span>
              ) : null}
              {task.dealAmount && task.dealAmount > 0 ? (
                <span className="hidden shrink-0 tabular-nums text-neutral-400 md:inline">
                  · {formatMoney(task.dealAmount, task.dealCurrency ?? "USD")}
                </span>
              ) : null}
              {task.contactName || task.contactPhone ? (
                <span className="truncate text-neutral-400">
                  · {[task.contactName, task.contactPhone].filter(Boolean).join(" ")}
                </span>
              ) : null}
            </button>
          ) : (
            <p className="mt-0.5 text-[12px] text-neutral-400">
              <span>{t("crm.tasks.noDeal")}</span>
            </p>
          )}

          {task.resultNote ? (
            <p className="mt-1 text-[12px] text-neutral-500">
              <span>{t("crm.tasks.resultPrefix", { note: task.resultNote })}</span>
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        {assignee.displayName ? (
          <span className="inline-flex items-center gap-1.5" title={assignee.displayName}>
            <span className="grid h-6 w-6 place-items-center rounded-full bg-neutral-100 text-[10px] font-semibold text-neutral-600">
              {assignee.initials}
            </span>
            <span className="hidden max-w-[110px] truncate text-[12px] text-neutral-600 md:inline">
              {assignee.displayName}
            </span>
          </span>
        ) : null}

        <span
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium tabular-nums ${
            isOverdue
              ? "bg-rose-50 text-rose-700"
              : isDueToday
                ? "bg-amber-50 text-amber-800"
                : isCompleted
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-neutral-100/80 text-neutral-600"
          }`}
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>{dueDisplay}</span>
        </span>

        {/* Быстрые действия по наведению */}
        <div className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
          {!isCompleted ? (
            <div ref={rescheduleRef} className="relative">
              <button
                type="button"
                title={t("crm.tasks.rescheduleAction")}
                aria-label={t("crm.tasks.rescheduleAction")}
                onClick={() => setRescheduleOpen((prev) => !prev)}
                className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
              >
                <CalendarClock className="h-3.5 w-3.5" />
              </button>
              {rescheduleOpen ? (
                <div className="absolute right-0 z-30 mt-1 w-44 rounded-xl border border-neutral-200 bg-[#ffffff] p-1 shadow-xl">
                  {DUE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setRescheduleOpen(false);
                        onReschedule(preset);
                      }}
                      className="flex w-full cursor-pointer items-center rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium text-neutral-700 hover:bg-neutral-100 hover:text-neutral-950"
                    >
                      {presetLabel(preset)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            title={t("crm.tasks.editAction")}
            aria-label={t("crm.tasks.editAction")}
            onClick={onEdit}
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>

          {task.dealId ? (
            <button
              type="button"
              title={t("crm.tasks.openDeal")}
              aria-label={t("crm.tasks.openDeal")}
              onClick={() => onOpenDeal(task.dealId!)}
              className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            title={t("common.delete")}
            aria-label={t("common.delete")}
            onClick={onDelete}
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-rose-50 hover:text-[#cf0234]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function DealCombobox({
  selectedDeal,
  onSelect,
}: {
  selectedDeal: CrmDealPickerItem | null;
  onSelect: (deal: CrmDealPickerItem | null) => void;
}) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<CrmDealPickerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  useEffect(() => {
    const controller = new AbortController();
    const trimmed = query.trim();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ picker: "1", limit: "20" });
      if (trimmed) params.set("q", trimmed);
      void crmFetch<{ deals: CrmDealPickerItem[] }>(`/api/crm/deals?${params.toString()}`, {
        signal: controller.signal,
      })
        .then((res) => {
          setOptions(Array.isArray(res.deals) ? res.deals : []);
          setLoading(false);
        })
        .catch((err) => {
          if ((err as { name?: string }).name === "AbortError") return;
          setLoading(false);
        });
    }, trimmed ? 180 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const filteredOptions = useMemo(
    () => filterDealsForTaskPicker(options, query, 20),
    [options, query],
  );

  return (
    <div ref={containerRef} className="relative">
      {selectedDeal && !open ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3 py-2.5">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: selectedDeal.stageColor || "#71717a" }}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-medium text-neutral-950">
                {selectedDeal.title}
              </p>
              <p className="truncate text-[12px] text-neutral-500">
                {[
                  selectedDeal.stageName
                    ? localizeDefaultCrmLabel(selectedDeal.stageName, locale)
                    : null,
                  selectedDeal.contactName,
                  selectedDeal.contactPhone,
                ]
                  .filter(Boolean)
                  .join(" · ") || t("crm.tasks.changeDeal")}
              </p>
            </div>
          </button>
          <button
            type="button"
            title={t("crm.tasks.clearDeal")}
            aria-label={t("crm.tasks.clearDeal")}
            onClick={() => {
              onSelect(null);
              setQuery("");
            }}
            className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!open) setOpen(true);
            }}
            placeholder={t("crm.tasks.dealSearchPlaceholder")}
            className="h-10 w-full rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-8 text-[13px] text-neutral-950 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
          />
          {loading ? (
            <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-neutral-400" />
          ) : query ? (
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 grid h-5 w-5 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      )}

      {selectedDeal && !open ? (
        <p className="mt-1 text-[11.5px] text-neutral-400">{t("crm.tasks.dealSelectedHint")}</p>
      ) : null}

      {open ? (
        <div className="absolute inset-x-0 z-40 mt-1.5 max-h-[260px] overflow-y-auto rounded-xl border border-neutral-200 bg-[#ffffff] p-1.5 shadow-2xl">
          {loading && filteredOptions.length === 0 ? (
            <div className="flex items-center justify-center gap-2 px-2.5 py-4 text-[12.5px] text-neutral-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-400" />
              <span>{t("common.loading")}</span>
            </div>
          ) : filteredOptions.length === 0 ? (
            <p className="px-2.5 py-3 text-center text-[12.5px] text-neutral-400">
              {t("crm.tasks.noDealsFound")}
            </p>
          ) : (
            filteredOptions.map((deal) => {
              const isSelected = selectedDeal?.id === deal.id;
              return (
                <button
                  key={deal.id}
                  type="button"
                  onClick={() => {
                    onSelect(deal);
                    setQuery("");
                    setOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    isSelected
                      ? "bg-neutral-100 text-neutral-950"
                      : "hover:bg-neutral-50"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: deal.stageColor || "#71717a" }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-neutral-900">
                        {deal.title}
                      </p>
                      <p className="truncate text-[11.5px] text-neutral-500">
                        {[deal.contactName, deal.contactPhone, deal.contactEmail, deal.contactAddress]
                          .filter(Boolean)
                          .join(" · ") || localizeDefaultCrmLabel(deal.stageName, locale)}
                      </p>
                    </div>
                  </div>
                  {deal.stageName ? (
                    <span className="shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-[10.5px] font-medium text-neutral-600">
                      {localizeDefaultCrmLabel(deal.stageName, locale)}
                    </span>
                  ) : null}
                </button>
              );
            })
          )}

          <div className="my-1 border-t border-neutral-100" />

          <button
            type="button"
            onClick={() => {
              onSelect(null);
              setQuery("");
              setOpen(false);
            }}
            className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition-colors ${
              !selectedDeal
                ? "bg-neutral-100 font-medium text-neutral-950"
                : "text-neutral-600 hover:bg-neutral-50 hover:text-neutral-950"
            }`}
          >
            <Briefcase className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
            <span>{t("crm.tasks.noDealOption")}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function TaskEditorModal({
  task,
  teamMembers,
  presetLabel,
  onClose,
  onSaved,
}: {
  task: CrmTask | null;
  teamMembers: CrmTeamMember[];
  presetLabel: (preset: CrmExtendedDuePreset) => string;
  onClose: () => void;
  onSaved: (action: "created" | "updated", savedTask: CrmTask) => void;
}) {
  const { locale, t } = useI18n();
  const isEdit = Boolean(task);

  const [selectedDeal, setSelectedDeal] = useState<CrmDealPickerItem | null>(() => {
    if (!task?.dealId || !task.dealTitle) return null;
    return {
      id: task.dealId,
      title: task.dealTitle,
      amount: task.dealAmount ?? 0,
      currency: task.dealCurrency ?? "USD",
      stageId: "",
      stageName: task.stageName ?? "",
      stageColor: task.stageColor ?? "#71717a",
      contactId: task.contactId,
      contactName: task.contactName,
      contactPhone: task.contactPhone,
      contactEmail: null,
      contactAddress: null,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  });
  const [type, setType] = useState<CrmTaskType>(task?.type ?? "call");
  const [title, setTitle] = useState(task?.title ?? "");
  const [dueLocal, setDueLocal] = useState(() => {
    if (task?.dueAt) {
      const parsed = Date.parse(task.dueAt);
      if (Number.isFinite(parsed)) return toLocalDateTimeInput(new Date(parsed));
    }
    return toLocalDateTimeInput(presetDueDateExtended("2h"));
  });
  const [activePreset, setActivePreset] = useState<CrmExtendedDuePreset | null>(() =>
    task?.dueAt && Number.isFinite(Date.parse(task.dueAt)) ? null : "2h",
  );
  const [dueFlash, setDueFlash] = useState(false);
  const dueFlashTimerRef = useRef<number | null>(null);
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? teamMembers[0]?.userId ?? "");

  useEffect(() => {
    return () => {
      if (dueFlashTimerRef.current !== null) {
        window.clearTimeout(dueFlashTimerRef.current);
      }
    };
  }, []);

  function applyDuePreset(preset: CrmExtendedDuePreset) {
    setDueLocal(toLocalDateTimeInput(presetDueDateExtended(preset)));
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

  const defaultTitle = useMemo(() => {
    switch (type) {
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
        return getDefaultTaskTitleForType(type, locale);
    }
  }, [type, locale, t]);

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
    const effectiveTitle = resolveTaskTitle(title, type, defaultTitle, locale);
    const dueMs = Date.parse(dueLocal);
    if (!Number.isFinite(dueMs)) {
      setError(t("crm.tasks.errDueInvalid"));
      return;
    }

    setSaving(true);
    setError("");
    const assignee = teamMembers.find((m) => m.userId === assigneeId) ?? null;
    try {
      if (isEdit && task) {
        const res = await crmFetch<{ task: CrmTask }>(`/api/crm/tasks/${task.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            dealId: selectedDeal?.id ?? null,
            type,
            title: effectiveTitle,
            dueAt: new Date(dueMs).toISOString(),
            assigneeId: assignee?.userId ?? null,
            assigneeName: assignee?.name ?? null,
          }),
        });
        onSaved("updated", res.task);
      } else {
        const res = await crmFetch<{ task: CrmTask }>("/api/crm/tasks", {
          method: "POST",
          body: JSON.stringify({
            dealId: selectedDeal?.id ?? null,
            contactId: selectedDeal?.contactId ?? null,
            type,
            title: effectiveTitle,
            dueAt: new Date(dueMs).toISOString(),
            assigneeId: assignee?.userId ?? null,
            assigneeName: assignee?.name ?? null,
          }),
        });
        onSaved("created", res.task);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isEdit
            ? t("crm.tasks.errUpdate")
            : t("crm.tasks.errCreate"),
      );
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

      <div className="studio-ink relative w-full max-w-[560px] rounded-2xl border border-neutral-200 bg-[#ffffff] text-neutral-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-xl bg-neutral-900 text-[#ffffff]">
              <ListChecks className="h-4 w-4" />
            </div>
            <h3 className="font-sans text-[18px] font-semibold tracking-[-0.02em] text-neutral-950">
              <span>{isEdit ? t("crm.tasks.editTitle") : t("crm.tasks.createTitle")}</span>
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

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="space-y-4 px-5 py-4">
            {/* 1. Привязка к сделке */}
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.tasks.dealLabel")}</span>
              </label>
              <DealCombobox selectedDeal={selectedDeal} onSelect={setSelectedDeal} />
            </div>

            {/* 2. Тип задачи + Что нужно сделать */}
            <div>
              <span className="mb-1.5 block text-[12px] font-medium text-neutral-600">
                {t("crm.tasks.taskTypeLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {CRM_TASK_TYPES.map((itemType) => {
                  const active = type === itemType;
                  return (
                    <button
                      key={itemType}
                      type="button"
                      onClick={() => setType(itemType)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                        active
                          ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                          : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                      }`}
                    >
                      <TaskTypeIcon type={itemType} className="h-3.5 w-3.5" />
                      <span>{taskTypeLabel(itemType, locale)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.tasks.whatToDoLabel")}</span>
              </label>
              <div className="relative">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={defaultTitle}
                  className="h-10 w-full rounded-xl border border-neutral-200/90 bg-[#ffffff] px-3 pr-28 text-[13.5px] text-neutral-950 outline-none transition-colors placeholder:text-neutral-500 hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                  autoFocus
                />
                {!title.trim() ? (
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">
                    {t("crm.tasks.defaultTitleBadge")}
                  </span>
                ) : null}
              </div>
            </div>

            {/* 3. Срок с быстрыми пресетами */}
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.tasks.dueDateLabel")}</span>
              </label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {DUE_PRESETS.map((preset) => {
                  const isActive = activePreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => applyDuePreset(preset)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-all duration-150 active:scale-[0.96] ${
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
                      <span>{presetLabel(preset)}</span>
                    </button>
                  );
                })}
              </div>
              <input
                type="datetime-local"
                value={dueLocal}
                onChange={(e) => {
                  setDueLocal(e.target.value);
                  setActivePreset(null);
                }}
                className={`h-10 w-full rounded-xl border px-3 text-[13px] tabular-nums text-neutral-900 outline-none transition-all duration-300 hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5 ${
                  dueFlash
                    ? "border-neutral-400 bg-neutral-50 ring-2 ring-neutral-900/12"
                    : "border-neutral-200 bg-[#ffffff]"
                }`}
              />
            </div>

            {/* 4. Ответственный */}
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.tasks.assigneeLabel")}</span>
              </label>
              <div className="relative inline-flex w-full items-center">
                <Users
                  className="pointer-events-none absolute left-3 h-4 w-4 text-neutral-400"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <select
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-3 text-[13px] text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                >
                  <option value="">{t("crm.tasks.noAssignee")}</option>
                  {teamMembers.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {formatAssigneeDisplayName(m.name, teamMembers, m.userId).displayName ?? m.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50"
            >
              <span>{t("common.cancel")}</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-[#ffffff] hover:bg-neutral-800 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{isEdit ? t("crm.tasks.saveButton") : t("crm.tasks.createButton")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
