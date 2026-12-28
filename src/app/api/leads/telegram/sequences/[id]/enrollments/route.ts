import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { isMissingTelegramSequenceTableError } from "@/lib/leads/telegram-sequences";
import { getOwnedSequence } from "@/lib/leads/telegram-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const sequence = await getOwnedSequence(gate.access.userId, id);
    if (!sequence) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_sequence_enrollments")
      .select("*, subscriber:tg_subscribers(first_name, last_name, username)")
      .eq("sequence_id", id)
      .eq("user_id", gate.access.userId)
      .order("enrolled_at", { ascending: false })
      .limit(200);

    if (error) {
      if (isMissingTelegramSequenceTableError(error)) {
        return Response.json({ enrollments: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }

    return Response.json({ enrollments: data ?? [], migrationPending: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить участников." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
