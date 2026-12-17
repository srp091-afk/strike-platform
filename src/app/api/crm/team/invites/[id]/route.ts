import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageTeam) {
      return Response.json({ error: "Отзывать приглашения могут только владелец и РОП." }, { status: 403 });
    }

    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Приглашение не найдено." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("account_team_invites")
      .update({ status: "revoked" })
      .eq("id", id)
      .eq("owner_user_id", ctx.userId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) {
      return Response.json({ error: "Приглашение не найдено или уже использовано." }, { status: 404 });
    }

    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось отозвать приглашение.");
  }
}
