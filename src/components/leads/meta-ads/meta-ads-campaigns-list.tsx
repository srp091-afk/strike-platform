"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  FileText,
  Globe,
  Loader2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  buildMetaAdsManagerUrl,
  formatMinorCurrency,
  fromMinorCurrencyUnits,
  type MetaAdCampaignRecord,
  type MetaAdsConnectionSummary,
} from "@/lib/meta/ads-utils";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type CampaignsApiResponse = {
  migrationRequired: boolean;
  campaigns: MetaAdCampaignRecord[];
};

export function MetaAdsCampaignsList({
  connection,
  isReady,
  onNewCampaign,
  onEditCampaign,
}: {
  connection: MetaAdsConnectionSummary;
  isReady: boolean;
  onNewCampaign: () => void;
  onEditCampaign: (campaign: MetaAdCampaignRecord) => void;
}) {
  const { dict, locale } = useI18n();
  const intlLocale = locale === "sk" ? "sk-SK" : locale === "en" ? "en-US" : "ru-RU";

  const { data, isLoading, mutate } = useSWR<CampaignsApiResponse>(
    "/api/leads/meta-ads/campaigns",
    jsonFetcher,
    { revalidateOnFocus: false },
  );

  const [syncing, setSyncing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("");

  const migrationRequired = Boolean(data?.migrationRequired);
  const campaigns = data?.campaigns ?? [];

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/leads/meta-ads/campaigns?sync=1", { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as CampaignsApiResponse;
      if (res.ok) await mutate(json, { revalidate: false });
    } finally {
      setSyncing(false);
    }
  }

  async function handleToggle(camp: MetaAdCampaignRecord) {
    const nextStatus = camp.status === "active" ? "PAUSED" : "ACTIVE";
    setBusyId(camp.id);
    try {
      const res = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(camp.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? dict.leadsMetaAds.saveError);
        return;
      }
      toast.success(
        nextStatus === "ACTIVE"
          ? dict.leadsMetaAds.campaignActivatedToast
          : dict.leadsMetaAds.campaignPausedToast,
      );
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetryPublish(camp: MetaAdCampaignRecord) {
    setBusyId(camp.id);
    try {
      const res = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(camp.id)}/publish`, {
        method: "POST",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? dict.leadsMetaAds.wizard.publishedErrorTitle);
        await mutate();
        return;
      }
      toast.success(dict.leadsMetaAds.wizard.publishedTitle);
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveBudget(camp: MetaAdCampaignRecord) {
    const num = Number(budgetInput.replace(",", "."));
    if (!Number.isFinite(num) || num <= 0) {
      toast.error(dict.leadsMetaAds.wizard.validationBudget);
      return;
    }
    setBusyId(camp.id);
    try {
      const res = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(camp.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dailyBudgetMajor: num }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? dict.leadsMetaAds.saveError);
        return;
      }
      setEditingBudgetId(null);
      toast.success(dict.leadsMetaAds.budgetUpdatedToast);
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(camp: MetaAdCampaignRecord) {
    if (!window.confirm(dict.leadsMetaAds.deleteCampaignConfirm.replace("{name}", camp.name))) return;
    setBusyId(camp.id);
    try {
      const res = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(camp.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(dict.leadsMetaAds.saveError);
        return;
      }
      toast.success(dict.leadsMetaAds.campaignDeletedToast);
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-sans text-[17px] font-semibold tracking-[-0.01em] text-gray-900">
            {dict.leadsMetaAds.campaignsHeaderTitle}
          </h2>
          <p className="mt-1 text-[13px] text-gray-500">{dict.leadsMetaAds.campaignsHeaderDesc}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {campaigns.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              disabled={syncing}
              onClick={() => void handleSync()}
              className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-700 hover:bg-neutral-50"
            >
              {syncing ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="mr-1.5 size-3.5" />
              )}
              {syncing ? dict.leadsMetaAds.syncingStats : dict.leadsMetaAds.syncStatsButton}
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!isReady || migrationRequired}
            onClick={onNewCampaign}
            className="h-9 rounded-xl border border-strike bg-strike px-4 font-sans text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d] disabled:opacity-50"
          >
            {dict.leadsMetaAds.newCampaignButton}
          </Button>
        </div>
      </div>

      {migrationRequired ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">{dict.leadsMetaAds.campaignsMigrationTitle}</p>
            <p className="mt-0.5 text-amber-800">{dict.leadsMetaAds.campaignsMigrationDesc}</p>
          </div>
        </div>
      ) : isLoading && !data ? (
        <div className="mt-6 flex items-center justify-center py-10 text-sm text-gray-500">
          <Loader2 className="mr-2 size-4 animate-spin" />
          {dict.leadsMetaAds.loadingAssets}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-gray-200 bg-neutral-50/50 px-6 py-10 text-center">
          <p className="text-[15px] font-semibold text-gray-900">{dict.leadsMetaAds.campaignsEmptyTitle}</p>
          <p className="mx-auto mt-1 max-w-md text-[13px] text-gray-500">{dict.leadsMetaAds.campaignsEmptyDesc}</p>
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {campaigns.map((camp) => {
            const busy = busyId === camp.id;
            const statusCls =
              camp.status === "active"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : camp.status === "paused_ready"
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : camp.status === "error"
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-gray-200 bg-neutral-100 text-gray-600";
            const statusLabel = dict.leadsMetaAds.statusLabels[camp.status];
            const budgetFormatted = formatMinorCurrency(camp.dailyBudgetMinor, camp.currency, intlLocale);

            return (
              <div
                key={camp.id}
                className="rounded-xl border border-gray-200 bg-neutral-50/40 p-4 transition-colors hover:border-gray-300"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-[14.5px] font-semibold text-gray-900">{camp.name}</p>
                      <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium", statusCls)}>
                        {statusLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-[#ffffff] px-2 py-0.5 text-[11px] text-gray-600">
                        {camp.destinationType === "lead_form" ? (
                          <FileText className="size-3" />
                        ) : (
                          <Globe className="size-3" />
                        )}
                        {camp.destinationType === "lead_form"
                          ? dict.leadsMetaAds.destLeadForm
                          : dict.leadsMetaAds.destWebsite}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                      <span>{dict.leadsMetaAds.adsCountLabel.replace("{count}", String(camp.creativeIds.length))}</span>
                      <span>{dict.leadsMetaAds.dailyBudgetShort.replace("{amount}", budgetFormatted)}</span>
                      <span>
                        {dict.leadsMetaAds.metricSpend}:{" "}
                        <strong className="text-gray-800">{camp.metricsCache.spend.toFixed(2)} {camp.currency}</strong>
                      </span>
                      <span>
                        {dict.leadsMetaAds.metricLeads}:{" "}
                        <strong className="text-gray-800">{camp.metricsCache.leads}</strong>
                      </span>
                      <span>
                        {dict.leadsMetaAds.metricCpl}:{" "}
                        <strong className="text-gray-800">
                          {camp.metricsCache.cpl !== null
                            ? `${camp.metricsCache.cpl.toFixed(2)} ${camp.currency}`
                            : "—"}
                        </strong>
                      </span>
                    </div>

                    {camp.lastError ? (
                      <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
                        {camp.lastError}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || camp.status === "publishing"}
                      onClick={() => onEditCampaign(camp)}
                      className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-gray-700 hover:bg-neutral-50"
                    >
                      <Pencil className="mr-1 size-3.5" />
                      {dict.leadsMetaAds.editButton}
                    </Button>

                    {editingBudgetId === camp.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          value={budgetInput}
                          onChange={(e) => setBudgetInput(e.target.value)}
                          className="h-8 w-24 rounded-lg border border-gray-300 bg-[#ffffff] px-2 text-xs text-gray-900"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleSaveBudget(camp)}
                          className="h-8 rounded-lg border border-gray-900 bg-gray-900 px-2.5 text-xs text-[#ffffff]"
                        >
                          {dict.leadsMetaAds.saveBudgetButton}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setEditingBudgetId(camp.id);
                          setBudgetInput(String(fromMinorCurrencyUnits(camp.dailyBudgetMinor, camp.currency)));
                        }}
                        className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs text-gray-700 hover:bg-neutral-50"
                      >
                        {dict.leadsMetaAds.editBudgetButton}
                      </Button>
                    )}

                    {camp.status === "draft" || camp.status === "error" ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRetryPublish(camp)}
                        className="h-8 rounded-lg border border-strike bg-strike px-3 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                      >
                        {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
                        {dict.leadsMetaAds.retryPublishButton}
                      </Button>
                    ) : camp.metaCampaignId ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        variant={camp.status === "active" ? "outline" : "default"}
                        onClick={() => void handleToggle(camp)}
                        className={cn(
                          "h-8 rounded-lg px-3 text-xs font-semibold",
                          camp.status === "active"
                            ? "border-gray-300 bg-[#ffffff] text-gray-800 hover:bg-neutral-50"
                            : "border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]",
                        )}
                      >
                        {busy ? (
                          <Loader2 className="mr-1 size-3.5 animate-spin" />
                        ) : camp.status === "active" ? (
                          <Pause className="mr-1 size-3.5" />
                        ) : (
                          <Play className="mr-1 size-3.5" />
                        )}
                        {camp.status === "active"
                          ? dict.leadsMetaAds.pauseButton
                          : dict.leadsMetaAds.launchNowButton}
                      </Button>
                    ) : null}

                    {camp.metaCampaignId ? (
                      <a
                        href={buildMetaAdsManagerUrl(connection.selectedAdAccountId, camp.metaCampaignId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs text-gray-700 hover:bg-neutral-50"
                      >
                        <span>{dict.leadsMetaAds.openAdsManager}</span>
                        <ArrowUpRight className="size-3" />
                      </a>
                    ) : null}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(camp)}
                      className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
