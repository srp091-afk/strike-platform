import { headers } from "next/headers";

import { SiteFooter } from "@/components/site-footer";
import { hostName, isCustomSiteHost, subdomainFromHost } from "@/lib/sites/domains";

/** Платформенный подвал остаётся на портале и маркетинге. На домене клиента его нет. */
export async function SiteFooterGate() {
  const host = hostName((await headers()).get("host") ?? "");
  if (subdomainFromHost(host) || isCustomSiteHost(host)) return null;
  return <SiteFooter />;
}
