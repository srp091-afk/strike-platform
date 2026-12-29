"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Unlink,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type {
  MetaAdAccountItem,
  MetaAdsConnectionSummary,
  MetaPagePublicItem,
  MetaPixelItem,
} from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

type AssetsPayload = {
  adAccounts: MetaAdAccountItem[];
  pages: MetaPagePublicItem[];
  pixels: MetaPixelItem[];
  connection: MetaAdsConnectionSummary;
};

const selectClass =
  "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13.5px] text-gray-900 outline-none hover:border-gray-300 focus:border-strike";
const inputClass =
  "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";

export function MetaAdsSetupCard({
  connection,
  oauthConfigured,
  onChanged,
  onDisconnected,
}: {
  connection: MetaAdsConnectionSummary;
  oauthConfigured: boolean;
  onChanged: (updated: MetaAdsConnectionSummary) => void;
  onDisconnected: () => void;
}) {
  const { dict, locale } = useI18n();

  const [adAccounts, setAdAccounts] = useState<MetaAdAccountItem[]>([]);
  const [pages, setPages] = useState<MetaPagePublicItem[]>([]);
  const [pixels, setPixels] = useState<MetaPixelItem[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [selectedAdAccountId, setSelectedAdAccountId] = useState(connection.selectedAdAccountId ?? "");
  const [selectedPageId, setSelectedPageId] = useState(connection.selectedPageId ?? "");
  const [selectedPixelId, setSelectedPixelId] = useState(connection.selectedPixelId ?? "");
  const [dsaCompany, setDsaCompany] = useState(
    connection.defaultDsaBeneficiary || connection.defaultDsaPayor || "",
  );

  const loadAssets = useCallback(
    async (opts?: { adAccountId?: string; isManual?: boolean }) => {
      if (opts?.isManual) setRefreshing(true);
      else setLoadingAssets(true);
      try {
        const qs = opts?.adAccountId ? `?adAccountId=${encodeURIComponent(opts.adAccountId)}` : "";
        const res = await fetch(`/api/leads/meta-ads/assets${qs}`, { cache: "no-store" });
        const json = (await res.json().catch(() => ({}))) as Partial<AssetsPayload> & { error?: string };
        if (!res.ok) {
          toast.error(json.error ?? dict.leadsMetaAds.assetsLoadError);
          return;
        }
        const nextAccounts = json.adAccounts ?? [];
        const nextPages = json.pages ?? [];
        setAdAccounts(nextAccounts);
        setPages(nextPages);
        setPixels(json.pixels ?? []);

        if (json.connection) {
          onChanged(json.connection);
          if (!opts?.adAccountId && json.connection.selectedAdAccountId) {
            setSelectedAdAccountId(json.connection.selectedAdAccountId);
          }
          if (json.connection.selectedPageId) {
            setSelectedPageId(json.connection.selectedPageId);
          }
        }
      } catch {
        toast.error(dict.leadsMetaAds.assetsLoadError);
      } finally {
        setLoadingAssets(false);
        setRefreshing(false);
      }
    },
    [dict.leadsMetaAds.assetsLoadError, onChanged],
  );

  useEffect(() => {
    let active = true;
    fetch("/api/leads/meta-ads/assets", { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as Partial<AssetsPayload> & { error?: string };
        if (!active) return;
        if (!res.ok) {
          toast.error(json.error ?? dict.leadsMetaAds.assetsLoadError);
          return;
        }
        setAdAccounts(json.adAccounts ?? []);
        setPages(json.pages ?? []);
        setPixels(json.pixels ?? []);
        if (json.connection) {
          onChanged(json.connection);
          if (json.connection.selectedAdAccountId) {
            setSelectedAdAccountId(json.connection.selectedAdAccountId);
          }
          if (json.connection.selectedPageId) {
            setSelectedPageId(json.connection.selectedPageId);
          }
        }
      })
      .catch(() => {
        if (active) toast.error(dict.leadsMetaAds.assetsLoadError);
      })
      .finally(() => {
        if (active) setLoadingAssets(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch("/api/leads/meta-ads/connection", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedAdAccountId: selectedAdAccountId || null,
          selectedPageId: selectedPageId || null,
          selectedPixelId: selectedPixelId || null,
          defaultDsaBeneficiary: dsaCompany.trim(),
          defaultDsaPayor: dsaCompany.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        connection?: MetaAdsConnectionSummary;
        error?: string;
      };
      if (!res.ok || !json.connection) {
        toast.error(json.error ?? dict.leadsMetaAds.saveError);
        return;
      }
      onChanged(json.connection);
      toast.success(dict.leadsMetaAds.savedToast);
    } catch {
      toast.error(dict.leadsMetaAds.saveError);
    } finally {
      setSaving(false);
    }
  }

  async function handleDisconnect() {
    if (!window.confirm(dict.leadsMetaAds.disconnectConfirm)) return;
    setDisconnecting(true);
    try {
      const res = await fetch("/api/leads/meta-ads/connection", { method: "DELETE" });
      if (!res.ok) {
        toast.error(dict.leadsMetaAds.disconnectError);
        return;
      }
      toast.success(dict.leadsMetaAds.disconnectedToast);
      onDisconnected();
    } catch {
      toast.error(dict.leadsMetaAds.disconnectError);
    } finally {
      setDisconnecting(false);
    }
  }

  const activeAccount =
    adAccounts.find((a) => a.id === selectedAdAccountId) ?? null;
  const activePage = pages.find((p) => p.id === selectedPageId) ?? null;

  const effectiveReadiness = activeAccount?.readiness ?? connection.adAccountReadiness;
  const effectiveBillingUrl = activeAccount?.billingUrl ?? connection.billingUrl;
  const effectiveLeadgenTos = activePage ? activePage.leadgenTosAccepted : connection.leadgenTosAccepted;
  const effectiveIgUsername = activePage ? activePage.igUsername : connection.selectedIgUsername;
  const hasSelectedAccount = Boolean(selectedAdAccountId);
  const hasSelectedPage = Boolean(selectedPageId);

  const formattedExpiry = (() => {
    if (!connection.tokenExpiresAt) return null;
    const d = new Date(connection.tokenExpiresAt);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString(locale === "sk" ? "sk-SK" : locale === "en" ? "en-US" : "ru-RU");
  })();

  const readinessBadge = (() => {
    if (effectiveReadiness === "ready") {
      return {
        label: dict.leadsMetaAds.statusReady,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
        isOk: true,
      };
    }
    if (effectiveReadiness === "unsettled") {
      return {
        label: dict.leadsMetaAds.statusUnsettled,
        cls: "border-rose-200 bg-rose-50 text-rose-700",
        isOk: false,
      };
    }
    if (effectiveReadiness === "disabled") {
      return {
        label: dict.leadsMetaAds.statusDisabled,
        cls: "border-rose-200 bg-rose-50 text-rose-700",
        isOk: false,
      };
    }
    if (effectiveReadiness === "review") {
      return {
        label: dict.leadsMetaAds.statusReview,
        cls: "border-amber-200 bg-amber-50 text-amber-800",
        isOk: false,
      };
    }
    return {
      label: dict.leadsMetaAds.statusMissingPayment,
      cls: "border-amber-200 bg-amber-50 text-amber-900",
      isOk: false,
    };
  })();

  const checklist = [
    { label: dict.leadsMetaAds.checkAccountConnected, ok: connection.connected },
    {
      label: dict.leadsMetaAds.checkBillingReady,
      ok: hasSelectedAccount && effectiveReadiness === "ready",
    },
    { label: dict.leadsMetaAds.checkPageSelected, ok: hasSelectedPage },
    { label: dict.leadsMetaAds.checkLeadgenTos, ok: hasSelectedPage && effectiveLeadgenTos },
  ];

  return (
    <div className="space-y-5">
      {/* Status top bar */}
      <section className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
            <p className="text-[14px] font-semibold text-gray-900">
              {dict.leadsMetaAds.connectedAs.replace(
                "{name}",
                connection.metaUserName || dict.leadsMetaAds.connectedDefaultName,
              )}
            </p>
          </div>
          {formattedExpiry ? (
            <p className="mt-0.5 text-xs text-gray-500">
              {dict.leadsMetaAds.tokenExpires.replace("{date}", formattedExpiry)}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={refreshing}
            onClick={() => void loadAssets({ adAccountId: selectedAdAccountId || undefined, isManual: true })}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-700 hover:bg-neutral-50"
          >
            {refreshing ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 size-3.5" />
            )}
            {refreshing ? dict.leadsMetaAds.refreshing : dict.leadsMetaAds.refreshButton}
          </Button>
          {oauthConfigured ? (
            // OAuth redirect route (full browser navigation to Facebook Login).
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a
              href="/api/leads/meta-ads/oauth/start"
              className="inline-flex h-9 items-center rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-700 transition-colors hover:bg-neutral-50"
            >
              {dict.leadsMetaAds.reconnectButton}
            </a>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={disconnecting}
            onClick={() => void handleDisconnect()}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-rose-600 hover:border-rose-200 hover:bg-rose-50"
          >
            {disconnecting ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <Unlink className="mr-1.5 size-3.5" />
            )}
            {dict.leadsMetaAds.disconnectButton}
          </Button>
        </div>
      </section>

      {/* Missing scopes warning */}
      {connection.missingScopes.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="text-[13.5px] font-semibold text-amber-900">
                {dict.leadsMetaAds.missingScopesTitle}
              </p>
              <p className="mt-0.5 text-xs leading-5 text-amber-800">
                {dict.leadsMetaAds.missingScopesDesc}
              </p>
            </div>
          </div>
          {oauthConfigured ? (
            // OAuth redirect route (full browser navigation to Facebook Login).
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a
              href="/api/leads/meta-ads/oauth/start"
              className="inline-flex h-9 shrink-0 items-center justify-center rounded-xl border border-amber-300 bg-[#ffffff] px-3.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100/60"
            >
              {dict.leadsMetaAds.grantScopesButton}
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Main setup form */}
      <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6">
        <h2 className="font-sans text-[17px] font-semibold tracking-[-0.01em] text-gray-900">
          {dict.leadsMetaAds.setupTitle}
        </h2>
        <p className="mt-1 text-[13px] leading-5 text-gray-500">{dict.leadsMetaAds.setupSubtitle}</p>

        {loadingAssets ? (
          <div className="mt-5 flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {dict.leadsMetaAds.loadingAssets}
          </div>
        ) : (
          <div className="mt-6 space-y-6">
            {/* 1. Ad Account */}
            <div className="space-y-2.5">
              <label className="block text-[13.5px] font-semibold text-gray-900">
                {dict.leadsMetaAds.adAccountLabel}
              </label>
              {adAccounts.length === 0 ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  {dict.leadsMetaAds.adAccountEmpty}
                </p>
              ) : (
                <select
                  value={selectedAdAccountId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedAdAccountId(nextId);
                    setSelectedPixelId("");
                    if (nextId) void loadAssets({ adAccountId: nextId, isManual: true });
                  }}
                  className={selectClass}
                >
                  <option value="">{dict.leadsMetaAds.adAccountPlaceholder}</option>
                  {adAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} · {acc.currency}
                    </option>
                  ))}
                </select>
              )}

              {hasSelectedAccount ? (
                <div
                  className={cn(
                    "flex flex-col gap-2.5 rounded-xl border px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between",
                    readinessBadge.cls,
                  )}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {readinessBadge.isOk ? (
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{readinessBadge.label}</span>
                  </div>
                  {!readinessBadge.isOk && effectiveBillingUrl ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={effectiveBillingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-gray-300 bg-[#ffffff] px-2.5 text-xs font-semibold text-gray-900 transition-colors hover:bg-neutral-50"
                      >
                        <span>{dict.leadsMetaAds.billingCta}</span>
                        <ArrowUpRight className="size-3.5" aria-hidden="true" />
                      </a>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={refreshing}
                        onClick={() => void loadAssets({ adAccountId: selectedAdAccountId, isManual: true })}
                        className="h-8 rounded-lg border-gray-300 bg-[#ffffff] px-2.5 text-xs text-gray-700 hover:bg-neutral-50"
                      >
                        {dict.leadsMetaAds.recheckButton}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* 2. Facebook Page + Instagram */}
            <div className="space-y-2.5 border-t border-gray-200/70 pt-5">
              <label className="block text-[13.5px] font-semibold text-gray-900">
                {dict.leadsMetaAds.pageLabel}
              </label>
              {pages.length === 0 ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  {dict.leadsMetaAds.pageEmpty}
                </p>
              ) : (
                <select
                  value={selectedPageId}
                  onChange={(e) => setSelectedPageId(e.target.value)}
                  className={selectClass}
                >
                  <option value="">{dict.leadsMetaAds.pagePlaceholder}</option>
                  {pages.map((page) => (
                    <option key={page.id} value={page.id}>
                      {page.name}
                    </option>
                  ))}
                </select>
              )}

              {hasSelectedPage ? (
                <div className="space-y-2.5">
                  {effectiveIgUsername ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      {dict.leadsMetaAds.igConnectedLabel.replace("{username}", effectiveIgUsername)}
                    </span>
                  ) : (
                    <p className="text-xs text-gray-500">{dict.leadsMetaAds.igFallbackNote}</p>
                  )}

                  {!effectiveLeadgenTos ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5">
                      <p className="text-xs font-semibold text-amber-900">
                        {dict.leadsMetaAds.leadgenTosTitle}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-amber-800">
                        {dict.leadsMetaAds.leadgenTosDesc}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <a
                          href={connection.leadgenTosUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-[#ffffff] px-3 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100/60"
                        >
                          <span>{dict.leadsMetaAds.leadgenTosCta}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </a>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={refreshing}
                          onClick={() => void loadAssets({ adAccountId: selectedAdAccountId || undefined, isManual: true })}
                          className="h-8 rounded-lg border-gray-300 bg-[#ffffff] px-3 text-xs text-gray-700 hover:bg-neutral-50"
                        >
                          {dict.leadsMetaAds.leadgenTosRecheck}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* 3. Pixel + EU Company name */}
            <div className="grid gap-4 border-t border-gray-200/70 pt-5 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[13.5px] font-semibold text-gray-900">
                  {dict.leadsMetaAds.pixelLabel}{" "}
                  <span className="font-normal text-gray-400">{dict.leadsMetaAds.pixelOptional}</span>
                </label>
                <select
                  value={selectedPixelId}
                  onChange={(e) => setSelectedPixelId(e.target.value)}
                  className={selectClass}
                >
                  <option value="">{dict.leadsMetaAds.pixelNone}</option>
                  {pixels.map((px) => (
                    <option key={px.id} value={px.id}>
                      {px.name} ({px.id})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-[13.5px] font-semibold text-gray-900">
                  {dict.leadsMetaAds.dsaLabel}
                </label>
                <input
                  type="text"
                  value={dsaCompany}
                  onChange={(e) => setDsaCompany(e.target.value)}
                  placeholder={dict.leadsMetaAds.dsaPlaceholder}
                  className={inputClass}
                />
                <p className="mt-1 text-[11.5px] text-gray-500">{dict.leadsMetaAds.dsaHint}</p>
              </div>
            </div>

            <div className="flex justify-end border-t border-gray-200/70 pt-4">
              <Button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="h-10 rounded-xl border border-strike bg-strike px-5 font-sans text-[13.5px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {saving ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
                {saving ? dict.leadsMetaAds.saving : dict.leadsMetaAds.saveButton}
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* Readiness checklist + Campaigns card */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <h3 className="font-sans text-[15px] font-semibold text-gray-900">
            {dict.leadsMetaAds.checklistTitle}
          </h3>
          <ul className="mt-4 space-y-2.5">
            {checklist.map((item) => (
              <li key={item.label} className="flex items-center gap-2.5 text-[13.5px]">
                {item.ok ? (
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Circle className="size-4 shrink-0 text-gray-300" aria-hidden="true" />
                )}
                <span className={item.ok ? "font-medium text-gray-900" : "text-gray-500"}>
                  {item.label}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col justify-between rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-gray-500" aria-hidden="true" />
              <h3 className="font-sans text-[15px] font-semibold text-gray-900">
                {dict.leadsMetaAds.campaignsTitle}
              </h3>
            </div>
            <p className="mt-2 text-[13px] leading-5 text-gray-500">
              {dict.leadsMetaAds.campaignsDesc}
            </p>
          </div>
          <div className="mt-4">
            <Link
              href="/ads"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-gray-900 transition-colors hover:border-gray-300 hover:bg-neutral-50"
            >
              <span>{dict.leadsMetaAds.goToAdsCta}</span>
              <ArrowUpRight className="size-3.5 text-gray-500" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
