import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { readUserSitesEntitlement } from "@/lib/billing/sites-entitlements";
import { listLandingsPreview } from "@/lib/landings";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";

export async function GET() {
  await connection();

  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const [landings, entitlement, adminStatus] = await Promise.all([
      listLandingsPreview(),
      readUserSitesEntitlement(gate.access.userId),
      getPlatformAdminStatus().catch(() => null),
    ]);
    return Response.json(
      {
        landings,
        entitlement: {
          plan: entitlement.plan,
          planName: entitlement.spec.name,
          maxSites: entitlement.spec.maxSites,
          maxPublishedSites: entitlement.spec.maxPublishedSites,
          leadLimit: entitlement.spec.leadLimit,
          totalSites: entitlement.usage.totalSites,
          publishedSites: entitlement.usage.publishedSites,
          totalLeads: entitlement.usage.totalLeads,
          canTransferSite: entitlement.canTransferSite,
          canHideStrikeBadge: entitlement.canHideStrikeBadge,
          isAdmin: Boolean(adminStatus?.isAdmin || entitlement.isAdmin),
        },
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить воронки." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
