import "server-only";

import type { CrmLead } from "@/lib/crm/leads";
import type { CrmContact, CrmDeal } from "@/lib/crm/types";
import {
  canAttachCustomDomain,
  canCreateSite,
  canHideStrikeBadge,
  canPublishSite,
  canTransferSite,
  canUseCustomDomain,
  getIncludedSitesTierFromAgents,
  resolveEffectiveSitesTier,
  resolveFreeSitesLeadLimit,
  resolveUserSitesPlanDetails,
  SITES_PLANS,
  type SitesPlanId,
  type SitesPlanSpec,
  type SitesTierSource,
} from "@/lib/billing/sites-plans";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export { getIncludedSitesTierFromAgents, resolveEffectiveSitesTier, type SitesTierSource };

export type SiteLimitCode =
  | "SITE_LIMIT_REACHED"
  | "PUBLISHED_LIMIT_REACHED"
  | "CUSTOM_DOMAIN_REQUIRES_PAID"
  | "TRANSFER_REQUIRES_AGENCY";

export class SiteLimitError extends Error {
  readonly code: SiteLimitCode;
  readonly status = 403;
  readonly plan: SitesPlanId;
  readonly limit?: number;
  readonly current?: number;

  constructor(
    code: SiteLimitCode,
    message: string,
    options: { plan: SitesPlanId; limit?: number; current?: number },
  ) {
    super(message);
    this.name = "SiteLimitError";
    this.code = code;
    this.plan = options.plan;
    this.limit = options.limit;
    this.current = options.current;
  }
}

export function isSiteLimitError(error: unknown): error is SiteLimitError {
  return error instanceof SiteLimitError;
}

export function siteLimitErrorResponse(error: SiteLimitError): Response {
  return Response.json(
    {
      ok: false,
      code: error.code,
      error: error.message,
      plan: error.plan,
      ...(typeof error.limit === "number" ? { limit: error.limit } : {}),
      ...(typeof error.current === "number" ? { current: error.current } : {}),
    },
    { status: error.status, headers: { "Cache-Control": "no-store" } },
  );
}

export type UserSitesEntitlement = {
  plan: SitesPlanId;
  sitesTierSource: SitesTierSource;
  purchasedPlan: SitesPlanId;
  spec: SitesPlanSpec;
  freeLeadLimit: number;
  isBundleActive: boolean;
  isAdmin: boolean;
  renewsAt: string | null;
  canUseCustomDomain: boolean;
  canHideStrikeBadge: boolean;
  canTransferSite: boolean;
  usage: {
    totalSites: number;
    publishedSites: number;
    customDomains: number;
    totalLeads: number;
  };
};

type SitesProfileSnapshot = {
  tierSites: string | null;
  tierAgents: string | null;
  isBundleActive: boolean;
  isAdmin: boolean;
  subscriptionEndsAt: string | null;
  planRenewsAt: string | null;
  paddleSubscriptionId: string | null;
  freeLeadLimit: number;
};

function parseCustomLeadLimit(raw: unknown): number {
  if (typeof raw === "number") return resolveFreeSitesLeadLimit(raw);
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    return resolveFreeSitesLeadLimit(parsed);
  }
  return resolveFreeSitesLeadLimit(null);
}

