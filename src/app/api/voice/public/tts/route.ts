import { after, connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { stripUrlsForVoiceSpeech } from "@/lib/voice/action-cards";
import { appendVoiceTranscriptEntries } from "@/lib/voice/pipeline";
import { authorizePublicVoiceSession } from "@/lib/voice/public-auth";
import { synthesizeVoiceStream } from "@/lib/voice/voices";

export const maxDuration = 30;

const MAX_TEXT_CHARS = 600;
const RATE_MAX_REQUESTS = 160;

export async function POST(request: NextRequest) {
  await connection();
  const reqStart = performance.now();

  if (isRateLimited("voice-public-tts", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const authStart = performance.now();
  const auth = await authorizePublicVoiceSession(request);
  const authMs = Math.round(performance.now() - authStart);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    text?: unknown;
    filler?: unknown;
    previousText?: unknown;
    languageCode?: unknown;
  } | null;
  const isFiller = body?.filler === true;
  const maxChars = isFiller ? 100 : MAX_TEXT_CHARS;
  const rawText = typeof body?.text === "string" ? body.text.trim() : "";
  const text = stripUrlsForVoiceSpeech(rawText).slice(0, maxChars);
  if (!text) {
    return Response.json({ error: "Нужен непустой text." }, { status: 400 });
  }
  const previousText =
    !isFiller && typeof body?.previousText === "string" && body.previousText.trim()
      ? body.previousText.trim().slice(-280)
      : undefined;

  const { agent, session } = auth.context;
  const { config } = agent;
  const rawBodyLang = typeof body?.languageCode === "string" ? body.languageCode.trim().toLowerCase() : "";
  const rawConfigLang = config.language.trim().toLowerCase();
  const languageCode = /^[a-z]{2}$/.test(rawBodyLang)
    ? rawBodyLang
    : rawConfigLang !== "auto" && /^[a-z]{2}$/.test(rawConfigLang)
      ? rawConfigLang
      : undefined;

  const result = await synthesizeVoiceStream({
    provider: config.voice_provider,
    voiceId: config.voice_id,
    text,
    ttsModel: config.tts_model,
    speechRate: config.speech_rate,
    stability: config.voice_stability,
    similarity: config.voice_similarity,
    style: config.voice_style,
    maxChars,
    signal: request.signal,
    filler: isFiller,
    lowLatency: false,
    previousText,
    languageCode,
  });

  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  if (!isFiller) {
    after(async () => {
      await appendVoiceTranscriptEntries({
        sessionId: session.id,
        entries: [],
        ttsCharsIncrement: text.length,
      });
    });
  }

  const totalMs = Math.round(performance.now() - reqStart);
  return new Response(result.stream, {
    headers: {
      "Content-Type": result.contentType,
      "Cache-Control": "no-store",
      "X-Voice-TTS-Model": result.modelUsed,
      "Server-Timing": `auth;dur=${authMs}, tts;dur=${result.ttsMs}, total;dur=${totalMs}`,
    },
  });
}
