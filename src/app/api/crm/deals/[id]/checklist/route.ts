import { connection } from "next/server";

import { getDealByIdCore, listPipelinesWithStagesCore } from "@/lib/crm/core";
import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  createChecklistItemCore,
  listDealChecklistCore,
  seedChecklistFromPipelineCore,
} from "@/lib/crm/projects-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const result = await listDealChecklistCore(admin, ctx.userId, id);
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить чек-лист.");
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;

    if (body?.action === "apply_template") {
      const [deal, pipelines] = await Promise.all([
        getDealByIdCore(admin, ctx.userId, id),
        listPipelinesWithStagesCore(admin, ctx.userId),
      ]);
      if (!deal) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
      const pipe = pipelines.find((p) => p.id === deal.pipelineId);
      const result = await seedChecklistFromPipelineCore(
        admin,
        ctx.userId,
        id,
        pipe?.defaultChecklist ?? [],
      );
      return Response.json(result, { status: 201 });
    }

    const title = typeof body?.title === "string" ? body.title : "";
    const result = await createChecklistItemCore(admin, ctx.userId, id, title);
    return Response.json(result, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось добавить пункт чек-листа.");
  }
}
