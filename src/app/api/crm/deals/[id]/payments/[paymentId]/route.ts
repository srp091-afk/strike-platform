import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  deleteDealPaymentCore,
  updateDealPaymentCore,
} from "@/lib/crm/projects-server";
import type { CrmPaymentStatus } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; paymentId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id, paymentId } = await context.params;
    if (!isCrmUuid(id) || !isCrmUuid(paymentId)) {
      return Response.json({ error: "Платёж не найден." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const status: CrmPaymentStatus | undefined =
      body?.status === "paid" || body?.status === "planned" ? body.status : undefined;

    const result = await updateDealPaymentCore(admin, ctx.userId, id, paymentId, {
      title: typeof body?.title === "string" ? body.title : undefined,
      amount:
        typeof body?.amount === "number" || typeof body?.amount === "string"
          ? body.amount
          : undefined,
      status,
      dueDate:
        body?.dueDate === null
          ? null
          : typeof body?.dueDate === "string"
            ? body.dueDate
            : undefined,
      paidAt:
        body?.paidAt === null
          ? null
          : typeof body?.paidAt === "string"
            ? body.paidAt
            : undefined,
      note:
        body?.note === null
          ? null
          : typeof body?.note === "string"
            ? body.note
            : undefined,
      clientToday: typeof body?.clientToday === "string" ? body.clientToday : undefined,
    });
    if (!result) {
      return Response.json({ error: "Платёж не найден." }, { status: 404 });
    }
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить платёж.");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; paymentId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id, paymentId } = await context.params;
    if (!isCrmUuid(id) || !isCrmUuid(paymentId)) {
      return Response.json({ error: "Платёж не найден." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const result = await deleteDealPaymentCore(admin, ctx.userId, id, paymentId);
    if (!result.ok) {
      return Response.json({ error: "Платёж не найден." }, { status: 404 });
    }
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить платёж.");
  }
}
