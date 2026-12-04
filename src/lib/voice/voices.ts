import "server-only";

import { getOpenAI } from "@/lib/openai";
import {
  DEFAULT_VOICE_TTS_MODEL,
  normalizeVoiceTtsModel,
  type VoiceOption,
  type VoiceProvider,
  type VoiceStyleTag,
} from "@/lib/voice/types";

/** Расширенный каталог мультиязычных голосов ElevenLabs и OpenAI. Работает даже если ключ в env не задан. */
export const CURATED_ELEVENLABS_VOICES: VoiceOption[] = [
  {
    id: "ymDCYd8puC7gYjxIamPt",
    name: "Марина (Marina)",
    provider: "elevenlabs",
    gender: "female",
    accent: "Мягкий, тёплый и чистый",
    language: "RU (нативный)",
    style: "friendly",
    tags: ["русский", "разговорный", "поддержка", "продажи"],
    description: "Живой нативный русский женский голос — тёплый, естественный, без «роботизированной» подачи.",
    source: "catalog",
  },
  {
    id: "YjESejviApN7SHrbfnA2",
    name: "Настя (Nastya)",
    provider: "elevenlabs",
    gender: "female",
    accent: "Живой разговорный",
    language: "RU (нативный)",
    style: "conversational",
    tags: ["русский", "диалог", "живой", "молодёжный"],
    description: "Естественный молодёжный женский голос с живой разговорной интонацией на русском языке.",
    source: "catalog",
  },
  {
    id: "AB9XsbSA4eLG12t2myjN",
    name: "Лариса (Larisa)",
    provider: "elevenlabs",
    gender: "female",
    accent: "Уверенный, чёткий деловой",
    language: "RU (нативный)",
    style: "business",
    tags: ["русский", "b2b", "консультант", "чёткий"],
    description: "Собранный нативный русский женский голос для экспертных консультаций и B2B-звонков.",
    source: "catalog",
  },
  {
    id: "7G0NvIkWRnU0Dqjgz13p",
    name: "Катя (Kate)",
    provider: "elevenlabs",
    gender: "female",
    accent: "Спокойный, естественный",
    language: "RU (нативный)",
    style: "calm",
    tags: ["русский", "спокойный", "запись", "универсальный"],
    description: "Мягкий уравновешенный русский женский тембр для записи клиентов, медицины и сервиса.",
    source: "catalog",
  },
  {
    id: "gedzfqL7OGdPbwm0ynTP",
    name: "Надя (Nadia)",
    provider: "elevenlabs",
    gender: "female",
    accent: "Энергичный, ясный",
    language: "RU (нативный)",
    style: "energetic",
    tags: ["русский", "продажи", "квалификация", "бодрый"],
    description: "Динамичный и чёткий русский женский голос для активных продаж и вовлечения клиентов.",
    source: "catalog",
  },
  {
    id: "FZGeNF7bE3syeQOynDKC",
    name: "Виктория (Victoria)",
    provider: "elevenlabs",
    gender: "female",
    accent: "Выразительный, вовлекающий",
    language: "RU (нативный)",
    style: "conversational",
    tags: ["русский", "харизматичный", "онлайн-школы", "живой"],
    description: "Выразительный женский голос с богатой русской интонацией для презентаций и диалогов.",
    source: "catalog",
  },
  {
    id: "3EuKHIEZbSzrHGNmdYsx",
    name: "Николай (Nikolay)",
    provider: "elevenlabs",
    gender: "male",
    accent: "Уверенный, чистый деловой",
    language: "RU (нативный)",
    style: "business",
    tags: ["русский", "b2b", "консультант", "уверенный"],
    description: "Естественный нативный русский мужской голос — уверенный и разборчивый для деловых диалогов.",
    source: "catalog",
  },
  {
    id: "0BcDz9UPwL3MpsnTeUlO",
    name: "Денис (Denis)",
    provider: "elevenlabs",
    gender: "male",
    accent: "Приятный, дружелюбный",
    language: "RU (нативный)",
    style: "friendly",
    tags: ["русский", "дружелюбный", "сервис", "живой"],
    description: "Тёплый открытый русский мужской голос для дружелюбных консультаций и поддержки.",
    source: "catalog",
  },
  {
    id: "ogi2DyUAKJb7CEdqqvlU",
    name: "Станислав (Stanislav)",
    provider: "elevenlabs",
    gender: "male",
    accent: "Глубокий, тёплый, эмпатичный",
    language: "RU (нативный)",
    style: "calm",
    tags: ["русский", "спокойный", "доверие", "премиум"],
    description: "Бархатный спокойный русский мужской голос для доверительных и неторопливых разговоров.",
    source: "catalog",
  },
  {
    id: "kwajW3Xh5svCeKU5ky2S",
    name: "Дмитрий (Dmitry)",
    provider: "elevenlabs",
    gender: "male",
    accent: "Чёткий, бодрый, энергичный",
    language: "RU (нативный)",
    style: "energetic",
    tags: ["русский", "продажи", "авто", "динамичный"],
    description: "Бодрый энергичный русский мужской голос с хорошей дикцией для продаж и квалификации.",
    source: "catalog",
  },
  {
    id: "Vl27Cllkuw8BhyPqus2n",
    name: "Васко (Vasko)",
    provider: "elevenlabs",
    gender: "male",
    accent: "Глубокий, солидный",
    language: "RU (нативный)",
    style: "deep",
    tags: ["русский", "глубокий", "недвижимость", "солидный"],
    description: "Низкий солидный русский мужской тембр для премиальных продуктов и крупных сделок.",
    source: "catalog",
  },
  {
    id: "rQOBu7YxCDxGiFdTm28w",
    name: "Артём (Artem)",
    provider: "elevenlabs",
    gender: "male",
    accent: "Живой, современный",
    language: "RU (нативный)",
    style: "conversational",
    tags: ["русский", "диалог", "стартап", "современный"],
    description: "Современный разговорный русский мужской голос с живыми человеческими паузами и интонациями.",
    source: "catalog",
  },
  {
    id: "21m00Tcm4TlvDq8ikWAM",
    name: "Rachel",
    provider: "elevenlabs",
    gender: "female",
    accent: "Мягкий, уверенный",
    language: "RU / EN",
    style: "conversational",
    tags: ["консультации", "демо", "уверенный"],
    description: "Живой женский голос — используется в демо STRIKE, уверенно звучит на русском и английском.",
    source: "catalog",
  },
  {
    id: "EXAVITQu4vr4xnSDxMaL",
    name: "Sarah",
    provider: "elevenlabs",
    gender: "female",
    accent: "Тёплый, дружелюбный",
    language: "Мультиязычный",
    style: "friendly",
    tags: ["поддержка", "запись", "мягкий"],
    description: "Спокойный женский голос для консультаций, записи и поддержки клиентов.",
    source: "catalog",
  },
  {
    id: "FGY2WhTYpPnrIDTdsKH5",
    name: "Laura",
    provider: "elevenlabs",
    gender: "female",
    accent: "Энергичный, деловой",
    language: "Мультиязычный",
    style: "energetic",
    tags: ["продажи", "квалификация", "бодрый"],
    description: "Чёткая дикция и бодрая интонация для продаж и квалификации лидов.",
    source: "catalog",
  },
  {
    id: "Xb7hH8MSUJpSbSDYk0k2",
    name: "Alice",
    provider: "elevenlabs",
    gender: "female",
    accent: "Нейтральный, ясный",
    language: "Мультиязычный",
    style: "business",
    tags: ["деловой", "ровный", "презентация"],
    description: "Деловой женский голос с ровным темпом речи.",
    source: "catalog",
  },
  {
    id: "XrExE9yKIg1WjnnlVkGX",
    name: "Matilda",
    provider: "elevenlabs",
    gender: "female",
    accent: "Тёплый, харизматичный",
    language: "Мультиязычный",
    style: "friendly",
    tags: ["сервис", "клиенты", "живой"],
    description: "Дружелюбный выразительный женский тембр для общения с клиентами.",
    source: "catalog",
  },
  {
    id: "pFZP5JQG7iQjIQuC4Bku",
    name: "Lily",
    provider: "elevenlabs",
    gender: "female",
    accent: "Мягкий, бархатный",
    language: "Мультиязычный",
    style: "calm",
    tags: ["премиум", "спокойный", "консьерж"],
    description: "Спокойный бархатный женский голос для премиальных брендов и записи.",
    source: "catalog",
  },
  {
    id: "cgSgspJ2msm6clMCkdW9",
    name: "Jessica",
    provider: "elevenlabs",
    gender: "female",
    accent: "Лёгкий, разговорный",
    language: "Мультиязычный",
    style: "conversational",
    tags: ["диалог", "естественный", "молодёжный"],
    description: "Естественный разговорный женский голос для живых диалогов на сайте.",
    source: "catalog",
  },
  {
    id: "XB0fDUnXU5powFXDhCwa",
    name: "Charlotte",
    provider: "elevenlabs",
    gender: "female",
    accent: "Выразительный, уверенный",
    language: "Мультиязычный",
    style: "business",
    tags: ["b2b", "эксперт", "чёткий"],
    description: "Уверенный женский голос с аккуратной артикуляцией для экспертных консультаций.",
    source: "catalog",
  },
  {
    id: "AZnzlk1XvdvUeBnXmlld",
    name: "Domi",
    provider: "elevenlabs",
    gender: "female",
    accent: "Яркий, динамичный",
    language: "Мультиязычный",
    style: "energetic",
    tags: ["продажи", "акции", "динамичный"],
    description: "Энергичный женский голос для вовлечения посетителей и презентации офферов.",
    source: "catalog",
  },
  {
    id: "MF3mGyEYCl7XYWbV9V6O",
    name: "Elli",
    provider: "elevenlabs",
    gender: "female",
    accent: "Светлый, приветливый",
    language: "Мультиязычный",
    style: "friendly",
    tags: ["поддержка", "приветливый", "лёгкий"],
    description: "Доброжелательный лёгкий голос для первой линии поддержки и FAQ.",
    source: "catalog",
  },
  {
    id: "ErXwobaYiN019PkySvjV",
    name: "Antoni",
    provider: "elevenlabs",
    gender: "male",
    accent: "Спокойный, мужской",
    language: "Мультиязычный",
    style: "calm",
    tags: ["сервис", "эксперт", "уравновешенный"],
    description: "Сбалансированный мужской голос для сервисных и экспертных сценариев.",
    source: "catalog",
  },
  {
    id: "TxGEqnHWrfWFTfGW9XjX",
    name: "Josh",
    provider: "elevenlabs",
    gender: "male",
    accent: "Глубокий, уверенный",
    language: "Мультиязычный",
    style: "deep",
    tags: ["продажи", "презентация", "глубокий"],
    description: "Выразительный мужской голос для презентации продукта и продаж.",
    source: "catalog",
  },
  {
    id: "JBFqnCBsd6RMkjVDRZzb",
    name: "George",
    provider: "elevenlabs",
    gender: "male",
    accent: "Солидный, тёплый",
    language: "Мультиязычный",
    style: "business",
    tags: ["b2b", "премиум", "солидный"],
    description: "Размеренный мужской голос для B2B и премиального сегмента.",
    source: "catalog",
  },
  {
    id: "nPczCjzI2devNBz1zQrb",
    name: "Brian",
    provider: "elevenlabs",
    gender: "male",
    accent: "Бархатный, спокойный",
    language: "Мультиязычный",
    style: "deep",
    tags: ["доверие", "спокойный", "бархатный"],
    description: "Чистый, доверительный мужской тембр.",
    source: "catalog",
  },
  {
    id: "IKne3meq5aSn9XLyUdCD",
    name: "Charlie",
    provider: "elevenlabs",
    gender: "male",
    accent: "Живой, разговорный",
    language: "Мультиязычный",
    style: "conversational",
    tags: ["диалог", "дружелюбный", "быстрый"],
    description: "Естественный мужской голос с непринуждённой разговорной подачей.",
    source: "catalog",
  },
  {
    id: "N2lVS1w4EtoT3dr4eOWO",
    name: "Callum",
    provider: "elevenlabs",
    gender: "male",
    accent: "Фактурный, выразительный",
    language: "Мультиязычный",
    style: "deep",
    tags: ["характерный", "уверенный", "презентация"],
    description: "Выразительный мужской голос для запоминающейся подачи бренда.",
    source: "catalog",
  },
  {
    id: "TX3LPaxmHKxFdv7VOQHJ",
    name: "Liam",
    provider: "elevenlabs",
    gender: "male",
    accent: "Энергичный, современный",
    language: "Мультиязычный",
    style: "energetic",
    tags: ["стартап", "продажи", "молодой"],
    description: "Современный энергичный мужской голос для IT, SaaS и активных продаж.",
    source: "catalog",
  },
  {
    id: "onwK4e9ZLuTAKqWW03F9",
    name: "Daniel",
    provider: "elevenlabs",
    gender: "male",
    accent: "Деловой, чёткий",
    language: "Мультиязычный",
    style: "business",
    tags: ["деловой", "консультант", "чёткий"],
    description: "Собранный деловой мужской тембр для финансовой, юридической и B2B-тематики.",
    source: "catalog",
  },
  {
    id: "pNInz6obpgDQGcFmaJgB",
    name: "Adam",
    provider: "elevenlabs",
    gender: "male",
    accent: "Глубокий, дикторский",
    language: "Мультиязычный",
    style: "deep",
    tags: ["дикторский", "уверенный", "низкий"],
    description: "Насыщенный низкий мужской голос с высокой разборчивостью речи.",
    source: "catalog",
  },
  {
    id: "cjVigY5qzO86Huf0OWal",
    name: "Eric",
    provider: "elevenlabs",
    gender: "male",
    accent: "Тёплый, дружелюбный",
    language: "Мультиязычный",
    style: "friendly",
    tags: ["поддержка", "отзывчивый", "мягкий"],
    description: "Открытый дружелюбный мужской голос для заботливого клиентского сервиса.",
    source: "catalog",
  },
  {
    id: "bIHbv24MWmeRgasZH58o",
    name: "Will",
    provider: "elevenlabs",
    gender: "male",
    accent: "Мягкий, естественный",
    language: "Мультиязычный",
    style: "conversational",
    tags: ["диалог", "непринуждённый", "тёплый"],
    description: "Непринуждённый разговорный мужской тембр для комфортного общения.",
    source: "catalog",
  },
  {
    id: "SAz9YHcvj6GT2YYXdXww",
    name: "River",
    provider: "elevenlabs",
    gender: "neutral",
    accent: "Нейтральный, спокойный",
    language: "Мультиязычный",
    style: "calm",
    tags: ["нейтральный", "универсальный", "мягкий"],
    description: "Нейтральный универсальный голос с ровной и спокойной интонацией.",
    source: "catalog",
  },
];

