import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { defaultEmailProvider } from "@/lib/leads/email-delivery";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();

    const { data: row } = await supabase
      .from("email_domains")
      .select("id, provider_domain_id")
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .maybeSingle();

    if (row?.provider_domain_id) {
      await defaultEmailProvider.deleteDomain(String(row.provider_domain_id)).catch(() => undefined);
    }

    const { error } = await supabase
      .from("email_domains")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);

    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить домен." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
