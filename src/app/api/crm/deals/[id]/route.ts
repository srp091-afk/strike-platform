import { after, connection } from "next/server";

import { getLockedSiteSubmissionIds, maskLockedCrmDeal } from "@/lib/billing/sites-entitlements";
import { dispatchCrmEvent, runStageTriggers } from "@/lib/crm/automation-server";
import {
  deleteDealCore,
  getDealByIdCore,
  listPipelinesWithStagesCore,
  updateDealCore,
} from "@/lib/crm/core";
import {
  assertDealScopeAccess,
  requireCrmContext,
  resolveActorDisplayName,
} from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  handoffDealToProjectCore,
  hydrateDealsProjectMetaCore,
} from "@/lib/crm/projects-server";
import type { CrmDeal } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const [deal, lockedIds, allPipelines] = await Promise.all([
      getDealByIdCore(admin, ctx.userId, id),
      getLockedSiteSubmissionIds(admin, ctx.userId),
      listPipelinesWithStagesCore(admin, ctx.userId),
    ]);
    if (!deal) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    const [hydrated] = await hydrateDealsProjectMetaCore(admin, ctx.userId, [deal], allPipelines);
    return Response.json({ deal: maskLockedCrmDeal(hydrated ?? deal, lockedIds) });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить сделку.", 401);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const userId = ctx.userId;
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const nextOwnerId =
      body?.ownerId === null
        ? null
        : typeof body?.ownerId === "string"
          ? body.ownerId
          : undefined;
    let nextOwnerName =
      body?.ownerName === null
        ? null
        : typeof body?.ownerName === "string"
          ? body.ownerName
          : undefined;

    if (nextOwnerId === ctx.actorId && !nextOwnerName) {
      nextOwnerName = await resolveActorDisplayName(admin, ctx.actorId);
    }

    let prevStageId: string | null = null;
    if (typeof body?.stageId === "string" || body?.status === "open") {
      const prevRes = await admin
        .from("crm_deals")
        .select("stage_id")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      prevStageId =
        typeof (prevRes.data as Record<string, unknown> | null)?.stage_id === "string"
          ? String((prevRes.data as Record<string, unknown>).stage_id)
          : null;
    }

    const deal = await updateDealCore(admin, userId, id, {
      title: typeof body?.title === "string" ? body.title : undefined,
      amount:
        typeof body?.amount === "number" || typeof body?.amount === "string"
          ? body.amount
          : undefined,
      currency: typeof body?.currency === "string" ? body.currency : undefined,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : undefined,
      stageId: typeof body?.stageId === "string" ? body.stageId : undefined,
      status: body?.status === "open" ? "open" : undefined,
      position: typeof body?.position === "number" ? body.position : undefined,
      contactId:
        body?.contactId === null
          ? null
          : typeof body?.contactId === "string"
            ? body.contactId
            : undefined,
      notes:
        body?.notes === null
          ? null
          : typeof body?.notes === "string"
            ? body.notes
            : undefined,
      tags: Array.isArray(body?.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      lostReason:
        body?.lostReason === null
          ? null
          : typeof body?.lostReason === "string"
            ? body.lostReason
            : undefined,
      sourceLabel:
        body?.sourceLabel === null
          ? null
          : typeof body?.sourceLabel === "string"
            ? body.sourceLabel
            : undefined,
      ownerId: nextOwnerId,
      ownerName: nextOwnerName,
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

    if (!deal) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const allPipelines = await listPipelinesWithStagesCore(admin, userId);
    let handoffProject: CrmDeal | null = null;

    if (prevStageId && deal.stageId !== prevStageId) {
      const sourcePipeline = allPipelines.find((p) => p.id === deal.pipelineId) ?? null;
      const stage = sourcePipeline?.stages.find((s) => s.id === deal.stageId) ?? null;
      const stageName = stage?.name ?? null;
      const stageType = stage?.stageType ?? "active";

      // Автопередача сделки в воронку реализации при закрытии в «Успешно»
      if (
        stageType === "won" &&
        sourcePipeline &&
        sourcePipeline.kind === "sales" &&
        sourcePipeline.handoffEnabled &&
        sourcePipeline.handoffTargetPipelineId
      ) {
        try {
          const handoffRes = await handoffDealToProjectCore(admin, {
            userId,
            dealId: deal.id,
            targetPipelineId: sourcePipeline.handoffTargetPipelineId,
            targetStageId: sourcePipeline.handoffTargetStageId,
            copyFiles: sourcePipeline.handoffCopyFiles,
            mode: "auto",
            actorName: "Автопередача CRM",
          });
          handoffProject = handoffRes.project;
        } catch (err) {
          console.error(
            "[crm-auto-handoff]",
            err instanceof Error ? err.message : err,
          );
        }
      }

      const eventPayload = {
        dealId: deal.id,
        title: deal.title,
        amount: deal.amount,
        currency: deal.currency,
        pipelineId: deal.pipelineId,
        fromStageId: prevStageId,
        stageId: deal.stageId,
        stageName,
        stageType,
        lostReason: deal.lostReason,
        contactId: deal.contactId,
      };

      after(async () => {
        const jobs: Promise<void>[] = [
          dispatchCrmEvent(userId, "deal.stage_changed", eventPayload),
          runStageTriggers({
            userId,
            dealId: deal.id,
            pipelineId: deal.pipelineId,
            stageId: deal.stageId,
            previousStageId: prevStageId,
            stageName,
            dealTitle: deal.title,
            contactId: deal.contactId,
            contactName: deal.contact?.name ?? null,
            ownerId: deal.ownerId,
            ownerName: deal.ownerName,
          }),
        ];
        if (stageType === "won") {
          jobs.push(dispatchCrmEvent(userId, "deal.won", eventPayload));
        } else if (stageType === "lost") {
          jobs.push(dispatchCrmEvent(userId, "deal.lost", eventPayload));
        }
        await Promise.all(jobs);
      });
    }

    const [hydrated] = await hydrateDealsProjectMetaCore(admin, userId, [deal], allPipelines);
    return Response.json({
      deal: hydrated ?? deal,
      ...(handoffProject ? { handoffProject } : {}),
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить сделку.");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canDeleteDeals) {
      return Response.json({ error: "Удаление сделок недоступно для вашей роли." }, { status: 403 });
    }
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const removed = await deleteDealCore(admin, ctx.userId, id);
    if (!removed) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить сделку.");
  }
}
