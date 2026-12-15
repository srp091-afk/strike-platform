import "server-only";

import { z } from "zod";

import { DEFAULT_VOICE_AGENT_MODEL } from "@/lib/agent-models";
import { getOpenAI } from "@/lib/openai";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  buildDemoTranslationCacheKey,
  getDemoLanguageOption,
  isDemoContentAlreadyInLanguage,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";
import type { LoadedVoiceAgent } from "@/lib/voice/pipeline";

const MEMORY_CACHE_MAX_ENTRIES = 500;
const MEMORY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

type CachedTranslationEntry = {
  greetingText: string;
  suggestedQuestions: string[];
  cachedAt: number;
};

export type DemoGreetingTranslationResult = {
  lang: DemoLanguageCode;
  greetingText: string;
  suggestedQuestions: string[];
  cached: boolean;
  skipped: boolean;
};

const memoryCache = new Map<string, CachedTranslationEntry>();
const inFlightTranslations = new Map<string, Promise<DemoGreetingTranslationResult>>();

const translationResponseSchema = z.object({
  greetingText: z.string(),
  suggestedQuestions: z.array(z.string()).default([]),
});

function setBoundedMemoryCache(key: string, entry: CachedTranslationEntry) {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  } else if (memoryCache.size >= MEMORY_CACHE_MAX_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      memoryCache.delete(oldestKey);
    }
  }
  memoryCache.set(key, entry);
}

