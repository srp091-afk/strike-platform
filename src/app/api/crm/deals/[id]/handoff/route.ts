import { connection } from "next/server";

import { listPipelinesWithStagesCore, updateDealCore } from "@/lib/crm/core";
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
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const actorName = await resolveActorDisplayName(admin, ctx.actorId).catch(() => "CRM");

    const nextAmount =
      typeof body?.amount === "number" || typeof body?.amount === "string"
        ? body.amount
        : undefined;
    const nextOwnerId =
      body?.ownerId === null
        ? null
        : typeof body?.ownerId === "string"
          ? body.ownerId
          : body?.assignedTo === null
            ? null
            : typeof body?.assignedTo === "string"
              ? body.assignedTo
              : undefined;
    let nextOwnerName =
      body?.ownerName === null
        ? null
        : typeof body?.ownerName === "string"
          ? body.ownerName
          : undefined;
    if (nextOwnerId && !nextOwnerName && isCrmUuid(nextOwnerId)) {
      nextOwnerName = await resolveActorDisplayName(admin, nextOwnerId).catch(() => undefined);
    }

    if (nextAmount !== undefined || nextOwnerId !== undefined || nextOwnerName !== undefined) {
      await updateDealCore(admin, ctx.userId, id, {
        amount: nextAmount,
        ownerId: nextOwnerId,
        ownerName: nextOwnerName,
      });
    }

    const result = await handoffDealToProjectCore(admin, {
      userId: ctx.userId,
      dealId: id,
      targetPipelineId:
        typeof body?.targetPipelineId === "string" ? body.targetPipelineId : undefined,
      targetStageId:
        typeof body?.targetStageId === "string" ? body.targetStageId : undefined,
      copyFiles: typeof body?.copyFiles === "boolean" ? body.copyFiles : undefined,
      mode: "manual",
      actorName,
    });

    const allPipelines = await listPipelinesWithStagesCore(admin, ctx.userId);
    const [hydratedProject] = await hydrateDealsProjectMetaCore(
      admin,
      ctx.userId,
      [result.project],
      allPipelines,
    );
    const finalProject = hydratedProject ?? result.project;
    const targetPipe = allPipelines.find((p) => p.id === finalProject.pipelineId) ?? null;
    const targetStage = targetPipe?.stages.find((s) => s.id === finalProject.stageId) ?? null;

    return Response.json(
      {
        ...result,
        project: finalProject,
        linkedProject: {
          id: finalProject.id,
          title: finalProject.title,
          pipelineId: finalProject.pipelineId,
          pipelineName: targetPipe?.name ?? null,
          stageId: finalProject.stageId,
          stageName: targetStage?.name ?? null,
          stageColor: targetStage?.color ?? null,
        },
      },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    return crmErrorResponse(error, "Не удалось передать сделку в реализацию.");
  }
}
