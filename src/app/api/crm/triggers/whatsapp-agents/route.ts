import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { listWhatsAppAutomationAgents } from "@/lib/crm/whatsapp-lead-automation-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const agents = await listWhatsAppAutomationAgents(admin, ctx.userId);
    return Response.json({ agents });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить WhatsApp-агентов.", 401);
  }
}
