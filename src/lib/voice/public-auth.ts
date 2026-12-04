import "server-only";

import type { NextRequest } from "next/server";

import { evaluateDemoAvailability } from "@/lib/voice/demo";
import {
  loadPublicVoiceAgent,
  verifyActiveVoiceSession,
  type ActiveVoiceSession,
  type LoadedVoiceAgent,
} from "@/lib/voice/pipeline";
import {
  extractBearerToken,
  isPlatformHost,
  parseUrlHost,
  platformHosts,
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
  options?: { allowClosing?: boolean },
): Promise<{ ok: true; context: AuthorizedVoiceSession } | { ok: false; response: Response }> {
  const rawToken = extractBearerToken(request) ?? (fallbackToken?.trim() || null);
  const verified = verifyVoiceSessionToken(rawToken);
  if (!verified.ok) {
    return { ok: false, response: Response.json({ error: verified.error }, { status: verified.status }) };
  }

  const agent = await loadPublicVoiceAgent(verified.payload.aid);
  const isDemo = verified.payload.src === "demo";

  if (isDemo) {
    if (!agent || !agent.isActive || !agent.config.demo.enabled) {
      return { ok: false, response: Response.json({ error: "Публичное демо отключено или не найдено." }, { status: 404 }) };
    }
    if (!verified.payload.dslug || agent.config.demo.slug !== verified.payload.dslug) {
      return {
        ok: false,
        response: Response.json({ error: "Демо-ссылка была обновлена владельцем." }, { status: 403 }),
      };
    }

    const ownHosts = platformHosts(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
    const requestSource = parseUrlHost(request.headers.get("origin") ?? request.headers.get("referer"));
    if (requestSource && !isPlatformHost(requestSource, ownHosts)) {
      return { ok: false, response: Response.json({ error: "Демо доступно только на домене STRIKE." }, { status: 403 }) };
    }

    const maxDemoSession = Math.min(
      agent.config.max_session_seconds,
      verified.payload.max ?? agent.config.max_session_seconds,
    );

    const [availability, verifiedSession] = await Promise.all([
      options?.allowClosing ? Promise.resolve({ ok: true as const }) : evaluateDemoAvailability(agent),
      verifyActiveVoiceSession(verified.payload.sid, agent.id, {
        maxSessionSeconds: options?.allowClosing ? undefined : maxDemoSession,
        agentName: agent.name,
        scPerMinute: agent.config.sc_per_minute,
      }),
    ]);

    if (!availability.ok) {
      return {
        ok: false,
        response: Response.json({ error: availability.error, reason: availability.reason }, { status: availability.status }),
      };
    }

    if (!verifiedSession) {
      return { ok: false, response: Response.json({ error: "Голосовая сессия завершена или не найдена." }, { status: 401 }) };
    }

    if (verifiedSession.expired) {
      return {
        ok: false,
        response: Response.json({ error: "Достигнут лимит длительности демо-сессии." }, { status: 403 }),
      };
    }

    return { ok: true, context: { agent, session: verifiedSession.session, payload: verified.payload } };
  }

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
