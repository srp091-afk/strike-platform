import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { getVoiceAgentById } from "@/lib/voice/agents";
import { sendVoiceEmail, sendVoiceSheet, sendVoiceTelegram } from "@/lib/voice/lead-delivery";
import type { VoiceLeadTemplateData } from "@/lib/voice/lead-integrations";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    await getEffectiveUserId();
    const { id } = await context.params;
    const agent = await getVoiceAgentById(id);
    if (!agent) {
      return Response.json({ error: "Голосовой агент не найден." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as {
      kind?: string;
      agentName?: string;
      chatId?: string;
      template?: string;
      recipients?: string;
      subject?: string;
      webhookUrl?: string;
    } | null;

    const lead = buildSampleVoiceLead(agent.id, body?.agentName?.trim() || agent.name);

    if (body?.kind === "telegram") {
      const sent = await sendVoiceTelegram(body.chatId ?? "", lead, body.template);
      return sent.ok
        ? Response.json({ ok: true, message: "Отправлено в Telegram ✓" })
        : Response.json({ error: sent.error }, { status: 400 });
    }

    if (body?.kind === "sheets") {
      const sent = await sendVoiceSheet(body.webhookUrl ?? "", { ...lead, name: "Тест из STRIKE" });
      return sent.ok
        ? Response.json({ ok: true, message: "Тестовая строка добавлена ✓" })
        : Response.json({ error: sent.error }, { status: 400 });
    }

    if (body?.kind === "email") {
      const sent = await sendVoiceEmail(
        {
          recipients: body.recipients ?? "",
          subject: body.subject,
          template: body.template,
        },
        lead,
      );
      return sent.ok
        ? Response.json({ ok: true, message: "Тестовое письмо отправлено ✓" })
        : Response.json({ error: sent.error }, { status: 400 });
    }

    return Response.json({ error: "Неизвестный тип проверки." }, { status: 400 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить тест." },
      { status: deniedStatus(error, 500) },
    );
  }
}

function buildSampleVoiceLead(agentId: string, agentName: string): VoiceLeadTemplateData {
  return {
    agentId,
    agentName: agentName || "Голосовой агент",
    name: "Алексей",
    phone: "+7 999 123-45-67",
    email: "alex@example.com",
    summary: "Клиент интересуется подбором решения под ключ и расчётом сроков запуска.",
    transcript: [
      "Агент: Здравствуйте! Подскажите, какая у вас сейчас задача?",
      "Клиент: Нужен расчёт стоимости и запуск на следующей неделе, мой номер +7 999 123-45-67.",
      "Агент: Принял заявку, менеджер свяжется с вами в ближайшее время.",
    ].join("\n"),
    date: new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
    source: "studio.strikeplatform.io (тест)",
    test: true,
  };
}
