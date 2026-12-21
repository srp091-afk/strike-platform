"use client";

import { Inbox, Loader2, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { crmFetch, formatMoney, periodStartIso } from "@/components/crm/crm-api";
import { DealDrawer } from "@/components/crm/deal-drawer";
import { DealsKanban } from "@/components/crm/deals-kanban";
import { DealsList } from "@/components/crm/deals-list";
import type { CrmFieldDefinition, CrmTeamMember } from "@/lib/crm/phase3-types";
import { CRM_SOURCES, type CrmContact, type CrmDeal, type CrmDealsKpi, type CrmDealsPageResult, type CrmDealsStatusCounts, type CrmDealStatusFilter, type CrmPipeline, type CrmStage, type CrmStageStats, type CrmStageType } from "@/lib/crm/types";
import { markCrmLeadsSeen } from "@/lib/crm/seen";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { CrmScope } from "@/lib/team-permissions";

const PERIODS = [
  { id: "all", label: "За всё время" },
  { id: "today", label: "Сегодня" },
  { id: "7d", label: "7 дней" },
  { id: "30d", label: "30 дней" },
];

const SOURCE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "", label: "Все источники" },
  { id: "site", label: "Сайт" },
  { id: "quiz", label: "Квиз" },
  { id: "voice_agent", label: "Голосовой агент" },
  { id: "chat_agent", label: "Чат-агент" },
  { id: "telephony", label: "Телефония" },
  { id: "import", label: "Импорт" },
  { id: "manual", label: "Вручную" },
  { id: "webhook", label: "Вебхук" },
];

export type DealsFilterSnapshot = {
  pipelineId: string;
  q: string;
  source: string;
  dateFrom: string;
};

type DealsViewProps = {
  viewerId: string;
  actorId?: string;
  crmScope?: CrmScope;
  canDeleteDeals?: boolean;
  pipelines: CrmPipeline[];
  activePipelineId: string;
  teamMembers?: CrmTeamMember[];
  dealFieldDefinitions?: CrmFieldDefinition[];
  telephonyEnabled?: boolean;
  refreshNonce: number;
  onSelectPipeline: (pipelineId: string) => void;
  onQuickCreateDeal: (stageId?: string | null) => void;
  onFiltersChange: (filters: DealsFilterSnapshot) => void;
  onTasksChanged?: () => void;
};

