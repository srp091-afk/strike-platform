import { connection } from "next/server";

import {
  assertDealScopeAccess,
  requireCrmContext,
  resolveActorDisplayName,
} from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { handoffDealToProjectCore } from "@/lib/crm/projects-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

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
    const actorName = await resolveActorDisplayName(admin, ctx.actorId).catch(() => "CRM");

    const result = await handoffDealToProjectCore(admin, {
      userId: ctx.userId,
      dealId: id,
      targetPipelineId:
        typeof body?.targetPipelineId === "string" ? body.targetPipelineId : undefined,
      targetStageId:
        typeof body?.targetStageId === "string" ? body.targetStageId : undefined,
      copyFiles: typeof body?.copyFiles === "boolean" ? body.copyFiles : undefined,
      mode: "manual",
      actorName,
    });

    return Response.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось передать сделку в реализацию.");
  }
}
