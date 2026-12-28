import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; enrollmentId: string }> },
) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id, enrollmentId } = await context.params;
    const supabase = createSupabaseAdminClient();

    const { data: updated, error } = await supabase
      .from("tg_sequence_enrollments")
      .update({
        status: "stopped",
        stop_reason: "manual",
        stopped_at: new Date().toISOString(),
        next_send_at: null,
        claimed_at: null,
      })
      .eq("id", enrollmentId)
      .eq("sequence_id", id)
      .eq("user_id", gate.access.userId)
      .eq("status", "active")
      .select("id");
    if (error) throw new Error(error.message);

    if (updated && updated.length > 0) {
      const { data: seq } = await supabase
        .from("tg_sequences")
        .select("stopped_count")
        .eq("id", id)
        .maybeSingle();
      if (seq) {
        await supabase
          .from("tg_sequences")
          .update({ stopped_count: Number(seq.stopped_count ?? 0) + 1 })
          .eq("id", id);
      }
    }

    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось остановить участника." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