async function readSitesProfileSnapshot(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<SitesProfileSnapshot> {
  const empty: SitesProfileSnapshot = {
    tierSites: null,
    tierAgents: null,
    isBundleActive: false,
    isAdmin: false,
    subscriptionEndsAt: null,
    planRenewsAt: null,
    paddleSubscriptionId: null,
    freeLeadLimit: resolveFreeSitesLeadLimit(null),
  };
  if (!userId) return empty;

  const full = await admin
    .from("profiles")
    .select("tier_sites, tier_agents, is_bundle_active, is_admin, subscription_ends_at, plan_renews_at, paddle_subscription_id, sites_free_lead_limit")
    .eq("id", userId)
    .maybeSingle();

  if (!full.error && full.data) {
    return {
      tierSites: typeof full.data.tier_sites === "string" ? full.data.tier_sites : null,
      tierAgents: typeof full.data.tier_agents === "string" ? full.data.tier_agents : null,
      isBundleActive: Boolean(full.data.is_bundle_active),
      isAdmin: Boolean(full.data.is_admin),
      subscriptionEndsAt: typeof full.data.subscription_ends_at === "string" ? full.data.subscription_ends_at : null,
      planRenewsAt: typeof full.data.plan_renews_at === "string" ? full.data.plan_renews_at : null,
      paddleSubscriptionId: typeof full.data.paddle_subscription_id === "string" ? full.data.paddle_subscription_id : null,
      freeLeadLimit: parseCustomLeadLimit(full.data.sites_free_lead_limit),
    };
  }

  // Fallback если миграция sites_free_lead_limit ещё не применена в БД.
  const withoutLimit = await admin
    .from("profiles")
    .select("tier_sites, tier_agents, is_bundle_active, is_admin, subscription_ends_at, plan_renews_at, paddle_subscription_id")
    .eq("id", userId)
    .maybeSingle();

  if (!withoutLimit.error && withoutLimit.data) {
    return {
      tierSites: typeof withoutLimit.data.tier_sites === "string" ? withoutLimit.data.tier_sites : null,
      tierAgents: typeof withoutLimit.data.tier_agents === "string" ? withoutLimit.data.tier_agents : null,
      isBundleActive: Boolean(withoutLimit.data.is_bundle_active),
      isAdmin: Boolean(withoutLimit.data.is_admin),
      subscriptionEndsAt: typeof withoutLimit.data.subscription_ends_at === "string" ? withoutLimit.data.subscription_ends_at : null,
      planRenewsAt: typeof withoutLimit.data.plan_renews_at === "string" ? withoutLimit.data.plan_renews_at : null,
      paddleSubscriptionId: typeof withoutLimit.data.paddle_subscription_id === "string" ? withoutLimit.data.paddle_subscription_id : null,
      freeLeadLimit: resolveFreeSitesLeadLimit(null),
    };
  }

  // Fallback если отсутствуют paddle_subscription_id / subscription_ends_at / plan_renews_at.
  const basic = await admin
    .from("profiles")
    .select("tier_sites, tier_agents, is_bundle_active, is_admin")
    .eq("id", userId)
    .maybeSingle();

  if (basic.error || !basic.data) return empty;
  return {
    ...empty,
    tierSites: typeof basic.data.tier_sites === "string" ? basic.data.tier_sites : null,
    tierAgents: typeof basic.data.tier_agents === "string" ? basic.data.tier_agents : null,
    isBundleActive: Boolean(basic.data.is_bundle_active),
    isAdmin: Boolean(basic.data.is_admin),
  };
}

export async function readOwnerSitesQuota(userId: string): Promise<{ plan: SitesPlanId; freeLeadLimit: number }> {
  if (!userId) return { plan: "free", freeLeadLimit: resolveFreeSitesLeadLimit(null) };
  const admin = createSupabaseAdminClient();
  const snapshot = await readSitesProfileSnapshot(admin, userId);
  const { plan } = resolveUserSitesPlanDetails({
    tierSites: snapshot.tierSites,
    tierAgents: snapshot.tierAgents,
    isBundleActive: snapshot.isBundleActive,
    isAdmin: snapshot.isAdmin,
    paddleSubscriptionId: snapshot.paddleSubscriptionId,
    subscriptionEndsAt: snapshot.subscriptionEndsAt,
  });
  return { plan, freeLeadLimit: snapshot.freeLeadLimit };
}

export async function readOwnerSitesPlan(userId: string): Promise<SitesPlanId> {
  return (await readOwnerSitesQuota(userId)).plan;
}

export async function readUserSitesEntitlement(userId: string): Promise<UserSitesEntitlement> {
  const admin = createSupabaseAdminClient();
  const [snapshot, totalSitesRes, publishedSitesRes, customDomainsRes, leadsCountRes] = await Promise.all([
    readSitesProfileSnapshot(admin, userId),
    admin.from("landings").select("id", { count: "exact", head: true }).eq("user_id", userId),
    admin
      .from("landings")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "published"),
    admin
      .from("landings")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .not("custom_domain", "is", null),
    admin.from("site_submissions").select("id", { count: "exact", head: true }).eq("user_id", userId),
  ]);

  const { plan, sitesTierSource, purchasedPlan } = resolveUserSitesPlanDetails({
    tierSites: snapshot.tierSites,
    tierAgents: snapshot.tierAgents,
    isBundleActive: snapshot.isBundleActive,
    isAdmin: snapshot.isAdmin,
    paddleSubscriptionId: snapshot.paddleSubscriptionId,
    subscriptionEndsAt: snapshot.subscriptionEndsAt,
  });
  const spec: SitesPlanSpec =
    plan === "free" ? { ...SITES_PLANS.free, leadLimit: snapshot.freeLeadLimit } : SITES_PLANS[plan];

  const renewsAt =
    plan === "free" || sitesTierSource === "included_in_agents"
      ? null
      : (snapshot.subscriptionEndsAt ?? snapshot.planRenewsAt);

  return {
    plan,
    sitesTierSource,
    purchasedPlan,
    spec,
    freeLeadLimit: snapshot.freeLeadLimit,
    isBundleActive: snapshot.isBundleActive,
    isAdmin: snapshot.isAdmin,
    renewsAt,
    canUseCustomDomain: canUseCustomDomain(plan),
    canHideStrikeBadge: canHideStrikeBadge(plan),
    canTransferSite: canTransferSite(plan),
    usage: {
      totalSites: totalSitesRes.error ? 0 : (totalSitesRes.count ?? 0),
      publishedSites: publishedSitesRes.error ? 0 : (publishedSitesRes.count ?? 0),
      customDomains: customDomainsRes.error ? 0 : (customDomainsRes.count ?? 0),
      totalLeads: leadsCountRes.error ? 0 : (leadsCountRes.count ?? 0),
    },
  };
}

