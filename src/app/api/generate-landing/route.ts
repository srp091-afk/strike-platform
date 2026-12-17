import type { NextRequest } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { assertCanCreateSite, isSiteLimitError, siteLimitErrorResponse } from "@/lib/billing/sites-entitlements";
import { getLanding, saveLanding } from "@/lib/landings";
import { normalizeLandingPreset, type LandingDocument, type LandingThemePreset } from "@/lib/landing-types";
import { getOpenAI } from "@/lib/openai";
import {
  prepareCardImage,
  prepareHeroImage,
  storeSiteImage,
  type HeroFile,
} from "@/lib/sites/generate-hero-image";
import { normalizeSiteLanguage } from "@/lib/sites/i18n";
import { generateLandingDraftPayload } from "@/lib/sites/landing-generation";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";

export const maxDuration = 120;

const MAX_SECTION_IMAGES = 2;
const LANDING_IMAGE_TIMEOUT_MS = 65_000;

export async function POST(request: NextRequest) {
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const adminStatus = await getPlatformAdminStatus().catch(() => null);
    if (!adminStatus?.isAdmin && !gate.access.isAdmin) {
      return Response.json(
        { ok: false, error: "Конструктор лендингов скоро станет доступен" },
        { status: 403 },
      );
    }
    const userId = gate.access.userId;
    const body = (await request.json()) as {
      prompt?: string;
      landingId?: string;
      agentId?: string | null;
      language?: string;
      preset?: LandingThemePreset;
    };
    const prompt = body.prompt?.trim() ?? "";
    if (prompt.length < 8) {
      return Response.json({ error: "Опишите нишу хотя бы одним предложением." }, { status: 400 });
    }

    const existing = body.landingId ? await getLanding(body.landingId) : null;
    if (body.landingId && !existing) {
      return Response.json({ error: "Воронка не найдена." }, { status: 404 });
    }
    if (!existing) {
      try {
        await assertCanCreateSite(userId);
      } catch (limitError) {
        if (isSiteLimitError(limitError)) return siteLimitErrorResponse(limitError);
        throw limitError;
      }
    }
    const language = normalizeSiteLanguage(body.language ?? existing?.document.language);
    const preset = normalizeLandingPreset(body.preset ?? existing?.document.preset ?? "light_minimal");

    let generated;
    try {
      generated = await generateLandingDraftPayload({
        openai: getOpenAI(),
        prompt,
        language,
        preset,
        existingSnapshot: existing
          ? {
              title: existing.title,
              subtitle: existing.subtitle,
              welcomeMessage: existing.welcomeMessage,
              successMessage: existing.successMessage,
              captureMode: existing.captureMode,
              theme: existing.document.theme,
              sections: existing.document.sections,
            }
          : null,
      });
    } catch (genError) {
      const message = genError instanceof Error ? genError.message : "Не удалось собрать лендинг.";
      console.error("[generate-landing] generation rejected:", message);
      return Response.json({ error: message }, { status: 502 });
    }

    const document: LandingDocument = {
      language,
      preset,
      prompt: existing?.document.prompt ? `${existing.document.prompt}\n\n${prompt}` : prompt,
      status: existing?.document.status ?? "draft",
      theme: generated.theme,
      sections: generated.sections,
    };

    let saved = await saveLanding({
      id: existing?.id,
      title: generated.title || existing?.title || "Landing",
      subtitle: generated.subtitle,
      preset,
      agentId: body.agentId === undefined ? (existing?.agentId ?? null) : body.agentId,
      captureMode: generated.captureMode,
      welcomeMessage: generated.welcomeMessage,
      successMessage: generated.successMessage,
      document,
    });

    const needsHeroImage = !saved.imageUrl && Boolean(generated.heroImagePrompt);
    const sectionTargets = !existing ? generated.sectionImagePrompts.slice(0, MAX_SECTION_IMAGES) : [];

    if (process.env.REPLICATE_API_TOKEN?.trim() && (needsHeroImage || sectionTargets.length > 0)) {
      const heroTask = needsHeroImage
        ? prepareHeroImage({
            nichePrompt: prompt,
            theme: preset,
            layout: "cinematic_hero",
            imagePrompt: generated.heroImagePrompt,
          }).catch((err: unknown): HeroFile | null => {
            console.error("[generate-landing] hero image error:", err instanceof Error ? err.message : err);
            return null;
          })
        : Promise.resolve(null);

      const sectionTasks = sectionTargets.map((item) =>
        prepareCardImage(item.prompt, "16:9").catch((err: unknown): HeroFile | null => {
          console.error(`[generate-landing] section image (${item.type}) error:`, err instanceof Error ? err.message : err);
          return null;
        }),
      );

      let heroFile: HeroFile | null = null;
      const sectionFiles: Array<HeroFile | null> = new Array(sectionTargets.length).fill(null);

      await Promise.race([
        Promise.all([
          heroTask.then((file) => {
            heroFile = file;
          }),
          ...sectionTasks.map((task, idx) =>
            task.then((file) => {
              sectionFiles[idx] = file;
            }),
          ),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, LANDING_IMAGE_TIMEOUT_MS)),
      ]);

      try {
        const [heroUrl, sectionUrls] = await Promise.all([
          heroFile ? storeSiteImage(userId, saved.id, "landing_media", heroFile, "hero") : Promise.resolve(null),
          Promise.all(
            sectionFiles.map((file, idx) =>
              file
                ? storeSiteImage(userId, saved.id, "landing_media", file, `section-${sectionTargets[idx]!.sectionIndex}`)
                : Promise.resolve(null),
            ),
          ),
        ]);

        const sectionUrlByIdx = new Map<number, string>();
        sectionTargets.forEach((target, idx) => {
          const url = sectionUrls[idx];
          if (url) sectionUrlByIdx.set(target.sectionIndex, url);
        });

        if (heroUrl || sectionUrlByIdx.size > 0) {
          const updatedSections = saved.document.sections.map((section, idx) => {
            const url = sectionUrlByIdx.get(idx);
            return url ? { ...section, content: { ...section.content, imageUrl: url } } : section;
          });
          saved = await saveLanding({
            id: saved.id,
            title: saved.title,
            subtitle: saved.subtitle,
            imageUrl: heroUrl ?? saved.imageUrl,
            preset,
            agentId: saved.agentId,
            captureMode: saved.captureMode,
            welcomeMessage: saved.welcomeMessage,
            successMessage: saved.successMessage,
            document: { ...saved.document, sections: updatedSections },
          });
        }
      } catch (storageError) {
        console.error(
          "[generate-landing] image storage error:",
          storageError instanceof Error ? storageError.message : storageError,
        );
      }
    }

    return Response.json({ landing: saved });
  } catch (error) {
    console.error("[generate-landing]", error instanceof Error ? error.message : error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось собрать лендинг." },
      { status: 500 },
    );
  }
}