export const CURATED_OPENAI_VOICES: VoiceOption[] = [
  {
    id: "alloy",
    name: "Alloy",
    provider: "openai",
    gender: "neutral",
    accent: "Универсальный",
    language: "Мультиязычный",
    style: "business",
    tags: ["универсальный", "openai"],
    description: "Сбалансированный нейтральный голос OpenAI.",
    source: "catalog",
  },
  {
    id: "ash",
    name: "Ash",
    provider: "openai",
    gender: "male",
    accent: "Чёткий, деловой",
    language: "Мультиязычный",
    style: "business",
    tags: ["деловой", "быстрый"],
    description: "Ясный голос OpenAI для быстрых диалогов.",
    source: "catalog",
  },
  {
    id: "coral",
    name: "Coral",
    provider: "openai",
    gender: "female",
    accent: "Дружелюбный",
    language: "Мультиязычный",
    style: "friendly",
    tags: ["тёплый", "поддержка"],
    description: "Тёплый женский голос OpenAI.",
    source: "catalog",
  },
  {
    id: "sage",
    name: "Sage",
    provider: "openai",
    gender: "female",
    accent: "Спокойный, экспертный",
    language: "Мультиязычный",
    style: "calm",
    tags: ["спокойный", "консультации"],
    description: "Спокойный голос OpenAI для консультаций.",
    source: "catalog",
  },
  {
    id: "verse",
    name: "Verse",
    provider: "openai",
    gender: "male",
    accent: "Выразительный",
    language: "Мультиязычный",
    style: "conversational",
    tags: ["живой", "диалог"],
    description: "Живой интонационный голос OpenAI.",
    source: "catalog",
  },
];

