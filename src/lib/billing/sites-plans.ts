/**
 * Единый источник правды по тарифам, лимитам и правам модуля «Сайты» (модель «Лестница роста»).
 */

export type SitesPlanId = "free" | "starter" | "pro" | "agency";
export type PaidSitesPlanId = Exclude<SitesPlanId, "free">;
export type BillingInterval = "monthly" | "yearly";
export type SitesTierSource = "purchased" | "included_in_agents";

const SITES_PLAN_RANK: Record<SitesPlanId, number> = {
  free: 0,
  starter: 1,
  pro: 2,
  agency: 3,
};

export type LocalizedText = {
  ru: string;
  en: string;
};

export type SitesPlanSpec = {
  id: SitesPlanId;
  name: string;
  badge?: LocalizedText;
  tagline: LocalizedText;
  monthlyPriceUsd: number;
  yearlyMonthlyEquivalentUsd: number;
  yearlyTotalUsd: number;
  maxSites: number;
  maxPublishedSites: number;
  maxCustomDomains: number;
  /** null означает безлимит заявок */
  leadLimit: number | null;
  monthlyCredits: number;
  canUseCustomDomain: boolean;
  canHideStrikeBadge: boolean;
  canTransferSite: boolean;
  popular?: boolean;
  features: LocalizedText[];
};

export const FREE_SITES_LEAD_LIMIT = 10;

export const PAID_SITES_PLAN_IDS: readonly PaidSitesPlanId[] = ["starter", "pro", "agency"];

export const SITES_SHARED_BASE_FEATURES: LocalizedText = {
  ru: "Во все тарифы включены: встроенная CRM, SSL-сертификат, хостинг, мобильная адаптация и защита от спама",
  en: "All plans include: built-in CRM, SSL certificate, hosting, mobile responsiveness, and spam protection",
};

