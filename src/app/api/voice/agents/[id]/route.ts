import { connection } from "next/server";

import { deniedStatus } from "@/lib/account-context";
import { deleteVoiceAgent, getVoiceAgentById, updateVoiceAgent, VoiceAgentError } from "@/lib/voice/agents";
import { invalidateVoiceAuthCache } from "@/lib/voice/public-auth";
import { guardWorkspaceSectionRoute } from "@/lib/workspace-guard";

function errorStatus(error: unknown) {
  if (error instanceof VoiceAgentError) return error.status;
  if (error instanceof Error && error.message.includes("Нужно войти")) return 401;
  return deniedStatus(error);
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const agent = await getVoiceAgentById(id);
    if (!agent) {
      return Response.json({ error: "Голосовой агент не найден." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ agent }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось загрузить голосового агента.";
    return Response.json({ error: message }, { status: errorStatus(error), headers: { "Cache-Control": "no-store" } });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный JSON." }, { status: 400 });
    }
    const agent = await updateVoiceAgent(id, body);
    invalidateVoiceAuthCache({ agentId: id });
    return Response.json({ agent }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось обновить голосового агента.";
    return Response.json({ error: message }, { status: errorStatus(error), headers: { "Cache-Control": "no-store" } });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const deleted = await deleteVoiceAgent(id);
    invalidateVoiceAuthCache({ agentId: id });
    if (!deleted) {
      return Response.json({ error: "Голосовой агент не найден." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось удалить голосового агента.";
    return Response.json({ error: message }, { status: errorStatus(error), headers: { "Cache-Control": "no-store" } });
  }
}
