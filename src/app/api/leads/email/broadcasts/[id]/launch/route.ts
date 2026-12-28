import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { runEmailBroadcastTick } from "@/lib/leads/email-broadcast-worker";
import { mapEmailBroadcastRow, validateEmailBroadcastContent } from "@/lib/leads/email-marketing";
import {
  getOwnedEmailBroadcast,
  getOwnedEmailSender,
  materializeEmailBroadcastRecipients,
} from "@/lib/leads/email-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { scheduledAt?: unknown };

    const broadcast = await getOwnedEmailBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (broadcast.status === "sending" || broadcast.status === "completed") {
      return Response.json({ error: "Рассылка уже запущена или завершена." }, { status: 409 });
    }
    if (!broadcast.sender_id) {
      return Response.json({ error: "Выберите отправителя для рассылки." }, { status: 400 });
    }

    const sender = await getOwnedEmailSender(gate.access.userId, broadcast.sender_id);
    if (!sender || sender.status !== "active") {
      return Response.json({ error: "Выбранный отправитель не подтверждён или недоступен." }, { status: 400 });
    }

    const check = validateEmailBroadcastContent({
      subject: broadcast.subject,
      body_text: broadcast.body_text,
      template_mode: broadcast.template_mode,
      design_config: broadcast.design_config,
    });
    if (!check.ok) return Response.json({ error: check.error }, { status: 400 });

    const rawScheduled = typeof body.scheduledAt === "string" && body.scheduledAt.trim() ? body.scheduledAt.trim() : null;
    const scheduledDate = rawScheduled ? new Date(rawScheduled) : null;
    const isFuture = Boolean(scheduledDate && !Number.isNaN(scheduledDate.getTime()) && scheduledDate.getTime() > Date.now() + 30_000);

    const supabase = createSupabaseAdminClient();
    const total = await materializeEmailBroadcastRecipients(supabase, broadcast);
    if (total === 0) {
      return Response.json({ error: "Нет активных получателей под выбранный сегмент (с учётом чёрного списка)." }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from("email_broadcasts")
      .update({
        status: isFuture ? "scheduled" : "sending",
        scheduled_at: isFuture && scheduledDate ? scheduledDate.toISOString() : null,
        started_at: isFuture ? null : broadcast.started_at ?? nowIso,
        total_recipients: total,
        last_error: null,
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    if (!isFuture) {
      after(() => {
        void runEmailBroadcastTick({ broadcastId: id });
      });
    }

    return Response.json(
      { broadcast: mapEmailBroadcastRow(data as Record<string, unknown>), total },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось запустить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
