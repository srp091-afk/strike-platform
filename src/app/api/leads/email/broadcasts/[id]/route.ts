import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  mapEmailBroadcastRow,
  normalizeEmailAudienceFilter,
  normalizeEmailDesignConfig,
} from "@/lib/leads/email-marketing";
import { getOwnedEmailBroadcast } from "@/lib/leads/email-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const broadcast = await getOwnedEmailBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    return Response.json({ broadcast }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const existing = await getOwnedEmailBroadcast(gate.access.userId, id);
    if (!existing) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (existing.status === "sending" || existing.status === "completed") {
      return Response.json({ error: "Поставьте рассылку на паузу или дублируйте для изменений." }, { status: 409 });
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.sender_id === null) patch.sender_id = null;
    else if (typeof body.sender_id === "string") patch.sender_id = body.sender_id.trim() || null;
    if (typeof body.name === "string") patch.name = body.name.trim().slice(0, 140) || "Новая рассылка";
    if (typeof body.subject === "string") patch.subject = body.subject.slice(0, 240);
    if (typeof body.preheader === "string") patch.preheader = body.preheader.slice(0, 240);
    if (body.template_mode === "minimal" || body.template_mode === "branded") patch.template_mode = body.template_mode;
    if (typeof body.body_text === "string") patch.body_text = body.body_text.slice(0, 20_000);
    if (body.design_config !== undefined) patch.design_config = normalizeEmailDesignConfig(body.design_config);
    if (body.audience_filter !== undefined) patch.audience_filter = normalizeEmailAudienceFilter(body.audience_filter);
    if (body.scheduled_at === null) patch.scheduled_at = null;
    else if (typeof body.scheduled_at === "string" && body.scheduled_at.trim()) {
      const d = new Date(body.scheduled_at);
      if (!Number.isNaN(d.getTime())) patch.scheduled_at = d.toISOString();
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_broadcasts")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return Response.json(
      { broadcast: mapEmailBroadcastRow(data as Record<string, unknown>) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("email_broadcasts")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
