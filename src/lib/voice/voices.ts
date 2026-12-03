import "server-only";

import { getOpenAI } from "@/lib/openai";
import type { VoiceOption, VoiceProvider } from "@/lib/voice/types";

/** Базовый каталог мультиязычных голосов ElevenLabs и OpenAI. Работает даже если ключ в env не задан. */
export const CURATED_ELEVENLABS_VOICES: VoiceOption[] = [
  {
    id: "21m00Tcm4TlvDq8ikWAM",
    name: "Rachel",
    provider: "elevenlabs",
    gender: "female",
    accent: "Мягкий, уверенный",
    description: "Живой женский голос — используется в демо STRIKE, уверенно звучит на русском и английском.",
  },
  {
    id: "EXAVITQu4vr4xnSDxMaL",
    name: "Sarah",
    provider: "elevenlabs",
    gender: "female",
    accent: "Тёплый, дружелюбный",
    description: "Спокойный женский голос для консультаций, записи и поддержки клиентов.",
  },
  {
    id: "FGY2WhTYpPnrIDTdsKH5",
    name: "Laura",
    provider: "elevenlabs",
    gender: "female",
    accent: "Энергичный, деловой",
    description: "Чёткая дикция и бодрая интонация для продаж и квалификации лидов.",
  },
  {
    id: "Xb7hH8MSUJpSbSDYk0k2",
    name: "Alice",
    provider: "elevenlabs",
    gender: "female",
    accent: "Нейтральный, ясный",
    description: "Деловой женский голос с ровным темпом речи.",
  },
  {
    id: "ErXwobaYiN019PkySvjV",
    name: "Antoni",
    provider: "elevenlabs",
    gender: "male",
    accent: "Спокойный, мужской",
    description: "Сбалансированный мужской голос для сервисных и экспертных сценариев.",
  },
  {
    id: "TxGEqnHWrfWFTfGW9XjX",
    name: "Josh",
    provider: "elevenlabs",
    gender: "male",
    accent: "Глубокий, уверенный",
    description: "Выразительный мужской голос для презентации продукта и продаж.",
  },
  {
    id: "JBFqnCBsd6RMkjVDRZzb",
    name: "George",
    provider: "elevenlabs",
    gender: "male",
    accent: "Солидный, тёплый",
    description: "Размеренный мужской голос для B2B и премиального сегмента.",
  },
  {
    id: "nPczCjzI2devNBz1zQrb",
    name: "Brian",
    provider: "elevenlabs",
    gender: "male",
    accent: "Бархатный, спокойный",
    description: "Чистый, доверительный мужской тембр.",
  },
];

export const CURATED_OPENAI_VOICES: VoiceOption[] = [
  {
    id: "alloy",
    name: "Alloy",
    provider: "openai",
    gender: "neutral",
    accent: "Универсальный",
    description: "Сбалансированный нейтральный голос OpenAI.",
  },
  {
    id: "ash",
    name: "Ash",
    provider: "openai",
    gender: "male",
    accent: "Чёткий, деловой",
    description: "Ясный голос OpenAI для быстрых диалогов.",
  },
  {
    id: "coral",
    name: "Coral",
    provider: "openai",
    gender: "female",
    accent: "Дружелюбный",
    description: "Тёплый женский голос OpenAI.",
  },
  {
    id: "sage",
    name: "Sage",
    provider: "openai",
    gender: "female",
    accent: "Спокойный, экспертный",
    description: "Спокойный голос OpenAI для консультаций.",
  },
  {
    id: "verse",
    name: "Verse",
    provider: "openai",
    gender: "male",
    accent: "Выразительный",
    description: "Живой интонационный голос OpenAI.",
  },
];

const SAFE_VOICE_ID = /^[A-Za-z0-9_-]{2,80}$/;
const CACHE_TTL_MS = 10 * 60 * 1000;

let cachedElevenLabsVoices: { at: number; items: VoiceOption[] } | null = null;

/**
 * Возвращает список доступных голосов для выбора в редакторе.
 * Если ELEVENLABS_API_KEY задан, подтягивает кастомные/аккаунтные голоса и объединяет с базовым каталогом.
 * При отсутствии ключа или сбое сети безопасно возвращает локальный список.
 */
export async function listAvailableVoices(provider?: VoiceProvider): Promise<{
  voices: VoiceOption[];
  elevenlabsConfigured: boolean;
  openaiConfigured: boolean;
}> {
  const elevenlabsKey = process.env.ELEVENLABS_API_KEY?.trim() ?? "";
  const openaiKey = process.env.OPENAI_API_KEY?.trim() ?? "";

  let elevenlabsVoices = CURATED_ELEVENLABS_VOICES;
  if (elevenlabsKey) {
    elevenlabsVoices = await fetchElevenLabsVoicesWithFallback(elevenlabsKey);
  }

  const all = [...elevenlabsVoices, ...CURATED_OPENAI_VOICES];
  const voices = provider ? all.filter((voice) => voice.provider === provider) : all;

  return {
    voices,
    elevenlabsConfigured: Boolean(elevenlabsKey),
    openaiConfigured: Boolean(openaiKey),
  };
}