const SAFE_VOICE_ID = /^[A-Za-z0-9_-]{2,80}$/;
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
  const labels = remote.labels ?? {};
  const genderLabel = labels.gender?.toLowerCase();
  const gender: VoiceOption["gender"] =
    curated?.gender ??
    (genderLabel === "female" ? "female" : genderLabel === "male" ? "male" : "neutral");

  const combinedText = [labels.description, labels.use_case, labels.accent, remote.description]
    .filter(Boolean)
    .join(" ");

  const accentParts = [labels.accent, labels.descriptive, labels.description].filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  const accent = curated?.accent ?? (accentParts.slice(0, 2).join(", ") || "ElevenLabs");
  const language = curated?.language ?? (labels.language?.trim() || "Мультиязычный");
  const style = curated?.style ?? inferStyleFromLabels(combinedText);

  const remoteTags = [labels.use_case, labels.age, labels.accent, remote.category]
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  const tags = curated?.tags ?? [...new Set(remoteTags)].slice(0, 4);

  return {
    id,
    name: curated?.name ?? (typeof remote.name === "string" && remote.name.trim() ? remote.name.trim() : id),
    provider: "elevenlabs",
    gender,
    accent,
    language,
    style,
    tags,
    description:
      curated?.description ??
      (typeof remote.description === "string" && remote.description.trim()
        ? remote.description.trim()
        : labels.use_case || "Голос из вашего аккаунта ElevenLabs."),
    previewUrl: typeof remote.preview_url === "string" ? remote.preview_url : null,
    source: curated ? "catalog" : "account",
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
    const found = CURATED_OPENAI_VOICES.find((item) => item.id === voiceId);
    if (!found) return { ok: false, status: 404, error: "Голос OpenAI не найден." };
    return { ok: true, voice: found, verified: true };
  }

  const fromCurated = CURATED_ELEVENLABS_VOICES.find((item) => item.id === voiceId);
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

