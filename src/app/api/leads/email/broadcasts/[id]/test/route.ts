import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isValidEmail,
  normalizeEmail,
  validateEmailBroadcastContent,
} from "@/lib/leads/email-marketing";
import {
  getOwnedEmailBroadcast,
  getOwnedEmailSender,
  sendBroadcastEmailToRecipient,
} from "@/lib/leads/email-marketing-server";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { toEmail?: unknown };
    const toEmail = normalizeEmail(typeof body.toEmail === "string" ? body.toEmail : "");
    if (!isValidEmail(toEmail)) {
      return Response.json({ error: "Укажите корректный email для теста." }, { status: 400 });
    }

    const broadcast = await getOwnedEmailBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (!broadcast.sender_id) return Response.json({ error: "Сначала выберите отправителя." }, { status: 400 });

    const sender = await getOwnedEmailSender(gate.access.userId, broadcast.sender_id);
    if (!sender || sender.status !== "active") {
      return Response.json({ error: "Выбранный отправитель не подтверждён или недоступен." }, { status: 400 });
    }

    const check = validateEmailBroadcastContent({
      subject: broadcast.subject,
      body_text: broadcast.body_text,
      template_mode: broadcast.template_mode,
      design_config: broadcast.design_config,
    });
    if (!check.ok) return Response.json({ error: check.error }, { status: 400 });

    const sent = await sendBroadcastEmailToRecipient(sender, broadcast, {
      email: toEmail,
      first_name: "Александр",
      last_name: "Иванов",
      company: "Acme Corp",
    });

    if (!sent.ok) {
      return Response.json({ error: sent.error }, { status: 400 });
    }
    return Response.json({ ok: true, messageId: sent.messageId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить тест." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
