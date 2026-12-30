import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureDefaultPipelineCore, isMissingAgentIdColumnError } from "@/lib/crm/core";
import { isCrmUuid, normalizeAmount, normalizeCurrency } from "@/lib/crm/normalize";
import { isCrmPhase3TableMissingError } from "@/lib/crm/phase3";
import { applyCurrencyAmountDelta, filterPipelinesByKind } from "@/lib/crm/projects";
import {
  type CrmAnalyticsAgentRow,
  type CrmAnalyticsLostReasonRow,
  type CrmAnalyticsOwnerRow,
  type CrmAnalyticsPeriod,
  type CrmAnalyticsResponse,
  type CrmAnalyticsSourceRow,
  type CrmAnalyticsStageRow,
} from "@/lib/crm/phase5-types";
import { isCrmTelephonyMissingError } from "@/lib/crm/telephony/service";
import type { CrmPipeline } from "@/lib/crm/types";

export type AnalyticsDealRow = {
  id: string;
  stageId: string;
  amount: number;
  currency?: string | null;
  paidAmount?: number | null;
  source: string;
  lostReason: string | null;
  ownerId: string | null;
  ownerName: string | null;
  agentId?: string | null;
  agentName?: string | null;
  createdAt: string;
  closedAt: string | null;
};

export type AnalyticsCallRow = {
  id: string;
  status: string;
  durationSec: number;
};

const SOURCE_LABELS: Record<string, string> = {
  manual: "Вручную",
  site: "Сайты STRIKE",
  quiz: "Квизы",
  voice_agent: "Голосовой агент",
  chat_agent: "Мессенджеры и чаты",
  telephony: "Телефония (SIP)",
  js_snippet: "Форма сайта (JS)",
  tilda: "Tilda",
  webflow: "Webflow",
  wordpress: "WordPress / CF7",
  taplink: "Taplink",
  custom_webhook: "Внешний Webhook",
  webhook: "REST API / Webhook",
  import: "Импорт CSV",
};

function round1(num: number): number {
  return Math.round(num * 10) / 10;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s || null;
}

