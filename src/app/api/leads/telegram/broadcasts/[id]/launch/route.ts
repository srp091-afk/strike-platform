import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { runTelegramBroadcastTick } from "@/lib/leads/telegram-broadcast-worker";
import { buildBroadcastPreviewRow, validateBroadcastContent } from "@/lib/leads/telegram-marketing";
import {
  getOwnedBroadcast,
  getOwnedTelegramBot,
  materializeBroadcastRecipients,
} from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { scheduledAt?: unknown };

    const broadcast = await getOwnedBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (broadcast.status === "sending" || broadcast.status === "completed") {
      return Response.json({ error: "Рассылка уже запущена или завершена." }, { status: 409 });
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

    const rawScheduled = typeof body.scheduledAt === "string" && body.scheduledAt.trim() ? body.scheduledAt.trim() : null;
    const scheduledDate = rawScheduled ? new Date(rawScheduled) : null;
    const isScheduledFuture = Boolean(scheduledDate && !Number.isNaN(scheduledDate.getTime()) && scheduledDate.getTime() > Date.now() + 30_000);

    const supabase = createSupabaseAdminClient();
    const total = await materializeBroadcastRecipients(supabase, broadcast);
    if (total === 0) {
      return Response.json({ error: "Под выбранный фильтр не подходит ни один активный подписчик." }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const nextStatus = isScheduledFuture ? "scheduled" : "sending";
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .update({
        status: nextStatus,
        scheduled_at: isScheduledFuture && scheduledDate ? scheduledDate.toISOString() : null,
        started_at: isScheduledFuture ? null : broadcast.started_at ?? nowIso,
        total_recipients: total,
        last_error: null,
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    if (!isScheduledFuture) {
      after(() => {
        void runTelegramBroadcastTick({ broadcastId: id });
      });
    }

    return Response.json(
      { broadcast: buildBroadcastPreviewRow(data as Record<string, unknown>), total },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось запустить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
