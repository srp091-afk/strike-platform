import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { WhatsAppGreetingMode } from "@/lib/crm/phase4-types";
import { testSendWhatsAppGreeting } from "@/lib/crm/whatsapp-lead-automation-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Отправлять тестовое сообщение может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный JSON-запрос." }, { status: 400 });
    }

    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (!agentId || !phone) {
      return Response.json(
        { error: "Укажите агента и номер телефона для тестовой отправки." },
        { status: 400 },
      );
    }

    const admin = createSupabaseAdminClient();
    const result = await testSendWhatsAppGreeting(admin, ctx.userId, {
      agentId,
      phone,
      name: typeof body.name === "string" ? body.name : null,
      address: typeof body.address === "string" ? body.address : null,
      formName: typeof body.formName === "string" ? body.formName : null,
      details: body.details,
      greetingMode: (body.greetingMode === "template" ? "template" : "ai") as WhatsAppGreetingMode,
      aiStylePrompt: typeof body.aiStylePrompt === "string" ? body.aiStylePrompt : null,
      templateVariants: Array.isArray(body.templateVariants)
        ? body.templateVariants.filter((v): v is string => typeof v === "string")
        : undefined,
    });

    if (!result.ok) {
      return Response.json({ ok: false, error: result.error }, { status: 400 });
    }

    return Response.json(result, { status: 200 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось отправить тестовое приветствие в WhatsApp.");
  }
}
