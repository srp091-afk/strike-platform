import "server-only";

import { getEffectiveUserId } from "@/lib/account-context";
import { assertCanPublishSite, assertCanUseCustomDomain } from "@/lib/billing/sites-entitlements";
import {
  isMissingLandingsCrmConfigColumnError,
  normalizeSiteCrmConfig,
  serializeSiteCrmConfig,
  validateSiteCrmConfigForUser,
  type SiteCrmConfig,
} from "@/lib/crm/site-routing";
import { compactSubdomain, hostName, isCustomSiteHost, normalizeSubdomain, subdomainFromHost } from "@/lib/sites/domains";
import { getSiteDictionary, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { getPublicSiteUrl } from "@/lib/sites/public-url";
import {
  blankQuiz,
  defaultTheme,
  emptyAnalytics,
  emptySeo,
  parseAnalytics,
  parseQuizSchema,
  parseSeo,
  parseTheme,
  type AnalyticsConfig,
  type QuizSchema,
  type SeoConfig,
  type ThemeConfig,
  type ThemePreset,
} from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const SITE_COLUMNS =
  "id, user_id, slug, title, subtitle, site_type, subdomain, custom_domain, domain_status, status, theme_config, draft_schema, published_schema, published_at, analytics_config, seo_config, crm_config, agent_id, views_count, starts_count, leads_count, created_at, agents(name)";

const SITE_COLUMNS_LEGACY =
  "id, user_id, slug, title, subtitle, site_type, subdomain, custom_domain, domain_status, status, theme_config, draft_schema, published_schema, published_at, analytics_config, seo_config, agent_id, views_count, starts_count, leads_count, created_at, agents(name)";

export type SiteRecord = {
  id: string;
  userId: string;
  slug: string;
  title: string;
  subtitle: string;
  siteType: string;
  subdomain: string | null;
  customDomain: string | null;
  domainStatus: string;
  status: "draft" | "published" | "paused";
  language: SiteLanguage;
  theme: ThemeConfig;
  draft: QuizSchema;
  published: QuizSchema | null;
  analytics: AnalyticsConfig;
  seo: SeoConfig;
  crmConfig: SiteCrmConfig;
  agentId: string | null;
  agentName: string | null;
  views: number;
  starts: number;
  leads: number;
  createdAt: string;
};

export async function createQuizSite(input: {
  title: string;
  subtitle: string;
  prompt: string;
  schema: QuizSchema;
  preset: ThemePreset;
  agentId: string | null;
  subdomain?: string;
  language?: SiteLanguage;
  seo?: Partial<SeoConfig>;
}) {
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();
  const language = normalizeSiteLanguage(input.language ?? input.schema.language);
  const schema: QuizSchema = { ...input.schema, language };
  const subdomain = await claimSubdomain(admin, input.subdomain || input.title);
  const theme = defaultTheme(input.preset);
  const seo: SeoConfig = {
    ...emptySeo(input.seo?.title?.trim() || input.title),
    description: input.seo?.description?.trim() || input.subtitle.slice(0, 180),
  };
  let { data, error } = await admin
    .from("landings")
    .insert({
      user_id: userId,
      slug: subdomain,
      title: input.title.slice(0, 160),
      subtitle: input.subtitle.slice(0, 280),
      site_type: "quiz",
      subdomain,
      status: "draft",
      theme_config: theme,
      draft_schema: schema,
      analytics_config: { ...emptyAnalytics() },
      seo_config: seo,
      agent_id: input.agentId,
      capture_mode: "quiz",
      welcome_message: "",
      success_message: "",
      bullets: { language, prompt: input.prompt, status: "draft", theme: { accent: theme.accentColor, background: "#0A0A0C", foreground: "#F4F4F5" }, sections: [] },
    })
    .select(SITE_COLUMNS)
    .single();
  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = await admin
      .from("landings")
      .insert({
        user_id: userId,
        slug: subdomain,
        title: input.title.slice(0, 160),
        subtitle: input.subtitle.slice(0, 280),
        site_type: "quiz",
        subdomain,
        status: "draft",
        theme_config: theme,
        draft_schema: schema,
        analytics_config: { ...emptyAnalytics() },
        seo_config: seo,
        agent_id: input.agentId,
        capture_mode: "quiz",
        welcome_message: "",
        success_message: "",
        bullets: { language, prompt: input.prompt, status: "draft", theme: { accent: theme.accentColor, background: "#0A0A0C", foreground: "#F4F4F5" }, sections: [] },
      })
      .select(SITE_COLUMNS_LEGACY)
      .single());
  }
  if (error || !data) throw new Error(error?.message ?? "Не удалось создать квиз.");
  return mapSite(data);
}

