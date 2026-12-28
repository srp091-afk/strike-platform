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
    const broadcast = await getOwnedBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (broadcast.status !== "sending" && broadcast.status !== "scheduled") {
      return Response.json({ error: "Можно поставить на паузу только активную или запланированную рассылку." }, { status: 409 });
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .update({ status: "paused", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    return Response.json(
      { broadcast: buildBroadcastPreviewRow(data as Record<string, unknown>) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось поставить рассылку на паузу." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
