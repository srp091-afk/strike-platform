import { connection } from "next/server";

import { AGENT_LIMIT_MESSAGE } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { createVoiceAgent, VoiceAgentError } from "@/lib/voice/agents";
import { guardWorkspaceSectionRoute } from "@/lib/workspace-guard";

function errorStatus(error: unknown) {
  if (error instanceof VoiceAgentError) return error.status;
  if (error instanceof Error) {
    if (error.message.includes("Нужно войти")) return 401;
    if (error.message === AGENT_LIMIT_MESSAGE) return 403;
  }
  return deniedStatus(error);
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный JSON." }, { status: 400 });
    }
    const agent = await createVoiceAgent(body);
    return Response.json({ agent }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось создать голосового агента.";
    const code = error instanceof VoiceAgentError && error.code ? error.code : undefined;
    return Response.json(
      { error: message, ...(code ? { code } : {}) },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
