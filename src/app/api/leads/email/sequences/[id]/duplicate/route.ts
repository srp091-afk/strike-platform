import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOwnedEmailSequence } from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const source = await getOwnedEmailSequence(gate.access.userId, id);
    if (!source) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const supabase = createSupabaseAdminClient();
    const { data: inserted, error } = await supabase
      .from("email_sequences")
      .insert({
        user_id: gate.access.userId,
        sender_id: source.sender_id,
        name: `${source.name} (копия)`.slice(0, 140),
        status: "draft",
        trigger_type: source.trigger_type,
        trigger_config: source.trigger_config,
        stop_config: source.stop_config,
        send_window: source.send_window,
        allow_reentry: source.allow_reentry,
      })
      .select("id")
      .single();
    if (error || !inserted) throw new Error(error?.message ?? "Не удалось продублировать цепочку.");

    const newId = String(inserted.id);
    if (source.steps.length > 0) {
      const { error: stepsErr } = await supabase.from("email_sequence_steps").insert(
        source.steps.map((s, idx) => ({
          sequence_id: newId,
          position: idx,
          delay_value: s.delay_value,
          delay_unit: s.delay_unit,
          subject: s.subject,
          preheader: s.preheader,
          template_mode: s.template_mode,
          body_text: s.body_text,
          design_config: s.design_config,
        })),
      );
      if (stepsErr) throw new Error(stepsErr.message);
    }

    const copy = await getOwnedEmailSequence(gate.access.userId, newId);
    return Response.json({ sequence: copy }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось продублировать цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
