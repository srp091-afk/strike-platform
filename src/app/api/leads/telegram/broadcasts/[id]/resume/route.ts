import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { runTelegramBroadcastTick } from "@/lib/leads/telegram-broadcast-worker";
import { buildBroadcastPreviewRow, validateBroadcastContent } from "@/lib/leads/telegram-marketing";
import { getOwnedBroadcast, getOwnedTelegramBot } from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const broadcast = await getOwnedBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (broadcast.status !== "paused" && broadcast.status !== "failed") {
      return Response.json({ error: "Можно продолжить только рассылку на паузе." }, { status: 409 });
    }

    const bot = await getOwnedTelegramBot(gate.access.userId, broadcast.agent_id);
    if (!bot) return Response.json({ error: "Telegram-бот агента не подключён." }, { status: 400 });

    const validation = validateBroadcastContent({
      message_text: broadcast.message_text,
      media_type: broadcast.media_type,
      media_url: broadcast.media_url,
      buttons: broadcast.buttons,
    });
    if (!validation.ok) return Response.json({ error: validation.error }, { status: 400 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .update({ status: "sending", last_error: null, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    after(() => {
      void runTelegramBroadcastTick({ broadcastId: id });
    });

    return Response.json(
      { broadcast: buildBroadcastPreviewRow(data as Record<string, unknown>) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось продолжить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
