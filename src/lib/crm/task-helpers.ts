import type {
  CrmTask,
  CrmTaskCounts,
  CrmTaskType,
  CrmTeamMember,
} from "@/lib/crm/phase3-types";

export type CrmDealPickerItem = {
  id: string;
  title: string;
  amount: number;
  currency: string;
  stageId: string;
  stageName: string;
  stageColor: string;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  contactAddress?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmExtendedDuePreset = "2h" | "today18" | "tomorrow10" | "3d";

export type GroupedDayTasks = {
  overdue: CrmTask[];
  morning: CrmTask[];
  afternoon: CrmTask[];
  evening: CrmTask[];
};

export type GroupedOpenTasks = {
  overdue: CrmTask[];
  today: CrmTask[];
  tomorrow: CrmTask[];
  later: CrmTask[];
};

const DEFAULT_TASK_TITLES: Record<CrmTaskType, Record<"ru" | "en" | "sk", string>> = {
  call: { ru: "Связаться", en: "Call", sk: "Kontaktovať" },
  meeting: { ru: "Встреча", en: "Meeting", sk: "Stretnutie" },
  proposal: { ru: "Подготовить КП", en: "Prepare proposal", sk: "Pripraviť ponuku" },
  follow_up: { ru: "Follow-up", en: "Follow-up", sk: "Follow-up" },
  other: { ru: "Задача", en: "Task", sk: "Úloha" },
};

export function getDefaultTaskTitleForType(
  taskType: CrmTaskType,
  locale: "ru" | "en" | "sk" = "ru",
): string {
  const entry = DEFAULT_TASK_TITLES[taskType] ?? DEFAULT_TASK_TITLES.other;
  return entry[locale] ?? entry.ru;
}

export function resolveTaskTitle(
  rawInput: string | null | undefined,
  taskType: CrmTaskType,
  defaultTitle?: string,
  locale: "ru" | "en" | "sk" = "ru",
): string {
  if (typeof rawInput === "string" && rawInput.trim()) {
    return rawInput.trim();
  }
  const fallback = typeof defaultTitle === "string" ? defaultTitle.trim() : "";
  return fallback || getDefaultTaskTitleForType(taskType, locale);
}

export function groupOpenTasksByDue(
  tasks: readonly CrmTask[],
  nowMs = Date.now(),
): GroupedOpenTasks {
  const nowDate = new Date(nowMs);
  const today = localDayBounds(nowDate, 0);
  const tomorrow = localDayBounds(nowDate, 1);

  const overdue: CrmTask[] = [];
  const todayItems: CrmTask[] = [];
  const tomorrowItems: CrmTask[] = [];
  const later: CrmTask[] = [];

  for (const task of tasks) {
    if (task.completedAt) continue;
    const dueMs = Date.parse(task.dueAt);
    if (Number.isFinite(dueMs) && dueMs < nowMs) {
      overdue.push(task);
    } else if (Number.isFinite(dueMs) && dueMs < today.endMs) {
      todayItems.push(task);
    } else if (Number.isFinite(dueMs) && dueMs < tomorrow.endMs) {
      tomorrowItems.push(task);
    } else {
      later.push(task);
    }
  }

  const byDueAsc = (a: CrmTask, b: CrmTask) => {
    const aMs = Date.parse(a.dueAt);
    const bMs = Date.parse(b.dueAt);
    return (Number.isFinite(aMs) ? aMs : 0) - (Number.isFinite(bMs) ? bMs : 0);
  };

  overdue.sort(byDueAsc);
  todayItems.sort(byDueAsc);
  tomorrowItems.sort(byDueAsc);
  later.sort(byDueAsc);

  return {
    overdue,
    today: todayItems,
    tomorrow: tomorrowItems,
    later,
  };
}

function toDigits(value: string): string {
  return value.replace(/\D+/g, "");
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function toLocalDayIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localDayBounds(base: Date, offsetDays = 0): { startMs: number; endMs: number } {
  const start = new Date(base);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + offsetDays);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

export function filterDealsForTaskPicker<T extends CrmDealPickerItem>(
  deals: readonly T[],
  query: string,
  limit = 20,
): T[] {
  const safeLimit = Math.max(1, Math.floor(limit));
  const needle = normalizeSearchText(query);
  if (!needle) {
    return [...deals]
      .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
      .slice(0, safeLimit);
  }

  const tokens = needle.split(" ").filter(Boolean);
  const needleDigits = toDigits(needle);
  const checkDigits = needleDigits.length >= 3;

  const scored: Array<{ deal: T; rank: number; ts: number }> = [];

  for (const deal of deals) {
    const title = normalizeSearchText(deal.title);
    const contactName = normalizeSearchText(deal.contactName ?? "");
    const contactEmail = normalizeSearchText(deal.contactEmail ?? "");
    const contactPhone = normalizeSearchText(deal.contactPhone ?? "");
    const contactAddress = normalizeSearchText(deal.contactAddress ?? "");
    const phoneDigits = toDigits(deal.contactPhone ?? "");
    const stageName = normalizeSearchText(deal.stageName);

    const directMatch =
      title.includes(needle) ||
      contactName.includes(needle) ||
      contactEmail.includes(needle) ||
      contactPhone.includes(needle) ||
      contactAddress.includes(needle) ||
      stageName.includes(needle) ||
      (checkDigits && phoneDigits.includes(needleDigits));

    let matched = directMatch;
    if (!matched && tokens.length > 1) {
      const combined = `${title} ${contactName} ${contactEmail} ${contactPhone} ${phoneDigits} ${contactAddress} ${stageName}`;
      matched = tokens.every((tok) => {
        if (combined.includes(tok)) return true;
        const tokDigits = toDigits(tok);
        return tokDigits.length >= 3 && phoneDigits.includes(tokDigits);
      });
    }

    if (!matched) continue;

    let rank = 3;
    if (title === needle || contactName === needle) rank = 0;
    else if (title.startsWith(needle) || contactName.startsWith(needle)) rank = 1;
    else if (title.includes(needle) || contactName.includes(needle)) rank = 2;

    const ts = Date.parse(deal.updatedAt || deal.createdAt);
    scored.push({ deal, rank, ts: Number.isFinite(ts) ? ts : 0 });
  }

  scored.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return b.ts - a.ts;
  });

  return scored.slice(0, safeLimit).map((entry) => entry.deal);
}

