"use client";

import { ArrowDownLeft, ArrowUpRight, Loader2, RefreshCw, Search } from "lucide-react";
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
import { useI18n } from "@/lib/i18n/locale-provider";
import { channelLabel } from "@/lib/integration-catalog";
import {
  buildAudienceCsv,
  type ChatAudienceItem,
  type ChatAudienceResponse,
  type ChatDateField,
  type ChatInitiatorFilter,
  type InternalImportMode,
  type InternalImportResponse,
} from "@/lib/outreach-audience-core";
import { cn } from "@/lib/utils";

type ImportedMapping = { contact: string; website: string; name: string; social: string };

export function OutreachChatsPicker({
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
  const { dict, intlLocale, t } = useI18n();
  const c = dict.leadsAudience.common;
  const ch = dict.leadsAudience.chats;

  const [initiator, setInitiator] = useState<ChatInitiatorFilter>("inbound");
  const [agentId, setAgentId] = useState("all");
  const [channel, setChannel] = useState("all");
  const [dateField, setDateField] = useState<ChatDateField>("firstMessageAt");
  const [preset, setPreset] = useState<DatePreset>("30d");
  const [dateFrom, setDateFrom] = useState(() => isoDaysAgo(30));
  const [dateTo, setDateTo] = useState("");
  const [inactiveDays, setInactiveDays] = useState("");
  const [search, setSearch] = useState("");
  const [excludeEnabled, setExcludeEnabled] = useState(true);
  const [excludeMode, setExcludeMode] = useState<"all" | "selected">("all");
  const [excludeCampaignIds, setExcludeCampaignIds] = useState<string[]>([]);
  const [importMode, setImportMode] = useState<InternalImportMode>(currentTotal > 0 ? "append" : "replace");

  const [response, setResponse] = useState<ChatAudienceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const items = useMemo(() => response?.items ?? [], [response]);

  useEffect(() => {
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);

      try {
        const res = await fetch("/api/leads/sources/chats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            currentCampaignId: campaignId,
            initiator,
            agentId,
            channel,
            dateField,
            dateFrom: dateFrom || null,
            dateTo: dateTo || null,
            inactiveDays: inactiveDays.trim() ? Number(inactiveDays) : null,
            search: search.trim() || null,
            excludeAllPastCampaigns: excludeEnabled && excludeMode === "all",
            excludeCampaignIds: excludeEnabled && excludeMode === "selected" ? excludeCampaignIds : [],
          }),
        });
        const payload = (await res.json().catch(() => null)) as (ChatAudienceResponse & { error?: string }) | null;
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
    initiator,
    agentId,
    channel,
    dateField,
    dateFrom,
    dateTo,
    inactiveDays,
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
    setInitiator("inbound");
    setAgentId("all");
    setChannel("all");
    setDateField("firstMessageAt");
    setPreset("30d");
    setDateFrom(isoDaysAgo(30));
    setDateTo("");
    setInactiveDays("");
    setSearch("");
    setExcludeEnabled(true);
    setExcludeMode("all");
    setExcludeCampaignIds([]);
  }

  function handleExportCsv() {
    const selected: ChatAudienceItem[] = items.filter((item) => selectedKeys.has(item.key));
    if (selected.length === 0) return;
    const headers = [
      "Имя",
      "Телефон",
      "Email",
      "Канал",
      "Агент",
      "Инициатор",
      "Первое сообщение",
      "Последняя активность",
      "Последнее сообщение",
      "Контекст",
    ];
    const rows = selected.map((item) => [
      item.name || ch.noName,
      item.phone,
      item.email,
      channelLabel(item.channel),
      item.agentName,
      item.initiator === "inbound" ? ch.badgeInbound : ch.badgeOutbound,
      formatShortDate(item.firstMessageAt, intlLocale),
      formatShortDate(item.lastMessageAt, intlLocale),
      item.lastMessagePreview,
      item.contextNote,
    ]);
    const today = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(`chats-audience-${today}.csv`, buildAudienceCsv(headers, rows));
  }

  async function handleImport() {
    const selected: ChatAudienceItem[] = items.filter((item) => selectedKeys.has(item.key));
    if (selected.length === 0 || importing) return;

    setImporting(true);
    try {
      const res = await fetch(`/api/leads/${campaignId}/import-internal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: "chats",
          mode: currentTotal > 0 ? importMode : "replace",
          contacts: selected.map((item) => ({
            name: item.name,
            phone: item.phone,
            email: item.email,
            handle: item.handle,
            sourceLabel: `Чат · ${channelLabel(item.channel)}`,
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

  const agentOptions = useMemo(
    () => [
      { value: "all", label: ch.allAgents },
      ...(response?.agents ?? []).map((agent) => ({ value: agent.id, label: agent.name })),
    ],
    [response?.agents, ch.allAgents],
  );

  const channelOptions = useMemo(
    () => [
      { value: "all", label: ch.allChannels },
      ...(response?.channels ?? []).map((key) => ({ value: key, label: channelLabel(key) })),
    ],
    [response?.channels, ch.allChannels],
  );

  return (
    <div className="grid gap-4">
      {locked ? (
        <p className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-4 py-2.5 text-xs font-medium text-amber-800">
          {c.lockedNotice}
        </p>
      ) : null}

      <div className="grid gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/50 p-4">
        <div>
          <FilterLabel>{ch.initiatorLabel}</FilterLabel>
          <div
            role="radiogroup"
            aria-label={ch.initiatorLabel}
            className="inline-flex flex-wrap gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/80 p-1"
          >
            {(
              [
                ["all", ch.initiatorAll],
                ["inbound", ch.initiatorInbound],
                ["outbound", ch.initiatorOutbound],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={initiator === value}
                disabled={locked}
                onClick={() => setInitiator(value)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-all disabled:opacity-50",
                  initiator === value
                    ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80"
                    : "text-neutral-600 hover:text-neutral-900",
                )}
              >
                {value === "inbound" ? <ArrowDownLeft className="size-3.5" aria-hidden="true" /> : null}
                {value === "outbound" ? <ArrowUpRight className="size-3.5" aria-hidden="true" /> : null}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <FilterLabel>{ch.agentLabel}</FilterLabel>
            <SelectField value={agentId} disabled={locked} options={agentOptions} onChange={setAgentId} />
          </div>
          <div>
            <FilterLabel>{ch.channelLabel}</FilterLabel>
            <SelectField value={channel} disabled={locked} options={channelOptions} onChange={setChannel} />
          </div>
          <label>
            <FilterLabel>{ch.inactiveDaysLabel}</FilterLabel>
            <input
              type="number"
              min={1}
              max={3650}
              className={`${fieldClass} h-11 py-2 tabular-nums`}
              value={inactiveDays}
              disabled={locked}
              placeholder={ch.inactiveDaysPlaceholder}
              onChange={(event) => setInactiveDays(event.target.value)}
            />
          </label>
          <label>
            <FilterLabel>{ch.dateFieldLabel}</FilterLabel>
            <SelectField
              value={dateField}
              disabled={locked}
              options={[
                { value: "firstMessageAt", label: ch.dateFieldFirst },
                { value: "lastMessageAt", label: ch.dateFieldLast },
              ]}
              onChange={(val) => setDateField(val === "lastMessageAt" ? "lastMessageAt" : "firstMessageAt")}
            />
          </label>
        </div>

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
          <p className="px-4 py-10 text-center text-sm text-neutral-500">{ch.empty}</p>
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
                  <th className="px-3 py-2.5">{ch.colContact}</th>
                  <th className="px-3 py-2.5">{ch.colChannel}</th>
                  <th className="px-3 py-2.5">{ch.colInitiator}</th>
                  <th className="px-3 py-2.5">{ch.colDates}</th>
                  <th className="px-3 py-2.5">{ch.colPreview}</th>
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
                        <p className="truncate font-medium text-neutral-900">{item.name || ch.noName}</p>
                        <p className="truncate tabular-nums text-neutral-500">
                          {item.phone || item.email || item.handle || "—"}
                        </p>
                      </td>
                      <td className="max-w-[160px] px-3 py-2.5">
                        <p className="font-medium text-neutral-800">{channelLabel(item.channel)}</p>
                        <p className="truncate text-neutral-500">{item.agentName || "—"}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        {item.initiator === "inbound" ? (
                          <span className="inline-flex h-5 items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-700">
                            <ArrowDownLeft className="size-3" aria-hidden="true" />
                            {ch.badgeInbound}
                          </span>
                        ) : (
                          <span className="inline-flex h-5 items-center gap-1 rounded-full border border-neutral-200 bg-neutral-100 px-2 text-[11px] font-medium text-neutral-600">
                            <ArrowUpRight className="size-3" aria-hidden="true" />
                            {ch.badgeOutbound}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-neutral-600">
                        <p>{formatShortDate(item.firstMessageAt, intlLocale)}</p>
                        <p className="text-neutral-400">{formatShortDate(item.lastMessageAt, intlLocale)}</p>
                      </td>
                      <td className="max-w-[280px] truncate px-3 py-2.5 text-neutral-600" title={item.lastMessagePreview}>
                        {item.lastMessagePreview || "—"}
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
