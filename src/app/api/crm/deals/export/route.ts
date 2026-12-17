import { connection } from "next/server";

import { listDealsCore } from "@/lib/crm/core";
import { serializeDealsToCsv } from "@/lib/crm/csv";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canExportCsv) {
      return Response.json({ error: "Экспорт CSV запрещён для вашей роли." }, { status: 403 });
    }
    const url = new URL(request.url);
    const admin = createSupabaseAdminClient();

    const result = await listDealsCore(admin, ctx.userId, {
      pipelineId: url.searchParams.get("pipelineId"),
      view: "list",
      q: url.searchParams.get("q"),
      stageId: url.searchParams.get("stageId"),
      source: url.searchParams.get("source"),
      tag: url.searchParams.get("tag"),
      dateFrom: url.searchParams.get("dateFrom"),
      dateTo: url.searchParams.get("dateTo"),
      limit: 1000,
      offset: 0,
      scopeFilter:
        ctx.permissions.crmScope !== "all"
          ? { crmScope: ctx.permissions.crmScope, actorId: ctx.actorId }
          : null,
    });

    const stageNames = new Map(result.pipeline.stages.map((stage) => [stage.id, stage.name]));
    const csv = serializeDealsToCsv(result.deals, stageNames);

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="strike-crm-deals.csv"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось экспортировать сделки.");
  }
}
