import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  deleteInboundSourceCore,
  updateInboundSourceCore,
} from "@/lib/crm/phase4";
import type { CrmFieldMapping } from "@/lib/crm/phase4-types";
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
        { error: "Управлять источниками может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const source = await updateInboundSourceCore(admin, ctx.userId, id, {
      name: typeof body?.name === "string" ? body.name : undefined,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : undefined,
      stageId: typeof body?.stageId === "string" ? body.stageId : undefined,
      allowedOrigins: Array.isArray(body?.allowedOrigins)
        ? body.allowedOrigins.filter((o): o is string => typeof o === "string")
        : undefined,
      fieldMapping:
        body?.fieldMapping && typeof body.fieldMapping === "object"
          ? (body.fieldMapping as CrmFieldMapping)
          : undefined,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : undefined,
      regenerateToken: body?.regenerateToken === true,
    });

    if (!source) return Response.json({ error: "Источник не найден." }, { status: 404 });
    return Response.json({ source });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить источник.");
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
        { error: "Удалять источники может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const ok = await deleteInboundSourceCore(admin, ctx.userId, id);
    if (!ok) return Response.json({ error: "Источник не найден." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить источник.");
  }
}
