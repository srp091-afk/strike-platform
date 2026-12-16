import { connection } from "next/server";

import {
  createOutgoingWebhookCore,
  listOutgoingWebhooksCore,
} from "@/lib/crm/automation";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmWebhookEventType } from "@/lib/crm/phase4-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const webhooks = await listOutgoingWebhooksCore(admin, ctx.userId);
    return Response.json({ webhooks, canManageSettings: ctx.canManageSettings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить исходящие вебхуки.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Создавать исходящие вебхуки может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const webhook = await createOutgoingWebhookCore(admin, ctx.userId, {
      name: typeof body?.name === "string" ? body.name : "",
      targetUrl: typeof body?.targetUrl === "string" ? body.targetUrl : "",
      events: Array.isArray(body?.events)
        ? (body.events.filter((e): e is string => typeof e === "string") as CrmWebhookEventType[])
        : undefined,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : true,
    });

    return Response.json({ webhook }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать исходящий вебхук.");
  }
}
