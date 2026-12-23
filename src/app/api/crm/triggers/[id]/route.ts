import { connection } from "next/server";

import {
  deleteStageTriggerCore,
  updateStageTriggerCore,
} from "@/lib/crm/automation";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmStageTriggerConfig } from "@/lib/crm/phase4-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Изменять триггеры этапов может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const trigger = await updateStageTriggerCore(admin, ctx.userId, id, {
      pipelineId:
        body?.pipelineId === null
          ? null
          : typeof body?.pipelineId === "string"
            ? body.pipelineId.trim() || null
            : undefined,
      stageId:
        body?.stageId === null
          ? null
          : typeof body?.stageId === "string"
            ? body.stageId.trim() || null
            : undefined,
      config:
        body?.config && typeof body.config === "object"
          ? (body.config as CrmStageTriggerConfig)
          : undefined,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : undefined,
    });

    if (!trigger) return Response.json({ error: "Триггер не найден." }, { status: 404 });
    return Response.json({ trigger });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить триггер.");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Удалять триггеры этапов может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const ok = await deleteStageTriggerCore(admin, ctx.userId, id);
    if (!ok) return Response.json({ error: "Триггер не найден." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить триггер.");
  }
}
