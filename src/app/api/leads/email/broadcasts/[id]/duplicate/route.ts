import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { mapEmailBroadcastRow } from "@/lib/leads/email-marketing";
import { getOwnedEmailBroadcast } from "@/lib/leads/email-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const src = await getOwnedEmailBroadcast(gate.access.userId, id);
    if (!src) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_broadcasts")
      .insert({
        user_id: src.user_id,
        sender_id: src.sender_id,
        name: `${src.name} (Копия)`.slice(0, 140),
        subject: src.subject,
        preheader: src.preheader,
        template_mode: src.template_mode,
        body_text: src.body_text,
        design_config: src.design_config,
        audience_filter: src.audience_filter,
        status: "draft",
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return Response.json(
      { broadcast: mapEmailBroadcastRow(data as Record<string, unknown>) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось дублировать рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
