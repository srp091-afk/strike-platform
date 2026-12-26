"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown, Copy, GripVertical, Loader2, Pause, Play, Send, Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import useSWR from "swr";

import { controlCampaign, createCampaignDraft, deleteCampaign, reorderCampaigns } from "@/app/leads/actions";
import { CampaignStatusBadge, ForceActivateBadge, ProgressBar } from "@/components/outreach/outreach-ui";
import { useAdoptDefaultTimeZone } from "@/components/outreach/timezone-field";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import {
  groupAndSortCampaigns,
  isDailyLimitCampaign,
  reorderCampaignIdsWithinSection,
  type CampaignFilterKey,
  type CampaignSectionKey,
} from "@/lib/outreach-campaigns-order";
import { browserTimeZone } from "@/lib/outreach-schedule";
import {
  OUTREACH_CHANNELS,
  computeRemainingToday,
  type OutreachCampaignCard,
  type OutreachStatus,
} from "@/lib/outreach-types";
import { jsonFetcher, useClientReady } from "@/lib/swr";
import { cn } from "@/lib/utils";

type CampaignList = { campaigns: OutreachCampaignCard[] };
type ControlAction = "start" | "pause" | "stop";
type PendingControl = { action: ControlAction; from: OutreachStatus };

const NEXT_STATUS: Record<ControlAction, OutreachStatus> = {
  start: "active",
  pause: "paused",
  stop: "completed",
};

const SECTION_META: ReadonlyArray<{ key: CampaignSectionKey; title: string; collapsible?: boolean }> = [
  { key: "active", title: "В работе" },
  { key: "paused", title: "На паузе" },
  { key: "completed", title: "Завершённые", collapsible: true },
];

const EMPTY_FILTER_MESSAGE: Record<CampaignSectionKey, string> = {
  active: "Нет кампаний в работе. Запустите любую кампанию из раздела «На паузе».",
  paused: "Нет кампаний на паузе или в черновиках.",
  completed: "Завершённых кампаний пока нет.",
};

function NewCampaignButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      disabled={pending}
      className="h-10 shrink-0 rounded-xl border border-strike bg-strike px-4 font-sans text-[13px] font-semibold tracking-normal text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-all duration-150 hover:border-[#b5022d] hover:bg-[#b5022d] hover:shadow-[0_2px_8px_rgba(207,2,52,0.28)] active:scale-[0.98]"
      onClick={() => startTransition(() => createCampaignDraft(browserTimeZone()))}
    >
      {pending ? "Создаём..." : "+ Новая кампания"}
    </Button>
  );
}

function formatDate(value: string) {
  return value ? new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" }) : "";
}

