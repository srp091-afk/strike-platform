import { connection } from "next/server";

import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { findContactDuplicatesCore } from "@/lib/crm/phase3";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const userId = await requireCrmUser();
    const admin = createSupabaseAdminClient();
    const groups = await findContactDuplicatesCore(admin, userId);
    return Response.json({ groups });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось проверить дубликаты контактов.", 401);
  }
}
