import "server-only";

import { getOpenAI } from "@/lib/openai";
import { buildElevenLabsVoiceSettings, selectElevenLabsCandidateModels } from "@/lib/voice/audio-engine";
import {
  CURATED_ELEVENLABS_VOICES,
  CURATED_OPENAI_VOICES,
  findCuratedVoiceById,
  SAFE_VOICE_ID,
} from "@/lib/voice/catalog";
import { normalizeTextForVoiceTts, resolvePronunciationDictionaryLocators } from "@/lib/voice/tts-normalizer";
import {
  DEFAULT_VOICE_TTS_MODEL,
  normalizeVoiceTtsModel,
  type VoiceOption,
  type VoiceProvider,
  type VoiceStyleTag,
} from "@/lib/voice/types";

export {
  buildElevenLabsVoiceSettings,
  CURATED_ELEVENLABS_VOICES,
  CURATED_OPENAI_VOICES,
  findCuratedVoiceById,
  SAFE_VOICE_ID,
  selectElevenLabsCandidateModels,
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const UNSUPPORTED_MODEL_TTL_MS = 30 * 60 * 1000;

let cachedElevenLabsVoices: { at: number; items: VoiceOption[] } | null = null;
const unsupportedElevenLabsModels = new Map<string, number>();

type RemoteElevenLabsVoice = {
  voice_id?: string;
  name?: string;
  preview_url?: string;
  category?: string;
  description?: string;
  labels?: Record<string, string>;
};

function inferStyleFromLabels(text: string): VoiceStyleTag {
  const lower = text.toLowerCase();
  if (/(conversational|chat|casual|natural|dialog)/.test(lower)) return "conversational";
  if (/(friendly|warm|kind|cheerful|pleasant)/.test(lower)) return "friendly";
  if (/(energetic|upbeat|excited|dynamic|bright)/.test(lower)) return "energetic";
  if (/(deep|rich|resonant|velvet|authoritative|narration)/.test(lower)) return "deep";
  if (/(calm|soft|gentle|soothing|relaxed|meditative)/.test(lower)) return "calm";
  return "business";
}

function mapRemoteElevenLabsVoice(
  remote: RemoteElevenLabsVoice,
  curatedById?: Map<string, VoiceOption>,
): VoiceOption | null {
  const id = typeof remote.voice_id === "string" ? remote.voice_id.trim() : "";
  if (!id || !SAFE_VOICE_ID.test(id)) return null;

  const curated = curatedById?.get(id);
  const hasCuratedMetadata = Boolean(curated && !curated.metadataPending);
  const labels = remote.labels ?? {};
  const genderLabel = labels.gender?.toLowerCase();
  const remoteGender: VoiceOption["gender"] | null =
    genderLabel === "female" ? "female" : genderLabel === "male" ? "male" : genderLabel === "neutral" ? "neutral" : null;
  const gender: VoiceOption["gender"] =
    (hasCuratedMetadata ? curated?.gender : remoteGender ?? curated?.gender) ?? "neutral";

  const combinedText = [labels.description, labels.use_case, labels.accent, remote.description]
    .filter(Boolean)
    .join(" ");

  const accentParts = [labels.accent, labels.descriptive, labels.description].filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  const remoteAccent = accentParts.slice(0, 2).join(", ");
  const accent = hasCuratedMetadata
    ? curated!.accent
    : remoteAccent || curated?.accent || "ElevenLabs";

  const remoteLanguage = labels.language?.trim();
  const language = hasCuratedMetadata
    ? curated!.language
    : remoteLanguage || curated?.language || "Мультиязычный";

  const remoteStyle = combinedText ? inferStyleFromLabels(combinedText) : undefined;
  const style = hasCuratedMetadata
    ? curated!.style
    : remoteStyle ?? curated?.style;

  const remoteTags = [labels.use_case, labels.age, labels.accent, remote.category]
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  const uniqueRemoteTags = [...new Set(remoteTags)].slice(0, 4);
  const tags = hasCuratedMetadata
    ? curated!.tags
    : uniqueRemoteTags.length > 0
      ? uniqueRemoteTags
      : curated?.tags ?? [];

  const remoteName = typeof remote.name === "string" ? remote.name.trim() : "";
  const remoteDescription = typeof remote.description === "string" ? remote.description.trim() : "";
  const resolvedName = hasCuratedMetadata
    ? curated!.name
    : remoteName || curated?.name || id;
  const resolvedDescription = hasCuratedMetadata
    ? curated!.description
    : remoteDescription || labels.use_case?.trim() || curated?.description || "Голос из вашего аккаунта ElevenLabs.";

  return {
    id,
    name: resolvedName,
    provider: "elevenlabs",
    gender,
    accent,
    language,
    style,
    tags,
    description: resolvedDescription,
    previewUrl: typeof remote.preview_url === "string" ? remote.preview_url : null,
    source: curated ? "catalog" : "account",
    ...(curated?.metadataPending && !remoteName && !remoteDescription ? { metadataPending: true } : {}),
  };
}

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
      voices?: RemoteElevenLabsVoice[];
    } | null;

    if (!Array.isArray(payload?.voices) || payload.voices.length === 0) {
      return CURATED_ELEVENLABS_VOICES;
    }

    const curatedById = new Map(CURATED_ELEVENLABS_VOICES.map((voice) => [voice.id, voice]));
    const merged: VoiceOption[] = [];
    const seen = new Set<string>();

    for (const remote of payload.voices) {
      const mapped = mapRemoteElevenLabsVoice(remote, curatedById);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      merged.push(mapped);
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

export type VoiceLookupResult =
  | { ok: true; voice: VoiceOption; verified: boolean }
  | { ok: false; status: number; error: string };

/** Проверяет Voice ID в каталоге или через ElevenLabs API, чтобы пользователь мог подключить любой голос из кабинета. */
export async function lookupVoiceById(
  voiceIdRaw: string,
  provider: VoiceProvider = "elevenlabs",
): Promise<VoiceLookupResult> {
  const voiceId = voiceIdRaw.trim();
  if (!SAFE_VOICE_ID.test(voiceId)) {
    return {
      ok: false,
      status: 400,
      error: "Некорректный формат Voice ID. Допустимы латинские буквы, цифры, «-» и «_».",
    };
  }

  if (provider === "openai") {
    const found = findCuratedVoiceById(voiceId, "openai");
    if (!found) return { ok: false, status: 404, error: "Голос OpenAI не найден." };
    return { ok: true, voice: found, verified: true };
  }

  const fromCurated = findCuratedVoiceById(voiceId, "elevenlabs");
  if (fromCurated) return { ok: true, voice: fromCurated, verified: true };

  const fromCache = cachedElevenLabsVoices?.items.find((item) => item.id === voiceId);
  if (fromCache) return { ok: true, voice: fromCache, verified: true };

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: true,
      verified: false,
      voice: {
        id: voiceId,
        name: `Голос ${voiceId.slice(0, 8)}`,
        provider: "elevenlabs",
        gender: "neutral",
        accent: "Свой Voice ID",
        language: "Мультиязычный",
        description: "Голос указан вручную по Voice ID.",
        source: "custom",
      },
    };
  }

  try {
    const response = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(voiceId)}`, {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: AbortSignal.timeout(6000),
    });

    if (response.status === 404) {
      return { ok: false, status: 404, error: "Голос с таким Voice ID не найден в ElevenLabs." };
    }
    if (!response.ok) {
      return { ok: false, status: 502, error: "Не удалось проверить Voice ID в ElevenLabs." };
    }

    const remote = (await response.json().catch(() => null)) as RemoteElevenLabsVoice | null;
    if (!remote) {
      return { ok: false, status: 502, error: "Не удалось прочитать данные голоса из ElevenLabs." };
    }

    const mapped = mapRemoteElevenLabsVoice({ ...remote, voice_id: remote.voice_id || voiceId });
    if (!mapped) {
      return { ok: false, status: 502, error: "Некорректные данные голоса из ElevenLabs." };
    }

    return { ok: true, voice: mapped, verified: true };
  } catch {
    return { ok: false, status: 502, error: "Ошибка соединения с ElevenLabs при проверке Voice ID." };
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

export type VoiceStreamResult =
  | { ok: true; stream: ReadableStream<Uint8Array>; contentType: string; modelUsed: string; ttsMs: number }
  | { ok: false; status: number; error: string };

const OPENAI_VOICE_IDS = ["alloy", "ash", "coral", "sage", "verse"] as const;
type OpenAIVoiceId = (typeof OPENAI_VOICE_IDS)[number];

function linkTtsAbortSignal(parent?: AbortSignal, timeoutMs = 9500) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener("abort", onParentAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => controller.abort(), timeoutMs);
  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    signal: controller.signal,
    clearTimer,
    cleanup: () => {
      clearTimer();
      if (parent) parent.removeEventListener("abort", onParentAbort);
    },
  };
}

/**
 * Потоковый синтез речи с минимальной задержкой первого байта (/stream для ElevenLabs),
 * переадресацией AbortSignal и fallback на быстрые модели без буферизации всего аудио.
 */
export async function synthesizeVoiceStream(
  input: VoicePreviewInput & {
    signal?: AbortSignal;
    lowLatency?: boolean;
    filler?: boolean;
    previousText?: string;
    languageCode?: string;
  },
): Promise<VoiceStreamResult> {
  const startedAt = performance.now();
  const voiceId = input.voiceId.trim();
  if (!SAFE_VOICE_ID.test(voiceId)) {
    return { ok: false, status: 400, error: "Некорректный идентификатор голоса." };
  }

  const limit = Math.min(600, Math.max(50, Math.round(input.maxChars ?? 600)));
  const rawText = input.text.trim().slice(0, limit);
  const text = input.filler === true ? rawText : normalizeTextForVoiceTts(rawText).slice(0, limit + 160);
  if (!text) {
    return { ok: false, status: 400, error: "Укажите текст для озвучивания." };
  }

  const { signal, clearTimer, cleanup } = linkTtsAbortSignal(input.signal, 9500);
  let returnedStream = false;

  if (input.provider === "openai") {
    if (!process.env.OPENAI_API_KEY?.trim()) {
      cleanup();
      return { ok: false, status: 503, error: "OPENAI_API_KEY не задан на сервере." };
    }
    try {
      const allowedVoice: OpenAIVoiceId = OPENAI_VOICE_IDS.includes(voiceId as OpenAIVoiceId)
        ? (voiceId as OpenAIVoiceId)
        : "alloy";
      const speech = await getOpenAI().audio.speech.create(
        {
          model: "tts-1",
          voice: allowedVoice,
          input: text,
          speed: clamp(input.speechRate ?? 1, 0.7, 1.3),
          response_format: "mp3",
        },
        { signal },
      );
      const stream =
        speech.body ??
        new ReadableStream<Uint8Array>({
          async start(controller) {
            try {
              const buf = new Uint8Array(await speech.arrayBuffer());
              controller.enqueue(buf);
            } finally {
              controller.close();
            }
          },
        });
      clearTimer();
      returnedStream = true;
      return {
        ok: true,
        stream,
        contentType: "audio/mpeg",
        modelUsed: "tts-1",
        ttsMs: Math.round(performance.now() - startedAt),
      };
    } catch (error) {
      cleanup();
      if (!input.signal?.aborted) {
        console.error("[voice stream openai]", error instanceof Error ? error.message : error);
      }
      return { ok: false, status: 502, error: "Не удалось озвучить фразу через OpenAI." };
    }
  }

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    cleanup();
    return {
      ok: false,
      status: 503,
      error: "ELEVENLABS_API_KEY не задан на сервере — озвучка недоступна.",
    };
  }

  const requestedModel = normalizeVoiceTtsModel(input.ttsModel || DEFAULT_VOICE_TTS_MODEL);
  const candidates = selectElevenLabsCandidateModels(
    requestedModel,
    input.lowLatency === true,
    unsupportedElevenLabsModels,
    UNSUPPORTED_MODEL_TTL_MS,
  );

  const safePreviousText = typeof input.previousText === "string" ? input.previousText.trim().slice(-280) : "";
  const rawLangCode = typeof input.languageCode === "string" ? input.languageCode.trim().toLowerCase() : "";
  const safeLanguageCode = rawLangCode && rawLangCode !== "auto" && /^[a-z]{2}$/.test(rawLangCode) ? rawLangCode : "";
  const pronunciationDictionaryLocators = resolvePronunciationDictionaryLocators(
    process.env.ELEVENLABS_PRONUNCIATION_DICTIONARY_ID,
    process.env.ELEVENLABS_PRONUNCIATION_DICTIONARY_VERSION_ID,
  );

  try {
    for (let index = 0; index < candidates.length; index += 1) {
      const modelId = candidates[index]!;
      const hasNext = index < candidates.length - 1;
      const isFiller = input.filler === true;
      const supportsLatencyParam =
        !isFiller &&
        (modelId === "eleven_flash_v2_5" || modelId === "eleven_multilingual_v2" || modelId === "eleven_turbo_v2_5");
      const params = new URLSearchParams({ output_format: "mp3_44100_128" });
      if (supportsLatencyParam) {
        params.set("optimize_streaming_latency", "2");
      }

      for (const minimal of [false, true]) {
        if (input.signal?.aborted) {
          return { ok: false, status: 499, error: "Запрос отменён." };
        }
        const supportsPreviousText =
          !isFiller && !minimal && Boolean(safePreviousText) && !modelId.startsWith("eleven_v3");
        const response = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?${params.toString()}`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Content-Type": "application/json",
              Accept: "audio/mpeg",
            },
            body: JSON.stringify({
              text,
              model_id: modelId,
              voice_settings: buildElevenLabsVoiceSettings(modelId, input, minimal),
              ...(!minimal ? { apply_text_normalization: "off" } : {}),
              ...(!minimal && pronunciationDictionaryLocators.length > 0
                ? { pronunciation_dictionary_locators: pronunciationDictionaryLocators }
                : {}),
              ...(!minimal && safeLanguageCode ? { language_code: safeLanguageCode } : {}),
              ...(supportsPreviousText ? { previous_text: safePreviousText } : {}),
            }),
            signal,
          },
        );

        if (response.ok && response.body) {
          clearTimer();
          returnedStream = true;
          return {
            ok: true,
            stream: response.body,
            contentType: "audio/mpeg",
            modelUsed: modelId,
            ttsMs: Math.round(performance.now() - startedAt),
          };
        }

        const details = (await response.text().catch(() => "")).slice(0, 280);
        const isModelError = /model|not_found|does not exist|unsupported|invalid_model|deprecated/i.test(details);

        if ((response.status === 404 || /voice_not_found|voice .* not found/i.test(details)) && !isModelError) {
          return { ok: false, status: 404, error: "Голос с таким Voice ID не найден в ElevenLabs." };
        }

        if (
          !minimal &&
          (response.status === 400 || response.status === 422) &&
          /stability|voice_settings|style|speed|speaker_boost|optimize_streaming_latency|previous_text|language_code/i.test(details)
        ) {
          continue;
        }

        if (hasNext && (response.status === 400 || response.status === 404 || response.status === 422) && isModelError) {
          unsupportedElevenLabsModels.set(modelId, Date.now());
          console.warn(`[voice stream elevenlabs] модель ${modelId} недоступна (${response.status}), fallback`);
          break;
        }

        console.error("[voice stream elevenlabs]", modelId, response.status, details);
        return { ok: false, status: 502, error: "Не удалось озвучить фразу." };
      }
    }

    return { ok: false, status: 502, error: "Не удалось озвучить фразу." };
  } catch (error) {
    if (!input.signal?.aborted) {
      console.error("[voice stream elevenlabs]", error instanceof Error ? error.message : error);
    }
    return { ok: false, status: 502, error: "Ошибка соединения с голосовым сервисом." };
  } finally {
    if (!returnedStream) cleanup();
  }
}

/**
 * Синтезирует короткую тестовую фразу на сервере без утечки ключей провайдеров на клиент.
 */
export async function synthesizeVoicePreview(input: VoicePreviewInput): Promise<VoicePreviewResult> {
  const limit = Math.min(600, Math.max(50, Math.round(input.maxChars ?? 300)));
  const streamed = await synthesizeVoiceStream({ ...input, maxChars: limit });
  if (!streamed.ok) return streamed;
  try {
    const audio = await new Response(streamed.stream).arrayBuffer();
    return { ok: true, audio, contentType: streamed.contentType };
  } catch (error) {
    console.error("[voice preview buffer]", error instanceof Error ? error.message : error);
    return { ok: false, status: 502, error: "Не удалось озвучить тестовую фразу." };
  }
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
