import { connection } from "next/server";

import { createPipelineCore, ensureDefaultPipelineCore } from "@/lib/crm/core";
import { requireCrmContext, requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmStageType } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const userId = await requireCrmUser();
    const admin = createSupabaseAdminClient();
    const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(admin, userId);
    return Response.json({ pipelines, defaultPipelineId: defaultPipeline.id });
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
    const name = typeof body?.name === "string" ? body.name : "";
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

    const admin = createSupabaseAdminClient();
    const pipeline = await createPipelineCore(admin, userId, { name, lostReasons, stages });
    return Response.json({ pipeline }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать воронку.");
  }
}
