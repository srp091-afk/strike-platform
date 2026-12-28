import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeAudienceFilter } from "@/lib/leads/telegram-marketing";
import { queryAudienceSubscribers } from "@/lib/leads/telegram-marketing-server";

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as {
      agentId?: unknown;
      audienceFilter?: unknown;
    };
    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const filter = normalizeAudienceFilter(body.audienceFilter);
    const matched = await queryAudienceSubscribers(gate.access.userId, agentId, filter);
    return Response.json(
      {
        count: matched.length,
        sampleSubscribers: matched.slice(0, 20).map((sub) => ({
          id: sub.id,
          chat_id: sub.chat_id,
          first_name: sub.first_name,
          last_name: sub.last_name,
          username: sub.username,
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось рассчитать аудиторию." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
