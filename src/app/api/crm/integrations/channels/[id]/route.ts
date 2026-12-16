import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  deleteChannelRuleCore,
  updateChannelRuleCore,
} from "@/lib/crm/phase4";
import type { CrmChannelProvider } from "@/lib/crm/phase4-types";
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
        { error: "Изменять правила каналов может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const rule = await updateChannelRuleCore(admin, ctx.userId, id, {
      provider:
        typeof body?.provider === "string"
          ? (body.provider as CrmChannelProvider)
          : undefined,
      agentId:
        body?.agentId === null
          ? null
          : typeof body?.agentId === "string"
            ? body.agentId
            : undefined,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : undefined,
      stageId: typeof body?.stageId === "string" ? body.stageId : undefined,
      createOnFirstMessage:
        typeof body?.createOnFirstMessage === "boolean"
          ? body.createOnFirstMessage
          : undefined,
      dedupeOpenDeal:
        typeof body?.dedupeOpenDeal === "boolean" ? body.dedupeOpenDeal : undefined,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : undefined,
    });

    if (!rule) return Response.json({ error: "Правило не найдено." }, { status: 404 });
    return Response.json({ rule });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить правило канала.");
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
        { error: "Удалять правила каналов может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const ok = await deleteChannelRuleCore(admin, ctx.userId, id);
    if (!ok) return Response.json({ error: "Правило не найдено." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить правило канала.");
  }
}
