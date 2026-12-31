"use client";

import {
  ArrowUpDown,
  ChevronDown,
  Columns3,
  Inbox,
  Layers,
  List,
  Loader2,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { crmFetch, periodStartIso } from "@/components/crm/crm-api";
import { DealDrawer } from "@/components/crm/deal-drawer";
import { DealsKanban } from "@/components/crm/deals-kanban";
import { DealsList } from "@/components/crm/deals-list";
import {
  HandoffDealModal,
  type HandoffModalConfirmPayload,
} from "@/components/crm/handoff-deal-modal";
import { toast } from "@/components/ui/toaster";
import {
  CRM_DEAL_SORT_DROPDOWN_KEYS,
  countActivePopoverFilters,
  normalizeDealSort,
  sortDeals,
  type CrmDealSortKey,
} from "@/lib/crm/deal-filters";
import type { CrmFieldDefinition, CrmTeamMember } from "@/lib/crm/phase3-types";
import { markCrmLeadsSeen } from "@/lib/crm/seen";
import {
  applyCurrencyAmountDelta,
  applyProjectDealDeltaToKpi,
  applySalesPaidDeltaToKpi,
  filterPipelinesByKind,
  formatMultiCurrencyAmounts,
  resolveWinHandoffFlow,
  todayIsoDate,
} from "@/lib/crm/projects";
import {
  CRM_SOURCES,
  type CrmContact,
  type CrmDeal,
  type CrmDealsKpi,
  type CrmDealsPageResult,
  type CrmDealsStatusCounts,
  type CrmDealStatusFilter,
  type CrmPipeline,
  type CrmProjectsKpi,
  type CrmStage,
  type CrmStageStats,
  type CrmStageType,
  type CrmWorkspaceAgent,
} from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { CrmScope } from "@/lib/team-permissions";

const PERIOD_IDS = ["all", "today", "7d", "30d", "custom"] as const;

const SOURCE_IDS = [
  "",
  "site",
  "quiz",
  "voice_agent",
  "chat_agent",
  "telephony",
  "import",
  "manual",
  "webhook",
  "facebook_lead_ads",
  "meta_lead_ads",
] as const;

const STORAGE_VIEW_KEY = "strike_crm_view_mode";
const STORAGE_SORT_KEY = "strike_crm_deal_sort";
const STORAGE_PAGE_SIZE_KEY = "strike_crm_list_page_size";

export type DealsFilterSnapshot = {
  pipelineId: string;
  q: string;
  source: string;
  dateFrom: string;
  dateTo: string;
  ownerId: string;
  agentId: string;
  tag: string;
  address: string;
  stageIds: string[];
  amountMin: string;
  amountMax: string;
  sort: CrmDealSortKey;
};

type DealsViewProps = {
  mode?: "sales" | "projects";
  viewerId: string;
  actorId?: string;
  crmScope?: CrmScope;
  canDeleteDeals?: boolean;
  pipelines: CrmPipeline[];
  allPipelines?: CrmPipeline[];
  activePipelineId: string;
  defaultCurrency?: string;
  teamMembers?: CrmTeamMember[];
  agents?: CrmWorkspaceAgent[];
  dealFieldDefinitions?: CrmFieldDefinition[];
  telephonyEnabled?: boolean;
  refreshNonce: number;
  onSelectPipeline: (pipelineId: string) => void;
  onQuickCreateDeal: (stageId?: string | null) => void;
  onFiltersChange: (filters: DealsFilterSnapshot) => void;
  onTasksChanged?: () => void;
  onOpenRelatedDeal?: (dealId: string) => void;
  onProjectsMutated?: () => void;
};

const EMPTY_KPI: CrmDealsKpi = {
  totalActiveCount: 0,
  totalActiveAmount: 0,
  newCount: 0,
  inProgressCount: 0,
  wonCount: 0,
  wonAmount: 0,
  lostCount: 0,
  paidAmount: 0,
  paidByCurrency: {},
};

const EMPTY_PROJECTS_KPI: CrmProjectsKpi = {
  activeCount: 0,
  contractAmount: 0,
  paidAmount: 0,
  remainingAmount: 0,
  overdueCount: 0,
};

const EMPTY_COUNTS: CrmDealsStatusCounts = {
  open: 0,
  won: 0,
  lost: 0,
};

function matchesStatusFilter(
  stageType: CrmStageType,
  filter: CrmDealStatusFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "open") return stageType === "active";
  if (filter === "won") return stageType === "won";
  return stageType === "lost";
}

function parseNumericDraft(value: string): string {
  const clean = value.replace(/\s+/g, "").replace(",", ".").trim();
  if (!clean) return "";
  const num = Number(clean);
  return Number.isFinite(num) && num >= 0 ? String(num) : "";
}

