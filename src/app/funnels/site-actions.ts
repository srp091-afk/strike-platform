"use server";

import { revalidatePath } from "next/cache";

import { requireModuleAccess } from "@/lib/access";
import {
  assertCanCreateSite,
  getLockedSiteSubmissionIds,
  isSiteLimitError,
  readOwnerSitesQuota,
} from "@/lib/billing/sites-entitlements";
import type { SiteCrmConfig } from "@/lib/crm/site-routing";
import { getSiteDictionary, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import type { AnalyticsConfig, QuizSchema, SeoConfig, ThemeConfig, ThemePreset } from "@/lib/sites/quiz-schema";
import type { LandingListItem } from "@/lib/landing-types";
import { previewFromQuiz } from "@/lib/sites/site-preview";
import { createBlankLanding, createBlankQuiz, createQuizSite, getOwnedSite, publishQuiz, saveQuizDraft } from "@/lib/sites/store";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function createManualQuiz(title: string, preset: ThemePreset = "dark_premium", language: SiteLanguage = "ru") {
  const access = await requireModuleAccess("sites");
  try {
    await assertCanCreateSite(access.userId);
  } catch (error) {
    if (isSiteLimitError(error)) {
      return {
        ok: false as const,
        code: error.code,
        error: error.message,
        plan: error.plan,
        limit: error.limit,
        current: error.current,
        id: null,
      };
    }
    throw error;
  }
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  const site = await createBlankQuiz({ title: title.trim() || dict.blankQuizTitle, preset, language: lang });
  revalidatePath("/funnels");
  return { ok: true as const, id: site.id, error: null, code: null };
}

export async function createManualLanding(title: string, preset: ThemePreset = "dark_premium", language: SiteLanguage = "ru") {
  const access = await requireModuleAccess("sites");
  const adminStatus = await getPlatformAdminStatus().catch(() => null);
  if (!adminStatus?.isAdmin && !access.isAdmin) {
    return {
      ok: false as const,
      code: "LANDING_ADMIN_ONLY" as const,
      error: "Конструктор лендингов скоро станет доступен",
      plan: undefined,
      limit: undefined,
      current: undefined,
      id: null,
    };
  }
  try {
    await assertCanCreateSite(access.userId);
  } catch (error) {
    if (isSiteLimitError(error)) {
      return {
        ok: false as const,
        code: error.code,
        error: error.message,
        plan: error.plan,
        limit: error.limit,
        current: error.current,
        id: null,
      };
    }
    throw error;
  }
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  const site = await createBlankLanding({ title: title.trim() || dict.blankLandingTitle, preset, language: lang });
  revalidatePath("/funnels");
  return { ok: true as const, id: site.id, error: null, code: null };
}

export async function saveQuiz(id: string, patch: {
  title: string;
  subdomain: string;
  customDomain: string;
  theme: ThemeConfig;
  draft: QuizSchema;
  analytics: AnalyticsConfig;
  seo: SeoConfig;
  crmConfig?: SiteCrmConfig;
  agentId: string | null;
}) {
  try {
    await requireModuleAccess("sites");
    await saveQuizDraft(id, {
      ...patch,
      customDomain: patch.customDomain.trim() ? patch.customDomain.trim().toLowerCase() : null,
    });
    return { ok: true as const, error: null };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Не удалось сохранить." };
  }
}

export async function publishQuizSite(id: string) {
  try {
    await requireModuleAccess("sites");
    const published = await publishQuiz(id);
    revalidatePath("/funnels");
    revalidatePath(`/funnels/${id}`);
    revalidatePath(`/s/${published.subdomain}`);
    return { ok: true as const, error: null, status: published.status, subdomain: published.subdomain, publicUrl: published.publicUrl };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Не удалось опубликовать.",
      status: null,
      subdomain: null,
      publicUrl: null,
    };
  }
}

export async function duplicateSite(id: string): Promise<
  | { ok: true; error: null; site: LandingListItem }
  | { ok: false; error: string; code?: string; plan?: string; limit?: number; current?: number; site: null }
> {
  let access;
  try {
    access = await requireModuleAccess("sites");
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Нет доступа к модулю Сайты.", site: null };
  }
  try {
    await assertCanCreateSite(access.userId);
  } catch (error) {
    if (isSiteLimitError(error)) {
      return {
        ok: false,
        code: error.code,
        error: error.message,
        plan: error.plan,
        limit: error.limit,
        current: error.current,
        site: null,
      };
    }
    throw error;
  }
  const site = await getOwnedSite(id);
  if (!site || site.siteType !== "quiz") return { ok: false, error: "Сайт не найден.", site: null };
  const copy = await createQuizSite({
    title: `${site.title} копия`.slice(0, 160),
    subtitle: site.subtitle,
    prompt: "",
    schema: site.draft,
    preset: site.theme.preset,
    agentId: site.agentId,
  });
  const admin = createSupabaseAdminClient();
  const saved = await admin.from("landings").update({ theme_config: site.theme }).eq("id", copy.id).eq("user_id", copy.userId);
  const theme = saved.error ? copy.theme : site.theme;
  revalidatePath("/funnels");
  return {
    ok: true,
    error: null,
    site: {
      id: copy.id,
      title: copy.title,
      subtitle: copy.subtitle,
      createdAt: copy.createdAt,
      agentName: copy.agentName ?? site.agentName,
      status: "draft",
      siteType: "quiz",
      subdomain: copy.subdomain,
      slug: copy.slug,
      views: 0,
      leads: 0,
      preview: previewFromQuiz(theme, copy.draft, copy.title),
    },
  };
}

export async function deleteSite(id: string) {
  let userId: string;
  try {
    userId = (await requireModuleAccess("sites")).userId;
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Нет доступа к модулю Сайты." };
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("landings").delete().eq("id", id).eq("user_id", userId);
  if (error) return { ok: false as const, error: error.message };
  revalidatePath("/funnels");
  return { ok: true as const, error: null };
}

export async function listSubmissions(id: string) {
  await requireModuleAccess("sites");
  const site = await getOwnedSite(id);
  if (!site) return [];
  const admin = createSupabaseAdminClient();
  const quota = await readOwnerSitesQuota(site.userId);
  const lockedIds = await getLockedSiteSubmissionIds(admin, site.userId, quota.plan, quota.freeLeadLimit);
  const { data, error } = await admin
    .from("site_submissions")
    .select("id, contact_name, contact_phone, contact_email, preferred_messenger, answers, calculated_result, created_at")
    .eq("site_id", id)
    .eq("user_id", site.userId)
    .order("created_at", { ascending: false })
    .limit(200);
  const rows = error
    ? (
        (
          await admin
            .from("site_submissions")
            .select("id, contact_name, contact_phone, contact_email, preferred_messenger, answers, created_at")
            .eq("site_id", id)
            .eq("user_id", site.userId)
            .order("created_at", { ascending: false })
            .limit(200)
        ).data ?? []
      ).map((row) => ({ ...row, calculated_result: null }))
    : (data ?? []);

  return rows.map((row) => {
    const rowId = typeof row.id === "string" ? row.id : "";
    if (!rowId || !lockedIds.has(rowId)) {
      return { ...row, isLockedByPlan: false };
    }
    return {
      ...row,
      contact_name: "Контакт скрыт",
      contact_phone: null,
      contact_email: null,
      preferred_messenger: null,
      isLockedByPlan: true,
    };
  });
}
