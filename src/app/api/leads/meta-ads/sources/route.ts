import { NextRequest } from "next/server";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { resolveAuthOrigin } from "@/lib/auth-redirect";
import { listMetaAdCampaignSources } from "@/lib/meta/ads-campaign-server";
import { redactMetaError } from "@/lib/meta/capi";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const origin = resolveAuthOrigin(request);
    const sources = await listMetaAdCampaignSources(gate.access.userId, origin);
    return Response.json(sources, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}