export function matchesTaskSearch(
  task: Pick<
    CrmTask,
    "title" | "description" | "resultNote" | "dealTitle" | "contactName" | "contactPhone" | "assigneeName"
  >,
  query: string,
): boolean {
  const needle = normalizeSearchText(query);
  if (!needle) return true;

  const haystack = normalizeSearchText(
    [
      task.title,
      task.description ?? "",
      task.resultNote ?? "",
      task.dealTitle ?? "",
      task.contactName ?? "",
      task.contactPhone ?? "",
      task.assigneeName ?? "",
    ].join(" "),
  );

  if (haystack.includes(needle)) return true;

  const needleDigits = toDigits(needle);
  if (needleDigits.length >= 3) {
    return toDigits(task.contactPhone ?? "").includes(needleDigits);
  }

  return false;
}

export function groupDayTasks(
  dayTasks: readonly CrmTask[],
  overdueTasks: readonly CrmTask[],
  dayDateIso: string,
  nowMs: number,
): GroupedDayTasks {
  const byDueAsc = (a: CrmTask, b: CrmTask) => {
    const aMs = Date.parse(a.dueAt);
    const bMs = Date.parse(b.dueAt);
    return (Number.isFinite(aMs) ? aMs : 0) - (Number.isFinite(bMs) ? bMs : 0);
  };

  const todayIso = toLocalDayIso(new Date(nowMs));
  const includeOverdue = dayDateIso === todayIso;

  const overdue: CrmTask[] = [];
  const overdueIds = new Set<string>();

  if (includeOverdue) {
    for (const task of overdueTasks) {
      if (task.completedAt) continue;
      const dueMs = Date.parse(task.dueAt);
      if (!Number.isFinite(dueMs) || dueMs >= nowMs) continue;
      if (overdueIds.has(task.id)) continue;
      overdueIds.add(task.id);
      overdue.push(task);
    }
    overdue.sort(byDueAsc);
  }

  const morning: CrmTask[] = [];
  const afternoon: CrmTask[] = [];
  const evening: CrmTask[] = [];

  for (const task of dayTasks) {
    if (overdueIds.has(task.id)) continue;
    const dueMs = Date.parse(task.dueAt);
    const hour = Number.isFinite(dueMs) ? new Date(dueMs).getHours() : 12;
    if (hour < 12) morning.push(task);
    else if (hour < 17) afternoon.push(task);
    else evening.push(task);
  }

  morning.sort(byDueAsc);
  afternoon.sort(byDueAsc);
  evening.sort(byDueAsc);

  return { overdue, morning, afternoon, evening };
}

