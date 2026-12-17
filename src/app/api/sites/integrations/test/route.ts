import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { sendSiteEmail, sendSiteSheet, sendSiteTelegram, type SiteLeadNotice } from "@/lib/sites/lead-delivery";
import { getOwnedSite } from "@/lib/sites/store";

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => null)) as {
      siteId?: string;
      kind?: string;
      chatId?: string;
      webhookUrl?: string;
      recipients?: string;
      subject?: string;
      template?: string;
    } | null;
    const siteId = body?.siteId?.trim() ?? "";
    const site = siteId ? await getOwnedSite(siteId) : null;
    if (!site || site.siteType !== "quiz") return Response.json({ error: "Квиз не найден." }, { status: 404 });
    const lead = sampleLead(site.id, site.title);
    if (body?.kind === "telegram") {
      const sent = await sendSiteTelegram(body.chatId ?? "", lead, body.template);
      return sent.ok ? Response.json({ ok: true, message: "Отправлено в Telegram ✓" }) : Response.json({ error: sent.error }, { status: 400 });
    }
    if (body?.kind === "sheets") {
      const sent = await sendSiteSheet(body.webhookUrl ?? "", { ...lead, name: "Тест из Студии" });
      return sent.ok ? Response.json({ ok: true, message: "Тестовая строка добавлена ✓" }) : Response.json({ error: sent.error }, { status: 400 });
    }
    if (body?.kind === "email") {
      const sent = await sendSiteEmail(
        { recipients: body.recipients ?? "", subject: body.subject, template: body.template },
        lead,
      );
      return sent.ok ? Response.json({ ok: true, message: "Тестовое письмо отправлено ✓" }) : Response.json({ error: sent.error }, { status: 400 });
    }
    return Response.json({ error: "Неизвестная проверка." }, { status: 400 });
  } catch (error) {
    return Response.json({ error: "Не удалось отправить тест." }, { status: deniedStatus(error, 500) });
  }
}

function sampleLead(siteId: string, siteTitle: string): SiteLeadNotice {
  return {
    siteId,
    siteTitle: siteTitle || "Сайт",
    name: "Алексей",
    phone: "+1 202 555 0147",
    email: "alex@example.com",
    messenger: "Viber",
    answers: [
      { questionId: "budget", questionTitle: "Бюджет", answerText: "до 1,5 млн" },
      { questionId: "body", questionTitle: "Кузов", answerText: "седан" },
    ],
    bonus: "Чек-лист проверки",
    utm: { utm_source: "studio", utm_medium: "test", utm_campaign: "", utm_content: "", utm_term: "" },
    test: true,
  };
}
