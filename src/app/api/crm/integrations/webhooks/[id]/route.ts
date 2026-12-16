import { connection } from "next/server";

import {
  deleteOutgoingWebhookCore,
  updateOutgoingWebhookCore,
} from "@/lib/crm/automation";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmWebhookEventType } from "@/lib/crm/phase4-types";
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
        { error: "Изменять вебхуки может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const webhook = await updateOutgoingWebhookCore(admin, ctx.userId, id, {
      name: typeof body?.name === "string" ? body.name : undefined,
      targetUrl: typeof body?.targetUrl === "string" ? body.targetUrl : undefined,
      events: Array.isArray(body?.events)
        ? (body.events.filter((e): e is string => typeof e === "string") as CrmWebhookEventType[])
        : undefined,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : undefined,
      regenerateSecret: body?.regenerateSecret === true,
    });

    if (!webhook) return Response.json({ error: "Вебхук не найден." }, { status: 404 });
    return Response.json({ webhook });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить вебхук.");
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
        { error: "Удалять вебхуки может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const ok = await deleteOutgoingWebhookCore(admin, ctx.userId, id);
    if (!ok) return Response.json({ error: "Вебхук не найден." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить вебхук.");
  }
}
