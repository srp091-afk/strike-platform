import { connection } from "next/server";

import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { sendDealChatReplyCore } from "@/lib/crm/timeline";
import { sendOperatorReply } from "@/lib/operator-reply";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const text = typeof body?.text === "string" ? body.text : "";

    const admin = createSupabaseAdminClient();
    const item = await sendDealChatReplyCore(admin, userId, id, text, {
      sendOperatorReply,
    });

    return Response.json({ item }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось отправить ответ клиенту.");
  }
}
