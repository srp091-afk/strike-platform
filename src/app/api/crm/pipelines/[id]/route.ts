import { connection } from "next/server";

import { deletePipelineCore, updatePipelineCore } from "@/lib/crm/core";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import type { CrmHandoffMode, CrmPipelineKind, CrmStageType } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Редактировать воронки может только владелец аккаунта." },
        { status: 403 },
      );
    }
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Воронка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const name = typeof body?.name === "string" ? body.name : undefined;
    const kind: CrmPipelineKind | undefined =
      body?.kind === "sales" || body?.kind === "projects" ? body.kind : undefined;
    const lostReasons = Array.isArray(body?.lostReasons)
      ? body.lostReasons.filter((v): v is string => typeof v === "string")
      : undefined;
    const stages = Array.isArray(body?.stages)
      ? body.stages
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          .map((item) => ({
            id: typeof item.id === "string" ? item.id : undefined,
            name: typeof item.name === "string" ? item.name : "",
            color: typeof item.color === "string" ? item.color : undefined,
            stageType: typeof item.stageType === "string" ? (item.stageType as CrmStageType) : undefined,
          }))
      : undefined;

    const moveDealsToStageId =
      typeof body?.moveDealsToStageId === "string" ? body.moveDealsToStageId : undefined;
    const stageMigrations =
      body?.stageMigrations && typeof body.stageMigrations === "object" && !Array.isArray(body.stageMigrations)
        ? Object.fromEntries(
            Object.entries(body.stageMigrations as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined;
    const defaultChecklist = Array.isArray(body?.defaultChecklist)
      ? body.defaultChecklist.filter((v): v is string => typeof v === "string")
      : undefined;

    const admin = createSupabaseAdminClient();
    const handoffMode: CrmHandoffMode | undefined =
      body?.handoffMode === "ask_if_multiple" || body?.handoffMode === "auto_default"
        ? body.handoffMode
        : undefined;
    const pipeline = await updatePipelineCore(admin, userId, id, {
      name,
      kind,
      lostReasons,
      stages,
      moveDealsToStageId,
      stageMigrations,
      handoffEnabled: typeof body?.handoffEnabled === "boolean" ? body.handoffEnabled : undefined,
      handoffMode,
      handoffTargetPipelineId:
        body?.handoffTargetPipelineId === null
          ? null
          : typeof body?.handoffTargetPipelineId === "string"
            ? body.handoffTargetPipelineId
            : undefined,
      handoffTargetStageId:
        body?.handoffTargetStageId === null
          ? null
          : typeof body?.handoffTargetStageId === "string"
            ? body.handoffTargetStageId
            : undefined,
      handoffCopyFiles:
        typeof body?.handoffCopyFiles === "boolean" ? body.handoffCopyFiles : undefined,
      defaultChecklist,
    });
    if (!pipeline) return Response.json({ error: "Воронка не найдена." }, { status: 404 });
    return Response.json({ pipeline });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить воронку.");
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Удалять воронки может только владелец аккаунта." },
        { status: 403 },
      );
    }
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Воронка не найдена." }, { status: 404 });

    const url = new URL(request.url);
    const moveDealsToPipelineId = url.searchParams.get("moveDealsToPipelineId");

    const admin = createSupabaseAdminClient();
    const result = await deletePipelineCore(admin, userId, id, moveDealsToPipelineId);
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить воронку.");
  }
}
