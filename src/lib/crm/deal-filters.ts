import type { CrmDeal, CrmDealStatusFilter, CrmStageType } from "@/lib/crm/types";

export const CRM_DEAL_SORT_KEYS = [
  "created_desc",
  "created_asc",
  "updated_desc",
  "amount_desc",
  "amount_asc",
  "task_due_asc",
  "title_asc",
  "title_desc",
  "stage_asc",
  "stage_desc",
] as const;

export type CrmDealSortKey = (typeof CRM_DEAL_SORT_KEYS)[number];

export const CRM_DEAL_SORT_DROPDOWN_KEYS: readonly CrmDealSortKey[] = [
  "created_desc",
  "created_asc",
  "updated_desc",
  "amount_desc",
  "amount_asc",
  "task_due_asc",
  "title_asc",
] as const;

export function normalizeDealSort(value: unknown): CrmDealSortKey {
  if (typeof value === "string" && CRM_DEAL_SORT_KEYS.includes(value as CrmDealSortKey)) {
    return value as CrmDealSortKey;
  }
  return "created_desc";
}

export type CrmDealsFilterCriteria = {
  q?: string;
  stageIds?: readonly string[];
  source?: string;
  ownerId?: string;
  agentId?: string;
  tag?: string;
  address?: string;
  amountMin?: number | null;
  amountMax?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  taskStatus?: "all" | "overdue" | "no_task" | "scheduled";
  status?: CrmDealStatusFilter;
};

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeDateRangeBounds(
  dateFrom?: string | null,
  dateTo?: string | null,
): { fromIso: string | null; toIso: string | null } {
  let fromIso: string | null = null;
  let toIso: string | null = null;

  if (typeof dateFrom === "string" && dateFrom.trim()) {
    const clean = dateFrom.trim();
    const candidate = DATE_ONLY_RE.test(clean) ? `${clean}T00:00:00.000Z` : clean;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) fromIso = new Date(ms).toISOString();
  }

  if (typeof dateTo === "string" && dateTo.trim()) {
    const clean = dateTo.trim();
    const candidate = DATE_ONLY_RE.test(clean) ? `${clean}T23:59:59.999Z` : clean;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) toIso = new Date(ms).toISOString();
  }

  return { fromIso, toIso };
}

function parseTimestampMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function filterDeals(
  deals: readonly CrmDeal[],
  criteria: CrmDealsFilterCriteria,
  options?: {
    stageTypeById?: ReadonlyMap<string, CrmStageType>;
    nowMs?: number;
  },
): CrmDeal[] {
  const q = criteria.q?.trim().toLowerCase() ?? "";
  const addressQuery = criteria.address?.trim().toLowerCase() ?? "";
  const source = criteria.source?.trim() ?? "";
  const ownerId = criteria.ownerId?.trim() ?? "";
  const agentId = criteria.agentId?.trim() ?? "";
  const tag = criteria.tag?.trim().toLowerCase() ?? "";
  const stageIdSet =
    criteria.stageIds && criteria.stageIds.length > 0 ? new Set(criteria.stageIds) : null;
  const amountMin =
    typeof criteria.amountMin === "number" && Number.isFinite(criteria.amountMin)
      ? criteria.amountMin
      : null;
  const amountMax =
    typeof criteria.amountMax === "number" && Number.isFinite(criteria.amountMax)
      ? criteria.amountMax
      : null;
  const { fromIso, toIso } = normalizeDateRangeBounds(criteria.dateFrom, criteria.dateTo);
  const fromMs = parseTimestampMs(fromIso);
  const toMs = parseTimestampMs(toIso);
  const taskStatus = criteria.taskStatus ?? "all";
  const status = criteria.status ?? "all";
  const nowMs = options?.nowMs ?? Date.now();
  const stageTypeById = options?.stageTypeById;

  return deals.filter((deal) => {
    if (status !== "all" && stageTypeById) {
      const stageType = stageTypeById.get(deal.stageId);
      if (stageType) {
        if (status === "open" && stageType !== "active") return false;
        if (status === "won" && stageType !== "won") return false;
        if (status === "lost" && stageType !== "lost") return false;
      }
    }

    if (stageIdSet && !stageIdSet.has(deal.stageId)) return false;
    if (source && deal.source !== source) return false;

    if (ownerId === "unassigned") {
      if (deal.ownerId) return false;
    } else if (ownerId && deal.ownerId !== ownerId) {
      return false;
    }

    if (agentId === "none") {
      if (deal.agentId) return false;
    } else if (agentId && deal.agentId !== agentId) {
      return false;
    }

    if (tag && !deal.tags.some((t) => t.toLowerCase() === tag)) return false;

    if (addressQuery) {
      const addr = (deal.contact?.address ?? "").toLowerCase();
      if (!addr.includes(addressQuery)) return false;
    }

    if (amountMin !== null && deal.amount < amountMin) return false;
    if (amountMax !== null && deal.amount > amountMax) return false;

    if (fromMs !== null || toMs !== null) {
      const createdMs = parseTimestampMs(deal.createdAt);
      if (createdMs === null) return false;
      if (fromMs !== null && createdMs < fromMs) return false;
      if (toMs !== null && createdMs > toMs) return false;
    }

    if (taskStatus !== "all") {
      const dueMs = parseTimestampMs(deal.nextTaskAt);
      if (taskStatus === "overdue" && (dueMs === null || dueMs >= nowMs)) return false;
      if (taskStatus === "no_task" && dueMs !== null) return false;
      if (taskStatus === "scheduled" && (dueMs === null || dueMs < nowMs)) return false;
    }

    if (q) {
      const haystacks = [
        deal.title,
        deal.sourceLabel ?? "",
        deal.contact?.name ?? "",
        deal.contact?.phone ?? "",
        deal.contact?.email ?? "",
        deal.contact?.company ?? "",
        deal.contact?.address ?? "",
        ...deal.tags,
      ];
      if (!haystacks.some((val) => val.toLowerCase().includes(q))) {
        return false;
      }
    }

    return true;
  });
}

export function sortDeals(
  deals: readonly CrmDeal[],
  sortKey: CrmDealSortKey,
  options?: {
    stagePositionById?: ReadonlyMap<string, number>;
    locale?: string;
  },
): CrmDeal[] {
  const stagePositionById = options?.stagePositionById;
  const locale = options?.locale ?? "ru";
  const copy = [...deals];

  const compareCreatedDesc = (a: CrmDeal, b: CrmDeal) => {
    const aMs = parseTimestampMs(a.createdAt) ?? 0;
    const bMs = parseTimestampMs(b.createdAt) ?? 0;
    if (bMs !== aMs) return bMs - aMs;
    return a.id.localeCompare(b.id);
  };

  copy.sort((a, b) => {
    switch (sortKey) {
      case "created_asc": {
        const aMs = parseTimestampMs(a.createdAt) ?? 0;
        const bMs = parseTimestampMs(b.createdAt) ?? 0;
        if (aMs !== bMs) return aMs - bMs;
        return a.id.localeCompare(b.id);
      }
      case "updated_desc": {
        const aMs = parseTimestampMs(a.updatedAt) ?? parseTimestampMs(a.createdAt) ?? 0;
        const bMs = parseTimestampMs(b.updatedAt) ?? parseTimestampMs(b.createdAt) ?? 0;
        if (bMs !== aMs) return bMs - aMs;
        return compareCreatedDesc(a, b);
      }
      case "amount_desc":
        if (b.amount !== a.amount) return b.amount - a.amount;
        return compareCreatedDesc(a, b);
      case "amount_asc":
        if (a.amount !== b.amount) return a.amount - b.amount;
        return compareCreatedDesc(a, b);
      case "task_due_asc": {
        const aDue = parseTimestampMs(a.nextTaskAt);
        const bDue = parseTimestampMs(b.nextTaskAt);
        if (aDue === null && bDue === null) return compareCreatedDesc(a, b);
        if (aDue === null) return 1;
        if (bDue === null) return -1;
        if (aDue !== bDue) return aDue - bDue;
        return compareCreatedDesc(a, b);
      }
      case "title_asc": {
        const cmp = a.title.localeCompare(b.title, locale, { sensitivity: "base" });
        return cmp !== 0 ? cmp : compareCreatedDesc(a, b);
      }
      case "title_desc": {
        const cmp = b.title.localeCompare(a.title, locale, { sensitivity: "base" });
        return cmp !== 0 ? cmp : compareCreatedDesc(a, b);
      }
      case "stage_asc": {
        const aPos = stagePositionById?.get(a.stageId) ?? Number.MAX_SAFE_INTEGER;
        const bPos = stagePositionById?.get(b.stageId) ?? Number.MAX_SAFE_INTEGER;
        if (aPos !== bPos) return aPos - bPos;
        return compareCreatedDesc(a, b);
      }
      case "stage_desc": {
        const aPos = stagePositionById?.get(a.stageId) ?? -1;
        const bPos = stagePositionById?.get(b.stageId) ?? -1;
        if (bPos !== aPos) return bPos - aPos;
        return compareCreatedDesc(a, b);
      }
      case "created_desc":
      default:
        return compareCreatedDesc(a, b);
    }
  });

  return copy;
}

