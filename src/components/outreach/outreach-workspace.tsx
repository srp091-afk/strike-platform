"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import useSWR from "swr";

import { CampaignStatusBadge } from "@/components/outreach/outreach-ui";
import { OutreachMonitor } from "@/components/outreach/outreach-monitor";
import { OutreachSettings } from "@/components/outreach/outreach-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { OutreachAgentOption, OutreachCampaign, OutreachCounts, OutreachLog } from "@/lib/outreach-types";
import { jsonFetcher } from "@/lib/swr";

export type CampaignState = {
  campaign: OutreachCampaign;
  logs: OutreachLog[];
  logsComplete?: boolean;
  counts: OutreachCounts;
  nextDispatchAt?: string | null;
};

type WorkspaceTab = "settings" | "monitoring";

function usePageVisible() {
  return useSyncExternalStore(
    (onStoreChange) => {
      document.addEventListener("visibilitychange", onStoreChange);
      return () => document.removeEventListener("visibilitychange", onStoreChange);
    },
    () => document.visibilityState !== "hidden",
    () => true,
  );
}

export function OutreachWorkspace({ initial, agents }: { initial: CampaignState; agents: OutreachAgentOption[] }) {
  const id = initial.campaign.id;
  const [tab, setTab] = useState<WorkspaceTab>("settings");
  const pageVisible = usePageVisible();
  const swrKey = tab === "monitoring" ? `/api/leads/${id}` : `/api/leads/${id}?logs=sample`;

  // Поллинг работает только на вкладке «Мониторинг» при активной кампании и видимой вкладке браузера.
  const { data, isValidating, mutate } = useSWR<CampaignState>(swrKey, jsonFetcher, {
    fallbackData: initial,
    keepPreviousData: true,
    revalidateOnFocus: false,
    revalidateOnMount: tab === "monitoring",
    refreshInterval: (latest) =>
      tab === "monitoring" && pageVisible && latest?.campaign.status === "active" ? 5000 : 0,
  });
  const state = data ?? initial;
  const logsLoading = tab === "monitoring" && state.logsComplete === false && isValidating;

  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-10">
      <Link href="/leads" className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 transition-colors hover:text-neutral-900">
        ← Все кампании
      </Link>
      <header className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="font-sans text-[24px] font-semibold tracking-[-0.015em] leading-snug text-neutral-900">{state.campaign.name}</h1>
        <CampaignStatusBadge
          status={state.campaign.status}
          sentToday={state.counts.sent_today}
          dailyLimit={state.campaign.daily_limit}
          workTimeStart={state.campaign.work_time_start}
          workTimeEnd={state.campaign.work_time_end}
          timezone={state.campaign.timezone}
          timezoneIsDefault={state.campaign.timezone_is_default}
        />
      </header>

      <Tabs value={tab} onValueChange={(next) => setTab(next === "monitoring" ? "monitoring" : "settings")} className="mt-7">
        <TabsList className="inline-flex h-10 w-full max-w-xs rounded-xl border border-neutral-200/80 bg-[#ffffff] p-1 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <TabsTrigger
            value="settings"
            className="rounded-lg text-[13px] font-medium text-neutral-500 hover:text-neutral-900 data-[state=active]:bg-strike data-[state=active]:text-[#ffffff]"
          >
            Настройки
          </TabsTrigger>
          <TabsTrigger
            value="monitoring"
            className="rounded-lg text-[13px] font-medium text-neutral-500 hover:text-neutral-900 data-[state=active]:bg-strike data-[state=active]:text-[#ffffff]"
          >
            Мониторинг
          </TabsTrigger>
        </TabsList>
        <TabsContent value="settings">
          <OutreachSettings
            key={state.campaign.id}
            campaign={state.campaign}
            total={state.counts.total}
            logs={state.logs}
            agents={agents}
            onChanged={() => void mutate()}
          />
        </TabsContent>
        <TabsContent value="monitoring">
          <OutreachMonitor
            campaign={state.campaign}
            logs={state.logs}
            logsLoading={logsLoading}
            counts={state.counts}
            nextDispatchAt={state.nextDispatchAt}
            onChanged={() => void mutate()}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
