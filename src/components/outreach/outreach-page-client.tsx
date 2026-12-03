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
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Copy, GripVertical, Loader2, Pause, Play, Send, Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import useSWR, { type KeyedMutator } from "swr";

import { controlCampaign, createCampaignDraft, deleteCampaign, reorderCampaigns } from "@/app/leads/actions";
import { CampaignStatusBadge, ProgressBar, cardClass } from "@/components/outreach/outreach-ui";
import { useAdoptDefaultTimeZone } from "@/components/outreach/timezone-field";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { browserTimeZone } from "@/lib/outreach-schedule";
import {
  OUTREACH_CHANNELS,
  computeRemainingToday,
  type OutreachCampaignCard,
  type OutreachStatus,
} from "@/lib/outreach-types";
import { jsonFetcher, useClientReady } from "@/lib/swr";

type CampaignList = { campaigns: OutreachCampaignCard[] };
type ControlAction = "start" | "pause" | "stop";

const NEXT_STATUS: Record<ControlAction, OutreachStatus> = {
  start: "active",
  pause: "paused",
  stop: "completed",
};

function NewCampaignButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      disabled={pending}
      className="h-10 shrink-0 rounded-xl bg-strike px-4 font-sans text-[13px] font-semibold tracking-normal text-[#ffffff] hover:brightness-110 hover:shadow-none"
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
  const [duplicatingIds, setDuplicatingIds] = useState<Set<string>>(() => new Set());

  const orderedCampaigns = useMemo(() => {
    if (!orderIds) return campaigns;
    const position = new Map(orderIds.map((id, index) => [id, index]));
    // Кампании вне локального порядка (только что созданные / скопированные) остаются сверху.
    return [...campaigns].sort((a, b) => (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1));
  }, [campaigns, orderIds]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = orderedCampaigns.map((campaign) => campaign.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const next = arrayMove(ids, from, to);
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
    <div className="mx-auto w-full max-w-7xl px-6 py-10">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-sans text-[26px] font-semibold tracking-[-0.015em] leading-snug text-neutral-900">Лидогенерация</h1>
          <p className="mt-1.5 text-sm leading-6 text-neutral-500">
            Загрузите базу, выберите агента и канал: ИИ изучит сайт каждого контакта и отправит персональное первое сообщение.
            Ответы клиентов подхватит агент.
          </p>
        </div>
        <NewCampaignButton />
      </header>

      {error ? (
        <p className="mt-8 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error.message}</p>
      ) : !ready ? null : isLoading && !data ? (
        <div className="mt-8 grid gap-3.5">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-2xl border border-neutral-200/80 bg-neutral-100/80" />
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
        <DndContext id="outreach-campaigns-dnd" sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={orderedCampaigns.map((campaign) => campaign.id)} strategy={verticalListSortingStrategy}>
            <ul className="mt-8 grid gap-3.5">
              {orderedCampaigns.map((campaign) => (
                <SortableCampaignCard
                  key={campaign.id}
                  campaign={campaign}
                  mutate={mutate}
                  duplicating={duplicatingIds.has(campaign.id)}
                  onDuplicate={() => void duplicate(campaign)}
                  onRemove={() => void remove(campaign)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

function SortableCampaignCard({
  campaign,
  mutate,
  duplicating,
  onDuplicate,
  onRemove,
}: {
  campaign: OutreachCampaignCard;
  mutate: KeyedMutator<CampaignList>;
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

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${cardClass} relative p-5 transition-colors duration-150 hover:border-neutral-300 hover:shadow-sm ${
        isDragging ? "z-10 border-neutral-300 shadow-lg ring-1 ring-neutral-200/80" : ""
      }`}
    >
      <div className="flex items-start gap-2.5 lg:items-center">
        <button
          type="button"
          ref={setActivatorNodeRef}
          aria-label={`Перетащить кампанию ${campaign.name}`}
          title="Перетащите, чтобы изменить порядок"
          className="-ml-1.5 mt-0.5 flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600 active:cursor-grabbing lg:mt-0"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-5" strokeWidth={1.75} />
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-5 lg:flex-row lg:items-center lg:gap-6">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <CampaignStatusBadge
                status={campaign.status}
                sentToday={campaign.sent_today}
                dailyLimit={campaign.daily_limit}
                workTimeStart={campaign.work_time_start}
                workTimeEnd={campaign.work_time_end}
                timezone={campaign.timezone}
                timezoneIsDefault={campaign.timezone_is_default}
              />
              <span className="text-xs text-neutral-500">
                Агент: <span className="font-medium text-neutral-700">{campaign.agent_name ?? "не выбран"}</span>
              </span>
              <span className="text-neutral-300">·</span>
              <span className="text-xs text-neutral-500">
                Канал: <span className="font-medium text-neutral-700">{channel ?? "не выбран"}</span>
              </span>
              {campaign.created_at ? (
                <>
                  <span className="text-neutral-300">·</span>
                  <span className="text-xs tabular-nums text-neutral-400" suppressHydrationWarning>
                    {formatDate(campaign.created_at)}
                  </span>
                </>
              ) : null}
            </div>
            <Link
              href={`/leads/${campaign.id}`}
              title={campaign.name}
              className="mt-2 block truncate font-sans text-[17px] font-semibold tracking-[-0.01em] leading-snug text-neutral-900 transition-colors hover:text-strike"
            >
              {campaign.name}
            </Link>
          </div>

          <div className="w-full shrink-0 lg:w-[310px] xl:w-[340px]">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[13px] font-semibold tabular-nums text-neutral-900">
                {campaign.sent} / {campaign.total} <span className="font-normal text-neutral-500">всего</span>
                {campaign.failed > 0 ? (
                  <span className="ml-2 text-xs font-medium tabular-nums text-rose-600">ошибок: {campaign.failed}</span>
                ) : null}
              </p>
              <span className="text-xs font-medium tabular-nums text-neutral-500">{totalDonePct}%</span>
            </div>
            <div className="mt-2">
              <ProgressBar sent={campaign.sent} failed={campaign.failed} total={campaign.total} />
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              {campaign.daily_limit > 0 ? (
                <span className="text-xs text-neutral-500">
                  Сегодня:{" "}
                  <span className="font-semibold tabular-nums text-neutral-900">
                    {campaign.sent_today} / {campaign.daily_limit}
                  </span>
                </span>
              ) : (
                <span className="text-xs text-neutral-500">
                  Сегодня: <span className="font-semibold tabular-nums text-neutral-900">{campaign.sent_today}</span>
                </span>
              )}
              {campaign.daily_limit > 0 && remainingToday !== null ? (
                remainingToday === 0 ? (
                  <span className="inline-flex items-center rounded-full border border-amber-200/90 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                    Лимит на сегодня исчерпан
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full border border-neutral-200/80 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-neutral-700">
                    Осталось: {remainingToday}
                  </span>
                )
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <CampaignControls campaign={campaign} mutate={mutate} />
            <Button
              asChild
              className="h-9 rounded-xl bg-strike px-3.5 font-sans text-[13px] font-medium tracking-normal text-[#ffffff] hover:brightness-110 hover:shadow-none"
            >
              <Link href={`/leads/${campaign.id}`}>Открыть</Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={duplicating}
              className="size-9 rounded-xl border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
              aria-label={`Дублировать ${campaign.name}`}
              title="Дублировать кампанию"
              onClick={onDuplicate}
            >
              {duplicating ? <Loader2 className="size-4 animate-spin" /> : <Copy className="size-4" />}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-9 rounded-xl border-neutral-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
              aria-label={`Удалить ${campaign.name}`}
              title="Удалить кампанию"
              onClick={onRemove}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}

/** Тот же controlCampaign, что на вкладке «Мониторинг». Бейдж меняется сразу, откатывается, если сервер ответил ошибкой. */
function CampaignControls({ campaign, mutate }: { campaign: OutreachCampaignCard; mutate: KeyedMutator<CampaignList> }) {
  const [pending, setPending] = useState<{ action: ControlAction; from: OutreachStatus } | null>(null);
  const controllable = campaign.status === "active" || campaign.status === "paused";
  if (!controllable && !pending) return null;

  const shown = pending?.from ?? campaign.status;
  const actions: ControlAction[] = shown === "paused" ? ["start", "stop"] : ["pause", "stop"];

  async function run(action: ControlAction) {
    if (pending) return;
    setPending({ action, from: campaign.status });
    const previous = campaign.status;
    await mutate(
      (current) =>
        current && {
          campaigns: current.campaigns.map((item) => (item.id === campaign.id ? { ...item, status: NEXT_STATUS[action] } : item)),
        },
      { revalidate: false },
    );
    const result = await controlCampaign(campaign.id, action);
    if (result.ok) {
      toast.success(result.message ?? "Готово");
      void mutate();
    } else {
      toast.error(result.error);
      await mutate(
        (current) =>
          current && {
            campaigns: current.campaigns.map((item) => (item.id === campaign.id ? { ...item, status: previous } : item)),
          },
        { revalidate: true },
      );
    }
    setPending(null);
  }

  return (
    <div className="flex items-center gap-2">
      {actions.map((action) => {
        const busy = pending?.action === action;
        const play = action === "start";
        const label = play ? "Запустить" : action === "pause" ? "Пауза" : "Остановить";
        const Icon = busy ? Loader2 : play ? Play : action === "pause" ? Pause : Square;
        return (
          <Button
            key={action}
            type="button"
            size="icon"
            variant={play ? "default" : "outline"}
            className={
              play
                ? "size-9 rounded-xl bg-strike text-[#ffffff] hover:brightness-110 hover:shadow-none"
                : "size-9 rounded-xl border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
            }
            disabled={pending !== null}
            aria-label={label}
            title={label}
            onClick={() => void run(action)}
          >
            <Icon className={busy ? "size-4 animate-spin" : "size-4"} />
          </Button>
        );
      })}
    </div>
  );
}
