import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { publishMetaAdCampaign } from "@/lib/meta/ads-campaign-server";
import { redactMetaError } from "@/lib/meta/capi";

export const maxDuration = 120;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Некорректный ID кампании." }, { status: 400 });
    }

    const campaign = await publishMetaAdCampaign({
      userId: gate.access.userId,
      campaignId: id,
    });

    return Response.json({ campaign }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err, 400), headers: { "Cache-Control": "no-store" } },
    );
  }
}
