import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";

import { BillingView, type BillingData } from "@/components/dashboard/billing-view";
import { readAccess } from "@/lib/access";
import { getAuthenticatedUserId } from "@/lib/auth-user";
import { getBillingOverview } from "@/lib/billing";
import { MODULE_ORDER, type ModuleId } from "@/lib/billing-catalog";
import { readUserSitesEntitlement } from "@/lib/billing/sites-entitlements";
import { requireWorkspaceSection } from "@/lib/workspace-guard";

export const metadata: Metadata = {
  title: "Биллинг",
};

export default function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  return (
    <Suspense fallback={<div className="h-[640px] bg-black" />}>
      <LiveBilling searchParams={searchParams} />
    </Suspense>
  );
}

async function LiveBilling({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await io();
  await requireWorkspaceSection("billing");
  const [userId, query] = await Promise.all([getAuthenticatedUserId(), searchParams]);
  const [overview, access, sitesEntitlement] = await Promise.all([
    getBillingOverview(userId),
    readAccess(userId),
    readUserSitesEntitlement(userId),
  ]);

  const rawTab = typeof query.tab === "string" ? query.tab.trim().toLowerCase() : "";
  const initialTab: ModuleId = MODULE_ORDER.includes(rawTab as ModuleId) ? (rawTab as ModuleId) : "agents";

  const data: BillingData = {
    status: overview.subscriptionStatus,
    renewsAt: overview.renewsAt,
    subscriptionEndsAt: overview.subscriptionEndsAt,
    strikeCredits: overview.strikeCredits,
    tiers: {
      ...overview.tiers,
      sites: sitesEntitlement.plan === "free" ? "trial" : sitesEntitlement.plan,
    },
    sitesStatus: {
      plan: sitesEntitlement.plan,
      sitesTierSource: sitesEntitlement.sitesTierSource,
      purchasedPlan: sitesEntitlement.purchasedPlan,
      isBundleActive: sitesEntitlement.isBundleActive,
      renewsAt: sitesEntitlement.renewsAt,
      totalSites: sitesEntitlement.usage.totalSites,
      maxSites: sitesEntitlement.spec.maxSites,
      totalLeads: sitesEntitlement.usage.totalLeads,
      freeLeadLimit: sitesEntitlement.freeLeadLimit,
    },
    initialTab,
    isBundleActive: overview.isBundleActive,
    isAdmin: access.isAdmin,
    hasSubscription: overview.hasSubscription,
    transactions: overview.transactions,
  };

  return <BillingView data={data} />;
}
