import { connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createPublicVoiceSession, loadPublicVoiceAgent } from "@/lib/voice/pipeline";
import { verifyVoiceRequestDomain } from "@/lib/voice/security";

export const maxDuration = 30;

const RATE_MAX_REQUESTS = 40;

export async function POST(request: NextRequest) {
  await connection();

  if (isRateLimited("voice-public-session", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as {
    agentId?: unknown;
    visitorId?: unknown;
    embedOrigin?: unknown;
    pageUrl?: unknown;
  } | null;

  const agentId = typeof body?.agentId === "string" ? body.agentId.trim() : "";
  if (!agentId) {
    return Response.json({ error: "Не указан agentId." }, { status: 400 });
  }

  const agent = await loadPublicVoiceAgent(agentId);
  if (!agent || !agent.isActive || !agent.config.widget_enabled) {
    return Response.json({ error: "Голосовой виджет не найден или отключён." }, { status: 404 });
  }

  const embedOrigin = typeof body?.embedOrigin === "string" ? body.embedOrigin.trim() : null;
  const domainCheck = verifyVoiceRequestDomain({
    request,
    allowedDomains: agent.config.allowed_domains,
    embedOrigin,
  });
  if (!domainCheck.ok) {
    return Response.json({ error: domainCheck.error }, { status: domainCheck.status });
  }

  const visitorId = typeof body?.visitorId === "string" ? body.visitorId : "";
  const pageUrl = typeof body?.pageUrl === "string" ? body.pageUrl : null;

  const created = await createPublicVoiceSession({
    agent,
    visitorId,
    originHost: domainCheck.originHost,
    pageUrl,
  });

  if (!created.ok) {
    return Response.json({ error: created.error }, { status: created.status });
  }

  return Response.json(
    {
      sessionId: created.sessionId,
      sessionToken: created.sessionToken,
      expiresAt: created.expiresAt,
      widgetConfig: created.widgetConfig,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
