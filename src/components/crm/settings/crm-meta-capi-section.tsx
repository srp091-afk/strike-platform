"use client";

import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { CrmPipeline } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  META_CRM_CURRENCIES,
  META_CRM_EVENT_PRESETS,
  type CrmMetaCapiClientSummary,
  type CrmMetaStageMapping,
  type MetaCapiLogRow,
} from "@/lib/meta/constants";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";

type SitePixelOption = {
  landingId: string;
  title: string;
  pixelId: string;
};

type CrmMetaCapiGetResponse = {
  migrationRequired?: boolean;
  canManageSettings?: boolean;
  config?: CrmMetaCapiClientSummary;
  pipelines?: CrmPipeline[];
  sitePixels?: SitePixelOption[];
  events?: MetaCapiLogRow[];
  error?: string;
};

type CrmMetaCapiTestResponse = {
  ok?: boolean;
  httpStatus?: number | null;
  eventsReceived?: number | null;
  fbtraceId?: string | null;
  matchKeys?: string[];
  errorMessage?: string | null;
  eventId?: string;
};

const CUSTOM_EVENT_VALUE = "__custom__";

const EMPTY_SUMMARY: CrmMetaCapiClientSummary = {
  enabled: false,
  pixelId: "",
  hasToken: false,
  tokenLast4: null,
  testEventCode: "",
  defaultCurrency: "EUR",
  stageMappings: [],
};

function formatEventTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(
      locale === "en" ? "en-GB" : locale === "sk" ? "sk-SK" : "ru-RU",
      {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      },
    ).format(date);
  } catch {
    return iso.slice(11, 19);
  }
}