const ELEVENLABS_MODEL_FALLBACKS: Record<string, readonly string[]> = {
  eleven_v4_turbo: ["eleven_flash_v2_5", "eleven_v3_conversational", "eleven_v3", "eleven_multilingual_v2"],
  eleven_v4: ["eleven_v3", "eleven_flash_v2_5", "eleven_multilingual_v2"],
  eleven_v3_conversational: ["eleven_flash_v2_5", "eleven_v3", "eleven_multilingual_v2"],
  eleven_v3: ["eleven_flash_v2_5", "eleven_multilingual_v2"],
  eleven_flash_v2_5: ["eleven_multilingual_v2"],
  eleven_multilingual_v2: ["eleven_flash_v2_5"],
  eleven_turbo_v2_5: ["eleven_flash_v2_5", "eleven_multilingual_v2"],
};

function candidateElevenLabsModels(requestedModel: string, prioritizeFlash = false): string[] {
  const baseFallbacks = ELEVENLABS_MODEL_FALLBACKS[requestedModel] ?? [
    "eleven_flash_v2_5",
    "eleven_v3_conversational",
    "eleven_v3",
    "eleven_multilingual_v2",
  ];
  const ordered = prioritizeFlash
    ? [...new Set(["eleven_flash_v2_5", requestedModel, ...baseFallbacks])]
    : [...new Set([requestedModel, ...baseFallbacks])];
  const now = Date.now();
  const active = ordered.filter((modelId) => {
    const failedAt = unsupportedElevenLabsModels.get(modelId);
    if (!failedAt) return true;
    if (now - failedAt >= UNSUPPORTED_MODEL_TTL_MS) {
      unsupportedElevenLabsModels.delete(modelId);
      return true;
    }
    return false;
  });
  return active.length > 0 ? active : [ordered[ordered.length - 1] ?? DEFAULT_VOICE_TTS_MODEL];
}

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

