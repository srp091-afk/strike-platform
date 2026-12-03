import "server-only";

import type { NextRequest } from "next/server";

import {
  loadPublicVoiceAgent,
  verifyActiveVoiceSession,
  type ActiveVoiceSession,
  type LoadedVoiceAgent,
} from "@/lib/voice/pipeline";
import {
  extractBearerToken,
  verifyVoiceRequestDomain,
  verifyVoiceSessionToken,
  type VoiceSessionTokenPayload,
} from "@/lib/voice/security";

export type AuthorizedVoiceSession = {
  agent: LoadedVoiceAgent;
  session: ActiveVoiceSession;
  payload: VoiceSessionTokenPayload;
};

export async function authorizePublicVoiceSession(
  request: NextRequest,
  fallbackToken?: string | null,
): Promise<{ ok: true; context: AuthorizedVoiceSession } | { ok: false; response: Response }> {
  const rawToken = extractBearerToken(request) ?? (fallbackToken?.trim() || null);
  const verified = verifyVoiceSessionToken(rawToken);
  if (!verified.ok) {
    return { ok: false, response: Response.json({ error: verified.error }, { status: verified.status }) };
  }

  const agent = await loadPublicVoiceAgent(verified.payload.aid);
  if (!agent || !agent.isActive || !agent.config.widget_enabled) {
    return { ok: false, response: Response.json({ error: "Голосовой виджет недоступен." }, { status: 404 }) };
  }

  const domainCheck = verifyVoiceRequestDomain({
    request,
    allowedDomains: agent.config.allowed_domains,
    embedOrigin: verified.payload.org,
  });
  if (!domainCheck.ok) {
    return { ok: false, response: Response.json({ error: domainCheck.error }, { status: domainCheck.status }) };
  }

  const verifiedSession = await verifyActiveVoiceSession(verified.payload.sid, agent.id, {
    maxSessionSeconds: agent.config.max_session_seconds,
    agentName: agent.name,
    scPerMinute: agent.config.sc_per_minute,
  });

  if (!verifiedSession) {
    return { ok: false, response: Response.json({ error: "Голосовая сессия завершена или не найдена." }, { status: 401 }) };
  }

  if (verifiedSession.expired) {
    return {
      ok: false,
      response: Response.json({ error: "Достигнут лимит длительности голосовой сессии." }, { status: 403 }),
    };
  }

  return { ok: true, context: { agent, session: verifiedSession.session, payload: verified.payload } };
}
