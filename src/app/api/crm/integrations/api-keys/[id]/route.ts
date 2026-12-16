import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { deleteApiKeyCore } from "@/lib/crm/phase4";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Отзывать API-ключи может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const admin = createSupabaseAdminClient();
    const ok = await deleteApiKeyCore(admin, ctx.userId, id);
    if (!ok) return Response.json({ error: "API-ключ не найден." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось отозвать API-ключ.");
  }
}
