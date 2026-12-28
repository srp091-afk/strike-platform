import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeEmailTags, type EmailContactStatus } from "@/lib/leads/email-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (body.tags !== undefined) patch.tags = normalizeEmailTags(body.tags);
    if (typeof body.first_name === "string") patch.first_name = body.first_name.trim().slice(0, 120) || null;
    if (typeof body.last_name === "string") patch.last_name = body.last_name.trim().slice(0, 120) || null;
    if (typeof body.company === "string") patch.company = body.company.trim().slice(0, 160) || null;
    if (
      body.status === "active" ||
      body.status === "unsubscribed" ||
      body.status === "bounced" ||
      body.status === "complained"
    ) {
      patch.status = body.status as EmailContactStatus;
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_contacts")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return Response.json({ error: "Контакт не найден." }, { status: 404 });
    return Response.json({ contact: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить контакт." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("email_contacts")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить контакт." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
