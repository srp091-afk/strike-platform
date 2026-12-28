import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isMissingEmailMarketingTableError,
  mapEmailBroadcastRow,
  normalizeEmailAudienceFilter,
  normalizeEmailDesignConfig,
} from "@/lib/leads/email-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_broadcasts")
      .select("*")
      .eq("user_id", gate.access.userId)
      .order("created_at", { ascending: false });

    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json({ broadcasts: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }

    return Response.json(
      {
        broadcasts: (data ?? []).map((row) => mapEmailBroadcastRow(row as Record<string, unknown>)),
        migrationPending: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить рассылки." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const supabase = createSupabaseAdminClient();

    const { data, error } = await supabase
      .from("email_broadcasts")
      .insert({
        user_id: gate.access.userId,
        sender_id: typeof body.sender_id === "string" && body.sender_id.trim() ? body.sender_id.trim() : null,
        name: typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 140) : "Новая рассылка",
        subject: typeof body.subject === "string" ? body.subject.slice(0, 240) : "",
        preheader: typeof body.preheader === "string" ? body.preheader.slice(0, 240) : "",
        template_mode: body.template_mode === "branded" ? "branded" : "minimal",
        body_text: typeof body.body_text === "string" ? body.body_text.slice(0, 20_000) : "",
        design_config: normalizeEmailDesignConfig(body.design_config),
        audience_filter: normalizeEmailAudienceFilter(body.audience_filter),
        status: "draft",
        scheduled_at:
          typeof body.scheduled_at === "string" && body.scheduled_at.trim()
            ? new Date(body.scheduled_at).toISOString()
            : null,
      })
      .select("*")
      .single();

    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261242_email_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }

    return Response.json(
      { broadcast: mapEmailBroadcastRow(data as Record<string, unknown>) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось создать рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
