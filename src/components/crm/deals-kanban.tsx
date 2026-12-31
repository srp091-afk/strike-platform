"use client";

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import {
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  Globe,
  Lock,
  MapPin,
  MessageSquare,
  Mic,
  Plus,
  Upload,
  User,
  Webhook,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import {
  memo,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { formatMoney, formatWhen, sourceAppearance, trafficLightInfo } from "@/components/crm/crm-api";
import {
  computeProjectDeadlineState,
  formatMultiCurrencyAmounts,
  todayIsoDate,
} from "@/lib/crm/projects";
import type { CrmDeal, CrmPipeline, CrmStage, CrmStageStats } from "@/lib/crm/types";
import { getIntlLocale, localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

const COLUMN_PAGE_SIZE = 40;

type DealsKanbanProps = {
  pipeline: CrmPipeline;
  deals: CrmDeal[];
  stageStats: Record<string, CrmStageStats>;
  defaultCurrency?: string;
  nowMs: number | null;
  loading?: boolean;
  resetKey?: string;
  onOpenDeal: (dealId: string) => void;
  onMoveDeal: (deal: CrmDeal, targetStage: CrmStage) => void;
  onQuickCreateInStage: (stageId: string) => void;
};

function formatShortIsoDate(isoDate: string, locale: string): string {
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return isoDate;
  return new Intl.DateTimeFormat(getIntlLocale(locale as "ru" | "en" | "sk"), {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(parsed));
}

export function DealsKanban({
  pipeline,
  deals,
  stageStats,
  defaultCurrency = "USD",
  nowMs,
  loading = false,
  resetKey,
  onOpenDeal,
  onMoveDeal,
  onQuickCreateInStage,
}: DealsKanbanProps) {
  const { t } = useI18n();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const currentResetKey = resetKey ?? pipeline.id;
  const [visibleState, setVisibleState] = useState<{
    key: string;
    map: Record<string, number>;
  }>({ key: currentResetKey, map: {} });
  const visibleLimits = useMemo(
    () => (visibleState.key === currentResetKey ? visibleState.map : {}),
    [visibleState, currentResetKey],
  );
  const [isPanning, setIsPanning] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const panStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const isProjectBoard = pipeline.kind === "projects";
  const activeStages = useMemo(
    () => pipeline.stages.filter((stage) => stage.stageType === "active"),
    [pipeline.stages],
  );
  const wonStage = pipeline.stages.find((stage) => stage.stageType === "won") ?? null;
  const lostStage = pipeline.stages.find((stage) => stage.stageType === "lost") ?? null;
  const activeDeal = activeDealId ? deals.find((d) => d.id === activeDealId) ?? null : null;

  const dealsByStage = useMemo(() => {
    const map = new Map<string, CrmDeal[]>();
    for (const deal of deals) {
      const bucket = map.get(deal.stageId);
      if (bucket) {
        bucket.push(deal);
      } else {
        map.set(deal.stageId, [deal]);
      }
    }
    return map;
  }, [deals]);

  function handleBoardWheel(event: ReactWheelEvent<HTMLDivElement>) {
    const el = scrollerRef.current;
    if (!el) return;
    if (event.shiftKey && event.deltaY !== 0) {
      el.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  }

  function handleBoardPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest("[data-deal-card]") ||
      target.closest("button") ||
      target.closest("a") ||
      target.closest("input") ||
      target.closest("select") ||
      target.closest("textarea")
    ) {
      return;
    }
    const el = scrollerRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    panStateRef.current = {
      active: true,
      startX: event.clientX,
      scrollLeft: el.scrollLeft,
    };
    setIsPanning(true);
    el.setPointerCapture?.(event.pointerId);
  }

  function handleBoardPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panStateRef.current;
    const el = scrollerRef.current;
    if (!pan?.active || !el) return;
    const dx = event.clientX - pan.startX;
    el.scrollLeft = pan.scrollLeft - dx;
  }

  function handleBoardPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panStateRef.current;
    if (!pan?.active) return;
    panStateRef.current = null;
    setIsPanning(false);
    scrollerRef.current?.releasePointerCapture?.(event.pointerId);
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveDealId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    const draggedId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    setActiveDealId(null);
    if (!overId) return;

    const deal = deals.find((d) => d.id === draggedId);
    if (!deal) return;

    if (overId === "outcome:won" && wonStage) {
      if (deal.stageId !== wonStage.id) onMoveDeal(deal, wonStage);
      return;
    }
    if (overId === "outcome:lost" && lostStage) {
      if (deal.stageId !== lostStage.id) onMoveDeal(deal, lostStage);
      return;
    }

    if (overId.startsWith("stage:")) {
      const targetStageId = overId.slice("stage:".length);
      const targetStage = pipeline.stages.find((s) => s.id === targetStageId);
      if (targetStage && deal.stageId !== targetStage.id) {
        onMoveDeal(deal, targetStage);
      }
    }
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveDealId(null)}
    >
      {/* Viewport-locked контейнер доски: горизонтальный скролл всегда в поле зрения */}
      <div
        ref={scrollerRef}
        onWheel={handleBoardWheel}
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={handleBoardPointerEnd}
        onPointerCancel={handleBoardPointerEnd}
        className={`relative mt-3 flex h-[calc(100vh-254px)] min-h-[500px] gap-3 overflow-x-auto overflow-y-hidden pb-3 ${
          isPanning ? "cursor-grabbing select-none" : "cursor-default"
        }`}
      >
        {activeStages.map((stage) => {
          const cards = dealsByStage.get(stage.id) ?? [];
          const stat = stageStats[stage.id] ?? { count: cards.length, totalAmount: 0 };
          const dominantCurrency = cards[0]?.currency ?? defaultCurrency;
          const limit = visibleLimits[stage.id] ?? COLUMN_PAGE_SIZE;
          const visibleCards = cards.slice(0, limit);
          const remaining = cards.length - visibleCards.length;

          return (
            <KanbanColumn
              key={stage.id}
              stage={stage}
              count={stat.count}
              totalAmount={stat.totalAmount}
              amountsByCurrency={stat.amountsByCurrency}
              currency={dominantCurrency}
              loading={loading}
              onQuickCreate={() => onQuickCreateInStage(stage.id)}
              quickCreateTitle={isProjectBoard ? t("crm.projects.newProject") : t("crm.deals.addDealToStage")}
            >
              {loading ? (
                <>
                  <DealCardSkeleton />
                  <DealCardSkeleton />
                  <DealCardSkeleton />
                </>
              ) : visibleCards.length === 0 ? (
                <div className="rounded-xl border border-dashed border-neutral-200/80 px-3 py-6 text-center font-sans text-[12px] text-neutral-400">
                  <span>
                    {isProjectBoard ? t("crm.projects.columnEmpty") : t("crm.deals.columnEmpty")}
                  </span>
                </div>
              ) : (
                visibleCards.map((deal) => (
                  <DraggableDealCard
                    key={deal.id}
                    deal={deal}
                    nowMs={nowMs}
                    isProjectBoard={isProjectBoard}
                    onOpenDeal={onOpenDeal}
                  />
                ))
              )}

              {!loading && remaining > 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    setVisibleState((prev) => {
                      const base = prev.key === currentResetKey ? prev.map : {};
                      return {
                        key: currentResetKey,
                        map: {
                          ...base,
                          [stage.id]: limit + COLUMN_PAGE_SIZE,
                        },
                      };
                    })
                  }
                  className="mt-1 h-9 w-full shrink-0 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12px] font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50"
                >
                  <span>{t("crm.deals.showMoreInColumn", { count: remaining })}</span>
                </button>
              ) : null}
            </KanbanColumn>
          );
        })}
      </div>

      {/* Нижняя панель быстрых исходов при перетаскивании */}
      <div
        className={`fixed inset-x-0 bottom-5 z-[70] mx-auto flex max-w-[680px] items-center justify-center gap-3 px-4 transition-all duration-200 ${
          activeDeal
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "pointer-events-none translate-y-8 opacity-0"
        }`}
      >
        {wonStage ? (
          <OutcomeDropZone
            id="outcome:won"
            tone="won"
            label={isProjectBoard ? t("crm.projects.completeProjectButton") : t("crm.drawer.winButton")}
            icon={<CheckCircle2 className="h-4 w-4" />}
          />
        ) : null}
        {lostStage ? (
          <OutcomeDropZone
            id="outcome:lost"
            tone="lost"
            label={isProjectBoard ? t("crm.projects.cancelProjectButton") : t("crm.drawer.loseButton")}
            icon={<XCircle className="h-4 w-4" />}
          />
        ) : null}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeDeal ? (
          <div className="w-[272px] rotate-[1deg] cursor-grabbing rounded-xl border border-neutral-300 bg-[#ffffff] p-3 shadow-xl">
            <DealCardBody deal={activeDeal} nowMs={nowMs} isProjectBoard={isProjectBoard} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function KanbanColumn({
  stage,
  count,
  totalAmount,
  amountsByCurrency,
  currency,
  loading = false,
  onQuickCreate,
  quickCreateTitle,
  children,
}: {
  stage: CrmStage;
  count: number;
  totalAmount: number;
  amountsByCurrency?: Record<string, number>;
  currency: string;
  loading?: boolean;
  onQuickCreate: () => void;
  quickCreateTitle: string;
  children: ReactNode;
}) {
  const { locale } = useI18n();
  const { setNodeRef, isOver } = useDroppable({ id: `stage:${stage.id}` });

  return (
    <section
      ref={setNodeRef}
      className={`flex h-full w-[288px] shrink-0 flex-col overflow-hidden rounded-2xl border bg-neutral-50/75 transition-colors ${
        isOver ? "border-strike bg-rose-50/30" : "border-neutral-200/80"
      }`}
    >
      <div
        className="h-[3px] w-full shrink-0"
        style={{ backgroundColor: stage.color || "#111113" }}
      />
      <header className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-2 border-b border-neutral-200/50 bg-neutral-50/95 px-3 py-2.5 backdrop-blur-sm">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate font-sans text-[13px] font-semibold tracking-[-0.01em] text-neutral-900">
              <span>{localizeDefaultCrmLabel(stage.name, locale)}</span>
            </h3>
            {loading ? (
              <span className="h-4 w-7 animate-pulse rounded-full bg-neutral-200/70" aria-hidden="true" />
            ) : (
              <span className="rounded-full bg-neutral-200/70 px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-neutral-700">
                {count}
              </span>
            )}
          </div>
          {loading ? (
            <div className="mt-1.5 h-3.5 w-20 animate-pulse rounded-md bg-neutral-200/70" aria-hidden="true" />
          ) : (
            <p className="mt-0.5 font-sans text-xs font-medium tabular-nums text-neutral-400">
              <span>{formatMultiCurrencyAmounts(amountsByCurrency, totalAmount, currency)}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          title={quickCreateTitle}
          className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900"
          onClick={onQuickCreate}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </header>
      <div className="scrollbar-crm flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 py-2">
        {children}
      </div>
    </section>
  );
}

function DealCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="shrink-0 rounded-xl border border-neutral-200/80 bg-[#ffffff] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="h-4 w-4/5 animate-pulse rounded-md bg-neutral-200/70" />
        <div className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-neutral-200/70" />
      </div>
      <div className="mt-2 h-3 w-1/2 animate-pulse rounded-md bg-neutral-200/70" />
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="h-4 w-16 animate-pulse rounded-md bg-neutral-200/70" />
        <div className="h-4 w-14 animate-pulse rounded-full bg-neutral-200/70" />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="h-3 w-20 animate-pulse rounded-md bg-neutral-200/70" />
        <div className="h-3 w-12 animate-pulse rounded-md bg-neutral-200/70" />
      </div>
    </div>
  );
}

const DraggableDealCard = memo(function DraggableDealCard({
  deal,
  nowMs,
  isProjectBoard,
  onOpenDeal,
}: {
  deal: CrmDeal;
  nowMs: number | null;
  isProjectBoard: boolean;
  onOpenDeal: (dealId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: deal.id,
  });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <article
      ref={setNodeRef}
      style={style}
      data-deal-card="true"
      {...listeners}
      {...attributes}
      onClick={() => onOpenDeal(deal.id)}
      className={`shrink-0 cursor-pointer select-none rounded-xl border border-neutral-200/80 bg-[#ffffff] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-shadow hover:border-neutral-300 hover:shadow-[0_2px_8px_rgba(0,0,0,0.05)] ${
        isDragging ? "opacity-35" : "opacity-100"
      }`}
    >
      <DealCardBody deal={deal} nowMs={nowMs} isProjectBoard={isProjectBoard} />
    </article>
  );
});

function ownerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

const DealCardBody = memo(function DealCardBody({
  deal,
  nowMs,
  isProjectBoard,
}: {
  deal: CrmDeal;
  nowMs: number | null;
  isProjectBoard: boolean;
}) {
  const { locale, t } = useI18n();
  const src = sourceAppearance(deal.source, locale);
  const contactLine = [deal.contact?.name, deal.contact?.company].filter(Boolean).join(" · ");
  const light = trafficLightInfo(deal.nextTaskAt, nowMs, locale);
  const todayIso = nowMs ? todayIsoDate(new Date(nowMs)) : todayIsoDate();
  const deadline = isProjectBoard
    ? computeProjectDeadlineState(deal.projectDueDate, Boolean(deal.closedAt), todayIso)
    : null;
  const payment = deal.paymentSummary ?? null;
  const checklist = deal.checklistProgress ?? null;

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-2 font-sans text-[13.5px] font-medium leading-snug tracking-[-0.01em] text-neutral-900">
          <span>{deal.title}</span>
        </p>
        <span
          title={light.label}
          className={`mt-1 h-2 w-2 shrink-0 rounded-full ${light.dotClass}`}
        />
      </div>

      {deal.isLockedByPlan ? (
        <div className="mt-2 space-y-2 rounded-lg border border-rose-200/80 bg-rose-50/50 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100/90 px-2 py-0.5 text-[10px] font-semibold text-[#cf0234]">
              <Lock className="h-2.5 w-2.5" />
              <span>{t("crm.deals.lockedLimitBadge")}</span>
            </span>
          </div>
          <p className="select-none text-[11.5px] text-neutral-500 blur-[3px]" aria-hidden="true">
            +7 (999) 555-35-35 · lead@mail.ru
          </p>
          <Link
            href="/dashboard/billing?tab=sites"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            className="inline-flex w-full items-center justify-center rounded-lg bg-neutral-900 px-2.5 py-1.5 text-[11px] font-semibold text-[#ffffff] transition hover:bg-neutral-800"
          >
            <span>{t("crm.deals.upgradeToUnlock")}</span>
          </Link>
        </div>
      ) : (
        <>
          {contactLine ? (
            <p className="mt-1 truncate text-[12px] text-neutral-500">
              <span>{contactLine}</span>
            </p>
          ) : null}
          {!isProjectBoard && deal.contact?.address ? (
            <p className="mt-0.5 flex items-center gap-1 truncate text-[11.5px] text-neutral-400">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{deal.contact.address}</span>
            </p>
          ) : null}
          {!isProjectBoard && deal.agentName ? (
            <div className="mt-1">
              <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10.5px] font-medium text-neutral-600">
                <Bot className="h-2.5 w-2.5 shrink-0 text-neutral-500" aria-hidden="true" />
                <span className="truncate">{deal.agentName}</span>
              </span>
            </div>
          ) : null}
        </>
      )}

      {isProjectBoard ? (
        <div className="mt-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold tracking-tight tabular-nums text-neutral-950">
              {deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}
            </span>
            {checklist && checklist.total > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-neutral-700">
                <Check className="h-2.5 w-2.5 text-emerald-600" strokeWidth={2.5} aria-hidden="true" />
                <span>
                  {checklist.done}/{checklist.total}
                </span>
              </span>
            ) : null}
          </div>

          {deal.amount > 0 ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-neutral-500">
                <span className="tabular-nums font-medium text-neutral-700">
                  {t("crm.projects.cardPaidPct", { pct: payment?.paidPct ?? 0 })}
                </span>
                {payment && payment.remainingAmount > 0 ? (
                  <span className="truncate tabular-nums text-neutral-500">
                    {t("crm.projects.cardRemainingShort", {
                      amount: formatMoney(payment.remainingAmount, deal.currency),
                    })}
                  </span>
                ) : null}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all"
                  style={{ width: `${payment?.paidPct ?? 0}%` }}
                />
              </div>
            </div>
          ) : payment && payment.paidTotal > 0 ? (
            <p className="text-[11px] font-medium tabular-nums text-emerald-700">
              {t("crm.projects.cardPaidAmountShort", {
                amount: formatMoney(payment.paidTotal, deal.currency),
              })}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            {deadline && deadline.state !== "none" && deal.projectDueDate ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium tabular-nums ${
                  deadline.state === "overdue"
                    ? "bg-rose-50 text-[#cf0234]"
                    : deadline.state === "due_soon"
                      ? "bg-amber-50 text-amber-800"
                      : "bg-neutral-100 text-neutral-600"
                }`}
              >
                <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {t("crm.projects.dueDateShort", {
                    date: formatShortIsoDate(deal.projectDueDate, locale),
                  })}
                </span>
              </span>
            ) : (
              <span className={`inline-flex items-center gap-1 font-medium ${light.textClass}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${light.dotClass}`} />
                <span>{light.label}</span>
              </span>
            )}

            <div className="flex items-center gap-1.5 text-neutral-400">
              {deal.ownerName ? (
                <span
                  title={`${t("crm.deals.colOwner")}: ${deal.ownerName}`}
                  className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-700"
                >
                  {ownerInitials(deal.ownerName)}
                </span>
              ) : null}
              {deadline && deadline.state !== "none" ? (
                <span className={`inline-flex items-center gap-1 text-[10.5px] font-medium ${light.textClass}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${light.dotClass}`} />
                </span>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold tracking-tight tabular-nums text-neutral-950">
              {deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${src.tone}`}
            >
              <SourceIcon source={deal.source} />
              <span>{src.label}</span>
            </span>
          </div>

          {payment && payment.paidTotal > 0 ? (
            <div className="mt-1.5">
              <span className="inline-flex max-w-full items-center rounded-md border border-emerald-200/70 bg-emerald-50/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-emerald-700">
                <span className="truncate">
                  {t("crm.projects.cardPaidAmountShort", {
                    amount: formatMoney(payment.paidTotal, deal.currency),
                  })}
                </span>
              </span>
            </div>
          ) : null}

          <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
            <span className={`inline-flex items-center gap-1 font-medium ${light.textClass}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${light.dotClass}`} />
              <span>{light.label}</span>
            </span>
            <div className="flex items-center gap-1.5 text-neutral-400">
              {deal.ownerName ? (
                <span
                  title={`${t("crm.deals.colOwner")}: ${deal.ownerName}`}
                  className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-700"
                >
                  {ownerInitials(deal.ownerName)}
                </span>
              ) : null}
              <span className="shrink-0 tabular-nums">{formatWhen(deal.createdAt, nowMs, locale)}</span>
            </div>
          </div>
        </>
      )}
    </>
  );
});

