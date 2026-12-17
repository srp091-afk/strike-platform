import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PublishedSite, siteMetadata } from "@/components/sites/published-site";
import { readOwnerSitesPlan } from "@/lib/billing/sites-entitlements";
import { canHideStrikeBadge } from "@/lib/billing/sites-plans";
import { getPublishedByHost } from "@/lib/sites/store";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ host: string; path?: string[] }>;
}): Promise<Metadata> {
  const { host } = await params;
  const found = await getPublishedByHost(decodeURIComponent(host));
  return siteMetadata(found?.site ?? null);
}

export default async function HostSitePage({
  params,
}: {
  params: Promise<{ host: string; path?: string[] }>;
}) {
  const { host } = await params;
  const found = await getPublishedByHost(decodeURIComponent(host));
  if (!found) notFound();
  const ownerPlan = await readOwnerSitesPlan(found.site.userId);
  const wantsHide = Boolean(found.site.published?.hideBranding || found.site.published?.hideStrikeBadge);
  const hideBadge = canHideStrikeBadge(ownerPlan) && wantsHide;
  return <PublishedSite site={found.site} live={found.live} hideBadge={hideBadge} siteSlug={found.site.subdomain || found.site.slug} />;
}
