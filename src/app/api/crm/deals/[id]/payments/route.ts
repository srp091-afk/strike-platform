import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  createDealPaymentCore,
  listDealPaymentsCore,
} from "@/lib/crm/projects-server";
import type { CrmPaymentStatus } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const result = await listDealPaymentsCore(admin, ctx.userId, id);
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить график оплат.");
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const status: CrmPaymentStatus = body?.status === "paid" ? "paid" : "planned";

    const result = await createDealPaymentCore(admin, ctx.userId, id, {
      title: typeof body?.title === "string" ? body.title : "",
      amount:
        typeof body?.amount === "number" || typeof body?.amount === "string"
          ? body.amount
          : 0,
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

    return Response.json(result, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось добавить платёж.");
  }
}
