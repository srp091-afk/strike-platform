import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  SMTP_MAX_DAILY_LIMIT,
  isValidEmail,
  normalizeEmail,
} from "@/lib/leads/email-marketing";
import { getOwnedEmailSender, toPublicSender, type EmailSenderFullRow } from "@/lib/leads/email-marketing-server";
import { encryptSmtpPassword } from "@/lib/leads/email-security";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const existing = await getOwnedEmailSender(gate.access.userId, id);
    if (!existing) return Response.json({ error: "Отправитель не найден." }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim().slice(0, 100);
    if (body.reply_to === null) {
      patch.reply_to = null;
    } else if (typeof body.reply_to === "string") {
      const rt = normalizeEmail(body.reply_to);
      if (rt && !isValidEmail(rt)) return Response.json({ error: "Некорректный Reply-To." }, { status: 400 });
      patch.reply_to = rt || null;
    }
    if (body.daily_limit !== undefined) {
      const cap = existing.kind === "smtp" ? SMTP_MAX_DAILY_LIMIT : 50_000;
      const val = Number(body.daily_limit);
      if (Number.isFinite(val)) patch.daily_limit = Math.min(cap, Math.max(1, Math.floor(val)));
    }
    if (typeof body.smtp_pass === "string" && body.smtp_pass.length > 0 && existing.kind === "smtp") {
      patch.smtp_pass_encrypted = encryptSmtpPassword(body.smtp_pass);
    }
    if (body.is_default === true) {
      const supabase = createSupabaseAdminClient();
      await supabase
        .from("email_senders")
        .update({ is_default: false })
        .eq("user_id", gate.access.userId);
      patch.is_default = true;
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_senders")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return Response.json(
      { sender: toPublicSender(data as EmailSenderFullRow) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить отправителя." },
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
      .from("email_senders")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить отправителя." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
