import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { normalizeAnswers } from "@/lib/crm/leads";
import { buildLeadAgentContext } from "@/lib/crm/whatsapp-lead-automation";
import {
  MAX_LEAD_WHATSAPP_AI_PROMPT_LENGTH,
  type LeadInboundAnswer,
} from "@/lib/lead-whatsapp/config";
import {
  buildSampleLeadFromQuizSchema,
  formatPreviewAnswersSummary,
  sampleLeadNameForLanguage,
} from "@/lib/lead-whatsapp/preview";
import { generateLeadWhatsAppAiMessage } from "@/lib/lead-whatsapp/server";
import { parseQuizSchema } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStepIndex(value: unknown): 0 | 1 | 2 {
  const num = Number(value);
  if (num === 1) return 1;
  if (num === 2) return 2;
  return 0;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return Response.json(
      { error: "Некорректный ID сайта." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return Response.json(
      { error: "Некорректный запрос." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const stepIndex = normalizeStepIndex(body.stepIndex);
  const bodyAgentId = str(body.agentId);
  const aiPrompt = str(body.aiPrompt).slice(0, MAX_LEAD_WHATSAPP_AI_PROMPT_LENGTH);
  const previousMessage = str(body.previousMessage).slice(0, 1500);
  const draftTitle = str(body.draftTitle).slice(0, 160);
  const draftLanguage = str(body.draftLanguage).slice(0, 16);

  const admin = createSupabaseAdminClient();
  const userId = gate.access.userId;

  const siteRes = await admin
    .from("landings")
    .select("id, user_id, title, agent_id, draft_schema, published_schema")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (siteRes.error) {
    return Response.json(
      { error: siteRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!siteRes.data) {
    return Response.json(
      { error: "Сайт не найден." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const siteRow = siteRes.data as Record<string, unknown>;
  const resolvedAgentId =
    (bodyAgentId && UUID_RE.test(bodyAgentId) ? bodyAgentId : "") ||
    (typeof siteRow.agent_id === "string" && UUID_RE.test(siteRow.agent_id) ? siteRow.agent_id : "");

  if (!resolvedAgentId) {
    return Response.json(
      { error: "Сначала выберите ИИ-агента выше." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const agentRes = await admin
    .from("agents")
    .select("id, name, system_prompt, model")
    .eq("id", resolvedAgentId)
    .eq("user_id", userId)
    .maybeSingle();

  if (agentRes.error) {
    return Response.json(
      { error: agentRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!agentRes.data) {
    return Response.json(
      { error: "Выбранный ИИ-агент не найден." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const schema = parseQuizSchema(siteRow.draft_schema ?? siteRow.published_schema);
  const sourceTitle = draftTitle || str(siteRow.title) || "Сайт";
  const resolvedLanguage = draftLanguage || schema.language || "ru";

  // Try latest real submission first; otherwise generate a realistic sample from quiz schema
  let sampleSource: "latest_submission" | "quiz_schema" = "quiz_schema";
  let leadName = sampleLeadNameForLanguage(resolvedLanguage);
  let phone = "+421901234567";
  let email: string | null = "client@example.com";
  let answers: LeadInboundAnswer[] = [];
  let answersSummary = "";

  const latestSubRes = await admin
    .from("site_submissions")
    .select("contact_name, contact_phone, contact_email, answers")
    .eq("site_id", id)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!latestSubRes.error && latestSubRes.data) {
    const sub = latestSubRes.data as Record<string, unknown>;
    const normalized = normalizeAnswers(sub.answers);
    const subName = str(sub.contact_name);
    if (subName || normalized.length > 0) {
      sampleSource = "latest_submission";
      leadName = subName || sampleLeadNameForLanguage(resolvedLanguage);
      phone = str(sub.contact_phone) || phone;
      email = str(sub.contact_email) || null;
      answers = normalized.map((item) => ({
        question: item.questionTitle || "",
        answer: item.answerText || "",
        ...(item.questionId ? { stepId: item.questionId } : {}),
      }));
      answersSummary = formatPreviewAnswersSummary(answers);
    }
  }

  if (sampleSource === "quiz_schema") {
    const built = buildSampleLeadFromQuizSchema({
      schema,
      siteTitle: sourceTitle,
      language: resolvedLanguage,
    });
    leadName = built.leadName;
    phone = built.phone;
    email = built.email;
    answers = built.answers;
    answersSummary = built.answersSummary;
  }

  const leadContextFormatted = buildLeadAgentContext({
    name: leadName,
    phone,
    email,
    source: "quiz",
    sourceLabel: sourceTitle,
    formName: sourceTitle,
    answers: answers.map((item, index) => ({
      questionId: item.stepId || `preview_q_${index + 1}`,
      questionTitle: item.question || `Ответ ${index + 1}`,
      answerText: item.answer,
    })),
  });

  try {
    const message = await generateLeadWhatsAppAiMessage({
      agentSystemPrompt: (agentRes.data as Record<string, unknown>).system_prompt as string | null,
      agentModel: (agentRes.data as Record<string, unknown>).model as string | null,
      stepIndex,
      aiPrompt,
      language: resolvedLanguage,
      sourceTitle,
      leadContextFormatted,
      previousMessages: previousMessage ? [previousMessage] : undefined,
    });

    return Response.json(
      {
        ok: true,
        message,
        sample: {
          leadName,
          answersSummary,
          source: sampleSource,
        },
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    console.error("[lead-whatsapp-preview]", error instanceof Error ? error.message : error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сгенерировать тестовое сообщение." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