export function paginateItems<T>(
  items: readonly T[],
  requestedPage: number,
  requestedPageSize: number,
): {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  start: number;
  end: number;
} {
  const pageSize = Math.max(1, Math.floor(requestedPageSize) || 50);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(requestedPage) || 1));
  if (total === 0) {
    return { items: [], total: 0, page: 1, pageSize, totalPages: 1, start: 0, end: 0 };
  }
  const offset = (page - 1) * pageSize;
  const sliced = items.slice(offset, offset + pageSize);
  return {
    items: sliced,
    total,
    page,
    pageSize,
    totalPages,
    start: offset + 1,
    end: offset + sliced.length,
  };
}

export function buildPaginationSlots(
  currentPage: number,
  totalPages: number,
): Array<number | "ellipsis"> {
  if (totalPages <= 1) return [1];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = new Set<number>([1, totalPages, currentPage]);
  if (currentPage - 1 >= 1) pages.add(currentPage - 1);
  if (currentPage + 1 <= totalPages) pages.add(currentPage + 1);
  if (currentPage <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  }
  if (currentPage >= totalPages - 2) {
    pages.add(totalPages - 3);
    pages.add(totalPages - 2);
    pages.add(totalPages - 1);
  }

  const sorted = [...pages].sort((a, b) => a - b);
  const slots: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const val = sorted[i]!;
    if (i > 0 && val - sorted[i - 1]! > 1) {
      slots.push("ellipsis");
    }
    slots.push(val);
  }
  return slots;
}

export function countActivePopoverFilters(input: {
  stageIds: readonly string[];
  source: string;
  period: string;
  customDateFrom: string;
  customDateTo: string;
  ownerFilter: string;
  agentFilter?: string;
  tagFilter: string;
  addressFilter: string;
  amountMin: string;
  amountMax: string;
}): number {
  let count = 0;
  if (input.stageIds.length > 0) count += 1;
  if (input.source.trim()) count += 1;
  if (input.period !== "all" || input.customDateFrom.trim() || input.customDateTo.trim()) count += 1;
  if (input.ownerFilter.trim()) count += 1;
  if (input.agentFilter?.trim()) count += 1;
  if (input.tagFilter.trim()) count += 1;
  if (input.addressFilter.trim()) count += 1;
  if (input.amountMin.trim() || input.amountMax.trim()) count += 1;
  return count;
}
