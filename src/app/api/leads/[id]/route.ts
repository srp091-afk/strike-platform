import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { loadCampaignState, updateCampaignForceActivateAgent } from "@/lib/outreach";
import { parseOutreachStatusFilter } from "@/lib/outreach/contact-search";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const url = new URL(request.url);
    const logsLimit = url.searchParams.get("logs") === "sample" ? 5 : 500;
    const query = url.searchParams.get("q") ?? "";
    const statusFilter = parseOutreachStatusFilter(url.searchParams.get("status"));
    const state = await loadCampaignState(gate.access.userId, id, { logsLimit, query, statusFilter });
    if (!state) return Response.json({ error: "Кампания не найдена." }, { status: 404 });
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить кампанию." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    let body: Record<string, unknown> = {};
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return Response.json({ error: "Некорректное тело запроса." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    if (typeof body.force_activate_agent !== "boolean") {
      return Response.json(
        { error: "Поле force_activate_agent должно быть булевым значением." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const result = await updateCampaignForceActivateAgent(gate.access.userId, id, body.force_activate_agent);
    if (!result.ok) {
      return Response.json(
        { error: result.error },
        { status: result.status ?? 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    revalidatePath("/leads");
    revalidatePath(`/leads/${id}`);
    return Response.json(
      { ok: true, force_activate_agent: result.force_activate_agent },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить кампанию." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
