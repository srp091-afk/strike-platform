import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { buildBroadcastPreviewRow } from "@/lib/leads/telegram-marketing";
import { getOwnedBroadcast } from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const source = await getOwnedBroadcast(gate.access.userId, id);
    if (!source) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .insert({
        user_id: source.user_id,
        agent_id: source.agent_id,
        name: `${source.name} (Копия)`.slice(0, 140),
        status: "draft",
        message_text: source.message_text,
        media_type: source.media_type,
        media_url: source.media_url,
        buttons: source.buttons,
        audience_filter: source.audience_filter,
        inject_to_agent_context: source.inject_to_agent_context,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    return Response.json(
      { broadcast: buildBroadcastPreviewRow(data as Record<string, unknown>) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось дублировать рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