export async function assertCanCreateSite(userId: string): Promise<UserSitesEntitlement> {
  const entitlement = await readUserSitesEntitlement(userId);
  if (!canCreateSite(entitlement.plan, entitlement.usage.totalSites)) {
    throw new SiteLimitError(
      "SITE_LIMIT_REACHED",
      `На тарифе ${entitlement.spec.name} можно создать до ${entitlement.spec.maxSites} сайтов. Перейдите на следующий тариф, чтобы создавать больше.`,
      {
        plan: entitlement.plan,
        limit: entitlement.spec.maxSites,
        current: entitlement.usage.totalSites,
      },
    );
  }
  return entitlement;
}

export async function assertCanPublishSite(userId: string, siteId: string): Promise<void> {
  const admin = createSupabaseAdminClient();
  const [plan, publishedOthersRes] = await Promise.all([
    readOwnerSitesPlan(userId),
    admin
      .from("landings")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "published")
      .neq("id", siteId),
  ]);

  const currentPublished = publishedOthersRes.error ? 0 : (publishedOthersRes.count ?? 0);
  const spec = SITES_PLANS[plan];

  if (!canPublishSite(plan, currentPublished)) {
    const message =
      plan === "free"
        ? "На бесплатном тарифе можно опубликовать 1 сайт. Снимите с публикации текущий сайт или перейдите на Starter."
        : `На тарифе ${spec.name} можно опубликовать до ${spec.maxPublishedSites} сайтов.`;
    throw new SiteLimitError("PUBLISHED_LIMIT_REACHED", message, {
      plan,
      limit: spec.maxPublishedSites,
      current: currentPublished,
    });
  }
}

export async function assertCanUseCustomDomain(userId: string, siteId?: string): Promise<void> {
  const admin = createSupabaseAdminClient();
  const plan = await readOwnerSitesPlan(userId);
  const spec = SITES_PLANS[plan];

  if (!canUseCustomDomain(plan)) {
    throw new SiteLimitError(
      "CUSTOM_DOMAIN_REQUIRES_PAID",
      "Подключение своего домена доступно с тарифа Starter.",
      { plan, limit: spec.maxCustomDomains, current: 0 },
    );
  }

  let query = admin
    .from("landings")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .not("custom_domain", "is", null);

  if (siteId) query = query.neq("id", siteId);
  const res = await query;
  const current = res.error ? 0 : (res.count ?? 0);

  if (!canAttachCustomDomain(plan, current)) {
    throw new SiteLimitError(
      "CUSTOM_DOMAIN_REQUIRES_PAID",
      `На тарифе ${spec.name} можно подключить до ${spec.maxCustomDomains} своих доменов.`,
      { plan, limit: spec.maxCustomDomains, current },
    );
  }
}

/**
 * Возвращает Set ID записей `site_submissions`, контакты которых скрыты на тарифе Free (начиная с 11-й заявки).
 * Как только пользователь переходит на любой платный тариф (`starter`, `pro`, `agency`), возвращается пустой Set —
 * все накопленные заявки открываются мгновенно.
 */
