import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { assertCanCreateSite, isSiteLimitError, siteLimitErrorResponse } from "@/lib/billing/sites-entitlements";
import { recordUserMediaAsset } from "@/lib/media/media-library-server";
import { getOpenAI } from "@/lib/openai";
import {
  prepareCardImage,
  prepareHeroImage,
  storeHeroImageWithMeta,
  storeSiteImage,
  type HeroFile,
} from "@/lib/sites/generate-hero-image";
import { getSiteDictionary, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { repairGeneratedPreview } from "@/lib/sites/quiz-calculator";
import { generateQuizDraftPayload } from "@/lib/sites/quiz-generation";
import { polishGeneratedQuiz, stripMarkers } from "@/lib/sites/quiz-polish";
import { defaultConsultant, type QuizSchema, type ThemePreset } from "@/lib/sites/quiz-schema";
import { createQuizSite, saveQuizDraft } from "@/lib/sites/store";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 180;

const MAX_CARD_IMAGES = 6;
const IMAGE_BATCH_TIMEOUT_MS = 75_000;

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;
    try {
      await assertCanCreateSite(userId);
    } catch (limitError) {
      if (isSiteLimitError(limitError)) return siteLimitErrorResponse(limitError);
      throw limitError;
    }
    const body = (await request.json()) as {
      prompt?: string;
      agentId?: string | null;
      preset?: ThemePreset;
      subdomain?: string;
      language?: string;
    };
    const prompt = body.prompt?.trim() ?? "";
    if (prompt.length < 8) {
      return Response.json({ error: "Опишите нишу хотя бы одним предложением." }, { status: 400 });
    }
    const language = normalizeSiteLanguage(body.language);
    const agent = body.agentId ? await loadAgent(userId, body.agentId) : null;
    const preset: ThemePreset =
      body.preset === "light_minimal" || body.preset === "editorial_warm" ? body.preset : "dark_premium";

    let generated;
    try {
      generated = await generateQuizDraftPayload({
        openai: getOpenAI(),
        prompt,
        preset,
        language,
        agentContext: agent ? { name: agent.name, prompt: agent.prompt } : null,
      });
    } catch (genError) {
      const message = genError instanceof Error ? genError.message : "Не удалось сгенерировать квиз.";
      console.error("[generate-quiz] generation rejected:", message);
      return Response.json({ error: message }, { status: 502 });
    }

    const polished = polishGeneratedQuiz(
      repairGeneratedPreview(withConsultant(generated.schema, language), prompt, language),
      prompt,
      generated.title,
      language,
    );
    polished.schema.startScreen.ctaAnimation = "sheen";
    polished.schema.language = language;

    const cleanTitle = stripMarkers(polished.title) || getSiteDictionary(language).blankQuizTitle;
    const cleanSubtitle = stripMarkers(generated.subtitle || "");

    const site = await createQuizSite({
      title: cleanTitle,
      subtitle: cleanSubtitle,
      prompt,
      schema: polished.schema,
      preset,
      agentId: agent?.id ?? null,
      subdomain: body.subdomain || polished.subdomainSeed,
      language,
      seo: {
        title: stripMarkers(generated.seoTitle || cleanTitle).slice(0, 80),
        description: stripMarkers(generated.seoDescription || cleanSubtitle).slice(0, 180),
      },
    });

    // Параллельная генерация hero-фона + визуальных карточек image_cards (с общим таймаутом)
    if (process.env.REPLICATE_API_TOKEN?.trim()) {
      const heroTask = prepareHeroImage({
        nichePrompt: prompt,
        theme: preset,
        layout: polished.schema.startScreen.layout,
        imagePrompt: generated.heroImagePrompt,
      }).catch((err: unknown): HeroFile | null => {
        console.error("[generate-quiz] hero image error:", err instanceof Error ? err.message : err);
        return null;
      });

      const cardTargets = generated.cardImagePrompts.slice(0, MAX_CARD_IMAGES);
      const cardTasks = cardTargets.map((item) =>
        prepareCardImage(item.prompt, "4:3").catch((err: unknown): HeroFile | null => {
          console.error(`[generate-quiz] card image (${item.optionId}) error:`, err instanceof Error ? err.message : err);
          return null;
        }),
      );

      let heroFile: HeroFile | null = null;
      const cardFiles: Array<HeroFile | null> = new Array(cardTargets.length).fill(null);

      await Promise.race([
        Promise.all([
          heroTask.then((file) => {
            heroFile = file;
          }),
          ...cardTasks.map((task, idx) =>
            task.then((file) => {
              cardFiles[idx] = file;
            }),
          ),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, IMAGE_BATCH_TIMEOUT_MS)),
      ]);

      try {
        const [heroStored, cardUrls] = await Promise.all([
          heroFile ? storeHeroImageWithMeta(userId, site.id, heroFile) : Promise.resolve(null),
          Promise.all(
            cardFiles.map((file, idx) =>
              file
                ? storeSiteImage(userId, site.id, "card_images", file, `card-${cardTargets[idx]!.stepIndex}-${cardTargets[idx]!.optionIndex}`)
                : Promise.resolve(null),
            ),
          ),
        ]);
        const heroUrl = heroStored?.url ?? null;

        let nextDraft = polished.schema;
        let changed = false;

        if (heroStored && heroUrl) {
          changed = true;
          const ext = heroStored.mimeType.includes("png") ? "png" : heroStored.mimeType.includes("jpeg") ? "jpg" : "webp";
          await recordUserMediaAsset({
            userId,
            source: "ai",
            mediaType: "image",
            storagePath: heroStored.storagePath,
            publicUrl: heroUrl,
            originalName: `ai-hero.${ext}`,
            mimeType: heroStored.mimeType,
            sizeBytes: heroStored.sizeBytes,
            prompt: prompt.slice(0, 500),
            funnelId: site.id,
          });
          nextDraft = {
            ...nextDraft,
            startScreen: {
              ...nextDraft.startScreen,
              layout: "cinematic_hero",
              media: { type: "image", url: heroUrl, overlayOpacity: 62, focalPoint: "right" },
            },
          };
        }

        const cardUrlByKey = new Map<string, string>();
        cardTargets.forEach((target, idx) => {
          const url = cardUrls[idx];
          if (url) cardUrlByKey.set(`${target.stepIndex}:${target.optionIndex}`, url);
        });

        if (cardUrlByKey.size > 0) {
          changed = true;
          nextDraft = {
            ...nextDraft,
            steps: nextDraft.steps.map((step, sIdx) => ({
              ...step,
              options: step.options.map((opt, oIdx) => {
                const url = cardUrlByKey.get(`${sIdx}:${oIdx}`);
                return url ? { ...opt, imageUrl: url } : opt;
              }),
            })),
          };
        }

        if (changed) {
          await saveQuizDraft(site.id, { draft: nextDraft });
        }
      } catch (storageError) {
        console.error(
          "[generate-quiz] image upload/save error:",
          storageError instanceof Error ? storageError.message : storageError,
        );
      }
    }

    return Response.json({ id: site.id });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось собрать квиз." },
      { status: 500 },
    );
  }
}

function withConsultant(schema: QuizSchema, language: SiteLanguage): QuizSchema {
  const base = defaultConsultant(true, language);
  const consultant = { ...base, ...schema.consultant, enabled: true };
  if (!consultant.name.trim()) consultant.name = base.name;
  if (!consultant.role.trim()) consultant.role = base.role;
  return {
    ...schema,
    language,
    consultant,
    steps: schema.steps.map((step) => {
      const tip = step.helper.text.trim();
      return {
        ...step,
        expertTip: tip.slice(0, 180) || step.expertTip,
        helper: {
          ...step.helper,
          enabled: Boolean(tip),
          text: tip,
          aiAvatar: { ...step.helper.aiAvatar, script: step.helper.aiAvatar.script || tip },
        },
      };
    }),
  };
}

async function loadAgent(userId: string, agentId: string) {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("agents")
    .select("id, name, system_prompt")
    .eq("id", agentId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return null;
  return { id: String(data.id), name: String(data.name ?? "Агент"), prompt: String(data.system_prompt ?? "").slice(0, 1200) };
}