const EMPTY_KPI: CrmDealsKpi = {
  totalActiveCount: 0,
  totalActiveAmount: 0,
  newCount: 0,
  inProgressCount: 0,
  wonCount: 0,
  wonAmount: 0,
  lostCount: 0,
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

export function DealsView({
  viewerId,
  actorId,
  crmScope = "all",
  canDeleteDeals = true,
  pipelines,
  activePipelineId,
  teamMembers = [],
  dealFieldDefinitions = [],
  telephonyEnabled = false,
  refreshNonce,
  onSelectPipeline,
  onQuickCreateDeal,
  onFiltersChange,
  onTasksChanged,
}: DealsViewProps) {
  const { locale, t } = useI18n();
  const [viewMode, setViewMode] = useState<"kanban" | "list">("kanban");
  const [statusFilter, setStatusFilter] = useState<CrmDealStatusFilter>("open");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [source, setSource] = useState("");
  const [period, setPeriod] = useState("all");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [taskStatus, setTaskStatus] = useState<"all" | "overdue" | "no_task">("all");
  const [stageFilterId, setStageFilterId] = useState("");

  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [stageStats, setStageStats] = useState<Record<string, CrmStageStats>>({});
  const [kpi, setKpi] = useState<CrmDealsKpi>(EMPTY_KPI);
  const [statusCounts, setStatusCounts] = useState<CrmDealsStatusCounts>(EMPTY_COUNTS);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState<number | null>(null);

  const [openDealId, setOpenDealId] = useState<string | null>(null);
  const [openDealOverride, setOpenDealOverride] = useState<CrmDeal | null>(null);
  const [lostPrompt, setLostPrompt] = useState<{
    deal: CrmDeal;
    targetStage: CrmStage;
  } | null>(null);

  const dateFrom = useMemo(() => periodStartIso(period), [period]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    onFiltersChange({
      pipelineId: activePipelineId,
      q: debouncedQuery,
      source,
      dateFrom,
    });
  }, [activePipelineId, debouncedQuery, source, dateFrom, onFiltersChange]);

  const activePipeline =
    pipelines.find((p) => p.id === activePipelineId) ?? pipelines[0] ?? null;

  const buildDealsUrl = useCallback(
    (offset: number) => {
      const params = new URLSearchParams();
      params.set("pipelineId", activePipelineId);
      params.set("view", viewMode);
      params.set("status", statusFilter);
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (source) params.set("source", source);
      if (ownerFilter) params.set("ownerId", ownerFilter);
      if ((statusFilter === "open" || statusFilter === "all") && taskStatus !== "all") {
        params.set("taskStatus", taskStatus);
      }
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (viewMode === "list" && stageFilterId) params.set("stageId", stageFilterId);
      params.set("limit", viewMode === "kanban" && statusFilter === "open" ? "200" : "50");
      params.set("offset", String(offset));
      return `/api/crm/deals?${params.toString()}`;
    },
    [
      activePipelineId,
      viewMode,
      statusFilter,
      debouncedQuery,
      source,
      ownerFilter,
      taskStatus,
      dateFrom,
      stageFilterId,
    ],
  );

  const loadDeals = useCallback(
    async (offset = 0, append = false) => {
      if (!activePipelineId) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError("");

      try {
        const res = await crmFetch<CrmDealsPageResult>(buildDealsUrl(offset));
        setDeals((prev) => (append ? [...prev, ...res.deals] : res.deals));
        setStageStats(res.stageStats);
        setKpi(res.kpi);
        setStatusCounts(
          res.counts ?? {
            open: res.kpi.totalActiveCount,
            won: res.kpi.wonCount,
            lost: res.kpi.lostCount,
          },
        );
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setNowMs(Date.now());
      } catch (err) {
        setError(err instanceof Error ? err.message : t("crm.errors.loadDeals"));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activePipelineId, buildDealsUrl, t],
  );

  useEffect(() => {
    if (!activePipelineId) return;
    const controller = new AbortController();
    void crmFetch<CrmDealsPageResult>(buildDealsUrl(0), { signal: controller.signal })
      .then((res) => {
        setDeals(res.deals);
        setStageStats(res.stageStats);
        setKpi(res.kpi);
        setStatusCounts(
          res.counts ?? {
            open: res.kpi.totalActiveCount,
            won: res.kpi.wonCount,
            lost: res.kpi.lostCount,
          },
        );
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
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
        if ((err as { name?: string }).name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.errors.loadDeals"));
        setLoading(false);
      });
    return () => controller.abort();
  }, [activePipelineId, buildDealsUrl, viewerId, refreshNonce, t]);

  const patchDealLocal = useCallback(
    (dealId: string, updater: (deal: CrmDeal) => CrmDeal) => {
      setDeals((curr) => curr.map((d) => (d.id === dealId ? updater(d) : d)));
      setOpenDealOverride((prev) => (prev?.id === dealId ? updater(prev) : prev));
    },
    [],
  );

  const saveDeal = useCallback(
    async (
      dealId: string,
      patch: Record<string, unknown>,
      optimistic?: (deal: CrmDeal) => CrmDeal,
    ) => {
      const previousDeals = deals;
      const previousOverride = openDealOverride;
      if (optimistic) {
        setDeals((curr) => curr.map((d) => (d.id === dealId ? optimistic(d) : d)));
        setOpenDealOverride((prev) => (prev?.id === dealId ? optimistic(prev) : prev));
      }
      try {
        const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        setDeals((curr) => curr.map((d) => (d.id === dealId ? res.deal : d)));
        setOpenDealOverride((prev) => (prev?.id === dealId ? res.deal : prev));
        return res.deal;
      } catch (err) {
        setDeals(previousDeals);
        setOpenDealOverride(previousOverride);
        setError(err instanceof Error ? err.message : t("crm.errors.updateDeal"));
        return null;
      }
    },
    [deals, openDealOverride, t],
  );

  const commitStageMove = useCallback(
    async (
      deal: CrmDeal,
      targetStage: CrmStage,
      lostReason?: string | null,
      opts?: { reopen?: boolean },
    ) => {
      if (!activePipeline) return;
      const previousDeals = deals;
      const previousStats = stageStats;
      const previousKpi = kpi;
      const previousCounts = statusCounts;
      const previousOverride = openDealOverride;

      const sourceStage = activePipeline.stages.find((s) => s.id === deal.stageId);
      const staysInCurrentFilter = matchesStatusFilter(targetStage.stageType, statusFilter);
      const updatedDeal: CrmDeal = {
        ...deal,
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

      // Оптимистичный пересчёт счётчиков и KPI
      setStageStats((curr) => {
        const next = { ...curr };
        const fromStat = next[deal.stageId] ?? { count: 0, totalAmount: 0 };
        const toStat = next[targetStage.id] ?? { count: 0, totalAmount: 0 };
        next[deal.stageId] = {
          count: Math.max(0, fromStat.count - 1),
          totalAmount: Math.max(0, Math.round((fromStat.totalAmount - deal.amount) * 100) / 100),
        };
        next[targetStage.id] = {
          count: toStat.count + 1,
          totalAmount: Math.round((toStat.totalAmount + deal.amount) * 100) / 100,
        };
        return next;
      });

      if (sourceStage && sourceStage.stageType !== targetStage.stageType) {
        setKpi((curr) => {
          const next = { ...curr };
          if (sourceStage.stageType === "active") {
            next.totalActiveCount = Math.max(0, next.totalActiveCount - 1);
            next.totalActiveAmount = Math.max(0, next.totalActiveAmount - deal.amount);
          } else if (sourceStage.stageType === "won") {
            next.wonCount = Math.max(0, next.wonCount - 1);
            next.wonAmount = Math.max(0, next.wonAmount - deal.amount);
          } else if (sourceStage.stageType === "lost") {
            next.lostCount = Math.max(0, next.lostCount - 1);
          }
          if (targetStage.stageType === "active") {
            next.totalActiveCount += 1;
            next.totalActiveAmount += deal.amount;
          } else if (targetStage.stageType === "won") {
            next.wonCount += 1;
            next.wonAmount += deal.amount;
          } else if (targetStage.stageType === "lost") {
            next.lostCount += 1;
          }
          return next;
        });

        setStatusCounts((curr) => {
          const next = { ...curr };
          if (sourceStage.stageType === "active") next.open = Math.max(0, next.open - 1);
          else if (sourceStage.stageType === "won") next.won = Math.max(0, next.won - 1);
          else if (sourceStage.stageType === "lost") next.lost = Math.max(0, next.lost - 1);

          if (targetStage.stageType === "active") next.open += 1;
          else if (targetStage.stageType === "won") next.won += 1;
          else if (targetStage.stageType === "lost") next.lost += 1;
          return next;
        });
      }

      try {
        const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${deal.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            stageId: targetStage.id,
            ...(opts?.reopen ? { status: "open" } : {}),
            ...(targetStage.stageType === "lost" ? { lostReason: lostReason ?? null } : {}),
          }),
        });
        setDeals((curr) => {
          if (!staysInCurrentFilter) {
            return curr.filter((d) => d.id !== deal.id);
          }
          return curr.map((d) => (d.id === deal.id ? res.deal : d));
        });
        if (openDealId === deal.id && !staysInCurrentFilter) {
          setOpenDealOverride(res.deal);
        }
      } catch (err) {
        setDeals(previousDeals);
        setStageStats(previousStats);
        setKpi(previousKpi);
        setStatusCounts(previousCounts);
        setOpenDealOverride(previousOverride);
        setError(err instanceof Error ? err.message : t("crm.errors.moveDeal"));
      }
    },
    [activePipeline, deals, kpi, openDealId, openDealOverride, stageStats, statusCounts, statusFilter, t],
  );

  function handleMoveDeal(deal: CrmDeal, targetStage: CrmStage) {
    if (deal.stageId === targetStage.id) return;
    if (targetStage.stageType === "lost") {
      setLostPrompt({ deal, targetStage });
      return;
    }
    void commitStageMove(deal, targetStage);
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
          },
        };
      });

      setKpi((curr) => {
        const next = { ...curr };
        if (targetStage?.stageType === "won") {
          next.wonCount = Math.max(0, next.wonCount - 1);
          next.wonAmount = Math.max(
            0,
            Math.round((next.wonAmount - target.amount) * 100) / 100,
          );
        } else if (targetStage?.stageType === "lost") {
          next.lostCount = Math.max(0, next.lostCount - 1);
        } else {
          next.totalActiveCount = Math.max(0, next.totalActiveCount - 1);
          next.totalActiveAmount = Math.max(
            0,
            Math.round((next.totalActiveAmount - target.amount) * 100) / 100,
          );
          if (firstActiveStageId && target.stageId === firstActiveStageId) {
            next.newCount = Math.max(0, next.newCount - 1);
          } else {
            next.inProgressCount = Math.max(0, next.inProgressCount - 1);
          }
        }
        return next;
      });

      setStatusCounts((curr) => {
        const next = { ...curr };
        if (targetStage?.stageType === "won") {
          next.won = Math.max(0, next.won - 1);
        } else if (targetStage?.stageType === "lost") {
          next.lost = Math.max(0, next.lost - 1);
        } else {
          next.open = Math.max(0, next.open - 1);
        }
        return next;
      });
    }

    setOpenDealId(null);
    setOpenDealOverride(null);
    onTasksChanged?.();
    void loadDeals(0, false);
  }

  function handleContactUpdated(contact: CrmContact) {
    setDeals((curr) =>
      curr.map((d) => (d.contactId === contact.id ? { ...d, contact } : d)),
    );
    setOpenDealOverride((prev) => (prev && prev.contactId === contact.id ? { ...prev, contact } : prev));
  }

  const openDeal = openDealId
    ? deals.find((d) => d.id === openDealId) ??
      (openDealOverride?.id === openDealId ? openDealOverride : null)
    : null;
  const dominantCurrency = deals[0]?.currency ?? "USD";
  const showingClosedList =
    viewMode === "kanban" && (statusFilter === "won" || statusFilter === "lost");
  const totalAllDeals = statusCounts.open + statusCounts.won + statusCounts.lost;

  return (
    <div className="mt-5">
      {/* Компактная строка KPI (4 чистые карточки без лишних рамок) */}
      <div className="grid grid-cols-2 gap-4 rounded-2xl bg-white px-5 py-4 ring-1 ring-zinc-200/70 lg:grid-cols-4">
        <KpiCell
          label={t("crm.kpi.totalInPipeline")}
          value={String(kpi.totalActiveCount)}
          sub={formatMoney(kpi.totalActiveAmount, dominantCurrency)}
          onClick={() => {
            setStatusFilter("open");
            setTaskStatus("all");
            setStageFilterId("");
          }}
        />
        <KpiCell label={t("crm.kpi.new")} value={String(kpi.newCount)} />
        <KpiCell label={t("crm.kpi.inProgress")} value={String(kpi.inProgressCount)} />
        <KpiCell
          label={t("crm.kpi.won")}
          value={String(kpi.wonCount)}
          sub={formatMoney(kpi.wonAmount, dominantCurrency)}
          accent
          active={statusFilter === "won"}
          onClick={() => {
            setStatusFilter("won");
            setTaskStatus("all");
            setStageFilterId("");
          }}
        />
      </div>

      {/* Панель управления */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <select
          aria-label={t("crm.filters.pipelineLabel")}
          value={activePipeline?.id ?? ""}
          onChange={(e) => {
            setStageFilterId("");
            onSelectPipeline(e.target.value);
          }}
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13.5px] font-medium text-zinc-950 outline-none"
        >
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {localizeDefaultCrmLabel(p.name, locale)}
            </option>
          ))}
        </select>

        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("crm.filters.searchDealsPlaceholder")}
            className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-[13.5px] text-zinc-950 outline-none placeholder:text-zinc-400"
          />
        </label>

        <select
          aria-label={t("crm.deals.colSource")}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
        >
          {SOURCE_OPTIONS.filter((opt) => !opt.id || CRM_SOURCES.includes(opt.id as (typeof CRM_SOURCES)[number])).map(
            (opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.id
                  ? t(`crm.sources.${opt.id}` as "crm.sources.site")
                  : t("crm.sources.all")}
              </option>
            ),
          )}
        </select>

        <select
          aria-label={t("crm.filters.periodLabel")}
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
        >
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {t(`crm.periods.${p.id}` as "crm.periods.all")}
            </option>
          ))}
        </select>

        {teamMembers.length > 1 ? (
          <select
            aria-label={t("crm.deals.colOwner")}
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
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

        {viewMode === "list" && activePipeline ? (
          <select
            aria-label={t("crm.deals.colStage")}
            value={stageFilterId}
            onChange={(e) => setStageFilterId(e.target.value)}
            className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
          >
            <option value="">{t("crm.filters.allStages")}</option>
            {activePipeline.stages.map((s) => (
              <option key={s.id} value={s.id}>
                {localizeDefaultCrmLabel(s.name, locale)}
              </option>
            ))}
          </select>
        ) : null}

        <div className="inline-flex rounded-xl bg-zinc-100 p-0.5 text-[13px]">
          {(
            [
              ["kanban", t("crm.actions.viewKanban")],
              ["list", t("crm.actions.viewList")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setViewMode(id);
                if (id === "kanban" && statusFilter === "all") {
                  setStatusFilter("open");
                }
              }}
              className={`rounded-[10px] px-3 py-1.5 transition-colors ${
                viewMode === id
                  ? "bg-white font-medium text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                  : "text-zinc-500 hover:text-zinc-800"
              }`}
            >
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Быстрые фильтры по статусу и задачам */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("open");
            setTaskStatus("all");
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
            statusFilter === "open" && taskStatus === "all"
              ? "border-zinc-900 bg-zinc-900 text-white"
              : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300"
          }`}
        >
          <span>{t("crm.filters.statusOpen")}</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10.5px] ${
              statusFilter === "open" && taskStatus === "all"
                ? "bg-white/20 text-white"
                : "bg-zinc-100 text-zinc-500"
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
            setStageFilterId("");
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
            statusFilter === "won"
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-zinc-200 bg-white text-zinc-700 hover:border-emerald-300"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              statusFilter === "won" ? "bg-white" : "bg-emerald-500"
            }`}
          />
          <span>{t("crm.filters.statusWon")}</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10.5px] ${
              statusFilter === "won"
                ? "bg-white/20 text-white"
                : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {statusCounts.won}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("lost");
            setTaskStatus("all");
            setStageFilterId("");
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
            statusFilter === "lost"
              ? "border-[#cf0234] bg-[#cf0234] text-white"
              : "border-zinc-200 bg-white text-zinc-700 hover:border-rose-300"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              statusFilter === "lost" ? "bg-white" : "bg-[#cf0234]"
            }`}
          />
          <span>{t("crm.filters.statusLost")}</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10.5px] ${
              statusFilter === "lost"
                ? "bg-white/20 text-white"
                : "bg-rose-50 text-[#cf0234]"
            }`}
          >
            {statusCounts.lost}
          </span>
        </button>

        {viewMode === "list" ? (
          <button
            type="button"
            onClick={() => {
              setStatusFilter("all");
              setTaskStatus("all");
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
              statusFilter === "all" && taskStatus === "all"
                ? "border-zinc-900 bg-zinc-900 text-white"
                : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300"
            }`}
          >
            <span>{t("crm.filters.statusAll")}</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10.5px] ${
                statusFilter === "all" && taskStatus === "all"
                  ? "bg-white/20 text-white"
                  : "bg-zinc-100 text-zinc-500"
              }`}
            >
              {totalAllDeals}
            </span>
          </button>
        ) : null}

        <span className="mx-1 h-4 w-px bg-zinc-200" />

        {(
          [
            ["overdue", t("crm.filters.overdueTasks"), "bg-[#cf0234]"],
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
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                active
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {error ? <p className="mt-4 text-sm text-[#cf0234]">{error}</p> : null}

      {loading && deals.length === 0 ? (
        <div className="mt-8 flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      ) : null}

      {!loading && deals.length === 0 && (viewMode === "list" || showingClosedList) ? (
        <div className="mt-6 rounded-2xl border border-dashed border-zinc-200 bg-white px-6 py-16 text-center">
          <Inbox className="mx-auto h-5 w-5 text-zinc-400" />
          <p className="mt-3 text-sm text-zinc-500">
            <span>
              {t("crm.deals.emptyFiltered")}
            </span>
          </p>
        </div>
      ) : null}

      {activePipeline && viewMode === "kanban" && !showingClosedList ? (
        <DealsKanban
          pipeline={activePipeline}
          deals={deals}
          stageStats={stageStats}
          nowMs={nowMs}
          onOpenDeal={(dealId) => {
            setOpenDealOverride(null);
            setOpenDealId(dealId);
          }}
          onMoveDeal={handleMoveDeal}
          onQuickCreateInStage={(stageId) => onQuickCreateDeal(stageId)}
        />
      ) : null}

      {activePipeline && showingClosedList && deals.length > 0 ? (
        <DealsList
          pipeline={activePipeline}
          deals={deals}
          nowMs={nowMs}
          mode="closed"
          closedKind={statusFilter as "won" | "lost"}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => {
            if (nextOffset !== null) void loadDeals(nextOffset, true);
          }}
          onOpenDeal={(dealId) => {
            setOpenDealOverride(null);
            setOpenDealId(dealId);
          }}
          onMoveDeal={handleMoveDeal}
        />
      ) : null}

      {activePipeline && viewMode === "list" && deals.length > 0 ? (
        <DealsList
          pipeline={activePipeline}
          deals={deals}
          nowMs={nowMs}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => {
            if (nextOffset !== null) void loadDeals(nextOffset, true);
          }}
          onOpenDeal={(dealId) => {
            setOpenDealOverride(null);
            setOpenDealId(dealId);
          }}
          onMoveDeal={handleMoveDeal}
        />
      ) : null}

      {openDeal && activePipeline ? (
        <DealDrawer
          key={openDeal.id}
          deal={openDeal}
          pipeline={activePipeline}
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
  accent = false,
  active = false,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const content = (
    <>
      <p className="text-[12px] text-zinc-500">
        <span>{label}</span>
      </p>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span
          className={`text-[22px] font-semibold tracking-tight ${
            accent ? "text-emerald-600" : "text-zinc-950"
          }`}
        >
          {value}
        </span>
        {sub ? (
          <>
            <span className="text-[13px] text-zinc-300" aria-hidden="true">
              ·
            </span>
            <span className="truncate text-[13px] font-medium text-zinc-500">{sub}</span>
          </>
        ) : null}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`-mx-2 -my-1 min-w-0 rounded-xl px-2 py-1 text-left transition-colors ${
          active
            ? "bg-emerald-50/70 ring-1 ring-emerald-200/80"
            : "hover:bg-zinc-50"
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
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onCancel}
      />

      <div className="studio-ink relative w-full max-w-[420px] rounded-2xl border border-zinc-200 bg-white p-5 text-zinc-950 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-semibold text-zinc-950">
              <span>{t("crm.deals.lostModalTitle")}</span>
            </h3>
            <p className="mt-0.5 truncate text-[12px] text-zinc-500">
              <span>{dealTitle}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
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
                  ? "border-[#cf0234] bg-[#cf0234] text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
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
          className="mt-3 h-9 w-full rounded-xl border border-zinc-200 px-3 text-[13px] outline-none"
        />

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-xl border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-700"
          >
            <span>{t("common.cancel")}</span>
          </button>
          <button
            type="button"
            onClick={() => onConfirm((custom.trim() || selected.trim()) || null)}
            className="h-9 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d]"
          >
            <span>{t("crm.deals.confirmLost")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
