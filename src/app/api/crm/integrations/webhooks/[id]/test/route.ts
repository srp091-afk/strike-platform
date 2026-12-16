import { connection } from "next/server";

import {
  deliverWebhookCore,
  listOutgoingWebhooksCore,
} from "@/lib/crm/automation";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Тестировать вебхуки может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const hooks = await listOutgoingWebhooksCore(admin, ctx.userId);
    const webhook = hooks.find((h) => h.id === id);
    if (!webhook) return Response.json({ error: "Вебхук не найден." }, { status: 404 });

    const delivery = await deliverWebhookCore(admin, webhook, "deal.created", {
      test: true,
      dealId: "00000000-0000-4000-8000-000000000001",
      title: "Тестовая заявка из STRIKE CRM",
      amount: 1500,
      currency: "USD",
      source: "manual",
      contact: {
        name: "Тестовый клиент",
        phone: "+15550001122",
        email: "test@strike.ai",
      },
    });

    return Response.json({ delivery });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось отправить тестовый вебхук.");
  }
}
