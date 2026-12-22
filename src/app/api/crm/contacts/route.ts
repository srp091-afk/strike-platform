import { connection } from "next/server";

import {
  getLockedCrmContactIds,
  getLockedSiteSubmissionIds,
  maskLockedCrmContact,
} from "@/lib/billing/sites-entitlements";
import {
  DEFAULT_CONTACTS_LIMIT,
  MAX_CONTACTS_LIMIT,
  createContactCore,
  listContactsCore,
  parseLimit,
  parseOffset,
} from "@/lib/crm/core";
import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const url = new URL(request.url);
    const admin = createSupabaseAdminClient();

    const [result, lockedSubmissionIds] = await Promise.all([
      listContactsCore(admin, userId, {
        q: url.searchParams.get("q"),
        limit: parseLimit(url.searchParams.get("limit"), DEFAULT_CONTACTS_LIMIT, MAX_CONTACTS_LIMIT),
        offset: parseOffset(url.searchParams.get("offset")),
      }),
      getLockedSiteSubmissionIds(admin, userId),
    ]);
    const lockedContactIds = await getLockedCrmContactIds(admin, userId, lockedSubmissionIds);

    return Response.json({
      ...result,
      contacts:
        lockedContactIds.size > 0
          ? result.contacts.map((contact) => maskLockedCrmContact(contact, lockedContactIds))
          : result.contacts,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить контакты CRM.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const contact = await createContactCore(admin, userId, {
      name: typeof body?.name === "string" ? body.name : undefined,
      phone: typeof body?.phone === "string" ? body.phone : undefined,
      email: typeof body?.email === "string" ? body.email : undefined,
      company: typeof body?.company === "string" ? body.company : undefined,
      address: typeof body?.address === "string" ? body.address : undefined,
      telegramHandle: typeof body?.telegramHandle === "string" ? body.telegramHandle : undefined,
      instagramHandle: typeof body?.instagramHandle === "string" ? body.instagramHandle : undefined,
      tags: Array.isArray(body?.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      customFields:
        body?.customFields && typeof body.customFields === "object" && !Array.isArray(body.customFields)
          ? (body.customFields as Record<string, unknown>)
          : undefined,
    });

    return Response.json({ contact }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать контакт.");
  }
}
