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

const AGENT_CACHE_TTL_MS = 60_000;
const SESSION_CACHE_TTL_MS = 45_000;
const MAX_AGENT_CACHE_ENTRIES = 200;
const MAX_SESSION_CACHE_ENTRIES = 500;

type CachedAgentEntry = {
  agent: LoadedVoiceAgent;
  cachedAt: number;
};

type CachedSessionEntry = {
  session: ActiveVoiceSession;
  agentId: string;
  isDemo: boolean;
  maxSessionSeconds: number;
  cachedAt: number;
};

const agentCache = new Map<string, CachedAgentEntry>();
const sessionAuthCache = new Map<string, CachedSessionEntry>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

/** Сбрасывает краткоживущий серверный кэш агента или сессии после закрытия/редактирования. */
export function invalidateVoiceAuthCache(target: { agentId?: string; sessionId?: string }) {
  if (target.sessionId) {
    sessionAuthCache.delete(target.sessionId);
  }
  if (target.agentId) {
    agentCache.delete(target.agentId);
    for (const [sid, entry] of sessionAuthCache.entries()) {
      if (entry.agentId === target.agentId) {
        sessionAuthCache.delete(sid);
      }
    }
  }
}

/** Прогревает кэш авторизации сразу при создании сессии, чтобы /ws-token и первый /chat не ходили в БД повторно. */
export function seedVoiceAuthCache(input: {
  agent: LoadedVoiceAgent;
  session: ActiveVoiceSession;
  isDemo: boolean;
  maxSessionSeconds: number;
}) {
  const now = Date.now();
  setBounded(agentCache, input.agent.id, { agent: input.agent, cachedAt: now }, MAX_AGENT_CACHE_ENTRIES);
  setBounded(
    sessionAuthCache,
    input.session.id,
    {
      session: input.session,
      agentId: input.agent.id,
      isDemo: input.isDemo,
      maxSessionSeconds: input.maxSessionSeconds,
      cachedAt: now,
    },
    MAX_SESSION_CACHE_ENTRIES,
  );
}

export async function authorizePublicVoiceSession(
  request: NextRequest,
  fallbackToken?: string | null,
  options?: { allowClosing?: boolean },
): Promise<{ ok: true; context: AuthorizedVoiceSession } | { ok: false; response: Response }> {
  const rawToken = extractBearerToken(request) ?? (fallbackToken?.trim() || null);
  const verified = verifyVoiceSessionToken(rawToken, { graceSeconds: options?.allowClosing ? 120 : 0 });
  if (!verified.ok) {
    return { ok: false, response: Response.json({ error: verified.error }, { status: verified.status }) };
  }

  const now = Date.now();
  const useCache = !options?.allowClosing;
  let agent: LoadedVoiceAgent | null = null;

  if (useCache) {
    const cachedAgent = agentCache.get(verified.payload.aid);
    if (cachedAgent && now - cachedAgent.cachedAt < AGENT_CACHE_TTL_MS) {
      agent = cachedAgent.agent;
    } else if (cachedAgent) {
      agentCache.delete(verified.payload.aid);
    }
  }

  if (!agent) {
    agent = await loadPublicVoiceAgent(verified.payload.aid);
    if (agent && useCache) {
      setBounded(agentCache, verified.payload.aid, { agent, cachedAt: now }, MAX_AGENT_CACHE_ENTRIES);
    }
  }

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

    if (useCache) {
      const cachedSession = sessionAuthCache.get(verified.payload.sid);
      if (
        cachedSession &&
        cachedSession.isDemo &&
        cachedSession.agentId === agent.id &&
        now - cachedSession.cachedAt < SESSION_CACHE_TTL_MS
      ) {
        const elapsedSec = Math.max(0, Math.round((now - Date.parse(cachedSession.session.startedAt)) / 1000));
        if (elapsedSec <= maxDemoSession + 10) {
          return { ok: true, context: { agent, session: cachedSession.session, payload: verified.payload } };
        }
        sessionAuthCache.delete(verified.payload.sid);
      }
    }

    const [availability, verifiedSession] = await Promise.all([
      options?.allowClosing ? Promise.resolve({ ok: true as const }) : evaluateDemoAvailability(agent),
      verifyActiveVoiceSession(verified.payload.sid, agent.id, {
        maxSessionSeconds: options?.allowClosing ? undefined : maxDemoSession,
        agentName: agent.name,
        scPerMinute: agent.config.sc_per_minute,
      }),
    ]);

    if (!availability.ok) {
      sessionAuthCache.delete(verified.payload.sid);
      return {
        ok: false,
        response: Response.json({ error: availability.error, reason: availability.reason }, { status: availability.status }),
      };
    }

    if (!verifiedSession) {
      sessionAuthCache.delete(verified.payload.sid);
      return { ok: false, response: Response.json({ error: "Голосовая сессия завершена или не найдена." }, { status: 401 }) };
    }

    if (verifiedSession.expired) {
      sessionAuthCache.delete(verified.payload.sid);
      return {
        ok: false,
        response: Response.json({ error: "Достигнут лимит длительности демо-сессии." }, { status: 403 }),
      };
    }

    if (useCache) {
      setBounded(
        sessionAuthCache,
        verified.payload.sid,
        {
          session: verifiedSession.session,
          agentId: agent.id,
          isDemo: true,
          maxSessionSeconds: maxDemoSession,
          cachedAt: now,
        },
        MAX_SESSION_CACHE_ENTRIES,
      );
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

  if (useCache) {
    const cachedSession = sessionAuthCache.get(verified.payload.sid);
    if (
      cachedSession &&
      !cachedSession.isDemo &&
      cachedSession.agentId === agent.id &&
      now - cachedSession.cachedAt < SESSION_CACHE_TTL_MS
    ) {
      const elapsedSec = Math.max(0, Math.round((now - Date.parse(cachedSession.session.startedAt)) / 1000));
      if (elapsedSec <= agent.config.max_session_seconds + 10) {
        return { ok: true, context: { agent, session: cachedSession.session, payload: verified.payload } };
      }
      sessionAuthCache.delete(verified.payload.sid);
    }
  }

  const verifiedSession = await verifyActiveVoiceSession(verified.payload.sid, agent.id, {
    maxSessionSeconds: options?.allowClosing ? undefined : agent.config.max_session_seconds,
    agentName: agent.name,
    scPerMinute: agent.config.sc_per_minute,
  });

  if (!verifiedSession) {
    sessionAuthCache.delete(verified.payload.sid);
    return { ok: false, response: Response.json({ error: "Голосовая сессия завершена или не найдена." }, { status: 401 }) };
  }

  if (verifiedSession.expired) {
    sessionAuthCache.delete(verified.payload.sid);
    return {
      ok: false,
      response: Response.json({ error: "Достигнут лимит длительности голосовой сессии." }, { status: 403 }),
    };
  }

  if (useCache) {
    setBounded(
      sessionAuthCache,
      verified.payload.sid,
      {
        session: verifiedSession.session,
        agentId: agent.id,
        isDemo: false,
        maxSessionSeconds: agent.config.max_session_seconds,
        cachedAt: now,
      },
      MAX_SESSION_CACHE_ENTRIES,
    );
  }

  return { ok: true, context: { agent, session: verifiedSession.session, payload: verified.payload } };
}