/** Пустой квиз без LLM и без генерации фона. Возвращает только id. */
export async function createBlankQuiz(input: { title: string; preset: ThemePreset; language?: SiteLanguage }) {
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();
  const language = normalizeSiteLanguage(input.language);
  const dict = getSiteDictionary(language);
  const title = input.title.trim().slice(0, 160) || dict.blankQuizTitle;
  const subdomain = await claimSubdomain(admin, title);
  const theme = defaultTheme(input.preset);
  const { data, error } = await admin
    .from("landings")
    .insert({
      user_id: userId,
      slug: subdomain,
      title,
      subtitle: "",
      site_type: "quiz",
      subdomain,
      status: "draft",
      theme_config: theme,
      draft_schema: blankQuiz(title, language),
      analytics_config: { ...emptyAnalytics() },
      seo_config: emptySeo(title),
      agent_id: null,
      capture_mode: "quiz",
      welcome_message: "",
      success_message: "",
      bullets: { language, prompt: "", status: "draft", theme: { accent: theme.accentColor, background: "#0A0A0C", foreground: "#F4F4F5" }, sections: [] },
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Не удалось создать квиз.");
  return { id: String(data.id) };
}

export async function createBlankLanding(input: { title: string; preset: ThemePreset; language?: SiteLanguage }) {
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();
  const language = normalizeSiteLanguage(input.language);
  const dict = getSiteDictionary(language);
  const title = input.title.trim().slice(0, 160) || dict.blankLandingTitle;
  const subdomain = await claimSubdomain(admin, title);
  const theme = defaultTheme(input.preset);
  const surface = input.preset === "editorial_warm"
    ? { accent: "#8C6239", background: "#F6F4F0", foreground: "#1C1917" }
    : input.preset === "light_minimal"
      ? { accent: "#09090B", background: "#FFFFFF", foreground: "#09090B" }
      : { accent: theme.accentColor, background: "#0A0A0C", foreground: "#F4F4F5" };
  const { data, error } = await admin
    .from("landings")
    .insert({
      user_id: userId,
      slug: subdomain,
      title,
      subtitle: "",
      site_type: "landing",
      subdomain,
      status: "draft",
      theme_config: theme,
      bullets: {
        language,
        prompt: "",
        status: "draft",
        theme: surface,
        sections: [{
          type: "hero",
          content: { eyebrow: "", headline: title, text: "", primaryCta: dict.landingDefaultPrimaryCta, secondaryCta: "", items: [] },
        }],
      },
      agent_id: null,
      capture_mode: "chat",
      welcome_message: "",
      success_message: "",
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Не удалось создать лендинг.");
  return { id: String(data.id) };
}

export async function getOwnedSite(id: string) {
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();
  let { data, error } = await admin.from("landings").select(SITE_COLUMNS).eq("id", id).eq("user_id", userId).maybeSingle();
  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = await admin.from("landings").select(SITE_COLUMNS_LEGACY).eq("id", id).eq("user_id", userId).maybeSingle());
  }
  if (error) throw new Error(error.message);
  return data ? mapSite(data) : null;
}

export async function saveQuizDraft(id: string, patch: {
  title?: string;
  subdomain?: string;
  customDomain?: string | null;
  theme?: ThemeConfig;
  draft?: QuizSchema;
  analytics?: AnalyticsConfig;
  seo?: SeoConfig;
  crmConfig?: SiteCrmConfig;
  agentId?: string | null;
}) {
  const current = await getOwnedSite(id);
  if (!current || current.siteType !== "quiz") throw new Error("Квиз не найден.");
  const admin = createSupabaseAdminClient();
  const row: Record<string, unknown> = {};
  if (patch.title) row.title = patch.title.slice(0, 160);
  if (patch.theme) row.theme_config = patch.theme;
  if (patch.draft) row.draft_schema = patch.draft;
  if (patch.analytics) row.analytics_config = patch.analytics;
  if (patch.seo) row.seo_config = patch.seo;
  if (patch.crmConfig !== undefined) {
    const validated = await validateSiteCrmConfigForUser(admin, current.userId, patch.crmConfig);
    row.crm_config = serializeSiteCrmConfig(validated);
  }
  if (patch.agentId !== undefined) row.agent_id = patch.agentId;
  if (patch.subdomain && patch.subdomain !== current.subdomain) {
    const normalized = normalizeSubdomain(patch.subdomain);
    if (!normalized.ok) throw new Error(normalized.reason);
    const free = await subdomainFree(admin, normalized.slug, id);
    if (!free) throw new Error("Этот субдомен уже занят.");
    row.subdomain = normalized.slug;
    row.slug = normalized.slug;
  }
  if (patch.customDomain !== undefined && patch.customDomain !== current.customDomain) {
    if (patch.customDomain) {
      await assertCanUseCustomDomain(current.userId, id);
    }
    row.custom_domain = patch.customDomain;
    row.domain_status = patch.customDomain ? "pending_dns" : "subdomain_only";
  }
  if (Object.keys(row).length > 0) {
    let { error } = await admin.from("landings").update(row).eq("id", id).eq("user_id", current.userId);
    if (error && row.crm_config !== undefined && isMissingLandingsCrmConfigColumnError(error.message)) {
      delete row.crm_config;
      if (Object.keys(row).length > 0) {
        ({ error } = await admin.from("landings").update(row).eq("id", id).eq("user_id", current.userId));
      } else {
        error = null;
      }
    }
    if (error) throw new Error(error.message);
  }
  return getOwnedSite(id);
}

export async function publishQuiz(id: string) {
  const current = await getOwnedSite(id);
  if (!current) throw new Error("Квиз не найден.");
  if (!current.subdomain) throw new Error("Сначала задайте адрес сайта.");
  if (current.status !== "published") {
    await assertCanPublishSite(current.userId, id);
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("landings")
    .update({
      published_schema: current.draft,
      status: "published",
      published_at: new Date().toISOString(),
      analytics_config: {
        ...current.analytics,
        headCode: "",
        customHeadCode: current.draft.customHeadCode ?? "",
        customFooterCode: current.draft.customFooterCode ?? "",
      },
      seo_config: { ...current.seo, title: current.seo.title || current.title },
    })
    .eq("id", id)
    .eq("user_id", current.userId);
  if (error) throw new Error(error.message);
  const subdomain = current.subdomain;
  return {
    status: "published" as const,
    subdomain,
    customDomain: current.customDomain,
    publicUrl: getPublicSiteUrl(subdomain),
  };
}

export async function getPublishedByHost(host: string) {
  const admin = createSupabaseAdminClient();
  const sub = subdomainFromHost(host);
  const column = sub ? "subdomain" : isCustomSiteHost(host) ? "custom_domain" : "";
  const value = sub || hostName(host);
  if (!column) return null;
  let { data, error } = await admin.from("landings").select(SITE_COLUMNS).eq(column, value).maybeSingle();
  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = await admin.from("landings").select(SITE_COLUMNS_LEGACY).eq(column, value).maybeSingle());
  }
  if (error || !data) return null;
  const site = mapSite(data);
  if (site.status !== "published") return { site, live: false as const };
  return { site, live: true as const };
}

export async function getPublishedBySubdomain(subdomain: string) {
  const admin = createSupabaseAdminClient();
  let { data, error } = await admin.from("landings").select(SITE_COLUMNS).eq("subdomain", subdomain).maybeSingle();
  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = await admin.from("landings").select(SITE_COLUMNS_LEGACY).eq("subdomain", subdomain).maybeSingle());
  }
  if (error || !data) return null;
  const site = mapSite(data);
  return { site, live: site.status === "published" };
}

