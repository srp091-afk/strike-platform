import { connection, type NextRequest } from "next/server";
import { z } from "zod";

import { DEFAULT_VOICE_AGENT_MODEL } from "@/lib/agent-models";
import { clientIp } from "@/lib/demo-rate-limit";
import { loadPublicTextAgentByDemoSlug } from "@/lib/demo/text-demo";
import { createSlidingWindowRateLimiter } from "@/lib/demo/text-demo-config";
import { getOpenAI } from "@/lib/openai";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  buildDemoTranslationCacheKey,
  getDemoLanguageOption,
  isDemoContentAlreadyInLanguage,
  parseDemoLangParam,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";

export const maxDuration = 20;

const translateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 40,
  windowMs: 60_000,
});

const MEMORY_CACHE_MAX = 400;
const MEMORY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

type TranslationEntry = {
  greeting: string;
  subtitle: string;
  suggestedQuestions: string[];
  cachedAt: number;
};

const memoryCache = new Map<string, TranslationEntry>();

const responseSchema = z.object({
  greeting: z.string().default(""),
  subtitle: z.string().default(""),
  suggestedQuestions: z.array(z.string()).default([]),
});

function setMemoryCache(key: string, entry: TranslationEntry) {
  if (memoryCache.has(key)) memoryCache.delete(key);
  else if (memoryCache.size >= MEMORY_CACHE_MAX) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, entry);
}

function normalizeList(translated: readonly string[], originals: readonly string[]): string[] {
  if (originals.length === 0) return [];
  return originals.map((orig, idx) => {
    const candidate = typeof translated[idx] === "string" ? translated[idx]!.replace(/\s+/g, " ").trim() : "";
    return candidate || orig;
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  await connection();

  const ipCheck = translateLimiter.check(`ip:${clientIp(request)}`);
  if (!ipCheck.allowed) {
    return Response.json(
      { error: "Too many requests." },
      { status: 429, headers: { "Retry-After": String(ipCheck.retryAfterSec) } },
    );
  }

  const { slug } = await params;
  const body = (await request.json().catch(() => null)) as { targetLang?: unknown } | null;
  const targetLang: DemoLanguageCode | null = parseDemoLangParam(body?.targetLang);

  if (!targetLang) {
    return Response.json({ error: "Valid targetLang is required." }, { status: 400 });
  }

  const availability = await loadPublicTextAgentByDemoSlug(slug);
  if (!availability.ok) {
    return Response.json(
      { error: availability.error, reason: availability.reason },
      { status: availability.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { agent, publicDemo } = availability;
  const greeting = publicDemo.greeting.trim();
  const subtitle = publicDemo.subtitle.trim();
  const suggestedQuestions = publicDemo.suggestedQuestions.map((q) => q.trim()).filter(Boolean);

  if (!greeting && !subtitle && suggestedQuestions.length === 0) {
    return Response.json(
      { greeting: "", subtitle: "", suggestedQuestions: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (
    isDemoContentAlreadyInLanguage({
      greetingText: [greeting, subtitle].filter(Boolean).join(" "),
      suggestedQuestions,
      targetLang,
    })
  ) {
    return Response.json(
      { greeting, subtitle, suggestedQuestions },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { cacheKey, sourceHash } = buildDemoTranslationCacheKey({
    agentIdOrSlug: `text:${agent.id}`,
    greetingText: `${greeting}\n--\n${subtitle}`,
    suggestedQuestions,
    targetLang,
  });

  const memHit = memoryCache.get(cacheKey);
  if (memHit && Date.now() - memHit.cachedAt < MEMORY_CACHE_TTL_MS) {
    return Response.json(
      {
        greeting: memHit.greeting,
        subtitle: memHit.subtitle,
        suggestedQuestions: memHit.suggestedQuestions,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const admin = createSupabaseAdminClient();
    const dbRes = await admin
      .from("voice_demo_translations")
      .select("greeting_text, suggested_questions")
      .eq("cache_key", cacheKey)
      .maybeSingle();

    if (!dbRes.error && dbRes.data) {
      const packed = typeof dbRes.data.greeting_text === "string" ? dbRes.data.greeting_text : "";
      const [dbGreeting = greeting, dbSubtitle = subtitle] = packed.split("\n|||\n");
      const dbQuestions = Array.isArray(dbRes.data.suggested_questions)
        ? normalizeList(
            dbRes.data.suggested_questions.filter((i): i is string => typeof i === "string"),
            suggestedQuestions,
          )
        : suggestedQuestions;
      const entry: TranslationEntry = {
        greeting: greeting ? dbGreeting.trim() || greeting : "",
        subtitle: subtitle ? dbSubtitle.trim() || subtitle : "",
        suggestedQuestions: dbQuestions,
        cachedAt: Date.now(),
      };
      setMemoryCache(cacheKey, entry);
      return Response.json(
        {
          greeting: entry.greeting,
          subtitle: entry.subtitle,
          suggestedQuestions: entry.suggestedQuestions,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  } catch {
    // DB cache is optional.
  }

  try {
    const option = getDemoLanguageOption(targetLang);
    const systemPrompt = `You translate a text AI chat demo's welcome message, short subtitle, and quick-start prompt chips into ${option.englishName} (${option.nativeName}, ISO code "${option.code}").
Rules:
- Keep brand/company names intact ("${publicDemo.displayName}").
- Preserve natural, warm conversational tone.
- Preserve exact array length and order for suggestedQuestions (${suggestedQuestions.length}).
- Return strictly valid JSON: {"greeting": string, "subtitle": string, "suggestedQuestions": string[]}.`;

    const completion = await getOpenAI().chat.completions.create({
      model: DEFAULT_VOICE_AGENT_MODEL,
      temperature: 0.2,
      max_tokens: 500,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: JSON.stringify({ greeting, subtitle, suggestedQuestions }),
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content?.trim() ?? "";
    const parsed = responseSchema.parse(JSON.parse(raw));
    const entry: TranslationEntry = {
      greeting: greeting ? parsed.greeting.trim() || greeting : "",
      subtitle: subtitle ? parsed.subtitle.trim() || subtitle : "",
      suggestedQuestions: normalizeList(parsed.suggestedQuestions, suggestedQuestions),
      cachedAt: Date.now(),
    };
    setMemoryCache(cacheKey, entry);

    try {
      const admin = createSupabaseAdminClient();
      await admin.from("voice_demo_translations").upsert(
        {
          cache_key: cacheKey,
          agent_id: agent.id,
          target_lang: targetLang,
          source_hash: sourceHash,
          greeting_text: `${entry.greeting}\n|||\n${entry.subtitle}`,
          suggested_questions: entry.suggestedQuestions,
        },
        { onConflict: "cache_key" },
      );
    } catch {
      // Optional cache persistence.
    }

    return Response.json(
      {
        greeting: entry.greeting,
        subtitle: entry.subtitle,
        suggestedQuestions: entry.suggestedQuestions,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[text demo translate]", error instanceof Error ? error.message : error);
    return Response.json(
      { greeting, subtitle, suggestedQuestions },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
