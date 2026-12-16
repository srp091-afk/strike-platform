import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmExtensionTarget, CrmTelephonyCredentials } from "@/lib/crm/phase5-types";
import {
  deleteTelephonyConfigCore,
  updateTelephonyConfigCore,
} from "@/lib/crm/telephony/service";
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
        { error: "Изменять настройки телефонии может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const config = await updateTelephonyConfigCore(admin, ctx.userId, id, {
      name: typeof body?.name === "string" ? body.name : undefined,
      credentials:
        body?.credentials && typeof body.credentials === "object"
          ? (body.credentials as CrmTelephonyCredentials)
          : undefined,
      extensionMap:
        body?.extensionMap && typeof body.extensionMap === "object"
          ? (body.extensionMap as Record<string, CrmExtensionTarget>)
          : undefined,
      autoCreateDeal:
        typeof body?.autoCreateDeal === "boolean" ? body.autoCreateDeal : undefined,
      pipelineId:
        body?.pipelineId === null
          ? null
          : typeof body?.pipelineId === "string"
            ? body.pipelineId
            : undefined,
      stageId:
        body?.stageId === null
          ? null
          : typeof body?.stageId === "string"
            ? body.stageId
            : undefined,
      autoTranscribe:
        typeof body?.autoTranscribe === "boolean" ? body.autoTranscribe : undefined,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : undefined,
      regenerateToken: body?.regenerateToken === true,
    });

    if (!config) return Response.json({ error: "Подключение не найдено." }, { status: 404 });
    return Response.json({ config });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить подключение телефонии.");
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
        { error: "Удалять подключения телефонии может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const ok = await deleteTelephonyConfigCore(admin, ctx.userId, id);
    if (!ok) return Response.json({ error: "Подключение не найдено." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить подключение телефонии.");
  }
}
