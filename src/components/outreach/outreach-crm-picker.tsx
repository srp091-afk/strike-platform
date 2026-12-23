"use client";

import { Check, Loader2, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AudienceImportBar,
  DateRangeFilterRow,
  FilterLabel,
  PastCampaignsExclusionControl,
  formatShortDate,
  isoDaysAgo,
  triggerCsvDownload,
  type DatePreset,
} from "@/components/outreach/outreach-audience-shared";
import { fieldClass } from "@/components/outreach/outreach-ui";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { toast } from "@/components/ui/toaster";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  buildAudienceCsv,
  type CrmAudienceItem,
  type CrmAudienceResponse,
  type CrmAudienceStatusFilter,
  type CrmRequireChannel,
  type InternalImportMode,
  type InternalImportResponse,
} from "@/lib/outreach-audience-core";
import { cn } from "@/lib/utils";

type ImportedMapping = { contact: string; website: string; name: string; social: string };

export function OutreachCrmPicker({
  campaignId,
  locked,
  currentTotal,
  onImported,
}: {
  campaignId: string;
  locked: boolean;
  currentTotal: number;
  onImported: (mapping: ImportedMapping) => void;
}) {
  const { dict, locale, intlLocale, t } = useI18n();
  const c = dict.leadsAudience.common;
  const cr = dict.leadsAudience.crm;

  const [pipelineId, setPipelineId] = useState("all");
  const [stageIds, setStageIds] = useState<string[]>([]);
  const [status, setStatus] = useState<CrmAudienceStatusFilter>("all");
  const [source, setSource] = useState("all");
  const [preset, setPreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [addressQuery, setAddressQuery] = useState("");
  const [requireChannel, setRequireChannel] = useState<CrmRequireChannel>("phone");
  const [search, setSearch] = useState("");
  const [excludeEnabled, setExcludeEnabled] = useState(true);
  const [excludeMode, setExcludeMode] = useState<"all" | "selected">("all");
  const [excludeCampaignIds, setExcludeCampaignIds] = useState<string[]>([]);
  const [importMode, setImportMode] = useState<InternalImportMode>(currentTotal > 0 ? "append" : "replace");

  const [response, setResponse] = useState<CrmAudienceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const items = useMemo(() => response?.items ?? [], [response]);
  const pipelines = useMemo(() => response?.pipelines ?? [], [response]);

  const visibleStages = useMemo(() => {
    const selected = pipelineId === "all" ? pipelines : pipelines.filter((p) => p.id === pipelineId);
    return selected.flatMap((p) => p.stages);
  }, [pipelines, pipelineId]);

  const localizeSource = useCallback(
    (raw: string): string => {
      const map = cr.sourceNames as Record<string, string>;
      return map[raw] ?? raw;
    },
    [cr.sourceNames],
  );

  useEffect(() => {
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);

      try {
        const res = await fetch("/api/leads/sources/crm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            currentCampaignId: campaignId,
            pipelineId,
            stageIds,
            status,
            source,
            dateFrom: dateFrom || null,
            dateTo: dateTo || null,
            addressQuery: addressQuery.trim() || null,
            requireChannel,
            search: search.trim() || null,
            excludeAllPastCampaigns: excludeEnabled && excludeMode === "all",
            excludeCampaignIds: excludeEnabled && excludeMode === "selected" ? excludeCampaignIds : [],
          }),
        });
        const payload = (await res.json().catch(() => null)) as (CrmAudienceResponse & { error?: string }) | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !payload) {
          setError(payload?.error ?? c.loadError);
          return;
        }
        setResponse(payload);
        setSelectedKeys(new Set(payload.items.map((item) => item.key)));
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError(caught instanceof Error ? caught.message : c.loadError);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [
    campaignId,
    pipelineId,
    stageIds,
    status,
    source,
    dateFrom,
    dateTo,
    addressQuery,
    requireChannel,
    search,
    excludeEnabled,
    excludeMode,
    excludeCampaignIds,
    reloadNonce,
    c.loadError,
  ]);

  const allSelected = items.length > 0 && selectedKeys.size === items.length;

  const toggleItem = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  function applyPreset(next: "7d" | "30d" | "all") {
    setPreset(next);
    if (next === "7d") {
      setDateFrom(isoDaysAgo(7));
      setDateTo("");
    } else if (next === "30d") {
      setDateFrom(isoDaysAgo(30));
      setDateTo("");
    } else {
      setDateFrom("");
      setDateTo("");
    }
  }

  function resetFilters() {
    setPipelineId("all");
    setStageIds([]);
    setStatus("all");
    setSource("all");
    setPreset("all");
    setDateFrom("");
    setDateTo("");
    setAddressQuery("");
    setRequireChannel("phone");
    setSearch("");
    setExcludeEnabled(true);
    setExcludeMode("all");
    setExcludeCampaignIds([]);
  }

  function handleExportCsv() {
    const selected: CrmAudienceItem[] = items.filter((item) => selectedKeys.has(item.key));
    if (selected.length === 0) return;
    const headers = [
      "Имя",
      "Телефон",
      "Email",
      "Сделка",
      "Этап",
      "Источник",
      "Адрес",
      "Создана",
      "Контекст",
    ];
    const rows = selected.map((item) => [
      item.name,
      item.phone,
      item.email,
      item.dealTitle,
      item.stageName ? localizeDefaultCrmLabel(item.stageName, locale) : "",
      localizeSource(item.source || "manual"),
      item.address,
      formatShortDate(item.createdAt, intlLocale),
      item.contextNote,
    ]);
    const today = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(`crm-audience-${today}.csv`, buildAudienceCsv(headers, rows));
  }

  async function handleImport() {
    const selected: CrmAudienceItem[] = items.filter((item) => selectedKeys.has(item.key));
    if (selected.length === 0 || importing) return;

    setImporting(true);
    try {
      const res = await fetch(`/api/leads/${campaignId}/import-internal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: "crm",
          mode: currentTotal > 0 ? importMode : "replace",
          contacts: selected.map((item) => ({
            name: item.name,
            phone: item.phone,
            email: item.email,
            sourceLabel: `CRM · ${localizeSource(item.source || "manual")}`,
            contextNote: item.contextNote,
          })),
        }),
      });
      const payload = (await res.json().catch(() => null)) as (InternalImportResponse & { error?: string }) | null;
      if (!res.ok || !payload?.ok) {
        toast.error(payload?.error ?? c.importError);
        return;
      }

      if (payload.skippedDuplicates > 0 || payload.skippedLimit > 0) {
        toast.success(
          t("leadsAudience.common.importSuccessWithDetails", {
            imported: payload.imported,
            skipped: payload.skippedDuplicates,
            limit: payload.skippedLimit,
          }),
        );
      } else {
        toast.success(t("leadsAudience.common.importSuccess", { imported: payload.imported }));
      }
      onImported({
        contact: payload.mapping.contact,
        website: payload.mapping.website ?? "",
        name: payload.mapping.name ?? "",
        social: payload.mapping.social ?? "",
      });
    } catch {
      toast.error(c.importError);
    } finally {
      setImporting(false);
    }
  }

  const pipelineOptions = useMemo(
    () => [
      { value: "all", label: cr.allPipelines },
      ...pipelines.map((p) => ({ value: p.id, label: localizeDefaultCrmLabel(p.name, locale) })),
    ],
    [pipelines, cr.allPipelines, locale],
  );

  const sourceOptions = useMemo(
    () => [
      { value: "all", label: cr.allSources },
      ...(response?.sources ?? []).map((key) => ({ value: key, label: localizeSource(key) })),
    ],
    [response?.sources, cr.allSources, localizeSource],
  );

  return (
    <div className="grid gap-4">
      {locked ? (
        <p className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-4 py-2.5 text-xs font-medium text-amber-800">
          {c.lockedNotice}
        </p>
      ) : null}

      <div className="grid gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/50 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <FilterLabel>{cr.pipelineLabel}</FilterLabel>
            <SelectField
              value={pipelineId}
              disabled={locked}
              options={pipelineOptions}
              onChange={(next) => {
                setPipelineId(next);
                setStageIds([]);
              }}
            />
          </div>

          <div>
            <FilterLabel>{cr.sourceLabel}</FilterLabel>
            <SelectField value={source} disabled={locked} options={sourceOptions} onChange={setSource} />
          </div>

          <label className="sm:col-span-2">
            <FilterLabel>{cr.addressLabel}</FilterLabel>
            <input
              type="text"
              className={`${fieldClass} h-11 py-2`}
              value={addressQuery}
              disabled={locked}
              placeholder={cr.addressPlaceholder}
              onChange={(event) => setAddressQuery(event.target.value)}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <FilterLabel>{cr.statusLabel}</FilterLabel>
            <div className="inline-flex flex-wrap gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/80 p-1">
              {(
                [
                  ["all", cr.statusAll],
                  ["open", cr.statusOpen],
                  ["won", cr.statusWon],
                  ["lost", cr.statusLost],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={locked}
                  onClick={() => setStatus(value)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-medium transition-all disabled:opacity-50",
                    status === value
                      ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80"
                      : "text-neutral-600 hover:text-neutral-900",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <FilterLabel>{cr.requireChannelLabel}</FilterLabel>
            <div className="inline-flex flex-wrap gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/80 p-1">
              {(
                [
                  ["phone", cr.requirePhone],
                  ["email", cr.requireEmail],
                  ["any", cr.requireAny],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={locked}
                  onClick={() => setRequireChannel(value)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-medium transition-all disabled:opacity-50",
                    requireChannel === value
                      ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80"
                      : "text-neutral-600 hover:text-neutral-900",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {visibleStages.length > 0 ? (
          <div>
            <FilterLabel>{cr.stagesLabel}</FilterLabel>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={locked}
                onClick={() => setStageIds([])}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-all disabled:opacity-50",
                  stageIds.length === 0
                    ? "border-strike/45 bg-rose-50 text-[#a30128]"
                    : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:text-neutral-900",
                )}
              >
                {cr.allStages}
              </button>
              {visibleStages.map((stage) => {
                const active = stageIds.includes(stage.id);
                return (
                  <button
                    key={stage.id}
                    type="button"
                    disabled={locked}
                    onClick={() =>
                      setStageIds((prev) =>
                        prev.includes(stage.id) ? prev.filter((id) => id !== stage.id) : [...prev, stage.id],
                      )
                    }
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all disabled:opacity-50",
                      active
                        ? "border-strike/45 bg-rose-50 text-[#a30128]"
                        : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:text-neutral-900",
                    )}
                  >
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: stage.color || "#71717a" }}
                      aria-hidden="true"
                    />
                    <span>{localizeDefaultCrmLabel(stage.name, locale)}</span>
                    {active ? <Check className="size-3 text-strike" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <DateRangeFilterRow
          preset={preset}
          dateFrom={dateFrom}
          dateTo={dateTo}
          disabled={locked}
          onPreset={applyPreset}
          onDateFrom={(value) => {
            setPreset("custom");
            setDateFrom(value);
          }}
          onDateTo={(value) => {
            setPreset("custom");
            setDateTo(value);
          }}
          trailing={
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
              <input
                type="search"
                className={`${fieldClass} h-9 pl-9 pr-3 text-xs`}
                value={search}
                disabled={locked}
                placeholder={c.searchPlaceholder}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          }
        />

        <PastCampaignsExclusionControl
          enabled={excludeEnabled}
          mode={excludeMode}
          selectedIds={excludeCampaignIds}
          pastCampaigns={response?.pastCampaigns ?? []}
          excludedCount={response?.excludedCount ?? 0}
          disabled={locked}
          onToggle={setExcludeEnabled}
          onModeChange={setExcludeMode}
          onToggleCampaign={(id) =>
            setExcludeCampaignIds((prev) =>
              prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
            )
          }
        />
      </div>

      <AudienceImportBar
        total={items.length}
        selectedCount={selectedKeys.size}
        currentTotal={currentTotal}
        mode={importMode}
        importing={importing}
        disabled={locked || loading}
        onSelectAll={() => setSelectedKeys(new Set(items.map((item) => item.key)))}
        onClearSelection={() => setSelectedKeys(new Set())}
        onModeChange={setImportMode}
        onResetFilters={resetFilters}
        onExportCsv={handleExportCsv}
        onImport={() => void handleImport()}
      />

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setReloadNonce((n) => n + 1)}>
            <RefreshCw className="size-3.5" />
            {c.retry}
          </Button>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-neutral-200/80 bg-[#ffffff]">
        <div className="flex items-center justify-between border-b border-neutral-200/80 bg-neutral-50/80 px-4 py-2.5 text-xs text-neutral-600">
          <span className="font-medium tabular-nums">
            {loading ? c.loading : t("leadsAudience.common.foundCount", { count: response?.total ?? 0 })}
          </span>
          {loading ? <Loader2 className="size-3.5 animate-spin text-strike" aria-hidden="true" /> : null}
        </div>

        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-neutral-500">
            <Loader2 className="size-4 animate-spin text-strike" />
            <span>{c.loading}</span>
          </div>
        ) : items.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-neutral-500">{cr.empty}</p>
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-neutral-200/80 bg-neutral-50/95 text-[11px] font-semibold uppercase tracking-[0.05em] text-neutral-500 backdrop-blur-sm">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      disabled={locked}
                      onChange={(event) =>
                        setSelectedKeys(event.target.checked ? new Set(items.map((item) => item.key)) : new Set())
                      }
                      className="size-4 rounded border-neutral-300 accent-strike"
                      aria-label={c.selectAll}
                    />
                  </th>
                  <th className="px-3 py-2.5">{cr.colContact}</th>
                  <th className="px-3 py-2.5">{cr.colDeal}</th>
                  <th className="px-3 py-2.5">{cr.colSource}</th>
                  <th className="px-3 py-2.5">{cr.colAddress}</th>
                  <th className="px-3 py-2.5">{cr.colCreated}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {items.map((item) => {
                  const checked = selectedKeys.has(item.key);
                  return (
                    <tr
                      key={item.key}
                      onClick={() => !locked && toggleItem(item.key)}
                      className={cn(
                        "cursor-pointer transition-colors hover:bg-neutral-50/80",
                        checked && "bg-rose-50/30",
                      )}
                    >
                      <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={() => toggleItem(item.key)}
                          className="size-4 rounded border-neutral-300 accent-strike"
                        />
                      </td>
                      <td className="max-w-[210px] px-3 py-2.5">
                        <p className="truncate font-medium text-neutral-900">{item.name || "—"}</p>
                        <p className="truncate tabular-nums text-neutral-500">
                          {[item.phone, item.email].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <p className="truncate font-medium text-neutral-800">{item.dealTitle || "—"}</p>
                        {item.stageName ? (
                          <span className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-neutral-200/80 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700">
                            <span
                              className="size-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: item.stageColor || "#71717a" }}
                              aria-hidden="true"
                            />
                            {localizeDefaultCrmLabel(item.stageName, locale)}
                          </span>
                        ) : null}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-2.5 text-neutral-600">
                        {localizeSource(item.source || "manual")}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2.5 text-neutral-600" title={item.address}>
                        {item.address || cr.noAddress}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-neutral-500">
                        {formatShortDate(item.createdAt, intlLocale)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
