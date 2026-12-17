import { connection } from "next/server";

import { readAccess } from "@/lib/access";
import { listAgents, listChatAgents } from "@/lib/agents";
import { evolutionConfigured } from "@/lib/evolution-api";
import { readOptionalGreenCredentials } from "@/lib/green-api";
import { guardWorkspaceSectionRoute } from "@/lib/workspace-guard";

export async function GET(request: Request) {
  await connection();
  const view = new URL(request.url).searchParams.get("view");

  try {
    if (view === "chat") {
      const chatGate = await guardWorkspaceSectionRoute("chats");
      if (!chatGate.ok) return chatGate.response;
      const agents = await listChatAgents();
      return Response.json(
        { agents },
        { headers: { "Cache-Control": "private, max-age=15, stale-while-revalidate=60" } },
      );
    }

    const agentGate = await guardWorkspaceSectionRoute("agents");
    if (!agentGate.ok) return agentGate.response;

    const [agents, greenDefaults, access] = await Promise.all([
      listAgents(),
      Promise.resolve(readOptionalGreenCredentials()),
      readAccess(agentGate.context.effectiveUserId),
    ]);
    return Response.json(
      {
        agents,
        greenDefaults,
        whatsappProvider: evolutionConfigured() ? "evolution" : "green",
        agentAccess: {
          isAdmin: access.isAdmin,
          tier: access.tier,
          maxAgents: Number.isFinite(access.maxAgents) ? access.maxAgents : null,
          allowVoiceAgents: access.limits.allowVoiceAgents,
          allowWhiteLabel: access.limits.allowWhiteLabel,
          maxKnowledgeFiles: Number.isFinite(access.limits.maxKnowledgeFiles) ? access.limits.maxKnowledgeFiles : null,
          maxWebPages: access.limits.maxWebPages,
        },
      },
      { headers: { "Cache-Control": "private, max-age=10, stale-while-revalidate=30" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить агентов." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
