import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  createInboundSourceCore,
  listInboundSourcesCore,
} from "@/lib/crm/phase4";
import type { CrmFieldMapping, CrmInboundSourceKind } from "@/lib/crm/phase4-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const sources = await listInboundSourcesCore(admin, ctx.userId);
    return Response.json({ sources, canManageSettings: ctx.canManageSettings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить источники заявок.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Управлять источниками может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const source = await createInboundSourceCore(admin, ctx.userId, {
      name: typeof body?.name === "string" ? body.name : "",
      kind: (typeof body?.kind === "string" ? body.kind : "js_snippet") as CrmInboundSourceKind,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : null,
      stageId: typeof body?.stageId === "string" ? body.stageId : null,
      allowedOrigins: Array.isArray(body?.allowedOrigins)
        ? body.allowedOrigins.filter((o): o is string => typeof o === "string")
        : [],
      fieldMapping:
        body?.fieldMapping && typeof body.fieldMapping === "object"
          ? (body.fieldMapping as CrmFieldMapping)
          : undefined,
    });

    return Response.json({ source }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать источник.");
  }
}
