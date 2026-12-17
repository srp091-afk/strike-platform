import type OpenAI from "openai";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOpenAI } from "@/lib/openai";
import {
  ADAPT_RESULT_PREVIEW_SCHEMA,
  buildAdaptResultSystemPrompt,
  normalizeAdaptedResult,
  resolveAdaptCurrency,
  type AdaptQuestionInput,
} from "@/lib/sites/adapt-result-preview";
import { normalizeSiteLanguage } from "@/lib/sites/i18n";
import type { ResultPreview, ResultTemplate } from "@/lib/sites/quiz-schema";
import { getOwnedSite } from "@/lib/sites/store";

export const maxDuration = 60;

const TEMPLATES = new Set<ResultTemplate>(["financial_forecast", "estimate_breakdown", "curated_match", "diagnostic_audit"]);

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => null)) as {
      siteId?: string;
      language?: string;
      template?: string;
      presetId?: string | null;
      title?: string;
      nicheContext?: string;
      questions?: AdaptQuestionInput[];
      currency?: Partial<ResultPreview["currency"]>;
    } | null;

    if (!body) {
      return Response.json({ error: "Некорректный запрос." }, { status: 400 });
    }

    const siteId = body.siteId?.trim() ?? "";
    const template: ResultTemplate = TEMPLATES.has(body.template as ResultTemplate)
      ? (body.template as ResultTemplate)
      : "curated_match";
    const site = await getOwnedSite(siteId);
    if (!site || site.siteType !== "quiz") {
      return Response.json({ error: "Квиз не найден." }, { status: 404 });
    }

    const language = normalizeSiteLanguage(body.language ?? site.language);
    const title = (body.title?.trim() || site.title).slice(0, 160);
    const nicheContext = (body.nicheContext?.trim() || title).slice(0, 800);
    const questions: AdaptQuestionInput[] = Array.isArray(body.questions)
      ? body.questions.slice(0, 12).map((q) => ({
          id: typeof q.id === "string" ? q.id : "",
          type: q.type,
          title: typeof q.title === "string" ? q.title : "",
          variableKey: typeof q.variableKey === "string" ? q.variableKey : undefined,
          defaultNumericValue: typeof q.defaultNumericValue === "number" ? q.defaultNumericValue : undefined,
          sliderConfig: q.sliderConfig,
          options: Array.isArray(q.options)
            ? q.options.slice(0, 8).map((opt) => ({
                id: typeof opt.id === "string" ? opt.id : "",
                label: typeof opt.label === "string" ? opt.label : "",
                numericValue: typeof opt.numericValue === "number" ? opt.numericValue : undefined,
              }))
            : [],
        }))
      : [];

    const source = `${title}\n${nicheContext}\n${questions
      .map((item) => `${item.title} ${item.options.map((option) => option.label).join(" ")}`)
      .join("\n")}`;
    const currency = resolveAdaptCurrency(body.currency, source, language);
    const presetId = typeof body.presetId === "string" && body.presetId.trim() ? body.presetId.trim() : null;

    const systemPrompt = buildAdaptResultSystemPrompt({ language, template, currency, presetId });
    const userPayload = JSON.stringify({
      title,
      language,
      nicheContext,
      template,
      presetId,
      currency,
      questions,
    });

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPayload },
    ];

    const openai = getOpenAI();
    let lastReasons: string[] = [];

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const completion = await openai.chat.completions.create({
        model: language === "ru" ? "gpt-4o-mini" : "gpt-4o",
        temperature: attempt === 1 ? 0.3 : 0.2,
        messages,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "adapt_result_preview",
            strict: true,
            schema: ADAPT_RESULT_PREVIEW_SCHEMA,
          },
        },
      });

      const raw = completion.choices[0]?.message?.content?.trim() ?? "";
      if (!raw) {
        lastReasons = ["Модель вернула пустой ответ."];
        messages.push({ role: "user", content: "Previous response was empty. Return the complete JSON object matching the schema." });
        continue;
      }

      let parsedJson: unknown = null;
      try {
        parsedJson = JSON.parse(raw);
      } catch (error) {
        lastReasons = [`Некорректный JSON от модели: ${error instanceof Error ? error.message : String(error)}`];
        messages.push({ role: "assistant", content: raw.slice(0, 1200) });
        messages.push({ role: "user", content: `Your JSON failed to parse (${lastReasons[0]}). Return valid JSON strictly matching the schema.` });
        continue;
      }

      const normalized = normalizeAdaptedResult(parsedJson, {
        template,
        language,
        currency,
        presetId,
        questions,
        baseSteps: site.draft.steps,
        revealFullResultOnThankYou: site.draft.resultPreview?.revealFullResultOnThankYou,
        loaderEnabled: site.draft.resultPreview?.loader.enabled,
      });

      if (normalized.ok) {
        return Response.json(normalized.data);
      }

      lastReasons = normalized.reasons;
      messages.push({ role: "assistant", content: raw.slice(0, 1200) });
      messages.push({
        role: "user",
        content: `Your previous output failed validation: ${normalized.reasons.join("; ")}. Fix every listed issue and return valid JSON.`,
      });
    }

    console.error("[adapt-result-preview] failed after 2 attempts:", lastReasons);
    return Response.json(
      { error: "Не удалось корректно адаптировать превью под нишу. Попробуйте ещё раз." },
      { status: 502 },
    );
  } catch (error) {
    console.error("adapt-result-preview", error);
    const message = error instanceof Error && error.message.includes("Нужно войти")
      ? "Нужно войти."
      : error instanceof Error
        ? error.message
        : "Не удалось адаптировать превью.";
    return Response.json({ error: message }, { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) });
  }
}
