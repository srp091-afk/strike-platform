import { connection } from "next/server";

import { loadCrmAnalyticsCore } from "@/lib/crm/analytics";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  CRM_ANALYTICS_PERIODS,
  type CrmAnalyticsPeriod,
} from "@/lib/crm/phase5-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canViewAnalytics) {
      return Response.json({ error: "Аналитика CRM недоступна для вашей роли." }, { status: 403 });
    }
    const url = new URL(request.url);
    const rawPeriod = url.searchParams.get("period") ?? "30d";
    const period = CRM_ANALYTICS_PERIODS.includes(rawPeriod as CrmAnalyticsPeriod)
      ? (rawPeriod as CrmAnalyticsPeriod)
      : "30d";

    const admin = createSupabaseAdminClient();
    const analytics = await loadCrmAnalyticsCore(admin, ctx.userId, {
      pipelineId: url.searchParams.get("pipelineId"),
      period,
      dateFrom: url.searchParams.get("dateFrom"),
      dateTo: url.searchParams.get("dateTo"),
      ownerId: url.searchParams.get("ownerId"),
    });

    return Response.json(analytics);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить аналитику CRM.", 401);
  }
}
