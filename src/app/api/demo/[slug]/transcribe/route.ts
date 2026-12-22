import { after, connection, type NextRequest } from "next/server";
import { toFile } from "openai";

import { clientIp } from "@/lib/demo-rate-limit";
import { loadPublicTextAgentByDemoSlug } from "@/lib/demo/text-demo";
import { createSlidingWindowRateLimiter } from "@/lib/demo/text-demo-config";
import {
  isWhisperHallucination,
  sanitizeFormattedDictation,
  validateDictationAudioMeta,
  VOICE_DICTATION_MIN_BYTES,
  VOICE_DICTATION_RATE_LIMIT_PER_MIN,
  VOICE_DICTATION_RATE_WINDOW_MS,
} from "@/lib/demo/voice-dictation";
import { getOpenAI } from "@/lib/openai";
import {
  assertCanSpendAgentReply,
  CreditsExhaustedError,
  readUsageTokens,
  spendAgentReply,
} from "@/lib/strike-credits";
import { parseDemoLangParam, type DemoLanguageCode } from "@/lib/voice/demo-i18n";

export const maxDuration = 45;

const STT_TIMEOUT_MS = 22_000;
const FORMAT_TIMEOUT_MS = 8_000;

const ipLimiter = createSlidingWindowRateLimiter({
  maxRequests: VOICE_DICTATION_RATE_LIMIT_PER_MIN,
  windowMs: VOICE_DICTATION_RATE_WINDOW_MS,
});

const sessionLimiter = createSlidingWindowRateLimiter({
  maxRequests: VOICE_DICTATION_RATE_LIMIT_PER_MIN,
  windowMs: VOICE_DICTATION_RATE_WINDOW_MS,
});

const FORMAT_SYSTEM_PROMPT = `You are a precision dictation editor for a chat input box.
Your ONLY job is to clean up a raw speech-to-text transcript so it reads clearly and naturally as a chat message.

RULES:
- Restore proper punctuation (periods, commas, question marks, exclamation marks) and sentence capitalization.
- Fix obvious spelling or ASR transcription mistakes while preserving the speaker's exact language and diacritics (e.g. Slovak á č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž, Russian Cyrillic, English, etc.).
- Remove filler sounds, hesitations, and accidental word repetitions (e.g. "эээ", "ммм", "ну типа", "uh", "um", repeated words).
- Format numbers, prices, dates, emails, and phone numbers cleanly.

STRICT PROHIBITIONS:
- NEVER answer the user's message or question.
- NEVER add new facts, greetings, or explanations.
- NEVER translate into another language.
- NEVER change the meaning or tone of address.
- Output ONLY the cleaned text — no surrounding quotes, no markdown fences, no commentary.`;

function localizedError(lang: DemoLanguageCode, key: "rate" | "credits" | "failed" | "disabled" | "invalid"): string {
  if (lang === "en") {
    if (key === "rate") return "Too many voice recordings. Please wait a minute and try again.";
    if (key === "credits") return "Voice input is temporarily unavailable.";
    if (key === "disabled") return "Voice input is disabled for this demo.";
    if (key === "invalid") return "Unsupported or empty audio recording.";
    return "Failed to recognize speech. Please try again.";
  }
  if (lang === "sk") {
    if (key === "rate") return "Príliš veľa hlasových nahrávok. Počkajte minútu a skúste to znova.";
    if (key === "credits") return "Hlasový vstup je dočasne nedostupný.";
    if (key === "disabled") return "Hlasový vstup je pre toto demo vypnutý.";
    if (key === "invalid") return "Nepodporovaná alebo prázdna zvuková nahrávka.";
    return "Nepodarilo sa rozpoznať reč. Skúste to znova.";
  }
  if (key === "rate") return "Слишком много голосовых записей. Подождите минуту и попробуйте снова.";
  if (key === "credits") return "Голосовой ввод временно недоступен.";
  if (key === "disabled") return "Голосовой ввод отключён для этого демо.";
  if (key === "invalid") return "Неподдерживаемая или пустая аудиозапись.";
  return "Не удалось распознать речь. Попробуйте ещё раз.";
}

