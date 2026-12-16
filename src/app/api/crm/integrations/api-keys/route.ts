import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { createApiKeyCore, listApiKeysCore } from "@/lib/crm/phase4";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const keys = await listApiKeysCore(admin, ctx.userId);
    return Response.json({ keys, canManageSettings: ctx.canManageSettings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить API-ключи.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Создавать API-ключи может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const created = await createApiKeyCore(admin, ctx.userId, {
      name: typeof body?.name === "string" ? body.name : "",
      defaultPipelineId:
        typeof body?.defaultPipelineId === "string" ? body.defaultPipelineId : null,
      defaultStageId: typeof body?.defaultStageId === "string" ? body.defaultStageId : null,
    });

    return Response.json(created, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать API-ключ.");
  }
}
