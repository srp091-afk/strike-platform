"use client";

import { AlertTriangle, Bot, Clock, GitBranch, MessageSquareReply, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import useSWR from "swr";

import { LeadsHubShell } from "@/components/leads/leads-hub-shell";
import { TelegramBroadcastEditor } from "@/components/leads/telegram/telegram-broadcast-editor";
import { TelegramBroadcastsTab } from "@/components/leads/telegram/telegram-broadcasts-tab";
import { TelegramSubscribersTab } from "@/components/leads/telegram/telegram-subscribers-tab";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { TelegramBotOption, TelegramBroadcastRecord } from "@/lib/leads/telegram-marketing";
import { jsonFetcher, useClientReady } from "@/lib/swr";
import { cn } from "@/lib/utils";

type TelegramSubTab = "broadcasts" | "subscribers" | "sequences";

type BotsResponse = {
  bots: TelegramBotOption[];
  migrationPending: boolean;
};

export function TelegramHubClient() {
  const { dict } = useI18n();
  const ready = useClientReady();
  const { data, error, isLoading, mutate: mutateBots } = useSWR<BotsResponse>(
    "/api/leads/telegram/bots",
    jsonFetcher,
    { revalidateOnFocus: false, keepPreviousData: true },
  );

  const bots = useMemo(() => (ready ? (data?.bots ?? []) : []), [ready, data]);
  const [selectedBotId, setSelectedBotId] = useState<string>("");
  const [subTab, setSubTab] = useState<TelegramSubTab>("broadcasts");
  const [editingBroadcast, setEditingBroadcast] = useState<TelegramBroadcastRecord | "new" | null>(null);

  const activeBot = useMemo(
    () => bots.find((item) => item.id === selectedBotId) ?? bots[0] ?? null,
    [bots, selectedBotId],
  );

  const showNewButton = Boolean(activeBot && subTab === "broadcasts" && !editingBroadcast && !data?.migrationPending);

  return (
    <LeadsHubShell
      activeModule="telegram"
      subtitle={dict.leadsTelegram.subtitle}
      action={
        showNewButton ? (
          <Button
            type="button"
            className="h-10 shrink-0 rounded-xl border border-strike bg-strike px-4 font-sans text-[13px] font-semibold tracking-normal text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-all duration-150 hover:border-[#b5022d] hover:bg-[#b5022d] active:scale-[0.98]"
            onClick={() => setEditingBroadcast("new")}
          >
            {dict.leadsTelegram.broadcasts.newButton}
          </Button>
        ) : undefined
      }
    >
      {error ? (
        <p className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error.message}
        </p>
      ) : !ready || (isLoading && !data) ? (
        <div className="mt-6 grid gap-3">
          <div className="h-12 w-full max-w-md animate-pulse rounded-xl bg-neutral-200/70" />
          <div className="h-44 animate-pulse rounded-2xl border border-gray-200 bg-[#ffffff]" />
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {data?.migrationPending ? (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-amber-900">{dict.leadsTelegram.migrationBannerTitle}</p>
                <p className="mt-0.5 text-[13px] leading-5 text-amber-800">{dict.leadsTelegram.migrationBannerText}</p>
              </div>
            </div>
          ) : null}

          {!activeBot ? (
            <div className="grid place-items-center py-6">
              <div className="grid max-w-md justify-items-center rounded-2xl border border-gray-200 bg-[#ffffff] px-8 py-12 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                <div className="flex size-12 items-center justify-center rounded-xl border border-gray-200 bg-neutral-50 text-neutral-700">
                  <Send className="size-5" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <h2 className="mt-4 font-sans text-[18px] font-semibold text-neutral-900">
                  {dict.leadsTelegram.emptyBotsTitle}
                </h2>
                <p className="mt-2 text-sm leading-6 text-neutral-500">
                  {dict.leadsTelegram.emptyBotsDesc}
                </p>
                <Link
                  href="/agents"
                  className="mt-5 inline-flex h-10 items-center justify-center rounded-xl border border-strike bg-strike px-4 text-[13px] font-semibold text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-colors hover:border-[#b5022d] hover:bg-[#b5022d]"
                >
                  {dict.leadsTelegram.emptyBotsCta}
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div
                  role="tablist"
                  className="inline-flex w-fit items-center gap-1 rounded-xl border border-gray-200 bg-neutral-100/80 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === "broadcasts"}
                    onClick={() => {
                      setSubTab("broadcasts");
                    }}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-all",
                      subTab === "broadcasts"
                        ? "bg-[#ffffff] text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                        : "text-neutral-600 hover:text-neutral-900",
                    )}
                  >
                    <span>{dict.leadsTelegram.subTabs.broadcasts}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === "subscribers"}
                    onClick={() => {
                      setSubTab("subscribers");
                      setEditingBroadcast(null);
                    }}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-all",
                      subTab === "subscribers"
                        ? "bg-[#ffffff] text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                        : "text-neutral-600 hover:text-neutral-900",
                    )}
                  >
                    <span>{dict.leadsTelegram.subTabs.subscribers}</span>
                    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-neutral-200/70 px-1.5 text-[10.5px] font-semibold tabular-nums text-neutral-700">
                      {activeBot.activeSubscribers}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === "sequences"}
                    onClick={() => {
                      setSubTab("sequences");
                      setEditingBroadcast(null);
                    }}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-all",
                      subTab === "sequences"
                        ? "bg-[#ffffff] text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                        : "text-neutral-600 hover:text-neutral-900",
                    )}
                  >
                    <span>{dict.leadsTelegram.subTabs.sequences}</span>
                    <span className="rounded-md bg-neutral-200/70 px-1.5 py-0.5 text-[9.5px] font-medium uppercase leading-none text-neutral-600">
                      {dict.leadsHub.soonBadge}
                    </span>
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs text-neutral-500">
                  <Bot className="size-4 shrink-0 text-neutral-400" aria-hidden="true" />
                  <span className="sr-only">{dict.leadsTelegram.botSelectorLabel}</span>
                  <select
                    value={activeBot.id}
                    onChange={(event) => {
                      setSelectedBotId(event.target.value);
                      setEditingBroadcast(null);
                    }}
                    className="h-9 max-w-[320px] rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13px] font-medium text-neutral-900 outline-none hover:border-gray-300 focus:border-strike"
                  >
                    {bots.map((bot) => (
                      <option key={bot.id} value={bot.id}>
                        {bot.username ? `@${bot.username}` : bot.name} · {bot.name} ·{" "}
                        {dict.leadsTelegram.activeSubscribersShort.replace("{count}", String(bot.activeSubscribers))}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {subTab === "broadcasts" ? (
                editingBroadcast ? (
                  <TelegramBroadcastEditor
                    bot={activeBot}
                    initial={editingBroadcast === "new" ? null : editingBroadcast}
                    onBack={() => setEditingBroadcast(null)}
                    onSaved={() => {
                      void mutateBots();
                    }}
                  />
                ) : (
                  <TelegramBroadcastsTab
                    bot={activeBot}
                    migrationPending={Boolean(data?.migrationPending)}
                    onCreate={() => setEditingBroadcast("new")}
                    onOpen={(broadcast) => setEditingBroadcast(broadcast)}
                  />
                )
              ) : null}

              {subTab === "subscribers" ? (
                <TelegramSubscribersTab
                  bot={activeBot}
                  onCountsChanged={() => {
                    void mutateBots();
                  }}
                />
              ) : null}

              {subTab === "sequences" ? (
                <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-8">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex size-11 items-center justify-center rounded-xl border border-gray-200 bg-neutral-50 text-neutral-800">
                      <GitBranch className="size-5" strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-neutral-50 px-2.5 py-1 text-[11px] font-medium leading-none text-neutral-600">
                      <span className="size-1.5 rounded-full bg-[#cf0234]/75" aria-hidden="true" />
                      {dict.leadsTelegram.sequencesPreview.badge}
                    </span>
                  </div>
                  <h2 className="mt-4 font-sans text-[20px] font-semibold text-neutral-900">
                    {dict.leadsTelegram.sequencesPreview.title}
                  </h2>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-500">
                    {dict.leadsTelegram.sequencesPreview.description}
                  </p>
                  <div className="mt-6 grid grid-cols-1 gap-3.5 md:grid-cols-3">
                    {[
                      {
                        icon: Sparkles,
                        title: dict.leadsTelegram.sequencesPreview.f1Title,
                        desc: dict.leadsTelegram.sequencesPreview.f1Desc,
                      },
                      {
                        icon: Clock,
                        title: dict.leadsTelegram.sequencesPreview.f2Title,
                        desc: dict.leadsTelegram.sequencesPreview.f2Desc,
                      },
                      {
                        icon: MessageSquareReply,
                        title: dict.leadsTelegram.sequencesPreview.f3Title,
                        desc: dict.leadsTelegram.sequencesPreview.f3Desc,
                      },
                    ].map((feature) => {
                      const Icon = feature.icon;
                      return (
                        <div
                          key={feature.title}
                          className="rounded-xl border border-gray-200/90 bg-neutral-50/50 p-4 sm:p-5"
                        >
                          <div className="flex size-8 items-center justify-center rounded-lg border border-gray-200/80 bg-[#ffffff] text-neutral-700">
                            <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                          </div>
                          <h3 className="mt-3 text-[14px] font-semibold text-neutral-900">{feature.title}</h3>
                          <p className="mt-1.5 text-[13px] leading-5 text-neutral-500">{feature.desc}</p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      )}
    </LeadsHubShell>
  );
}
