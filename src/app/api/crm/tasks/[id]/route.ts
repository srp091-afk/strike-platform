import { connection } from "next/server";

import { assertDealScopeAccess, assertTaskScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { deleteTaskCore, updateTaskCore } from "@/lib/crm/phase3";
import type { CrmTaskType } from "@/lib/crm/phase3-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Задача не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertTaskScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Задача не найдена." }, { status: 404 });

    const rawDealId =
      body?.dealId === null
        ? null
        : typeof body?.dealId === "string"
          ? body.dealId.trim() || null
          : undefined;
    if (typeof rawDealId === "string") {
      const dealScope = await assertDealScopeAccess(admin, ctx, rawDealId);
      if (!dealScope) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const task = await updateTaskCore(admin, ctx.userId, id, {
      title: typeof body?.title === "string" ? body.title : undefined,
      description:
        body?.description === null
          ? null
          : typeof body?.description === "string"
            ? body.description
            : undefined,
      type: typeof body?.type === "string" ? (body.type as CrmTaskType) : undefined,
      dueAt: typeof body?.dueAt === "string" ? body.dueAt : undefined,
      assigneeId:
        body?.assigneeId === null
          ? null
          : typeof body?.assigneeId === "string"
            ? body.assigneeId
            : undefined,
      assigneeName:
        body?.assigneeName === null
          ? null
          : typeof body?.assigneeName === "string"
            ? body.assigneeName
            : undefined,
      dealId: rawDealId,
      contactId:
        body?.contactId === null
          ? null
          : typeof body?.contactId === "string"
            ? body.contactId
            : undefined,
    });

    if (!task) return Response.json({ error: "Задача не найдена." }, { status: 404 });
    return Response.json({ task });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить задачу.");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Задача не найдена." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertTaskScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Задача не найдена." }, { status: 404 });

    const removed = await deleteTaskCore(admin, ctx.userId, id);
    if (!removed) return Response.json({ error: "Задача не найдена." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить задачу.");
  }
}
