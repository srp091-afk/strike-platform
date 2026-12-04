import type {
  VoiceBackchannelFrequency,
  VoiceBackchannelingConfig,
  VoiceSpeechPresetId,
  VoiceThinkingFillerMode,
  VoiceThinkingFillerStyle,
  VoiceThinkingFillersConfig,
} from "@/lib/voice/types";

export const THINKING_FILLER_DELAY_MS: Record<VoiceThinkingFillerMode, number> = {
  long: 1200,
  moderate: 800,
};

export const BACKCHANNEL_TIMING_MS: Record<VoiceBackchannelFrequency, { triggerMs: number; cooldownMs: number }> = {
  rare: { triggerMs: 5500, cooldownMs: 12000 },
  moderate: { triggerMs: 3500, cooldownMs: 8000 },
};

type ConcreteFillerStyle = Exclude<VoiceThinkingFillerStyle, "auto">;
type StyleBank = Record<ConcreteFillerStyle, readonly string[]>;

const FILLER_BANKS: Record<string, StyleBank> = {
  ru: {
    friendly: ["Секунду…", "Щас гляну…", "Ага, понял…", "Сейчас проверю…"],
    business: ["Минуту, уточню…", "Сейчас проверю…", "Понял вас…", "Одну секунду…"],
    calm: ["Секунду…", "Хорошо, сейчас посмотрю…", "Минутку…", "Понял, уточняю…"],
  },
  en: {
    friendly: ["One second…", "Let me check…", "Got it, one sec…", "Hang on…"],
    business: ["One moment, let me check…", "Understood, checking now…", "Just a moment…", "Let me verify that…"],
    calm: ["One moment…", "Sure, let me take a look…", "Just a second…", "Checking for you…"],
  },
  uk: {
    friendly: ["Секунду…", "Зараз гляну…", "Ага, зрозумів…", "Зараз перевірю…"],
    business: ["Хвилину, уточню…", "Зараз перевірю…", "Зрозумів вас…", "Одну секунду…"],
    calm: ["Секунду…", "Добре, зараз подивлюся…", "Хвилинку…"],
  },
  de: {
    friendly: ["Einen Moment…", "Ich schaue kurz nach…", "Alles klar, Sekunde…"],
    business: ["Einen Augenblick, ich prüfe das…", "Verstanden, ich schaue nach…", "Einen Moment bitte…"],
    calm: ["Einen Moment…", "Gern, ich schaue nach…", "Sekunde bitte…"],
  },
  es: {
    friendly: ["Un segundo…", "Ya mismo lo veo…", "Vale, déjame revisar…"],
    business: ["Un momento, lo verifico…", "Entendido, reviso ahora…", "Permítame un segundo…"],
    calm: ["Un momento…", "Claro, ahora lo miro…", "Un segundito…"],
  },
  fr: {
    friendly: ["Une seconde…", "Je regarde tout de suite…", "D’accord, un instant…"],
    business: ["Un instant, je vérifie…", "Bien compris, je regarde…", "Un moment s’il vous plaît…"],
    calm: ["Un instant…", "Très bien, je regarde…", "Une petite seconde…"],
  },
  tr: {
    friendly: ["Bir saniye…", "Hemen bakıyorum…", "Anladım, bir dakika…"],
    business: ["Bir dakika, kontrol ediyorum…", "Anlaşıldı, hemen bakıyorum…", "Bir saniye lütfen…"],
    calm: ["Bir saniye…", "Tabii, hemen bakıyorum…", "Birazdan söylüyorum…"],
  },
  ka: {
    friendly: ["ერთი წამი…", "ახლავე ვნახავ…", "გასაგებია, ერთ წამს…"],
    business: ["ერთი წუთი, გადავამოწმებ…", "გასაგებია, ახლავე ვნახავ…", "ერთი წამით…"],
    calm: ["ერთი წამით…", "კარგი, ახლავე ვნახავ…", "ახლავე…"],
  },
  kk: {
    friendly: ["Бір секунд…", "Қазір қарайын…", "Жарайды, түсіндім…"],
    business: ["Бір минут, нақтылайын…", "Қазір тексеремін…", "Түсіндім, бір секунд…"],
    calm: ["Бір секунд…", "Жақсы, қазір қараймын…", "Бір минут…"],
  },
};

