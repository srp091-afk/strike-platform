import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { defaultEmailProvider } from "@/lib/leads/email-delivery";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();

    const { data: domainRow } = await supabase
      .from("email_domains")
      .select("*")
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .maybeSingle();
    if (!domainRow) return Response.json({ error: "Домен не найден." }, { status: 404 });
    if (!domainRow.provider_domain_id) {
      return Response.json({ error: "У домена отсутствует идентификатор у провайдера." }, { status: 400 });
    }

    const verified = await defaultEmailProvider.verifyDomain(String(domainRow.provider_domain_id));
    if (!verified.ok) {
      await supabase
        .from("email_domains")
        .update({ last_error: verified.error, last_checked_at: new Date().toISOString() })
        .eq("id", id);
      return Response.json({ error: verified.error }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from("email_domains")
      .update({
        status: verified.data.status,
        dns_records: verified.data.dnsRecords,
        last_checked_at: nowIso,
        verified_at: verified.data.status === "verified" ? nowIso : domainRow.verified_at,
        last_error: null,
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    // Promote any pending senders tied to this verified domain.
    if (verified.data.status === "verified") {
      await supabase
        .from("email_senders")
        .update({ status: "active", last_verified_at: nowIso, updated_at: nowIso })
        .eq("domain_id", id)
        .eq("user_id", gate.access.userId)
        .eq("status", "pending_verification");
    }

    return Response.json({ domain: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось проверить DNS." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
