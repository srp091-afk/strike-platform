import { connection } from "next/server";

import {
  createPipelineCore,
  ensureDefaultPipelineCore,
  listPipelinesWithStagesCore,
} from "@/lib/crm/core";
import { requireCrmContext, requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { createProjectPipelineFromPresetCore } from "@/lib/crm/projects-server";
import type { CrmPipelineKind, CrmStageType } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const userId = await requireCrmUser();
    const admin = createSupabaseAdminClient();
    const { pipelines, defaultPipeline, projectsMigrationReady } =
      await ensureDefaultPipelineCore(admin, userId);
    return Response.json({
      pipelines,
      defaultPipelineId: defaultPipeline.id,
      projectsMigrationReady,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить воронки CRM.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Создавать воронки может только владелец аккаунта." },
        { status: 403 },
      );
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    // 1-клик создание воронки реализации из готового шаблона
    if (typeof body?.presetId === "string" && body.presetId.trim()) {
      const result = await createProjectPipelineFromPresetCore(admin, userId, {
        presetId: body.presetId.trim(),
        locale: typeof body.locale === "string" ? body.locale : undefined,
        enableAutoHandoff: body.enableAutoHandoff === true,
      });
      return Response.json(result, { status: 201 });
    }

    const name = typeof body?.name === "string" ? body.name : "";
    const kind: CrmPipelineKind = body?.kind === "projects" ? "projects" : "sales";
    const lostReasons = Array.isArray(body?.lostReasons)
      ? body.lostReasons.filter((v): v is string => typeof v === "string")
      : undefined;
    const stages = Array.isArray(body?.stages)
      ? body.stages
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          .map((item) => ({
            name: typeof item.name === "string" ? item.name : "",
            color: typeof item.color === "string" ? item.color : undefined,
            stageType: typeof item.stageType === "string" ? (item.stageType as CrmStageType) : undefined,
          }))
      : undefined;
    const defaultChecklist = Array.isArray(body?.defaultChecklist)
      ? body.defaultChecklist.filter((v): v is string => typeof v === "string")
      : undefined;

    const pipeline = await createPipelineCore(admin, userId, {
      name,
      kind,
      lostReasons,
      stages,
      handoffEnabled: typeof body?.handoffEnabled === "boolean" ? body.handoffEnabled : undefined,
      handoffTargetPipelineId:
        typeof body?.handoffTargetPipelineId === "string"
          ? body.handoffTargetPipelineId
          : undefined,
      handoffTargetStageId:
        typeof body?.handoffTargetStageId === "string"
          ? body.handoffTargetStageId
          : undefined,
      handoffCopyFiles:
        typeof body?.handoffCopyFiles === "boolean" ? body.handoffCopyFiles : undefined,
      defaultChecklist,
    });
    const pipelines = await listPipelinesWithStagesCore(admin, userId);
    return Response.json({ pipeline, pipelines }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать воронку.");
  }
}
