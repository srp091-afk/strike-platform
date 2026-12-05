import type {
  VoiceBackchannelFrequency,
  VoiceBackchannelingConfig,
  VoiceSilenceReengageConfig,
  VoiceSpeechPresetId,
  VoiceThinkingFillerMode,
  VoiceThinkingFillerStyle,
  VoiceThinkingFillersConfig,
} from "@/lib/voice/types";

export const THINKING_FILLER_DELAY_MS: Record<VoiceThinkingFillerMode, number> = {
  long: 5500,
  moderate: 3800,
};

export const THINKING_FILLER_MIN_CHAT_WAIT_MS: Record<VoiceThinkingFillerMode, number> = {
  long: 4500,
  moderate: 3000,
};

/**
 * Рассчитывает задержку до запуска фразы раздумья с учётом уже потраченного времени STT,
 * чтобы филлер появлялся только при реальной долгой паузе ответа, а не за 0.5–1 с до него.
 */
export function computeThinkingFillerWaitMs(mode: VoiceThinkingFillerMode, sttMs = 0): number {
  const safeStt = Number.isFinite(sttMs) ? Math.max(0, Math.min(1200, Math.round(sttMs))) : 0;
  return Math.max(THINKING_FILLER_MIN_CHAT_WAIT_MS[mode], THINKING_FILLER_DELAY_MS[mode] - safeStt);
}

const PHATIC_TOKEN =
  "(?:привет(?:ик)?|здравствуйте|здрасьте|добрый\\s+(?:день|вечер|утро)|алло|да|нет|ага|угу|понятно|ясно|хорошо|ладно|окей|ок|спасибо|благодарю|пока|до\\s+свидания|до\\s+связи|всего\\s+доброго|hi|hello|hey|yes|no|yeah|ok|okay|sure|thanks|thank\\s+you|bye|goodbye)";

const PHATIC_UTTERANCE_RE = new RegExp(`^${PHATIC_TOKEN}(?:[,\\s]+${PHATIC_TOKEN})*[.!?,…\\s]*$`, "i");

/**
 * Отсеивает короткие фатические реплики, приветствия и прощания, где фраза раздумья звучит нелепо.
 */
export function shouldAllowThinkingFillerForUtterance(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (PHATIC_UTTERANCE_RE.test(clean)) return false;

  const words = clean.split(/\s+/).filter(Boolean);
  if (
    words.length <= 2 &&
    clean.length < 14 &&
    !clean.includes("?") &&
    !/(?:цен|стои|скольк|тариф|срок|адрес|график|запис|price|cost|how\s+much)/i.test(clean)
  ) {
    return false;
  }

  return true;
}

export const BACKCHANNEL_TIMING_MS: Record<VoiceBackchannelFrequency, { triggerMs: number; cooldownMs: number }> = {
  rare: { triggerMs: 4500, cooldownMs: 11000 },
  moderate: { triggerMs: 3000, cooldownMs: 7000 },
};

type ConcreteFillerStyle = Exclude<VoiceThinkingFillerStyle, "auto">;
type StyleBank = Record<ConcreteFillerStyle, readonly string[]>;

