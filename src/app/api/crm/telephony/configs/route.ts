import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type {
  CrmExtensionTarget,
  CrmTelephonyCredentials,
  CrmTelephonyProvider,
} from "@/lib/crm/phase5-types";
import {
  createTelephonyConfigCore,
  listTelephonyConfigsCore,
} from "@/lib/crm/telephony/service";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const configs = await listTelephonyConfigsCore(admin, ctx.userId);
    return Response.json({ configs, canManageSettings: ctx.canManageSettings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить настройки телефонии.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Настраивать телефонию может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const config = await createTelephonyConfigCore(admin, ctx.userId, {
      provider: (typeof body?.provider === "string"
        ? body.provider
        : "custom_sip") as CrmTelephonyProvider,
      name: typeof body?.name === "string" ? body.name : "",
      credentials:
        body?.credentials && typeof body.credentials === "object"
          ? (body.credentials as CrmTelephonyCredentials)
          : undefined,
      extensionMap:
        body?.extensionMap && typeof body.extensionMap === "object"
          ? (body.extensionMap as Record<string, CrmExtensionTarget>)
          : undefined,
      autoCreateDeal:
        typeof body?.autoCreateDeal === "boolean" ? body.autoCreateDeal : true,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : null,
      stageId: typeof body?.stageId === "string" ? body.stageId : null,
      autoTranscribe:
        typeof body?.autoTranscribe === "boolean" ? body.autoTranscribe : true,
    });

    return Response.json({ config }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать подключение телефонии.");
  }
}
