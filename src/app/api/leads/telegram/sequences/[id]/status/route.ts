import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { validateSequenceSteps, type TelegramSequenceStatus } from "@/lib/leads/telegram-sequences";
import { getOwnedSequence } from "@/lib/leads/telegram-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { status?: unknown };
    const nextStatus =
      body.status === "active" || body.status === "paused" || body.status === "archived" || body.status === "draft"
        ? (body.status as TelegramSequenceStatus)
        : null;
    if (!nextStatus) {
      return Response.json({ error: "Некорректный статус цепочки." }, { status: 400 });
    }

    const sequence = await getOwnedSequence(gate.access.userId, id);
    if (!sequence) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    if (nextStatus === "active") {
      const check = validateSequenceSteps(sequence.steps, { requireNonEmpty: true });
      if (!check.ok) {
        return Response.json({ error: check.error }, { status: 400 });
      }
    }

    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("tg_sequences")
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);

    const updated = await getOwnedSequence(gate.access.userId, id);
    return Response.json({ sequence: updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось изменить статус цепочки." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