async function fetchElevenLabsVoicesWithFallback(apiKey: string): Promise<VoiceOption[]> {
  if (cachedElevenLabsVoices && Date.now() - cachedElevenLabsVoices.at < CACHE_TTL_MS) {
    return cachedElevenLabsVoices.items;
  }

  try {
    const response = await fetch("https://api.elevenlabs.io/v1/voices", {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) return CURATED_ELEVENLABS_VOICES;

    const payload = (await response.json().catch(() => null)) as {
      voices?: Array<{
        voice_id?: string;
        name?: string;
        preview_url?: string;
        labels?: Record<string, string>;
      }>;
    } | null;

    if (!Array.isArray(payload?.voices) || payload.voices.length === 0) {
      return CURATED_ELEVENLABS_VOICES;
    }

    const curatedById = new Map(CURATED_ELEVENLABS_VOICES.map((voice) => [voice.id, voice]));
    const merged: VoiceOption[] = [];
    const seen = new Set<string>();

    for (const remote of payload.voices) {
      const id = typeof remote.voice_id === "string" ? remote.voice_id.trim() : "";
      if (!id || !SAFE_VOICE_ID.test(id) || seen.has(id)) continue;
      seen.add(id);

      const curated = curatedById.get(id);
      const genderLabel = remote.labels?.gender?.toLowerCase();
      const gender: VoiceOption["gender"] =
        curated?.gender ?? (genderLabel === "female" ? "female" : genderLabel === "male" ? "male" : "neutral");

      merged.push({
        id,
        name: curated?.name ?? (typeof remote.name === "string" && remote.name.trim() ? remote.name.trim() : id),
        provider: "elevenlabs",
        gender,
        accent: curated?.accent ?? (remote.labels?.accent || remote.labels?.description || "ElevenLabs"),
        description: curated?.description ?? (remote.labels?.use_case || "Голос из вашего аккаунта ElevenLabs."),
        previewUrl: typeof remote.preview_url === "string" ? remote.preview_url : null,
      });
    }

    for (const curated of CURATED_ELEVENLABS_VOICES) {
      if (!seen.has(curated.id)) {
        merged.push(curated);
      }
    }

    cachedElevenLabsVoices = { at: Date.now(), items: merged };
    return merged;
  } catch {
    return CURATED_ELEVENLABS_VOICES;
  }
}

export type VoicePreviewInput = {
  provider: VoiceProvider;
  voiceId: string;
  text: string;
  ttsModel?: string;
  speechRate?: number;
  stability?: number;
  similarity?: number;
  style?: number;
  maxChars?: number;
};

export type VoicePreviewResult =
  | { ok: true; audio: ArrayBuffer; contentType: string }
  | { ok: false; status: number; error: string };

const OPENAI_VOICE_IDS = ["alloy", "ash", "coral", "sage", "verse"] as const;
type OpenAIVoiceId = (typeof OPENAI_VOICE_IDS)[number];

/**
 * Синтезирует короткую тестовую фразу на сервере без утечки ключей провайдеров на клиент.
 */
export async function synthesizeVoicePreview(input: VoicePreviewInput): Promise<VoicePreviewResult> {
  const voiceId = input.voiceId.trim();
  if (!SAFE_VOICE_ID.test(voiceId)) {
    return { ok: false, status: 400, error: "Некорректный идентификатор голоса." };
  }

  const limit = Math.min(600, Math.max(50, Math.round(input.maxChars ?? 300)));
  const text = input.text.trim().slice(0, limit);
  if (!text) {
    return { ok: false, status: 400, error: "Укажите текст для прослушивания." };
  }

  if (input.provider === "openai") {
    if (!process.env.OPENAI_API_KEY?.trim()) {
      return { ok: false, status: 503, error: "OPENAI_API_KEY не задан на сервере." };
    }
    try {
      const allowedVoice: OpenAIVoiceId = OPENAI_VOICE_IDS.includes(voiceId as OpenAIVoiceId)
        ? (voiceId as OpenAIVoiceId)
        : "alloy";
      const speech = await getOpenAI().audio.speech.create({
        model: "tts-1",
        voice: allowedVoice,
        input: text,
        speed: clamp(input.speechRate ?? 1, 0.7, 1.3),
        response_format: "mp3",
      });
      return { ok: true, audio: await speech.arrayBuffer(), contentType: "audio/mpeg" };
    } catch (error) {
      console.error("[voice preview openai]", error instanceof Error ? error.message : error);
      return { ok: false, status: 502, error: "Не удалось синтезировать превью через OpenAI." };
    }
  }

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "ELEVENLABS_API_KEY не задан на сервере — прослушивание недоступно.",
    };
  }

  try {
    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: input.ttsModel?.trim() || "eleven_turbo_v2_5",
        voice_settings: {
          stability: clamp(input.stability ?? 0.55, 0, 1),
          similarity_boost: clamp(input.similarity ?? 0.85, 0, 1),
          style: clamp(input.style ?? 0.15, 0, 1),
          speed: clamp(input.speechRate ?? 1.0, 0.7, 1.2),
          use_speaker_boost: true,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const details = (await response.text().catch(() => "")).slice(0, 240);
      console.error("[voice preview elevenlabs]", response.status, details);
      return { ok: false, status: 502, error: "Не удалось озвучить тестовую фразу." };
    }

    return { ok: true, audio: await response.arrayBuffer(), contentType: "audio/mpeg" };
  } catch (error) {
    console.error("[voice preview elevenlabs]", error instanceof Error ? error.message : error);
    return { ok: false, status: 502, error: "Ошибка соединения с голосовым сервисом." };
  }
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