export function DealsView({
  mode = "sales",
  viewerId,
  actorId,
  crmScope = "all",
  canDeleteDeals = true,
  pipelines,
  allPipelines,
  activePipelineId,
  defaultCurrency = "USD",
  teamMembers = [],
  agents = [],
  dealFieldDefinitions = [],
  telephonyEnabled = false,
  refreshNonce,
  onSelectPipeline,
  onQuickCreateDeal,
  onFiltersChange,
  onTasksChanged,
  onOpenRelatedDeal,
  onProjectsMutated,
}: DealsViewProps) {
  const { locale, t } = useI18n();
  const isProjectsMode = mode === "projects";
  const [viewMode, setViewMode] = useState<"kanban" | "list">("kanban");
  const [sort, setSort] = useState<CrmDealSortKey>("created_desc");
  const [pageSize, setPageSize] = useState<number>(50);
  const [page, setPage] = useState<number>(1);

  const [statusFilter, setStatusFilter] = useState<CrmDealStatusFilter>("open");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [source, setSource] = useState("");
  const [period, setPeriod] = useState<string>("all");
  const [customDateFrom, setCustomDateFrom] = useState("");
  const [customDateTo, setCustomDateTo] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [addressInput, setAddressInput] = useState("");
  const [debouncedAddress, setDebouncedAddress] = useState("");
  const [amountMinInput, setAmountMinInput] = useState("");
  const [amountMaxInput, setAmountMaxInput] = useState("");
  const [debouncedAmountMin, setDebouncedAmountMin] = useState("");
  const [debouncedAmountMax, setDebouncedAmountMax] = useState("");
  const [taskStatus, setTaskStatus] = useState<"all" | "overdue" | "no_task">("all");
  const [projectFilter, setProjectFilter] = useState<"" | "overdue_deadline" | "has_balance">("");
  const [stageFilterIds, setStageFilterIds] = useState<string[]>([]);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersPopoverRef = useRef<HTMLDivElement | null>(null);

  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [stageStats, setStageStats] = useState<Record<string, CrmStageStats>>({});
  const [kpi, setKpi] = useState<CrmDealsKpi>(EMPTY_KPI);
  const [projectsKpi, setProjectsKpi] = useState<CrmProjectsKpi>(EMPTY_PROJECTS_KPI);
  const [statusCounts, setStatusCounts] = useState<CrmDealsStatusCounts>(EMPTY_COUNTS);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadedPipelineId, setLoadedPipelineId] = useState("");
  const [loadedUrl, setLoadedUrl] = useState("");
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState<number | null>(null);
  const dealSaveSeqRef = useRef<Map<string, number>>(new Map());

  const [openDealId, setOpenDealId] = useState<string | null>(null);
  const [openDealOverride, setOpenDealOverride] = useState<CrmDeal | null>(null);
  const [lostPrompt, setLostPrompt] = useState<{
    deal: CrmDeal;
    targetStage: CrmStage;
  } | null>(null);
  const [winHandoffPrompt, setWinHandoffPrompt] = useState<{
    deal: CrmDeal;
    targetStage: CrmStage;
  } | null>(null);
  const [winHandoffSubmitting, setWinHandoffSubmitting] = useState(false);
  const [winHandoffError, setWinHandoffError] = useState("");

  // Восстановление viewMode / sort / pageSize из localStorage без расхождения гидрации
  useEffect(() => {
    if (typeof window === "undefined") return;
    queueMicrotask(() => {
      try {
        const savedView = window.localStorage.getItem(STORAGE_VIEW_KEY);
        if (savedView === "kanban" || savedView === "list") {
          setViewMode(savedView);
        }
        const savedSort = window.localStorage.getItem(STORAGE_SORT_KEY);
        if (savedSort) {
          setSort(normalizeDealSort(savedSort));
        }
        const savedPageSize = Number(window.localStorage.getItem(STORAGE_PAGE_SIZE_KEY));
        if (savedPageSize === 25 || savedPageSize === 50 || savedPageSize === 100) {
          setPageSize(savedPageSize);
        }
      } catch {
        // Ignore storage errors (private mode, etc.)
      }
    });
  }, []);

  const updateViewMode = useCallback(
    (next: "kanban" | "list") => {
      setViewMode(next);
      setPage(1);
      if (next === "kanban" && statusFilter === "all") {
        setStatusFilter("open");
      }
      try {
        window.localStorage.setItem(STORAGE_VIEW_KEY, next);
      } catch {
        // ignore
      }
    },
    [statusFilter],
  );

  const updateSort = useCallback((next: CrmDealSortKey) => {
    setSort(next);
    setPage(1);
    try {
      window.localStorage.setItem(STORAGE_SORT_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const updatePageSize = useCallback((nextSize: number) => {
    const safe = nextSize === 25 || nextSize === 100 ? nextSize : 50;
    setPageSize(safe);
    setPage(1);
    try {
      window.localStorage.setItem(STORAGE_PAGE_SIZE_KEY, String(safe));
    } catch {
      // ignore
    }
  }, []);

  const effectiveDateFrom = useMemo(() => {
    if (period === "custom") return customDateFrom.trim();
    return periodStartIso(period);
  }, [period, customDateFrom]);

  const effectiveDateTo = useMemo(() => {
    if (period === "custom") return customDateTo.trim();
    return "";
  }, [period, customDateTo]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAddress(addressInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [addressInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAmountMin(parseNumericDraft(amountMinInput));
      setDebouncedAmountMax(parseNumericDraft(amountMaxInput));
      setPage(1);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [amountMinInput, amountMaxInput]);

  useEffect(() => {
    if (!filtersOpen) return;
    function onDocMouseDown(event: MouseEvent) {
      if (filtersPopoverRef.current && !filtersPopoverRef.current.contains(event.target as Node)) {
        setFiltersOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setFiltersOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [filtersOpen]);

  useEffect(() => {
    onFiltersChange({
      pipelineId: activePipelineId,
      q: debouncedQuery,
      source,
      dateFrom: effectiveDateFrom,
      dateTo: effectiveDateTo,
      ownerId: ownerFilter,
      agentId: agentFilter,
      tag: tagFilter,
      address: debouncedAddress,
      stageIds: stageFilterIds,
      amountMin: debouncedAmountMin,
      amountMax: debouncedAmountMax,
      sort,
    });
  }, [
    activePipelineId,
    debouncedQuery,
    source,
    effectiveDateFrom,
    effectiveDateTo,
    ownerFilter,
    agentFilter,
    tagFilter,
    debouncedAddress,
    stageFilterIds,
    debouncedAmountMin,
    debouncedAmountMax,
    sort,
    onFiltersChange,
  ]);

  const activePipeline =
    pipelines.find((p) => p.id === activePipelineId) ?? pipelines[0] ?? null;
  const projectPipelines = useMemo(
    () => filterPipelinesByKind(allPipelines ?? pipelines, "projects"),
    [allPipelines, pipelines],
  );

  const showingClosedList =
    viewMode === "kanban" && (statusFilter === "won" || statusFilter === "lost");
  const isTableMode = viewMode === "list" || showingClosedList;

  const buildDealsUrl = useCallback(
    (requestedPage: number) => {
      const params = new URLSearchParams();
      params.set("pipelineId", activePipelineId);
      params.set("view", isTableMode ? "list" : "kanban");
      params.set("status", statusFilter);
      params.set("sort", sort);
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (source) params.set("source", source);
      if (ownerFilter) params.set("ownerId", ownerFilter);
      if (agentFilter) params.set("agentId", agentFilter);
      if (tagFilter) params.set("tag", tagFilter);
      if (debouncedAddress) params.set("address", debouncedAddress);
      if (debouncedAmountMin) params.set("amountMin", debouncedAmountMin);
      if (debouncedAmountMax) params.set("amountMax", debouncedAmountMax);
      if ((statusFilter === "open" || statusFilter === "all") && taskStatus !== "all") {
        params.set("taskStatus", taskStatus);
      }
      if (isProjectsMode && projectFilter) {
        params.set("projectFilter", projectFilter);
      }
      if (effectiveDateFrom) params.set("dateFrom", effectiveDateFrom);
      if (effectiveDateTo) params.set("dateTo", effectiveDateTo);
      if (stageFilterIds.length > 0) params.set("stageIds", stageFilterIds.join(","));
      if (isTableMode) {
        const offset = Math.max(0, (requestedPage - 1) * pageSize);
        params.set("limit", String(pageSize));
        params.set("offset", String(offset));
      } else {
        params.set("limit", "1000");
        params.set("offset", "0");
      }
      return `/api/crm/deals?${params.toString()}`;
    },
    [
      activePipelineId,
      isTableMode,
      statusFilter,
      sort,
      debouncedQuery,
      source,
      ownerFilter,
      agentFilter,
      tagFilter,
      debouncedAddress,
      debouncedAmountMin,
      debouncedAmountMax,
      taskStatus,
      isProjectsMode,
      projectFilter,
      effectiveDateFrom,
      effectiveDateTo,
      stageFilterIds,
      pageSize,
    ],
  );

  const currentRequestUrl = useMemo(
    () => (activePipelineId ? buildDealsUrl(page) : ""),
    [activePipelineId, buildDealsUrl, page],
  );

  const loadDeals = useCallback(
    async (requestedPage = page) => {
      if (!activePipelineId) return;
      const reqUrl = buildDealsUrl(requestedPage);
      setLoading(true);
      setError("");

      try {
        const res = await crmFetch<CrmDealsPageResult>(reqUrl);
        setDeals(res.deals);
        setStageStats(res.stageStats);
        setKpi(res.kpi);
        if (res.projectsKpi) setProjectsKpi(res.projectsKpi);
        setStatusCounts(
          res.counts ?? {
            open: res.kpi.totalActiveCount,
            won: res.kpi.wonCount,
            lost: res.kpi.lostCount,
          },
        );
        setTotalCount(
          typeof res.totalCount === "number"
            ? res.totalCount
            : isTableMode
              ? res.counts
                ? statusFilter === "won"
                  ? res.counts.won
                  : statusFilter === "lost"
                    ? res.counts.lost
                    : statusFilter === "open"
                      ? res.counts.open
                      : res.counts.open + res.counts.won + res.counts.lost
                : res.deals.length
              : res.deals.length,
        );
        if (Array.isArray(res.availableTags)) {
          setAvailableTags(res.availableTags);
        }
        setLoadedPipelineId(activePipelineId);
        setLoadedUrl(reqUrl);
        setNowMs(Date.now());
      } catch (err) {
        setError(err instanceof Error ? err.message : t("crm.errors.loadDeals"));
      } finally {
        setLoading(false);
      }
    },
    [activePipelineId, buildDealsUrl, isTableMode, page, statusFilter, t],
  );

  useEffect(() => {
    if (!activePipelineId || !currentRequestUrl) return;
    const controller = new AbortController();
    void crmFetch<CrmDealsPageResult>(currentRequestUrl, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setDeals(res.deals);
        setStageStats(res.stageStats);
        setKpi(res.kpi);
        if (res.projectsKpi) setProjectsKpi(res.projectsKpi);
        setStatusCounts(
          res.counts ?? {
            open: res.kpi.totalActiveCount,
            won: res.kpi.wonCount,
            lost: res.kpi.lostCount,
          },
        );
        setTotalCount(
          typeof res.totalCount === "number" ? res.totalCount : res.deals.length,
        );
        if (Array.isArray(res.availableTags)) {
          setAvailableTags(res.availableTags);
        }
        setLoadedPipelineId(activePipelineId);
        setLoadedUrl(currentRequestUrl);
        setNowMs(Date.now());
        setError("");
        setLoading(false);

        if (viewerId) {
          const newest = res.deals.reduce(
            (max, d) => Math.max(max, Date.parse(d.createdAt) || 0),
            0,
          );
          markCrmLeadsSeen(viewerId, new Date(Math.max(Date.now(), newest)).toISOString());
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.errors.loadDeals"));
        setLoading(false);
      });
    return () => controller.abort();
  }, [activePipelineId, currentRequestUrl, viewerId, refreshNonce, t]);

  const stagePositionById = useMemo(
    () => new Map((activePipeline?.stages ?? []).map((s) => [s.id, s.position])),
    [activePipeline],
  );

  const activeStageIdSet = useMemo(
    () =>
      new Set(
        (activePipeline?.stages ?? [])
          .filter((s) => s.stageType === "active")
          .map((s) => s.id),
      ),
    [activePipeline],
  );

  const lostStageIdSet = useMemo(
    () =>
      new Set(
        (activePipeline?.stages ?? [])
          .filter((s) => s.stageType === "lost")
          .map((s) => s.id),
      ),
    [activePipeline],
  );

  const displayDeals = useMemo(
    () => sortDeals(deals, sort, { stagePositionById, locale }),
    [deals, sort, stagePositionById, locale],
  );

  const patchDealLocal = useCallback(
    (dealId: string, updater: (deal: CrmDeal) => CrmDeal) => {
      const prevDeal =
        deals.find((d) => d.id === dealId) ??
        (openDealOverride?.id === dealId ? openDealOverride : null);
      const nextDeal = prevDeal ? updater(prevDeal) : null;

      setDeals((curr) => curr.map((d) => (d.id === dealId ? updater(d) : d)));
      setOpenDealOverride((prev) => (prev?.id === dealId ? updater(prev) : prev));

      if (prevDeal && nextDeal) {
        if (isProjectsMode) {
          const todayIso = nowMs ? todayIsoDate(new Date(nowMs)) : todayIsoDate();
          setProjectsKpi((curr) =>
            applyProjectDealDeltaToKpi(curr, prevDeal, nextDeal, activeStageIdSet, todayIso),
          );
        }
        const prevAmount = prevDeal.amount;
        const nextAmount = nextDeal.amount;
        const prevCurrency = prevDeal.currency || defaultCurrency;
        const nextCurrency = nextDeal.currency || defaultCurrency;
        const amountDelta = nextAmount - prevAmount;
        const currencyChanged = prevCurrency !== nextCurrency;
        const paidChanged =
          (prevDeal.paymentSummary?.paidTotal ?? 0) !== (nextDeal.paymentSummary?.paidTotal ?? 0);
        if (amountDelta !== 0 || currencyChanged) {
          setStageStats((curr) => {
            const stat = curr[prevDeal.stageId];
            if (!stat) return curr;
            let nextByCurrency = applyCurrencyAmountDelta(
              stat.amountsByCurrency,
              prevCurrency,
              -prevAmount,
            );
            nextByCurrency = applyCurrencyAmountDelta(nextByCurrency, nextCurrency, nextAmount);
            return {
              ...curr,
              [prevDeal.stageId]: {
                ...stat,
                totalAmount: Math.max(0, Math.round((stat.totalAmount + amountDelta) * 100) / 100),
                amountsByCurrency: nextByCurrency,
              },
            };
          });
        }
        if (amountDelta !== 0 || currencyChanged || (!isProjectsMode && paidChanged)) {
          const stageType = activePipeline?.stages.find((s) => s.id === prevDeal.stageId)?.stageType;
          setKpi((curr) => {
            let next = curr;
            if (amountDelta !== 0 || currencyChanged) {
              if (stageType === "active") {
                let nextMap = applyCurrencyAmountDelta(
                  curr.activeAmountsByCurrency,
                  prevCurrency,
                  -prevAmount,
                );
                nextMap = applyCurrencyAmountDelta(nextMap, nextCurrency, nextAmount);
                next = {
                  ...curr,
                  totalActiveAmount: Math.max(
                    0,
                    Math.round((curr.totalActiveAmount + amountDelta) * 100) / 100,
                  ),
                  activeAmountsByCurrency: nextMap,
                };
              } else if (stageType === "won") {
                let nextMap = applyCurrencyAmountDelta(
                  curr.wonAmountsByCurrency,
                  prevCurrency,
                  -prevAmount,
                );
                nextMap = applyCurrencyAmountDelta(nextMap, nextCurrency, nextAmount);
                next = {
                  ...curr,
                  wonAmount: Math.max(0, Math.round((curr.wonAmount + amountDelta) * 100) / 100),
                  wonAmountsByCurrency: nextMap,
                };
              }
            }
            if (!isProjectsMode) {
              next = applySalesPaidDeltaToKpi(next, prevDeal, nextDeal, lostStageIdSet, defaultCurrency);
            }
            return next;
          });
        }
      }
    },
    [
      activePipeline,
      activeStageIdSet,
      deals,
      defaultCurrency,
      isProjectsMode,
      lostStageIdSet,
      nowMs,
      openDealOverride,
    ],
  );

  const applyDealAggregateDelta = useCallback(
    (fromDeal: CrmDeal | null, toDeal: CrmDeal | null) => {
      if (!fromDeal && !toDeal) return;
      const todayIso = nowMs ? todayIsoDate(new Date(nowMs)) : todayIsoDate();

      if (isProjectsMode) {
        setProjectsKpi((curr) =>
          applyProjectDealDeltaToKpi(curr, fromDeal, toDeal, activeStageIdSet, todayIso),
        );
      }

      const stageTypeOf = (stageId: string): CrmStageType =>
        activePipeline?.stages.find((s) => s.id === stageId)?.stageType ?? "active";
      const firstActiveStageId =
        activePipeline?.stages.find((s) => s.stageType === "active")?.id ?? null;

      if (fromDeal && toDeal && fromDeal.stageId === toDeal.stageId) {
        const prevCurrency = fromDeal.currency || defaultCurrency;
        const nextCurrency = toDeal.currency || defaultCurrency;
        const amountDelta = toDeal.amount - fromDeal.amount;
        const currencyChanged = prevCurrency !== nextCurrency;
        const paidChanged =
          (fromDeal.paymentSummary?.paidTotal ?? 0) !== (toDeal.paymentSummary?.paidTotal ?? 0);

        if (amountDelta !== 0 || currencyChanged) {
          setStageStats((curr) => {
            const stat = curr[fromDeal.stageId];
            if (!stat) return curr;
            let nextByCurrency = applyCurrencyAmountDelta(
              stat.amountsByCurrency,
              prevCurrency,
              -fromDeal.amount,
            );
            nextByCurrency = applyCurrencyAmountDelta(nextByCurrency, nextCurrency, toDeal.amount);
            return {
              ...curr,
              [fromDeal.stageId]: {
                ...stat,
                totalAmount: Math.max(0, Math.round((stat.totalAmount + amountDelta) * 100) / 100),
                amountsByCurrency: nextByCurrency,
              },
            };
          });
        }

        if (amountDelta !== 0 || currencyChanged || (!isProjectsMode && paidChanged)) {
          const stageType = stageTypeOf(fromDeal.stageId);
          setKpi((curr) => {
            let next = curr;
            if (amountDelta !== 0 || currencyChanged) {
              if (stageType === "active") {
                let nextMap = applyCurrencyAmountDelta(
                  curr.activeAmountsByCurrency,
                  prevCurrency,
                  -fromDeal.amount,
                );
                nextMap = applyCurrencyAmountDelta(nextMap, nextCurrency, toDeal.amount);
                next = {
                  ...next,
                  totalActiveAmount: Math.max(
                    0,
                    Math.round((next.totalActiveAmount + amountDelta) * 100) / 100,
                  ),
                  activeAmountsByCurrency: nextMap,
                };
              } else if (stageType === "won") {
                let nextMap = applyCurrencyAmountDelta(
                  curr.wonAmountsByCurrency,
                  prevCurrency,
                  -fromDeal.amount,
                );
                nextMap = applyCurrencyAmountDelta(nextMap, nextCurrency, toDeal.amount);
                next = {
                  ...next,
                  wonAmount: Math.max(0, Math.round((next.wonAmount + amountDelta) * 100) / 100),
                  wonAmountsByCurrency: nextMap,
                };
              }
            }
            if (!isProjectsMode) {
              next = applySalesPaidDeltaToKpi(
                next,
                fromDeal,
                toDeal,
                lostStageIdSet,
                defaultCurrency,
              );
            }
            return next;
          });
        }
        return;
      }

      // Cross-stage transition, removal (toDeal === null), or addition (fromDeal === null)
      setStageStats((curr) => {
        const next = { ...curr };
        if (fromDeal) {
          const fromCurrency = fromDeal.currency || defaultCurrency;
          const stat = next[fromDeal.stageId];
          if (stat) {
            next[fromDeal.stageId] = {
              count: Math.max(0, stat.count - 1),
              totalAmount: Math.max(
                0,
                Math.round((stat.totalAmount - fromDeal.amount) * 100) / 100,
              ),
              amountsByCurrency: applyCurrencyAmountDelta(
                stat.amountsByCurrency,
                fromCurrency,
                -fromDeal.amount,
              ),
            };
          }
        }
        if (toDeal) {
          const toCurrency = toDeal.currency || defaultCurrency;
          const stat = next[toDeal.stageId] ?? { count: 0, totalAmount: 0, amountsByCurrency: {} };
          next[toDeal.stageId] = {
            count: stat.count + 1,
            totalAmount: Math.round((stat.totalAmount + toDeal.amount) * 100) / 100,
            amountsByCurrency: applyCurrencyAmountDelta(
              stat.amountsByCurrency,
              toCurrency,
              toDeal.amount,
            ),
          };
        }
        return next;
      });

      const fromType = fromDeal ? stageTypeOf(fromDeal.stageId) : null;
      const toType = toDeal ? stageTypeOf(toDeal.stageId) : null;

      setKpi((curr) => {
        let next = { ...curr };
        if (fromDeal && fromType) {
          const fromCurrency = fromDeal.currency || defaultCurrency;
          if (fromType === "active") {
            next.totalActiveCount = Math.max(0, next.totalActiveCount - 1);
            next.totalActiveAmount = Math.max(
              0,
              Math.round((next.totalActiveAmount - fromDeal.amount) * 100) / 100,
            );
            next.activeAmountsByCurrency = applyCurrencyAmountDelta(
              next.activeAmountsByCurrency,
              fromCurrency,
              -fromDeal.amount,
            );
            if (firstActiveStageId && fromDeal.stageId === firstActiveStageId) {
              next.newCount = Math.max(0, next.newCount - 1);
            } else {
              next.inProgressCount = Math.max(0, next.inProgressCount - 1);
            }
          } else if (fromType === "won") {
            next.wonCount = Math.max(0, next.wonCount - 1);
            next.wonAmount = Math.max(
              0,
              Math.round((next.wonAmount - fromDeal.amount) * 100) / 100,
            );
            next.wonAmountsByCurrency = applyCurrencyAmountDelta(
              next.wonAmountsByCurrency,
              fromCurrency,
              -fromDeal.amount,
            );
          } else if (fromType === "lost") {
            next.lostCount = Math.max(0, next.lostCount - 1);
          }
        }
        if (toDeal && toType) {
          const toCurrency = toDeal.currency || defaultCurrency;
          if (toType === "active") {
            next.totalActiveCount += 1;
            next.totalActiveAmount = Math.round((next.totalActiveAmount + toDeal.amount) * 100) / 100;
            next.activeAmountsByCurrency = applyCurrencyAmountDelta(
              next.activeAmountsByCurrency,
              toCurrency,
              toDeal.amount,
            );
            if (firstActiveStageId && toDeal.stageId === firstActiveStageId) {
              next.newCount += 1;
            } else {
              next.inProgressCount += 1;
            }
          } else if (toType === "won") {
            next.wonCount += 1;
            next.wonAmount = Math.round((next.wonAmount + toDeal.amount) * 100) / 100;
            next.wonAmountsByCurrency = applyCurrencyAmountDelta(
              next.wonAmountsByCurrency,
              toCurrency,
              toDeal.amount,
            );
          } else if (toType === "lost") {
            next.lostCount += 1;
          }
        }
        if (!isProjectsMode) {
          next = applySalesPaidDeltaToKpi(
            next,
            fromDeal,
            toDeal,
            lostStageIdSet,
            defaultCurrency,
          );
        }
        return next;
      });

      if (fromType !== toType) {
        setStatusCounts((curr) => {
          const next = { ...curr };
          if (fromType === "active") next.open = Math.max(0, next.open - 1);
          else if (fromType === "won") next.won = Math.max(0, next.won - 1);
          else if (fromType === "lost") next.lost = Math.max(0, next.lost - 1);

          if (toType === "active") next.open += 1;
          else if (toType === "won") next.won += 1;
          else if (toType === "lost") next.lost += 1;
          return next;
        });
      }
    },
    [activePipeline, activeStageIdSet, defaultCurrency, isProjectsMode, lostStageIdSet, nowMs],
  );

  const saveDeal = useCallback(
    async (
      dealId: string,
      patch: Record<string, unknown>,
      optimistic?: (deal: CrmDeal) => CrmDeal,
    ) => {
      const nextSeq = (dealSaveSeqRef.current.get(dealId) ?? 0) + 1;
      dealSaveSeqRef.current.set(dealId, nextSeq);

      const prevDeal =
        deals.find((d) => d.id === dealId) ??
        (openDealOverride?.id === dealId ? openDealOverride : null);
      let appliedDeal: CrmDeal | null = prevDeal;

      if (optimistic && prevDeal) {
        const optDeal = optimistic(prevDeal);
        appliedDeal = optDeal;
        setDeals((curr) => curr.map((d) => (d.id === dealId ? optDeal : d)));
        setOpenDealOverride((prev) => (prev?.id === dealId ? optDeal : prev));
        applyDealAggregateDelta(prevDeal, optDeal);
      }
      try {
        const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        // Ignore stale responses if a newer PATCH for this deal was dispatched while in-flight
        if (dealSaveSeqRef.current.get(dealId) !== nextSeq) {
          return res.deal;
        }
        if (res.deal.pipelineId !== activePipelineId) {
          setDeals((curr) => curr.filter((d) => d.id !== dealId));
          setOpenDealOverride((prev) => (prev?.id === dealId ? res.deal : prev));
          if (appliedDeal) {
            applyDealAggregateDelta(appliedDeal, null);
          }
          onProjectsMutated?.();
          return res.deal;
        }
        setDeals((curr) =>
          curr.map((d) => {
            if (d.id !== dealId) return d;
            return {
              ...res.deal,
              paymentSummary: res.deal.paymentSummary ?? d.paymentSummary,
              checklistProgress: res.deal.checklistProgress ?? d.checklistProgress,
              linkedProject: res.deal.linkedProject ?? d.linkedProject,
            };
          }),
        );
        setOpenDealOverride((prev) =>
          prev?.id === dealId
            ? {
                ...res.deal,
                paymentSummary: res.deal.paymentSummary ?? prev.paymentSummary,
                checklistProgress: res.deal.checklistProgress ?? prev.checklistProgress,
                linkedProject: res.deal.linkedProject ?? prev.linkedProject,
              }
            : prev,
        );
        if (appliedDeal) {
          const mergedServerDeal: CrmDeal = {
            ...res.deal,
            paymentSummary: res.deal.paymentSummary ?? appliedDeal.paymentSummary,
            checklistProgress: res.deal.checklistProgress ?? appliedDeal.checklistProgress,
            linkedProject: res.deal.linkedProject ?? appliedDeal.linkedProject,
          };
          applyDealAggregateDelta(appliedDeal, mergedServerDeal);
        }
        return res.deal;
      } catch (err) {
        // Only rollback if no newer mutation for this deal has taken over
        if (dealSaveSeqRef.current.get(dealId) === nextSeq) {
          if (prevDeal && appliedDeal && appliedDeal !== prevDeal) {
            setDeals((curr) => curr.map((d) => (d.id === dealId ? prevDeal : d)));
            setOpenDealOverride((prev) => (prev?.id === dealId ? prevDeal : prev));
            applyDealAggregateDelta(appliedDeal, prevDeal);
          }
          setError(err instanceof Error ? err.message : t("crm.errors.updateDeal"));
        }
        return null;
      }
    },
    [activePipelineId, applyDealAggregateDelta, deals, onProjectsMutated, openDealOverride, t],
  );

  const commitStageMove = useCallback(
    async (
      deal: CrmDeal,
      targetStage: CrmStage,
      lostReason?: string | null,
      opts?: {
        reopen?: boolean;
        handoff?:
          | { action: "skip" }
          | {
              action: "create";
              targetPipelineId: string;
              targetStageId: string | null;
              amount: number;
              ownerId: string | null;
              ownerName: string | null;
            };
      },
    ): Promise<boolean> => {
      if (!activePipeline) return false;
      const nextSeq = (dealSaveSeqRef.current.get(deal.id) ?? 0) + 1;
      dealSaveSeqRef.current.set(deal.id, nextSeq);

      const nextAmount =
        opts?.handoff?.action === "create" ? opts.handoff.amount : deal.amount;
      const staysInCurrentFilter = matchesStatusFilter(targetStage.stageType, statusFilter);
      const updatedDeal: CrmDeal = {
        ...deal,
        amount: nextAmount,
        ownerId: opts?.handoff?.action === "create" ? opts.handoff.ownerId : deal.ownerId,
        ownerName:
          opts?.handoff?.action === "create"
            ? opts.handoff.ownerName ?? deal.ownerName
            : deal.ownerName,
        stageId: targetStage.id,
        closedAt: targetStage.stageType === "active" ? null : new Date().toISOString(),
        lostReason: targetStage.stageType === "lost" ? lostReason ?? null : null,
      };

      setDeals((curr) => {
        if (!staysInCurrentFilter) {
          return curr.filter((d) => d.id !== deal.id);
        }
        return curr.map((d) => (d.id === deal.id ? updatedDeal : d));
      });
      if (openDealId === deal.id) {
        setOpenDealOverride(staysInCurrentFilter ? null : updatedDeal);
      }
      applyDealAggregateDelta(deal, updatedDeal);

      try {
        const res = await crmFetch<{ deal: CrmDeal; handoffProject?: CrmDeal }>(`/api/crm/deals/${deal.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            stageId: targetStage.id,
            ...(opts?.reopen ? { status: "open" } : {}),
            ...(targetStage.stageType === "lost" ? { lostReason: lostReason ?? null } : {}),
            ...(opts?.handoff ? { handoff: opts.handoff } : {}),
          }),
        });
        if (dealSaveSeqRef.current.get(deal.id) !== nextSeq) {
          return true;
        }
        const mergedRes: CrmDeal = {
          ...res.deal,
          paymentSummary: res.deal.paymentSummary ?? updatedDeal.paymentSummary,
          checklistProgress: res.deal.checklistProgress ?? updatedDeal.checklistProgress,
          linkedProject: res.deal.linkedProject ?? updatedDeal.linkedProject,
        };
        setDeals((curr) => {
          if (!staysInCurrentFilter) {
            return curr.filter((d) => d.id !== deal.id);
          }
          return curr.map((d) => (d.id === deal.id ? mergedRes : d));
        });
        if (openDealId === deal.id) {
          setOpenDealOverride(staysInCurrentFilter ? null : mergedRes);
        }
        applyDealAggregateDelta(updatedDeal, mergedRes);
        if (res.handoffProject) {
          const createdProjectId = res.handoffProject.id;
          toast.success(
            opts?.handoff?.action === "create"
              ? t("crm.projects.handoffManualToast", { title: res.handoffProject.title })
              : t("crm.projects.handoffAutoToast", { title: res.handoffProject.title }),
            {
              action: onOpenRelatedDeal
                ? {
                    label: t("crm.projects.openProjectLink"),
                    onClick: () => onOpenRelatedDeal(createdProjectId),
                  }
                : undefined,
            },
          );
          onProjectsMutated?.();
        }
        return true;
      } catch (err) {
        if (dealSaveSeqRef.current.get(deal.id) === nextSeq) {
          setDeals((curr) => {
            if (curr.some((d) => d.id === deal.id)) {
              return curr.map((d) => (d.id === deal.id ? deal : d));
            }
            return [deal, ...curr];
          });
          if (openDealId === deal.id) {
            setOpenDealOverride(null);
          }
          applyDealAggregateDelta(updatedDeal, deal);
          const msg = err instanceof Error ? err.message : t("crm.errors.moveDeal");
          setError(msg);
          if (opts?.handoff?.action === "create") {
            setWinHandoffError(msg);
          }
        }
        return false;
      }
    },
    [
      activePipeline,
      applyDealAggregateDelta,
      onOpenRelatedDeal,
      onProjectsMutated,
      openDealId,
      statusFilter,
      t,
    ],
  );

  function handleMoveDeal(deal: CrmDeal, targetStage: CrmStage) {
    if (deal.stageId === targetStage.id) return;
    if (targetStage.stageType === "lost") {
      setLostPrompt({ deal, targetStage });
      return;
    }
    if (targetStage.stageType === "won" && activePipeline) {
      const decision = resolveWinHandoffFlow({
        sourcePipeline: activePipeline,
        projectPipelines,
        alreadyHasLinkedProject: Boolean(deal.linkedProject),
        isAutomatedTransition: false,
      });
      if (decision === "prompt") {
        setWinHandoffError("");
        setWinHandoffPrompt({ deal, targetStage });
        return;
      }
    }
    void commitStageMove(deal, targetStage);
  }

  async function handleConfirmWinHandoff(payload: HandoffModalConfirmPayload) {
    if (!winHandoffPrompt || winHandoffSubmitting) return;
    setWinHandoffSubmitting(true);
    setWinHandoffError("");
    const { deal, targetStage } = winHandoffPrompt;
    const ok = await commitStageMove(deal, targetStage, null, {
      handoff: {
        action: "create",
        targetPipelineId: payload.targetPipelineId,
        targetStageId: payload.targetStageId,
        amount: payload.amount,
        ownerId: payload.ownerId,
        ownerName: payload.ownerName,
      },
    });
    setWinHandoffSubmitting(false);
    if (ok) {
      setWinHandoffPrompt(null);
    }
  }

  async function handleSkipWinHandoff() {
    if (!winHandoffPrompt || winHandoffSubmitting) return;
    setWinHandoffSubmitting(true);
    setWinHandoffError("");
    const { deal, targetStage } = winHandoffPrompt;
    const ok = await commitStageMove(deal, targetStage, null, {
      handoff: { action: "skip" },
    });
    setWinHandoffSubmitting(false);
    if (ok) {
      setWinHandoffPrompt(null);
    }
  }

  const handleReopenDeal = useCallback(
    (deal: CrmDeal) => {
      if (!activePipeline) return;
      const activeStage = activePipeline.stages.find((s) => s.stageType === "active");
      if (!activeStage) return;
      void commitStageMove(deal, activeStage, null, { reopen: true });
    },
    [activePipeline, commitStageMove],
  );

  async function handleDeleteDeal(dealId: string) {
    const target =
      deals.find((d) => d.id === dealId) ??
      (openDealOverride?.id === dealId ? openDealOverride : null);

    await crmFetch(`/api/crm/deals/${dealId}`, { method: "DELETE" });

    setDeals((curr) => curr.filter((d) => d.id !== dealId));

    if (target) {
      if (isProjectsMode) {
        const todayIso = nowMs ? todayIsoDate(new Date(nowMs)) : todayIsoDate();
        setProjectsKpi((curr) =>
          applyProjectDealDeltaToKpi(curr, target, null, activeStageIdSet, todayIso),
        );
      }
      const targetStage = activePipeline?.stages.find((s) => s.id === target.stageId) ?? null;
      const firstActiveStageId =
        activePipeline?.stages.find((s) => s.stageType === "active")?.id ?? null;

      setStageStats((curr) => {
        const stat = curr[target.stageId];
        if (!stat) return curr;
        return {
          ...curr,
          [target.stageId]: {
            count: Math.max(0, stat.count - 1),
            totalAmount: Math.max(
              0,
              Math.round((stat.totalAmount - target.amount) * 100) / 100,
            ),
            amountsByCurrency: applyCurrencyAmountDelta(
              stat.amountsByCurrency,
              target.currency || defaultCurrency,
              -target.amount,
            ),
          },
        };
      });

      setKpi((curr) => {
        let next = { ...curr };
        const targetCurrency = target.currency || defaultCurrency;
        if (targetStage?.stageType === "won") {
          next.wonCount = Math.max(0, next.wonCount - 1);
          next.wonAmount = Math.max(
            0,
            Math.round((next.wonAmount - target.amount) * 100) / 100,
          );
          next.wonAmountsByCurrency = applyCurrencyAmountDelta(
            next.wonAmountsByCurrency,
            targetCurrency,
            -target.amount,
          );
        } else if (targetStage?.stageType === "lost") {
          next.lostCount = Math.max(0, next.lostCount - 1);
        } else {
          next.totalActiveCount = Math.max(0, next.totalActiveCount - 1);
          next.totalActiveAmount = Math.max(
            0,
            Math.round((next.totalActiveAmount - target.amount) * 100) / 100,
          );
          next.activeAmountsByCurrency = applyCurrencyAmountDelta(
            next.activeAmountsByCurrency,
            targetCurrency,
            -target.amount,
          );
          if (firstActiveStageId && target.stageId === firstActiveStageId) {
            next.newCount = Math.max(0, next.newCount - 1);
          } else {
            next.inProgressCount = Math.max(0, next.inProgressCount - 1);
          }
        }
        if (!isProjectsMode) {
          next = applySalesPaidDeltaToKpi(
            next,
            target,
            null,
            lostStageIdSet,
            defaultCurrency,
          );
        }
        return next;
      });

      setStatusCounts((curr) => {
        const next = { ...curr };
        if (targetStage?.stageType === "won") next.won = Math.max(0, next.won - 1);
        else if (targetStage?.stageType === "lost") next.lost = Math.max(0, next.lost - 1);
        else next.open = Math.max(0, next.open - 1);
        return next;
      });
    }

    setOpenDealId(null);
    setOpenDealOverride(null);
    onTasksChanged?.();
    void loadDeals(page);
  }

  function handleContactUpdated(contact: CrmContact) {
    setDeals((curr) =>
      curr.map((d) => (d.contactId === contact.id ? { ...d, contact } : d)),
    );
    setOpenDealOverride((prev) =>
      prev && prev.contactId === contact.id ? { ...prev, contact } : prev,
    );
  }

  function resetAllFilters() {
    setStageFilterIds([]);
    setSource("");
    setPeriod("all");
    setCustomDateFrom("");
    setCustomDateTo("");
    setOwnerFilter("");
    setAgentFilter("");
    setTagFilter("");
    setAddressInput("");
    setDebouncedAddress("");
    setAmountMinInput("");
    setAmountMaxInput("");
    setDebouncedAmountMin("");
    setDebouncedAmountMax("");
    setSearchInput("");
    setDebouncedQuery("");
    setTaskStatus("all");
    setProjectFilter("");
    setPage(1);
  }

  function toggleStageFilter(stageId: string) {
    setStageFilterIds((prev) =>
      prev.includes(stageId) ? prev.filter((id) => id !== stageId) : [...prev, stageId],
    );
    setPage(1);
  }

  const activePopoverCount = countActivePopoverFilters({
    stageIds: stageFilterIds,
    source,
    period,
    customDateFrom,
    customDateTo,
    ownerFilter,
    agentFilter,
    tagFilter,
    addressFilter: debouncedAddress,
    amountMin: debouncedAmountMin,
    amountMax: debouncedAmountMax,
  });

  const activeFilterChips: Array<{ id: string; label: string; onRemove: () => void }> = [];
  if (stageFilterIds.length === 1 && activePipeline) {
    const st = activePipeline.stages.find((s) => s.id === stageFilterIds[0]);
    if (st) {
      activeFilterChips.push({
        id: "stages",
        label: t("crm.filters.chipStage", { value: localizeDefaultCrmLabel(st.name, locale) }),
        onRemove: () => {
          setStageFilterIds([]);
          setPage(1);
        },
      });
    }
  } else if (stageFilterIds.length > 1) {
    activeFilterChips.push({
      id: "stages",
      label: t("crm.filters.chipStagesCount", { count: stageFilterIds.length }),
      onRemove: () => {
        setStageFilterIds([]);
        setPage(1);
      },
    });
  }

  if (source) {
    activeFilterChips.push({
      id: "source",
      label: t("crm.filters.chipSource", {
        value: t(`crm.sources.${source}` as "crm.sources.site"),
      }),
      onRemove: () => {
        setSource("");
        setPage(1);
      },
    });
  }

  if (period === "custom" && (customDateFrom || customDateTo)) {
    const rangeLabel = [customDateFrom || "…", customDateTo || "…"].join(" — ");
    activeFilterChips.push({
      id: "period",
      label: t("crm.filters.chipPeriod", { value: rangeLabel }),
      onRemove: () => {
        setPeriod("all");
        setCustomDateFrom("");
        setCustomDateTo("");
        setPage(1);
      },
    });
  } else if (period !== "all") {
    activeFilterChips.push({
      id: "period",
      label: t("crm.filters.chipPeriod", {
        value: t(`crm.periods.${period}` as "crm.periods.all"),
      }),
      onRemove: () => {
        setPeriod("all");
        setCustomDateFrom("");
        setCustomDateTo("");
        setPage(1);
      },
    });
  }

  if (ownerFilter) {
    const ownerLabel =
      ownerFilter === "unassigned"
        ? t("crm.deals.unassigned")
        : teamMembers.find((m) => m.userId === ownerFilter)?.name ?? ownerFilter;
    activeFilterChips.push({
      id: "owner",
      label: t("crm.filters.chipOwner", { value: ownerLabel }),
      onRemove: () => {
        setOwnerFilter("");
        setPage(1);
      },
    });
  }

  if (agentFilter) {
    const agentLabel =
      agentFilter === "none"
        ? t("crm.filters.noAgent")
        : agents.find((a) => a.id === agentFilter)?.name ?? agentFilter;
    activeFilterChips.push({
      id: "agent",
      label: t("crm.filters.chipAgent", { value: agentLabel }),
      onRemove: () => {
        setAgentFilter("");
        setPage(1);
      },
    });
  }

  if (tagFilter) {
    activeFilterChips.push({
      id: "tag",
      label: t("crm.filters.chipTag", { value: tagFilter }),
      onRemove: () => {
        setTagFilter("");
        setPage(1);
      },
    });
  }

  if (debouncedAddress) {
    activeFilterChips.push({
      id: "address",
      label: t("crm.filters.chipAddress", { value: debouncedAddress }),
      onRemove: () => {
        setAddressInput("");
        setDebouncedAddress("");
        setPage(1);
      },
    });
  }

  if (debouncedAmountMin || debouncedAmountMax) {
    const amountLabel = [debouncedAmountMin || "0", debouncedAmountMax || "∞"].join(" — ");
    activeFilterChips.push({
      id: "amount",
      label: t("crm.filters.chipAmount", { value: amountLabel }),
      onRemove: () => {
        setAmountMinInput("");
        setAmountMaxInput("");
        setDebouncedAmountMin("");
        setDebouncedAmountMax("");
        setPage(1);
      },
    });
  }

  const sortOptions: CrmDealSortKey[] = CRM_DEAL_SORT_DROPDOWN_KEYS.includes(sort)
    ? [...CRM_DEAL_SORT_DROPDOWN_KEYS]
    : [...CRM_DEAL_SORT_DROPDOWN_KEYS, sort];

  const handleOpenDeal = useCallback((dealId: string) => {
    setOpenDealOverride(null);
    setOpenDealId(dealId);
  }, []);

  const isFetching = Boolean(activePipelineId && loadedUrl !== currentRequestUrl);
  const showSkeleton =
    (loading || isFetching) && (deals.length === 0 || loadedPipelineId !== activePipelineId);
  const kanbanResetKey = [
    activePipelineId,
    statusFilter,
    taskStatus,
    projectFilter,
    debouncedQuery,
    source,
    ownerFilter,
    agentFilter,
    tagFilter,
    debouncedAddress,
    debouncedAmountMin,
    debouncedAmountMax,
    effectiveDateFrom,
    effectiveDateTo,
    stageFilterIds.join(","),
  ].join("|");

  const openDeal = openDealId
    ? deals.find((d) => d.id === openDealId) ??
      (openDealOverride?.id === openDealId ? openDealOverride : null)
    : null;
  const dominantCurrency = deals[0]?.currency ?? defaultCurrency;
  const totalAllDeals = statusCounts.open + statusCounts.won + statusCounts.lost;

  return (
    <div className="mt-4">
      {/* Компактная строка KPI */}
      {isProjectsMode ? (
        <div className="grid grid-cols-2 gap-4 rounded-2xl bg-[#ffffff] px-5 py-3.5 ring-1 ring-neutral-200/70 lg:grid-cols-5">
          <KpiCell
            label={t("crm.projects.kpiActive")}
            value={String(projectsKpi.activeCount)}
            loading={showSkeleton}
            onClick={() => {
              setStatusFilter("open");
              setProjectFilter("");
              setTaskStatus("all");
              setPage(1);
            }}
          />
          <KpiCell
            label={t("crm.projects.kpiContractAmount")}
            value={formatMultiCurrencyAmounts(
              projectsKpi.contractByCurrency,
              projectsKpi.contractAmount,
              dominantCurrency,
            )}
            loading={showSkeleton}
          />
          <KpiCell
            label={t("crm.projects.kpiPaid")}
            value={formatMultiCurrencyAmounts(
              projectsKpi.paidByCurrency,
              projectsKpi.paidAmount,
              dominantCurrency,
            )}
            loading={showSkeleton}
            accent={projectsKpi.paidAmount > 0}
          />
          <KpiCell
            label={t("crm.projects.kpiRemaining")}
            value={formatMultiCurrencyAmounts(
              projectsKpi.remainingByCurrency,
              projectsKpi.remainingAmount,
              dominantCurrency,
            )}
            loading={showSkeleton}
            onClick={() => {
              setStatusFilter("open");
              setProjectFilter("has_balance");
              setTaskStatus("all");
              setPage(1);
            }}
          />
          <KpiCell
            label={t("crm.projects.kpiOverdue")}
            value={String(projectsKpi.overdueCount)}
            loading={showSkeleton}
            danger={projectsKpi.overdueCount > 0}
            active={projectFilter === "overdue_deadline"}
            onClick={() => {
              setStatusFilter("open");
              setProjectFilter((prev) =>
                prev === "overdue_deadline" ? "" : "overdue_deadline",
              );
              setTaskStatus("all");
              setPage(1);
            }}
          />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 rounded-2xl bg-[#ffffff] px-5 py-3.5 ring-1 ring-neutral-200/70 lg:grid-cols-5">
          <KpiCell
            label={t("crm.kpi.totalInPipeline")}
            value={String(kpi.totalActiveCount)}
            sub={formatMultiCurrencyAmounts(
              kpi.activeAmountsByCurrency,
              kpi.totalActiveAmount,
              dominantCurrency,
            )}
            loading={showSkeleton}
            onClick={() => {
              setStatusFilter("open");
              setTaskStatus("all");
              setStageFilterIds([]);
              setPage(1);
            }}
          />
          <KpiCell label={t("crm.kpi.new")} value={String(kpi.newCount)} loading={showSkeleton} />
          <KpiCell label={t("crm.kpi.inProgress")} value={String(kpi.inProgressCount)} loading={showSkeleton} />
          <KpiCell
            label={t("crm.kpi.won")}
            value={String(kpi.wonCount)}
            sub={formatMultiCurrencyAmounts(
              kpi.wonAmountsByCurrency,
              kpi.wonAmount,
              dominantCurrency,
            )}
            loading={showSkeleton}
            accent={kpi.wonCount > 0}
            active={statusFilter === "won"}
            onClick={() => {
              setStatusFilter("won");
              setTaskStatus("all");
              setStageFilterIds([]);
              setPage(1);
            }}
          />
          <KpiCell
            label={t("crm.kpi.paid")}
            value={formatMultiCurrencyAmounts(
              kpi.paidByCurrency,
              kpi.paidAmount ?? 0,
              defaultCurrency,
            )}
            loading={showSkeleton}
            accent={
              (kpi.paidAmount ?? 0) > 0 ||
              Object.values(kpi.paidByCurrency ?? {}).some((v) => v > 0)
            }
          />
        </div>
      )}

      {/* Чистая панель управления (первая линия: Воронка · Поиск · Фильтры · Сортировка · Канбан/Список) */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <div className="relative inline-flex shrink-0 items-center">
          <Layers
            className="pointer-events-none absolute left-3 h-4 w-4 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <select
            aria-label={t("crm.filters.pipelineLabel")}
            title={activePipeline ? localizeDefaultCrmLabel(activePipeline.name, locale) : undefined}
            value={activePipeline?.id ?? ""}
            onChange={(e) => {
              setStageFilterIds([]);
              setPage(1);
              onSelectPipeline(e.target.value);
            }}
            className="h-10 w-auto min-w-[220px] max-w-[340px] cursor-pointer appearance-none rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-9 font-sans text-[13.5px] font-medium text-neutral-950 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {localizeDefaultCrmLabel(p.name, locale)}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-3 h-4 w-4 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </div>

        <label className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={
              isProjectsMode
                ? t("crm.projects.searchPlaceholder")
                : t("crm.filters.searchDealsPlaceholder")
            }
            className="h-10 w-full rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-8 font-sans text-[13.5px] text-neutral-950 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
          />
          {searchInput ? (
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={() => {
                setSearchInput("");
                setDebouncedQuery("");
                setPage(1);
              }}
              className="absolute right-2.5 top-1/2 grid h-5 w-5 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </label>

        {/* Кнопка + Popover Фильтров */}
        <div ref={filtersPopoverRef} className="relative shrink-0">
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((prev) => !prev)}
            className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border px-3.5 text-[13px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-neutral-900/5 ${
              filtersOpen || activePopoverCount > 0
                ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                : "border-neutral-200/90 bg-[#ffffff] text-neutral-800 hover:border-neutral-300 hover:bg-neutral-50"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span>{t("crm.filters.filtersButton")}</span>
            {activePopoverCount > 0 ? (
              <span
                className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                  filtersOpen || activePopoverCount > 0
                    ? "bg-strike text-[#ffffff]"
                    : "bg-neutral-100 text-neutral-700"
                }`}
              >
                {activePopoverCount}
              </span>
            ) : null}
          </button>

          {filtersOpen ? (
            <div className="absolute right-0 z-40 mt-2 w-[min(420px,calc(100vw-32px))] rounded-2xl border border-neutral-200 bg-[#ffffff] p-4 shadow-2xl">
              <div className="space-y-4">
                {activePipeline && activePipeline.stages.length > 0 ? (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                      <span>{t("crm.filters.stagesLabel")}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {activePipeline.stages.map((st) => {
                        const selected = stageFilterIds.includes(st.id);
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => toggleStageFilter(st.id)}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                              selected
                                ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                                : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300"
                            }`}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: selected ? "#fff" : st.color || "#71717a" }}
                            />
                            <span>{localizeDefaultCrmLabel(st.name, locale)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="grid gap-1">
                    <span className="text-[11.5px] font-medium text-neutral-500">
                      {t("crm.deals.colSource")}
                    </span>
                    <select
                      value={source}
                      onChange={(e) => {
                        setSource(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                    >
                      {SOURCE_IDS.filter(
                        (id) => !id || CRM_SOURCES.includes(id as (typeof CRM_SOURCES)[number]) || id === "telephony",
                      ).map((id) => (
                        <option key={id || "all"} value={id}>
                          {id
                            ? t(`crm.sources.${id}` as "crm.sources.site")
                            : t("crm.sources.all")}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="grid gap-1">
                    <span className="text-[11.5px] font-medium text-neutral-500">
                      {t("crm.filters.periodLabel")}
                    </span>
                    <select
                      value={period}
                      onChange={(e) => {
                        const next = e.target.value;
                        setPeriod(next);
                        if (next !== "custom") {
                          setCustomDateFrom("");
                          setCustomDateTo("");
                        }
                        setPage(1);
                      }}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                    >
                      {PERIOD_IDS.map((pid) => (
                        <option key={pid} value={pid}>
                          {t(`crm.periods.${pid}` as "crm.periods.all")}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {period === "custom" ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="grid gap-1">
                      <span className="text-[11px] font-medium text-neutral-500">
                        {t("crm.filters.dateFrom")}
                      </span>
                      <input
                        type="date"
                        value={customDateFrom}
                        onChange={(e) => {
                          setCustomDateFrom(e.target.value);
                          setPage(1);
                        }}
                        className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-[11px] font-medium text-neutral-500">
                        {t("crm.filters.dateTo")}
                      </span>
                      <input
                        type="date"
                        value={customDateTo}
                        onChange={(e) => {
                          setCustomDateTo(e.target.value);
                          setPage(1);
                        }}
                        className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none"
                      />
                    </label>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="grid gap-1">
                    <span className="text-[11.5px] font-medium text-neutral-500">
                      {t("crm.deals.colOwner")}
                    </span>
                    <select
                      value={ownerFilter}
                      onChange={(e) => {
                        setOwnerFilter(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                    >
                      <option value="">{t("crm.filters.allManagers")}</option>
                      <option value="unassigned">{t("crm.deals.unassigned")}</option>
                      {teamMembers.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="grid gap-1">
                    <span className="text-[11.5px] font-medium text-neutral-500">
                      {t("crm.filters.agentLabel")}
                    </span>
                    <select
                      value={agentFilter}
                      onChange={(e) => {
                        setAgentFilter(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                    >
                      <option value="">{t("crm.filters.allAgents")}</option>
                      <option value="none">{t("crm.filters.noAgent")}</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  {availableTags.length > 0 ? (
                    <label className="grid gap-1">
                      <span className="text-[11.5px] font-medium text-neutral-500">
                        {t("crm.filters.tagsLabel")}
                      </span>
                      <select
                        value={tagFilter}
                        onChange={(e) => {
                          setTagFilter(e.target.value);
                          setPage(1);
                        }}
                        className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                      >
                        <option value="">{t("crm.filters.allTags")}</option>
                        {availableTags.map((tg) => (
                          <option key={tg} value={tg}>
                            {tg}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>

                <label className="grid gap-1">
                  <span className="text-[11.5px] font-medium text-neutral-500">
                    {t("crm.filters.addressLabel")}
                  </span>
                  <input
                    value={addressInput}
                    onChange={(e) => setAddressInput(e.target.value)}
                    placeholder={t("crm.filters.addressPlaceholder")}
                    className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
                  />
                </label>

                <div>
                  <p className="text-[11.5px] font-medium text-neutral-500">
                    <span>{t("crm.filters.amountLabel")}</span>
                  </p>
                  <div className="mt-1 grid grid-cols-2 gap-2.5">
                    <input
                      inputMode="decimal"
                      value={amountMinInput}
                      onChange={(e) => setAmountMinInput(e.target.value)}
                      placeholder={t("crm.filters.amountFrom")}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
                    />
                    <input
                      inputMode="decimal"
                      value={amountMaxInput}
                      onChange={(e) => setAmountMaxInput(e.target.value)}
                      placeholder={t("crm.filters.amountTo")}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-neutral-100 pt-3">
                <button
                  type="button"
                  onClick={() => resetAllFilters()}
                  className="cursor-pointer text-[12.5px] font-medium text-neutral-500 hover:text-[#cf0234]"
                >
                  <span>{t("crm.filters.clearFilters")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="h-8 cursor-pointer rounded-lg bg-neutral-900 px-3.5 text-[12.5px] font-medium text-[#ffffff] hover:bg-neutral-800"
                >
                  <span>{t("crm.filters.applyDone")}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Единый селект сортировки */}
        <div className="relative inline-flex shrink-0 items-center">
          <ArrowUpDown
            className="pointer-events-none absolute left-3 h-4 w-4 text-neutral-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <select
            aria-label={t("crm.filters.sortLabel")}
            value={sort}
            onChange={(e) => updateSort(normalizeDealSort(e.target.value))}
            className="h-10 max-w-[215px] cursor-pointer rounded-xl border border-neutral-200/90 bg-[#ffffff] pl-9 pr-3 text-[13px] font-medium text-neutral-800 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
          >
            {sortOptions.map((key) => (
              <option key={key} value={key}>
                {t(`crm.sort.${key}` as "crm.sort.created_desc")}
              </option>
            ))}
          </select>
        </div>

        <span
          className="mx-0.5 hidden h-5 w-px shrink-0 bg-neutral-200/90 sm:block"
          aria-hidden="true"
        />

        {/* Переключатель Канбан | Список */}
        <div
          role="group"
          aria-label={`${t("crm.actions.viewKanban")} / ${t("crm.actions.viewList")}`}
          className="inline-flex h-10 shrink-0 items-center rounded-xl bg-neutral-100/90 p-1 ring-1 ring-inset ring-neutral-200/80"
        >
          {(
            [
              { id: "kanban", label: t("crm.actions.viewKanban"), Icon: Columns3 },
              { id: "list", label: t("crm.actions.viewList"), Icon: List },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = viewMode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                title={label}
                onClick={() => updateViewMode(id)}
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

      {/* Быстрые чипы статусов/задач + съёмные чипы активных фильтров */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("open");
            setTaskStatus("all");
            setProjectFilter("");
            setPage(1);
          }}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
            statusFilter === "open" && taskStatus === "all" && !projectFilter
              ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
              : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300"
          }`}
        >
          <span>{isProjectsMode ? t("crm.projects.filterActive") : t("crm.filters.statusOpen")}</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10.5px] tabular-nums ${
              statusFilter === "open" && taskStatus === "all" && !projectFilter
                ? "bg-[#ffffff]/20 text-[#ffffff]"
                : "bg-neutral-100 text-neutral-500"
            }`}
          >
            {statusCounts.open}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("won");
            setTaskStatus("all");
            setProjectFilter("");
            setStageFilterIds([]);
            setPage(1);
          }}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
            statusFilter === "won"
              ? "border-emerald-600 bg-emerald-600 text-[#ffffff]"
              : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-emerald-300"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              statusFilter === "won" ? "bg-[#ffffff]" : "bg-emerald-500"
            }`}
          />
          <span>{isProjectsMode ? t("crm.projects.filterCompleted") : t("crm.filters.statusWon")}</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10.5px] tabular-nums ${
              statusFilter === "won"
                ? "bg-[#ffffff]/20 text-[#ffffff]"
                : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {statusCounts.won}
          </span>
        </button>

        {!isProjectsMode ? (
          <button
            type="button"
            onClick={() => {
              setStatusFilter("lost");
              setTaskStatus("all");
              setStageFilterIds([]);
              setPage(1);
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
              statusFilter === "lost"
                ? "border-strike bg-strike text-[#ffffff]"
                : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-rose-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                statusFilter === "lost" ? "bg-[#ffffff]" : "bg-strike"
              }`}
            />
            <span>{t("crm.filters.statusLost")}</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10.5px] tabular-nums ${
                statusFilter === "lost"
                  ? "bg-[#ffffff]/20 text-[#ffffff]"
                  : "bg-rose-50 text-[#cf0234]"
              }`}
            >
              {statusCounts.lost}
            </span>
          </button>
        ) : null}

        {viewMode === "list" ? (
          <button
            type="button"
            onClick={() => {
              setStatusFilter("all");
              setTaskStatus("all");
              setPage(1);
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
              statusFilter === "all" && taskStatus === "all"
                ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300"
            }`}
          >
            <span>{t("crm.filters.statusAll")}</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10.5px] tabular-nums ${
                statusFilter === "all" && taskStatus === "all"
                  ? "bg-[#ffffff]/20 text-[#ffffff]"
                  : "bg-neutral-100 text-neutral-500"
              }`}
            >
              {totalAllDeals}
            </span>
          </button>
        ) : null}

        <span className="mx-1 h-4 w-px bg-neutral-200" />

        {isProjectsMode ? (
          <>
            {(
              [
                ["overdue_deadline", t("crm.projects.filterOverdue"), "bg-strike"],
                ["has_balance", t("crm.projects.filterHasBalance"), "bg-amber-400"],
              ] as const
            ).map(([id, label, dot]) => {
              const active = statusFilter === "open" && projectFilter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (active) {
                      setProjectFilter("");
                    } else {
                      setStatusFilter("open");
                      setProjectFilter(id);
                      setTaskStatus("all");
                    }
                    setPage(1);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                    active
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                  <span>{label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                if (statusFilter === "open" && taskStatus === "no_task") {
                  setTaskStatus("all");
                } else {
                  setStatusFilter("open");
                  setTaskStatus("no_task");
                  setProjectFilter("");
                }
                setPage(1);
              }}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                statusFilter === "open" && taskStatus === "no_task"
                  ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                  : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              <span>{t("crm.filters.noTask")}</span>
            </button>
          </>
        ) : (
          (
            [
              ["overdue", t("crm.filters.overdueTasks"), "bg-strike"],
              ["no_task", t("crm.filters.noTask"), "bg-amber-400"],
            ] as const
          ).map(([id, label, dot]) => {
            const active = statusFilter === "open" && taskStatus === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (active) {
                    setTaskStatus("all");
                  } else {
                    setStatusFilter("open");
                    setTaskStatus(id);
                  }
                  setPage(1);
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                  active
                    ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                    : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                <span>{label}</span>
              </button>
            );
          })
        )}

        {activeFilterChips.length > 0 ? (
          <>
            <span className="mx-1 h-4 w-px bg-neutral-200" />
            {activeFilterChips.map((chip) => (
              <span
                key={chip.id}
                className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-1 text-[11.5px] font-medium text-neutral-800"
              >
                <span>{chip.label}</span>
                <button
                  type="button"
                  aria-label={t("common.close")}
                  onClick={chip.onRemove}
                  className="cursor-pointer rounded-full text-neutral-500 hover:text-neutral-950"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => resetAllFilters()}
              className="cursor-pointer px-1.5 text-[11.5px] font-medium text-[#cf0234] hover:underline"
            >
              <span>{t("crm.filters.resetAll")}</span>
            </button>
          </>
        ) : null}
      </div>

      {error ? <p className="mt-4 text-sm text-[#cf0234]">{error}</p> : null}

      {isTableMode && loading && deals.length === 0 ? (
        <div className="mt-8 flex items-center gap-2 text-sm text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      ) : null}

      {!loading && !isFetching && displayDeals.length === 0 && isTableMode ? (
        <div className="mt-6 rounded-2xl border border-dashed border-neutral-200 bg-[#ffffff] px-6 py-16 text-center">
          <Inbox className="mx-auto h-5 w-5 text-neutral-400" />
          <p className="mt-3 text-sm text-neutral-500">
            <span>{t("crm.deals.emptyFiltered")}</span>
          </p>
          {activeFilterChips.length > 0 || debouncedQuery ? (
            <button
              type="button"
              onClick={() => resetAllFilters()}
              className="mt-4 inline-flex h-8 cursor-pointer items-center rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] font-medium text-neutral-800 hover:bg-neutral-50"
            >
              <span>{t("crm.filters.resetAll")}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {activePipeline && viewMode === "kanban" && !showingClosedList ? (
        <DealsKanban
          pipeline={activePipeline}
          deals={showSkeleton ? [] : displayDeals}
          stageStats={stageStats}
          defaultCurrency={defaultCurrency}
          nowMs={nowMs}
          loading={showSkeleton}
          resetKey={kanbanResetKey}
          onOpenDeal={handleOpenDeal}
          onMoveDeal={handleMoveDeal}
          onQuickCreateInStage={(stageId) => onQuickCreateDeal(stageId)}
        />
      ) : null}

      {activePipeline && isTableMode && displayDeals.length > 0 ? (
        <DealsList
          pipeline={activePipeline}
          deals={displayDeals}
          nowMs={nowMs}
          sort={sort}
          totalCount={totalCount}
          page={page}
          pageSize={pageSize}
          mode={showingClosedList ? "closed" : "default"}
          closedKind={showingClosedList ? (statusFilter as "won" | "lost") : undefined}
          onChangeSort={updateSort}
          onPageChange={(nextPage) => setPage(nextPage)}
          onPageSizeChange={updatePageSize}
          onOpenDeal={handleOpenDeal}
          onMoveDeal={handleMoveDeal}
        />
      ) : null}

      {openDeal && activePipeline ? (
        <DealDrawer
          key={openDeal.id}
          deal={openDeal}
          pipeline={activePipeline}
          allPipelines={allPipelines ?? pipelines}
          teamMembers={teamMembers}
          dealFieldDefinitions={dealFieldDefinitions}
          telephonyEnabled={telephonyEnabled}
          actorId={actorId ?? viewerId}
          crmScope={crmScope}
          canDeleteDeals={canDeleteDeals}
          onClose={() => {
            setOpenDealId(null);
            setOpenDealOverride(null);
          }}
          onSaveDeal={saveDeal}
          onPatchDealLocal={patchDealLocal}
          onMoveDeal={handleMoveDeal}
          onReopenDeal={handleReopenDeal}
          onDeleteDeal={handleDeleteDeal}
          onContactUpdated={handleContactUpdated}
          onTasksChanged={onTasksChanged}
          onOpenRelatedDeal={onOpenRelatedDeal}
          onHandoffCreated={() => {
            onProjectsMutated?.();
          }}
        />
      ) : null}

      {winHandoffPrompt && activePipeline && projectPipelines.length > 0 ? (
        <HandoffDealModal
          mode="win"
          deal={winHandoffPrompt.deal}
          sourcePipeline={activePipeline}
          projectPipelines={projectPipelines}
          teamMembers={teamMembers}
          defaultOwnerId={actorId ?? viewerId}
          submitting={winHandoffSubmitting}
          error={winHandoffError}
          onCancel={() => {
            if (!winHandoffSubmitting) {
              setWinHandoffPrompt(null);
              setWinHandoffError("");
            }
          }}
          onConfirm={handleConfirmWinHandoff}
          onSkipHandoff={handleSkipWinHandoff}
        />
      ) : null}

      {lostPrompt && activePipeline ? (
        <LostReasonModal
          reasons={activePipeline.lostReasons}
          dealTitle={lostPrompt.deal.title}
          onCancel={() => setLostPrompt(null)}
          onConfirm={(reason) => {
            const { deal, targetStage } = lostPrompt;
            setLostPrompt(null);
            void commitStageMove(deal, targetStage, reason);
          }}
        />
      ) : null}
    </div>
  );
}

function KpiCell({
  label,
  value,
  sub,
  loading = false,
  accent = false,
  danger = false,
  active = false,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  loading?: boolean;
  accent?: boolean;
  danger?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const content = (
    <>
      <p className="font-sans text-[11.5px] font-medium tracking-[0.005em] text-neutral-500">
        <span>{label}</span>
      </p>
      {loading ? (
        <div className="mt-1.5 flex items-baseline gap-1.5" aria-hidden="true">
          <span className="h-6 w-14 animate-pulse rounded-md bg-neutral-200/70" />
          {sub !== undefined ? (
            <span className="h-4 w-20 animate-pulse rounded-md bg-neutral-200/70" />
          ) : null}
        </div>
      ) : (
        <div className="mt-1.5 flex items-baseline gap-1.5">
          <span
            className={`font-sans text-[24px] font-semibold leading-none tracking-[-0.03em] tabular-nums ${
              danger
                ? "text-[#cf0234]"
                : accent
                  ? "text-emerald-700"
                  : "text-neutral-950"
            }`}
          >
            {value}
          </span>
          {sub ? (
            <>
              <span className="text-[13px] text-neutral-300" aria-hidden="true">
                ·
              </span>
              <span className="truncate text-[13px] font-medium tabular-nums text-neutral-500">
                {sub}
              </span>
            </>
          ) : null}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`-mx-2 -my-1 min-w-0 cursor-pointer rounded-xl px-2 py-1 text-left transition-colors ${
          active
            ? danger
              ? "bg-rose-50/70 ring-1 ring-rose-200/80"
              : "bg-emerald-50/70 ring-1 ring-emerald-200/80"
            : "hover:bg-neutral-50"
        }`}
      >
        {content}
      </button>
    );
  }

  return <div className="min-w-0">{content}</div>;
}

function LostReasonModal({
  reasons,
  dealTitle,
  onCancel,
  onConfirm,
}: {
  reasons: string[];
  dealTitle: string;
  onCancel: () => void;
  onConfirm: (reason: string | null) => void;
}) {
  const { locale, t } = useI18n();
  const [selected, setSelected] = useState(reasons[0] ?? "");
  const [custom, setCustom] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onCancel}
      />

      <div className="studio-ink relative w-full max-w-[420px] rounded-2xl border border-neutral-200 bg-[#ffffff] p-5 text-neutral-950 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-sans text-[16px] font-semibold tracking-[-0.015em] text-neutral-950">
              <span>{t("crm.deals.lostModalTitle")}</span>
            </h3>
            <p className="mt-0.5 truncate text-[12px] text-neutral-500">
              <span>{dealTitle}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="grid h-7 w-7 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {reasons.map((reason) => (
            <button
              key={reason}
              type="button"
              onClick={() => {
                setSelected(reason);
                setCustom("");
              }}
              className={`rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                selected === reason && !custom
                  ? "border-[#cf0234] bg-strike text-[#ffffff]"
                  : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300"
              }`}
            >
              <span>{localizeDefaultCrmLabel(reason, locale)}</span>
            </button>
          ))}
        </div>

        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder={t("crm.deals.lostReasonPlaceholder")}
          className="mt-3 h-9 w-full rounded-xl border border-neutral-200 px-3 text-[13px] outline-none"
        />

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700"
          >
            <span>{t("common.cancel")}</span>
          </button>
          <button
            type="button"
            onClick={() => onConfirm((custom.trim() || selected.trim()) || null)}
            className="h-9 rounded-xl bg-strike px-4 text-[13px] font-medium text-[#ffffff] hover:bg-[#b5022d]"
          >
            <span>{t("crm.deals.confirmLost")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
