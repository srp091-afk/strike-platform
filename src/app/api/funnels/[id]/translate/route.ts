import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getLanding, readDocument, saveLanding } from "@/lib/landings";
import type { LandingRecord } from "@/lib/landing-types";
import { getOpenAI } from "@/lib/openai";
import { isSiteLanguage } from "@/lib/sites/i18n";
import { parseQuizSchema, parseSeo, type QuizSchema, type SeoConfig } from "@/lib/sites/quiz-schema";
import { getOwnedSite, saveQuizDraft } from "@/lib/sites/store";
import {
  applyLandingTranslations,
  applyQuizTranslations,
  buildTranslationSystemPrompt,
  extractLandingTranslatableFields,
  extractQuizTranslatableFields,
  validateTranslatedLanding,
  validateTranslatedQuiz,
} from "@/lib/sites/translate";

export const maxDuration = 120;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await context.params;
  try {
    const gate = await guardModuleRoute("sites", "Нужно войти.");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;
    const body = (await request.json().catch(() => null)) as {
      targetLanguage?: string;
      title?: string;
      seo?: SeoConfig;
      draft?: QuizSchema;
      landing?: LandingRecord;
    } | null;

    if (!body || !isSiteLanguage(body.targetLanguage)) {
      return Response.json({ ok: false, error: "Укажите поддерживаемый целевой язык." }, { status: 400 });
    }
    const targetLanguage = body.targetLanguage;

    const owned = await getOwnedSite(id);
    if (!owned || owned.userId !== userId) {
      return Response.json({ ok: false, error: "Сайт не найден." }, { status: 404 });
    }

    if (owned.siteType === "quiz") {
      const baseTitle = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 160) : owned.title;
      const baseSeo = body.seo ? parseSeo(body.seo, baseTitle) : owned.seo;
      const baseDraft = body.draft ? parseQuizSchema(body.draft, owned.language) : owned.draft;

      const fields = extractQuizTranslatableFields({
        title: baseTitle,
        subtitle: owned.subtitle,
        seo: baseSeo,
        draft: baseDraft,
      });

      const translatedMap = await requestTranslationJson(fields, targetLanguage, {
        siteType: "quiz",
        brandName: baseDraft.startScreen.brand.name,
      });

      const applied = applyQuizTranslations(
        { title: baseTitle, subtitle: owned.subtitle, seo: baseSeo, draft: baseDraft },
        translatedMap,
        targetLanguage,
      );

      const check = validateTranslatedQuiz(baseDraft, applied.draft, targetLanguage);
      if (!check.ok) {
        return Response.json({ ok: false, error: check.reason }, { status: 502 });
      }

      const saved = await saveQuizDraft(id, {
        title: applied.title,
        seo: applied.seo,
        draft: applied.draft,
      });

      revalidatePath("/funnels");
      revalidatePath(`/funnels/${id}`);

      return Response.json({
        ok: true,
        siteType: "quiz",
        language: targetLanguage,
        title: saved?.title ?? applied.title,
        seo: saved?.seo ?? applied.seo,
        draft: saved?.draft ?? applied.draft,
      });
    }

    const existingLanding = await getLanding(id);
    if (!existingLanding) {
      return Response.json({ ok: false, error: "Лендинг не найден." }, { status: 404 });
    }

    const baseLanding: LandingRecord = body.landing
      ? {
          ...existingLanding,
          title: typeof body.landing.title === "string" ? body.landing.title.slice(0, 160) : existingLanding.title,
          subtitle: typeof body.landing.subtitle === "string" ? body.landing.subtitle.slice(0, 280) : existingLanding.subtitle,
          welcomeMessage: typeof body.landing.welcomeMessage === "string" ? body.landing.welcomeMessage.slice(0, 1000) : existingLanding.welcomeMessage,
          successMessage: typeof body.landing.successMessage === "string" ? body.landing.successMessage.slice(0, 1000) : existingLanding.successMessage,
          document: readDocument(body.landing.document),
        }
      : existingLanding;

    const fields = extractLandingTranslatableFields(baseLanding);
    const translatedMap = await requestTranslationJson(fields, targetLanguage, { siteType: "landing" });
    const translatedLanding = applyLandingTranslations(baseLanding, translatedMap, targetLanguage);
    const check = validateTranslatedLanding(baseLanding, translatedLanding, targetLanguage);
    if (!check.ok) {
      return Response.json({ ok: false, error: check.reason }, { status: 502 });
    }

    const savedLanding = await saveLanding({
      id: baseLanding.id,
      title: translatedLanding.title,
      subtitle: translatedLanding.subtitle,
      agentId: translatedLanding.agentId,
      captureMode: translatedLanding.captureMode,
      welcomeMessage: translatedLanding.welcomeMessage,
      successMessage: translatedLanding.successMessage,
      document: translatedLanding.document,
    });

    revalidatePath("/funnels");
    revalidatePath(`/l/${savedLanding.slug}`);

    return Response.json({
      ok: true,
      siteType: "landing",
      language: targetLanguage,
      landing: savedLanding,
    });
  } catch (error) {
    console.error("[funnels/translate]", error instanceof Error ? error.message : error);
    const message = error instanceof Error ? error.message : "Не удалось перевести сайт.";
    const unauthorized = message.includes("Нужно войти");
    return Response.json(
      { ok: false, error: message },
      { status: deniedStatus(error, unauthorized ? 401 : 500) },
    );
  }
}

async function requestTranslationJson(
  fields: Record<string, string>,
  targetLanguage: Parameters<typeof buildTranslationSystemPrompt>[0],
  context: { siteType: "quiz" | "landing"; brandName?: string },
): Promise<Record<string, unknown>> {
  if (Object.keys(fields).length === 0) return {};
  const completion = await getOpenAI().chat.completions.create({
    model: "gpt-4o",
    temperature: 0.3,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: buildTranslationSystemPrompt(targetLanguage, context) },
      { role: "user", content: JSON.stringify(fields) },
    ],
  });
  const raw = completion.choices[0]?.message?.content;
  if (!raw) throw new Error("Модель перевода ничего не вернула.");
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("Не удалось разобрать JSON перевода.");
  }
}
