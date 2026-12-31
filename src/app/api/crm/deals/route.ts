import { after, connection } from "next/server";

import { getLockedSiteSubmissionIds, maskLockedCrmDeal } from "@/lib/billing/sites-entitlements";
import {
  dispatchCrmEvent,
  runDealCreatedAutomations,
  runStageTriggers,
} from "@/lib/crm/automation-server";
import {
  DEFAULT_DEALS_LIMIT,
  MAX_DEALS_LIMIT,
  createDealCore,
  ensureDefaultPipelineCore,
  listDealsWithPaymentsCore,
  parseLimit,
  parseOffset,
  searchDealsForPickerCore,
  stripLeanDealForTransport,
} from "@/lib/crm/core";
import { normalizeDealSort } from "@/lib/crm/deal-filters";
import {
  requireCrmContext,
  resolveActorDisplayName,
} from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { computeProjectDeadlineState, todayIsoDate } from "@/lib/crm/projects";
import {
  computeProjectsKpiCore,
  hydrateDealsProjectMetaCore,
} from "@/lib/crm/projects-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const url = new URL(request.url);
    const scopeFilter =
      ctx.permissions.crmScope !== "all"
        ? { crmScope: ctx.permissions.crmScope, actorId: ctx.actorId }
        : null;
    const admin = createSupabaseAdminClient();

    if (url.searchParams.get("picker") === "1") {
      const [pickerDeals, lockedIds] = await Promise.all([
        searchDealsForPickerCore(admin, ctx.userId, {
          q: url.searchParams.get("q"),
          limit: parseLimit(url.searchParams.get("limit"), 20, 50),
          scopeFilter,
        }),
        getLockedSiteSubmissionIds(admin, ctx.userId),
      ]);
      const sanitized = pickerDeals.map(({ legacyLeadId, ...rest }) => {
        if (legacyLeadId && lockedIds.has(legacyLeadId)) {
          return {
            ...rest,
            contactName: null,
            contactPhone: null,
            contactEmail: null,
            contactAddress: null,
          };
        }
        return rest;
      });
      return Response.json({ deals: sanitized });
    }

    const viewParam = url.searchParams.get("view");
    const view = viewParam === "list" ? "list" : "kanban";
    const rawStatus = url.searchParams.get("status");
    const status =
      rawStatus === "open" || rawStatus === "won" || rawStatus === "lost" || rawStatus === "all"
        ? rawStatus
        : null;
    const rawTaskStatus = url.searchParams.get("taskStatus");
    const taskStatus =
      rawTaskStatus === "overdue" || rawTaskStatus === "no_task" || rawTaskStatus === "scheduled"
        ? rawTaskStatus
        : "all";
    const rawProjectFilter = url.searchParams.get("projectFilter");
    const projectFilter =
      rawProjectFilter === "overdue_deadline" || rawProjectFilter === "has_balance"
        ? rawProjectFilter
        : null;

    const rawStageIds = url.searchParams.get("stageIds");
    const stageIds = rawStageIds
      ? rawStageIds
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : null;
    const rawAmountMin = url.searchParams.get("amountMin");
    const amountMin =
      rawAmountMin && rawAmountMin.trim() !== "" && Number.isFinite(Number(rawAmountMin))
        ? Number(rawAmountMin)
        : null;
    const rawAmountMax = url.searchParams.get("amountMax");
    const amountMax =
      rawAmountMax && rawAmountMax.trim() !== "" && Number.isFinite(Number(rawAmountMax))
        ? Number(rawAmountMax)
        : null;
    const sort = normalizeDealSort(url.searchParams.get("sort"));
    const requestedLimit =
      view === "kanban"
        ? parseLimit(url.searchParams.get("limit"), 1000, 1000)
        : parseLimit(url.searchParams.get("limit"), DEFAULT_DEALS_LIMIT, MAX_DEALS_LIMIT);
    const requestedOffset = parseOffset(url.searchParams.get("offset"));

    // Fetch pipelines + locked site IDs once in parallel (eliminates duplicate pipeline round-trip)
    const [pipelineBundle, lockedIds] = await Promise.all([
      ensureDefaultPipelineCore(admin, ctx.userId),
      getLockedSiteSubmissionIds(admin, ctx.userId),
    ]);
    const allPipelines = pipelineBundle.pipelines;

    const { result, preloadedPayments } = await listDealsWithPaymentsCore(admin, ctx.userId, {
      pipelineId: url.searchParams.get("pipelineId"),
      view: projectFilter ? "kanban" : view,
      q: url.searchParams.get("q"),
      stageId: url.searchParams.get("stageId"),
      stageIds,
      source: url.searchParams.get("source"),
      tag: url.searchParams.get("tag"),
      address: url.searchParams.get("address"),
      amountMin,
      amountMax,
      ownerId: url.searchParams.get("ownerId"),
      agentId: url.searchParams.get("agentId"),
      status,
      taskStatus,
      dateFrom: url.searchParams.get("dateFrom"),
      dateTo: url.searchParams.get("dateTo"),
      sort,
      limit: projectFilter ? 1000 : requestedLimit,
      offset: projectFilter ? 0 : requestedOffset,
      scopeFilter,
      preloadedPipelines: {
        pipelines: pipelineBundle.pipelines,
        defaultPipeline: pipelineBundle.defaultPipeline,
      },
    });

    const hydratedDeals = await hydrateDealsProjectMetaCore(
      admin,
      ctx.userId,
      result.deals,
      allPipelines,
      { preloadedPayments },
    );

    let finalDeals = hydratedDeals;
    let totalCount = result.totalCount;
    let hasMore = result.hasMore;
    let nextOffset = result.nextOffset;
    let projectsKpi = undefined;

    if (result.pipeline.kind === "projects") {
      const todayIso = todayIsoDate();
      const activeStageIds = new Set(
        result.pipeline.stages.filter((s) => s.stageType === "active").map((s) => s.id),
      );
      // Compute Projects KPI across all active deals in the pipeline (independent of list pagination)
      let allActiveRows: Array<{
        id: string;
        amount: number;
        currency: string;
        project_due_date: string | null;
      }> = [];
      const activeQuery = await admin
        .from("crm_deals")
        .select("id, amount, currency, stage_id, project_due_date")
        .eq("user_id", ctx.userId)
        .eq("pipeline_id", result.pipeline.id)
        .limit(2000);
      if (!activeQuery.error && Array.isArray(activeQuery.data)) {
        allActiveRows = (activeQuery.data as Array<Record<string, unknown>>)
          .filter((r) => activeStageIds.has(String(r.stage_id ?? "")))
          .map((r) => ({
            id: String(r.id ?? ""),
            amount: Number(r.amount ?? 0) || 0,
            currency: typeof r.currency === "string" && r.currency.trim() ? r.currency : "USD",
            project_due_date:
              typeof r.project_due_date === "string" ? r.project_due_date : null,
          }));
      } else {
        allActiveRows = hydratedDeals
          .filter((d) => activeStageIds.has(d.stageId))
          .map((d) => ({
            id: d.id,
            amount: d.amount,
            currency: d.currency || "USD",
            project_due_date: d.projectDueDate ?? null,
          }));
      }

      const kpiRes = await computeProjectsKpiCore(admin, ctx.userId, allActiveRows, todayIso, {
        preloadedPayments,
      });
      projectsKpi = kpiRes.kpi;

      if (projectFilter === "overdue_deadline") {
        const filtered = hydratedDeals.filter((d) => {
          const isCompleted = !activeStageIds.has(d.stageId);
          return computeProjectDeadlineState(d.projectDueDate, isCompleted, todayIso).state === "overdue";
        });
        totalCount = filtered.length;
        if (view === "list") {
          finalDeals = filtered.slice(requestedOffset, requestedOffset + requestedLimit);
          hasMore = requestedOffset + requestedLimit < filtered.length;
          nextOffset = hasMore ? requestedOffset + requestedLimit : null;
        } else {
          finalDeals = filtered;
          hasMore = false;
          nextOffset = null;
        }
      } else if (projectFilter === "has_balance") {
        const filtered = hydratedDeals.filter(
          (d) => (d.paymentSummary?.remainingAmount ?? Math.max(0, d.amount)) > 0,
        );
        totalCount = filtered.length;
        if (view === "list") {
          finalDeals = filtered.slice(requestedOffset, requestedOffset + requestedLimit);
          hasMore = requestedOffset + requestedLimit < filtered.length;
          nextOffset = hasMore ? requestedOffset + requestedLimit : null;
        } else {
          finalDeals = filtered;
          hasMore = false;
          nextOffset = null;
        }
      }
    }

    const maskedDeals =
      lockedIds.size > 0
        ? finalDeals.map((deal) => maskLockedCrmDeal(deal, lockedIds))
        : finalDeals;

    return Response.json({
      ...result,
      ...(projectsKpi ? { projectsKpi } : {}),
      totalCount,
      hasMore,
      nextOffset,
      deals: maskedDeals.map(stripLeanDealForTransport),
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить сделки CRM.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const rawContact =
      body?.contact && typeof body.contact === "object" && !Array.isArray(body.contact)
        ? (body.contact as Record<string, unknown>)
        : null;

    const admin = createSupabaseAdminClient();
    let ownerId = typeof body?.ownerId === "string" ? body.ownerId : undefined;
    let ownerName = typeof body?.ownerName === "string" ? body.ownerName : undefined;
    if (ctx.permissions.role === "manager" && (!ownerId || ctx.permissions.crmScope === "own_only")) {
      ownerId = ctx.actorId;
      ownerName = ownerName || (await resolveActorDisplayName(admin, ctx.actorId));
    }

    const deal = await createDealCore(admin, ctx.userId, {
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : undefined,
      stageId: typeof body?.stageId === "string" ? body.stageId : undefined,
      contactId: typeof body?.contactId === "string" ? body.contactId : undefined,
      contact: rawContact
        ? {
            name: typeof rawContact.name === "string" ? rawContact.name : undefined,
            phone: typeof rawContact.phone === "string" ? rawContact.phone : undefined,
            email: typeof rawContact.email === "string" ? rawContact.email : undefined,
            company: typeof rawContact.company === "string" ? rawContact.company : undefined,
            address: typeof rawContact.address === "string" ? rawContact.address : undefined,
          }
        : undefined,
      title: typeof body?.title === "string" ? body.title : undefined,
      amount: typeof body?.amount === "number" || typeof body?.amount === "string" ? body.amount : undefined,
      currency: typeof body?.currency === "string" ? body.currency : undefined,
      source: typeof body?.source === "string" ? body.source : "manual",
      sourceLabel: typeof body?.sourceLabel === "string" ? body.sourceLabel : undefined,
      notes: typeof body?.notes === "string" ? body.notes : undefined,
      tags: Array.isArray(body?.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      ownerId,
      ownerName,
      projectStartDate:
        body?.projectStartDate === null
          ? null
          : typeof body?.projectStartDate === "string"
            ? body.projectStartDate
            : undefined,
      projectDueDate:
        body?.projectDueDate === null
          ? null
          : typeof body?.projectDueDate === "string"
            ? body.projectDueDate
            : undefined,
      customFields:
        body?.customFields && typeof body.customFields === "object" && !Array.isArray(body.customFields)
          ? (body.customFields as Record<string, unknown>)
          : undefined,
    });

    const userId = ctx.userId;

    after(async () => {
      await Promise.all([
        dispatchCrmEvent(userId, "deal.created", {
          dealId: deal.id,
          title: deal.title,
          amount: deal.amount,
          currency: deal.currency,
          pipelineId: deal.pipelineId,
          stageId: deal.stageId,
          contactId: deal.contactId,
          source: deal.source,
        }),
        runStageTriggers({
          userId,
          dealId: deal.id,
          pipelineId: deal.pipelineId,
          stageId: deal.stageId,
          dealTitle: deal.title,
          contactId: deal.contactId,
          contactName: deal.contact?.name ?? null,
          ownerId: deal.ownerId,
          ownerName: deal.ownerName,
        }),
        runDealCreatedAutomations({
          userId,
          dealId: deal.id,
        }),
      ]);
    });

    return Response.json({ deal }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать сделку.");
  }
}
