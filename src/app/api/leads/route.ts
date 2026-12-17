import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { listCampaignCards } from "@/lib/outreach";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    return Response.json({ campaigns: await listCampaignCards(gate.access.userId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить кампании." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