function sanitizeSpokenGreeting(text: string): string {
  return text
    .replace(/[*_`#•▪◦]/g, "")
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTranslatedQuestions(
  translated: readonly string[],
  originals: readonly string[],
): string[] {
  if (originals.length === 0) return [];
  return originals.map((orig, index) => {
    const candidate = typeof translated[index] === "string" ? translated[index]!.replace(/\s+/g, " ").trim() : "";
    return candidate || orig;
  });
}

async function readDbTranslation(cacheKey: string): Promise<CachedTranslationEntry | null> {
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("voice_demo_translations")
      .select("greeting_text, suggested_questions")
      .eq("cache_key", cacheKey)
      .maybeSingle();

    if (error || !data) return null;
    const greetingText = typeof data.greeting_text === "string" ? data.greeting_text : "";
    const suggestedQuestions = Array.isArray(data.suggested_questions)
      ? data.suggested_questions.filter((item): item is string => typeof item === "string")
      : [];
    return {
      greetingText,
      suggestedQuestions,
      cachedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

async function writeDbTranslation(input: {
  cacheKey: string;
  agentId: string;
  targetLang: DemoLanguageCode;
  sourceHash: string;
  greetingText: string;
  suggestedQuestions: string[];
}) {
  try {
    const admin = createSupabaseAdminClient();
    await admin.from("voice_demo_translations").upsert(
      {
        cache_key: input.cacheKey,
        agent_id: input.agentId,
        target_lang: input.targetLang,
        source_hash: input.sourceHash,
        greeting_text: input.greetingText,
        suggested_questions: input.suggestedQuestions,
      },
      { onConflict: "cache_key" },
    );
  } catch {
    // Безопасно игнорируем, если миграция ещё не применена или БД временно недоступна
  }
}

async function translateViaLlm(input: {
  greetingText: string;
  suggestedQuestions: string[];
  targetLang: DemoLanguageCode;
  brandName: string;
}): Promise<{ greetingText: string; suggestedQuestions: string[] }> {
  const option = getDemoLanguageOption(input.targetLang);

  const systemPrompt = `You translate a voice AI agent's welcome greeting and quick-reply chips into ${option.englishName} (${option.nativeName}, ISO code "${option.code}").

STRICT RULES:
1. "greetingText" will be spoken aloud by a Text-to-Speech (TTS) synthesizer:
   - Use natural, warm, conversational spoken phrasing in ${option.englishName}.
   - NO markdown, bullet lists, emojis, parentheses, brackets, or abbreviations with dots.
   - Write all numbers, prices, currencies, percentages, and ranges as full spoken words in ${option.englishName}.
   - Keep brand, company, and personal names natural (preserve brand name "${input.brandName}").
   - If the input greetingText is empty, return "".
2. "suggestedQuestions" are short clickable user prompt chips:
   - Translate each item concisely and naturally into ${option.englishName}.
   - Preserve the exact order and exact array length (${input.suggestedQuestions.length}).
3. Return strictly valid JSON with shape: {"greetingText": string, "suggestedQuestions": string[]}.`;

  const completion = await getOpenAI().chat.completions.create({
    model: DEFAULT_VOICE_AGENT_MODEL,
    temperature: 0.2,
    max_tokens: 450,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: JSON.stringify({
          greetingText: input.greetingText,
          suggestedQuestions: input.suggestedQuestions,
        }),
      },
    ],
  });

  const rawContent = completion.choices[0]?.message?.content?.trim() ?? "";
  if (!rawContent) {
    throw new Error("Empty translation response");
  }

  const parsedJson = JSON.parse(rawContent) as unknown;
  const validated = translationResponseSchema.parse(parsedJson);

  const translatedGreeting = input.greetingText.trim()
    ? sanitizeSpokenGreeting(validated.greetingText) || input.greetingText
    : "";
  const translatedQuestions = normalizeTranslatedQuestions(
    validated.suggestedQuestions,
    input.suggestedQuestions,
  );

  return {
    greetingText: translatedGreeting,
    suggestedQuestions: translatedQuestions,
  };
}

export async function translateDemoGreetingAndQuestions(input: {
  agent: LoadedVoiceAgent;
  targetLang: DemoLanguageCode;
}): Promise<DemoGreetingTranslationResult> {
  const greetingText = input.agent.config.greeting_text.trim();
  const suggestedQuestions = input.agent.config.demo.suggestedQuestions
    .map((q) => q.trim())
    .filter(Boolean);

  if (!greetingText && suggestedQuestions.length === 0) {
    return {
      lang: input.targetLang,
      greetingText: "",
      suggestedQuestions: [],
      cached: false,
      skipped: true,
    };
  }

  if (
    isDemoContentAlreadyInLanguage({
      greetingText,
      suggestedQuestions,
      targetLang: input.targetLang,
      agentLanguage: input.agent.config.language,
    })
  ) {
    return {
      lang: input.targetLang,
      greetingText,
      suggestedQuestions,
      cached: false,
      skipped: true,
    };
  }

  const { cacheKey, sourceHash } = buildDemoTranslationCacheKey({
    agentIdOrSlug: input.agent.id,
    greetingText,
    suggestedQuestions,
    targetLang: input.targetLang,
  });

  const now = Date.now();
  const memHit = memoryCache.get(cacheKey);
  if (memHit && now - memHit.cachedAt < MEMORY_CACHE_TTL_MS) {
    return {
      lang: input.targetLang,
      greetingText: memHit.greetingText,
      suggestedQuestions: memHit.suggestedQuestions,
      cached: true,
      skipped: false,
    };
  }
  if (memHit) {
    memoryCache.delete(cacheKey);
  }

  const existingPromise = inFlightTranslations.get(cacheKey);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async (): Promise<DemoGreetingTranslationResult> => {
    const dbHit = await readDbTranslation(cacheKey);
    if (dbHit) {
      const normalizedDbQuestions = normalizeTranslatedQuestions(dbHit.suggestedQuestions, suggestedQuestions);
      const entry: CachedTranslationEntry = {
        greetingText: greetingText ? dbHit.greetingText || greetingText : "",
        suggestedQuestions: normalizedDbQuestions,
        cachedAt: Date.now(),
      };
      setBoundedMemoryCache(cacheKey, entry);
      return {
        lang: input.targetLang,
        greetingText: entry.greetingText,
        suggestedQuestions: entry.suggestedQuestions,
        cached: true,
        skipped: false,
      };
    }

    try {
      const translated = await translateViaLlm({
        greetingText,
        suggestedQuestions,
        targetLang: input.targetLang,
        brandName: input.agent.config.demo.brandName || input.agent.name,
      });

      const entry: CachedTranslationEntry = {
        greetingText: translated.greetingText,
        suggestedQuestions: translated.suggestedQuestions,
        cachedAt: Date.now(),
      };
      setBoundedMemoryCache(cacheKey, entry);
      await writeDbTranslation({
        cacheKey,
        agentId: input.agent.id,
        targetLang: input.targetLang,
        sourceHash,
        greetingText: entry.greetingText,
        suggestedQuestions: entry.suggestedQuestions,
      });

      return {
        lang: input.targetLang,
        greetingText: entry.greetingText,
        suggestedQuestions: entry.suggestedQuestions,
        cached: false,
        skipped: false,
      };
    } catch (error) {
      console.error("[voice demo translate]", error instanceof Error ? error.message : error);
      return {
        lang: input.targetLang,
        greetingText,
        suggestedQuestions,
        cached: false,
        skipped: true,
      };
    }
  })();

  inFlightTranslations.set(cacheKey, run);
  try {
    return await run;
  } finally {
    if (inFlightTranslations.get(cacheKey) === run) {
      inFlightTranslations.delete(cacheKey);
    }
  }
}
