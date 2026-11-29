import { connection } from "next/server";

import { deniedStatus } from "@/lib/account-context";
import { requireCrmUser } from "@/lib/crm/guard";
import { CRM_STATUSES, deleteCrmLead, updateCrmLead, type CrmStatus } from "@/lib/crm/leads";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Заявка не найдена." }, { status: 404 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const status = typeof body?.status === "string" && CRM_STATUSES.includes(body.status as CrmStatus) ? (body.status as CrmStatus) : undefined;
    const notes = typeof body?.notes === "string" ? body.notes.slice(0, 4000) : undefined;
    const dealAmount = body?.dealAmount === null ? null : typeof body?.dealAmount === "number" && Number.isFinite(body.dealAmount) ? Math.max(0, body.dealAmount) : undefined;
    const name = typeof body?.name === "string" ? body.name.slice(0, 120) : undefined;
    const phone = typeof body?.phone === "string" ? body.phone.slice(0, 32) : undefined;
    const email = typeof body?.email === "string" ? body.email.slice(0, 160) : undefined;
    const messenger = typeof body?.messenger === "string" ? body.messenger.slice(0, 40) : undefined;
    const lead = await updateCrmLead(userId, id, { status, notes, dealAmount, name, phone, email, messenger });
    if (!lead) return Response.json({ error: "Заявка не найдена." }, { status: 404 });
    return Response.json({ lead });
  } catch (error) {
    return Response.json({ error: "Не удалось сохранить заявку." }, { status: deniedStatus(error, 500) });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Заявка не найдена." }, { status: 404 });
    const removed = await deleteCrmLead(userId, id);
    if (!removed) return Response.json({ error: "Заявка не найдена." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: "Не удалось удалить заявку." }, { status: deniedStatus(error, 500) });
  }
}
