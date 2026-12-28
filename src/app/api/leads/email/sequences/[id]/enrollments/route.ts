import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { isMissingEmailSequenceTableError } from "@/lib/leads/email-sequences";
import { getOwnedEmailSequence } from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const seq = await getOwnedEmailSequence(gate.access.userId, id);
    if (!seq) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_sequence_enrollments")
      .select("*, contact:email_contacts(email, first_name, last_name, company)")
      .eq("sequence_id", id)
      .eq("user_id", gate.access.userId)
      .order("enrolled_at", { ascending: false })
      .limit(200);

    if (error) {
      if (isMissingEmailSequenceTableError(error)) {
        return Response.json({ enrollments: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }

    return Response.json(
      { enrollments: data ?? [], migrationPending: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить участников." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