function linkAbortSignal(parent: AbortSignal, timeoutMs: number) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (parent.aborted) controller.abort();
  else parent.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Публичный эндпоинт диктовки для текстовых демо (`/demo/[slug]`):
 * 1) STT через `gpt-4o-mini-transcribe` (fallback `whisper-1`) с автоопределением языка.
 * 2) AI-форматирование и корректура через `gpt-4o-mini` (с безопасным fallback на rawText).
 * 3) Строго изолирован от боевой CRM и истории диалогов.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  await connection();
  const { slug } = await params;

  const form = await request.formData().catch(() => null);
  const demoLang: DemoLanguageCode = parseDemoLangParam(form?.get("lang")) ?? "ru";

  const ip = clientIp(request);
  const ipCheck = ipLimiter.check(`ip:${ip}`);
  if (!ipCheck.allowed) {
    return Response.json(
      { error: localizedError(demoLang, "rate"), retryAfterSec: ipCheck.retryAfterSec },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(ipCheck.retryAfterSec),
        },
      },
    );
  }

  const rawSessionId = form?.get("sessionId");
  const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim().slice(0, 80) : "";
  if (sessionId) {
    const sessCheck = sessionLimiter.check(`sess:${slug.toLowerCase()}:${sessionId}`);
    if (!sessCheck.allowed) {
      return Response.json(
        { error: localizedError(demoLang, "rate"), retryAfterSec: sessCheck.retryAfterSec },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(sessCheck.retryAfterSec),
          },
        },
      );
    }
  }

  const availability = await loadPublicTextAgentByDemoSlug(slug);
  if (!availability.ok) {
    return Response.json(
      { error: availability.error, reason: availability.reason },
      { status: availability.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!availability.publicDemo.voiceInputEnabled) {
    return Response.json(
      { error: localizedError(demoLang, "disabled") },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const audio = form?.get("audio");
  if (!(audio instanceof Blob)) {
    return Response.json(
      { error: localizedError(demoLang, "invalid") },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const rawDuration = form?.get("durationMs");
  const durationMs =
    typeof rawDuration === "string" && rawDuration.trim() ? Number(rawDuration) : null;
  const fileName = audio instanceof File ? audio.name : null;
  const validation = validateDictationAudioMeta({
    sizeBytes: audio.size,
    durationMs,
    mimeType: audio.type,
    fileName,
  });

  if (!validation.ok) {
    if (validation.code === "too_short") {
      return Response.json(
        { text: "", rawText: "", formatted: false, tooShort: true },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const status =
      validation.code === "too_large"
        ? 413
        : validation.code === "unsupported_mime"
          ? 415
          : 400;
    return Response.json(
      { error: localizedError(demoLang, "invalid") },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (audio.size < VOICE_DICTATION_MIN_BYTES) {
    return Response.json(
      { text: "", rawText: "", formatted: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { agent } = availability;
  try {
    await assertCanSpendAgentReply(agent.userId);
  } catch (failure) {
    if (failure instanceof CreditsExhaustedError) {
      return Response.json(
        { error: localizedError(demoLang, "credits") },
        { status: 402, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      { error: localizedError(demoLang, "failed") },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  const openai = getOpenAI();
  const audioBuffer = Buffer.from(await audio.arrayBuffer());
  const sttLinked = linkAbortSignal(request.signal, STT_TIMEOUT_MS);

  let sttModelUsed = "gpt-4o-mini-transcribe";
  let rawText = "";
  let totalTokens = 0;

  try {
    const transcribeWith = async (model: "gpt-4o-mini-transcribe" | "whisper-1") => {
      const file = await toFile(audioBuffer, `dictation.${validation.extension}`, {
        type: validation.mime,
      });
      return openai.audio.transcriptions.create(
        {
          file,
          model,
          temperature: 0,
        },
        { signal: sttLinked.signal },
      );
    };

    let result: { text: string };
    try {
      result = await transcribeWith("gpt-4o-mini-transcribe");
    } catch (primaryErr) {
      if (sttLinked.signal.aborted) throw primaryErr;
      sttModelUsed = "whisper-1";
      result = await transcribeWith("whisper-1");
    }
    rawText = result.text.trim();
  } catch (error) {
    console.error("[text demo transcribe] stt", error instanceof Error ? error.message : error);
    return Response.json(
      { error: localizedError(demoLang, "failed") },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    sttLinked.cleanup();
  }

  if (isWhisperHallucination(rawText)) {
    return Response.json(
      { text: "", rawText: "", formatted: false, model: sttModelUsed },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // Шаг 2: AI-форматирование и корректура текста (безопасный fallback на rawText).
  let finalText = rawText;
  let formatted = false;

  const fmtLinked = linkAbortSignal(request.signal, FORMAT_TIMEOUT_MS);
  try {
    const completion = await openai.chat.completions.create(
      {
        model: "gpt-4o-mini",
        temperature: 0.1,
        max_tokens: Math.min(1200, Math.max(256, rawText.length * 2)),
        messages: [
          { role: "system", content: FORMAT_SYSTEM_PROMPT },
          { role: "user", content: rawText },
        ],
      },
      { signal: fmtLinked.signal },
    );
    totalTokens = readUsageTokens(completion.usage);
    const candidate = completion.choices[0]?.message?.content ?? "";
    const sanitized = sanitizeFormattedDictation(candidate, rawText);
    if (sanitized) {
      finalText = sanitized;
      formatted = true;
    }
  } catch (error) {
    console.warn("[text demo transcribe] format fallback", error instanceof Error ? error.message : error);
    finalText = rawText;
    formatted = false;
  } finally {
    fmtLinked.cleanup();
  }

  after(async () => {
    if (totalTokens > 0) {
      await spendAgentReply({ userId: agent.userId, totalTokens });
    }
  });

  return Response.json(
    {
      text: finalText,
      rawText,
      formatted,
      model: sttModelUsed,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
