"use client";

import { useState, useSyncExternalStore } from "react";
import useSWR from "swr";

import { BackToCampaignsLink, CampaignStatusBadge, ForceActivateBadge } from "@/components/outreach/outreach-ui";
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
    <div className="mx-auto w-full max-w-7xl min-w-0 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <BackToCampaignsLink />
        <span className="hidden h-5 w-px shrink-0 bg-neutral-200/90 sm:inline-block" aria-hidden="true" />
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h1 className="truncate font-sans text-[22px] font-semibold leading-snug tracking-[-0.015em] text-neutral-900 sm:text-[24px]">
            {state.campaign.name}
          </h1>
          <CampaignStatusBadge
            status={state.campaign.status}
            sentToday={state.counts.sent_today}
            dailyLimit={state.campaign.daily_limit}
            workTimeStart={state.campaign.work_time_start}
            workTimeEnd={state.campaign.work_time_end}
            timezone={state.campaign.timezone}
            timezoneIsDefault={state.campaign.timezone_is_default}
          />
          {state.campaign.force_activate_agent ? <ForceActivateBadge /> : null}
        </div>
      </header>

      <Tabs value={tab} onValueChange={(next) => setTab(next === "monitoring" ? "monitoring" : "settings")} className="mt-7">
        <TabsList className="inline-flex h-10 w-full max-w-xs rounded-xl border border-neutral-200/80 bg-[#ffffff] p-1 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <TabsTrigger
            value="settings"
            className="rounded-lg text-[13px] font-medium text-neutral-500 transition-all duration-150 hover:text-neutral-900 data-[state=active]:bg-strike data-[state=active]:text-[#ffffff] data-[state=active]:shadow-[0_1px_2px_rgba(207,2,52,0.2)]"
          >
            Настройки
          </TabsTrigger>
          <TabsTrigger
            value="monitoring"
            className="rounded-lg text-[13px] font-medium text-neutral-500 transition-all duration-150 hover:text-neutral-900 data-[state=active]:bg-strike data-[state=active]:text-[#ffffff] data-[state=active]:shadow-[0_1px_2px_rgba(207,2,52,0.2)]"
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
