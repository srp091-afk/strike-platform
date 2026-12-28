import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { defaultEmailProvider, isResendGatewayConfigured } from "@/lib/leads/email-delivery";
import {
  isMissingEmailMarketingTableError,
  validateCustomSenderDomain,
} from "@/lib/leads/email-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_domains")
      .select("*")
      .eq("user_id", gate.access.userId)
      .order("created_at", { ascending: false });

    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json(
          { domains: [], gatewayConfigured: isResendGatewayConfigured(), migrationPending: true },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      throw new Error(error.message);
    }

    return Response.json(
      { domains: data ?? [], gatewayConfigured: isResendGatewayConfigured(), migrationPending: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить домены." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;

    if (!isResendGatewayConfigured()) {
      return Response.json(
        { error: "API-шлюз Resend не настроен в окружении (RESEND_API_KEY). Вы можете подключить свой SMTP." },
        { status: 503 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as { domain?: unknown };
    const validated = validateCustomSenderDomain(typeof body.domain === "string" ? body.domain : "");
    if (!validated.ok) {
      return Response.json({ error: validated.error }, { status: 400 });
    }

    const created = await defaultEmailProvider.createDomain(validated.domain);
    if (!created.ok) {
      return Response.json({ error: created.error }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_domains")
      .insert({
        user_id: gate.access.userId,
        provider: defaultEmailProvider.id,
        domain: validated.domain,
        provider_domain_id: created.data.id,
        status: created.data.status,
        dns_records: created.data.dnsRecords,
        last_checked_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505" || /duplicate key/i.test(error.message)) {
        return Response.json({ error: "Этот домен уже добавлен в вашем кабинете." }, { status: 409 });
      }
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261242_email_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }

    return Response.json({ domain: data }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить домен." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