async function claimSubdomain(admin: ReturnType<typeof createSupabaseAdminClient>, raw: string) {
  const base = compactSubdomain(raw);
  for (let index = 0; index < 8; index += 1) {
    const slug = index === 0 ? base : `${base.slice(0, 36)}-${index + 1}`;
    const check = normalizeSubdomain(slug);
    if (!check.ok) continue;
    if (await subdomainFree(admin, check.slug)) return check.slug;
  }
  const stamp = Date.now().toString(36).slice(-6);
  const fallback = normalizeSubdomain(`quiz-${stamp}`);
  return fallback.ok ? fallback.slug : `quiz${stamp}`;
}

async function subdomainFree(admin: ReturnType<typeof createSupabaseAdminClient>, slug: string, exceptId?: string) {
  const { data, error } = await admin.from("landings").select("id").eq("subdomain", slug).maybeSingle();
  if (error) throw new Error(error.message);
  return !data || data.id === exceptId;
}

function mapSite(row: Record<string, unknown>): SiteRecord {
  const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
  const agentName = agent && typeof agent === "object" && "name" in agent && typeof agent.name === "string" ? agent.name : null;
  const title = String(row.title ?? "Квиз");
  const draft = parseQuizSchema(row.draft_schema ?? blankQuiz(title));
  const publishedRaw = row.published_schema;
  const published = publishedRaw ? parseQuizSchema(publishedRaw) : null;
  const language = normalizeSiteLanguage(draft.language ?? published?.language);
  return {
    id: String(row.id),
    userId: String(row.user_id ?? ""),
    slug: String(row.slug ?? ""),
    title,
    subtitle: String(row.subtitle ?? ""),
    siteType: String(row.site_type ?? "landing"),
    subdomain: typeof row.subdomain === "string" ? row.subdomain : null,
    customDomain: typeof row.custom_domain === "string" ? row.custom_domain : null,
    domainStatus: String(row.domain_status ?? "subdomain_only"),
    status: row.status === "published" || row.status === "paused" ? row.status : "draft",
    language,
    theme: parseTheme(row.theme_config),
    draft,
    published,
    analytics: parseAnalytics(row.analytics_config),
    seo: parseSeo(row.seo_config, title),
    crmConfig: normalizeSiteCrmConfig(row.crm_config),
    agentId: typeof row.agent_id === "string" ? row.agent_id : null,
    agentName,
    views: Number(row.views_count ?? 0) || 0,
    starts: Number(row.starts_count ?? 0) || 0,
    leads: Number(row.leads_count ?? 0) || 0,
    createdAt: String(row.created_at ?? ""),
  };
}
