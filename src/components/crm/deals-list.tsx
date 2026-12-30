"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Lock,
  MapPin,
} from "lucide-react";
import Link from "next/link";

import { formatMoney, formatWhen, sourceAppearance, trafficLightInfo } from "@/components/crm/crm-api";
import { buildPaginationSlots, type CrmDealSortKey } from "@/lib/crm/deal-filters";
import { computeProjectDeadlineState, todayIsoDate } from "@/lib/crm/projects";
import type { CrmDeal, CrmPipeline, CrmStage } from "@/lib/crm/types";
import { formatDealDate, getIntlLocale, localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

type DealsListProps = {
  pipeline: CrmPipeline;
  deals: CrmDeal[];
  nowMs: number | null;
  sort: CrmDealSortKey;
  totalCount: number;
  page: number;
  pageSize: number;
  mode?: "default" | "closed";
  closedKind?: "won" | "lost";
  onChangeSort: (next: CrmDealSortKey) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onOpenDeal: (dealId: string) => void;
  onMoveDeal: (deal: CrmDeal, targetStage: CrmStage) => void;
};

function formatShortIsoDate(isoDate: string, locale: string): string {
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return isoDate;
  return new Intl.DateTimeFormat(getIntlLocale(locale as "ru" | "en" | "sk"), {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(parsed));
}

function SortIcon({
  activeDirection,
}: {
  activeDirection: "asc" | "desc" | null;
}) {
  if (activeDirection === "asc") {
    return <ArrowUp className="h-3 w-3 shrink-0 text-neutral-900" aria-hidden="true" />;
  }
  if (activeDirection === "desc") {
    return <ArrowDown className="h-3 w-3 shrink-0 text-neutral-900" aria-hidden="true" />;
  }
  return <ArrowUpDown className="h-3 w-3 shrink-0 text-neutral-300" aria-hidden="true" />;
}

function SortableHeader({
  label,
  activeDirection,
  onClick,
}: {
  label: string;
  activeDirection: "asc" | "desc" | null;
  onClick: () => void;
}) {
  return (
    <th className="px-4 py-3 font-medium">
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex cursor-pointer items-center gap-1 uppercase tracking-wider transition-colors hover:text-neutral-900 ${
          activeDirection ? "text-neutral-900" : "text-neutral-400"
        }`}
      >
        <span>{label}</span>
        <SortIcon activeDirection={activeDirection} />
      </button>
    </th>
  );
}

function StageSelectPill({
  stages,
  currentStage,
  ariaLabel,
  onSelect,
}: {
  stages: readonly CrmStage[];
  currentStage: CrmStage | undefined;
  ariaLabel: string;
  onSelect: (stage: CrmStage) => void;
}) {
  const { locale } = useI18n();
  return (
    <div className="relative inline-flex h-8 max-w-[196px] items-center gap-1.5 rounded-full border border-neutral-200 bg-[#ffffff] pl-2.5 pr-6 shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:border-neutral-300 focus-within:border-neutral-400 focus-within:ring-2 focus-within:ring-neutral-900/5">
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: currentStage?.color || "#737373" }}
        aria-hidden="true"
      />
      <select
        aria-label={ariaLabel}
        value={currentStage?.id ?? ""}
        onChange={(event) => {
          const target = stages.find((s) => s.id === event.target.value);
          if (target && target.id !== currentStage?.id) onSelect(target);
        }}
        className="w-full cursor-pointer appearance-none truncate border-0 bg-transparent py-0 text-[12px] font-medium text-neutral-900 outline-none"
      >
        {stages.map((stage) => (
          <option key={stage.id} value={stage.id}>
            {localizeDefaultCrmLabel(stage.name, locale)}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-neutral-400"
        aria-hidden="true"
      />
    </div>
  );
}

function DealIdentityCell({
  deal,
  onUnlockClick,
}: {
  deal: CrmDeal;
  onUnlockClick?: () => void;
}) {
  const { t } = useI18n();
  const contactLine = [deal.contact?.name, deal.contact?.phone, deal.contact?.email]
    .filter(Boolean)
    .join(" · ");
  const address = deal.contact?.address?.trim() ?? "";

  return (
    <td className="max-w-[360px] px-4 py-3 align-top">
      <p className="truncate font-sans font-medium tracking-[-0.01em] text-neutral-900">
        <span>{deal.title}</span>
      </p>
      {deal.isLockedByPlan ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="select-none text-[12px] text-neutral-500 blur-[3px]" aria-hidden="true">
            +7 (999) 555-35-35
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#cf0234]">
            <Lock className="h-2.5 w-2.5" />
            <span>{t("crm.deals.lockedLimitBadge")}</span>
          </span>
          <Link
            href="/dashboard/billing?tab=sites"
            onClick={(event) => {
              event.stopPropagation();
              onUnlockClick?.();
            }}
            className="text-[11.5px] font-semibold text-[#cf0234] hover:underline"
          >
            <span>{t("crm.deals.unlockContactsCta")}</span>
          </Link>
        </div>
      ) : (
        <div className="mt-0.5 space-y-0.5">
          <p className="truncate text-[12px] text-neutral-500">
            <span>{contactLine || t("crm.deals.noContact")}</span>
          </p>
          {address || deal.agentName || deal.tags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {address ? (
                <span className="inline-flex max-w-[200px] items-center gap-1 text-[11px] text-neutral-400">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{address}</span>
                </span>
              ) : null}
              {deal.agentName ? (
                <span className="inline-flex max-w-[180px] items-center gap-1 rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10.5px] font-medium text-neutral-600">
                  <Bot className="h-2.5 w-2.5 shrink-0 text-neutral-500" aria-hidden="true" />
                  <span className="truncate">{deal.agentName}</span>
                </span>
              ) : null}
              {deal.tags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10.5px] font-medium text-neutral-600"
                >
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </td>
  );
}

function PaginationBar({
  totalCount,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  totalCount: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  const { t } = useI18n();
  if (totalCount === 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(totalPages, Math.max(1, page));
  const from = (safePage - 1) * pageSize + 1;
  const to = Math.min(totalCount, safePage * pageSize);
  const slots = buildPaginationSlots(safePage, totalPages);

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200/80 bg-[#ffffff] px-4 py-2.5 text-[12.5px] text-neutral-600">
      <div className="flex flex-wrap items-center gap-3">
        <span className="tabular-nums">
          {t("crm.deals.paginationShowing", { from, to, total: totalCount })}
        </span>
        <label className="inline-flex items-center gap-1.5 text-neutral-500">
          <span>{t("crm.deals.paginationPerPage")}</span>
          <select
            aria-label={t("crm.deals.paginationPerPage")}
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className="h-7 cursor-pointer rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[12px] font-medium text-neutral-800 outline-none"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>

      {totalPages > 1 ? (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t("crm.deals.paginationPrev")}</span>
          </button>

          {slots.map((slot, idx) =>
            slot === "ellipsis" ? (
              <span key={`e-${idx}`} className="px-1.5 text-neutral-400">
                …
              </span>
            ) : (
              <button
                key={slot}
                type="button"
                onClick={() => onPageChange(slot)}
                className={`grid h-8 min-w-[32px] cursor-pointer place-items-center rounded-lg border px-2 text-[12px] font-medium tabular-nums transition-colors ${
                  slot === safePage
                    ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                    : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:bg-neutral-50"
                }`}
              >
                {slot}
              </button>
            ),
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="hidden sm:inline">{t("crm.deals.paginationNext")}</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function DealsList({
  pipeline,
  deals,
  nowMs,
  sort,
  totalCount,
  page,
  pageSize,
  mode = "default",
  closedKind,
  onChangeSort,
  onPageChange,
  onPageSizeChange,
  onOpenDeal,
  onMoveDeal,
}: DealsListProps) {
  const { locale, t } = useI18n();
  const isProjectBoard = pipeline.kind === "projects";
  const todayIso = nowMs ? todayIsoDate(new Date(nowMs)) : todayIsoDate();

  const toggleSort = (ascKey: CrmDealSortKey, descKey: CrmDealSortKey, defaultKey: CrmDealSortKey) => {
    if (sort === descKey) onChangeSort(ascKey);
    else if (sort === ascKey) onChangeSort(descKey);
    else onChangeSort(defaultKey);
  };

  const titleDir = sort === "title_asc" ? "asc" : sort === "title_desc" ? "desc" : null;
  const stageDir = sort === "stage_asc" ? "asc" : sort === "stage_desc" ? "desc" : null;
  const amountDir = sort === "amount_asc" ? "asc" : sort === "amount_desc" ? "desc" : null;
  const taskDir = sort === "task_due_asc" ? "asc" : null;
  const createdDir = sort === "created_asc" ? "asc" : sort === "created_desc" ? "desc" : null;

  if (mode === "closed") {
    return (
      <div className="mt-3">
        <div className="scrollbar-crm max-h-[calc(100vh-330px)] min-h-[360px] overflow-auto rounded-2xl border border-neutral-200/80 bg-[#ffffff]">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="sticky top-0 z-10 border-b border-neutral-100 bg-neutral-50/95 text-[11px] uppercase tracking-wider text-neutral-400 backdrop-blur-sm">
              <tr>
                <SortableHeader
                  label={isProjectBoard ? t("crm.projects.colProject") : t("crm.deals.colDeal")}
                  activeDirection={titleDir}
                  onClick={() => toggleSort("title_asc", "title_desc", "title_asc")}
                />
                <SortableHeader
                  label={t("crm.deals.colAmount")}
                  activeDirection={amountDir}
                  onClick={() => toggleSort("amount_asc", "amount_desc", "amount_desc")}
                />
                <SortableHeader
                  label={t("crm.deals.colClosedAt")}
                  activeDirection={createdDir}
                  onClick={() => toggleSort("created_asc", "created_desc", "created_desc")}
                />
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.deals.colOwner")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>
                    {closedKind === "lost" ? t("crm.drawer.lostReasonLabel") : t("crm.deals.colStatus")}
                  </span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{isProjectBoard ? t("crm.projects.colPaid") : t("crm.deals.colSource")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {deals.map((deal) => {
                const currentStage =
                  pipeline.stages.find((stage) => stage.id === deal.stageId) ?? pipeline.stages[0];
                const isWon = closedKind === "won" || currentStage?.stageType === "won";
                const src = sourceAppearance(deal.source, locale);

                return (
                  <tr
                    key={deal.id}
                    onClick={() => onOpenDeal(deal.id)}
                    className="cursor-pointer border-t border-neutral-100 transition-colors hover:bg-neutral-50/90"
                  >
                    <DealIdentityCell deal={deal} />
                    <td className="whitespace-nowrap px-4 py-3 align-top font-semibold tabular-nums text-neutral-950">
                      <span>{deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}</span>
                      {!isProjectBoard && deal.paymentSummary && deal.paymentSummary.paidTotal > 0 ? (
                        <div className="mt-1">
                          <span className="inline-flex max-w-full items-center rounded-md border border-emerald-200/70 bg-emerald-50/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-emerald-700">
                            <span className="truncate">
                              {t("crm.projects.cardPaidAmountShort", {
                                amount: formatMoney(deal.paymentSummary.paidTotal, deal.currency),
                              })}
                            </span>
                          </span>
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-top text-[12.5px] tabular-nums text-neutral-500">
                      <span>{formatWhen(deal.closedAt ?? deal.updatedAt, nowMs, locale)}</span>
                    </td>
                    <td className="px-4 py-3 align-top text-[12.5px] text-neutral-600">
                      <span>{deal.ownerName || "—"}</span>
                    </td>
                    <td className="px-4 py-3 align-top">
                      {isWon ? (
                        <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-700">
                          <span>
                            {currentStage
                              ? localizeDefaultCrmLabel(currentStage.name, locale)
                              : t("crm.filters.statusWon")}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-[#cf0234]">
                          <span>
                            {deal.lostReason
                              ? localizeDefaultCrmLabel(deal.lostReason, locale)
                              : t("crm.deals.noReason")}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top">
                      {isProjectBoard ? (
                        <span className="text-[12.5px] font-medium tabular-nums text-neutral-700">
                          {deal.paymentSummary
                            ? deal.paymentSummary.hasContractAmount &&
                              deal.paymentSummary.paidPct !== null
                              ? `${deal.paymentSummary.paidPct}% · ${formatMoney(deal.paymentSummary.paidTotal, deal.currency)}`
                              : deal.paymentSummary.paidTotal > 0
                                ? formatMoney(deal.paymentSummary.paidTotal, deal.currency)
                                : "—"
                            : "—"}
                        </span>
                      ) : (
                        <>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
                          >
                            <span>{src.label}</span>
                          </span>
                          {deal.sourceLabel ? (
                            <p className="mt-1 max-w-[180px] truncate text-[11.5px] text-neutral-400">
                              <span>{deal.sourceLabel}</span>
                            </p>
                          ) : null}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <PaginationBar
          totalCount={totalCount}
          page={page}
          pageSize={pageSize}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      </div>
    );
  }

  return (
    <div className="mt-3">
      <div className="scrollbar-crm max-h-[calc(100vh-330px)] min-h-[360px] overflow-auto rounded-2xl border border-neutral-200/80 bg-[#ffffff]">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="sticky top-0 z-10 border-b border-neutral-100 bg-neutral-50/95 text-[11px] uppercase tracking-wider text-neutral-400 backdrop-blur-sm">
            <tr>
              <SortableHeader
                label={isProjectBoard ? t("crm.projects.colProject") : t("crm.deals.colDeal")}
                activeDirection={titleDir}
                onClick={() => toggleSort("title_asc", "title_desc", "title_asc")}
              />
              <SortableHeader
                label={t("crm.deals.colStage")}
                activeDirection={stageDir}
                onClick={() => toggleSort("stage_asc", "stage_desc", "stage_asc")}
              />
              <SortableHeader
                label={isProjectBoard ? t("crm.projects.contractAmount") : t("crm.deals.colAmount")}
                activeDirection={amountDir}
                onClick={() => toggleSort("amount_asc", "amount_desc", "amount_desc")}
              />
              {isProjectBoard ? (
                <>
                  <th className="px-4 py-3 font-medium">
                    <span>{t("crm.projects.colPaid")}</span>
                  </th>
                  <th className="px-4 py-3 font-medium">
                    <span>{t("crm.projects.colChecklist")}</span>
                  </th>
                  <th className="px-4 py-3 font-medium">
                    <span>{t("crm.projects.colDeadline")}</span>
                  </th>
                </>
              ) : (
                <>
                  <th className="px-4 py-3 font-medium">
                    <span>{t("crm.deals.colSource")}</span>
                  </th>
                  <SortableHeader
                    label={t("crm.deals.colTask")}
                    activeDirection={taskDir}
                    onClick={() =>
                      onChangeSort(sort === "task_due_asc" ? "created_desc" : "task_due_asc")
                    }
                  />
                </>
              )}
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colOwner")}</span>
              </th>
              <SortableHeader
                label={t("crm.deals.colCreated")}
                activeDirection={createdDir}
                onClick={() => toggleSort("created_asc", "created_desc", "created_desc")}
              />
            </tr>
          </thead>
          <tbody>
            {deals.map((deal) => {
              const currentStage =
                pipeline.stages.find((stage) => stage.id === deal.stageId) ?? pipeline.stages[0];
              const src = sourceAppearance(deal.source, locale);
              const light = trafficLightInfo(deal.nextTaskAt, nowMs, locale);
              const deadline = isProjectBoard
                ? computeProjectDeadlineState(
                    deal.projectDueDate,
                    currentStage?.stageType !== "active",
                    todayIso,
                  )
                : null;

              return (
                <tr
                  key={deal.id}
                  onClick={() => onOpenDeal(deal.id)}
                  className="cursor-pointer border-t border-neutral-100 transition-colors hover:bg-neutral-50/90"
                >
                  <DealIdentityCell deal={deal} />
                  <td className="px-4 py-3 align-top" onClick={(event) => event.stopPropagation()}>
                    <StageSelectPill
                      stages={pipeline.stages}
                      currentStage={currentStage}
                      ariaLabel={t("crm.deals.colStage")}
                      onSelect={(target) => onMoveDeal(deal, target)}
                    />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top font-semibold tabular-nums text-neutral-950">
                    <span>{deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}</span>
                    {!isProjectBoard && deal.paymentSummary && deal.paymentSummary.paidTotal > 0 ? (
                      <div className="mt-1">
                        <span className="inline-flex max-w-full items-center rounded-md border border-emerald-200/70 bg-emerald-50/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-emerald-700">
                          <span className="truncate">
                            {t("crm.projects.cardPaidAmountShort", {
                              amount: formatMoney(deal.paymentSummary.paidTotal, deal.currency),
                            })}
                          </span>
                        </span>
                      </div>
                    ) : null}
                  </td>
                  {isProjectBoard ? (
                    <>
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        {deal.paymentSummary ? (
                          deal.paymentSummary.hasContractAmount &&
                          deal.paymentSummary.paidPct !== null ? (
                            <div className="space-y-1">
                              <span className="text-[12px] font-medium tabular-nums text-neutral-900">
                                {formatMoney(deal.paymentSummary.paidTotal, deal.currency)} · {deal.paymentSummary.paidPct}%
                              </span>
                              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-neutral-100">
                                <div
                                  className="h-full rounded-full bg-emerald-600"
                                  style={{ width: `${deal.paymentSummary.paidPct}%` }}
                                />
                              </div>
                            </div>
                          ) : deal.paymentSummary.paidTotal > 0 ? (
                            <span className="text-[12px] font-medium tabular-nums text-emerald-700">
                              {formatMoney(deal.paymentSummary.paidTotal, deal.currency)}
                            </span>
                          ) : (
                            <span className="text-neutral-400">—</span>
                          )
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        {deal.checklistProgress && deal.checklistProgress.total > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-neutral-700">
                            <Check className="h-3 w-3 text-emerald-600" strokeWidth={2.5} aria-hidden="true" />
                            <span>
                              {deal.checklistProgress.done}/{deal.checklistProgress.total}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[12px] text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        {deadline && deadline.state !== "none" && deal.projectDueDate ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium tabular-nums ${
                              deadline.state === "overdue"
                                ? "bg-rose-50 text-[#cf0234]"
                                : deadline.state === "due_soon"
                                  ? "bg-amber-50 text-amber-800"
                                  : deadline.state === "completed"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-neutral-100 text-neutral-700"
                            }`}
                          >
                            <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{formatShortIsoDate(deal.projectDueDate, locale)}</span>
                          </span>
                        ) : (
                          <span className="text-[12px] text-neutral-400">—</span>
                        )}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-4 py-3 align-top">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
                        >
                          <span>{src.label}</span>
                        </span>
                        {deal.sourceLabel ? (
                          <p className="mt-1 max-w-[180px] truncate text-[11.5px] text-neutral-400">
                            <span>{deal.sourceLabel}</span>
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 align-top">
                        {currentStage?.stageType === "active" ? (
                          <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${light.textClass}`}>
                            <span className={`h-2 w-2 rounded-full ${light.dotClass}`} />
                            <span>{light.label}</span>
                          </span>
                        ) : currentStage?.stageType === "won" ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                              <span>{t("crm.filters.statusWon")}</span>
                            </span>
                            {deal.closedAt ? (
                              <p className="text-[11px] text-neutral-400">
                                <span>{formatWhen(deal.closedAt, nowMs, locale)}</span>
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-[#cf0234]">
                              <span>{t("crm.filters.statusLost")}</span>
                            </span>
                            {deal.lostReason ? (
                              <p className="max-w-[160px] truncate text-[11px] text-neutral-500">
                                <span>{localizeDefaultCrmLabel(deal.lostReason, locale)}</span>
                              </p>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </>
                  )}
                  <td className="px-4 py-3 align-top text-[12.5px] text-neutral-600">
                    <span>{deal.ownerName || "—"}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top text-[12.5px] tabular-nums text-neutral-500">
                    <span>{formatDealDate(deal.createdAt, locale) || formatWhen(deal.createdAt, nowMs, locale)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <PaginationBar
        totalCount={totalCount}
        page={page}
        pageSize={pageSize}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
