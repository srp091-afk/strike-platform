import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { listActiveIncomingCallsCore } from "@/lib/crm/telephony/service";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const res = await listActiveIncomingCallsCore(admin, ctx.userId);
    return Response.json(res);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось проверить активные звонки.", 401);
  }
}
