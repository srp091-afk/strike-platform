import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { isSiteLimitError, siteLimitErrorResponse } from "@/lib/billing/sites-entitlements";
import type { SiteCrmConfig } from "@/lib/crm/site-routing";
import { publishQuiz, saveQuizDraft } from "@/lib/sites/store";
import type { AnalyticsConfig, QuizSchema, SeoConfig, ThemeConfig } from "@/lib/sites/quiz-schema";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await context.params;
  try {
    const gate = await guardModuleRoute("sites", "Нужно войти.");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => null)) as {
      title?: string;
      subdomain?: string;
      customDomain?: string | null;
      theme?: ThemeConfig;
      draft?: QuizSchema;
      analytics?: AnalyticsConfig;
      seo?: SeoConfig;
      crmConfig?: SiteCrmConfig;
      agentId?: string | null;
    } | null;
    if (body?.draft && body.theme && body.analytics && body.seo && typeof body.title === "string") {
      await saveQuizDraft(id, {
        title: body.title,
        subdomain: typeof body.subdomain === "string" ? body.subdomain : undefined,
        customDomain: typeof body.customDomain === "string" && body.customDomain.trim() ? body.customDomain.trim().toLowerCase() : null,
        theme: body.theme,
        draft: body.draft,
        analytics: body.analytics,
        seo: body.seo,
        ...(body.crmConfig !== undefined ? { crmConfig: body.crmConfig } : {}),
        agentId: body.agentId || null,
      });
    }
    const published = await publishQuiz(id);
    revalidatePath("/funnels");
    revalidatePath(`/funnels/${id}`);
    revalidatePath(`/s/${published.subdomain}`);
    if (published.customDomain) {
      revalidatePath(`/s-host/${published.customDomain}`);
    }
    return Response.json({
      ok: true,
      status: published.status,
      subdomain: published.subdomain,
      publicUrl: published.publicUrl,
    });
  } catch (error) {
    if (isSiteLimitError(error)) {
      return siteLimitErrorResponse(error);
    }
    console.error("publish quiz failed", error);
    const message = error instanceof Error ? error.message : "Не удалось опубликовать.";
    const missing = message === "Квиз не найден.";
    const unauthorized = message.includes("Нужно войти");
    return Response.json(
      { ok: false, error: message },
      { status: missing ? 404 : deniedStatus(error, unauthorized ? 401 : 400) },
    );
  }
}
