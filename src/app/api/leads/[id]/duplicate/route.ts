import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { duplicateCampaignRecord } from "@/lib/outreach";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const campaign = await duplicateCampaignRecord(gate.access.userId, id);
    if (!campaign) {
      return Response.json({ error: "Кампания не найдена." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    revalidatePath("/leads");
    return Response.json({ campaign }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось дублировать кампанию." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