const BACKCHANNEL_BANKS: Record<string, StyleBank> = {
  ru: {
    friendly: ["Ага…", "Угу…", "Да-да…"],
    business: ["Понял…", "Принял…", "Слушаю…"],
    calm: ["Да…", "Хорошо…", "Угу…"],
  },
  en: {
    friendly: ["Uh-huh…", "Yeah…", "Right…"],
    business: ["Understood…", "Got it…", "I hear you…"],
    calm: ["Yes…", "Sure…", "Mm-hmm…"],
  },
  uk: {
    friendly: ["Ага…", "Угу…", "Так-так…"],
    business: ["Зрозумів…", "Прийняв…", "Слухаю…"],
    calm: ["Так…", "Добре…", "Угу…"],
  },
  de: {
    friendly: ["Mhm…", "Ja, klar…", "Genau…"],
    business: ["Verstanden…", "Alles klar…", "Ich höre…"],
    calm: ["Ja…", "Gut…", "Mhm…"],
  },
  es: {
    friendly: ["Ajá…", "Sí, claro…", "Ya…"],
    business: ["Entendido…", "De acuerdo…", "Le escucho…"],
    calm: ["Sí…", "Bien…", "Ajá…"],
  },
  fr: {
    friendly: ["Oui…", "D’accord…", "Tout à fait…"],
    business: ["Compris…", "Très bien…", "Je vous écoute…"],
    calm: ["Oui…", "Bien sûr…", "Mhm…"],
  },
  tr: {
    friendly: ["Hı-hı…", "Evet…", "Aynen…"],
    business: ["Anladım…", "Tamam…", "Dinliyorum…"],
    calm: ["Evet…", "Güzel…", "Hı-hı…"],
  },
  ka: {
    friendly: ["ჰო…", "აჰა…", "კი-კი…"],
    business: ["გასაგებია…", "მიღებულია…", "გისმენთ…"],
    calm: ["დიახ…", "კარგი…", "ჰო…"],
  },
  kk: {
    friendly: ["Иә…", "Аха…", "Иә-иә…"],
    business: ["Түсіндім…", "Қабылдадым…", "Тыңдап тұрмын…"],
    calm: ["Иә…", "Жақсы…", "Аха…"],
  },
};

export function resolveEffectiveFillerStyle(
  style: VoiceThinkingFillerStyle,
  speechPreset: VoiceSpeechPresetId | null,
): ConcreteFillerStyle {
  if (style !== "auto") return style;
  if (speechPreset === "friendly" || speechPreset === "energetic") return "friendly";
  if (speechPreset === "calm") return "calm";
  return "business";
}

export function resolveFillerLanguage(configLanguage: string, lastUserText?: string): string {
  const normalized = configLanguage.trim().toLowerCase();
  if (normalized && normalized !== "auto") return normalized;
  const sample = (lastUserText ?? "").trim();
  if (sample && /[a-z]/i.test(sample) && !/[а-яёіїєґ]/i.test(sample)) {
    return "en";
  }
  return "ru";
}

export function resolveThinkingFillerPhrases(input: {
  fillers: VoiceThinkingFillersConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  lastUserText?: string;
}): string[] {
  if (input.fillers.custom_phrases.length > 0) {
    return input.fillers.custom_phrases;
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText);
  const bank = FILLER_BANKS[lang] ?? FILLER_BANKS.ru!;
  const style = resolveEffectiveFillerStyle(input.fillers.style, input.speechPreset);
  return [...bank[style]];
}

export function resolveBackchannelPhrases(input: {
  backchanneling: VoiceBackchannelingConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  lastUserText?: string;
}): string[] {
  if (input.backchanneling.custom_phrases.length > 0) {
    return input.backchanneling.custom_phrases;
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText);
  const bank = BACKCHANNEL_BANKS[lang] ?? BACKCHANNEL_BANKS.ru!;
  const style = resolveEffectiveFillerStyle(input.backchanneling.style, input.speechPreset);
  return [...bank[style]];
}

export function pickNextFillerPhrase(phrases: readonly string[], lastPhrase: string | null): string | null {
  if (phrases.length === 0) return null;
  if (phrases.length === 1) return phrases[0] ?? null;
  const candidates = phrases.filter((item) => item !== lastPhrase);
  const pool = candidates.length > 0 ? candidates : phrases;
  return pool[Math.floor(Math.random() * pool.length)] ?? pool[0] ?? null;
}

export function parseCustomFillerPhrases(raw: string): string[] {
  const phrases: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,;\n]+/)) {
    const trimmed = part.trim().slice(0, 80);
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    phrases.push(trimmed);
    if (phrases.length >= 10) break;
  }
  return phrases;
}
