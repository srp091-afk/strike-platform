import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PublishedSite, siteMetadata } from "@/components/sites/published-site";
import { readOwnerSitesPlan } from "@/lib/billing/sites-entitlements";
import { canHideStrikeBadge } from "@/lib/billing/sites-plans";
import { normalizeSubdomain } from "@/lib/sites/domains";
import { getPublishedBySubdomain } from "@/lib/sites/store";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ subdomain: string; path?: string[] }>;
}): Promise<Metadata> {
  const { subdomain } = await params;
  const found = normalizeSubdomain(subdomain).ok ? await getPublishedBySubdomain(subdomain) : null;
  return siteMetadata(found?.site ?? null);
}

export default async function PublicSubdomainPage({
  params,
}: {
  params: Promise<{ subdomain: string; path?: string[] }>;
}) {
  const { subdomain } = await params;
  const normalized = normalizeSubdomain(subdomain);
  if (!normalized.ok) notFound();
  const found = await getPublishedBySubdomain(normalized.slug);
  if (!found) notFound();
  const ownerPlan = await readOwnerSitesPlan(found.site.userId);
  const wantsHide = Boolean(found.site.published?.hideBranding || found.site.published?.hideStrikeBadge);
  const hideBadge = canHideStrikeBadge(ownerPlan) && wantsHide;
  return <PublishedSite site={found.site} live={found.live} hideBadge={hideBadge} siteSlug={found.site.subdomain || found.site.slug} />;
}
