import { connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { buildElevenLabsVoiceSettings } from "@/lib/voice/audio-engine";
import { authorizePublicVoiceSession } from "@/lib/voice/public-auth";
import {
  resolveElevenLabsWsTtsModel,
  type SttWsTokenPayload,
  type TtsWsTokenPayload,
} from "@/lib/voice/ws-stream-engine";

export const maxDuration = 20;

const RATE_MAX_REQUESTS = 60;
const OPENAI_REALTIME_STT_WS_URL = "wss://api.openai.com/v1/realtime?intent=transcription";

function clampInt(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export async function POST(request: NextRequest) {
  await connection();
  const reqStart = performance.now();

  if (isRateLimited("voice-public-ws-token", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const authStart = performance.now();
  const auth = await authorizePublicVoiceSession(request);
  const authMs = Math.round(performance.now() - authStart);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    channels?: unknown;
    languageCode?: unknown;
  } | null;

  const requestedChannels = Array.isArray(body?.channels)
    ? new Set(body.channels.filter((item): item is string => typeof item === "string"))
    : null;
  const wantStt = requestedChannels ? requestedChannels.has("stt") : true;
  const wantTts = requestedChannels ? requestedChannels.has("tts") : true;

  const { config } = auth.context.agent;
  const rawBodyLang = typeof body?.languageCode === "string" ? body.languageCode.trim().toLowerCase() : "";
  const rawConfigLang = config.language.trim().toLowerCase();
  const explicitLang = /^[a-z]{2}$/.test(rawBodyLang)
    ? rawBodyLang
    : rawConfigLang !== "auto" && /^[a-z]{2}$/.test(rawConfigLang)
      ? rawConfigLang
      : undefined;

  const oaKey = process.env.OPENAI_API_KEY?.trim();
  const elKey = process.env.ELEVENLABS_API_KEY?.trim();

  const mintSttToken = async (): Promise<SttWsTokenPayload | null> => {
    if (!wantStt || !oaKey) return null;
    try {
      const whisperLang = !config.multilingual && explicitLang ? explicitLang : undefined;
      const silenceMs = clampInt(config.silence_timeout_ms, 550, 2000);
      const response = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${oaKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expires_after: { anchor: "created_at", seconds: 300 },
          session: {
            type: "transcription",
            audio: {
              input: {
                format: { type: "audio/pcm", rate: 24_000 },
                noise_reduction: { type: "near_field" },
                transcription: {
                  model: "gpt-4o-mini-transcribe",
                  ...(whisperLang ? { language: whisperLang } : {}),
                },
                turn_detection: {
                  type: "server_vad",
                  threshold: 0.58,
                  prefix_padding_ms: 300,
                  silence_duration_ms: silenceMs,
                },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const data = (await response.json().catch(() => null)) as { value?: string; expires_at?: number } | null;
      if (!data?.value) return null;
      return {
        token: data.value,
        expiresAt: typeof data.expires_at === "number" ? data.expires_at : undefined,
        url: OPENAI_REALTIME_STT_WS_URL,
        sampleRate: 24_000,
      };
    } catch {
      return null;
    }
  };

  const mintTtsToken = async (): Promise<TtsWsTokenPayload | null> => {
    if (!wantTts || !elKey || config.voice_provider !== "elevenlabs") return null;
    try {
      const response = await fetch("https://api.elevenlabs.io/v1/single-use-token/tts_websocket", {
        method: "POST",
        headers: { "xi-api-key": elKey },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const data = (await response.json().catch(() => null)) as { token?: string } | null;
      if (!data?.token) return null;

      const modelId = resolveElevenLabsWsTtsModel(config.tts_model);
      const rawVoiceSettings = buildElevenLabsVoiceSettings(
        modelId,
        {
          stability: config.voice_stability,
          similarity: config.voice_similarity,
          style: config.voice_style,
          speechRate: config.speech_rate,
        },
        false,
      );
      const voiceSettings: Record<string, number | boolean> = {};
      for (const [key, val] of Object.entries(rawVoiceSettings)) {
        if (typeof val === "number" || typeof val === "boolean") {
          voiceSettings[key] = val;
        }
      }

      // Для мультиязычных агентов (language=auto или multilingual=true) не фиксируем language_code в URL WS:
      // eleven_flash_v2_5 сам переключает RU/EN на одном тёплом сокете без разрыва и без акцента.
      const pinnedTtsLang = !config.multilingual && rawConfigLang !== "auto" ? explicitLang ?? null : null;

      return {
        token: data.token,
        voiceId: config.voice_id,
        modelId,
        outputFormat: "pcm_24000",
        sampleRate: 24_000,
        voiceSettings,
        languageCode: pinnedTtsLang,
      };
    } catch {
      return null;
    }
  };

  const mintStart = performance.now();
  const [stt, tts] = await Promise.all([mintSttToken(), mintTtsToken()]);
  const mintMs = Math.round(performance.now() - mintStart);
  const totalMs = Math.round(performance.now() - reqStart);
  return Response.json(
    { stt, tts },
    {
      headers: {
        "Cache-Control": "no-store",
        "Server-Timing": `auth;dur=${authMs}, mint;dur=${mintMs}, total;dur=${totalMs}`,
      },
    },
  );
}
