import { connection } from "next/server";

import { listWebhookDeliveriesCore } from "@/lib/crm/automation";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const deliveries = await listWebhookDeliveriesCore(admin, ctx.userId, id, 25);
    return Response.json({ deliveries });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить журнал доставок.", 401);
  }
}
