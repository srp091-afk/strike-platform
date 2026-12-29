"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import useSWR from "swr";

import { saveCampaignSettings } from "@/app/leads/actions";
import { OutreachMonitor } from "@/components/outreach/outreach-monitor";
import { OutreachSettings } from "@/components/outreach/outreach-settings";
import { BackToCampaignsLink, CampaignStatusBadge, ForceActivateBadge } from "@/components/outreach/outreach-ui";
import { useAdoptDefaultTimeZone, useEffectiveTimeZone } from "@/components/outreach/timezone-field";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { OutreachContactStatusFilter } from "@/lib/outreach/contact-search";
import { normalizeExactTextVariants } from "@/lib/outreach/exact-text-variants";
import {
  applySavedSnapshotToCampaign,
  getOutreachSettingsSnapshot,
  isOutreachSettingsDirty,
  toCampaignSettingsPayload,
  type OutreachSettingsSnapshot,
} from "@/lib/outreach-settings-dirty";
import {
  isWhatsAppOutreachChannel,
  type OutreachAgentOption,
  type OutreachCampaign,
  type OutreachCounts,
  type OutreachLog,
  type OutreachStatus,
} from "@/lib/outreach-types";
import { jsonFetcher } from "@/lib/swr";

export type CampaignState = {
  campaign: OutreachCampaign;
  logs: OutreachLog[];
  matchedCount?: number;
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
  const { dict } = useI18n();
  const id = initial.campaign.id;
  const [tab, setTab] = useState<WorkspaceTab>("settings");
  const [monitorQuery, setMonitorQuery] = useState("");
  const [debouncedMonitorQuery, setDebouncedMonitorQuery] = useState("");
  const [monitorStatusFilter, setMonitorStatusFilter] = useState<OutreachContactStatusFilter>("all");
  const pageVisible = usePageVisible();

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedMonitorQuery(monitorQuery), 250);
    return () => clearTimeout(handle);
  }, [monitorQuery]);

  const [lastKnownTotal, setLastKnownTotal] = useState(initial.counts.total);
  const effectiveFilterQuery = debouncedMonitorQuery.trim();
  const hasMonitorFilter = effectiveFilterQuery.length > 0 || monitorStatusFilter !== "all";
  const needsServerFilter = lastKnownTotal > 500;
  const serverFiltered = tab === "monitoring" && needsServerFilter && hasMonitorFilter;

  const swrKey = (() => {
    if (tab !== "monitoring") return `/api/leads/${id}?logs=sample`;
    if (serverFiltered) {
      const params = new URLSearchParams();
      if (effectiveFilterQuery) params.set("q", effectiveFilterQuery);
      if (monitorStatusFilter !== "all") params.set("status", monitorStatusFilter);
      return `/api/leads/${id}?${params.toString()}`;
    }
    return `/api/leads/${id}`;
  })();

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
  if (state.counts.total !== lastKnownTotal && state.counts.total > lastKnownTotal) {
    setLastKnownTotal(state.counts.total);
  }
  const logsLoading = tab === "monitoring" && isValidating && (state.logsComplete === false || serverFiltered);

  function handleContactDeleted(payload: {
    contactId: string;
    counts: OutreachCounts;
    campaignStatus: OutreachStatus;
    nextDispatchAt: string | null;
  }) {
    setLastKnownTotal(payload.counts.total);
    void mutate(
      (prev) =>
        prev
          ? {
              ...prev,
              campaign: { ...prev.campaign, status: payload.campaignStatus },
              logs: prev.logs.filter((row) => row.id !== payload.contactId),
              matchedCount:
                typeof prev.matchedCount === "number"
                  ? Math.max(0, prev.matchedCount - 1)
                  : undefined,
              counts: payload.counts,
              nextDispatchAt: payload.nextDispatchAt,
            }
          : prev,
      { revalidate: true },
    );
  }

  const effectiveTimeZone = useEffectiveTimeZone(state.campaign.timezone, state.campaign.timezone_is_default);
  useAdoptDefaultTimeZone(
    [{ id: state.campaign.id, timezone: state.campaign.timezone, timezone_is_default: state.campaign.timezone_is_default }],
    () => void mutate(),
  );

  const savedSnapshot = getOutreachSettingsSnapshot(state.campaign, effectiveTimeZone);
  const [draftOverride, setDraftOverride] = useState<OutreachSettingsSnapshot | null>(null);
  const draft = draftOverride ?? savedSnapshot;
  const isLocked = state.campaign.status === "active";
  const isDirty = !isLocked && draftOverride !== null && isOutreachSettingsDirty(draftOverride, savedSnapshot);
  const [isSaving, startSaving] = useTransition();

  function updateDraft(updater: (current: OutreachSettingsSnapshot) => OutreachSettingsSnapshot) {
    setDraftOverride((prev) => updater(prev ?? savedSnapshot));
  }

  function handleCancel() {
    setDraftOverride(null);
  }

  function handleSave() {
    if (isLocked || !isDirty || isSaving) return;
    const snapshotToSave = draft;
    if (snapshotToSave.channel_type && !isWhatsAppOutreachChannel(snapshotToSave.channel_type)) {
      toast.error(dict.leadsOutreach.onlyWhatsAppChannelAllowed);
      return;
    }
    if (
      snapshotToSave.message_type === "fixed" &&
      normalizeExactTextVariants(snapshotToSave.exact_text_variants).length === 0
    ) {
      toast.error(dict.leadsOutreach.exactTextAtLeastOneRequired);
      return;
    }
    startSaving(async () => {
      const result = await saveCampaignSettings(state.campaign.id, toCampaignSettingsPayload(snapshotToSave));
      if (result.ok) {
        await mutate(
          (prev) =>
            prev
              ? {
                  ...prev,
                  campaign: applySavedSnapshotToCampaign(prev.campaign, snapshotToSave),
                }
              : prev,
          { revalidate: true },
        );
        setDraftOverride(null);
        toast.success(dict.leadsOutreach.settingsSaved);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleContactsImported(mapping: { contact: string; website: string; name: string; social: string }) {
    setDraftOverride((prev) =>
      prev
        ? {
            ...prev,
            contact_column: mapping.contact,
            website_column: mapping.website,
            name_column: mapping.name,
            social_column: mapping.social,
          }
        : prev,
    );
    void mutate();
  }

  // Предупреждение при закрытии/перезагрузке вкладки с несохранёнными правками.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  // Горячая клавиша Ctrl+S / Cmd+S для сохранения настроек.
  const saveActionRef = useRef<() => void>(() => {});
  useEffect(() => {
    saveActionRef.current = handleSave;
  });

  useEffect(() => {
    if (tab !== "settings" || isLocked || !isDirty || isSaving) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveActionRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, isLocked, isDirty, isSaving]);

  return (
    <div className="w-full min-w-0">
      <header className="sticky top-12 z-30 border-b border-neutral-200/80 bg-[#f9fafb]/90 backdrop-blur-md lg:top-0">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <BackToCampaignsLink />
            <span className="hidden h-5 w-px shrink-0 bg-neutral-200/90 sm:inline-block" aria-hidden="true" />
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h1 className="truncate font-sans text-[20px] font-semibold leading-snug tracking-[-0.015em] text-neutral-900 sm:text-[22px]">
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
          </div>

          {tab === "settings" ? (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!isDirty || isSaving || isLocked}
                onClick={handleCancel}
                className="disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-50"
              >
                {dict.common.cancel}
              </Button>
              <Button
                type="button"
                disabled={!isDirty || isSaving || isLocked}
                title={isLocked ? dict.leadsOutreach.lockedSaveTooltip : undefined}
                onClick={handleSave}
                className="disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                {isSaving ? dict.common.saving : dict.common.save}
              </Button>
            </div>
          ) : null}
        </div>
      </header>

      <div className="mx-auto w-full max-w-7xl min-w-0 px-4 pt-6 pb-8 sm:px-6 sm:pb-10">
        <Tabs value={tab} onValueChange={(next) => setTab(next === "monitoring" ? "monitoring" : "settings")}>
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
              draft={draft}
              onChangeDraft={updateDraft}
              locked={isLocked}
              total={state.counts.total}
              logs={state.logs}
              agents={agents}
              onImported={handleContactsImported}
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
              searchQuery={monitorQuery}
              onSearchQueryChange={setMonitorQuery}
              statusFilter={monitorStatusFilter}
              onStatusFilterChange={setMonitorStatusFilter}
              serverFiltered={serverFiltered}
              matchedCount={state.matchedCount}
              onContactDeleted={handleContactDeleted}
              onChanged={() => void mutate()}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
