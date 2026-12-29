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
  Wallet,
} from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import {
  META_BTN_PRIMARY_SM,
  META_BTN_SECONDARY_SM,
  META_CARD_CLASS,
  META_MICRO_LABEL_CLASS,
} from "@/components/leads/meta-ads/meta-ads-ui";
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
    <section className={cn(META_CARD_CLASS, "p-5 font-sans sm:p-6")}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">
              {dict.leadsMetaAds.campaignsHeaderTitle}
            </h2>
            {data && !migrationRequired ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-100 px-2 font-sans text-[11px] font-semibold tabular-nums text-neutral-600">
                {campaigns.length}
              </span>
            ) : null}
          </div>
          <p className="mt-1 font-sans text-xs text-neutral-500">
            {dict.leadsMetaAds.campaignsHeaderDesc}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {campaigns.length > 0 ? (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSync()}
              className={META_BTN_SECONDARY_SM}
            >
              {syncing ? (
                <Loader2 className="size-3.5 animate-spin text-neutral-500" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-3.5 text-neutral-500" aria-hidden="true" />
              )}
              <span>{syncing ? dict.leadsMetaAds.syncingStats : dict.leadsMetaAds.syncStatsButton}</span>
            </button>
          ) : null}
          <button
            type="button"
            disabled={!isReady || migrationRequired}
            onClick={onNewCampaign}
            className={cn(META_BTN_PRIMARY_SM, "px-4")}
          >
            {dict.leadsMetaAds.newCampaignButton}
          </button>
        </div>
      </div>

      {migrationRequired ? (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
          <div>
            <p className="font-semibold">{dict.leadsMetaAds.campaignsMigrationTitle}</p>
            <p className="mt-0.5 text-amber-800">{dict.leadsMetaAds.campaignsMigrationDesc}</p>
          </div>
        </div>
      ) : isLoading && !data ? (
        <div className="mt-6 flex items-center justify-center py-10 text-sm text-neutral-500">
          <Loader2 className="mr-2 size-4 animate-spin text-neutral-400" aria-hidden="true" />
          {dict.leadsMetaAds.loadingAssets}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="mt-5 rounded-2xl border border-dashed border-neutral-200 bg-neutral-50/60 px-6 py-12 text-center">
          <p className="font-sans text-sm font-semibold text-neutral-900">
            {dict.leadsMetaAds.campaignsEmptyTitle}
          </p>
          <p className="mx-auto mt-1 max-w-md font-sans text-xs leading-5 text-neutral-500">
            {dict.leadsMetaAds.campaignsEmptyDesc}
          </p>
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {campaigns.map((camp) => {
            const busy = busyId === camp.id;
            const statusStyle =
              camp.status === "active"
                ? {
                    pill: "border-neutral-200 bg-neutral-50 text-neutral-800",
                    dot: "bg-emerald-500",
                  }
                : camp.status === "paused_ready"
                  ? {
                      pill: "border-amber-200/90 bg-amber-50/80 text-amber-800",
                      dot: "bg-amber-500",
                    }
                  : camp.status === "error"
                    ? {
                        pill: "border-rose-200/90 bg-rose-50/80 text-rose-700",
                        dot: "bg-rose-500",
                      }
                    : {
                        pill: "border-neutral-200 bg-neutral-100/80 text-neutral-600",
                        dot: "bg-neutral-400",
                      };
            const statusLabel = dict.leadsMetaAds.statusLabels[camp.status];
            const budgetFormatted = formatMinorCurrency(camp.dailyBudgetMinor, camp.currency, intlLocale);
            const isEditingBudget = editingBudgetId === camp.id;

            return (
              <article
                key={camp.id}
                className="rounded-2xl border border-neutral-200 bg-[#ffffff] p-5 transition-colors hover:border-neutral-300"
              >
                {/* Top row: title/meta + action bar */}
                <div className="flex flex-col gap-3.5 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-sans text-[15px] font-semibold leading-snug tracking-tight text-neutral-900">
                      {camp.name}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 font-sans text-[11.5px] font-medium leading-none",
                          statusStyle.pill,
                        )}
                      >
                        <span
                          className={cn("size-1.5 shrink-0 rounded-full", statusStyle.dot)}
                          aria-hidden="true"
                        />
                        {statusLabel}
                      </span>
                      <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50/70 px-2.5 font-sans text-[11.5px] font-medium leading-none text-neutral-600">
                        {camp.destinationType === "lead_form" ? (
                          <FileText className="size-3 text-neutral-500" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <Globe className="size-3 text-neutral-500" strokeWidth={1.75} aria-hidden="true" />
                        )}
                        {camp.destinationType === "lead_form"
                          ? dict.leadsMetaAds.destLeadForm
                          : dict.leadsMetaAds.destWebsite}
                      </span>
                    </div>
                  </div>

                  {/* Hierarchically balanced action bar */}
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {camp.status === "draft" || camp.status === "error" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRetryPublish(camp)}
                        className={META_BTN_PRIMARY_SM}
                      >
                        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                        <span>{dict.leadsMetaAds.retryPublishButton}</span>
                      </button>
                    ) : camp.metaCampaignId ? (
                      camp.status === "active" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggle(camp)}
                          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 font-sans text-xs font-medium text-neutral-800 transition-colors hover:border-neutral-300 hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/10 disabled:pointer-events-none disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Pause className="size-3.5 text-neutral-600" aria-hidden="true" />
                          )}
                          <span>{dict.leadsMetaAds.pauseButton}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggle(camp)}
                          className={META_BTN_PRIMARY_SM}
                        >
                          {busy ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Play className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{dict.leadsMetaAds.launchNowButton}</span>
                        </button>
                      )
                    ) : null}

                    <button
                      type="button"
                      disabled={busy || camp.status === "publishing"}
                      onClick={() => onEditCampaign(camp)}
                      className={META_BTN_SECONDARY_SM}
                    >
                      <Pencil className="size-3.5 text-neutral-500" aria-hidden="true" />
                      <span>{dict.leadsMetaAds.editButton}</span>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (isEditingBudget) {
                          setEditingBudgetId(null);
                        } else {
                          setEditingBudgetId(camp.id);
                          setBudgetInput(String(fromMinorCurrencyUnits(camp.dailyBudgetMinor, camp.currency)));
                        }
                      }}
                      className={cn(
                        META_BTN_SECONDARY_SM,
                        isEditingBudget && "border-neutral-300 bg-neutral-100 text-neutral-900",
                      )}
                    >
                      <Wallet className="size-3.5 text-neutral-500" aria-hidden="true" />
                      <span>{dict.leadsMetaAds.editBudgetButton}</span>
                    </button>

                    {camp.metaCampaignId ? (
                      <a
                        href={buildMetaAdsManagerUrl(connection.selectedAdAccountId, camp.metaCampaignId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 font-sans text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                      >
                        <span>{dict.leadsMetaAds.openAdsManager}</span>
                        <ArrowUpRight className="size-3.5" aria-hidden="true" />
                      </a>
                    ) : null}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(camp)}
                      aria-label={dict.leadsMetaAds.deleteCampaignButton}
                      title={dict.leadsMetaAds.deleteCampaignButton}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-neutral-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/10 disabled:pointer-events-none disabled:opacity-50"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Inline quick budget editor */}
                {isEditingBudget ? (
                  <div className="mt-3.5 flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50/80 px-3.5 py-2.5">
                    <span className="font-sans text-xs font-medium text-neutral-600">
                      {dict.leadsMetaAds.wizard.dailyBudgetLabel.replace("{currency}", camp.currency)}
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={budgetInput}
                      onChange={(e) => setBudgetInput(e.target.value)}
                      className="h-9 w-28 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-sm font-medium tabular-nums text-neutral-900 transition-colors focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/5"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveBudget(camp)}
                      className="inline-flex h-9 items-center rounded-xl bg-neutral-900 px-3.5 font-sans text-xs font-semibold text-[#ffffff] transition-colors hover:bg-neutral-800 disabled:opacity-50"
                    >
                      {dict.leadsMetaAds.saveBudgetButton}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setEditingBudgetId(null)}
                      className="inline-flex h-9 items-center rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 disabled:opacity-50"
                    >
                      {dict.leadsMetaAds.cancelBudgetButton}
                    </button>
                  </div>
                ) : null}

                {camp.lastError ? (
                  <p className="mt-3.5 rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 font-sans text-xs leading-5 text-rose-700">
                    {camp.lastError}
                  </p>
                ) : null}

                {/* Bottom 5-column KPI strip */}
                <div className="mt-4 grid grid-cols-2 gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-5">
                  <div className="min-w-0">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.metricDailyBudget}
                    </p>
                    <p className="mt-1 font-sans text-sm font-semibold tabular-nums text-neutral-900">
                      {dict.leadsMetaAds.dailyBudgetShort.replace("{amount}", budgetFormatted)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.metricSpend}
                    </p>
                    <p className="mt-1 font-sans text-sm font-semibold tabular-nums text-neutral-900">
                      {camp.metricsCache.spend.toFixed(2)} {camp.currency}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.metricLeads}
                    </p>
                    <p className="mt-1 font-sans text-sm font-semibold tabular-nums text-neutral-900">
                      {camp.metricsCache.leads}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.metricCpl}
                    </p>
                    <p className="mt-1 font-sans text-sm font-semibold tabular-nums text-neutral-900">
                      {camp.metricsCache.cpl !== null
                        ? `${camp.metricsCache.cpl.toFixed(2)} ${camp.currency}`
                        : "—"}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.metricAds}
                    </p>
                    <p className="mt-1 font-sans text-sm font-semibold tabular-nums text-neutral-900">
                      {camp.creativeIds.length}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