export function computeCrmAnalytics(input: {
  pipeline: CrmPipeline;
  deals: AnalyticsDealRow[];
  overdueTasksByOwner?: Map<string, number>;
  paidByDealId?: ReadonlyMap<string, number>;
  calls?: AnalyticsCallRow[];
  period: CrmAnalyticsPeriod;
}): CrmAnalyticsResponse {
  const stagesById = new Map(input.pipeline.stages.map((s) => [s.id, s]));

  let openDeals = 0;
  let openAmount = 0;
  let openByCurrency: Record<string, number> = {};
  let wonDeals = 0;
  let wonAmount = 0;
  let wonByCurrency: Record<string, number> = {};
  const wonCountByCurrency: Record<string, number> = {};
  let lostDeals = 0;
  let lostAmount = 0;
  let lostByCurrency: Record<string, number> = {};
  let paidAmount = 0;
  let paidByCurrency: Record<string, number> = {};
  let paidDealsCount = 0;
  let cycleDaysSum = 0;
  let cycleDaysCount = 0;

  const currentByStage = new Map<
    string,
    { count: number; amount: number; byCurrency: Record<string, number> }
  >();
  const lostReasonBuckets = new Map<
    string,
    { count: number; amount: number; byCurrency: Record<string, number> }
  >();
  const sourceBuckets = new Map<
    string,
    { total: number; won: number; wonAmount: number; wonByCurrency: Record<string, number> }
  >();
  const ownerBuckets = new Map<
    string,
    {
      ownerId: string | null;
      ownerName: string;
      openCount: number;
      wonCount: number;
      wonAmount: number;
      wonByCurrency: Record<string, number>;
    }
  >();
  const agentBuckets = new Map<
    string,
    {
      agentId: string;
      agentName: string;
      totalDeals: number;
      openDeals: number;
      wonDeals: number;
      lostDeals: number;
      wonAmount: number;
      wonByCurrency: Record<string, number>;
    }
  >();

  for (const deal of input.deals) {
    const stage = stagesById.get(deal.stageId);
    const stageType = stage?.stageType ?? "active";
    const amount = Number.isFinite(deal.amount) ? deal.amount : 0;
    const currency = normalizeCurrency(deal.currency, "USD");

    const stageAgg = currentByStage.get(deal.stageId) ?? {
      count: 0,
      amount: 0,
      byCurrency: {},
    };
    stageAgg.count += 1;
    stageAgg.amount += amount;
    stageAgg.byCurrency = applyCurrencyAmountDelta(stageAgg.byCurrency, currency, amount);
    currentByStage.set(deal.stageId, stageAgg);

    const srcKey = str(deal.source) || "manual";
    const srcAgg = sourceBuckets.get(srcKey) ?? {
      total: 0,
      won: 0,
      wonAmount: 0,
      wonByCurrency: {},
    };
    srcAgg.total += 1;

    const ownerKey = deal.ownerId || "unassigned";
    const ownerAgg = ownerBuckets.get(ownerKey) ?? {
      ownerId: deal.ownerId,
      ownerName: str(deal.ownerName) || (deal.ownerId ? "Менеджер" : "Не назначен"),
      openCount: 0,
      wonCount: 0,
      wonAmount: 0,
      wonByCurrency: {},
    };

    const dealAgentId = str(deal.agentId);
    const agentAgg = dealAgentId
      ? agentBuckets.get(dealAgentId) ?? {
          agentId: dealAgentId,
          agentName: str(deal.agentName) || dealAgentId.slice(0, 8),
          totalDeals: 0,
          openDeals: 0,
          wonDeals: 0,
          lostDeals: 0,
          wonAmount: 0,
          wonByCurrency: {},
        }
      : null;
    if (agentAgg) {
      agentAgg.totalDeals += 1;
    }

    if (stageType !== "lost") {
      const rawPaid =
        typeof deal.paidAmount === "number" && Number.isFinite(deal.paidAmount)
          ? deal.paidAmount
          : input.paidByDealId?.get(deal.id) ?? 0;
      const safePaid = rawPaid > 0 ? Math.round(rawPaid * 100) / 100 : 0;
      if (safePaid > 0) {
        paidDealsCount += 1;
        paidAmount = Math.round((paidAmount + safePaid) * 100) / 100;
        paidByCurrency = applyCurrencyAmountDelta(paidByCurrency, currency, safePaid);
      }
    }

    if (stageType === "won") {
      wonDeals += 1;
      wonAmount += amount;
      wonByCurrency = applyCurrencyAmountDelta(wonByCurrency, currency, amount);
      wonCountByCurrency[currency] = (wonCountByCurrency[currency] ?? 0) + 1;
      srcAgg.won += 1;
      srcAgg.wonAmount += amount;
      srcAgg.wonByCurrency = applyCurrencyAmountDelta(srcAgg.wonByCurrency, currency, amount);
      ownerAgg.wonCount += 1;
      ownerAgg.wonAmount += amount;
      ownerAgg.wonByCurrency = applyCurrencyAmountDelta(ownerAgg.wonByCurrency, currency, amount);
      if (agentAgg) {
        agentAgg.wonDeals += 1;
        agentAgg.wonAmount += amount;
        agentAgg.wonByCurrency = applyCurrencyAmountDelta(agentAgg.wonByCurrency, currency, amount);
      }

      if (deal.closedAt && deal.createdAt) {
        const startMs = Date.parse(deal.createdAt);
        const endMs = Date.parse(deal.closedAt);
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
          cycleDaysSum += (endMs - startMs) / 86_400_000;
          cycleDaysCount += 1;
        }
      }
    } else if (stageType === "lost") {
      lostDeals += 1;
      lostAmount += amount;
      lostByCurrency = applyCurrencyAmountDelta(lostByCurrency, currency, amount);
      if (agentAgg) {
        agentAgg.lostDeals += 1;
      }
      const reason = str(deal.lostReason) || "Причина не указана";
      const rAgg = lostReasonBuckets.get(reason) ?? { count: 0, amount: 0, byCurrency: {} };
      rAgg.count += 1;
      rAgg.amount += amount;
      rAgg.byCurrency = applyCurrencyAmountDelta(rAgg.byCurrency, currency, amount);
      lostReasonBuckets.set(reason, rAgg);
    } else {
      openDeals += 1;
      openAmount += amount;
      openByCurrency = applyCurrencyAmountDelta(openByCurrency, currency, amount);
      ownerAgg.openCount += 1;
      if (agentAgg) {
        agentAgg.openDeals += 1;
      }
    }

    sourceBuckets.set(srcKey, srcAgg);
    ownerBuckets.set(ownerKey, ownerAgg);
    if (agentAgg) {
      agentBuckets.set(agentAgg.agentId, agentAgg);
    }
  }

  const totalDeals = input.deals.length;
  const closedCount = wonDeals + lostDeals;
  const conversionRate = totalDeals > 0 ? round1((wonDeals / totalDeals) * 100) : 0;
  const wonVsClosedRate = closedCount > 0 ? round1((wonDeals / closedCount) * 100) : 0;
  const avgCheck = wonDeals > 0 ? Math.round(wonAmount / wonDeals) : 0;
  const avgCheckByCurrency: Record<string, number> = {};
  for (const [code, wonSum] of Object.entries(wonByCurrency)) {
    const count = wonCountByCurrency[code] ?? 0;
    if (count > 0) {
      avgCheckByCurrency[code] = Math.round(wonSum / count);
    }
  }
  const avgCycleDays = cycleDaysCount > 0 ? round1(cycleDaysSum / cycleDaysCount) : 0;

  // Funnel stages (ordered active + won stages)
  const orderedLinearStages = [...input.pipeline.stages]
    .filter((s) => s.stageType !== "lost")
    .sort((a, b) => a.position - b.position);

  const funnelStages: CrmAnalyticsStageRow[] = orderedLinearStages.map((stage, idx) => {
    const current = currentByStage.get(stage.id) ?? { count: 0, amount: 0, byCurrency: {} };
    const reachedCount = orderedLinearStages
      .slice(idx)
      .reduce((acc, s) => acc + (currentByStage.get(s.id)?.count ?? 0), 0);
    const prevReached =
      idx === 0
        ? reachedCount
        : orderedLinearStages
            .slice(idx - 1)
            .reduce((acc, s) => acc + (currentByStage.get(s.id)?.count ?? 0), 0);
    const stepConversionPct =
      idx === 0
        ? reachedCount > 0
          ? 100
          : 0
        : prevReached > 0
          ? Math.min(100, round1((reachedCount / prevReached) * 100))
          : 0;

    return {
      stageId: stage.id,
      name: stage.name,
      color: stage.color,
      stageType: stage.stageType,
      currentCount: current.count,
      currentAmount: Math.round(current.amount * 100) / 100,
      currentByCurrency: current.byCurrency,
      reachedCount,
      stepConversionPct,
    };
  });

  const lostReasons: CrmAnalyticsLostReasonRow[] = [...lostReasonBuckets.entries()]
    .map(([reason, agg]) => ({
      reason,
      count: agg.count,
      amount: Math.round(agg.amount * 100) / 100,
      byCurrency: agg.byCurrency,
      sharePct: lostDeals > 0 ? round1((agg.count / lostDeals) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || b.amount - a.amount);

  const bySource: CrmAnalyticsSourceRow[] = [...sourceBuckets.entries()]
    .map(([source, agg]) => ({
      source,
      label: SOURCE_LABELS[source] ?? source,
      total: agg.total,
      won: agg.won,
      wonAmount: Math.round(agg.wonAmount * 100) / 100,
      wonByCurrency: agg.wonByCurrency,
      conversionPct: agg.total > 0 ? round1((agg.won / agg.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total || b.wonAmount - a.wonAmount);

  const overdueMap = input.overdueTasksByOwner ?? new Map<string, number>();
  const byOwner: CrmAnalyticsOwnerRow[] = [...ownerBuckets.entries()]
    .map(([key, agg]) => ({
      ownerId: agg.ownerId,
      ownerName: agg.ownerName,
      openCount: agg.openCount,
      wonCount: agg.wonCount,
      wonAmount: Math.round(agg.wonAmount * 100) / 100,
      wonByCurrency: agg.wonByCurrency,
      overdueTasksCount: overdueMap.get(key) ?? 0,
    }))
    .sort((a, b) => b.wonAmount - a.wonAmount || b.openCount - a.openCount);

  const byAgent: CrmAnalyticsAgentRow[] = [...agentBuckets.values()]
    .map((agg) => ({
      agentId: agg.agentId,
      agentName: agg.agentName,
      totalDeals: agg.totalDeals,
      openDeals: agg.openDeals,
      wonDeals: agg.wonDeals,
      lostDeals: agg.lostDeals,
      conversionPct: agg.totalDeals > 0 ? round1((agg.wonDeals / agg.totalDeals) * 100) : 0,
      wonAmount: Math.round(agg.wonAmount * 100) / 100,
      wonByCurrency: agg.wonByCurrency,
    }))
    .sort(
      (a, b) =>
        b.totalDeals - a.totalDeals ||
        b.wonAmount - a.wonAmount ||
        a.agentName.localeCompare(b.agentName, "ru"),
    );

  const calls = input.calls ?? [];
  const callsTotal = calls.length;
  const callsMissed = calls.filter((c) => c.status === "missed").length;
  const callsWithDur = calls.filter((c) => c.durationSec > 0);
  const callsAvgDurationSec =
    callsWithDur.length > 0
      ? Math.round(
          callsWithDur.reduce((sum, c) => sum + c.durationSec, 0) / callsWithDur.length,
        )
      : 0;

  return {
    pipelineId: input.pipeline.id,
    pipelineName: input.pipeline.name,
    period: input.period,
    summary: {
      totalDeals,
      openDeals,
      openAmount: Math.round(openAmount * 100) / 100,
      openByCurrency,
      wonDeals,
      wonAmount: Math.round(wonAmount * 100) / 100,
      wonByCurrency,
      lostDeals,
      lostAmount: Math.round(lostAmount * 100) / 100,
      lostByCurrency,
      conversionRate,
      wonVsClosedRate,
      avgCheck,
      avgCheckByCurrency,
      paidAmount,
      paidByCurrency,
      paidDealsCount,
      avgCycleDays,
      callsTotal,
      callsMissed,
      callsAvgDurationSec,
    },
    funnelStages,
    lostReasons,
    bySource,
    byOwner,
    byAgent,
  };
}

function resolvePeriodBounds(
  period: CrmAnalyticsPeriod,
  dateFrom?: string | null,
  dateTo?: string | null,
): { fromIso: string | null; toIso: string | null } {
  const now = new Date();
  if (period === "7d") {
    return {
      fromIso: new Date(now.getTime() - 7 * 86_400_000).toISOString(),
      toIso: null,
    };
  }
  if (period === "30d") {
    return {
      fromIso: new Date(now.getTime() - 30 * 86_400_000).toISOString(),
      toIso: null,
    };
  }
  if (period === "90d") {
    return {
      fromIso: new Date(now.getTime() - 90 * 86_400_000).toISOString(),
      toIso: null,
    };
  }
  if (period === "custom") {
    return {
      fromIso: dateFrom && !Number.isNaN(Date.parse(dateFrom)) ? new Date(dateFrom).toISOString() : null,
      toIso: dateTo && !Number.isNaN(Date.parse(dateTo)) ? new Date(dateTo).toISOString() : null,
    };
  }
  return { fromIso: null, toIso: null };
}

export async function loadCrmAnalyticsCore(
  supabase: SupabaseClient,
  userId: string,
  params: {
    pipelineId?: string | null;
    period?: CrmAnalyticsPeriod;
    dateFrom?: string | null;
    dateTo?: string | null;
    ownerId?: string | null;
  },
): Promise<CrmAnalyticsResponse> {
  const period = params.period ?? "30d";
  const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(supabase, userId);
  const salesPipelines = filterPipelinesByKind(pipelines, "sales");
  const effectiveDefault =
    salesPipelines.find((p) => p.isDefault) ?? salesPipelines[0] ?? defaultPipeline;
  const pipeline =
    (params.pipelineId && isCrmUuid(params.pipelineId)
      ? salesPipelines.find((p) => p.id === params.pipelineId)
      : null) ?? effectiveDefault;

  const { fromIso, toIso } = resolvePeriodBounds(period, params.dateFrom, params.dateTo);

  const buildDealsQuery = (withAgentId: boolean) => {
    let qBuilder = supabase
      .from("crm_deals")
      .select(
        withAgentId
          ? "id, stage_id, amount, currency, source, lost_reason, owner_id, owner_name, agent_id, created_at, closed_at"
          : "id, stage_id, amount, currency, source, lost_reason, owner_id, owner_name, created_at, closed_at",
      )
      .eq("user_id", userId)
      .eq("pipeline_id", pipeline.id)
      .limit(5000);

    if (fromIso) qBuilder = qBuilder.gte("created_at", fromIso);
    if (toIso) qBuilder = qBuilder.lte("created_at", toIso);
    if (params.ownerId === "unassigned") {
      qBuilder = qBuilder.is("owner_id", null);
    } else if (params.ownerId && isCrmUuid(params.ownerId)) {
      qBuilder = qBuilder.eq("owner_id", params.ownerId);
    }
    return qBuilder;
  };

  let callsQuery = supabase
    .from("crm_calls")
    .select("id, status, duration_sec")
    .eq("user_id", userId)
    .limit(5000);
  if (fromIso) callsQuery = callsQuery.gte("started_at", fromIso);
  if (toIso) callsQuery = callsQuery.lte("started_at", toIso);
  if (params.ownerId && isCrmUuid(params.ownerId)) {
    callsQuery = callsQuery.eq("owner_id", params.ownerId);
  }

  const nowIso = new Date().toISOString();
  const tasksQuery = supabase
    .from("crm_tasks")
    .select("assignee_id")
    .eq("user_id", userId)
    .is("completed_at", null)
    .lt("due_at", nowIso)
    .limit(2000);

  const [initialDealsRes, callsRes, tasksRes] = await Promise.all([
    buildDealsQuery(true),
    callsQuery,
    tasksQuery,
  ]);
  let dealsRes = initialDealsRes;
  if (dealsRes.error && isMissingAgentIdColumnError(dealsRes.error.message)) {
    dealsRes = (await buildDealsQuery(false)) as unknown as typeof dealsRes;
  }
  if (dealsRes.error) throw new Error(dealsRes.error.message);

  const rawDealRows = (dealsRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  const uniqueAgentIds = [
    ...new Set(
      rawDealRows
        .map((r) => str(r.agent_id))
        .filter((id) => isCrmUuid(id)),
    ),
  ];
  const agentNameById = new Map<string, string>();
  if (uniqueAgentIds.length > 0) {
    const agentsRes = await supabase
      .from("agents")
      .select("id, name")
      .eq("user_id", userId)
      .in("id", uniqueAgentIds);
    if (!agentsRes.error && agentsRes.data) {
      for (const a of agentsRes.data as Array<Record<string, unknown>>) {
        const id = str(a.id);
        const name = str(a.name);
        if (id && name) agentNameById.set(id, name);
      }
    }
  }

  const deals: AnalyticsDealRow[] = rawDealRows.map((r) => {
    const agentId = strOrNull(r.agent_id);
    return {
      id: str(r.id),
      stageId: str(r.stage_id),
      amount: Number(r.amount ?? 0) || 0,
      currency: normalizeCurrency(strOrNull(r.currency), "USD"),
      source: str(r.source) || "manual",
      lostReason: strOrNull(r.lost_reason),
      ownerId: strOrNull(r.owner_id),
      ownerName: strOrNull(r.owner_name),
      agentId,
      agentName: agentId ? agentNameById.get(agentId) ?? null : null,
      createdAt: str(r.created_at),
      closedAt: strOrNull(r.closed_at),
    };
  });

  const lostStageIdSet = new Set(
    pipeline.stages.filter((stage) => stage.stageType === "lost").map((stage) => stage.id),
  );
  const nonLostDealIds = deals
    .filter((d) => !lostStageIdSet.has(d.stageId) && isCrmUuid(d.id))
    .map((d) => d.id);
  const paidByDealId = new Map<string, number>();
  const chunkSize = 500;
  for (let i = 0; i < nonLostDealIds.length; i += chunkSize) {
    const batch = nonLostDealIds.slice(i, i + chunkSize);
    const payRes = await supabase
      .from("crm_deal_payments")
      .select("deal_id, amount")
      .eq("user_id", userId)
      .eq("status", "paid")
      .in("deal_id", batch);
    if (payRes.error) {
      break;
    }
    for (const pRow of (payRes.data ?? []) as Array<Record<string, unknown>>) {
      const did = str(pRow.deal_id);
      if (!did) continue;
      paidByDealId.set(
        did,
        Math.round(((paidByDealId.get(did) ?? 0) + normalizeAmount(pRow.amount)) * 100) / 100,
      );
    }
  }

  const calls: AnalyticsCallRow[] =
    callsRes.error && !isCrmTelephonyMissingError(callsRes.error.message)
      ? []
      : callsRes.error
        ? []
        : ((callsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
            id: str(r.id),
            status: str(r.status),
            durationSec: Number(r.duration_sec ?? 0) || 0,
          }));

  const overdueTasksByOwner = new Map<string, number>();
  if (!tasksRes.error || !isCrmPhase3TableMissingError(tasksRes.error?.message)) {
    for (const row of (tasksRes.data ?? []) as Array<Record<string, unknown>>) {
      const key = strOrNull(row.assignee_id) ?? "unassigned";
      overdueTasksByOwner.set(key, (overdueTasksByOwner.get(key) ?? 0) + 1);
    }
  }

  return computeCrmAnalytics({
    pipeline,
    deals,
    overdueTasksByOwner,
    paidByDealId,
    calls,
    period,
  });
}
