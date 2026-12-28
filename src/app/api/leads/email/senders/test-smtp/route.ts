import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { testSmtpConnection } from "@/lib/leads/email-delivery";

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const host = typeof body.smtp_host === "string" ? body.smtp_host.trim().toLowerCase() : "";
    const port = Math.min(65535, Math.max(1, Math.floor(Number(body.smtp_port ?? 465) || 465)));
    const secure = body.smtp_secure !== false;
    const user = typeof body.smtp_user === "string" ? body.smtp_user.trim() : "";
    const password = typeof body.smtp_pass === "string" ? body.smtp_pass : "";

    if (!host || !user || !password) {
      return Response.json({ error: "Укажите Host, логин и пароль SMTP." }, { status: 400 });
    }

    const res = await testSmtpConnection({ host, port, secure, user, password });
    if (!res.ok) {
      return Response.json({ ok: false, error: res.error }, { status: 400 });
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Ошибка проверки SMTP." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
