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
import {
  META_BTN_PRIMARY_MD,
  META_BTN_SECONDARY_SM,
  META_CARD_CLASS,
  META_MICRO_LABEL_CLASS,
} from "@/components/leads/meta-ads/meta-ads-ui";
import { MetaLoopIcon } from "@/components/leads/meta-ads/meta-loop-icon";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type {
  MetaAdCampaignRecord,
  MetaAdsConnectionSummary,
} from "@/lib/meta/ads-utils";
import { jsonFetcher, useClientReady } from "@/lib/swr";
import { cn } from "@/lib/utils";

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

  const setupIssue = (() => {
    if (!connection?.connected) return null;
    if (!connection.selectedAdAccountId) return dict.leadsMetaAds.setupNeedAdAccount;
    if (connection.adAccountReadiness !== "ready") return dict.leadsMetaAds.setupNeedBilling;
    if (!connection.selectedPageId) return dict.leadsMetaAds.setupNeedPage;
    if (!connection.leadgenTosAccepted) return dict.leadsMetaAds.setupNeedLeadgenTos;
    if (connection.missingScopes.length > 0) return dict.leadsMetaAds.missingScopesTitle;
    return null;
  })();

  const showAssetsCard = Boolean(connection?.connected && !setupExpanded);

  return (
    <LeadsHubShell activeModule="meta-ads" subtitle={dict.leadsMetaAds.subtitle}>
      <div className="mt-6 space-y-5 font-sans">
        {migrationRequired ? (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">{dict.leadsMetaAds.migrationTitle}</p>
              <p className="mt-0.5 text-xs leading-5 text-amber-800">{dict.leadsMetaAds.migrationDesc}</p>
            </div>
          </div>
        ) : null}

        {!oauthConfigured ? (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">{dict.leadsMetaAds.oauthMissingTitle}</p>
              <p className="mt-0.5 text-xs leading-5 text-amber-800">{dict.leadsMetaAds.oauthMissingDesc}</p>
            </div>
          </div>
        ) : null}

        {!ready || (isLoading && !data) ? (
          <div className={cn(META_CARD_CLASS, "flex items-center justify-center py-16 text-sm text-neutral-500")}>
            <Loader2 className="mr-2 size-4 animate-spin text-neutral-400" aria-hidden="true" />
            {dict.leadsMetaAds.loadingAssets}
          </div>
        ) : connection?.connected ? (
          <>
            {showAssetsCard ? (
              <section className={cn(META_CARD_CLASS, "overflow-hidden")}>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 px-5 py-3.5">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-neutral-100 text-neutral-900">
                      <MetaLoopIcon className="size-4" strokeWidth={1.9} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                          {dict.leadsMetaAds.assetsCardTitle}
                        </h2>
                        {setupIssue ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50/90 px-2.5 py-0.5 font-sans text-[11.5px] font-medium text-amber-800">
                            <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                            {!isSetupReady
                              ? dict.leadsMetaAds.statusSetupIncomplete
                              : dict.leadsMetaAds.statusMissingScopesShort}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-0.5 font-sans text-[11.5px] font-medium text-neutral-700">
                            <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                            {dict.leadsMetaAds.readySummaryLabel}
                          </span>
                        )}
                      </div>
                      {setupIssue ? (
                        <p className="mt-0.5 font-sans text-xs text-amber-800">{setupIssue}</p>
                      ) : null}
                    </div>
                  </div>
                  {isSetupReady ? (
                    <button
                      type="button"
                      onClick={() => setSetupExpanded(true)}
                      className={META_BTN_SECONDARY_SM}
                    >
                      <Settings2 className="size-3.5 text-neutral-500" aria-hidden="true" />
                      <span>{dict.leadsMetaAds.editSetupButton}</span>
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 divide-y divide-neutral-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="min-w-0 px-5 py-3.5">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.assetAdAccountLabel}
                    </p>
                    <div className="mt-1 flex min-w-0 items-center gap-2">
                      {connection.selectedAdAccountName ? (
                        <>
                          <span className="truncate font-sans text-sm font-semibold text-neutral-900">
                            {connection.selectedAdAccountName}
                          </span>
                          {connection.selectedCurrency ? (
                            <span className="inline-flex shrink-0 items-center rounded-md border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-neutral-600">
                              {connection.selectedCurrency}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="font-sans text-sm font-medium text-neutral-400">
                          {dict.leadsMetaAds.assetNotSelectedMasculine}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 px-5 py-3.5">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.assetPageLabel}
                    </p>
                    <p
                      className={cn(
                        "mt-1 truncate font-sans text-sm",
                        connection.selectedPageName
                          ? "font-semibold text-neutral-900"
                          : "font-medium text-neutral-400",
                      )}
                    >
                      {connection.selectedPageName || dict.leadsMetaAds.assetNotSelectedFeminine}
                    </p>
                  </div>

                  <div className="min-w-0 px-5 py-3.5">
                    <p className={META_MICRO_LABEL_CLASS}>
                      {dict.leadsMetaAds.assetInstagramLabel}
                    </p>
                    <p
                      className={cn(
                        "mt-1 truncate font-sans text-sm",
                        connection.selectedIgUsername
                          ? "font-semibold text-neutral-900"
                          : "font-medium text-neutral-500",
                      )}
                    >
                      {connection.selectedIgUsername
                        ? `@${connection.selectedIgUsername}`
                        : dict.leadsMetaAds.assetIgViaPage}
                    </p>
                  </div>
                </div>
              </section>
            ) : null}

            {!isSetupReady || setupExpanded ? (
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
            ) : null}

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
          <section className={cn(META_CARD_CLASS, "p-6 sm:p-8")}>
            <div className="flex items-start gap-3.5">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-neutral-100 text-neutral-900">
                <MetaLoopIcon className="size-6" strokeWidth={1.85} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="font-sans text-lg font-semibold leading-snug tracking-tight text-neutral-900">
                  {dict.leadsMetaAds.onboardingTitle}
                </h2>
                <p className="mt-1.5 max-w-2xl font-sans text-sm leading-6 text-neutral-500">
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
                  className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-5"
                >
                  <div className="flex items-center justify-between">
                    <span className="grid size-8 place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-700">
                      <Icon className="size-4" strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="font-sans text-xs font-semibold tabular-nums text-neutral-400">
                      0{num}
                    </span>
                  </div>
                  <h3 className="mt-3.5 font-sans text-sm font-semibold tracking-tight text-neutral-900">
                    {title}
                  </h3>
                  <p className="mt-1.5 font-sans text-xs leading-5 text-neutral-500">{desc}</p>
                </div>
              ))}
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-neutral-100 pt-5">
              {oauthConfigured && !migrationRequired ? (
                // OAuth redirect route (full browser navigation to Facebook Login).
                // eslint-disable-next-line @next/next/no-html-link-for-pages
                <a href="/api/leads/meta-ads/oauth/start" className={META_BTN_PRIMARY_MD}>
                  {dict.leadsMetaAds.connectButton}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex h-10 cursor-not-allowed items-center justify-center rounded-xl border border-neutral-200 bg-neutral-100 px-5 font-sans text-xs font-semibold text-neutral-400"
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