export function OutreachPageClient() {
  const ready = useClientReady();
  const { data, error, isLoading, mutate } = useSWR<CampaignList>("/api/leads", jsonFetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
    refreshInterval: (latest) => (latest?.campaigns.some((item) => item.status === "active") ? 20_000 : 0),
  });
  const campaigns = useMemo(() => (ready ? (data?.campaigns ?? []) : []), [ready, data]);
  useAdoptDefaultTimeZone(campaigns, () => void mutate());

  // Локальный порядок карточек: применяется сразу при перетаскивании, не дожидаясь ответа сервера.
  const [orderIds, setOrderIds] = useState<string[] | null>(null);
  const [statusFilter, setStatusFilter] = useState<CampaignFilterKey>("all");
  const [completedCollapsed, setCompletedCollapsed] = useState(false);
  const [duplicatingIds, setDuplicatingIds] = useState<Set<string>>(() => new Set());
  const [pendingControls, setPendingControls] = useState<Record<string, PendingControl>>({});

  const orderedCampaigns = useMemo(() => {
    if (!orderIds) return campaigns;
    const position = new Map(orderIds.map((id, index) => [id, index]));
    // Кампании вне локального порядка (только что созданные / скопированные) остаются сверху.
    return [...campaigns].sort((a, b) => (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1));
  }, [campaigns, orderIds]);

  const grouped = useMemo(() => groupAndSortCampaigns(orderedCampaigns), [orderedCampaigns]);

  const visibleSections = useMemo(() => {
    const keys = statusFilter === "all" ? SECTION_META : SECTION_META.filter((item) => item.key === statusFilter);
    return keys
      .map((meta) => ({ ...meta, items: grouped[meta.key] }))
      .filter((section) => section.items.length > 0);
  }, [grouped, statusFilter]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function handleSectionDragEnd(section: CampaignSectionKey, event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const next = reorderCampaignIdsWithinSection(grouped, section, String(active.id), String(over.id));
    if (!next) return;
    const previous = orderIds;
    setOrderIds(next);
    try {
      const result = await reorderCampaigns(next);
      if (!result.ok) throw new Error(result.error ?? "Не удалось сохранить порядок.");
      void mutate();
    } catch (caught) {
      setOrderIds(previous);
      toast.error(caught instanceof Error ? caught.message : "Не удалось сохранить порядок.");
    }
  }

  async function handleControl(campaign: OutreachCampaignCard, action: ControlAction) {
    if (pendingControls[campaign.id]) return;
    const previousStatus = campaign.status;
    setPendingControls((current) => ({ ...current, [campaign.id]: { action, from: previousStatus } }));
    await mutate(
      (current) =>
        current && {
          campaigns: current.campaigns.map((item) =>
            item.id === campaign.id ? { ...item, status: NEXT_STATUS[action] } : item,
          ),
        },
      { revalidate: false },
    );
    try {
      const result = await controlCampaign(campaign.id, action);
      if (result.ok) {
        toast.success(result.message ?? "Готово");
        void mutate();
      } else {
        toast.error(result.error);
        await mutate(
          (current) =>
            current && {
              campaigns: current.campaigns.map((item) =>
                item.id === campaign.id ? { ...item, status: previousStatus } : item,
              ),
            },
          { revalidate: true },
        );
      }
    } catch {
      toast.error("Не удалось обновить статус кампании.");
      await mutate(
        (current) =>
          current && {
            campaigns: current.campaigns.map((item) =>
              item.id === campaign.id ? { ...item, status: previousStatus } : item,
            ),
          },
        { revalidate: true },
      );
    } finally {
      setPendingControls((current) => {
        const next = { ...current };
        delete next[campaign.id];
        return next;
      });
    }
  }

  async function duplicate(campaign: OutreachCampaignCard) {
    if (duplicatingIds.has(campaign.id)) return;
    setDuplicatingIds((current) => {
      const next = new Set(current);
      next.add(campaign.id);
      return next;
    });
    try {
      const response = await fetch(`/api/leads/${campaign.id}/duplicate`, { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as { campaign?: OutreachCampaignCard; error?: string };
      if (!response.ok || !payload.campaign) {
        toast.error(payload.error ?? "Не удалось дублировать кампанию.");
        return;
      }
      const created = payload.campaign;
      setOrderIds((current) => (current ? [created.id, ...current.filter((id) => id !== created.id)] : current));
      await mutate(
        (current) => ({
          campaigns: [created, ...(current?.campaigns ?? []).filter((item) => item.id !== created.id)],
        }),
        { revalidate: false },
      );
      toast.success(`Создана копия «${created.name}»`);
      void mutate();
    } catch {
      toast.error("Не удалось дублировать кампанию.");
    } finally {
      setDuplicatingIds((current) => {
        const next = new Set(current);
        next.delete(campaign.id);
        return next;
      });
    }
  }

  async function remove(campaign: OutreachCampaignCard) {
    if (!window.confirm(`Удалить кампанию «${campaign.name}» вместе с базой и логами?`)) return;
    const result = await deleteCampaign(campaign.id);
    if (!result.ok) return toast.error(result.error);
    toast.success("Кампания удалена");
    setOrderIds((current) => (current ? current.filter((id) => id !== campaign.id) : current));
    void mutate();
  }

  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 max-w-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">Рассылки</p>
          <h1 className="mt-1 font-sans text-[26px] font-semibold leading-snug tracking-[-0.015em] text-neutral-900">
            Лидогенерация
          </h1>
          <p className="mt-1.5 text-sm leading-6 text-neutral-500">
            Загрузите базу, выберите агента и канал: ИИ изучит сайт каждого контакта и отправит персональное первое
            сообщение. Ответы клиентов подхватит агент.
          </p>
        </div>
        <NewCampaignButton />
      </header>

      {error ? (
        <p className="mt-8 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error.message}
        </p>
      ) : !ready ? null : isLoading && !data ? (
        <div className="mt-8 grid gap-2.5">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="h-24 animate-pulse rounded-2xl border border-neutral-200/80 bg-neutral-100/80"
            />
          ))}
        </div>
      ) : orderedCampaigns.length === 0 ? (
        <div className="mt-14 grid place-items-center">
          <div className="grid max-w-md justify-items-center rounded-2xl border border-neutral-200/80 bg-[#ffffff] px-8 py-14 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex size-11 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500">
              <Send className="size-5" strokeWidth={1.75} />
            </div>
            <p className="mt-4 text-sm leading-6 text-neutral-500">
              Кампаний пока нет. Создайте первую, чтобы ИИ отправил персональное первое сообщение каждому контакту.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div
            className="mt-6 flex flex-wrap items-center gap-2"
            role="tablist"
            aria-label="Фильтр кампаний по статусу"
          >
            {(
              [
                { value: "all", label: "Все", count: grouped.counts.all },
                { value: "active", label: "В работе", count: grouped.counts.active },
                { value: "paused", label: "На паузе", count: grouped.counts.paused },
                { value: "completed", label: "Завершённые", count: grouped.counts.completed },
              ] as const
            ).map((item) => {
              const active = statusFilter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(item.value)}
                  className={cn(
                    "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-strike/30",
                    active
                      ? "border-strike bg-strike text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)]"
                      : "border-neutral-200/80 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:bg-neutral-50/80 hover:text-neutral-900",
                  )}
                >
                  <span>{item.label}</span>
                  <span
                    className={cn(
                      "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none tabular-nums transition-colors",
                      active ? "bg-[#ffffff]/20 text-[#ffffff]" : "bg-neutral-100 text-neutral-600",
                    )}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          {visibleSections.length === 0 && statusFilter !== "all" ? (
            <p className="mt-6 rounded-2xl border border-dashed border-neutral-200 bg-[#ffffff] px-6 py-12 text-center text-sm text-neutral-500">
              {EMPTY_FILTER_MESSAGE[statusFilter]}
            </p>
          ) : (
            <div className="mt-6 min-w-0 space-y-6">
              {visibleSections.map((section) => {
                const isCollapsible = Boolean(section.collapsible) && statusFilter !== section.key;
                const isCollapsed = isCollapsible && completedCollapsed;
                const hasLiveActive =
                  section.key === "active" && section.items.some((item) => !isDailyLimitCampaign(item));

                return (
                  <section key={section.key} className="min-w-0">
                    {isCollapsible ? (
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() => setCompletedCollapsed((current) => !current)}
                        className="group flex w-full items-center gap-2.5 px-1 py-0.5 text-left"
                      >
                        <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-neutral-400 transition-colors group-hover:text-neutral-600">
                          {section.title}
                        </span>
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-neutral-500">
                          {section.items.length}
                        </span>
                        <span className="h-px flex-1 bg-neutral-200/70" aria-hidden="true" />
                        <ChevronDown
                          className={cn(
                            "size-4 shrink-0 text-neutral-400 transition-transform duration-200 group-hover:text-neutral-600",
                            !isCollapsed && "rotate-180",
                          )}
                        />
                      </button>
                    ) : (
                      <div className="flex items-center gap-2.5 px-1 py-0.5">
                        {hasLiveActive ? (
                          <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                        ) : null}
                        <h2 className="font-sans text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                          {section.title}
                        </h2>
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-neutral-500">
                          {section.items.length}
                        </span>
                        <span className="h-px flex-1 bg-neutral-200/70" aria-hidden="true" />
                      </div>
                    )}

                    {!isCollapsed ? (
                      <DndContext
                        id={`outreach-campaigns-dnd-${section.key}`}
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(event) => void handleSectionDragEnd(section.key, event)}
                      >
                        <SortableContext
                          items={section.items.map((campaign) => campaign.id)}
                          strategy={verticalListSortingStrategy}
                        >
                          <ul className="mt-3 flex w-full max-w-full min-w-0 flex-col gap-2.5">
                            {section.items.map((campaign) => (
                              <SortableCampaignCard
                                key={campaign.id}
                                campaign={campaign}
                                section={section.key}
                                pendingControl={pendingControls[campaign.id] ?? null}
                                onControl={(action) => void handleControl(campaign, action)}
                                duplicating={duplicatingIds.has(campaign.id)}
                                onDuplicate={() => void duplicate(campaign)}
                                onRemove={() => void remove(campaign)}
                              />
                            ))}
                          </ul>
                        </SortableContext>
                      </DndContext>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SortableCampaignCard({
  campaign,
  section,
  pendingControl,
  onControl,
  duplicating,
  onDuplicate,
  onRemove,
}: {
  campaign: OutreachCampaignCard;
  section: CampaignSectionKey;
  pendingControl: PendingControl | null;
  onControl: (action: ControlAction) => void;
  duplicating: boolean;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: campaign.id,
  });

  const channel = OUTREACH_CHANNELS.find((item) => item.value === campaign.channel_type)?.label;
  const totalDonePct = campaign.total > 0 ? Math.min(100, Math.round(((campaign.sent + campaign.failed) / campaign.total) * 100)) : 0;
  const remainingToday = campaign.remaining_today ?? computeRemainingToday(campaign.daily_limit, campaign.sent_today);
  const dailyLimitReached = isDailyLimitCampaign(campaign);
  const isActiveLive = section === "active" && !dailyLimitReached;
  const isCompleted = section === "completed";

  const surfaceClass = isActiveLive
    ? "border-emerald-200/90 bg-[#ffffff] ring-1 ring-emerald-500/[0.08] hover:border-emerald-300 hover:shadow-sm"
    : isCompleted
      ? "border-neutral-200/70 bg-neutral-50/60 hover:border-neutral-300/90 hover:bg-[#ffffff]"
      : "border-neutral-200/80 bg-[#ffffff] hover:border-neutral-300 hover:shadow-sm";

  const progressBarClass = isCompleted
    ? "bg-neutral-300"
    : isActiveLive
      ? "bg-emerald-500"
      : dailyLimitReached
        ? "bg-amber-500"
        : "bg-strike";

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "relative w-full max-w-full min-w-0 overflow-hidden rounded-2xl border px-4 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all duration-150 sm:px-5",
        surfaceClass,
        isDragging && "z-10 border-neutral-300 shadow-lg ring-1 ring-neutral-200/80",
      )}
    >
      <div className="flex w-full min-w-0 items-start gap-2 xl:items-center">
        <button
          type="button"
          ref={setActivatorNodeRef}
          aria-label={`Перетащить кампанию ${campaign.name}`}
          title="Перетащите, чтобы изменить порядок"
          className="-ml-1 mt-0.5 flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600 active:cursor-grabbing xl:mt-0"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" strokeWidth={1.75} />
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-3.5 xl:flex-row xl:items-center xl:gap-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5">
              <CampaignStatusBadge
                status={campaign.status}
                sentToday={campaign.sent_today}
                dailyLimit={campaign.daily_limit}
                workTimeStart={campaign.work_time_start}
                workTimeEnd={campaign.work_time_end}
                timezone={campaign.timezone}
                timezoneIsDefault={campaign.timezone_is_default}
              />
              {campaign.force_activate_agent ? <ForceActivateBadge /> : null}
              <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-neutral-500">
                <span>Агент:</span>
                <span
                  title={campaign.agent_name ?? undefined}
                  className="max-w-[180px] truncate font-medium text-neutral-700"
                >
                  {campaign.agent_name ?? "не выбран"}
                </span>
              </span>
              <span className="text-neutral-300" aria-hidden="true">
                ·
              </span>
              <span className="text-neutral-500">
                Канал: <span className="font-medium text-neutral-700">{channel ?? "не выбран"}</span>
              </span>
              {campaign.created_at ? (
                <>
                  <span className="text-neutral-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="tabular-nums text-neutral-400" suppressHydrationWarning>
                    {formatDate(campaign.created_at)}
                  </span>
                </>
              ) : null}
            </div>
            <Link
              href={`/leads/${campaign.id}`}
              title={campaign.name}
              className={cn(
                "mt-1.5 block truncate font-sans text-[15.5px] font-semibold leading-snug tracking-[-0.01em] transition-colors hover:text-strike",
                isCompleted ? "text-neutral-600" : "text-neutral-900",
              )}
            >
              {campaign.name}
            </Link>
          </div>

          <div className="flex min-w-0 shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between xl:justify-end xl:gap-5">
            <div className="w-full shrink-0 sm:w-[228px] xl:w-[228px]">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[12.5px] font-semibold tabular-nums text-neutral-900">
                  {campaign.sent} / {campaign.total} <span className="font-normal text-neutral-500">всего</span>
                  {campaign.failed > 0 ? (
                    <span className="ml-1.5 text-[11px] font-medium tabular-nums text-rose-600">
                      ошибок: {campaign.failed}
                    </span>
                  ) : null}
                </p>
                <span className="text-[11px] font-medium tabular-nums text-neutral-500">{totalDonePct}%</span>
              </div>
              <div className="mt-1.5">
                <ProgressBar
                  sent={campaign.sent}
                  failed={campaign.failed}
                  total={campaign.total}
                  barClassName={progressBarClass}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                {campaign.daily_limit > 0 ? (
                  <span className="text-neutral-500">
                    Сегодня:{" "}
                    <span className="font-semibold tabular-nums text-neutral-800">
                      {campaign.sent_today} / {campaign.daily_limit}
                    </span>
                  </span>
                ) : (
                  <span className="text-neutral-500">
                    Сегодня: <span className="font-semibold tabular-nums text-neutral-800">{campaign.sent_today}</span>
                  </span>
                )}
                {campaign.daily_limit > 0 && remainingToday !== null ? (
                  remainingToday === 0 ? (
                    <span
                      title="Лимит на сегодня исчерпан"
                      className="inline-flex shrink-0 items-center rounded-full border border-amber-200/80 bg-amber-50/80 px-2 py-0.5 text-[10.5px] font-medium text-amber-800"
                    >
                      Лимит исчерпан
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center rounded-full border border-neutral-200/80 bg-neutral-50/90 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-neutral-600">
                      Осталось: {remainingToday}
                    </span>
                  )
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-nowrap">
              <CampaignControls
                campaign={campaign}
                pending={pendingControl}
                onControl={onControl}
              />
              <Button
                asChild
                variant="outline"
                className="h-8 rounded-lg border-neutral-200/80 bg-[#ffffff] px-3 font-sans text-xs font-medium tracking-normal text-neutral-700 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
              >
                <Link href={`/leads/${campaign.id}`}>Открыть</Link>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={duplicating}
                className="size-8 rounded-lg border-neutral-200/80 bg-[#ffffff] text-neutral-500 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                aria-label={`Дублировать ${campaign.name}`}
                title="Дублировать кампанию"
                onClick={onDuplicate}
              >
                {duplicating ? <Loader2 className="size-3.5 animate-spin" /> : <Copy className="size-3.5" />}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-8 rounded-lg border-neutral-200/80 bg-[#ffffff] text-neutral-500 shadow-none transition-all duration-150 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                aria-label={`Удалить ${campaign.name}`}
                title="Удалить кампанию"
                onClick={onRemove}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

/** Тот же controlCampaign, что на вкладке «Мониторинг». Бейдж и секция меняются сразу, откатываются при ошибке сервера. */
function CampaignControls({
  campaign,
  pending,
  onControl,
}: {
  campaign: OutreachCampaignCard;
  pending: PendingControl | null;
  onControl: (action: ControlAction) => void;
}) {
  const controllable = campaign.status === "active" || campaign.status === "paused";
  if (!controllable && !pending) return null;

  const shown = pending?.from ?? campaign.status;
  const actions: ControlAction[] = shown === "paused" ? ["start", "stop"] : ["pause", "stop"];

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {actions.map((action) => {
        const busy = pending?.action === action;
        const play = action === "start";
        const pause = action === "pause";
        const label = play ? "Запустить" : pause ? "Поставить на паузу" : "Остановить кампанию";
        const Icon = busy ? Loader2 : play ? Play : pause ? Pause : Square;
        return (
          <Button
            key={action}
            type="button"
            size="icon"
            variant={play ? "default" : "outline"}
            className={
              play
                ? "size-8 rounded-lg border border-strike bg-strike text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-all duration-150 hover:border-[#b5022d] hover:bg-[#b5022d] hover:shadow-[0_2px_6px_rgba(207,2,52,0.26)] active:scale-[0.97]"
                : pause
                  ? "size-8 rounded-lg border-neutral-200/90 bg-[#ffffff] text-neutral-700 shadow-none transition-all duration-150 hover:border-[#fcd34d] hover:bg-amber-50/70 hover:text-amber-700 active:scale-[0.97]"
                  : "size-8 rounded-lg border-neutral-200/80 bg-[#ffffff] text-neutral-500 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 active:scale-[0.97]"
            }
            disabled={pending !== null}
            aria-label={label}
            title={label}
            onClick={() => onControl(action)}
          >
            <Icon className={busy ? "size-3.5 animate-spin" : play ? "size-3.5 translate-x-[0.5px] fill-current" : "size-3.5"} />
          </Button>
        );
      })}
    </div>
  );
}