export async function getLockedSiteSubmissionIds(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  plan?: SitesPlanId,
  freeLeadLimit?: number | null,
): Promise<Set<string>> {
  let resolvedPlan = plan;
  let resolvedLimit = freeLeadLimit;
  if (resolvedPlan === undefined || (resolvedPlan === "free" && resolvedLimit === undefined)) {
    const quota = await readOwnerSitesQuota(userId);
    resolvedPlan = quota.plan;
    resolvedLimit = quota.freeLeadLimit;
  }
  if (resolvedPlan !== "free") return new Set();

  const limit = resolveFreeSitesLeadLimit(resolvedLimit);
  const { data, error } = await admin
    .from("site_submissions")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .range(limit, limit + 5000);

  if (error || !data) return new Set();
  const ids = new Set<string>();
  for (const row of data) {
    if (typeof row.id === "string" && row.id) ids.add(row.id);
  }
  return ids;
}

/**
 * Контакты, связанные ИСКЛЮЧИТЕЛЬНО с заблокированными (11+) заявками сайтов на тарифе Free.
 * Контакты из других источников или из первых 10 заявок никогда не скрываются.
 */
export async function getLockedCrmContactIds(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  lockedSubmissionIds: Set<string>,
): Promise<Set<string>> {
  if (lockedSubmissionIds.size === 0) return new Set();

  const { data, error } = await admin
    .from("crm_deals")
    .select("contact_id, legacy_lead_id")
    .eq("user_id", userId)
    .not("contact_id", "is", null)
    .limit(5000);

  if (error || !data) return new Set();

  const stats = new Map<string, { hasLocked: boolean; hasUnlocked: boolean }>();
  for (const row of data) {
    const contactId = typeof row.contact_id === "string" ? row.contact_id : "";
    if (!contactId) continue;
    const legacyId = typeof row.legacy_lead_id === "string" ? row.legacy_lead_id : "";
    const isLockedDeal = Boolean(legacyId && lockedSubmissionIds.has(legacyId));
    const entry = stats.get(contactId) ?? { hasLocked: false, hasUnlocked: false };
    if (isLockedDeal) entry.hasLocked = true;
    else entry.hasUnlocked = true;
    stats.set(contactId, entry);
  }

  const lockedContacts = new Set<string>();
  for (const [contactId, entry] of stats.entries()) {
    if (entry.hasLocked && !entry.hasUnlocked) {
      lockedContacts.add(contactId);
    }
  }
  return lockedContacts;
}

export function maskLockedCrmDeal(deal: CrmDeal, lockedSubmissionIds: Set<string>): CrmDeal {
  if (!deal.legacyLeadId || !lockedSubmissionIds.has(deal.legacyLeadId)) {
    return deal;
  }
  return {
    ...deal,
    title: deal.sourceLabel ? `Заявка с «${deal.sourceLabel}»` : "Новая заявка с сайта",
    isLockedByPlan: true,
    contact: deal.contact
      ? {
          ...deal.contact,
          name: "Контакт скрыт",
          phone: null,
          phoneNormalized: null,
          email: null,
          emailNormalized: null,
          address: null,
          telegramHandle: null,
          instagramHandle: null,
          isLockedByPlan: true,
        }
      : {
          id: "locked",
          userId: deal.userId,
          name: "Контакт скрыт",
          phone: null,
          phoneNormalized: null,
          email: null,
          emailNormalized: null,
          company: null,
          address: null,
          telegramHandle: null,
          instagramHandle: null,
          tags: [],
          customFields: {},
          createdAt: deal.createdAt,
          updatedAt: deal.updatedAt,
          isLockedByPlan: true,
        },
  };
}

export function maskLockedCrmLead(lead: CrmLead, lockedSubmissionIds: Set<string>): CrmLead {
  if (!lockedSubmissionIds.has(lead.id)) {
    return lead;
  }
  return {
    ...lead,
    name: "Контакт скрыт",
    phone: "",
    email: "",
    messenger: "",
    isLockedByPlan: true,
  };
}

export function maskLockedCrmContact<T extends CrmContact>(contact: T, lockedContactIds: Set<string>): T {
  if (!lockedContactIds.has(contact.id)) {
    return contact;
  }
  return {
    ...contact,
    name: "Контакт скрыт",
    phone: null,
    phoneNormalized: null,
    email: null,
    emailNormalized: null,
    address: null,
    telegramHandle: null,
    instagramHandle: null,
    isLockedByPlan: true,
  };
}
