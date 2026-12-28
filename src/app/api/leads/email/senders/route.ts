import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { testSmtpConnection } from "@/lib/leads/email-delivery";
import {
  DOMAIN_API_DEFAULT_DAILY_LIMIT,
  SMTP_DEFAULT_DAILY_LIMIT,
  SMTP_MAX_DAILY_LIMIT,
  isForbiddenPlatformDomain,
  isMissingEmailMarketingTableError,
  isValidEmail,
  normalizeEmail,
} from "@/lib/leads/email-marketing";
import { toPublicSender, type EmailSenderFullRow } from "@/lib/leads/email-marketing-server";
import { encryptSmtpPassword } from "@/lib/leads/email-security";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_senders")
      .select("*")
      .eq("user_id", gate.access.userId)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json({ senders: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }

    return Response.json(
      {
        senders: ((data ?? []) as EmailSenderFullRow[]).map((row) => toPublicSender(row)),
        migrationPending: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить отправителей." },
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
    const kind = body.kind === "smtp" ? "smtp" : "domain_api";
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : "";
    const fromEmail = normalizeEmail(typeof body.from_email === "string" ? body.from_email : "");
    const replyToRaw = typeof body.reply_to === "string" ? normalizeEmail(body.reply_to) : "";

    if (!name) return Response.json({ error: "Укажите имя отправителя." }, { status: 400 });
    if (!isValidEmail(fromEmail)) return Response.json({ error: "Укажите корректный email отправителя." }, { status: 400 });
    if (replyToRaw && !isValidEmail(replyToRaw)) {
      return Response.json({ error: "Укажите корректный Reply-To email." }, { status: 400 });
    }

    const emailDomain = fromEmail.split("@")[1] ?? "";
    if (kind === "domain_api" && isForbiddenPlatformDomain(emailDomain)) {
      return Response.json(
        { error: "Домен strikeplatform.io и его поддомены запрещены для клиентских рассылок." },
        { status: 400 },
      );
    }

    const supabase = createSupabaseAdminClient();
    const { count: existingCount } = await supabase
      .from("email_senders")
      .select("id", { count: "exact", head: true })
      .eq("user_id", gate.access.userId);
    const isFirst = (existingCount ?? 0) === 0;

    if (kind === "domain_api") {
      const domainId = typeof body.domain_id === "string" ? body.domain_id.trim() : "";
      if (!domainId) return Response.json({ error: "Выберите подтверждённый домен." }, { status: 400 });

      const { data: dom } = await supabase
        .from("email_domains")
        .select("id, domain, status")
        .eq("id", domainId)
        .eq("user_id", gate.access.userId)
        .maybeSingle();
      if (!dom) return Response.json({ error: "Домен не найден." }, { status: 404 });
      if (emailDomain !== String(dom.domain).toLowerCase()) {
        return Response.json({ error: `Адрес отправителя должен заканчиваться на @${dom.domain}.` }, { status: 400 });
      }

      const rawLimit = Number(body.daily_limit ?? DOMAIN_API_DEFAULT_DAILY_LIMIT);
      const dailyLimit = Number.isFinite(rawLimit)
        ? Math.min(50_000, Math.max(1, Math.floor(rawLimit)))
        : DOMAIN_API_DEFAULT_DAILY_LIMIT;

      const { data, error } = await supabase
        .from("email_senders")
        .insert({
          user_id: gate.access.userId,
          kind: "domain_api",
          name,
          from_email: fromEmail,
          reply_to: replyToRaw || null,
          domain_id: domainId,
          daily_limit: dailyLimit,
          status: dom.status === "verified" ? "active" : "pending_verification",
          is_default: isFirst,
          last_verified_at: dom.status === "verified" ? new Date().toISOString() : null,
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      return Response.json(
        { sender: toPublicSender(data as EmailSenderFullRow) },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }

    // SMTP sender
    const smtpHost = typeof body.smtp_host === "string" ? body.smtp_host.trim().toLowerCase() : "";
    const smtpPort = Math.min(65535, Math.max(1, Math.floor(Number(body.smtp_port ?? 465) || 465)));
    const smtpSecure = body.smtp_secure !== false;
    const smtpUser = typeof body.smtp_user === "string" ? body.smtp_user.trim() : "";
    const smtpPass = typeof body.smtp_pass === "string" ? body.smtp_pass : "";
    const rawLimit = Number(body.daily_limit ?? SMTP_DEFAULT_DAILY_LIMIT);
    const dailyLimit = Number.isFinite(rawLimit)
      ? Math.min(SMTP_MAX_DAILY_LIMIT, Math.max(1, Math.floor(rawLimit)))
      : SMTP_DEFAULT_DAILY_LIMIT;

    if (!smtpHost || !smtpUser || !smtpPass) {
      return Response.json({ error: "Заполните SMTP Host, логин и пароль." }, { status: 400 });
    }

    const check = await testSmtpConnection({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      user: smtpUser,
      password: smtpPass,
    });
    if (!check.ok) {
      return Response.json({ error: `Ошибка SMTP: ${check.error}` }, { status: 400 });
    }

    const encrypted = encryptSmtpPassword(smtpPass);
    const { data, error } = await supabase
      .from("email_senders")
      .insert({
        user_id: gate.access.userId,
        kind: "smtp",
        name,
        from_email: fromEmail,
        reply_to: replyToRaw || null,
        smtp_host: smtpHost,
        smtp_port: smtpPort,
        smtp_secure: smtpSecure,
        smtp_user: smtpUser,
        smtp_pass_encrypted: encrypted,
        daily_limit: dailyLimit,
        status: "active",
        is_default: isFirst,
        last_verified_at: new Date().toISOString(),
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    return Response.json(
      { sender: toPublicSender(data as EmailSenderFullRow) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить отправителя." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
