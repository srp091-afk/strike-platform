import { after, connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { warmKnowledgePresence } from "@/lib/knowledge";
import { evaluateDemoAvailability, loadVoiceAgentByDemoSlug } from "@/lib/voice/demo";
import { parseDemoLangParam } from "@/lib/voice/demo-i18n";
import { dispatchVoiceSessionStarted } from "@/lib/voice/integrations-dispatch";
import { createPublicVoiceSession, loadPublicVoiceAgent } from "@/lib/voice/pipeline";
import { seedVoiceAuthCache } from "@/lib/voice/public-auth";
import { isPlatformHost, parseUrlHost, platformHosts, verifyVoiceRequestDomain } from "@/lib/voice/security";

export const maxDuration = 30;

const RATE_MAX_REQUESTS = 40;

export async function POST(request: NextRequest) {
  await connection();

  if (isRateLimited("voice-public-session", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as {
    agentId?: unknown;
    demoSlug?: unknown;
    visitorId?: unknown;
    embedOrigin?: unknown;
    pageUrl?: unknown;
    preferredLanguage?: unknown;
  } | null;

  const demoSlug = typeof body?.demoSlug === "string" ? body.demoSlug.trim() : "";
  const visitorId = typeof body?.visitorId === "string" ? body.visitorId : "";
  const pageUrl = typeof body?.pageUrl === "string" ? body.pageUrl : null;
  const preferredLanguage = parseDemoLangParam(body?.preferredLanguage);

  if (demoSlug) {
    const ownHosts = platformHosts(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
    const source = parseUrlHost(request.headers.get("origin") ?? request.headers.get("referer"));
    if (!source || !isPlatformHost(source, ownHosts)) {
      return Response.json({ error: "Демо доступно только на домене STRIKE." }, { status: 403 });
    }

    const demoAgent = await loadVoiceAgentByDemoSlug(demoSlug);
    const availability = await evaluateDemoAvailability(demoAgent);
    if (!availability.ok) {
      return Response.json(
        { error: availability.error, reason: availability.reason },
        { status: availability.status, headers: { "Cache-Control": "no-store" } },
      );
    }

    const created = await createPublicVoiceSession({
      agent: availability.agent,
      visitorId,
      originHost: "demo",
      pageUrl,
      source: "demo",
      demoSlug: availability.agent.config.demo.slug,
      maxSessionSecondsOverride: availability.effectiveMaxSessionSeconds,
      preferredLanguage,
    });

    if (!created.ok) {
      return Response.json({ error: created.error }, { status: created.status });
    }

    seedVoiceAuthCache({
      agent: availability.agent,
      session: {
        id: created.sessionId,
        agentId: availability.agent.id,
        userId: availability.agent.userId,
        source: "demo",
        originHost: "demo",
        pageUrl,
        startedAt: created.startedAt,
        turnsCount: 0,
        tokensUsed: 0,
        ttsCharsUsed: 0,
        scSpent: 0,
        transcript: [],
      },
      isDemo: true,
      maxSessionSeconds: created.widgetConfig.max_session_seconds,
    });
    warmKnowledgePresence(availability.agent.id);
    after(async () => {
      await dispatchVoiceSessionStarted({
        agentId: availability.agent.id,
        agentName: availability.agent.name,
        sessionId: created.sessionId,
        source: "demo",
        originHost: "demo",
        pageUrl,
        language: preferredLanguage ?? availability.agent.config.language,
        startedAt: created.startedAt,
        integrationsConfig: availability.agent.config.integrations,
      });
    });

    return Response.json(
      {
        sessionId: created.sessionId,
        sessionToken: created.sessionToken,
        expiresAt: created.expiresAt,
        maxSessionSeconds: created.widgetConfig.max_session_seconds,
        remainingTotalSeconds: availability.remainingTotalSeconds,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const agentId = typeof body?.agentId === "string" ? body.agentId.trim() : "";
  if (!agentId) {
    return Response.json({ error: "Не указан agentId или demoSlug." }, { status: 400 });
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

  const created = await createPublicVoiceSession({
    agent,
    visitorId,
    originHost: domainCheck.originHost,
    pageUrl,
  });

  if (!created.ok) {
    return Response.json({ error: created.error }, { status: created.status });
  }

  seedVoiceAuthCache({
    agent,
    session: {
      id: created.sessionId,
      agentId: agent.id,
      userId: agent.userId,
      source: "widget",
      originHost: domainCheck.originHost,
      pageUrl,
      startedAt: created.startedAt,
      turnsCount: 0,
      tokensUsed: 0,
      ttsCharsUsed: 0,
      scSpent: 0,
      transcript: [],
    },
    isDemo: false,
    maxSessionSeconds: created.widgetConfig.max_session_seconds,
  });
  warmKnowledgePresence(agent.id);
  after(async () => {
    await dispatchVoiceSessionStarted({
      agentId: agent.id,
      agentName: agent.name,
      sessionId: created.sessionId,
      source: "widget",
      originHost: domainCheck.originHost,
      pageUrl,
      language: agent.config.language,
      startedAt: created.startedAt,
      integrationsConfig: agent.config.integrations,
    });
  });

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