function snapV3Stability(value: number): number {
  if (value < 0.25) return 0;
  if (value < 0.75) return 0.5;
  return 1;
}

function buildElevenLabsVoiceSettings(
  modelId: string,
  input: VoicePreviewInput & { filler?: boolean },
  minimal: boolean,
) {
  const isFiller = input.filler === true;
  const stability = isFiller ? Math.max(0.65, clamp(input.stability ?? 0.55, 0, 1)) : clamp(input.stability ?? 0.55, 0, 1);
  const similarity = isFiller ? clamp(input.similarity ?? 0.8, 0.65, 0.82) : clamp(input.similarity ?? 0.85, 0, 1);
  const style = isFiller ? 0 : clamp(input.style ?? 0.15, 0, 1);
  const speed = isFiller ? clamp(input.speechRate ?? 1.0, 0.92, 1.05) : clamp(input.speechRate ?? 1.0, 0.7, 1.2);
  const isV3Base = modelId === "eleven_v3";

  if (minimal) {
    return {
      stability: isV3Base ? snapV3Stability(stability) : stability,
    };
  }
  if (isV3Base) {
    return {
      stability: snapV3Stability(stability),
      similarity_boost: similarity,
      speed,
    };
  }
  return {
    stability,
    similarity_boost: similarity,
    style,
    speed,
    use_speaker_boost: true,
  };
}

