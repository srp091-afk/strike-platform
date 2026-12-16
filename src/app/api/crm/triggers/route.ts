import { connection } from "next/server";

import {
  createStageTriggerCore,
  listStageTriggersCore,
} from "@/lib/crm/automation";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmStageTriggerConfig, CrmTriggerActionType } from "@/lib/crm/phase4-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const url = new URL(request.url);
    const pipelineId = url.searchParams.get("pipelineId");
    const admin = createSupabaseAdminClient();
    const triggers = await listStageTriggersCore(admin, ctx.userId, pipelineId);
    return Response.json({ triggers, canManageSettings: ctx.canManageSettings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить триггеры этапов.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Создавать триггеры этапов может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const trigger = await createStageTriggerCore(admin, ctx.userId, {
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : "",
      stageId: typeof body?.stageId === "string" ? body.stageId : "",
      actionType: (typeof body?.actionType === "string"
        ? body.actionType
        : "create_task") as CrmTriggerActionType,
      config:
        body?.config && typeof body.config === "object"
          ? (body.config as CrmStageTriggerConfig)
          : {},
      isActive: typeof body?.isActive === "boolean" ? body.isActive : true,
    });

    return Response.json({ trigger }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать триггер этапа.");
  }
}
