import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  loadDealTimelineCore,
  parseTimelineFilter,
  parseTimelineLimit,
} from "@/lib/crm/timeline";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const url = new URL(request.url);
    const filter = parseTimelineFilter(url.searchParams.get("filter"));
    const limit = parseTimelineLimit(url.searchParams.get("limit"));

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }
    const result = await loadDealTimelineCore(admin, ctx.userId, id, { filter, limit });
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить ленту событий сделки.");
  }
}
