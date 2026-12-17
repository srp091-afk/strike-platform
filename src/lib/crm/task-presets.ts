import type { CrmTaskType } from "@/lib/crm/phase3-types";
import type { CrmStageType } from "@/lib/crm/types";

export type DealTaskPresetKey = "in_2h" | "tomorrow_10" | "in_3d";

export type TaskBarDealInput = {
  status?: string | null;
  stageType?: CrmStageType | null;
  closedAt?: string | null;
};

export type TaskBarTaskLike = {
  id: string;
  title: string;
  dueAt?: string | null;
  due_at?: string | null;
  completedAt?: string | null;
  completed_at?: string | null;
  completed?: boolean;
  status?: string | null;
};

export type DealTaskBarState<T extends TaskBarTaskLike = TaskBarTaskLike> =
  | { kind: "hidden" }
  | { kind: "missing" }
  | { kind: "overdue"; task: T; extraOverdueCount: number };

export type DealTaskPresetMeta = {
  key: DealTaskPresetKey;
  label: string;
  title: string;
  type: CrmTaskType;
};

export const DEAL_TASK_PRESETS: ReadonlyArray<DealTaskPresetMeta> = [
  {
    key: "in_2h",
    label: "Через 2 ч",
    title: "Связаться с клиентом",
    type: "call",
  },
  {
    key: "tomorrow_10",
    label: "Завтра 10:00",
    title: "Связаться с клиентом",
    type: "call",
  },
  {
    key: "in_3d",
    label: "Через 3 дня",
    title: "Напомнить о себе",
    type: "follow_up",
  },
];

function isDealOpenForTasks(deal: TaskBarDealInput): boolean {
  if (deal.status !== undefined && deal.status !== null) {
    return deal.status === "open";
  }
  if (deal.stageType !== undefined && deal.stageType !== null) {
    return deal.stageType === "active";
  }
  return !deal.closedAt;
}

export function isTaskOpen(task: TaskBarTaskLike): boolean {
  if (task.completed === true || task.status === "done") return false;
  if (task.completedAt || task.completed_at) return false;
  return true;
}

function taskDueMs(task: TaskBarTaskLike): number {
  const raw = task.dueAt ?? task.due_at ?? "";
  if (!raw) return Number.NaN;
  return Date.parse(raw);
}

export function resolveDealTaskBarState<T extends TaskBarTaskLike>(
  deal: TaskBarDealInput,
  tasks: T[],
  now: Date = new Date(),
): DealTaskBarState<T> {
  if (!isDealOpenForTasks(deal)) {
    return { kind: "hidden" };
  }

  const nowMs = now.getTime();
  const openTasks = tasks.filter(isTaskOpen);
  const overdue = openTasks
    .map((task) => ({ task, dueMs: taskDueMs(task) }))
    .filter((entry) => Number.isFinite(entry.dueMs) && entry.dueMs < nowMs)
    .sort((a, b) => a.dueMs - b.dueMs);

  if (overdue.length > 0) {
    return {
      kind: "overdue",
      task: overdue[0]!.task,
      extraOverdueCount: overdue.length - 1,
    };
  }

  if (openTasks.length === 0) {
    return { kind: "missing" };
  }

  return { kind: "hidden" };
}

export function computePresetDate(
  preset: DealTaskPresetKey,
  now: Date = new Date(),
): Date {
  if (preset === "in_2h") {
    const d = new Date(now.getTime() + 2 * 3_600_000);
    const roundedMinutes = Math.round(d.getMinutes() / 5) * 5;
    d.setMinutes(roundedMinutes, 0, 0);
    return d;
  }

  if (preset === "tomorrow_10") {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    return d;
  }

  const d = new Date(now);
  d.setDate(d.getDate() + 3);
  d.setHours(10, 0, 0, 0);
  return d;
}

export function rescheduleTomorrow(now: Date = new Date()): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return d;
}

export function buildTaskPreset(preset: DealTaskPresetKey, now: Date = new Date()) {
  const meta = DEAL_TASK_PRESETS.find((p) => p.key === preset) ?? DEAL_TASK_PRESETS[0]!;
  const date = computePresetDate(preset, now);
  return {
    ...meta,
    date,
    dueAt: date.toISOString(),
  };
}

export function formatOverdueDelta(dueAt: string, now: Date = new Date()): string {
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return "";
  const diffMs = now.getTime() - due.getTime();
  if (diffMs <= 0) return "";

  if (diffMs < 3_600_000) {
    const mins = Math.max(1, Math.floor(diffMs / 60_000));
    return `просрочена на ${mins} мин`;
  }

  const nowDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dueDayStart = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  const calendarDayDiff = Math.round((nowDayStart - dueDayStart) / 86_400_000);

  if (calendarDayDiff <= 0 && diffMs < 86_400_000) {
    const hours = Math.max(1, Math.floor(diffMs / 3_600_000));
    return `просрочена на ${hours} ч`;
  }

  if (calendarDayDiff === 1) {
    const hh = String(due.getHours()).padStart(2, "0");
    const mm = String(due.getMinutes()).padStart(2, "0");
    return `вчера, ${hh}:${mm}`;
  }

  return `${Math.max(2, calendarDayDiff)} дн. назад`;
}

export function computeNextOpenTaskAt(tasks: TaskBarTaskLike[]): string | null {
  let minIso: string | null = null;
  let minMs = Number.POSITIVE_INFINITY;

  for (const task of tasks) {
    if (!isTaskOpen(task)) continue;
    const raw = task.dueAt ?? task.due_at ?? "";
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    if (ms < minMs) {
      minMs = ms;
      minIso = new Date(ms).toISOString();
    }
  }

  return minIso;
}
