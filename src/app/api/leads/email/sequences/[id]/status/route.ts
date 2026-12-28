import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOwnedEmailSender } from "@/lib/leads/email-marketing-server";
import {
  validateEmailSequenceSteps,
  type EmailSequenceStatus,
} from "@/lib/leads/email-sequences";
import { getOwnedEmailSequence } from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const seq = await getOwnedEmailSequence(gate.access.userId, id);
    if (!seq) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as { status?: unknown };
    const nextStatus: EmailSequenceStatus | null =
      body.status === "active" || body.status === "paused" || body.status === "archived" || body.status === "draft"
        ? body.status
        : null;
    if (!nextStatus) return Response.json({ error: "Некорректный статус." }, { status: 400 });

    if (nextStatus === "active") {
      if (!seq.sender_id) {
        return Response.json({ error: "Выберите активного отправителя перед запуском цепочки." }, { status: 400 });
      }
      const sender = await getOwnedEmailSender(gate.access.userId, seq.sender_id);
      if (!sender || sender.status !== "active") {
        return Response.json({ error: "Выбранный отправитель не подтверждён или отключён." }, { status: 400 });
      }
      const validation = validateEmailSequenceSteps(seq.steps, { requireNonEmpty: true });
      if (!validation.ok) {
        return Response.json({ error: validation.error }, { status: 400 });
      }
    }

    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("email_sequences")
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);

    const updated = await getOwnedEmailSequence(gate.access.userId, id);
    return Response.json({ sequence: updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить статус." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