const FILLER_BANKS: Record<string, StyleBank> = {
  ru: {
    friendly: [
      "Одну секунду, сейчас гляну.",
      "Сейчас посмотрю, секунду.",
      "Минутку, сейчас проверю.",
      "Так, сейчас посмотрю.",
    ],
    business: [
      "Одну секунду, сейчас уточню.",
      "Сейчас проверю, минуту.",
      "Минуту, сейчас посмотрю.",
      "Одну секунду, проверю.",
    ],
    calm: [
      "Одну секунду, посмотрю.",
      "Минутку, сейчас посмотрю.",
      "Сейчас уточню, секунду.",
      "Одну секунду, уточню.",
    ],
  },
  en: {
    friendly: ["One second…", "Let me check…", "Just a sec…", "Hang on…"],
    business: ["One moment, let me check…", "Checking now…", "Just a moment…", "Let me verify that…"],
    calm: ["One moment…", "Let me take a look…", "Just a second…", "Checking for you…"],
  },
  uk: {
    friendly: ["Секунду…", "Зараз гляну…", "Хвилинку, подивлюся…", "Зараз перевірю…"],
    business: ["Хвилину, уточню…", "Зараз перевірю…", "Одну секунду…", "Зараз уточню…"],
    calm: ["Секунду…", "Зараз подивлюся…", "Хвилинку…"],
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
    friendly: ["Ага, слушаю.", "Да, понятно.", "Да-да, слушаю.", "Да, слушаю."],
    business: ["Да, слушаю.", "Слушаю вас.", "Да, понятно.", "Да, хорошо."],
    calm: ["Да, хорошо.", "Слушаю вас.", "Да, слушаю.", "Да, понятно."],
  },
  en: {
    friendly: ["Sure, listening.", "Got it, go ahead.", "Right, I hear you."],
    business: ["Understood, listening.", "Yes, go ahead.", "I hear you."],
    calm: ["Yes, go ahead.", "Sure, listening.", "Okay, I hear you."],
  },
  uk: {
    friendly: ["Ага, слухаю.", "Так, зрозуміло.", "Так-так, слухаю.", "Так, звісно."],
    business: ["Так, слухаю.", "Добре, слухаю.", "Так, зрозуміло.", "Слухаю вас."],
    calm: ["Так, добре.", "Слухаю вас.", "Добре, слухаю.", "Так, зрозуміло."],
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

const SILENCE_REENGAGE_BANKS: Record<string, StyleBank> = {
  ru: {
    friendly: ["Вы тут?", "Алло, вы на связи?", "Я ещё здесь, жду ваш ответ…"],
    business: ["Вы на связи?", "Подскажите, вы меня слышите?", "Я всё ещё жду ваш ответ…"],
    calm: ["Вы здесь?", "Не торопитесь, я на связи…", "Подскажите, вы меня слышите?"],
  },
  en: {
    friendly: ["Are you still there?", "Hello, can you hear me?", "I’m still here, waiting for your reply…"],
    business: ["Are you still on the line?", "Could you confirm you can hear me?", "I’m still waiting for your response…"],
    calm: ["Are you still there?", "No rush, I’m still here…", "Can you hear me okay?"],
  },
  uk: {
    friendly: ["Ви тут?", "Алло, ви на зв’язку?", "Я ще тут, чекаю на вашу відповідь…"],
    business: ["Ви на зв’язку?", "Підкажіть, ви мене чуєте?", "Я все ще чекаю на вашу відповідь…"],
    calm: ["Ви тут?", "Не поспішайте, я на зв’язку…", "Підкажіть, ви мене чуєте?"],
  },
  de: {
    friendly: ["Sind Sie noch da?", "Hallo, hören Sie mich?", "Ich bin noch hier und warte auf Ihre Antwort…"],
    business: ["Sind Sie noch in der Leitung?", "Können Sie mich gut verstehen?", "Ich warte noch auf Ihre Rückmeldung…"],
    calm: ["Sind Sie noch da?", "Kein Stress, ich bin noch dran…", "Hören Sie mich?"],
  },
  es: {
    friendly: ["¿Sigues ahí?", "¿Hola, me escuchas?", "Sigo por aquí esperando tu respuesta…"],
    business: ["¿Sigue en línea?", "¿Me confirma si me escucha?", "Sigo atento a su respuesta…"],
    calm: ["¿Sigue ahí?", "Tómese su tiempo, sigo en línea…", "¿Me escucha bien?"],
  },
  fr: {
    friendly: ["Vous êtes toujours là ?", "Allô, vous m’entendez ?", "Je suis toujours là, j’attends votre réponse…"],
    business: ["Êtes-vous toujours en ligne ?", "Pouvez-vous confirmer que vous m’entendez ?", "J’attends toujours votre réponse…"],
    calm: ["Vous êtes là ?", "Prenez votre temps, je reste en ligne…", "Vous m’entendez bien ?"],
  },
  tr: {
    friendly: ["Orada mısınız?", "Alo, beni duyuyor musunuz?", "Buradayım, yanıtınızı bekliyorum…"],
    business: ["Hatta mısınız?", "Sesimi duyabiliyor musunuz?", "Yanıtınızı bekliyorum…"],
    calm: ["Orada mısınız?", "Acele etmeyin, buradayım…", "Beni duyabiliyor musunuz?"],
  },
  ka: {
    friendly: ["აქ ხართ?", "ალო, გესმით ჩემი?", "აქ ვარ, გელოდებით…"],
    business: ["ხაზზე ხართ?", "მითხარით, გესმით ჩემი?", "პასუხს ველოდები…"],
    calm: ["აქ ხართ?", "ნუ ჩქარობთ, ხაზზე ვარ…", "გესმით ჩემი?"],
  },
  kk: {
    friendly: ["Осындасыз ба?", "Алло, байланыстасыз ба?", "Мен осындамын, жауабыңызды күтіп тұрмын…"],
    business: ["Байланыстасыз ба?", "Мені естіп тұрсыз ба?", "Жауабыңызды күтіп отырмын…"],
    calm: ["Осындасыз ба?", "Асықпаңыз, мен байланыстамын…", "Даусым естіліп тұр ма?"],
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

export function resolveSilenceReengagePhrases(input: {
  reengage: VoiceSilenceReengageConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  lastUserText?: string;
}): string[] {
  if (input.reengage.custom_phrases.length > 0) {
    return input.reengage.custom_phrases;
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText);
  const bank = SILENCE_REENGAGE_BANKS[lang] ?? SILENCE_REENGAGE_BANKS.ru!;
  const style = resolveEffectiveFillerStyle(input.reengage.style, input.speechPreset);
  return [...bank[style]];
}

const NAME_STOP_WORDS = new Set([
  "тут",
  "здесь",
  "готов",
  "готова",
  "хочу",
  "нужно",
  "клиент",
  "человек",
  "просто",
  "очень",
  "сейчас",
  "компания",
  "here",
  "ready",
  "calling",
  "looking",
  "still",
  "just",
  "client",
  "fine",
]);

const NAME_INTRO_PATTERNS: readonly RegExp[] = [
  /(?:меня\s+зовут|мо[её]\s+имя|зовите\s+меня)\s+([А-ЯЁA-Z][а-яёa-z-]{1,22})/i,
  /(?:^|[.!?,]\s*)(?:это|я(?:\s*[—-])?)\s+([А-ЯЁ][а-яё-]{2,20})(?=$|[.!?,]\s*|\s)/,
  /(?:my\s+name\s+is|call\s+me|i['’]?m|this\s+is)\s+([A-Z][a-z-]{1,22})/,
];

/** Извлекает имя собеседника из истории диалога по естественному представлению. */
export function extractClientNameFromHistory(
  messages: ReadonlyArray<{ role: "user" | "assistant"; content: string }>,
): string | null {
  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const item = messages[idx]!;
    if (item.role !== "user") continue;
    for (const pattern of NAME_INTRO_PATTERNS) {
      const match = item.content.match(pattern);
      const raw = match?.[1]?.trim();
      if (!raw || raw.length < 2) continue;
      if (NAME_STOP_WORDS.has(raw.toLowerCase())) continue;
      return raw.charAt(0).toUpperCase() + raw.slice(1);
    }
  }
  return null;
}

/** Подставляет имя клиента в шаблон фразы или аккуратно убирает `{name}` без лишних запятых/пробелов. */
export function formatSilenceReengagePhrase(template: string, clientName: string | null): string {
  const cleanTemplate = template.trim();
  if (!cleanTemplate) return "";

  if (/\{name\}/i.test(cleanTemplate)) {
    if (clientName) {
      return cleanTemplate.replace(/\{name\}/gi, clientName).replace(/\s{2,}/g, " ").trim();
    }
    const stripped = cleanTemplate
      .replace(/,\s*\{name\}\s*,/gi, ",")
      .replace(/\{name\}\s*[,—–:-]?\s*/gi, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^[,.\s—–-]+/, "")
      .trim();
    if (!stripped) return "Вы на связи?";
    return stripped.charAt(0).toUpperCase() + stripped.slice(1);
  }

  if (
    clientName &&
    /^(?:Вы\s|Подскажите|Я\s(?:ещё|всё)\s|Are you|Can you|Could you)/i.test(cleanTemplate)
  ) {
    return `${clientName}, ${cleanTemplate.charAt(0).toLowerCase()}${cleanTemplate.slice(1)}`;
  }

  return cleanTemplate;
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
