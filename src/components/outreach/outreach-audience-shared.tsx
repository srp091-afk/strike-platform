"use client";

import { Check, Download, FilterX, Loader2, ShieldBan } from "lucide-react";

import { fieldClass } from "@/components/outreach/outreach-ui";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { AudiencePastCampaignOption, InternalImportMode } from "@/lib/outreach-audience-core";
import { OUTREACH_MAX_ROWS } from "@/lib/outreach-types";
import { cn } from "@/lib/utils";

export function FilterLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
      {children}
    </span>
  );
}

export function formatShortDate(iso: string | null | undefined, intlLocale: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(intlLocale, { day: "2-digit", month: "2-digit", year: "2-digit" });
}

export function isoDaysAgo(days: number): string {
  const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export type DatePreset = "7d" | "30d" | "all" | "custom";

export function DateRangeFilterRow({
  preset,
  dateFrom,
  dateTo,
  disabled,
  onPreset,
  onDateFrom,
  onDateTo,
  trailing,
}: {
  preset: DatePreset;
  dateFrom: string;
  dateTo: string;
  disabled?: boolean;
  onPreset: (next: "7d" | "30d" | "all") => void;
  onDateFrom: (value: string) => void;
  onDateTo: (value: string) => void;
  trailing?: React.ReactNode;
}) {
  const { dict } = useI18n();
  const c = dict.leadsAudience.common;

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div>
        <div className="inline-flex gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/70 p-1">
          {(
            [
              ["7d", c.preset7d],
              ["30d", c.preset30d],
              ["all", c.presetAll],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              disabled={disabled}
              onClick={() => onPreset(value)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-all disabled:opacity-50",
                preset === value
                  ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80"
                  : "text-neutral-500 hover:text-neutral-900",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <label className="w-[152px]">
        <FilterLabel>{c.dateFrom}</FilterLabel>
        <input
          type="date"
          className={`${fieldClass} h-9 px-3 py-1.5 text-xs tabular-nums`}
          value={dateFrom}
          disabled={disabled}
          onChange={(event) => onDateFrom(event.target.value)}
        />
      </label>

      <label className="w-[152px]">
        <FilterLabel>{c.dateTo}</FilterLabel>
        <input
          type="date"
          className={`${fieldClass} h-9 px-3 py-1.5 text-xs tabular-nums`}
          value={dateTo}
          disabled={disabled}
          onChange={(event) => onDateTo(event.target.value)}
        />
      </label>

      {trailing ? <div className="min-w-0 flex-1">{trailing}</div> : null}
    </div>
  );
}

export function PastCampaignsExclusionControl({
  enabled,
  mode,
  selectedIds,
  pastCampaigns,
  excludedCount,
  disabled,
  onToggle,
  onModeChange,
  onToggleCampaign,
}: {
  enabled: boolean;
  mode: "all" | "selected";
  selectedIds: string[];
  pastCampaigns: AudiencePastCampaignOption[];
  excludedCount: number;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
  onModeChange: (next: "all" | "selected") => void;
  onToggleCampaign: (campaignId: string) => void;
}) {
  const { dict, t } = useI18n();
  const ex = dict.leadsAudience.exclusions;

  return (
    <div className="rounded-xl border border-neutral-200/80 bg-neutral-50/70 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-neutral-800">
          <input
            type="checkbox"
            checked={enabled}
            disabled={disabled}
            onChange={(event) => onToggle(event.target.checked)}
            className="size-4 rounded border-neutral-300 accent-strike"
          />
          <ShieldBan className="size-4 text-neutral-500" aria-hidden="true" />
          <span>{ex.toggle}</span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          {enabled && pastCampaigns.length > 0 ? (
            <div className="inline-flex gap-1 rounded-lg border border-neutral-200/80 bg-[#ffffff] p-0.5">
              {(
                [
                  ["all", ex.modeAll],
                  ["selected", ex.modeSelected],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={disabled}
                  onClick={() => onModeChange(value)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50",
                    mode === value ? "bg-rose-50 text-strike" : "text-neutral-500 hover:text-neutral-900",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          {excludedCount > 0 ? (
            <span className="inline-flex h-6 items-center rounded-full border border-amber-200/80 bg-amber-50/90 px-2.5 text-[11.5px] font-medium tabular-nums text-amber-800">
              {t("leadsAudience.exclusions.excludedBadge", { count: excludedCount })}
            </span>
          ) : null}
        </div>
      </div>

      {enabled ? (
        pastCampaigns.length === 0 ? (
          <p className="mt-2.5 text-xs text-neutral-500">{ex.emptyPast}</p>
        ) : mode === "selected" ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {pastCampaigns.map((campaign) => {
              const active = selectedIds.includes(campaign.id);
              return (
                <button
                  key={campaign.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggleCampaign(campaign.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all disabled:opacity-50",
                    active
                      ? "border-strike/45 bg-rose-50 text-[#a30128]"
                      : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:text-neutral-900",
                  )}
                >
                  {active ? <Check className="size-3 text-strike" aria-hidden="true" /> : null}
                  <span className="max-w-[200px] truncate">{campaign.name}</span>
                  <span className="tabular-nums text-neutral-400">
                    {t("leadsAudience.exclusions.contactsUnit", { count: campaign.total })}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null
      ) : null}
    </div>
  );
}

export function AudienceImportBar({
  total,
  selectedCount,
  currentTotal,
  mode,
  importing,
  disabled,
  onSelectAll,
  onClearSelection,
  onModeChange,
  onResetFilters,
  onExportCsv,
  onImport,
}: {
  total: number;
  selectedCount: number;
  currentTotal: number;
  mode: InternalImportMode;
  importing: boolean;
  disabled?: boolean;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onModeChange: (next: InternalImportMode) => void;
  onResetFilters: () => void;
  onExportCsv?: () => void;
  onImport: () => void;
}) {
  const { dict, t } = useI18n();
  const c = dict.leadsAudience.common;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-neutral-200/80 bg-neutral-50/70 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-semibold tabular-nums text-neutral-900">
          {t("leadsAudience.common.selectedCount", { selected: selectedCount, total })}
        </span>
        {total > 0 ? (
          <>
            <button
              type="button"
              disabled={disabled || selectedCount === total}
              onClick={onSelectAll}
              className="font-medium text-strike transition-opacity hover:underline disabled:opacity-40"
            >
              {c.selectAll}
            </button>
            <button
              type="button"
              disabled={disabled || selectedCount === 0}
              onClick={onClearSelection}
              className="font-medium text-neutral-500 transition-colors hover:text-neutral-900 disabled:opacity-40"
            >
              {c.clearSelection}
            </button>
          </>
        ) : null}
        <button
          type="button"
          disabled={disabled}
          onClick={onResetFilters}
          className="inline-flex items-center gap-1 font-medium text-neutral-500 transition-colors hover:text-neutral-900 disabled:opacity-40"
        >
          <FilterX className="size-3.5" aria-hidden="true" />
          {c.resetFilters}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {currentTotal > 0 ? (
          <div className="inline-flex gap-1 rounded-lg border border-neutral-200/80 bg-[#ffffff] p-0.5">
            {(
              [
                ["replace", c.modeReplace],
                ["append", c.modeAppend],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                disabled={disabled || importing}
                onClick={() => onModeChange(value)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
                  mode === value ? "bg-rose-50 text-strike" : "text-neutral-500 hover:text-neutral-900",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}

        <span className="hidden text-[11px] tabular-nums text-neutral-500 xl:inline">
          {t("leadsAudience.common.limitHint", { max: OUTREACH_MAX_ROWS, current: currentTotal })}
        </span>

        {onExportCsv ? (
          <Button
            type="button"
            variant="outline"
            disabled={importing || selectedCount === 0}
            onClick={onExportCsv}
            className="h-9 rounded-xl border-neutral-200 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
          >
            <Download className="size-3.5" aria-hidden="true" />
            {c.downloadCsv}
          </Button>
        ) : null}

        <Button
          type="button"
          disabled={disabled || importing || selectedCount === 0}
          onClick={onImport}
          className="h-9 rounded-xl border border-strike bg-strike px-4 font-sans text-[13px] font-medium tracking-normal text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-all duration-150 hover:border-[#b5022d] hover:bg-[#b5022d] hover:shadow-[0_2px_6px_rgba(207,2,52,0.26)] active:scale-[0.98]"
        >
          {importing ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
          {importing
            ? c.importing
            : t("leadsAudience.common.importButton", { count: selectedCount })}
        </Button>
      </div>
    </div>
  );
}