function SourceIcon({ source }: { source: string }) {
  switch (source) {
    case "voice_agent":
      return <Mic className="h-2.5 w-2.5" />;
    case "chat_agent":
      return <MessageSquare className="h-2.5 w-2.5" />;
    case "import":
      return <Upload className="h-2.5 w-2.5" />;
    case "manual":
      return <User className="h-2.5 w-2.5" />;
    case "webhook":
      return <Webhook className="h-2.5 w-2.5" />;
    default:
      return <Globe className="h-2.5 w-2.5" />;
  }
}

function OutcomeDropZone({
  id,
  tone,
  label,
  icon,
}: {
  id: string;
  tone: "won" | "lost";
  label: string;
  icon: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const classes =
    tone === "won"
      ? isOver
        ? "border-emerald-600 bg-emerald-600 text-[#ffffff] shadow-xl scale-[1.02]"
        : "border-emerald-300 bg-emerald-50/95 text-emerald-800 shadow-lg"
      : isOver
        ? "border-strike bg-strike text-[#ffffff] shadow-xl scale-[1.02]"
        : "border-rose-300 bg-rose-50/95 text-[#cf0234] shadow-lg";

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-1 items-center justify-center gap-2 rounded-2xl border px-5 py-3.5 text-[13px] font-semibold backdrop-blur transition-all ${classes}`}
    >
      {icon}
      <span>{label}</span>
    </div>
  );
}
