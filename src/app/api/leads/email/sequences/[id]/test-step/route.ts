import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isValidEmail,
  normalizeEmailDesignConfig,
  renderEmailMessage,
  type EmailTemplateMode,
} from "@/lib/leads/email-marketing";
import {
  getOwnedEmailSender,
  sendEmailViaSender,
} from "@/lib/leads/email-marketing-server";
import { getOwnedEmailSequence } from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const seq = await getOwnedEmailSequence(gate.access.userId, id);
    if (!seq) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as {
      toEmail?: unknown;
      stepIndex?: unknown;
      stepOverride?: {
        subject?: unknown;
        preheader?: unknown;
        template_mode?: unknown;
        body_text?: unknown;
        design_config?: unknown;
      };
    };

    const toEmail = typeof body.toEmail === "string" ? body.toEmail.trim() : "";
    if (!isValidEmail(toEmail)) {
      return Response.json({ error: "Укажите корректный email для теста." }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    let sender = seq.sender_id ? await getOwnedEmailSender(gate.access.userId, seq.sender_id) : null;
    if (!sender || sender.status !== "active") {
      const { data: fallback } = await supabase
        .from("email_senders")
        .select("id")
        .eq("user_id", gate.access.userId)
        .eq("status", "active")
        .order("is_default", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (fallback?.id) sender = await getOwnedEmailSender(gate.access.userId, String(fallback.id));
    }
    if (!sender || sender.status !== "active") {
      return Response.json({ error: "Нет активного отправителя для тестовой отправки." }, { status: 400 });
    }

    const stepIdx = Math.max(0, Math.floor(Number(body.stepIndex ?? 0) || 0));
    const stored = seq.steps[stepIdx] ?? seq.steps[0];
    const override = body.stepOverride;

    const templateMode: EmailTemplateMode =
      override?.template_mode === "branded"
        ? "branded"
        : override?.template_mode === "minimal"
          ? "minimal"
          : (stored?.template_mode ?? "minimal");

    const subject =
      typeof override?.subject === "string" ? override.subject : (stored?.subject ?? "");
    const preheader =
      typeof override?.preheader === "string" ? override.preheader : (stored?.preheader ?? "");
    const bodyText =
      typeof override?.body_text === "string" ? override.body_text : (stored?.body_text ?? "");
    const designConfig =
      override?.design_config !== undefined
        ? normalizeEmailDesignConfig(override.design_config)
        : (stored?.design_config ?? {});

    if (!subject.trim() || !bodyText.trim()) {
      return Response.json({ error: "Заполните тему и текст письма перед отправкой теста." }, { status: 400 });
    }

    const rendered = renderEmailMessage({
      templateMode,
      subject: `[TEST] ${subject}`,
      preheader,
      bodyText,
      designConfig,
      contact: {
        email: toEmail,
        first_name: "Александр",
        last_name: "Иванов",
        company: "Acme Corp",
        site_name: "Демо-сайт",
      },
      unsubscribeUrl: "#unsubscribe-test",
    });

    const sendRes = await sendEmailViaSender(sender, {
      to: toEmail,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
    if (!sendRes.ok) {
      return Response.json({ error: sendRes.error }, { status: 502 });
    }

    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить тест." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
