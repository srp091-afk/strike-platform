"use client";

import { AlertTriangle, Download, FlaskConical, Loader2, Pause, Play, RefreshCw, Search, Square, Trash2, X } from "lucide-react";
import { useMemo, useState, useTransition } from "react";

import { controlCampaign } from "@/app/leads/actions";
import { LogStatusBadge, ProgressBar, RatioBar, cardClass } from "@/components/outreach/outreach-ui";
import { useEffectiveTimeZone } from "@/components/outreach/timezone-field";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { interpolate } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  filterOutreachContacts,
  getEffectiveOutreachContactStatus,
  isOutreachContactDeletable,
  type OutreachContactStatusFilter,
} from "@/lib/outreach/contact-search";
import {
  computeRemainingToday,
  type OutreachCampaign,
  type OutreachCounts,
  type OutreachLog,
  type OutreachStatus,
} from "@/lib/outreach-types";

type SandboxResponse = {
  error?: string;
  ok?: boolean;
  message?: string;
  contact?: Record<string, string>;
  steps?: Array<{ label: string; ok: boolean; detail?: string }>;
  selectedVariantIndex?: number;
  variantsCount?: number;
};

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
}

export function OutreachMonitor({
  campaign,
  logs,
  logsLoading = false,
  counts,
  nextDispatchAt = null,
  searchQuery = "",
  onSearchQueryChange,
  statusFilter = "all",
  onStatusFilterChange,
  serverFiltered = false,
  matchedCount,
  onContactDeleted,
  onChanged,
}: {
  campaign: OutreachCampaign;
  logs: OutreachLog[];
  logsLoading?: boolean;
  counts: OutreachCounts;
  nextDispatchAt?: string | null;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  statusFilter?: OutreachContactStatusFilter;
  onStatusFilterChange?: (filter: OutreachContactStatusFilter) => void;
  serverFiltered?: boolean;
  matchedCount?: number;
  onContactDeleted?: (payload: {
    contactId: string;
    counts: OutreachCounts;
    campaignStatus: OutreachStatus;
    nextDispatchAt: string | null;
  }) => void;
  onChanged: () => void;
}) {
  const { dict } = useI18n();
  const outreachDict = dict.leadsOutreach;
  const [pending, startTransition] = useTransition();
  const [pendingAction, setPendingAction] = useState<"start" | "pause" | "stop" | null>(null);
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandbox, setSandbox] = useState<SandboxResponse | null>(null);
  const [lastSandboxVariantIndex, setLastSandboxVariantIndex] = useState<number | null>(null);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const visibleLogs = useMemo(() => {
    if (serverFiltered) return logs;
    return filterOutreachContacts(logs, searchQuery, statusFilter);
  }, [logs, searchQuery, statusFilter, serverFiltered]);

  const hasActiveFilter = searchQuery.trim().length > 0 || statusFilter !== "all";
  const matchedTotal = serverFiltered ? (matchedCount ?? logs.length) : visibleLogs.length;

  async function handleDeleteQueuedContact(log: OutreachLog) {
    if (deletingId) return;
    setDeletingId(log.id);
    try {
      const response = await fetch(`/api/leads/${campaign.id}/contacts/${log.id}`, {
        method: "DELETE",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        error?: string;
        campaignStatus?: OutreachStatus;
        counts?: OutreachCounts;
        nextDispatchAt?: string | null;
      };
      if (response.status === 409 || payload.code === "contact_already_processed") {
        setConfirmDeleteId(null);
        toast.error(outreachDict.monitorAlreadyProcessedToast);
        onChanged();
        return;
      }
      if (!response.ok || !payload.ok || !payload.counts) {
        if (response.status === 404) setConfirmDeleteId(null);
        toast.error(payload.error ?? outreachDict.monitorDeleteErrorToast);
        onChanged();
        return;
      }
      setConfirmDeleteId(null);
      toast.success(outreachDict.monitorDeletedToast);
      if (onContactDeleted) {
        onContactDeleted({
          contactId: log.id,
          counts: payload.counts,
          campaignStatus: payload.campaignStatus ?? campaign.status,
          nextDispatchAt: payload.nextDispatchAt ?? null,
        });
      } else {
        onChanged();
      }
    } catch {
      toast.error(outreachDict.monitorDeleteErrorToast);
    } finally {
      setDeletingId(null);
    }
  }

  function control(action: "start" | "pause" | "stop") {
    setPendingAction(action);
    startTransition(async () => {
      try {
        const result = await controlCampaign(campaign.id, action);
        if (result.ok) toast.success(result.message ?? "Готово");
        else toast.error(result.error);
        onChanged();
      } finally {
        setPendingAction(null);
      }
    });
  }

  async function runSandbox() {
    setSandboxLoading(true);
    setSandbox(null);
    try {
      const response = await fetch(`/api/leads/${campaign.id}/sandbox`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ excludeVariantIndex: lastSandboxVariantIndex }),
      });
      const payload = (await response.json()) as SandboxResponse;
      if (typeof payload.selectedVariantIndex === "number") {
        setLastSandboxVariantIndex(payload.selectedVariantIndex);
      }
      setSandbox(payload);
    } catch {
      setSandbox({ error: "Не удалось связаться с сервером." });
    } finally {
      setSandboxLoading(false);
    }
  }

  async function syncWithSheets() {
    if (syncLoading) return;
    setSyncLoading(true);
    setSyncNotice(null);
    try {
      const response = await fetch(`/api/leads/${campaign.id}/sync-sheets`, { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        updated?: number;
        skippedOtherSender?: number;
        skippedNoChanges?: number;
        notFound?: number;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        const message = payload.error ?? "Не удалось синхронизироваться с Google Таблицей.";
        toast.error(message);
        onChanged();
        return;
      }
      const updated = payload.updated ?? 0;
      const skipped = (payload.skippedOtherSender ?? 0) + (payload.skippedNoChanges ?? 0);
      const notFound = payload.notFound ?? 0;
      const summary = `Обновлено: ${updated} · Пропущено: ${skipped} · Не найдено: ${notFound}`;
      setSyncNotice(summary);
      toast.success(summary);
      onChanged();
    } catch {
      toast.error("Не удалось связаться с сервером.");
    } finally {
      setSyncLoading(false);
    }
  }

  const sheetsEnabled = campaign.google_sheets_config?.enabled === true;
  const sheetsSyncError = campaign.google_sheets_config?.last_sync_error;

  const active = campaign.status === "active";
  const columns = campaign.source_columns;
  const dailyLimit = campaign.daily_limit;
  const remainingToday = counts.remaining_today ?? computeRemainingToday(dailyLimit, counts.sent_today);
  const totalDonePct = counts.total > 0 ? Math.min(100, Math.round(((counts.sent + counts.failed) / counts.total) * 100)) : 0;
  const todayPct = dailyLimit > 0 ? Math.min(100, Math.round((counts.sent_today / dailyLimit) * 100)) : 0;
  const baseCompleted = counts.total > 0 && counts.sent + counts.failed >= counts.total;
  const queuedCount = Math.max(0, counts.total - counts.sent - counts.failed);
  const effectiveZone = useEffectiveTimeZone(campaign.timezone, campaign.timezone_is_default);
  const workStart = campaign.work_time_start || "09:00";
  const workEnd = campaign.work_time_end || "18:00";

  const toolbarHint = active
    ? `«Перезапустить» пересчитает очередь по поясу ${effectiveZone} и окну ${workStart}–${workEnd}.`
    : campaign.status === "paused"
      ? "Кампания на паузе. Нажмите «Продолжить», чтобы возобновить отправку."
      : campaign.status === "completed"
        ? "Кампания завершена. Можно экспортировать отчёт или перезапустить."
        : "Проверьте первое сообщение в тесте или запустите рассылку.";

  const kpiCardClass =
    "rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-neutral-300/90";
  const kpiLabelClass = "text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500";

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={kpiCardClass}>
          <p className={kpiLabelClass}>Отправлено всего</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="text-2xl font-semibold tabular-nums tracking-[-0.02em] text-neutral-900">
              {counts.sent}
              <span className="ml-1 text-sm font-medium text-neutral-400">/ {counts.total}</span>
            </p>
            <span className="text-xs font-medium tabular-nums text-neutral-500">{totalDonePct}%</span>
          </div>
          <div className="mt-3">
            <ProgressBar sent={counts.sent} failed={counts.failed} total={counts.total} />
          </div>
          <p className="mt-2.5 text-xs tabular-nums text-neutral-500">
            {counts.failed > 0 ? (
              <span className="font-medium text-rose-600">Ошибок: {counts.failed}</span>
            ) : counts.total === 0 ? (
              "База не загружена"
            ) : (
              `В очереди: ${queuedCount}`
            )}
          </p>
        </div>

        <div className={kpiCardClass}>
          <p className={kpiLabelClass}>Отправлено сегодня</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="text-2xl font-semibold tabular-nums tracking-[-0.02em] text-neutral-900">
              {counts.sent_today}
              {dailyLimit > 0 ? <span className="ml-1 text-sm font-medium text-neutral-400">/ {dailyLimit}</span> : null}
            </p>
            <span className="text-xs font-medium tabular-nums text-neutral-500">
              {dailyLimit > 0 ? `${todayPct}%` : "без лимита"}
            </span>
          </div>
          <div className="mt-3">
            {dailyLimit > 0 ? (
              <RatioBar
                value={counts.sent_today}
                max={dailyLimit}
                barClassName={remainingToday === 0 ? "bg-amber-500" : "bg-strike"}
              />
            ) : (
              <RatioBar value={0} max={1} />
            )}
          </div>
          <p className="mt-2.5 truncate text-xs text-neutral-500" title={effectiveZone}>
            Пояс: {effectiveZone}
          </p>
        </div>

        <div className={kpiCardClass}>
          <p className={kpiLabelClass}>Осталось сегодня</p>
          <p
            className={`mt-2 text-2xl font-semibold tabular-nums tracking-[-0.02em] ${
              baseCompleted ? "text-emerald-700" : remainingToday === 0 ? "text-amber-700" : "text-neutral-900"
            }`}
          >
            {remainingToday !== null ? remainingToday : "—"}
          </p>
          <div className="mt-3">
            {baseCompleted ? (
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/90 px-2.5 text-[11.5px] font-medium leading-none text-emerald-700">
                <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                База отправлена
              </span>
            ) : remainingToday === 0 ? (
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50/80 px-2.5 text-[11.5px] font-medium leading-none text-amber-800">
                <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                Лимит на сегодня достигнут
              </span>
            ) : remainingToday !== null ? (
              <p className="text-xs text-neutral-500">до суточного лимита</p>
            ) : (
              <p className="text-xs text-neutral-500">суточный лимит не задан</p>
            )}
          </div>
        </div>

        <div className={kpiCardClass}>
          <p className={kpiLabelClass}>Следующая отправка</p>
          <p
            className={`mt-2 font-semibold tabular-nums tracking-[-0.01em] ${
              active && nextDispatchAt
                ? "text-xl text-neutral-900"
                : baseCompleted
                  ? "text-base text-emerald-700"
                  : campaign.status === "paused"
                    ? "text-base text-neutral-500"
                    : "text-xl text-neutral-400"
            }`}
            suppressHydrationWarning
          >
            {active && nextDispatchAt
              ? formatTime(nextDispatchAt)
              : baseCompleted
                ? "База отправлена"
                : campaign.status === "paused"
                  ? "На паузе"
                  : "—"}
          </p>
          <p className="mt-3 text-xs tabular-nums text-neutral-500">
            Окно: {workStart}–{workEnd}
          </p>
        </div>
      </div>

      <section className="rounded-2xl border border-neutral-200/80 bg-[#ffffff] px-5 py-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <p className="text-xs leading-5 text-neutral-500">{toolbarHint}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={active ? "outline" : "default"}
              disabled={pending}
              className={
                active
                  ? "h-9 rounded-lg border-strike/30 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-strike shadow-none transition-all duration-150 hover:border-strike/50 hover:bg-rose-50/70 hover:text-[#b5022d] active:scale-[0.98]"
                  : "h-9 rounded-lg border border-strike bg-strike px-3.5 font-sans text-[13px] font-medium tracking-normal text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-all duration-150 hover:border-[#b5022d] hover:bg-[#b5022d] hover:shadow-[0_2px_6px_rgba(207,2,52,0.26)] active:scale-[0.98]"
              }
              onClick={() => control("start")}
            >
              {pendingAction === "start" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className={active ? "size-3.5" : "size-3.5 fill-current"} />
              )}
              {active ? "Перезапустить" : campaign.status === "paused" ? "Продолжить" : "Запустить"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending || !active}
              className="h-9 rounded-lg border-neutral-200/90 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-neutral-700 shadow-none transition-all duration-150 hover:border-[#fcd34d] hover:bg-amber-50/70 hover:text-amber-700 active:scale-[0.98]"
              onClick={() => control("pause")}
            >
              {pendingAction === "pause" ? <Loader2 className="size-3.5 animate-spin" /> : <Pause className="size-3.5" />} Пауза
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending || !(active || campaign.status === "paused")}
              className="h-9 rounded-lg border-neutral-200/80 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-neutral-600 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 active:scale-[0.98]"
              onClick={() => control("stop")}
            >
              {pendingAction === "stop" ? <Loader2 className="size-3.5 animate-spin" /> : <Square className="size-3.5" />} Остановить
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={sandboxLoading || counts.total === 0}
              className="h-9 rounded-lg border-neutral-200/80 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-neutral-600 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 active:scale-[0.98]"
              onClick={() => void runSandbox()}
            >
              <FlaskConical className="size-3.5" /> {sandboxLoading ? "Генерируем..." : "Сгенерировать тест"}
            </Button>
            <Button
              asChild
              variant="outline"
              className="h-9 rounded-lg border-neutral-200/80 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-neutral-600 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 active:scale-[0.98]"
            >
              <a href={`/api/leads/${campaign.id}/export`} download>
                <Download className="size-3.5" /> Экспорт отчёта
              </a>
            </Button>
            {sheetsEnabled ? (
              <Button
                type="button"
                variant="outline"
                disabled={syncLoading}
                onClick={() => void syncWithSheets()}
                className="h-9 rounded-lg border-neutral-200/80 bg-[#ffffff] px-3.5 font-sans text-[13px] font-medium tracking-normal text-neutral-600 shadow-none transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 active:scale-[0.98]"
              >
                {syncLoading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                {syncLoading ? "Синхронизируем..." : "Синхронизировать с таблицей"}
              </Button>
            ) : null}
          </div>
        </div>

        {sheetsEnabled && syncNotice ? (
          <p className="mt-3 text-xs tabular-nums text-emerald-700">Google Таблица · {syncNotice}</p>
        ) : null}

        {sheetsEnabled && sheetsSyncError ? (
          <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>Ошибка синхронизации с Google Таблицей: {sheetsSyncError}</span>
          </div>
        ) : null}

        {sandbox ? (
          <div className="mt-4 rounded-xl border border-neutral-200/80 bg-neutral-50/80 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">Песочница · без отправки</p>
            {sandbox.steps?.length ? (
              <ul className="mt-3 grid gap-1.5 text-sm">
                {sandbox.steps.map((step, index) => (
                  <li key={index} className={step.ok ? "text-emerald-700" : "text-rose-700"}>
                    {step.ok ? "✓" : "✕"} {step.label}
                    {step.detail ? <span className="text-neutral-500"> — {step.detail}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {sandbox.message ? (
              <p className="mt-3 whitespace-pre-wrap rounded-xl border border-neutral-200 bg-[#ffffff] p-4 text-sm leading-6 text-neutral-900">
                {sandbox.message}
              </p>
            ) : null}
            {sandbox.error ? <p className="mt-3 text-sm text-rose-700">{sandbox.error}</p> : null}
          </div>
        ) : null}
      </section>

      <section className={`${cardClass} !p-0 overflow-hidden`}>
        <div className="flex flex-col gap-3 px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-sans text-[16px] font-semibold tracking-[-0.01em] leading-snug text-neutral-900">База и статусы</h2>
            <div className="flex items-center gap-3">
              {logsLoading ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
                  <Loader2 className="size-3.5 animate-spin" />
                  Загружаем контакты...
                </span>
              ) : null}
              {hasActiveFilter ? (
                <span className="text-xs font-medium tabular-nums text-neutral-600">
                  {interpolate(outreachDict.monitorFoundCount, { found: matchedTotal, total: counts.total })}
                </span>
              ) : counts.total > logs.length ? (
                <span className="text-xs tabular-nums text-neutral-500">
                  {interpolate(outreachDict.monitorShownLimitCount, { shown: logs.length, total: counts.total })}
                </span>
              ) : counts.total > 0 ? (
                <span className="text-xs tabular-nums text-neutral-500">
                  {interpolate(outreachDict.monitorTotalCount, { total: counts.total })}
                </span>
              ) : null}
            </div>
          </div>

          {counts.total > 0 && onSearchQueryChange && onStatusFilterChange ? (
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative w-full max-w-md">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => {
                    setConfirmDeleteId(null);
                    onSearchQueryChange(event.target.value);
                  }}
                  placeholder={outreachDict.monitorSearchPlaceholder}
                  aria-label={outreachDict.monitorSearchPlaceholder}
                  className="h-9 w-full rounded-xl border border-neutral-200 bg-[#ffffff] py-1.5 pr-9 pl-9 text-sm text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-300 focus:border-strike"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label={outreachDict.monitorClearSearchAria}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      onSearchQueryChange("");
                    }}
                    className="absolute top-1/2 right-2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={outreachDict.monitorStatusActionColumn}>
                {(
                  [
                    { value: "all", label: outreachDict.monitorFilterAll, count: counts.total },
                    { value: "queued", label: outreachDict.monitorFilterQueued, count: queuedCount },
                    { value: "sent", label: outreachDict.monitorFilterSent, count: counts.sent },
                    ...(counts.failed > 0 || statusFilter === "failed"
                      ? [{ value: "failed" as const, label: outreachDict.monitorFilterFailed, count: counts.failed }]
                      : []),
                  ] as ReadonlyArray<{ value: OutreachContactStatusFilter; label: string; count: number }>
                ).map((chip) => {
                  const activeChip = statusFilter === chip.value;
                  return (
                    <button
                      key={chip.value}
                      type="button"
                      role="tab"
                      aria-selected={activeChip}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onStatusFilterChange(chip.value);
                      }}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                        activeChip
                          ? "border-strike bg-strike font-sans text-[#ffffff]"
                          : "border-neutral-200/80 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                      }`}
                    >
                      <span>{chip.label}</span>
                      <span
                        className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-semibold leading-none tabular-nums ${
                          activeChip ? "bg-[#ffffff]/20 text-[#ffffff]" : "bg-neutral-100 text-neutral-600"
                        }`}
                      >
                        {chip.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
        {counts.total === 0 && logs.length === 0 ? (
          <p className="border-t border-neutral-200/80 px-6 py-10 text-sm text-neutral-500">
            База пуста. Загрузите файл во вкладке «Настройки», и контакты появятся здесь.
          </p>
        ) : visibleLogs.length === 0 && !logsLoading ? (
          <div className="flex flex-col items-center justify-center gap-3 border-t border-neutral-200/80 px-6 py-12 text-center">
            <p className="text-sm text-neutral-500">{outreachDict.monitorNoMatches}</p>
            {hasActiveFilter && onSearchQueryChange && onStatusFilterChange ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setConfirmDeleteId(null);
                  onSearchQueryChange("");
                  onStatusFilterChange("all");
                }}
                className="h-8 rounded-lg border-neutral-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
              >
                {outreachDict.monitorResetSearch}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="max-h-[560px] overflow-auto border-t border-neutral-200/80">
            <table className="w-full min-w-max text-left text-sm">
              <thead className="sticky top-0 z-10 border-b border-neutral-200/80 bg-neutral-50 text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
                <tr>
                  {columns.map((column) => (
                    <th key={column} className="whitespace-nowrap px-4 py-3 font-semibold">
                      {column}
                    </th>
                  ))}
                  <th className="whitespace-nowrap border-l border-neutral-200/80 px-4 py-3 font-semibold text-strike">STRIKE_Sent_Time</th>
                  <th className="whitespace-nowrap px-4 py-3 font-semibold text-strike">STRIKE_Message</th>
                  <th className="sticky right-0 z-20 whitespace-nowrap border-l border-neutral-200 bg-neutral-50 px-4 py-3 font-semibold text-strike shadow-[-4px_0_8px_-4px_rgba(16,24,40,0.06)]">
                    {outreachDict.monitorStatusActionColumn}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {visibleLogs.map((log) => {
                  const effectiveStatus = getEffectiveOutreachContactStatus(log);
                  const canDelete = isOutreachContactDeletable(effectiveStatus);
                  const isConfirming = confirmDeleteId === log.id;
                  const isDeleting = deletingId === log.id;
                  return (
                    <tr key={log.id} className="group align-top transition-colors hover:bg-neutral-50/70">
                      {columns.map((column) => (
                        <td key={column} className="max-w-[220px] truncate px-4 py-3.5 tabular-nums text-neutral-700" title={log.contact_data[column]}>
                          {log.contact_data[column] || "—"}
                        </td>
                      ))}
                      <td className="whitespace-nowrap border-l border-neutral-200/80 px-4 py-3.5 text-xs tabular-nums text-neutral-500" suppressHydrationWarning>
                        {formatTime(log.strike_sent_time)}
                      </td>
                      <td className="min-w-[260px] max-w-[400px] px-4 py-3.5 text-neutral-700">
                        {log.strike_status === "error" ? (
                          <span className="text-rose-700">{log.strike_error ?? "Ошибка"}</span>
                        ) : (
                          <span className="line-clamp-3 whitespace-pre-wrap">{log.strike_message ?? "—"}</span>
                        )}
                      </td>
                      <td className="sticky right-0 z-10 whitespace-nowrap border-l border-neutral-200 bg-[#ffffff] px-4 py-3 shadow-[-4px_0_8px_-4px_rgba(16,24,40,0.06)] transition-colors group-hover:bg-neutral-50">
                        <div className="flex min-w-[168px] items-center justify-between gap-2.5">
                          {log.is_processing ? (
                            <span className="inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-sky-200/80 bg-sky-50/90 px-2.5 text-[11.5px] font-medium leading-none text-sky-700">
                              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              {outreachDict.monitorProcessingBadge}
                            </span>
                          ) : (
                            <LogStatusBadge status={log.strike_status} title={log.strike_error ?? undefined} />
                          )}

                          {canDelete ? (
                            isConfirming ? (
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-medium text-neutral-600">
                                  {outreachDict.monitorDeleteConfirmPrompt}
                                </span>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteQueuedContact(log)}
                                  className="inline-flex h-6 items-center gap-1 rounded-md bg-strike px-2 font-sans text-[11px] font-semibold text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:opacity-60"
                                >
                                  {isDeleting ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : null}
                                  {outreachDict.monitorDeleteConfirmYes}
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="inline-flex h-6 items-center rounded-md border border-neutral-200 bg-[#ffffff] px-2 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-60"
                                >
                                  {outreachDict.monitorDeleteConfirmNo}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                title={outreachDict.monitorDeleteTooltip}
                                aria-label={outreachDict.monitorDeleteTooltip}
                                disabled={deletingId !== null}
                                onClick={() => setConfirmDeleteId(log.id)}
                                className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-neutral-200/80 bg-[#ffffff] text-neutral-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </button>
                            )
                          ) : (
                            <span
                              title={outreachDict.monitorAlreadyProcessedTooltip}
                              className="inline-flex size-7 shrink-0 select-none items-center justify-center text-xs text-neutral-400"
                            >
                              —
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
