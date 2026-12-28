"use client";

import { AlertTriangle, CheckCircle2, KeyRound, Loader2, RefreshCw, Send, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { StudioToggle } from "@/components/sites/studio-controls";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { MetaCapiClientSummary, MetaCapiLogRow } from "@/lib/meta/constants";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";

type MetaCapiGetResponse = {
  migrationRequired?: boolean;
  pixelId?: string;
  config?: MetaCapiClientSummary;
  events?: MetaCapiLogRow[];
  error?: string;
};

type MetaCapiTestResponse = {
  ok?: boolean;
  httpStatus?: number | null;
  eventsReceived?: number | null;
  fbtraceId?: string | null;
  matchKeys?: string[];
  errorMessage?: string | null;
  eventId?: string;
};

const EMPTY_SUMMARY: MetaCapiClientSummary = {
  enabled: false,
  hasToken: false,
  tokenLast4: null,
  testEventCode: "",
  sendLead: true,
  sendSchedule: true,
};

function formatEventTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale === "sk" ? "sk-SK" : "ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(date);
  } catch {
    return iso.slice(11, 19);
  }
}

export function SiteMetaCapiSection({
  siteId,
  pixelId: externalPixelId,
  showPixelIdInput = false,
  variant = "light",
}: {
  siteId: string;
  pixelId?: string;
  showPixelIdInput?: boolean;
  variant?: "light" | "dark";
}) {
  const { locale, t } = useI18n();
  const isDark = variant === "dark";

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [summary, setSummary] = useState<MetaCapiClientSummary>(EMPTY_SUMMARY);
  const [localPixelId, setLocalPixelId] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [testEventCode, setTestEventCode] = useState("");
  const [sendLead, setSendLead] = useState(true);
  const [sendSchedule, setSendSchedule] = useState(true);
  const [tokenInput, setTokenInput] = useState("");
  const [editingToken, setEditingToken] = useState(false);
  const [events, setEvents] = useState<MetaCapiLogRow[]>([]);

  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    line: string;
    trace?: string | null;
  } | null>(null);

  const effectivePixelId = showPixelIdInput
    ? localPixelId
    : (externalPixelId ?? localPixelId);
  const cleanPixelId = sanitizeMetaPixelId(effectivePixelId);
  const pixelInvalid = effectivePixelId.trim().length > 0 && !cleanPixelId;

  const applyLoadedData = useCallback(
    (data: MetaCapiGetResponse, isRefresh: boolean) => {
      setMigrationRequired(Boolean(data.migrationRequired));
      if (typeof data.pixelId === "string") {
        setLocalPixelId(data.pixelId);
      }
      const nextSummary = data.config ?? EMPTY_SUMMARY;
      setSummary(nextSummary);
      setEvents(Array.isArray(data.events) ? data.events : []);
      if (!isRefresh) {
        setEnabled(nextSummary.enabled);
        setTestEventCode(nextSummary.testEventCode);
        setSendLead(nextSummary.sendLead);
        setSendSchedule(nextSummary.sendSchedule);
        setEditingToken(!nextSummary.hasToken);
      }
    },
    [],
  );

  const loadState = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(`/api/sites/${encodeURIComponent(siteId)}/meta-capi`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => null)) as MetaCapiGetResponse | null;
      if (!response.ok || !data) {
        setLoadError(data?.error || t("sites.metaCapi.loadError"));
        return;
      }
      applyLoadedData(data, isRefresh);
    } catch {
      setLoadError(t("sites.metaCapi.loadError"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [applyLoadedData, siteId, t]);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/sites/${encodeURIComponent(siteId)}/meta-capi`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as MetaCapiGetResponse | null;
        if (cancelled) return;
        if (!response.ok || !data) {
          setLoadError(data?.error || t("sites.metaCapi.loadError"));
          return;
        }
        setLoadError(null);
        applyLoadedData(data, false);
      })
      .catch(() => {
        if (!cancelled) setLoadError(t("sites.metaCapi.loadError"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyLoadedData, siteId, t]);

  const statusMeta = useMemo(() => {
    const activeTestCode = testEventCode.trim() || summary.testEventCode.trim();
    if (enabled && summary.hasToken && cleanPixelId && activeTestCode) {
      return {
        label: t("sites.metaCapi.statusTestMode"),
        className: isDark
          ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
          : "border-amber-200 bg-amber-50 text-amber-800",
      };
    }
    if (enabled && summary.hasToken && cleanPixelId) {
      return {
        label: t("sites.metaCapi.statusActive"),
        className: isDark
          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
          : "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    }
    return {
      label: t("sites.metaCapi.statusNotConfigured"),
      className: isDark
        ? "border-neutral-700 bg-neutral-900 text-neutral-400"
        : "border-gray-200 bg-gray-100 text-gray-600",
    };
  }, [cleanPixelId, enabled, isDark, summary.hasToken, summary.testEventCode, t, testEventCode]);

  function formatMatchKeyChipLabels(keys: string[]): string[] {
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
      if (key === "ip" || key === "ua") {
        if (!seen.has("ipUa")) {
          seen.add("ipUa");
          labels.push(t("sites.metaCapi.matchKeys.ipUa"));
        }
        continue;
      }
      if (key === "em" && !seen.has("em")) {
        seen.add("em");
        labels.push(t("sites.metaCapi.matchKeys.em"));
      } else if (key === "ph" && !seen.has("ph")) {
        seen.add("ph");
        labels.push(t("sites.metaCapi.matchKeys.ph"));
      } else if (key === "fn" && !seen.has("fn")) {
        seen.add("fn");
        labels.push(t("sites.metaCapi.matchKeys.fn"));
      } else if (key === "ln" && !seen.has("ln")) {
        seen.add("ln");
        labels.push(t("sites.metaCapi.matchKeys.ln"));
      } else if (key === "fbp" && !seen.has("fbp")) {
        seen.add("fbp");
        labels.push(t("sites.metaCapi.matchKeys.fbp"));
      } else if (key === "fbc" && !seen.has("fbc")) {
        seen.add("fbc");
        labels.push(t("sites.metaCapi.matchKeys.fbc"));
      } else if (key === "external_id" && !seen.has("externalId")) {
        seen.add("externalId");
        labels.push(t("sites.metaCapi.matchKeys.externalId"));
      }
    }
    return labels;
  }

  async function saveConfig(override?: { clearToken?: boolean; clearTestCode?: boolean }) {
    setSaving(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        enabled,
        testEventCode: override?.clearTestCode ? "" : testEventCode,
        sendLead,
        sendSchedule,
      };
      if (showPixelIdInput) {
        payload.pixelId = localPixelId;
      }
      if (override?.clearToken) {
        payload.clearToken = true;
      } else if (tokenInput.trim()) {
        payload.accessToken = tokenInput.trim();
      }

      const response = await fetch(`/api/sites/${encodeURIComponent(siteId)}/meta-capi`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        migrationRequired?: boolean;
        pixelId?: string;
        config?: MetaCapiClientSummary;
      } | null;

      if (!response.ok || !data?.ok || !data.config) {
        if (data?.migrationRequired) setMigrationRequired(true);
        setFeedback({
          kind: "error",
          line: data?.error || t("sites.metaCapi.saveError"),
        });
        return;
      }

      setMigrationRequired(false);
      setSummary(data.config);
      setEnabled(data.config.enabled);
      setTestEventCode(data.config.testEventCode);
      setSendLead(data.config.sendLead);
      setSendSchedule(data.config.sendSchedule);
      if (typeof data.pixelId === "string") setLocalPixelId(data.pixelId);
      setTokenInput("");
      setEditingToken(!data.config.hasToken);
      setFeedback({
        kind: "success",
        line: t("sites.metaCapi.saveSuccess"),
      });
    } catch {
      setFeedback({
        kind: "error",
        line: t("sites.metaCapi.saveError"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function sendTestEvent() {
    setTesting(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/sites/${encodeURIComponent(siteId)}/meta-capi/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pixelId: effectivePixelId.trim() || undefined,
          accessToken: tokenInput.trim() || undefined,
          testEventCode: testEventCode.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as MetaCapiTestResponse | null;
      if (data?.ok) {
        setFeedback({
          kind: "success",
          line: t("sites.metaCapi.testSuccess", {
            status: String(data.httpStatus ?? 200),
            count: String(data.eventsReceived ?? 1),
          }),
          trace: data.fbtraceId
            ? t("sites.metaCapi.testSuccessTrace", { trace: data.fbtraceId })
            : null,
        });
      } else {
        setFeedback({
          kind: "error",
          line: data?.errorMessage || t("sites.metaCapi.testErrorFallback"),
          trace: data?.fbtraceId
            ? t("sites.metaCapi.testSuccessTrace", { trace: data.fbtraceId })
            : null,
        });
      }
      await loadState(true);
    } catch {
      setFeedback({
        kind: "error",
        line: t("sites.metaCapi.testErrorFallback"),
      });
    } finally {
      setTesting(false);
    }
  }

  const cardClass = isDark
    ? "mt-3 space-y-3.5 rounded-xl border border-neutral-800 bg-neutral-950/70 p-3.5 text-neutral-100"
    : "mt-4 space-y-4 rounded-xl border border-gray-200 bg-[#ffffff] p-4 text-gray-900";

  const labelClass = isDark
    ? "mb-1 block text-[11px] font-medium text-neutral-300"
    : "mb-1.5 block text-xs font-medium text-gray-700";

  const inputClass = isDark
    ? "w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-100 outline-none transition placeholder:text-neutral-500 focus:border-neutral-500"
    : "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13px] text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5";

  const secondaryBtnClass = isDark
    ? "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-3 text-xs font-medium text-neutral-200 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
    : "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-[#ffffff] px-3.5 text-xs font-medium text-gray-900 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50";

  const primaryBtnClass = isDark
    ? "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#cf0234] px-3.5 text-xs font-semibold text-[#ffffff] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
    : "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-neutral-900 px-4 text-xs font-semibold text-[#ffffff] transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50";

  const hasTokenOrDraft = summary.hasToken || tokenInput.trim().length > 0;
  const canSendTest = Boolean(cleanPixelId && hasTokenOrDraft && !testing && !migrationRequired);

  return (
    <div className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck
              className={isDark ? "h-4 w-4 shrink-0 text-emerald-400" : "h-4 w-4 shrink-0 text-emerald-600"}
              aria-hidden
            />
            <h4 className={isDark ? "text-xs font-semibold text-neutral-100" : "text-[13px] font-semibold text-gray-900"}>
              <span>{t("sites.metaCapi.title")}</span>
            </h4>
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${statusMeta.className}`}>
              <span>{statusMeta.label}</span>
            </span>
          </div>
          <p className={isDark ? "mt-1 text-[11px] leading-4 text-neutral-400" : "mt-1 text-xs leading-4 text-gray-500"}>
            <span>{t("sites.metaCapi.subtitle")}</span>
          </p>
        </div>

        {isDark ? (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={t("sites.metaCapi.enableToggle")}
            disabled={migrationRequired}
            onClick={() => setEnabled((prev) => !prev)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              enabled ? "bg-rose-600" : "bg-neutral-700"
            }`}
          >
            <span
              className={`inline-block size-3.5 rounded-full bg-[#ffffff] transition-transform ${
                enabled ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className={isDark ? "flex items-center gap-2 text-xs text-neutral-400" : "flex items-center gap-2 text-xs text-gray-500"}>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          <span>{t("crm.loading")}</span>
        </div>
      ) : (
        <>
          {loadError ? (
            <p className={isDark ? "rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300" : "rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"}>
              <span>{loadError}</span>
            </p>
          ) : null}

          {migrationRequired ? (
            <div
              className={
                isDark
                  ? "flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11.5px] leading-5 text-amber-200"
                  : "flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800"
              }
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{t("sites.metaCapi.migrationNotice")}</span>
            </div>
          ) : null}

          {!isDark ? (
            <StudioToggle
              checked={enabled}
              label={t("sites.metaCapi.enableToggle")}
              onChange={(next) => setEnabled(next)}
            />
          ) : null}

          {showPixelIdInput ? (
            <label className="block">
              <span className={labelClass}>{t("sites.metaCapi.pixelIdLabel")}</span>
              <input
                className={inputClass}
                value={localPixelId}
                placeholder={t("sites.metaCapi.pixelIdPlaceholder")}
                onChange={(event) => setLocalPixelId(event.target.value)}
              />
            </label>
          ) : null}

          {!effectivePixelId.trim() ? (
            <p className={isDark ? "rounded-lg border border-neutral-800 bg-neutral-900/70 px-3 py-2 text-[11px] leading-4 text-neutral-400" : "rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-5 text-gray-600"}>
              <span>{t("sites.metaCapi.pixelHint")}</span>
            </p>
          ) : pixelInvalid ? (
            <p className={isDark ? "text-[11px] leading-4 text-rose-300" : "text-xs leading-5 text-rose-700"}>
              <span>{t("sites.metaCapi.pixelInvalid")}</span>
            </p>
          ) : null}

          {/* Access Token */}
          <div className="space-y-1.5">
            <span className={labelClass}>{t("sites.metaCapi.accessTokenLabel")}</span>
            {summary.hasToken && !editingToken ? (
              <div
                className={
                  isDark
                    ? "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2"
                    : "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5"
                }
              >
                <span className={isDark ? "inline-flex items-center gap-1.5 font-mono text-xs text-emerald-300" : "inline-flex items-center gap-1.5 font-mono text-xs text-emerald-700"}>
                  <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>{t("sites.metaCapi.tokenSaved", { last4: summary.tokenLast4 || "••••" })}</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className={secondaryBtnClass}
                    disabled={saving || migrationRequired}
                    onClick={() => {
                      setTokenInput("");
                      setEditingToken(true);
                    }}
                  >
                    <span>{t("sites.metaCapi.replaceToken")}</span>
                  </button>
                  <button
                    type="button"
                    className={
                      isDark
                        ? "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                        : "inline-flex h-9 cursor-pointer items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                    }
                    disabled={saving || migrationRequired}
                    onClick={() => void saveConfig({ clearToken: true })}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    <span>{t("sites.metaCapi.deleteToken")}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    className={`${inputClass} font-mono`}
                    value={tokenInput}
                    placeholder={t("sites.metaCapi.accessTokenPlaceholder")}
                    disabled={migrationRequired}
                    onChange={(event) => setTokenInput(event.target.value)}
                  />
                  {summary.hasToken ? (
                    <button
                      type="button"
                      className={`${secondaryBtnClass} shrink-0`}
                      onClick={() => {
                        setTokenInput("");
                        setEditingToken(false);
                      }}
                    >
                      <span>{t("sites.metaCapi.cancelReplace")}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            )}
            <p className={isDark ? "text-[11px] leading-4 text-neutral-500" : "text-[11.5px] leading-4 text-gray-500"}>
              <span>{t("sites.metaCapi.accessTokenHint")}</span>
            </p>
          </div>

          {/* Test Event Code */}
          <div className="space-y-2">
            <label className="block">
              <span className={labelClass}>
                <span>{t("sites.metaCapi.testEventCodeLabel")}</span>{" "}
                <span className={isDark ? "font-normal text-neutral-500" : "font-normal text-gray-400"}>
                  ({t("sites.metaCapi.testEventCodeOptional")})
                </span>
              </span>
              <input
                className={`${inputClass} font-mono`}
                value={testEventCode}
                placeholder={t("sites.metaCapi.testEventCodePlaceholder")}
                disabled={migrationRequired}
                onChange={(event) => setTestEventCode(event.target.value)}
              />
            </label>
            <p className={isDark ? "text-[11px] leading-4 text-neutral-500" : "text-[11.5px] leading-4 text-gray-500"}>
              <span>{t("sites.metaCapi.testEventCodeHint")}</span>
            </p>
            {testEventCode.trim() || summary.testEventCode.trim() ? (
              <div
                className={
                  isDark
                    ? "space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/15 p-3 text-xs leading-5 text-amber-200"
                    : "space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-950"
                }
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                  <span>{t("sites.metaCapi.testEventCodeWarning")}</span>
                </div>
                <button
                  type="button"
                  disabled={saving || migrationRequired}
                  onClick={() => {
                    if (summary.testEventCode.trim()) {
                      void saveConfig({ clearTestCode: true });
                    } else {
                      setTestEventCode("");
                    }
                  }}
                  className={
                    isDark
                      ? "inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 text-[11.5px] font-semibold text-amber-100 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
                      : "inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-amber-300 bg-[#ffffff] px-3 text-[11.5px] font-semibold text-amber-950 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                  }
                >
                  <span>{t("sites.metaCapi.clearTestCodeButton")}</span>
                </button>
              </div>
            ) : null}
          </div>

          {/* Events selection */}
          <div className={isDark ? "space-y-2 border-t border-neutral-800/80 pt-3" : "space-y-2.5 border-t border-gray-200 pt-3.5"}>
            <span className={labelClass}>{t("sites.metaCapi.eventsLabel")}</span>
            {isDark ? (
              <div className="space-y-2">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-xs text-neutral-300">{t("sites.metaCapi.sendLeadToggle")}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sendLead}
                    disabled={migrationRequired}
                    onClick={() => setSendLead((prev) => !prev)}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                      sendLead ? "bg-rose-600" : "bg-neutral-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-3.5 rounded-full bg-[#ffffff] transition-transform ${
                        sendLead ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-xs text-neutral-300">{t("sites.metaCapi.sendScheduleToggle")}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sendSchedule}
                    disabled={migrationRequired}
                    onClick={() => setSendSchedule((prev) => !prev)}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                      sendSchedule ? "bg-rose-600" : "bg-neutral-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-3.5 rounded-full bg-[#ffffff] transition-transform ${
                        sendSchedule ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </label>
              </div>
            ) : (
              <div className="space-y-2.5">
                <StudioToggle
                  checked={sendLead}
                  label={t("sites.metaCapi.sendLeadToggle")}
                  onChange={setSendLead}
                />
                <StudioToggle
                  checked={sendSchedule}
                  label={t("sites.metaCapi.sendScheduleToggle")}
                  onChange={setSendSchedule}
                />
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              className={primaryBtnClass}
              disabled={saving || migrationRequired}
              onClick={() => void saveConfig()}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              <span>{saving ? t("sites.metaCapi.savingButton") : t("sites.metaCapi.saveButton")}</span>
            </button>
            <button
              type="button"
              className={secondaryBtnClass}
              disabled={!canSendTest}
              onClick={() => void sendTestEvent()}
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden />
              )}
              <span>{testing ? t("sites.metaCapi.sendingTestButton") : t("sites.metaCapi.testButton")}</span>
            </button>
          </div>

          {/* Feedback */}
          {feedback ? (
            <div
              className={
                feedback.kind === "success"
                  ? isDark
                    ? "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
                    : "rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800"
                  : isDark
                    ? "rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                    : "rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800"
              }
            >
              <div className="flex items-start gap-2">
                {feedback.kind === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p className="break-words font-medium">{feedback.line}</p>
                  {feedback.trace ? (
                    <p className="break-all font-mono text-[11px] opacity-85">{feedback.trace}</p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* Recent Events Log */}
          <div className={isDark ? "space-y-2 border-t border-neutral-800/80 pt-3" : "space-y-2.5 border-t border-gray-200 pt-3.5"}>
            <div className="flex items-center justify-between gap-2">
              <span className={isDark ? "text-[11px] font-semibold uppercase tracking-wider text-neutral-400" : "text-xs font-semibold text-gray-700"}>
                <span>{t("sites.metaCapi.eventsTitle")}</span>
              </span>
              <button
                type="button"
                className={
                  isDark
                    ? "inline-flex cursor-pointer items-center gap-1 text-[11px] text-neutral-400 transition hover:text-neutral-100 disabled:opacity-50"
                    : "inline-flex cursor-pointer items-center gap-1 text-xs text-gray-500 transition hover:text-gray-900 disabled:opacity-50"
                }
                disabled={refreshing}
                onClick={() => void loadState(true)}
              >
                <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
                <span>{t("sites.metaCapi.refreshButton")}</span>
              </button>
            </div>

            {events.length === 0 ? (
              <p className={isDark ? "text-[11.5px] text-neutral-500" : "text-xs text-gray-500"}>
                <span>{t("sites.metaCapi.eventsEmpty")}</span>
              </p>
            ) : (
              <ul className="space-y-1.5">
                {events.map((event) => {
                  const chipLabels = formatMatchKeyChipLabels(event.matchKeys);
                  const statusClass =
                    event.status === "sent"
                      ? isDark
                        ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : event.status === "failed"
                        ? isDark
                          ? "border-rose-500/30 bg-rose-500/15 text-rose-300"
                          : "border-rose-200 bg-rose-50 text-rose-700"
                        : isDark
                          ? "border-neutral-700 bg-neutral-800 text-neutral-300"
                          : "border-gray-200 bg-gray-100 text-gray-600";
                  const statusLabel =
                    event.status === "sent"
                      ? t("sites.metaCapi.eventStatusSent")
                      : event.status === "failed"
                        ? t("sites.metaCapi.eventStatusFailed")
                        : t("sites.metaCapi.eventStatusSkipped");

                  return (
                    <li
                      key={event.id}
                      className={
                        isDark
                          ? "space-y-1 rounded-lg border border-neutral-800/90 bg-neutral-900/50 px-2.5 py-2 text-[11px]"
                          : "space-y-1.5 rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 text-xs"
                      }
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={isDark ? "font-semibold text-neutral-100" : "font-semibold text-gray-900"}>
                            {event.eventName}
                          </span>
                          {event.isTest ? (
                            <span
                              className={
                                isDark
                                  ? "rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                                  : "rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                              }
                            >
                              {t("sites.metaCapi.eventTestBadge")}
                            </span>
                          ) : null}
                          <span className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${statusClass}`}>
                            {statusLabel}
                            {event.eventsReceived !== null
                              ? ` · ${t("sites.metaCapi.eventsReceivedShort", { count: String(event.eventsReceived) })}`
                              : ""}
                          </span>
                        </div>
                        <span className={isDark ? "tabular-nums text-[10.5px] text-neutral-500" : "tabular-nums text-[11px] text-gray-500"}>
                          {formatEventTime(event.createdAt, locale)}
                        </span>
                      </div>

                      {chipLabels.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {chipLabels.map((label) => (
                            <span
                              key={label}
                              className={
                                isDark
                                  ? "rounded border border-neutral-800 bg-neutral-950 px-1.5 py-0.5 text-[10px] text-neutral-300"
                                  : "rounded border border-gray-200 bg-[#ffffff] px-1.5 py-0.5 text-[10.5px] text-gray-600"
                              }
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {event.fbtraceId ? (
                        <p className={isDark ? "truncate font-mono text-[10px] text-neutral-500" : "truncate font-mono text-[10.5px] text-gray-500"}>
                          fbtrace_id: {event.fbtraceId}
                        </p>
                      ) : null}
                      {event.errorMessage ? (
                        <p className={isDark ? "break-words text-[10.5px] text-rose-300" : "break-words text-[11px] text-rose-700"}>
                          {event.errorMessage}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
