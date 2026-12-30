import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  deleteChecklistItemCore,
  updateChecklistItemCore,
} from "@/lib/crm/projects-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; itemId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id, itemId } = await context.params;
    if (!isCrmUuid(id) || !isCrmUuid(itemId)) {
      return Response.json({ error: "Пункт чек-листа не найден." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const result = await updateChecklistItemCore(admin, ctx.userId, id, itemId, {
      title: typeof body?.title === "string" ? body.title : undefined,
      isDone: typeof body?.isDone === "boolean" ? body.isDone : undefined,
      position: typeof body?.position === "number" ? body.position : undefined,
    });
    if (!result) {
      return Response.json({ error: "Пункт чек-листа не найден." }, { status: 404 });
    }
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить пункт чек-листа.");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; itemId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id, itemId } = await context.params;
    if (!isCrmUuid(id) || !isCrmUuid(itemId)) {
      return Response.json({ error: "Пункт чек-листа не найден." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const result = await deleteChecklistItemCore(admin, ctx.userId, id, itemId);
    if (!result.ok) {
      return Response.json({ error: "Пункт чек-листа не найден." }, { status: 404 });
    }
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить пункт чек-листа.");
  }
}
