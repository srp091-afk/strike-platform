"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Settings2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import useSWR, { mutate as swrMutate } from "swr";

import { LeadsHubShell } from "@/components/leads/leads-hub-shell";
import { MetaAdsCampaignEditDialog } from "@/components/leads/meta-ads/meta-ads-campaign-edit-dialog";
import { MetaAdsCampaignWizard } from "@/components/leads/meta-ads/meta-ads-campaign-wizard";
import { MetaAdsCampaignsList } from "@/components/leads/meta-ads/meta-ads-campaigns-list";
import { MetaAdsSetupCard } from "@/components/leads/meta-ads/meta-ads-setup-card";
import { MetaLoopIcon } from "@/components/leads/meta-ads/meta-loop-icon";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type {
  MetaAdCampaignRecord,
  MetaAdsConnectionSummary,
} from "@/lib/meta/ads-utils";
import { jsonFetcher, useClientReady } from "@/lib/swr";

type ConnectionApiResponse = {
  migrationRequired: boolean;
  oauthConfigured: boolean;
  connection: MetaAdsConnectionSummary;
};

export function MetaAdsHubClient() {
  const { dict } = useI18n();
  const ready = useClientReady();

  const [setupExpanded, setSetupExpanded] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [initialProjectId, setInitialProjectId] = useState<string | null>(null);
  const [editingDraftCampaign, setEditingDraftCampaign] = useState<MetaAdCampaignRecord | null>(null);
  const [editingPublishedCampaign, setEditingPublishedCampaign] = useState<MetaAdCampaignRecord | null>(null);

  const { data, isLoading, mutate } = useSWR<ConnectionApiResponse>(
    "/api/leads/meta-ads/connection",
    jsonFetcher,
    { revalidateOnFocus: false },
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const connectedFlag = params.get("connected");
    const errorCode = params.get("error");
    const projectIdParam = params.get("projectId");
    const hasHashArtifact = window.location.hash === "#_=_";

    if (projectIdParam) {
      queueMicrotask(() => {
        setInitialProjectId(projectIdParam);
        setWizardOpen(true);
      });
    }

    if (connectedFlag === "1") {
      toast.success(dict.leadsMetaAds.connectedToast);
      void mutate();
    } else if (errorCode) {
      const msg =
        errorCode === "access_denied"
          ? dict.leadsMetaAds.errorAccessDenied
          : errorCode === "session_expired"
            ? dict.leadsMetaAds.errorSessionExpired
            : errorCode === "forbidden"
              ? dict.leadsMetaAds.errorForbidden
              : errorCode === "migration_required"
                ? dict.leadsMetaAds.errorMigrationRequired
                : errorCode === "oauth_not_configured"
                  ? dict.leadsMetaAds.oauthMissingDesc
                  : dict.leadsMetaAds.errorGeneric;
      toast.error(msg);
    }

    if (connectedFlag || errorCode || projectIdParam || hasHashArtifact) {
      const url = new URL(window.location.href);
      url.searchParams.delete("connected");
      url.searchParams.delete("error");
      url.searchParams.delete("projectId");
      if (url.hash === "#_=_") url.hash = "";
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, [dict.leadsMetaAds, mutate]);

  const migrationRequired = Boolean(data?.migrationRequired);
  const oauthConfigured = data?.oauthConfigured ?? true;
  const connection = data?.connection;

  const isSetupReady = Boolean(
    connection?.connected &&
      connection.selectedAdAccountId &&
      connection.adAccountReadiness === "ready" &&
      connection.selectedPageId &&
      connection.leadgenTosAccepted,
  );

  return (
    <LeadsHubShell activeModule="meta-ads" subtitle={dict.leadsMetaAds.subtitle}>
      <div className="mt-6 space-y-5">
        {migrationRequired ? (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">{dict.leadsMetaAds.migrationTitle}</p>
              <p className="mt-0.5 text-[13px] leading-5 text-amber-800">{dict.leadsMetaAds.migrationDesc}</p>
            </div>
          </div>
        ) : null}

        {!oauthConfigured ? (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">{dict.leadsMetaAds.oauthMissingTitle}</p>
              <p className="mt-0.5 text-[13px] leading-5 text-amber-800">{dict.leadsMetaAds.oauthMissingDesc}</p>
            </div>
          </div>
        ) : null}

        {!ready || (isLoading && !data) ? (
          <div className="flex items-center justify-center rounded-2xl border border-gray-200 bg-[#ffffff] py-16 text-sm text-gray-500">
            <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
            {dict.leadsMetaAds.loadingAssets}
          </div>
        ) : connection?.connected ? (
          <>
            {isSetupReady && !setupExpanded ? (
              <section className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-[#ffffff] px-5 py-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    {dict.leadsMetaAds.readySummaryLabel}
                  </span>
                  <span className="text-gray-300">·</span>
                  <span className="font-medium text-gray-900">
                    {connection.selectedAdAccountName} ({connection.selectedCurrency})
                  </span>
                  <span className="text-gray-300">·</span>
                  <span className="text-gray-700">{connection.selectedPageName}</span>
                  {connection.selectedIgUsername ? (
                    <>
                      <span className="text-gray-300">·</span>
                      <span className="text-gray-600">@{connection.selectedIgUsername}</span>
                    </>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSetupExpanded(true)}
                  className="h-8 shrink-0 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-700 hover:bg-neutral-50"
                >
                  <Settings2 className="mr-1.5 size-3.5" aria-hidden="true" />
                  {dict.leadsMetaAds.editSetupButton}
                </Button>
              </section>
            ) : (
              <MetaAdsSetupCard
                connection={connection}
                oauthConfigured={oauthConfigured}
                onCollapse={isSetupReady ? () => setSetupExpanded(false) : undefined}
                onChanged={(updated) => {
                  void mutate(
                    (prev) =>
                      prev
                        ? { ...prev, connection: updated }
                        : { migrationRequired: false, oauthConfigured, connection: updated },
                    { revalidate: false },
                  );
                }}
                onDisconnected={() => {
                  setSetupExpanded(false);
                  setWizardOpen(false);
                  setEditingDraftCampaign(null);
                  setEditingPublishedCampaign(null);
                  void mutate();
                }}
              />
            )}

            {wizardOpen && (isSetupReady || editingDraftCampaign) ? (
              <MetaAdsCampaignWizard
                connection={connection}
                initialProjectId={initialProjectId}
                editingCampaign={editingDraftCampaign}
                onClose={() => {
                  setWizardOpen(false);
                  setInitialProjectId(null);
                  setEditingDraftCampaign(null);
                }}
                onCompleted={() => {
                  setWizardOpen(false);
                  setInitialProjectId(null);
                  setEditingDraftCampaign(null);
                  void swrMutate("/api/leads/meta-ads/campaigns");
                }}
              />
            ) : (
              <MetaAdsCampaignsList
                connection={connection}
                isReady={isSetupReady}
                onNewCampaign={() => {
                  setEditingDraftCampaign(null);
                  setWizardOpen(true);
                }}
                onEditCampaign={(camp) => {
                  if (camp.metaCampaignId && camp.metaAdsetId) {
                    setEditingPublishedCampaign(camp);
                  } else {
                    setEditingDraftCampaign(camp);
                    setInitialProjectId(null);
                    setWizardOpen(true);
                  }
                }}
              />
            )}

            {editingPublishedCampaign ? (
              <MetaAdsCampaignEditDialog
                campaign={editingPublishedCampaign}
                connection={connection}
                onClose={() => setEditingPublishedCampaign(null)}
                onSaved={() => {
                  setEditingPublishedCampaign(null);
                  void swrMutate("/api/leads/meta-ads/campaigns");
                }}
              />
            ) : null}
          </>
        ) : (
          <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-8">
            <div className="flex items-start gap-3.5">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-gray-200 bg-neutral-50 text-gray-800">
                <MetaLoopIcon className="size-6" strokeWidth={1.85} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="font-sans text-[20px] font-semibold leading-snug tracking-[-0.015em] text-gray-900">
                  {dict.leadsMetaAds.onboardingTitle}
                </h2>
                <p className="mt-1.5 max-w-2xl text-sm leading-6 text-gray-500">
                  {dict.leadsMetaAds.onboardingSubtitle}
                </p>
              </div>
            </div>

            <div className="mt-7 grid grid-cols-1 gap-4 md:grid-cols-3">
              {(
                [
                  {
                    num: "1",
                    title: dict.leadsMetaAds.step1Title,
                    desc: dict.leadsMetaAds.step1Desc,
                    Icon: MetaLoopIcon,
                  },
                  {
                    num: "2",
                    title: dict.leadsMetaAds.step2Title,
                    desc: dict.leadsMetaAds.step2Desc,
                    Icon: Sparkles,
                  },
                  {
                    num: "3",
                    title: dict.leadsMetaAds.step3Title,
                    desc: dict.leadsMetaAds.step3Desc,
                    Icon: CheckCircle2,
                  },
                ] as const
              ).map(({ num, title, desc, Icon }) => (
                <div
                  key={num}
                  className="rounded-xl border border-gray-200 bg-neutral-50/60 p-5"
                >
                  <div className="flex items-center justify-between">
                    <span className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-700">
                      <Icon className="size-4" strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-gray-400">0{num}</span>
                  </div>
                  <h3 className="mt-3.5 font-sans text-[14.5px] font-semibold text-gray-900">{title}</h3>
                  <p className="mt-1.5 text-[13px] leading-5 text-gray-500">{desc}</p>
                </div>
              ))}
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-gray-200/80 pt-5">
              {oauthConfigured && !migrationRequired ? (
                // OAuth redirect route (full browser navigation to Facebook Login).
                // eslint-disable-next-line @next/next/no-html-link-for-pages
                <a
                  href="/api/leads/meta-ads/oauth/start"
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-strike bg-strike px-5 font-sans text-[14px] font-semibold text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-colors hover:border-[#b5022d] hover:bg-[#b5022d]"
                >
                  {dict.leadsMetaAds.connectButton}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex h-11 cursor-not-allowed items-center justify-center rounded-xl border border-gray-200 bg-neutral-100 px-5 font-sans text-[14px] font-semibold text-gray-400"
                >
                  {dict.leadsMetaAds.connectButton}
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </LeadsHubShell>
  );
}