function makeRuleId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rule_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function CrmMetaCapiSection({ canManageSettings }: { canManageSettings: boolean }) {
  const { locale, t } = useI18n();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [summary, setSummary] = useState<CrmMetaCapiClientSummary>(EMPTY_SUMMARY);
  const [pipelines, setPipelines] = useState<CrmPipeline[]>([]);
  const [sitePixels, setSitePixels] = useState<SitePixelOption[]>([]);
  const [events, setEvents] = useState<MetaCapiLogRow[]>([]);

  const [enabled, setEnabled] = useState(false);
  const [pixelId, setPixelId] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [editingToken, setEditingToken] = useState(true);
  const [defaultCurrency, setDefaultCurrency] = useState("EUR");
  const [testEventCode, setTestEventCode] = useState("");
  const [stageMappings, setStageMappings] = useState<CrmMetaStageMapping[]>([]);
  const [customEventRows, setCustomEventRows] = useState<Record<string, boolean>>({});

  const [testEventName, setTestEventName] = useState<"QualifiedLead" | "Purchase">("QualifiedLead");
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    line: string;
    trace?: string | null;
  } | null>(null);

  const applyLoadedData = useCallback((data: CrmMetaCapiGetResponse, isRefresh: boolean) => {
    setMigrationRequired(Boolean(data.migrationRequired));
    const nextPipelines = Array.isArray(data.pipelines) ? data.pipelines : [];
    setPipelines(nextPipelines);
    setSitePixels(Array.isArray(data.sitePixels) ? data.sitePixels : []);
    setEvents(Array.isArray(data.events) ? data.events : []);
    const nextSummary = data.config ?? EMPTY_SUMMARY;
    setSummary(nextSummary);

    if (!isRefresh) {
      setEnabled(nextSummary.enabled);
      setPixelId(nextSummary.pixelId);
      setDefaultCurrency(nextSummary.defaultCurrency || "EUR");
      setTestEventCode(nextSummary.testEventCode || "");
      setStageMappings(nextSummary.stageMappings ?? []);
      setEditingToken(!nextSummary.hasToken);
      const customFlags: Record<string, boolean> = {};
      for (const mapping of nextSummary.stageMappings ?? []) {
        if (!(META_CRM_EVENT_PRESETS as readonly string[]).includes(mapping.eventName)) {
          customFlags[mapping.id] = true;
        }
      }
      setCustomEventRows(customFlags);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/crm/integrations/meta-capi", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as CrmMetaCapiGetResponse | null;
        if (cancelled) return;
        if (!response.ok || !data) {
          setLoadError(data?.error || t("crm.integrations.metaCapi.loadError"));
          return;
        }
        setLoadError(null);
        applyLoadedData(data, false);
      })
      .catch(() => {
        if (!cancelled) setLoadError(t("crm.integrations.metaCapi.loadError"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyLoadedData, t]);

  const refreshEvents = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/crm/integrations/meta-capi", { cache: "no-store" });
      const data = (await response.json().catch(() => null)) as CrmMetaCapiGetResponse | null;
      if (response.ok && data) {
        applyLoadedData(data, true);
      }
    } catch {
      // ignore transient refresh failure
    } finally {
      setRefreshing(false);
    }
  }, [applyLoadedData]);

  const cleanPixelId = sanitizeMetaPixelId(pixelId);
  const pixelInvalid = pixelId.trim().length > 0 && !cleanPixelId;
  const activeTestCode = testEventCode.trim() || summary.testEventCode.trim();
  const hasTokenOrDraft = summary.hasToken || tokenInput.trim().length > 0;
  const canEdit = canManageSettings && !migrationRequired;

  const statusMeta = useMemo(() => {
    if (enabled && summary.hasToken && cleanPixelId && activeTestCode) {
      return {
        label: t("crm.integrations.metaCapi.statusTestMode"),
        className: "border-amber-200 bg-amber-50 text-amber-800",
      };
    }
    if (enabled && summary.hasToken && cleanPixelId) {
      return {
        label: t("crm.integrations.metaCapi.statusActive"),
        className: "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    }
    return {
      label: t("crm.integrations.metaCapi.statusDisabled"),
      className: "border-gray-200 bg-gray-100 text-gray-600",
    };
  }, [activeTestCode, cleanPixelId, enabled, summary.hasToken, t]);

  const uniqueSitePixels = useMemo(() => {
    const seen = new Set<string>();
    const list: SitePixelOption[] = [];
    for (const item of sitePixels) {
      if (seen.has(item.pixelId)) continue;
      seen.add(item.pixelId);
      list.push(item);
    }
    return list;
  }, [sitePixels]);

  function addMappingRule() {
    const defaultPipeline = pipelines.find((p) => p.isDefault) ?? pipelines[0];
    if (!defaultPipeline) return;
    const defaultStage =
      defaultPipeline.stages.find((s) => s.stageType === "active") ?? defaultPipeline.stages[0];
    if (!defaultStage) return;

    const newRule: CrmMetaStageMapping = {
      id: makeRuleId(),
      pipelineId: defaultPipeline.id,
      stageId: defaultStage.id,
      eventName: "QualifiedLead",
      includeDealValue: false,
      enabled: true,
    };
    setStageMappings((prev) => [...prev, newRule]);
  }

  function updateRule(ruleId: string, patch: Partial<CrmMetaStageMapping>) {
    setStageMappings((prev) =>
      prev.map((rule) => (rule.id === ruleId ? { ...rule, ...patch } : rule)),
    );
  }

  function removeRule(ruleId: string) {
    setStageMappings((prev) => prev.filter((rule) => rule.id !== ruleId));
    setCustomEventRows((prev) => {
      if (!(ruleId in prev)) return prev;
      const next = { ...prev };
      delete next[ruleId];
      return next;
    });
  }

  function formatMatchKeyChipLabels(keys: string[]): string[] {
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
      if (key === "ip" || key === "ua") {
        if (!seen.has("ipUa")) {
          seen.add("ipUa");
          labels.push(t("crm.integrations.metaCapi.matchKeys.ipUa"));
        }
        continue;
      }
      if (key === "em" && !seen.has("em")) {
        seen.add("em");
        labels.push(t("crm.integrations.metaCapi.matchKeys.em"));
      } else if (key === "ph" && !seen.has("ph")) {
        seen.add("ph");
        labels.push(t("crm.integrations.metaCapi.matchKeys.ph"));
      } else if (key === "fn" && !seen.has("fn")) {
        seen.add("fn");
        labels.push(t("crm.integrations.metaCapi.matchKeys.fn"));
      } else if (key === "ln" && !seen.has("ln")) {
        seen.add("ln");
        labels.push(t("crm.integrations.metaCapi.matchKeys.ln"));
      } else if (key === "fbp" && !seen.has("fbp")) {
        seen.add("fbp");
        labels.push(t("crm.integrations.metaCapi.matchKeys.fbp"));
      } else if (key === "fbc" && !seen.has("fbc")) {
        seen.add("fbc");
        labels.push(t("crm.integrations.metaCapi.matchKeys.fbc"));
      } else if (key === "external_id" && !seen.has("externalId")) {
        seen.add("externalId");
        labels.push(t("crm.integrations.metaCapi.matchKeys.externalId"));
      }
    }
    return labels;
  }

  async function saveConfig(override?: { clearToken?: boolean; clearTestCode?: boolean }) {
    if (!canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        enabled,
        pixelId,
        defaultCurrency,
        testEventCode: override?.clearTestCode ? "" : testEventCode,
        stageMappings,
      };
      if (override?.clearToken) {
        payload.clearToken = true;
      } else if (tokenInput.trim()) {
        payload.accessToken = tokenInput.trim();
      }

      const response = await fetch("/api/crm/integrations/meta-capi", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        migrationRequired?: boolean;
        config?: CrmMetaCapiClientSummary;
      } | null;

      if (!response.ok || !data?.ok || !data.config) {
        if (data?.migrationRequired) setMigrationRequired(true);
        setFeedback({
          kind: "error",
          line: data?.error || t("crm.integrations.metaCapi.saveError"),
        });
        return;
      }

      setMigrationRequired(false);
      setSummary(data.config);
      setEnabled(data.config.enabled);
      setPixelId(data.config.pixelId);
      setDefaultCurrency(data.config.defaultCurrency);
      setTestEventCode(data.config.testEventCode);
      setStageMappings(data.config.stageMappings);
      setTokenInput("");
      setEditingToken(!data.config.hasToken);
      setFeedback({
        kind: "success",
        line: t("crm.integrations.metaCapi.saveSuccess"),
      });
    } catch {
      setFeedback({
        kind: "error",
        line: t("crm.integrations.metaCapi.saveError"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function sendTestEvent() {
    if (!canEdit) return;
    setTesting(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/crm/integrations/meta-capi/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pixelId: pixelId.trim() || undefined,
          accessToken: tokenInput.trim() || undefined,
          testEventCode: testEventCode.trim(),
          eventName: testEventName,
          includeDealValue: testEventName === "Purchase",
          dealValue: testEventName === "Purchase" ? 100 : undefined,
          dealCurrency: defaultCurrency,
        }),
      });
      const data = (await response.json().catch(() => null)) as CrmMetaCapiTestResponse | null;
      if (data?.ok) {
        setFeedback({
          kind: "success",
          line: t("crm.integrations.metaCapi.testSuccess", {
            status: String(data.httpStatus ?? 200),
            count: String(data.eventsReceived ?? 1),
          }),
          trace: data.fbtraceId
            ? t("crm.integrations.metaCapi.testSuccessTrace", { trace: data.fbtraceId })
            : null,
        });
      } else {
        setFeedback({
          kind: "error",
          line: data?.errorMessage || t("crm.integrations.metaCapi.testErrorFallback"),
          trace: data?.fbtraceId
            ? t("crm.integrations.metaCapi.testSuccessTrace", { trace: data.fbtraceId })
            : null,
        });
      }
      await refreshEvents();
    } catch {
      setFeedback({
        kind: "error",
        line: t("crm.integrations.metaCapi.testErrorFallback"),
      });
    } finally {
      setTesting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        <span>{t("crm.loading")}</span>
      </div>
    );
  }

  const inputClass =
    "h-9 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13px] text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:opacity-60";

  return (
    <div className="space-y-4">
      {/* Header card */}
      <div className="space-y-4 rounded-xl border border-gray-200 bg-[#ffffff] p-4 text-gray-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
              <h3 className="text-[14px] font-semibold text-gray-900">
                <span>{t("crm.integrations.metaCapi.title")}</span>
              </h3>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.className}`}
              >
                <span>{statusMeta.label}</span>
              </span>
            </div>
            <p className="mt-1 text-[12.5px] leading-5 text-gray-500">
              <span>{t("crm.integrations.metaCapi.subtitle")}</span>
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={t("crm.integrations.metaCapi.enableToggle")}
            disabled={!canEdit}
            onClick={() => setEnabled((prev) => !prev)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              enabled ? "bg-emerald-600" : "bg-gray-300"
            }`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none block h-4 w-4 rounded-full bg-[#ffffff] shadow-xs transition-transform ${
                enabled ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        {loadError ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <span>{loadError}</span>
          </p>
        ) : null}

        {migrationRequired ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
            <span>{t("crm.integrations.metaCapi.migrationNotice")}</span>
          </div>
        ) : null}

        {!canManageSettings ? (
          <p className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
            <span>{t("crm.integrations.metaCapi.readOnlyNotice")}</span>
          </p>
        ) : null}

        {/* Connection fields */}
        <div className="grid gap-4 border-t border-gray-100 pt-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-gray-700">
                {t("crm.integrations.metaCapi.pixelIdLabel")}
              </span>
              <input
                className={`${inputClass} font-mono`}
                value={pixelId}
                placeholder={t("crm.integrations.metaCapi.pixelIdPlaceholder")}
                disabled={!canEdit}
                onChange={(event) => setPixelId(event.target.value)}
              />
            </label>
            {pixelInvalid ? (
              <p className="text-[11.5px] text-rose-700">
                <span>{t("crm.integrations.metaCapi.pixelInvalid")}</span>
              </p>
            ) : null}
            {uniqueSitePixels.length > 0 && canEdit ? (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-gray-500">
                  {t("crm.integrations.metaCapi.useSitePixelPrefix")}
                </span>
                {uniqueSitePixels.map((item) => (
                  <button
                    key={item.pixelId}
                    type="button"
                    onClick={() => setPixelId(item.pixelId)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-700 transition hover:border-gray-300 hover:bg-gray-100"
                  >
                    <span className="max-w-[140px] truncate font-medium">{item.title}</span>
                    <span className="font-mono text-[10px] text-gray-500">{item.pixelId}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-gray-700">
              {t("crm.integrations.metaCapi.defaultCurrencyLabel")}
            </span>
            <select
              className={inputClass}
              value={defaultCurrency}
              disabled={!canEdit}
              onChange={(event) => setDefaultCurrency(event.target.value)}
            >
              {META_CRM_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Access Token */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-gray-700">
            {t("crm.integrations.metaCapi.accessTokenLabel")}
          </span>
          {summary.hasToken && !editingToken ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-emerald-700">
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>
                  {t("crm.integrations.metaCapi.tokenSaved", {
                    last4: summary.tokenLast4 || "••••",
                  })}
                </span>
              </span>
              {canEdit ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setTokenInput("");
                      setEditingToken(true);
                    }}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-900 transition hover:bg-gray-50 disabled:opacity-50"
                  >
                    <span>{t("crm.integrations.metaCapi.replaceToken")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveConfig({ clearToken: true })}
                    className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    <span>{t("crm.integrations.metaCapi.deleteToken")}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                className={`${inputClass} font-mono`}
                value={tokenInput}
                placeholder={t("crm.integrations.metaCapi.accessTokenPlaceholder")}
                disabled={!canEdit}
                onChange={(event) => setTokenInput(event.target.value)}
              />
              {summary.hasToken && canEdit ? (
                <button
                  type="button"
                  onClick={() => {
                    setTokenInput("");
                    setEditingToken(false);
                  }}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-900 hover:bg-gray-50"
                >
                  <span>{t("crm.integrations.metaCapi.cancelReplace")}</span>
                </button>
              ) : null}
            </div>
          )}
          <p className="text-[11.5px] leading-4 text-gray-500">
            <span>{t("crm.integrations.metaCapi.accessTokenHint")}</span>
          </p>
        </div>

        {/* Test Event Code + prominent live-mode guard */}
        <div className="space-y-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-gray-700">
              <span>{t("crm.integrations.metaCapi.testEventCodeLabel")}</span>{" "}
              <span className="font-normal text-gray-400">
                ({t("crm.integrations.metaCapi.testEventCodeOptional")})
              </span>
            </span>
            <input
              className={`${inputClass} font-mono sm:max-w-xs`}
              value={testEventCode}
              placeholder={t("crm.integrations.metaCapi.testEventCodePlaceholder")}
              disabled={!canEdit}
              onChange={(event) => setTestEventCode(event.target.value)}
            />
          </label>
          <p className="text-[11.5px] leading-4 text-gray-500">
            <span>{t("crm.integrations.metaCapi.testEventCodeHint")}</span>
          </p>
          {activeTestCode ? (
            <div className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs leading-5 text-amber-950">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                <span>{t("crm.integrations.metaCapi.testEventCodeWarning")}</span>
              </div>
              {canEdit ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (summary.testEventCode.trim()) {
                      void saveConfig({ clearTestCode: true });
                    } else {
                      setTestEventCode("");
                    }
                  }}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-amber-300 bg-[#ffffff] px-3 text-[11.5px] font-semibold text-amber-950 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{t("crm.integrations.metaCapi.clearTestCodeButton")}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Stage Mappings card */}
      <div className="space-y-3.5 rounded-xl border border-gray-200 bg-[#ffffff] p-4 text-gray-900">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-[13.5px] font-semibold text-gray-900">
              <span>{t("crm.integrations.metaCapi.mappingsTitle")}</span>
            </h4>
            <p className="mt-0.5 text-[12px] leading-5 text-gray-500">
              <span>{t("crm.integrations.metaCapi.mappingsSubtitle")}</span>
            </p>
          </div>
          {canEdit && pipelines.length > 0 ? (
            <button
              type="button"
              onClick={addMappingRule}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-900 transition hover:bg-gray-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span>{t("crm.integrations.metaCapi.addRule")}</span>
            </button>
          ) : null}
        </div>

        {stageMappings.length === 0 ? (
          <p className="rounded-xl border border-dashed border-gray-200 px-4 py-5 text-center text-xs text-gray-500">
            <span>{t("crm.integrations.metaCapi.emptyMappings")}</span>
          </p>
        ) : (
          <div className="space-y-2.5">
            {stageMappings.map((rule) => {
              const pipe = pipelines.find((p) => p.id === rule.pipelineId) ?? pipelines[0] ?? null;
              const stages = pipe?.stages ?? [];
              const isPreset = (META_CRM_EVENT_PRESETS as readonly string[]).includes(rule.eventName);
              const showCustomInput = Boolean(customEventRows[rule.id]) || !isPreset;

              return (
                <div
                  key={rule.id}
                  className="space-y-2.5 rounded-xl border border-gray-200 bg-gray-50/60 p-3"
                >
                  <div className="grid gap-2.5 md:grid-cols-[1fr_1fr_1fr_auto]">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-gray-500">
                        {t("crm.integrations.metaCapi.colPipeline")}
                      </span>
                      <select
                        className={inputClass}
                        value={rule.pipelineId}
                        disabled={!canEdit}
                        onChange={(event) => {
                          const nextPipeId = event.target.value;
                          const nextPipe = pipelines.find((p) => p.id === nextPipeId);
                          const nextStage =
                            nextPipe?.stages.find((s) => s.stageType === "active") ??
                            nextPipe?.stages[0];
                          updateRule(rule.id, {
                            pipelineId: nextPipeId,
                            stageId: nextStage?.id ?? "",
                          });
                        }}
                      >
                        {pipelines.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-gray-500">
                        {t("crm.integrations.metaCapi.colStage")}
                      </span>
                      <select
                        className={inputClass}
                        value={rule.stageId}
                        disabled={!canEdit}
                        onChange={(event) => updateRule(rule.id, { stageId: event.target.value })}
                      >
                        {stages.map((stage) => {
                          const suffix =
                            stage.stageType === "won"
                              ? ` (${t("crm.integrations.metaCapi.stageWonBadge")})`
                              : stage.stageType === "lost"
                                ? ` (${t("crm.integrations.metaCapi.stageLostBadge")})`
                                : "";
                          return (
                            <option key={stage.id} value={stage.id}>
                              {stage.name}
                              {suffix}
                            </option>
                          );
                        })}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-gray-500">
                        {t("crm.integrations.metaCapi.colEvent")}
                      </span>
                      <select
                        className={inputClass}
                        value={showCustomInput ? CUSTOM_EVENT_VALUE : rule.eventName}
                        disabled={!canEdit}
                        onChange={(event) => {
                          const val = event.target.value;
                          if (val === CUSTOM_EVENT_VALUE) {
                            setCustomEventRows((prev) => ({ ...prev, [rule.id]: true }));
                            return;
                          }
                          setCustomEventRows((prev) => ({ ...prev, [rule.id]: false }));
                          updateRule(rule.id, {
                            eventName: val,
                            ...(val === "Purchase" ? { includeDealValue: true } : {}),
                          });
                        }}
                      >
                        {META_CRM_EVENT_PRESETS.map((preset) => (
                          <option key={preset} value={preset}>
                            {preset}
                          </option>
                        ))}
                        <option value={CUSTOM_EVENT_VALUE}>
                          {t("crm.integrations.metaCapi.customEventOption")}
                        </option>
                      </select>
                    </label>

                    <div className="flex items-end justify-end gap-2 pb-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={t("crm.integrations.metaCapi.ruleActiveAria")}
                        disabled={!canEdit}
                        onClick={() => updateRule(rule.id, { enabled: !rule.enabled })}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors disabled:opacity-50 ${
                          rule.enabled ? "bg-emerald-600" : "bg-gray-300"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none block h-4 w-4 rounded-full bg-[#ffffff] shadow-xs transition-transform ${
                            rule.enabled ? "translate-x-4" : "translate-x-0.5"
                          }`}
                        />
                      </button>

                      {canEdit ? (
                        <button
                          type="button"
                          aria-label={t("crm.integrations.metaCapi.deleteRule")}
                          onClick={() => removeRule(rule.id)}
                          className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-gray-400 transition hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {showCustomInput ? (
                      <input
                        className="h-8 w-56 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 font-mono text-xs text-gray-900 outline-none placeholder:text-gray-400 focus:border-neutral-400 disabled:opacity-60"
                        value={rule.eventName}
                        placeholder={t("crm.integrations.metaCapi.customEventPlaceholder")}
                        disabled={!canEdit}
                        onChange={(event) => updateRule(rule.id, { eventName: event.target.value })}
                      />
                    ) : null}

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-gray-700">
                      <input
                        type="checkbox"
                        checked={rule.includeDealValue}
                        disabled={!canEdit}
                        onChange={(event) =>
                          updateRule(rule.id, { includeDealValue: event.target.checked })
                        }
                        className="h-4 w-4 rounded border-gray-300 text-neutral-900 focus:ring-neutral-900/20"
                      />
                      <span>{t("crm.integrations.metaCapi.includeDealValue")}</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Save & Test controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3.5">
          <button
            type="button"
            disabled={!canEdit || saving}
            onClick={() => void saveConfig()}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#cf0234] px-4 text-xs font-semibold text-[#ffffff] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            <span>
              {saving
                ? t("crm.integrations.metaCapi.savingButton")
                : t("crm.integrations.metaCapi.saveButton")}
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("crm.integrations.metaCapi.testEventSelectLabel")}
              value={testEventName}
              disabled={!canEdit || testing}
              onChange={(event) =>
                setTestEventName(
                  event.target.value === "Purchase" ? "Purchase" : "QualifiedLead",
                )
              }
              className="h-9 rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-xs text-gray-900 outline-none disabled:opacity-50"
            >
              <option value="QualifiedLead">
                {t("crm.integrations.metaCapi.testQualifiedLeadOption")}
              </option>
              <option value="Purchase">
                {t("crm.integrations.metaCapi.testPurchaseOption", {
                  currency: defaultCurrency,
                })}
              </option>
            </select>
            <button
              type="button"
              disabled={!canEdit || !cleanPixelId || !hasTokenOrDraft || testing}
              onClick={() => void sendTestEvent()}
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-[#ffffff] px-3.5 text-xs font-medium text-gray-900 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden />
              )}
              <span>
                {testing
                  ? t("crm.integrations.metaCapi.sendingTestButton")
                  : t("crm.integrations.metaCapi.testButton")}
              </span>
            </button>
          </div>
        </div>

        {feedback ? (
          <div
            className={
              feedback.kind === "success"
                ? "rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800"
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
      </div>

      {/* Recent CRM events log */}
      <div className="space-y-3 rounded-xl border border-gray-200 bg-[#ffffff] p-4 text-gray-900">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[13px] font-semibold text-gray-900">
            <span>{t("crm.integrations.metaCapi.eventsTitle")}</span>
          </h4>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshEvents()}
            className="inline-flex cursor-pointer items-center gap-1 text-xs text-gray-500 transition hover:text-gray-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
            <span>{t("crm.integrations.metaCapi.refreshButton")}</span>
          </button>
        </div>

        {events.length === 0 ? (
          <p className="text-xs text-gray-500">
            <span>{t("crm.integrations.metaCapi.eventsEmpty")}</span>
          </p>
        ) : (
          <ul className="space-y-2">
            {events.map((event) => {
              const chipLabels = formatMatchKeyChipLabels(event.matchKeys);
              const statusClass =
                event.status === "sent"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : event.status === "failed"
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-gray-200 bg-gray-100 text-gray-600";
              const statusLabel =
                event.status === "sent"
                  ? t("crm.integrations.metaCapi.eventStatusSent")
                  : event.status === "failed"
                    ? t("crm.integrations.metaCapi.eventStatusFailed")
                    : t("crm.integrations.metaCapi.eventStatusSkipped");
              const displayError =
                event.errorMessage === "no_match_identifiers"
                  ? t("crm.integrations.metaCapi.noMatchIdentifiersReason")
                  : event.errorMessage;

              return (
                <li
                  key={event.id}
                  className="space-y-1.5 rounded-xl border border-gray-200 bg-gray-50/60 px-3 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-gray-900">{event.eventName}</span>
                      {event.isTest ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          {t("crm.integrations.metaCapi.eventTestBadge")}
                        </span>
                      ) : null}
                      {event.dealValue !== null &&
                      event.dealValue !== undefined &&
                      event.dealCurrency ? (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-emerald-800">
                          {event.dealValue} {event.dealCurrency}
                        </span>
                      ) : null}
                      <span
                        className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${statusClass}`}
                      >
                        {statusLabel}
                        {event.eventsReceived !== null
                          ? ` · ${t("crm.integrations.metaCapi.eventsReceivedShort", { count: String(event.eventsReceived) })}`
                          : ""}
                      </span>
                    </div>
                    <span className="tabular-nums text-[11px] text-gray-500">
                      {formatEventTime(event.createdAt, locale)}
                    </span>
                  </div>

                  {event.dealTitle || event.stageName ? (
                    <p className="truncate text-[11.5px] text-gray-600">
                      {[event.dealTitle, event.stageName].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}

                  {chipLabels.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {chipLabels.map((label) => (
                        <span
                          key={label}
                          className="rounded border border-gray-200 bg-[#ffffff] px-1.5 py-0.5 text-[10.5px] text-gray-600"
                        >
                          {label}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {event.fbtraceId ? (
                    <p className="truncate font-mono text-[10.5px] text-gray-500">
                      fbtrace_id: {event.fbtraceId}
                    </p>
                  ) : null}
                  {displayError ? (
                    <p className="break-words text-[11px] text-rose-700">{displayError}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