/**
 * Потоковый синтез речи с минимальной задержкой первого байта (/stream для ElevenLabs),
 * переадресацией AbortSignal и fallback на быстрые модели без буферизации всего аудио.
 */
export async function synthesizeVoiceStream(
  input: VoicePreviewInput & { signal?: AbortSignal; lowLatency?: boolean; filler?: boolean },
): Promise<VoiceStreamResult> {
  const startedAt = performance.now();
  const voiceId = input.voiceId.trim();
  if (!SAFE_VOICE_ID.test(voiceId)) {
    return { ok: false, status: 400, error: "Некорректный идентификатор голоса." };
  }

  const limit = Math.min(600, Math.max(50, Math.round(input.maxChars ?? 600)));
  const text = input.text.trim().slice(0, limit);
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
  const candidates = candidateElevenLabsModels(requestedModel, Boolean(input.filler && input.lowLatency !== false));

  try {
    for (let index = 0; index < candidates.length; index += 1) {
      const modelId = candidates[index]!;
      const hasNext = index < candidates.length - 1;
      const isFiller = input.filler === true;
      const supportsLatencyParam =
        !isFiller &&
        (modelId === "eleven_flash_v2_5" || modelId === "eleven_multilingual_v2" || modelId === "eleven_turbo_v2_5");
      const params = new URLSearchParams({ output_format: isFiller ? "mp3_44100_128" : "mp3_44100_64" });
      if (supportsLatencyParam) {
        params.set("optimize_streaming_latency", "3");
      }

      for (const minimal of [false, true]) {
        if (input.signal?.aborted) {
          return { ok: false, status: 499, error: "Запрос отменён." };
        }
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
          /stability|voice_settings|style|speed|speaker_boost|optimize_streaming_latency/i.test(details)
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