export const SITES_PLANS: Record<SitesPlanId, SitesPlanSpec> = {
  free: {
    id: "free",
    name: "Free (Старт)",
    tagline: {
      ru: "Для первого запуска и проверки гипотезы без карты",
      en: "For your first launch and testing without a card",
    },
    monthlyPriceUsd: 0,
    yearlyMonthlyEquivalentUsd: 0,
    yearlyTotalUsd: 0,
    maxSites: 2,
    maxPublishedSites: 1,
    maxCustomDomains: 0,
    leadLimit: FREE_SITES_LEAD_LIMIT,
    monthlyCredits: 0,
    canUseCustomDomain: false,
    canHideStrikeBadge: false,
    canTransferSite: false,
    features: [
      { ru: "До 2 сайтов в кабинете (1 опубликованный)", en: "Up to 2 websites (1 published)" },
      { ru: "10 бесплатных заявок с открытыми контактами", en: "10 free leads with unlocked contacts" },
      { ru: "Субдомен вида имя.strikeplatform.io", en: "Subdomain like name.strikeplatform.io" },
      { ru: "AI-сборка квиза и встроенная CRM", en: "AI quiz builder & built-in CRM" },
      { ru: "Стартовый баланс SC для теста AI", en: "Starter SC balance for AI testing" },
      { ru: "Бейдж Powered by STRIKE", en: "Powered by STRIKE badge" },
    ],
  },
  starter: {
    id: "starter",
    name: "Starter",
    tagline: {
      ru: "Для экспертов и малого бизнеса с регулярным потоком заявок",
      en: "For experts and small businesses receiving steady leads",
    },
    monthlyPriceUsd: 19,
    yearlyMonthlyEquivalentUsd: 15,
    yearlyTotalUsd: 180,
    maxSites: 3,
    maxPublishedSites: 3,
    maxCustomDomains: 3,
    leadLimit: null,
    monthlyCredits: 500,
    canUseCustomDomain: true,
    canHideStrikeBadge: false,
    canTransferSite: false,
    features: [
      { ru: "До 3 сайтов (квизы и лендинги)", en: "Up to 3 websites (quizzes & landings)" },
      { ru: "Безлимит заявок и мгновенное открытие контактов", en: "Unlimited leads & instant contact unlock" },
      { ru: "Подключение до 3 своих доменов с SSL", en: "Connect up to 3 custom domains with SSL" },
      { ru: "500 SC в месяц на генерации и AI", en: "500 SC / month for AI generations" },
      { ru: "AI-генерация сценариев и живой калькулятор", en: "AI scenario builder & live calculator" },
      { ru: "Встроенная CRM, Telegram, Email, Google Таблицы и пиксели", en: "Built-in CRM, Telegram, Email, Google Sheets & pixels" },
      { ru: "Бейдж Powered by STRIKE", en: "Powered by STRIKE badge" },
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    badge: { ru: "Популярный", en: "Most popular" },
    tagline: {
      ru: "Для маркетологов, продюсеров и растущих команд",
      en: "For marketers, producers, and growing teams",
    },
    monthlyPriceUsd: 39,
    yearlyMonthlyEquivalentUsd: 31,
    yearlyTotalUsd: 372,
    maxSites: 10,
    maxPublishedSites: 10,
    maxCustomDomains: 10,
    leadLimit: null,
    monthlyCredits: 2000,
    canUseCustomDomain: true,
    canHideStrikeBadge: false,
    canTransferSite: false,
    popular: true,
    features: [
      { ru: "До 10 сайтов с безлимитным числом заявок", en: "Up to 10 websites with unlimited leads" },
      { ru: "До 10 своих доменов под разные проекты и ниши", en: "Up to 10 custom domains for multiple niches" },
      { ru: "2 000 SC в месяц на AI-инструменты", en: "2,000 SC / month for AI tools" },
      { ru: "Всё из Starter + AI-перевод сайта на любые языки", en: "Everything in Starter + full AI site translation" },
      { ru: "AI-адаптация формул калькулятора под нишу", en: "AI niche adaptation for calculator formulas" },
      { ru: "Приоритетная генерация обложек и карточек", en: "Priority hero & card image generation" },
      { ru: "Бейдж Powered by STRIKE", en: "Powered by STRIKE badge" },
    ],
  },
  agency: {
    id: "agency",
    name: "Agency",
    tagline: {
      ru: "Для агентств и фрилансеров, продающих сайты под ключ",
      en: "For agencies and freelancers delivering client websites",
    },
    monthlyPriceUsd: 89,
    yearlyMonthlyEquivalentUsd: 71,
    yearlyTotalUsd: 852,
    maxSites: 30,
    maxPublishedSites: 30,
    maxCustomDomains: 30,
    leadLimit: null,
    monthlyCredits: 6000,
    canUseCustomDomain: true,
    canHideStrikeBadge: true,
    canTransferSite: true,
    features: [
      { ru: "До 30 сайтов и безлимит заявок по всем проектам", en: "Up to 30 websites & unlimited leads" },
      { ru: "До 30 своих доменов для клиентских сайтов", en: "Up to 30 custom domains for client websites" },
      { ru: "6 000 SC в месяц на потоковое производство", en: "6,000 SC / month for high-volume workflows" },
      { ru: "Всё из Pro + отключение бейджа Powered by STRIKE (White-label)", en: "Everything in Pro + remove Powered by STRIKE badge (White-label)" },
      { ru: "Передача готовых копий сайтов клиентам по email", en: "Transfer complete website copies to clients by email" },
      { ru: "Делегирование доступов для команды и подрядчиков", en: "Team delegation & workspace access control" },
    ],
  },
};

export function normalizeSitesPlan(raw: unknown): SitesPlanId {
  if (typeof raw !== "string") return "free";
  const value = raw.trim().toLowerCase();
  if (value === "starter" || value === "start" || value === "basic") return "starter";
  if (value === "pro") return "pro";
  if (value === "agency") return "agency";
  return "free";
}

export type ManualSitesGrantProfile = {
  isAdmin?: boolean;
  is_admin?: boolean;
  isBundleActive?: boolean;
  is_bundle_active?: boolean;
  paddleSubscriptionId?: string | null;
  paddle_subscription_id?: string | null;
  subscriptionEndsAt?: string | null;
  subscription_ends_at?: string | null;
};

export function resolveFreeSitesLeadLimit(customLimit?: number | null): number {
  if (typeof customLimit === "number" && Number.isFinite(customLimit) && Number.isInteger(customLimit) && customLimit >= 0) {
    return customLimit;
  }
  return FREE_SITES_LEAD_LIMIT;
}

export function isManualSitesGrantExpired(
  profile: ManualSitesGrantProfile,
  now: Date = new Date(),
): boolean {
  if (profile.isAdmin === true || profile.is_admin === true) return false;
  if (profile.isBundleActive === true || profile.is_bundle_active === true) return false;

  const paddleSub = profile.paddleSubscriptionId ?? profile.paddle_subscription_id;
  if (typeof paddleSub === "string" && paddleSub.trim().length > 0) return false;

  const rawEndsAt = profile.subscriptionEndsAt ?? profile.subscription_ends_at;
  if (typeof rawEndsAt !== "string" || !rawEndsAt.trim()) return false;

  const endsAtMs = Date.parse(rawEndsAt);
  if (!Number.isFinite(endsAtMs)) return false;

  return endsAtMs <= now.getTime();
}

export function getIncludedSitesTierFromAgents(
  agentsTier: string | null | undefined,
): SitesPlanId {
  if (typeof agentsTier !== "string") return "free";
  const value = agentsTier.trim().toLowerCase();
  if (value === "start" || value === "pro" || value === "agency") {
    return "starter";
  }
  return "free";
}

export function resolveEffectiveSitesTier(
  purchasedSitesTier: string | null | undefined,
  agentsTier: string | null | undefined,
): {
  plan: SitesPlanId;
  sitesTierSource: SitesTierSource;
  purchasedPlan: SitesPlanId;
  includedPlan: SitesPlanId;
} {
  const purchasedPlan = normalizeSitesPlan(purchasedSitesTier);
  const includedPlan = getIncludedSitesTierFromAgents(agentsTier);
  if (SITES_PLAN_RANK[includedPlan] > SITES_PLAN_RANK[purchasedPlan]) {
    return {
      plan: includedPlan,
      sitesTierSource: "included_in_agents",
      purchasedPlan,
      includedPlan,
    };
  }
  return {
    plan: purchasedPlan,
    sitesTierSource: "purchased",
    purchasedPlan,
    includedPlan,
  };
}

export function resolveUserSitesPlanDetails(
  ctx: {
    tierSites?: string | null;
    tierAgents?: string | null;
    isBundleActive?: boolean;
    isAdmin?: boolean;
    paddleSubscriptionId?: string | null;
    subscriptionEndsAt?: string | null;
  },
  now: Date = new Date(),
): {
  plan: SitesPlanId;
  sitesTierSource: SitesTierSource;
  purchasedPlan: SitesPlanId;
} {
  if (ctx.isAdmin === true) {
    return { plan: "agency", sitesTierSource: "purchased", purchasedPlan: "agency" };
  }
  const direct = normalizeSitesPlan(ctx.tierSites);
  const directPurchased =
    direct !== "free" && isManualSitesGrantExpired(ctx, now) ? "free" : direct;
  if (ctx.isBundleActive === true) {
    const bundlePlan: SitesPlanId = directPurchased === "agency" ? "agency" : "pro";
    return { plan: bundlePlan, sitesTierSource: "purchased", purchasedPlan: bundlePlan };
  }
  const resolved = resolveEffectiveSitesTier(directPurchased, ctx.tierAgents);
  return {
    plan: resolved.plan,
    sitesTierSource: resolved.sitesTierSource,
    purchasedPlan: resolved.purchasedPlan,
  };
}

export function resolveUserSitesPlan(
  ctx: {
    tierSites?: string | null;
    tierAgents?: string | null;
    isBundleActive?: boolean;
    isAdmin?: boolean;
    paddleSubscriptionId?: string | null;
    subscriptionEndsAt?: string | null;
  },
  now: Date = new Date(),
): SitesPlanId {
  return resolveUserSitesPlanDetails(ctx, now).plan;
}

export function canCreateSite(plan: SitesPlanId, currentTotalSites: number): boolean {
  return currentTotalSites < SITES_PLANS[plan].maxSites;
}

export function canPublishSite(plan: SitesPlanId, currentPublishedSites: number): boolean {
  return currentPublishedSites < SITES_PLANS[plan].maxPublishedSites;
}

export function canUseCustomDomain(plan: SitesPlanId): boolean {
  return SITES_PLANS[plan].canUseCustomDomain;
}

export function canAttachCustomDomain(plan: SitesPlanId, currentCustomDomains: number): boolean {
  const spec = SITES_PLANS[plan];
  return spec.canUseCustomDomain && currentCustomDomains < spec.maxCustomDomains;
}

export function canHideStrikeBadge(plan: SitesPlanId): boolean {
  return plan === "agency";
}

export function canTransferSite(plan: SitesPlanId): boolean {
  return plan === "agency";
}

export function isSiteLeadUnlocked(
  plan: SitesPlanId,
  leadOrderIndex: number,
  freeLeadLimit: number | null = FREE_SITES_LEAD_LIMIT,
): boolean {
  if (plan !== "free") return true;
  return leadOrderIndex <= resolveFreeSitesLeadLimit(freeLeadLimit);
}

export function computeLockedSubmissionIds(
  orderedSubmissionIds: readonly string[],
  plan: SitesPlanId,
  freeLeadLimit: number | null = FREE_SITES_LEAD_LIMIT,
): Set<string> {
  if (plan !== "free") return new Set();
  const limit = resolveFreeSitesLeadLimit(freeLeadLimit);
  return new Set(orderedSubmissionIds.slice(limit));
}

export function sitesCheckoutKey(plan: PaidSitesPlanId, interval: BillingInterval): string {
  return `sites_${plan}_${interval}`;
}

export function sitesPlanPrice(plan: PaidSitesPlanId, interval: BillingInterval) {
  const spec = SITES_PLANS[plan];
  const monthlyEquivalentUsd = interval === "yearly" ? spec.yearlyMonthlyEquivalentUsd : spec.monthlyPriceUsd;
  const billedTotalUsd = interval === "yearly" ? spec.yearlyTotalUsd : spec.monthlyPriceUsd;
  return {
    monthlyEquivalentUsd,
    billedTotalUsd,
    periodLabel: interval === "yearly" ? "в год" : "в месяц",
  };
}

export function buildStrikeBadgeHref(slug?: string | null, origin = "https://strikeplatform.io"): string {
  const base = origin.replace(/\/+$/, "");
  const cleanSlug = typeof slug === "string" ? slug.trim() : "";
  if (!cleanSlug) return `${base}/sites?ref=badge`;
  return `${base}/sites?ref=badge&from=${encodeURIComponent(cleanSlug)}`;
}
