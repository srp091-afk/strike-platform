"use client";

import { Loader2, Pause, Play, Send, Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import useSWR, { type KeyedMutator } from "swr";

import { controlCampaign, createCampaignDraft, deleteCampaign } from "@/app/leads/actions";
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
  const campaigns = ready ? (data?.campaigns ?? []) : [];
  useAdoptDefaultTimeZone(campaigns, () => void mutate());

  async function remove(campaign: OutreachCampaignCard) {
    if (!window.confirm(`Удалить кампанию «${campaign.name}» вместе с базой и логами?`)) return;
    const result = await deleteCampaign(campaign.id);
    if (!result.ok) return toast.error(result.error);
    toast.success("Кампания удалена");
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
      ) : campaigns.length === 0 ? (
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
        <ul className="mt-8 grid gap-3.5">
          {campaigns.map((campaign) => {
            const channel = OUTREACH_CHANNELS.find((item) => item.value === campaign.channel_type)?.label;
            const totalDonePct = campaign.total > 0 ? Math.min(100, Math.round(((campaign.sent + campaign.failed) / campaign.total) * 100)) : 0;
            const remainingToday = campaign.remaining_today ?? computeRemainingToday(campaign.daily_limit, campaign.sent_today);
            return (
              <li
                key={campaign.id}
                className={`${cardClass} p-5 transition-all duration-150 hover:border-neutral-300 hover:shadow-sm`}
              >
                <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:gap-6">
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
                      className="size-9 rounded-xl border-neutral-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      aria-label={`Удалить ${campaign.name}`}
                      onClick={() => void remove(campaign)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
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
