"use client";

import { Loader2, Lock } from "lucide-react";
import Link from "next/link";

import { formatMoney, formatWhen, sourceAppearance, trafficLightInfo } from "@/components/crm/crm-api";
import type { CrmDeal, CrmPipeline, CrmStage } from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type DealsListProps = {
  pipeline: CrmPipeline;
  deals: CrmDeal[];
  nowMs: number | null;
  hasMore: boolean;
  loadingMore: boolean;
  mode?: "default" | "closed";
  closedKind?: "won" | "lost";
  onLoadMore: () => void;
  onOpenDeal: (dealId: string) => void;
  onMoveDeal: (deal: CrmDeal, targetStage: CrmStage) => void;
};

export function DealsList({
  pipeline,
  deals,
  nowMs,
  hasMore,
  loadingMore,
  mode = "default",
  closedKind,
  onLoadMore,
  onOpenDeal,
  onMoveDeal,
}: DealsListProps) {
  const { locale, t } = useI18n();
  if (mode === "closed") {
    return (
      <div className="mt-4">
        <div className="overflow-x-auto rounded-2xl border border-zinc-200/80 bg-white">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.deals.colDeal")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.deals.colAmount")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.deals.colClosedAt")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.deals.colOwner")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{closedKind === "lost" ? t("crm.drawer.lostReasonLabel") : t("crm.deals.colStatus")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.deals.colSource")}</span>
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
                    className="cursor-pointer border-t border-zinc-100 transition-colors hover:bg-zinc-50/90"
                  >
                    <td className="px-4 py-3 align-top">
                      <p className="font-medium text-zinc-950">
                        <span>{deal.title}</span>
                      </p>
                      {deal.isLockedByPlan ? (
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <span className="select-none text-[12px] text-zinc-500 blur-[3px]" aria-hidden="true">
                            +7 (999) 555-35-35
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#cf0234]">
                            <Lock className="h-2.5 w-2.5" />
                            <span>{t("crm.deals.lockedLimitBadge")}</span>
                          </span>
                          <Link
                            href="/dashboard/billing?tab=sites"
                            onClick={(event) => event.stopPropagation()}
                            className="text-[11.5px] font-semibold text-[#cf0234] hover:underline"
                          >
                            <span>{t("crm.deals.unlockContactsCta")}</span>
                          </Link>
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[12px] text-zinc-500">
                          <span>
                            {[deal.contact?.name, deal.contact?.phone, deal.contact?.email]
                              .filter(Boolean)
                              .join(" · ") || t("crm.deals.noContact")}
                          </span>
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-top font-semibold text-zinc-950">
                      <span>{deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-top text-[12.5px] text-zinc-500">
                      <span>{formatWhen(deal.closedAt ?? deal.updatedAt, nowMs, locale)}</span>
                    </td>
                    <td className="px-4 py-3 align-top text-[12.5px] text-zinc-600">
                      <span>{deal.ownerName || "—"}</span>
                    </td>
                    <td className="px-4 py-3 align-top">
                      {isWon ? (
                        <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-700">
                          <span>{currentStage ? localizeDefaultCrmLabel(currentStage.name, locale) : t("crm.filters.statusWon")}</span>
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-[#cf0234]">
                          <span>{deal.lostReason ? localizeDefaultCrmLabel(deal.lostReason, locale) : t("crm.deals.noReason")}</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
                      >
                        <span>{src.label}</span>
                      </span>
                      {deal.sourceLabel ? (
                        <p className="mt-1 max-w-[180px] truncate text-[11.5px] text-zinc-400">
                          <span>{deal.sourceLabel}</span>
                        </p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {hasMore ? (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-60"
            >
              {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{loadingMore ? t("common.loading") : t("crm.deals.loadMore")}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mt-4">
      <div className="overflow-x-auto rounded-2xl border border-zinc-200/80 bg-white">
        <table className="w-full min-w-[780px] text-left text-sm">
          <thead className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colDeal")}</span>
              </th>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colStage")}</span>
              </th>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colAmount")}</span>
              </th>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colSource")}</span>
              </th>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colTask")}</span>
              </th>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colOwner")}</span>
              </th>
              <th className="px-4 py-3 font-medium">
                <span>{t("crm.deals.colCreated")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {deals.map((deal) => {
              const currentStage =
                pipeline.stages.find((stage) => stage.id === deal.stageId) ?? pipeline.stages[0];
              const src = sourceAppearance(deal.source, locale);
              const light = trafficLightInfo(deal.nextTaskAt, nowMs, locale);

              return (
                <tr
                  key={deal.id}
                  onClick={() => onOpenDeal(deal.id)}
                  className="cursor-pointer border-t border-zinc-100 transition-colors hover:bg-zinc-50/90"
                >
                  <td className="px-4 py-3 align-top">
                    <p className="font-medium text-zinc-950">
                      <span>{deal.title}</span>
                    </p>
                    {deal.isLockedByPlan ? (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="select-none text-[12px] text-zinc-500 blur-[3px]" aria-hidden="true">
                          +7 (999) 555-35-35
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#cf0234]">
                          <Lock className="h-2.5 w-2.5" />
                          <span>{t("crm.deals.lockedLimitBadge")}</span>
                        </span>
                        <Link
                          href="/dashboard/billing?tab=sites"
                          onClick={(event) => event.stopPropagation()}
                          className="text-[11.5px] font-semibold text-[#cf0234] hover:underline"
                        >
                          <span>{t("crm.deals.unlockContactsCta")}</span>
                        </Link>
                      </div>
                    ) : (
                      <p className="mt-0.5 text-[12px] text-zinc-500">
                        <span>
                          {[deal.contact?.name, deal.contact?.phone, deal.contact?.email]
                            .filter(Boolean)
                            .join(" · ") || t("crm.deals.noContact")}
                        </span>
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top" onClick={(event) => event.stopPropagation()}>
                    <select
                      aria-label={t("crm.deals.colStage")}
                      value={deal.stageId}
                      onChange={(event) => {
                        const target = pipeline.stages.find((s) => s.id === event.target.value);
                        if (target && target.id !== deal.stageId) onMoveDeal(deal, target);
                      }}
                      className="h-8 max-w-[180px] cursor-pointer rounded-full border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-900 outline-none"
                      style={
                        currentStage
                          ? { borderLeftColor: currentStage.color, borderLeftWidth: "3px" }
                          : undefined
                      }
                    >
                      {pipeline.stages.map((stage) => (
                        <option key={stage.id} value={stage.id}>
                          {localizeDefaultCrmLabel(stage.name, locale)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top font-semibold text-zinc-950">
                    <span>{deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}</span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
                    >
                      <span>{src.label}</span>
                    </span>
                    {deal.sourceLabel ? (
                      <p className="mt-1 max-w-[180px] truncate text-[11.5px] text-zinc-400">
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
                          <p className="text-[11px] text-zinc-400">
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
                          <p className="max-w-[160px] truncate text-[11px] text-zinc-500">
                            <span>{localizeDefaultCrmLabel(deal.lostReason, locale)}</span>
                          </p>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top text-[12.5px] text-zinc-600">
                    <span>{deal.ownerName || "—"}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top text-[12.5px] text-zinc-500">
                    <span>{formatWhen(deal.createdAt, nowMs, locale)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {hasMore ? (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-60"
          >
            {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{loadingMore ? t("common.loading") : t("crm.deals.loadMore")}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
