"use client";

import { Inbox, Loader2, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { crmFetch, formatMoney, periodStartIso } from "@/components/crm/crm-api";
import { DealDrawer } from "@/components/crm/deal-drawer";
import { DealsKanban } from "@/components/crm/deals-kanban";
import { DealsList } from "@/components/crm/deals-list";
import type { CrmFieldDefinition, CrmTeamMember } from "@/lib/crm/phase3-types";
import { CRM_SOURCES, type CrmContact, type CrmDeal, type CrmDealsKpi, type CrmDealsPageResult, type CrmPipeline, type CrmStage, type CrmStageStats } from "@/lib/crm/types";
import { markCrmLeadsSeen } from "@/lib/crm/seen";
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
  const [viewMode, setViewMode] = useState<"kanban" | "list">("kanban");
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
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState<number | null>(null);

  const [openDealId, setOpenDealId] = useState<string | null>(null);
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
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (source) params.set("source", source);
      if (ownerFilter) params.set("ownerId", ownerFilter);
      if (taskStatus !== "all") params.set("taskStatus", taskStatus);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (viewMode === "list" && stageFilterId) params.set("stageId", stageFilterId);
      params.set("limit", viewMode === "list" ? "50" : "200");
      params.set("offset", String(offset));
      return `/api/crm/deals?${params.toString()}`;
    },
    [activePipelineId, viewMode, debouncedQuery, source, ownerFilter, taskStatus, dateFrom, stageFilterId],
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
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setNowMs(Date.now());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить сделки.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activePipelineId, buildDealsUrl],
  );

  useEffect(() => {
    if (!activePipelineId) return;
    const controller = new AbortController();
    void crmFetch<CrmDealsPageResult>(buildDealsUrl(0), { signal: controller.signal })
      .then((res) => {
        setDeals(res.deals);
        setStageStats(res.stageStats);
        setKpi(res.kpi);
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
        setError(err instanceof Error ? err.message : "Не удалось загрузить сделки.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [activePipelineId, buildDealsUrl, viewerId, refreshNonce]);

  const saveDeal = useCallback(
    async (
      dealId: string,
      patch: Record<string, unknown>,
      optimistic?: (deal: CrmDeal) => CrmDeal,
    ) => {
      const previousDeals = deals;
      if (optimistic) {
        setDeals((curr) => curr.map((d) => (d.id === dealId ? optimistic(d) : d)));
      }
      try {
        const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        setDeals((curr) => curr.map((d) => (d.id === dealId ? res.deal : d)));
        return res.deal;
      } catch (err) {
        setDeals(previousDeals);
        setError(err instanceof Error ? err.message : "Не удалось обновить сделку.");
        return null;
      }
    },
    [deals],
  );

  const commitStageMove = useCallback(
    async (deal: CrmDeal, targetStage: CrmStage, lostReason?: string | null) => {
      if (!activePipeline) return;
      const previousDeals = deals;
      const previousStats = stageStats;
      const previousKpi = kpi;

      const sourceStage = activePipeline.stages.find((s) => s.id === deal.stageId);
      const updatedDeal: CrmDeal = {
        ...deal,
        stageId: targetStage.id,
        lostReason: targetStage.stageType === "lost" ? lostReason ?? null : null,
      };

      // В Канбане карточки с этапами won/lost уходят с активной доски
      setDeals((curr) => {
        if (viewMode === "kanban" && targetStage.stageType !== "active") {
          return curr.filter((d) => d.id !== deal.id);
        }
        return curr.map((d) => (d.id === deal.id ? updatedDeal : d));
      });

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
          }
          if (targetStage.stageType === "active") {
            next.totalActiveCount += 1;
            next.totalActiveAmount += deal.amount;
          } else if (targetStage.stageType === "won") {
            next.wonCount += 1;
            next.wonAmount += deal.amount;
          }
          return next;
        });
      }

      try {
        const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${deal.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            stageId: targetStage.id,
            ...(targetStage.stageType === "lost" ? { lostReason: lostReason ?? null } : {}),
          }),
        });
        setDeals((curr) => {
          if (viewMode === "kanban" && targetStage.stageType !== "active") {
            return curr.filter((d) => d.id !== deal.id);
          }
          return curr.map((d) => (d.id === deal.id ? res.deal : d));
        });
      } catch (err) {
        setDeals(previousDeals);
        setStageStats(previousStats);
        setKpi(previousKpi);
        setError(err instanceof Error ? err.message : "Не удалось переместить сделку.");
      }
    },
    [activePipeline, deals, kpi, stageStats, viewMode],
  );

  function handleMoveDeal(deal: CrmDeal, targetStage: CrmStage) {
    if (deal.stageId === targetStage.id) return;
    if (targetStage.stageType === "lost") {
      setLostPrompt({ deal, targetStage });
      return;
    }
    void commitStageMove(deal, targetStage);
  }

  async function handleDeleteDeal(dealId: string) {
    const previousDeals = deals;
    setDeals((curr) => curr.filter((d) => d.id !== dealId));
    setOpenDealId(null);
    try {
      await crmFetch(`/api/crm/deals/${dealId}`, { method: "DELETE" });
      void loadDeals(0, false);
    } catch (err) {
      setDeals(previousDeals);
      setError(err instanceof Error ? err.message : "Не удалось удалить сделку.");
    }
  }

  function handleContactUpdated(contact: CrmContact) {
    setDeals((curr) =>
      curr.map((d) => (d.contactId === contact.id ? { ...d, contact } : d)),
    );
  }

  const openDeal = openDealId ? deals.find((d) => d.id === openDealId) ?? null : null;
  const dominantCurrency = deals[0]?.currency ?? "USD";

  return (
    <div className="mt-5">
      {/* Компактная строка KPI (4 чистые карточки без лишних рамок) */}
      <div className="grid grid-cols-2 gap-4 rounded-2xl bg-white px-5 py-4 ring-1 ring-zinc-200/70 lg:grid-cols-4">
        <KpiCell
          label="Всего в воронке"
          value={String(kpi.totalActiveCount)}
          sub={kpi.totalActiveAmount > 0 ? formatMoney(kpi.totalActiveAmount, dominantCurrency) : "0"}
        />
        <KpiCell label="Новые" value={String(kpi.newCount)} />
        <KpiCell label="В работе" value={String(kpi.inProgressCount)} />
        <KpiCell
          label="Успешные"
          value={String(kpi.wonCount)}
          sub={kpi.wonAmount > 0 ? formatMoney(kpi.wonAmount, dominantCurrency) : ""}
          accent
        />
      </div>

      {/* Панель управления */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <select
          aria-label="Воронка"
          value={activePipeline?.id ?? ""}
          onChange={(e) => {
            setStageFilterId("");
            onSelectPipeline(e.target.value);
          }}
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13.5px] font-medium text-zinc-950 outline-none"
        >
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Поиск по сделке, клиенту, телефону или email…"
            className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-[13.5px] text-zinc-950 outline-none placeholder:text-zinc-400"
          />
        </label>

        <select
          aria-label="Источник"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
        >
          {SOURCE_OPTIONS.filter((opt) => !opt.id || CRM_SOURCES.includes(opt.id as (typeof CRM_SOURCES)[number])).map(
            (opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ),
          )}
        </select>

        <select
          aria-label="Период"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
        >
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        {teamMembers.length > 1 ? (
          <select
            aria-label="Ответственный"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
          >
            <option value="">Все менеджеры</option>
            <option value="unassigned">Не назначен</option>
            {teamMembers.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>
        ) : null}

        {viewMode === "list" && activePipeline ? (
          <select
            aria-label="Этап"
            value={stageFilterId}
            onChange={(e) => setStageFilterId(e.target.value)}
            className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] text-zinc-800 outline-none"
          >
            <option value="">Все этапы</option>
            {activePipeline.stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}

        <div className="inline-flex rounded-xl bg-zinc-100 p-0.5 text-[13px]">
          {(
            [
              ["kanban", "Канбан"],
              ["list", "Список"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewMode(id)}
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

      {/* Быстрые фильтры по задачам */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {(
          [
            ["all", "Все сделки", ""],
            ["overdue", "Просроченные задачи", "bg-[#cf0234]"],
            ["no_task", "Без задач", "bg-amber-400"],
          ] as const
        ).map(([id, label, dot]) => {
          const active = taskStatus === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTaskStatus(id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                active
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300"
              }`}
            >
              {dot ? <span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> : null}
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {error ? <p className="mt-4 text-sm text-[#cf0234]">{error}</p> : null}

      {loading && deals.length === 0 ? (
        <div className="mt-8 flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Загружаем сделки…</span>
        </div>
      ) : null}

      {!loading && deals.length === 0 && viewMode === "list" ? (
        <div className="mt-6 rounded-2xl border border-dashed border-zinc-200 bg-white px-6 py-16 text-center">
          <Inbox className="mx-auto h-5 w-5 text-zinc-400" />
          <p className="mt-3 text-sm text-zinc-500">
            <span>Сделок по выбранным фильтрам пока нет.</span>
          </p>
        </div>
      ) : null}

      {activePipeline && viewMode === "kanban" ? (
        <DealsKanban
          pipeline={activePipeline}
          deals={deals}
          stageStats={stageStats}
          nowMs={nowMs}
          onOpenDeal={(dealId) => setOpenDealId(dealId)}
          onMoveDeal={handleMoveDeal}
          onQuickCreateInStage={(stageId) => onQuickCreateDeal(stageId)}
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
          onOpenDeal={(dealId) => setOpenDealId(dealId)}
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
          onClose={() => setOpenDealId(null)}
          onSaveDeal={saveDeal}
          onMoveDeal={handleMoveDeal}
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
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-zinc-500">
        <span>{label}</span>
      </p>
      <div className="mt-1 flex items-baseline gap-2">
        <span
          className={`text-[22px] font-semibold tracking-tight ${
            accent ? "text-emerald-600" : "text-zinc-950"
          }`}
        >
          {value}
        </span>
        {sub ? (
          <span className="truncate text-[12.5px] font-medium text-zinc-500">{sub}</span>
        ) : null}
      </div>
    </div>
  );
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
        aria-label="Закрыть"
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onCancel}
      />

      <div className="studio-ink relative w-full max-w-[420px] rounded-2xl border border-zinc-200 bg-white p-5 text-zinc-950 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-semibold text-zinc-950">
              <span>Причина отказа</span>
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
              <span>{reason}</span>
            </button>
          ))}
        </div>

        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="Или укажите свою причину…"
          className="mt-3 h-9 w-full rounded-xl border border-zinc-200 px-3 text-[13px] outline-none"
        />

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-xl border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-700"
          >
            <span>Отмена</span>
          </button>
          <button
            type="button"
            onClick={() => onConfirm((custom.trim() || selected.trim()) || null)}
            className="h-9 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d]"
          >
            <span>Закрыть сделку</span>
          </button>
        </div>
      </div>
    </div>
  );
}
