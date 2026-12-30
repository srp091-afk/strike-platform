"use client";

import { ArrowLeft, Loader2, PhoneCall } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch, sourceAppearance } from "@/components/crm/crm-api";
import type { CrmTeamMember } from "@/lib/crm/phase3-types";
import type { CrmAnalyticsPeriod, CrmAnalyticsResponse } from "@/lib/crm/phase5-types";
import { formatMultiCurrencyAmounts } from "@/lib/crm/projects";
import type { CrmPipeline } from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

const PERIOD_IDS: CrmAnalyticsPeriod[] = ["7d", "30d", "90d", "all"];

export function AnalyticsView({
  pipelines,
  initialPipelineId,
  defaultCurrency = "USD",
  teamMembers,
  onBackToDeals,
}: {
  pipelines: CrmPipeline[];
  initialPipelineId: string;
  defaultCurrency?: string;
  teamMembers: CrmTeamMember[];
  onBackToDeals: () => void;
}) {
  const { locale, t } = useI18n();
  const [pipelineId, setPipelineId] = useState(() => {
    if (initialPipelineId && pipelines.some((p) => p.id === initialPipelineId)) {
      return initialPipelineId;
    }
    return pipelines[0]?.id || "";
  });
  const [period, setPeriod] = useState<CrmAnalyticsPeriod>("30d");
  const [ownerId, setOwnerId] = useState("");
  const [data, setData] = useState<CrmAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (pipelineId) params.set("pipelineId", pipelineId);
    params.set("period", period);
    if (ownerId) params.set("ownerId", ownerId);

    void crmFetch<CrmAnalyticsResponse>(`/api/crm/analytics?${params.toString()}`, {
      signal: controller.signal,
    })
      .then((res) => {
        setData(res);
        setError("");
        setLoading(false);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.errors.loadAnalytics"));
        setLoading(false);
      });

    return () => controller.abort();
  }, [pipelineId, period, ownerId, t]);

  const maxReached = Math.max(
    1,
    ...(data?.funnelStages.map((s) => s.reachedCount) ?? [1]),
  );
  const maxLostCount = Math.max(
    1,
    ...(data?.lostReasons.map((r) => r.count) ?? [1]),
  );

  return (
    <div className="mt-5 space-y-5">
      {/* Панель фильтров */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToDeals}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("crm.analytics.backToDeals")}</span>
          </button>

          <select
            value={pipelineId}
            onChange={(e) => {
              setLoading(true);
              setPipelineId(e.target.value);
            }}
            className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] font-medium text-neutral-900 outline-none"
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {localizeDefaultCrmLabel(p.name, locale)}
              </option>
            ))}
          </select>

          <div className="flex rounded-xl border border-neutral-200 bg-[#ffffff] p-0.5">
            {PERIOD_IDS.map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => {
                  setLoading(true);
                  setPeriod(pid);
                }}
                className={`cursor-pointer rounded-lg px-2.5 py-1 text-[12px] transition-colors ${
                  period === pid
                    ? "bg-neutral-900 font-medium text-[#ffffff]"
                    : "text-neutral-600 hover:text-neutral-950"
                }`}
              >
                <span>{t(`crm.periods.${pid}` as "crm.periods.all")}</span>
              </button>
            ))}
          </div>

          {teamMembers.length > 0 ? (
            <select
              value={ownerId}
              onChange={(e) => {
                setLoading(true);
                setOwnerId(e.target.value);
              }}
              className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] text-neutral-700 outline-none"
            >
              <option value="">{t("crm.analytics.allTeam")}</option>
              {teamMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
              <option value="unassigned">{t("crm.deals.unassigned")}</option>
            </select>
          ) : null}
        </div>
      </div>

      {loading && !data ? (
        <div className="flex items-center gap-2 py-8 text-sm text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("crm.analytics.calculating")}</span>
        </div>
      ) : null}

      {error ? <p className="text-sm text-[#cf0234]">{error}</p> : null}

      {data ? (
        <>
          {/* Верхний ряд KPI (6 карточек) */}
          <div className="grid grid-cols-2 gap-4 rounded-2xl border border-neutral-200/80 bg-[#ffffff] px-5 py-4 font-sans lg:grid-cols-6">
            <KpiMetric
              label={t("crm.analytics.totalDeals")}
              value={String(data.summary.totalDeals)}
              sub={t("crm.analytics.openSub", { count: data.summary.openDeals })}
            />
            <KpiMetric
              label={t("crm.analytics.wonDeals")}
              value={String(data.summary.wonDeals)}
              sub={formatMultiCurrencyAmounts(
                data.summary.wonByCurrency,
                data.summary.wonAmount,
                defaultCurrency,
              )}
              accent
            />
            <KpiMetric
              label={t("crm.analytics.paidAllStages")}
              value={formatMultiCurrencyAmounts(
                data.summary.paidByCurrency,
                data.summary.paidAmount,
                defaultCurrency,
              )}
              sub={t("crm.analytics.paidAllStagesSub")}
              paidTone={
                data.summary.paidAmount > 0 ||
                Object.values(data.summary.paidByCurrency ?? {}).some((v) => v > 0)
              }
            />
            <KpiMetric
              label={t("crm.analytics.conversion")}
              value={`${data.summary.conversionRate}%`}
              sub={t("crm.analytics.wonVsClosedSub", { rate: data.summary.wonVsClosedRate })}
            />
            <KpiMetric
              label={t("crm.analytics.avgDeal")}
              value={formatMultiCurrencyAmounts(
                data.summary.avgCheckByCurrency,
                data.summary.avgCheck,
                defaultCurrency,
              )}
              sub={t("crm.analytics.inPipelineSub", {
                amount: formatMultiCurrencyAmounts(
                  data.summary.openByCurrency,
                  data.summary.openAmount,
                  defaultCurrency,
                ),
              })}
            />
            <KpiMetric
              label={t("crm.analytics.avgCycle")}
              value={t("crm.analytics.daysShort", { count: data.summary.avgCycleDays })}
              sub={t("crm.analytics.lostSub", { count: data.summary.lostDeals })}
            />
          </div>

          {data.summary.callsTotal > 0 ? (
            <div className="flex flex-wrap items-center gap-6 rounded-2xl border border-neutral-200/80 bg-[#ffffff] px-5 py-3 text-[13px]">
              <div className="flex items-center gap-2 font-semibold text-neutral-900">
                <PhoneCall className="h-4 w-4 text-[#cf0234]" />
                <span>{t("crm.analytics.telephonyTitle")}</span>
              </div>
              <span className="text-neutral-600">
                {t("crm.analytics.callsTotal")} <strong className="text-neutral-950">{data.summary.callsTotal}</strong>
              </span>
              <span className="text-neutral-600">
                {t("crm.analytics.callsMissed")}{" "}
                <strong className="text-[#cf0234]">{data.summary.callsMissed}</strong>
              </span>
              <span className="text-neutral-600">
                {t("crm.analytics.callsAvgDur")}{" "}
                <strong className="text-neutral-950">
                  {data.summary.callsAvgDurationSec} {t("crm.drawer.secShort")}
                </strong>
              </span>
            </div>
          ) : null}

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Воронка по этапам */}
            <section className="rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5">
              <h3 className="text-[15px] font-semibold text-neutral-950">
                <span>{t("crm.analytics.funnelTitle")}</span>
              </h3>
              <p className="mt-0.5 text-[12px] text-neutral-500">
                <span>{t("crm.analytics.funnelSubtitle")}</span>
              </p>

              <div className="mt-4 space-y-3">
                {data.funnelStages.map((stage) => {
                  const widthPct = Math.max(
                    stage.reachedCount > 0 ? 6 : 0,
                    Math.round((stage.reachedCount / maxReached) * 100),
                  );
                  return (
                    <div key={stage.stageId} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: stage.color }}
                          />
                          <span className="truncate font-medium text-neutral-900">
                            {localizeDefaultCrmLabel(stage.name, locale)}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 text-[12px] tabular-nums text-neutral-500">
                          <span>
                            {stage.currentCount} (
                            {formatMultiCurrencyAmounts(
                              stage.currentByCurrency,
                              stage.currentAmount,
                              defaultCurrency,
                            )}
                            )
                          </span>
                          <span className="w-12 text-right font-semibold text-neutral-900">
                            {stage.stepConversionPct}%
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-100">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${widthPct}%`,
                            backgroundColor:
                              stage.stageType === "won" ? "#059669" : stage.color || "#111113",
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Причины отказов */}
            <section className="rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-950">
                    <span>{t("crm.analytics.lostReasonsTitle")}</span>
                  </h3>
                  <p className="mt-0.5 text-[12px] text-neutral-500">
                    <span>{t("crm.analytics.lostReasonsSubtitle")}</span>
                  </p>
                </div>
                {data.summary.lostAmount > 0 ? (
                  <span className="text-[13px] font-semibold tabular-nums text-[#cf0234]">
                    {formatMultiCurrencyAmounts(
                      data.summary.lostByCurrency,
                      data.summary.lostAmount,
                      defaultCurrency,
                    )}
                  </span>
                ) : null}
              </div>

              {data.lostReasons.length === 0 ? (
                <p className="mt-6 text-center text-[13px] text-neutral-400">
                  <span>{t("crm.analytics.noLostDeals")}</span>
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {data.lostReasons.map((item) => {
                    const widthPct = Math.max(8, Math.round((item.count / maxLostCount) * 100));
                    return (
                      <div key={item.reason} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                          <span className="truncate font-medium text-neutral-900">
                            {localizeDefaultCrmLabel(item.reason, locale)}
                          </span>
                          <span className="shrink-0 text-[12px] tabular-nums text-neutral-500">
                            {item.count} ({item.sharePct}%) ·{" "}
                            {formatMultiCurrencyAmounts(
                              item.byCurrency,
                              item.amount,
                              defaultCurrency,
                            )}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-100">
                          <div
                            className="h-full rounded-full bg-[#cf0234]/85"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Источники лидов */}
            <section className="rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5">
              <h3 className="text-[15px] font-semibold text-neutral-950">
                <span>{t("crm.analytics.sourcesTitle")}</span>
              </h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-neutral-100 text-[11px] uppercase tracking-wider text-neutral-400">
                      <th className="py-2 font-medium">
                        <span>{t("crm.deals.colSource")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.colLeads")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.colSales")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.colCr")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.revenue")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.bySource.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-neutral-400">
                          <span>{t("crm.analytics.noData")}</span>
                        </td>
                      </tr>
                    ) : (
                      data.bySource.map((row) => (
                        <tr key={row.source}>
                          <td className="py-2 font-medium text-neutral-900">
                            <span>{sourceAppearance(row.source, locale).label}</span>
                          </td>
                          <td className="py-2 text-right text-neutral-600">{row.total}</td>
                          <td className="py-2 text-right text-neutral-600">{row.won}</td>
                          <td className="py-2 text-right font-medium text-neutral-900">
                            {row.conversionPct}%
                          </td>
                          <td className="py-2 text-right font-semibold tabular-nums text-emerald-700">
                            {formatMultiCurrencyAmounts(
                              row.wonByCurrency,
                              row.wonAmount,
                              defaultCurrency,
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Команда */}
            <section className="rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5">
              <h3 className="text-[15px] font-semibold text-neutral-950">
                <span>{t("crm.analytics.managersTitle")}</span>
              </h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-neutral-100 text-[11px] uppercase tracking-wider text-neutral-400">
                      <th className="py-2 font-medium">
                        <span>{t("crm.analytics.colManager")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.colInProgress")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.colWon")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.revenue")}</span>
                      </th>
                      <th className="py-2 text-right font-medium">
                        <span>{t("crm.analytics.colOverdueTasks")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.byOwner.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-neutral-400">
                          <span>{t("crm.analytics.noData")}</span>
                        </td>
                      </tr>
                    ) : (
                      data.byOwner.map((row) => (
                        <tr key={row.ownerId ?? "unassigned"}>
                          <td className="py-2 font-medium text-neutral-900">
                            <span>{row.ownerName || t("crm.deals.unassigned")}</span>
                          </td>
                          <td className="py-2 text-right text-neutral-600">{row.openCount}</td>
                          <td className="py-2 text-right text-neutral-600">{row.wonCount}</td>
                          <td className="py-2 text-right font-semibold tabular-nums text-emerald-700">
                            {formatMultiCurrencyAmounts(
                              row.wonByCurrency,
                              row.wonAmount,
                              defaultCurrency,
                            )}
                          </td>
                          <td className="py-2 text-right">
                            <span
                              className={
                                row.overdueTasksCount > 0
                                  ? "font-semibold text-[#cf0234]"
                                  : "text-neutral-500"
                              }
                            >
                              {row.overdueTasksCount}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Эффективность ИИ-агентов */}
          <section className="rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5">
            <div>
              <h3 className="text-[15px] font-semibold text-neutral-950">
                <span>{t("crm.analytics.agentsTitle")}</span>
              </h3>
              <p className="mt-0.5 text-[12px] text-neutral-500">
                <span>{t("crm.analytics.agentsSubtitle")}</span>
              </p>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-neutral-100 text-[11px] uppercase tracking-wider text-neutral-400">
                    <th className="py-2 font-medium">
                      <span>{t("crm.analytics.colAgent")}</span>
                    </th>
                    <th className="py-2 text-right font-medium">
                      <span>{t("crm.analytics.colTotalDeals")}</span>
                    </th>
                    <th className="py-2 text-right font-medium">
                      <span>{t("crm.analytics.colInProgress")}</span>
                    </th>
                    <th className="py-2 text-right font-medium">
                      <span>{t("crm.analytics.colWon")}</span>
                    </th>
                    <th className="py-2 text-right font-medium">
                      <span>{t("crm.analytics.colConversion")}</span>
                    </th>
                    <th className="py-2 text-right font-medium">
                      <span>{t("crm.analytics.colWonAmount")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.byAgent.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-neutral-400">
                        <span>{t("crm.analytics.noAgentDeals")}</span>
                      </td>
                    </tr>
                  ) : (
                    data.byAgent.map((row) => (
                      <tr key={row.agentId}>
                        <td className="py-2 font-medium text-neutral-900">
                          <span>{row.agentName}</span>
                        </td>
                        <td className="py-2 text-right tabular-nums text-neutral-600">
                          {row.totalDeals}
                        </td>
                        <td className="py-2 text-right tabular-nums text-neutral-600">
                          {row.openDeals}
                        </td>
                        <td className="py-2 text-right tabular-nums text-neutral-600">
                          {row.wonDeals}
                        </td>
                        <td className="py-2 text-right font-medium tabular-nums text-neutral-900">
                          {row.conversionPct}%
                        </td>
                        <td className="py-2 text-right font-semibold tabular-nums text-emerald-700">
                          {formatMultiCurrencyAmounts(
                            row.wonByCurrency,
                            row.wonAmount,
                            defaultCurrency,
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function KpiMetric({
  label,
  value,
  sub,
  accent,
  paidTone,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
  paidTone?: boolean;
}) {
  return (
    <div className="min-w-0 font-sans">
      <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
        <span>{label}</span>
      </p>
      <p
        className={`mt-1 text-[20px] font-semibold tracking-tight tabular-nums ${
          accent
            ? "text-[#cf0234]"
            : paidTone
              ? "text-emerald-700"
              : "text-neutral-950"
        }`}
      >
        {value}
      </p>
      {sub ? (
        <p className="mt-0.5 text-[12px] tabular-nums text-neutral-500">
          <span>{sub}</span>
        </p>
      ) : null}
    </div>
  );
}