export function computeTaskBucketCounts(
  tasks: ReadonlyArray<Pick<CrmTask, "dueAt" | "completedAt">>,
  nowMs = Date.now(),
): Required<CrmTaskCounts> {
  const nowDate = new Date(nowMs);
  const today = localDayBounds(nowDate, 0);
  const tomorrow = localDayBounds(nowDate, 1);
  const weekEnd = localDayBounds(nowDate, 7).endMs;

  const counts: Required<CrmTaskCounts> = {
    overdue: 0,
    today: 0,
    tomorrow: 0,
    week: 0,
    allOpen: 0,
    completed: 0,
  };

  for (const task of tasks) {
    if (task.completedAt) {
      counts.completed += 1;
      continue;
    }
    const dueMs = Date.parse(task.dueAt);
    if (!Number.isFinite(dueMs)) continue;
    counts.allOpen += 1;
    if (dueMs < nowMs) counts.overdue += 1;
    if (dueMs >= today.startMs && dueMs < today.endMs) counts.today += 1;
    if (dueMs >= tomorrow.startMs && dueMs < tomorrow.endMs) counts.tomorrow += 1;
    if (dueMs >= today.startMs && dueMs < weekEnd) counts.week += 1;
  }

  return counts;
}

function isEmailLike(value: string): boolean {
  return value.includes("@") && !value.includes(" ");
}

function extractInitials(label: string): string {
  const cleaned = label.trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function formatAssigneeDisplayName(
  assigneeName: string | null,
  teamMembers: readonly CrmTeamMember[],
  assigneeId: string | null,
): { displayName: string | null; initials: string } {
  const matched = assigneeId ? teamMembers.find((m) => m.userId === assigneeId) : undefined;
  const memberName = matched?.name?.trim() || "";
  const rawName = assigneeName?.trim() || "";

  let chosen = "";
  if (memberName && !isEmailLike(memberName)) {
    chosen = memberName;
  } else if (rawName && !isEmailLike(rawName)) {
    chosen = rawName;
  } else if (memberName) {
    chosen = memberName.split("@")[0] || memberName;
  } else if (rawName) {
    chosen = rawName.split("@")[0] || rawName;
  }

  if (!chosen) {
    return { displayName: null, initials: "?" };
  }

  return {
    displayName: chosen,
    initials: extractInitials(chosen),
  };
}

export function presetDueDateExtended(
  preset: CrmExtendedDuePreset,
  baseNow = new Date(),
): Date {
  if (preset === "2h") {
    return new Date(baseNow.getTime() + 2 * 3_600_000);
  }
  if (preset === "today18") {
    const d = new Date(baseNow);
    d.setHours(18, 0, 0, 0);
    if (d.getTime() <= baseNow.getTime()) {
      d.setDate(d.getDate() + 1);
    }
    return d;
  }
  if (preset === "tomorrow10") {
    const d = new Date(baseNow);
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    return d;
  }
  const d = new Date(baseNow);
  d.setDate(d.getDate() + 3);
  d.setHours(10, 0, 0, 0);
  return d;
}
