import { connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { evaluateDemoAvailability, loadVoiceAgentByDemoSlug } from "@/lib/voice/demo";
import { parseDemoLangParam } from "@/lib/voice/demo-i18n";
import { translateDemoGreetingAndQuestions } from "@/lib/voice/demo-translation";
import { isPlatformHost, parseUrlHost, platformHosts } from "@/lib/voice/security";

export const maxDuration = 20;

const RATE_MAX_REQUESTS = 60;

export async function POST(request: NextRequest) {
  await connection();

  if (isRateLimited("voice-demo-translate", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Too many requests." }, { status: 429 });
  }

  const ownHosts = platformHosts(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
  const source = parseUrlHost(request.headers.get("origin") ?? request.headers.get("referer"));
  if (source && !isPlatformHost(source, ownHosts)) {
    return Response.json({ error: "Demo translation is only available on the STRIKE domain." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    slug?: unknown;
    targetLang?: unknown;
  } | null;

  const slug = typeof body?.slug === "string" ? body.slug.trim() : "";
  const targetLang = parseDemoLangParam(body?.targetLang);

  if (!slug || !targetLang) {
    return Response.json({ error: "Valid slug and targetLang are required." }, { status: 400 });
  }

  const agent = await loadVoiceAgentByDemoSlug(slug);
  const availability = await evaluateDemoAvailability(agent);
  if (!availability.ok) {
    return Response.json(
      { error: availability.error, reason: availability.reason },
      { status: availability.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = await translateDemoGreetingAndQuestions({
    agent: availability.agent,
    targetLang,
  });

  return Response.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
