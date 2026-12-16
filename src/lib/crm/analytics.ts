import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureDefaultPipelineCore } from "@/lib/crm/core";
import { isCrmUuid } from "@/lib/crm/normalize";
import { isCrmPhase3TableMissingError } from "@/lib/crm/phase3";
import {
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
  source: string;
  lostReason: string | null;
  ownerId: string | null;
  ownerName: string | null;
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
  calls?: AnalyticsCallRow[];
  period: CrmAnalyticsPeriod;
}): CrmAnalyticsResponse {
  const stagesById = new Map(input.pipeline.stages.map((s) => [s.id, s]));

  let openDeals = 0;
  let openAmount = 0;
  let wonDeals = 0;
  let wonAmount = 0;
  let lostDeals = 0;
  let lostAmount = 0;
  let cycleDaysSum = 0;
  let cycleDaysCount = 0;

  const currentByStage = new Map<string, { count: number; amount: number }>();
  const lostReasonBuckets = new Map<string, { count: number; amount: number }>();
  const sourceBuckets = new Map<string, { total: number; won: number; wonAmount: number }>();
  const ownerBuckets = new Map<
    string,
    { ownerId: string | null; ownerName: string; openCount: number; wonCount: number; wonAmount: number }
  >();

  for (const deal of input.deals) {
    const stage = stagesById.get(deal.stageId);
    const stageType = stage?.stageType ?? "active";
    const amount = Number.isFinite(deal.amount) ? deal.amount : 0;

    const stageAgg = currentByStage.get(deal.stageId) ?? { count: 0, amount: 0 };
    stageAgg.count += 1;
    stageAgg.amount += amount;
    currentByStage.set(deal.stageId, stageAgg);

    const srcKey = str(deal.source) || "manual";
    const srcAgg = sourceBuckets.get(srcKey) ?? { total: 0, won: 0, wonAmount: 0 };
    srcAgg.total += 1;

    const ownerKey = deal.ownerId || "unassigned";
    const ownerAgg = ownerBuckets.get(ownerKey) ?? {
      ownerId: deal.ownerId,
      ownerName: str(deal.ownerName) || (deal.ownerId ? "Менеджер" : "Не назначен"),
      openCount: 0,
      wonCount: 0,
      wonAmount: 0,
    };

    if (stageType === "won") {
      wonDeals += 1;
      wonAmount += amount;
      srcAgg.won += 1;
      srcAgg.wonAmount += amount;
      ownerAgg.wonCount += 1;
      ownerAgg.wonAmount += amount;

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
      const reason = str(deal.lostReason) || "Причина не указана";
      const rAgg = lostReasonBuckets.get(reason) ?? { count: 0, amount: 0 };
      rAgg.count += 1;
      rAgg.amount += amount;
      lostReasonBuckets.set(reason, rAgg);
    } else {
      openDeals += 1;
      openAmount += amount;
      ownerAgg.openCount += 1;
    }

    sourceBuckets.set(srcKey, srcAgg);
    ownerBuckets.set(ownerKey, ownerAgg);
  }

  const totalDeals = input.deals.length;
  const closedCount = wonDeals + lostDeals;
  const conversionRate = totalDeals > 0 ? round1((wonDeals / totalDeals) * 100) : 0;
  const wonVsClosedRate = closedCount > 0 ? round1((wonDeals / closedCount) * 100) : 0;
  const avgCheck = wonDeals > 0 ? Math.round(wonAmount / wonDeals) : 0;
  const avgCycleDays = cycleDaysCount > 0 ? round1(cycleDaysSum / cycleDaysCount) : 0;

  // Funnel stages (ordered active + won stages)
  const orderedLinearStages = [...input.pipeline.stages]
    .filter((s) => s.stageType !== "lost")
    .sort((a, b) => a.position - b.position);

  const funnelStages: CrmAnalyticsStageRow[] = orderedLinearStages.map((stage, idx) => {
    const current = currentByStage.get(stage.id) ?? { count: 0, amount: 0 };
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
      reachedCount,
      stepConversionPct,
    };
  });

  const lostReasons: CrmAnalyticsLostReasonRow[] = [...lostReasonBuckets.entries()]
    .map(([reason, agg]) => ({
      reason,
      count: agg.count,
      amount: Math.round(agg.amount * 100) / 100,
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
      overdueTasksCount: overdueMap.get(key) ?? 0,
    }))
    .sort((a, b) => b.wonAmount - a.wonAmount || b.openCount - a.openCount);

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
      wonDeals,
      wonAmount: Math.round(wonAmount * 100) / 100,
      lostDeals,
      lostAmount: Math.round(lostAmount * 100) / 100,
      conversionRate,
      wonVsClosedRate,
      avgCheck,
      avgCycleDays,
      callsTotal,
      callsMissed,
      callsAvgDurationSec,
    },
    funnelStages,
    lostReasons,
    bySource,
    byOwner,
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
  const pipeline =
    (params.pipelineId && isCrmUuid(params.pipelineId)
      ? pipelines.find((p) => p.id === params.pipelineId)
      : null) ?? defaultPipeline;

  const { fromIso, toIso } = resolvePeriodBounds(period, params.dateFrom, params.dateTo);

  let dealsQuery = supabase
    .from("crm_deals")
    .select("id, stage_id, amount, source, lost_reason, owner_id, owner_name, created_at, closed_at")
    .eq("user_id", userId)
    .eq("pipeline_id", pipeline.id)
    .limit(5000);

  if (fromIso) dealsQuery = dealsQuery.gte("created_at", fromIso);
  if (toIso) dealsQuery = dealsQuery.lte("created_at", toIso);
  if (params.ownerId === "unassigned") {
    dealsQuery = dealsQuery.is("owner_id", null);
  } else if (params.ownerId && isCrmUuid(params.ownerId)) {
    dealsQuery = dealsQuery.eq("owner_id", params.ownerId);
  }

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

  const [dealsRes, callsRes, tasksRes] = await Promise.all([dealsQuery, callsQuery, tasksQuery]);
  if (dealsRes.error) throw new Error(dealsRes.error.message);

  const deals: AnalyticsDealRow[] = ((dealsRes.data ?? []) as Array<Record<string, unknown>>).map(
    (r) => ({
      id: str(r.id),
      stageId: str(r.stage_id),
      amount: Number(r.amount ?? 0) || 0,
      source: str(r.source) || "manual",
      lostReason: strOrNull(r.lost_reason),
      ownerId: strOrNull(r.owner_id),
      ownerName: strOrNull(r.owner_name),
      createdAt: str(r.created_at),
      closedAt: strOrNull(r.closed_at),
    }),
  );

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
    calls,
    period,
  });
}
