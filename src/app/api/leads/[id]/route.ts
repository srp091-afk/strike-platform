import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { loadCampaignState } from "@/lib/outreach";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { id } = await params;
    const url = new URL(request.url);
    const logsLimit = url.searchParams.get("logs") === "sample" ? 5 : 500;
    const userId = await getEffectiveUserId();
    const state = await loadCampaignState(userId, id, { logsLimit });
    if (!state) return Response.json({ error: "Кампания не найдена." }, { status: 404 });
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить кампанию." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
