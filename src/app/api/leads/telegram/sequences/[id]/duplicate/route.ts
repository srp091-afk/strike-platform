import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOwnedSequence } from "@/lib/leads/telegram-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const source = await getOwnedSequence(gate.access.userId, id);
    if (!source) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const supabase = createSupabaseAdminClient();
    const { data: created, error } = await supabase
      .from("tg_sequences")
      .insert({
        user_id: source.user_id,
        agent_id: source.agent_id,
        name: `${source.name} (Копия)`.slice(0, 140),
        status: "draft",
        trigger_type: source.trigger_type,
        trigger_config: source.trigger_config,
        stop_config: source.stop_config,
        send_window: source.send_window,
        inject_to_agent_context: source.inject_to_agent_context,
        allow_reentry: source.allow_reentry,
      })
      .select("id")
      .single();
    if (error || !created) throw new Error(error?.message ?? "Не удалось дублировать цепочку.");

    if (source.steps.length > 0) {
      const { error: stepsErr } = await supabase.from("tg_sequence_steps").insert(
        source.steps.map((step, index) => ({
          sequence_id: created.id,
          position: index,
          delay_value: step.delay_value,
          delay_unit: step.delay_unit,
          message_text: step.message_text,
          media_type: step.media_type,
          media_url: step.media_url,
          buttons: step.buttons,
        })),
      );
      if (stepsErr) throw new Error(stepsErr.message);
    }

    const sequence = await getOwnedSequence(gate.access.userId, String(created.id));
    return Response.json({ sequence }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось дублировать цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
