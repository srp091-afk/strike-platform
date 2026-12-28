import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { runEmailBroadcastTick } from "@/lib/leads/email-broadcast-worker";
import { mapEmailBroadcastRow } from "@/lib/leads/email-marketing";
import { getOwnedEmailBroadcast } from "@/lib/leads/email-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const broadcast = await getOwnedEmailBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (broadcast.status !== "paused" && broadcast.status !== "failed") {
      return Response.json({ error: "Можно продолжить только рассылку на паузе." }, { status: 409 });
    }
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_broadcasts")
      .update({ status: "sending", last_error: null, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    after(() => {
      void runEmailBroadcastTick({ broadcastId: id });
    });

    return Response.json(
      { broadcast: mapEmailBroadcastRow(data as Record<string, unknown>) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось продолжить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
