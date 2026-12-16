import { connection } from "next/server";

import { deleteDealCore, getDealByIdCore, updateDealCore } from "@/lib/crm/core";
import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const deal = await getDealByIdCore(admin, userId, id);
    if (!deal) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    return Response.json({ deal });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить сделку.", 401);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const deal = await updateDealCore(admin, userId, id, {
      title: typeof body?.title === "string" ? body.title : undefined,
      amount:
        typeof body?.amount === "number" || typeof body?.amount === "string"
          ? body.amount
          : undefined,
      currency: typeof body?.currency === "string" ? body.currency : undefined,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : undefined,
      stageId: typeof body?.stageId === "string" ? body.stageId : undefined,
      position: typeof body?.position === "number" ? body.position : undefined,
      contactId:
        body?.contactId === null
          ? null
          : typeof body?.contactId === "string"
            ? body.contactId
            : undefined,
      notes:
        body?.notes === null
          ? null
          : typeof body?.notes === "string"
            ? body.notes
            : undefined,
      tags: Array.isArray(body?.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      lostReason:
        body?.lostReason === null
          ? null
          : typeof body?.lostReason === "string"
            ? body.lostReason
            : undefined,
      sourceLabel:
        body?.sourceLabel === null
          ? null
          : typeof body?.sourceLabel === "string"
            ? body.sourceLabel
            : undefined,
      ownerId:
        body?.ownerId === null
          ? null
          : typeof body?.ownerId === "string"
            ? body.ownerId
            : undefined,
      ownerName:
        body?.ownerName === null
          ? null
          : typeof body?.ownerName === "string"
            ? body.ownerName
            : undefined,
      customFields:
        body?.customFields && typeof body.customFields === "object" && !Array.isArray(body.customFields)
          ? (body.customFields as Record<string, unknown>)
          : undefined,
    });

    if (!deal) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    return Response.json({ deal });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить сделку.");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Сделка не найдена." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const removed = await deleteDealCore(admin, userId, id);
    if (!removed) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить сделку.");
  }
}
