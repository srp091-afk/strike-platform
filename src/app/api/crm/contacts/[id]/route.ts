import { connection } from "next/server";

import {
  getLockedCrmContactIds,
  getLockedSiteSubmissionIds,
  maskLockedCrmContact,
  maskLockedCrmDeal,
} from "@/lib/billing/sites-entitlements";
import { deleteContactCore, getContactByIdCore, updateContactCore } from "@/lib/crm/core";
import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Контакт не найден." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const [result, lockedSubmissionIds] = await Promise.all([
      getContactByIdCore(admin, userId, id),
      getLockedSiteSubmissionIds(admin, userId),
    ]);
    if (!result) return Response.json({ error: "Контакт не найден." }, { status: 404 });
    const lockedContactIds = await getLockedCrmContactIds(admin, userId, lockedSubmissionIds);
    return Response.json({
      ...result,
      contact: maskLockedCrmContact(result.contact, lockedContactIds),
      deals: result.deals.map((deal) => maskLockedCrmDeal(deal, lockedSubmissionIds)),
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить контакт.", 401);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Контакт не найден." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const contact = await updateContactCore(admin, userId, id, {
      name: typeof body?.name === "string" ? body.name : undefined,
      phone:
        body?.phone === null
          ? null
          : typeof body?.phone === "string"
            ? body.phone
            : undefined,
      email:
        body?.email === null
          ? null
          : typeof body?.email === "string"
            ? body.email
            : undefined,
      company:
        body?.company === null
          ? null
          : typeof body?.company === "string"
            ? body.company
            : undefined,
      address:
        body?.address === null
          ? null
          : typeof body?.address === "string"
            ? body.address
            : undefined,
      telegramHandle:
        body?.telegramHandle === null
          ? null
          : typeof body?.telegramHandle === "string"
            ? body.telegramHandle
            : undefined,
      instagramHandle:
        body?.instagramHandle === null
          ? null
          : typeof body?.instagramHandle === "string"
            ? body.instagramHandle
            : undefined,
      tags: Array.isArray(body?.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      customFields:
        body?.customFields && typeof body.customFields === "object" && !Array.isArray(body.customFields)
          ? (body.customFields as Record<string, unknown>)
          : undefined,
    });

    if (!contact) return Response.json({ error: "Контакт не найден." }, { status: 404 });
    return Response.json({ contact });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить контакт.");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Контакт не найден." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const removed = await deleteContactCore(admin, userId, id);
    if (!removed) return Response.json({ error: "Контакт не найден." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить контакт.");
  }
}
