import { connection } from "next/server";

import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { mergeContactsCore } from "@/lib/crm/phase3";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;

    const primaryContactId =
      typeof body?.primaryContactId === "string" ? body.primaryContactId.trim() : "";
    const duplicateContactIds = Array.isArray(body?.duplicateContactIds)
      ? body.duplicateContactIds.filter((v): v is string => typeof v === "string")
      : [];

    const admin = createSupabaseAdminClient();
    const result = await mergeContactsCore(admin, userId, {
      primaryContactId,
      duplicateContactIds,
    });

    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось объединить контакты.");
  }
}
