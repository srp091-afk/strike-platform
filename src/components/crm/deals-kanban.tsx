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
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { formatMoney, formatWhen, sourceAppearance, trafficLightInfo } from "@/components/crm/crm-api";
import type { CrmDeal, CrmPipeline, CrmStage, CrmStageStats } from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

const COLUMN_PAGE_SIZE = 40;

type DealsKanbanProps = {
  pipeline: CrmPipeline;
  deals: CrmDeal[];
  stageStats: Record<string, CrmStageStats>;
  nowMs: number | null;
  onOpenDeal: (dealId: string) => void;
  onMoveDeal: (deal: CrmDeal, targetStage: CrmStage) => void;
  onQuickCreateInStage: (stageId: string) => void;
};

export function DealsKanban({
  pipeline,
  deals,
  stageStats,
  nowMs,
  onOpenDeal,
  onMoveDeal,
  onQuickCreateInStage,
}: DealsKanbanProps) {
  const { locale, t } = useI18n();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [visibleLimits, setVisibleLimits] = useState<Record<string, number>>({});
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const columnRefs = useRef<Map<string, HTMLElement>>(new Map());
  const panStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const activeStages = pipeline.stages.filter((stage) => stage.stageType === "active");
  const wonStage = pipeline.stages.find((stage) => stage.stageType === "won") ?? null;
  const lostStage = pipeline.stages.find((stage) => stage.stageType === "lost") ?? null;
  const activeDeal = activeDealId ? deals.find((d) => d.id === activeDealId) ?? null : null;

  const updateScrollButtons = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateScrollButtons();
    const onScroll = () => updateScrollButtons();
    el.addEventListener("scroll", onScroll, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => updateScrollButtons());
      resizeObserver.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", onScroll);
      resizeObserver?.disconnect();
    };
  }, [activeStages.length, updateScrollButtons]);

  function scrollByColumns(direction: -1 | 1) {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * 596, behavior: "smooth" });
  }

  function jumpToStage(stageId: string) {
    const col = columnRefs.current.get(stageId);
    if (!col) return;
    col.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }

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

  const showScrollBar = canScrollLeft || canScrollRight;

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveDealId(null)}
    >
      {/* Компактная навигация по этапам и кнопки горизонтальной прокрутки сверху */}
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="scrollbar-crm flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
          {activeStages.map((stage) => {
            const statCount =
              stageStats[stage.id]?.count ??
              deals.reduce((acc, d) => (d.stageId === stage.id ? acc + 1 : acc), 0);
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => jumpToStage(stage.id)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: stage.color || "#111113" }}
                />
                <span className="max-w-[140px] truncate">
                  {localizeDefaultCrmLabel(stage.name, locale)}
                </span>
                <span className="tabular-nums text-[10.5px] text-zinc-400">{statCount}</span>
              </button>
            );
          })}
        </div>

        {showScrollBar ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!canScrollLeft}
              onClick={() => scrollByColumns(-1)}
              aria-label={t("crm.deals.scrollLeft")}
              title={t("crm.deals.scrollLeft")}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-700 shadow-2xs transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canScrollRight}
              onClick={() => scrollByColumns(1)}
              aria-label={t("crm.deals.scrollRight")}
              title={t("crm.deals.scrollRight")}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-700 shadow-2xs transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        ) : null}
      </div>

      {/* Viewport-locked контейнер доски: горизонтальный скролл всегда в поле зрения */}
      <div
        ref={scrollerRef}
        onWheel={handleBoardWheel}
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={handleBoardPointerEnd}
        onPointerCancel={handleBoardPointerEnd}
        className={`relative mt-2.5 flex h-[calc(100vh-300px)] min-h-[460px] gap-3 overflow-x-auto overflow-y-hidden pb-3 ${
          isPanning ? "cursor-grabbing select-none" : "cursor-default"
        }`}
      >
        {activeStages.map((stage) => {
          const cards = deals.filter((deal) => deal.stageId === stage.id);
          const stat = stageStats[stage.id] ?? { count: cards.length, totalAmount: 0 };
          const dominantCurrency = cards[0]?.currency ?? "USD";
          const limit = visibleLimits[stage.id] ?? COLUMN_PAGE_SIZE;
          const visibleCards = cards.slice(0, limit);
          const remaining = cards.length - visibleCards.length;

          return (
            <KanbanColumn
              key={stage.id}
              stage={stage}
              count={stat.count}
              totalAmount={stat.totalAmount}
              currency={dominantCurrency}
              onRegisterRef={(node) => {
                if (node) columnRefs.current.set(stage.id, node);
                else columnRefs.current.delete(stage.id);
              }}
              onQuickCreate={() => onQuickCreateInStage(stage.id)}
            >
              {visibleCards.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200/80 px-3 py-6 text-center text-[12px] text-zinc-400">
                  <span>{t("crm.deals.columnEmpty")}</span>
                </div>
              ) : (
                visibleCards.map((deal) => (
                  <DraggableDealCard
                    key={deal.id}
                    deal={deal}
                    nowMs={nowMs}
                    onOpen={() => onOpenDeal(deal.id)}
                  />
                ))
              )}

              {remaining > 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimits((prev) => ({
                      ...prev,
                      [stage.id]: limit + COLUMN_PAGE_SIZE,
                    }))
                  }
                  className="mt-1 h-9 w-full shrink-0 cursor-pointer rounded-xl border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50"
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
            label={t("crm.drawer.winButton")}
            icon={<CheckCircle2 className="h-4 w-4" />}
          />
        ) : null}
        {lostStage ? (
          <OutcomeDropZone
            id="outcome:lost"
            tone="lost"
            label={t("crm.drawer.loseButton")}
            icon={<XCircle className="h-4 w-4" />}
          />
        ) : null}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeDeal ? (
          <div className="w-[272px] rotate-[1deg] cursor-grabbing rounded-xl border border-zinc-300 bg-white p-3 shadow-xl">
            <DealCardBody deal={activeDeal} nowMs={nowMs} />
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
  currency,
  onRegisterRef,
  onQuickCreate,
  children,
}: {
  stage: CrmStage;
  count: number;
  totalAmount: number;
  currency: string;
  onRegisterRef: (node: HTMLElement | null) => void;
  onQuickCreate: () => void;
  children: ReactNode;
}) {
  const { locale, t } = useI18n();
  const { setNodeRef, isOver } = useDroppable({ id: `stage:${stage.id}` });

  const combinedRef = useCallback(
    (node: HTMLElement | null) => {
      setNodeRef(node);
      onRegisterRef(node);
    },
    [setNodeRef, onRegisterRef],
  );

  return (
    <section
      ref={combinedRef}
      className={`flex h-full w-[288px] shrink-0 flex-col overflow-hidden rounded-2xl border bg-zinc-50/75 transition-colors ${
        isOver ? "border-[#cf0234] bg-rose-50/30" : "border-zinc-200/80"
      }`}
    >
      <div
        className="h-[3px] w-full shrink-0"
        style={{ backgroundColor: stage.color || "#111113" }}
      />
      <header className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-2 border-b border-zinc-200/50 bg-zinc-50/95 px-3 py-2.5 backdrop-blur-sm">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[13px] font-semibold text-zinc-900">
              <span>{localizeDefaultCrmLabel(stage.name, locale)}</span>
            </h3>
            <span className="rounded-full bg-zinc-200/70 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-700">
              {count}
            </span>
          </div>
          <p className="mt-0.5 text-[11.5px] font-medium tabular-nums text-zinc-500">
            <span>{formatMoney(totalAmount, currency)}</span>
          </p>
        </div>
        <button
          type="button"
          title={t("crm.deals.addDealToStage")}
          className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900"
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

function DraggableDealCard({
  deal,
  nowMs,
  onOpen,
}: {
  deal: CrmDeal;
  nowMs: number | null;
  onOpen: () => void;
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
      onClick={onOpen}
      className={`shrink-0 cursor-pointer select-none rounded-xl border border-zinc-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-shadow hover:border-zinc-300 hover:shadow-[0_2px_8px_rgba(0,0,0,0.05)] ${
        isDragging ? "opacity-35" : "opacity-100"
      }`}
    >
      <DealCardBody deal={deal} nowMs={nowMs} />
    </article>
  );
}

function ownerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

function DealCardBody({ deal, nowMs }: { deal: CrmDeal; nowMs: number | null }) {
  const { locale, t } = useI18n();
  const src = sourceAppearance(deal.source, locale);
  const contactLine = [deal.contact?.name, deal.contact?.company].filter(Boolean).join(" · ");
  const light = trafficLightInfo(deal.nextTaskAt, nowMs, locale);

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-2 text-[13.5px] font-medium leading-snug text-zinc-950">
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
          <p className="select-none text-[11.5px] text-zinc-500 blur-[3px]" aria-hidden="true">
            +7 (999) 555-35-35 · lead@mail.ru
          </p>
          <Link
            href="/dashboard/billing?tab=sites"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            className="inline-flex w-full items-center justify-center rounded-lg bg-zinc-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-zinc-800"
          >
            <span>{t("crm.deals.upgradeToUnlock")}</span>
          </Link>
        </div>
      ) : (
        <>
          {contactLine ? (
            <p className="mt-1 truncate text-[12px] text-zinc-500">
              <span>{contactLine}</span>
            </p>
          ) : null}
          {deal.contact?.address ? (
            <p className="mt-0.5 flex items-center gap-1 truncate text-[11.5px] text-zinc-400">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{deal.contact.address}</span>
            </p>
          ) : null}
        </>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold tracking-tight tabular-nums text-zinc-950">
          {deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${src.tone}`}
        >
          <SourceIcon source={deal.source} />
          <span>{src.label}</span>
        </span>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
        <span className={`inline-flex items-center gap-1 font-medium ${light.textClass}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${light.dotClass}`} />
          <span>{light.label}</span>
        </span>
        <div className="flex items-center gap-1.5 text-zinc-400">
          {deal.ownerName ? (
            <span
              title={`${t("crm.deals.colOwner")}: ${deal.ownerName}`}
              className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700"
            >
              {ownerInitials(deal.ownerName)}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">{formatWhen(deal.createdAt, nowMs, locale)}</span>
        </div>
      </div>
    </>
  );
}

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
        ? "border-emerald-600 bg-emerald-600 text-white shadow-xl scale-[1.02]"
        : "border-emerald-300 bg-emerald-50/95 text-emerald-800 shadow-lg"
      : isOver
        ? "border-[#cf0234] bg-[#cf0234] text-white shadow-xl scale-[1.02]"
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
