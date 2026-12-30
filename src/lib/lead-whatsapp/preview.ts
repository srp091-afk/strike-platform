/** Pure, browser-safe helpers to build realistic sample leads for AI WhatsApp preview. */

import type { LeadInboundAnswer } from "@/lib/lead-whatsapp/config";
import type { QuizSchema } from "@/lib/sites/quiz-schema";

export type SamplePreviewLead = {
  leadName: string;
  phone: string;
  email: string;
  sourceTitle: string;
  language: string;
  answers: LeadInboundAnswer[];
  answersSummary: string;
  source: "quiz_schema";
};

export function sampleLeadNameForLanguage(language: string | null | undefined): string {
  const norm = (language ?? "").trim().toLowerCase();
  if (norm.startsWith("sk")) return "Jozef";
  if (norm.startsWith("en")) return "Alex";
  return "Алексей";
}

function samplePhoneForLanguage(language: string | null | undefined): string {
  const norm = (language ?? "").trim().toLowerCase();
  if (norm.startsWith("sk")) return "+421901234567";
  if (norm.startsWith("en")) return "+14155550199";
  return "+421901234567";
}

function sampleTextAnswerForLanguage(language: string | null | undefined): string {
  const norm = (language ?? "").trim().toLowerCase();
  if (norm.startsWith("sk")) return "Detaily rád preberiem v chate";
  if (norm.startsWith("en")) return "Happy to discuss details in chat";
  return "Подробности готов обсудить в чате";
}

export function formatPreviewAnswersSummary(answers: readonly LeadInboundAnswer[]): string {
  return answers
    .slice(0, 4)
    .map((item) => {
      const q = item.question.trim();
      const a = item.answer.trim();
      if (q && a) return `${q}: ${a}`;
      return a || q;
    })
    .filter(Boolean)
    .join(" · ");
}

function formatFutureDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function buildSampleLeadFromQuizSchema(input: {
  schema: Pick<QuizSchema, "steps" | "language">;
  siteTitle: string;
  language?: string | null;
}): SamplePreviewLead {
  const lang = (input.language || input.schema.language || "ru").trim().toLowerCase();
  const answers: LeadInboundAnswer[] = [];

  for (const step of (input.schema.steps ?? []).slice(0, 8)) {
    const question = (step.title ?? "").trim();
    if (!question) continue;

    let answer = "";
    const optionLabels = (step.options ?? [])
      .map((opt) => (opt.label ?? "").trim())
      .filter(Boolean);

    if (step.type === "multi_choice") {
      answer = optionLabels.slice(0, 2).join(", ");
    } else if (step.type === "single_choice" || step.type === "image_cards") {
      answer = optionLabels[0] ?? "";
    } else if (step.type === "range_slider") {
      const min = Number(step.sliderConfig?.min ?? 0);
      const max = Number(step.sliderConfig?.max ?? 100);
      const def = Number(step.sliderConfig?.defaultValue);
      const value = Number.isFinite(def) ? def : Math.round((min + max) / 2);
      const unit = (step.sliderConfig?.unit ?? "").trim();
      answer = unit ? `${value} ${unit}` : String(value);
    } else if (step.type === "text_input") {
      answer = (step.placeholder ?? "").trim() || sampleTextAnswerForLanguage(lang);
    } else if (step.type === "date") {
      answer = formatFutureDate(7);
    } else if (step.type === "file") {
      answer = "project-plan.pdf";
    }

    if (!answer) {
      answer = optionLabels[0] ?? sampleTextAnswerForLanguage(lang);
    }

    answers.push({
      question,
      answer,
      ...(step.id ? { stepId: step.id } : {}),
    });
  }

  return {
    leadName: sampleLeadNameForLanguage(lang),
    phone: samplePhoneForLanguage(lang),
    email: "client@example.com",
    sourceTitle: input.siteTitle.trim() || "Сайт",
    language: lang || "ru",
    answers,
    answersSummary: formatPreviewAnswersSummary(answers),
    source: "quiz_schema",
  };
}
