import { after, connection, type NextRequest } from "next/server";

import { dispatchVoiceSessionEnded } from "@/lib/voice/integrations-dispatch";
import { closeVoiceSession } from "@/lib/voice/pipeline";
import { authorizePublicVoiceSession, invalidateVoiceAuthCache } from "@/lib/voice/public-auth";

export async function POST(request: NextRequest) {
  await connection();

  const body = (await request.json().catch(() => null)) as {
    sessionToken?: unknown;
    status?: unknown;
    durationSeconds?: unknown;
  } | null;

  const fallbackToken = typeof body?.sessionToken === "string" ? body.sessionToken : null;
  const auth = await authorizePublicVoiceSession(request, fallbackToken, { allowClosing: true });
  if (!auth.ok) return auth.response;

  const status =
    body?.status === "limit_reached" || body?.status === "error" ? body.status : "completed";
  const durationSeconds =
    typeof body?.durationSeconds === "number" && Number.isFinite(body.durationSeconds)
      ? body.durationSeconds
      : undefined;

  await closeVoiceSession({
    sessionId: auth.context.session.id,
    agentId: auth.context.agent.id,
    status,
    durationSeconds,
    userId: auth.context.agent.userId,
    agentName: auth.context.agent.name,
    scPerMinute: auth.context.agent.config.sc_per_minute,
  });
  invalidateVoiceAuthCache({ sessionId: auth.context.session.id });

  after(async () => {
    await dispatchVoiceSessionEnded({
      agentId: auth.context.agent.id,
      sessionId: auth.context.session.id,
      status,
      durationSec: durationSeconds,
    });
  });

  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
