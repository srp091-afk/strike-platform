import { connection } from "next/server";

import { importDealsBatchCore } from "@/lib/crm/core";
import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmImportRow } from "@/lib/crm/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const rawRows = Array.isArray(body?.rows) ? body.rows : [];
    if (rawRows.length === 0) {
      return Response.json({ error: "Список строк для импорта пуст." }, { status: 400 });
    }

    const rows: CrmImportRow[] = rawRows
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .slice(0, 1000)
      .map((item) => ({
        name: typeof item.name === "string" ? item.name : undefined,
        phone: typeof item.phone === "string" ? item.phone : undefined,
        email: typeof item.email === "string" ? item.email : undefined,
        company: typeof item.company === "string" ? item.company : undefined,
        address: typeof item.address === "string" ? item.address : undefined,
        title: typeof item.title === "string" ? item.title : undefined,
        amount:
          typeof item.amount === "number"
            ? item.amount
            : typeof item.amount === "string"
              ? Number(item.amount) || 0
              : undefined,
        dealDate:
          typeof item.dealDate === "string"
            ? item.dealDate
            : typeof item.dealDate === "number"
              ? String(item.dealDate)
              : undefined,
        source: typeof item.source === "string" ? item.source : undefined,
        details: typeof item.details === "string" ? item.details : undefined,
        notes: typeof item.notes === "string" ? item.notes : undefined,
      }));

    const admin = createSupabaseAdminClient();
    const result = await importDealsBatchCore(admin, userId, {
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : undefined,
      stageId: typeof body?.stageId === "string" ? body.stageId : undefined,
      currency: typeof body?.currency === "string" ? body.currency : undefined,
      rows,
    });

    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось импортировать сделки.");
  }
}
