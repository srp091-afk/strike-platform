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
  FREE_SITES_LEAD_LIMIT,
  resolveUserSitesPlan,
  SITES_PLANS,
  type SitesPlanId,
  type SitesPlanSpec,
} from "@/lib/billing/sites-plans";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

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
  spec: SitesPlanSpec;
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

export async function readOwnerSitesPlan(userId: string): Promise<SitesPlanId> {
  if (!userId) return "free";
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("tier_sites, is_bundle_active, is_admin")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) return "free";
  return resolveUserSitesPlan({
    tierSites: typeof data.tier_sites === "string" ? data.tier_sites : null,
    isBundleActive: Boolean(data.is_bundle_active),
    isAdmin: Boolean(data.is_admin),
  });
}

export async function readUserSitesEntitlement(userId: string): Promise<UserSitesEntitlement> {
  const admin = createSupabaseAdminClient();
  const [profileRes, totalSitesRes, publishedSitesRes, customDomainsRes, leadsCountRes] = await Promise.all([
    admin
      .from("profiles")
      .select("tier_sites, is_bundle_active, is_admin, subscription_ends_at, plan_renews_at")
      .eq("id", userId)
      .maybeSingle(),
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

  const profile = profileRes.error ? null : profileRes.data;
  const isBundleActive = Boolean(profile?.is_bundle_active);
  const isAdmin = Boolean(profile?.is_admin);
  const plan = resolveUserSitesPlan({
    tierSites: typeof profile?.tier_sites === "string" ? profile.tier_sites : null,
    isBundleActive,
    isAdmin,
  });

  const renewsAt =
    typeof profile?.subscription_ends_at === "string"
      ? profile.subscription_ends_at
      : typeof profile?.plan_renews_at === "string"
        ? profile.plan_renews_at
        : null;

  return {
    plan,
    spec: SITES_PLANS[plan],
    isBundleActive,
    isAdmin,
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
): Promise<Set<string>> {
  const resolvedPlan = plan ?? (await readOwnerSitesPlan(userId));
  if (resolvedPlan !== "free") return new Set();

  const { data, error } = await admin
    .from("site_submissions")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .range(FREE_SITES_LEAD_LIMIT, FREE_SITES_LEAD_LIMIT + 5000);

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
    telegramHandle: null,
    instagramHandle: null,
    isLockedByPlan: true,
  };
}
