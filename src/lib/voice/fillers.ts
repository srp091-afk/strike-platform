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

export type BackchannelContextKind = "empathy" | "statement" | "conclusion";

export type BackchannelTranscriptAnalysis = {
  ready: boolean;
  reason:
    | "empty"
    | "too_short"
    | "dangling_tail"
    | "direct_question"
    | "incomplete_clause"
    | "complete_punctuation"
    | "complete_final"
    | "complete_clause";
  context: BackchannelContextKind;
  segment: string;
  wordCount: number;
};

const KNOWN_VOICE_GENDERS: Readonly<Record<string, "female" | "male" | "neutral">> = {
  // Female curated voices
  ymDCYd8puC7gYjxIamPt: "female",
  YjESejviApN7SHrbfnA2: "female",
  AB9XsbSA4eLG12t2myjN: "female",
  "7G0NvIkWRnU0Dqjgz13p": "female",
  gedzfqL7OGdPbwm0ynTP: "female",
  FZGeNF7bE3syeQOynDKC: "female",
  "21m00Tcm4TlvDq8ikWAM": "female",
  EXAVITQu4vr4xnSDxMaL: "female",
  FGY2WhTYpPnrIDTdsKH5: "female",
  Xb7hH8MSUJpSbSDYk0k2: "female",
  XrExE9yKIg1WjnnlVkGX: "female",
  pFZP5JQG7iQjIQuC4Bku: "female",
  cgSgspJ2msm6clMCkdW9: "female",
  XB0fDUnXU5powFXDhCwa: "female",
  AZnzlk1XvdvUeBnXmlld: "female",
  MF3mGyEYCl7XYWbV9V6O: "female",
  coral: "female",
  sage: "female",
  // Male curated voices
  "3EuKHIEZbSzrHGNmdYsx": "male",
  "0BcDz9UPwL3MpsnTeUlO": "male",
  ogi2DyUAKJb7CEdqqvlU: "male",
  kwajW3Xh5svCeKU5ky2S: "male",
  Vl27Cllkuw8BhyPqus2n: "male",
  rQOBu7YxCDxGiFdTm28w: "male",
  ErXwobaYiN019PkySvjV: "male",
  TxGEqnHWrfWFTfGW9XjX: "male",
  JBFqnCBsd6RMkjVDRZzb: "male",
  nPczCjzI2devNBz1zQrb: "male",
  IKne3meq5aSn9XLyUdCD: "male",
  N2lVS1w4EtoT3dr4eOWO: "male",
  TX3LPaxmHKxFdv7VOQHJ: "male",
  onwK4e9ZLuTAKqWW03F9: "male",
  pNInz6obpgDQGcFmaJgB: "male",
  cjVigY5qzO86Huf0OWal: "male",
  bIHbv24MWmeRgasZH58o: "male",
  ash: "male",
  verse: "male",
  // Neutral curated voices
  SAz9YHcvj6GT2YYXdXww: "neutral",
  alloy: "neutral",
};

export function resolveKnownVoiceGender(voiceId?: string): "female" | "male" | "neutral" {
  if (!voiceId) return "neutral";
  return KNOWN_VOICE_GENDERS[voiceId.trim()] ?? "neutral";
}

function adaptPhraseForVoiceGender(phrase: string, voiceGender?: "female" | "male" | "neutral"): string {
  if (voiceGender !== "female") return phrase;
  const trimmed = phrase.trim();
  const ruMatch = trimmed.match(/^(согласен)([.!?,…]*)$/i);
  if (ruMatch) {
    const isCapitalized = ruMatch[1]![0] === ruMatch[1]![0]!.toUpperCase();
    return `${isCapitalized ? "Согласна" : "согласна"}${ruMatch[2] ?? ""}`;
  }
  const ukMatch = trimmed.match(/^(згоден)([.!?,…]*)$/i);
  if (ukMatch) {
    const isCapitalized = ukMatch[1]![0] === ukMatch[1]![0]!.toUpperCase();
    return `${isCapitalized ? "Згодна" : "згодна"}${ukMatch[2] ?? ""}`;
  }
  return phrase;
}

type ContextualBackchannelStyleBank = Record<ConcreteFillerStyle, Record<BackchannelContextKind, readonly string[]>>;

const BACKCHANNEL_CONTEXT_BANKS: Record<string, ContextualBackchannelStyleBank> = {
  ru: {
    friendly: {
      empathy: ["Понимаю.", "Угу."],
      statement: ["Ага.", "Угу.", "Да."],
      conclusion: ["Согласен.", "Понимаю."],
    },
    business: {
      empathy: ["Понимаю.", "Да."],
      statement: ["Да.", "Ясно.", "Понимаю."],
      conclusion: ["Согласен.", "Понимаю."],
    },
    calm: {
      empathy: ["Понимаю.", "Угу."],
      statement: ["Угу.", "Да.", "Ага."],
      conclusion: ["Понимаю.", "Согласен."],
    },
  },
  en: {
    friendly: {
      empathy: ["I see.", "Right."],
      statement: ["Uh-huh.", "Yeah.", "Right."],
      conclusion: ["Agreed.", "I see."],
    },
    business: {
      empathy: ["I understand.", "I see."],
      statement: ["Yes.", "Got it.", "Right."],
      conclusion: ["Agreed.", "Right."],
    },
    calm: {
      empathy: ["I see.", "I understand."],
      statement: ["Uh-huh.", "Yes.", "Right."],
      conclusion: ["I see.", "Agreed."],
    },
  },
  uk: {
    friendly: {
      empathy: ["Розумію.", "Угу."],
      statement: ["Ага.", "Угу.", "Так."],
      conclusion: ["Згоден.", "Розумію."],
    },
    business: {
      empathy: ["Розумію.", "Так."],
      statement: ["Так.", "Ясно.", "Розумію."],
      conclusion: ["Згоден.", "Розумію."],
    },
    calm: {
      empathy: ["Розумію.", "Угу."],
      statement: ["Угу.", "Так.", "Ага."],
      conclusion: ["Розумію.", "Згоден."],
    },
  },
};

function mergeStyleBackchannelContexts(bank: Record<BackchannelContextKind, readonly string[]>): readonly string[] {
  return [...new Set([...bank.statement, ...bank.empathy, ...bank.conclusion])];
}

const BACKCHANNEL_BANKS: Record<string, StyleBank> = {
  ru: {
    friendly: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.ru!.friendly),
    business: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.ru!.business),
    calm: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.ru!.calm),
  },
  en: {
    friendly: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.en!.friendly),
    business: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.en!.business),
    calm: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.en!.calm),
  },
  uk: {
    friendly: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.uk!.friendly),
    business: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.uk!.business),
    calm: mergeStyleBackchannelContexts(BACKCHANNEL_CONTEXT_BANKS.uk!.calm),
  },
  de: {
    friendly: ["Mhm.", "Ja.", "Genau."],
    business: ["Verstanden.", "Ja.", "Klar."],
    calm: ["Ja.", "Gut.", "Mhm."],
  },
  es: {
    friendly: ["Ajá.", "Sí.", "Claro."],
    business: ["Entendido.", "Sí.", "De acuerdo."],
    calm: ["Sí.", "Bien.", "Ajá."],
  },
  fr: {
    friendly: ["Oui.", "D’accord.", "Tout à fait."],
    business: ["Compris.", "Très bien.", "Oui."],
    calm: ["Oui.", "Bien sûr.", "Mhm."],
  },
  tr: {
    friendly: ["Hı-hı.", "Evet.", "Aynen."],
    business: ["Anladım.", "Tamam.", "Evet."],
    calm: ["Evet.", "Güzel.", "Hı-hı."],
  },
  ka: {
    friendly: ["ჰო.", "აჰა.", "კი."],
    business: ["გასაგებია.", "დიახ.", "კი."],
    calm: ["დიახ.", "კარგი.", "ჰო."],
  },
  kk: {
    friendly: ["Иә.", "Аха.", "Жарайды."],
    business: ["Түсіндім.", "Иә.", "Жақсы."],
    calm: ["Иә.", "Жақсы.", "Аха."],
  },
};

const CONCLUSION_CUES: readonly RegExp[] = [
  /(?:^|[\s,.;!?])(?:поэтому|в итоге|в целом|на самом деле|по сути|получается|выходит|считаю|думаю|кажется|уверен(?:а)?|важно|важнее|главное|лучше|нужно|надо|должн[оаы]|правильно|логично|очевидно|действительно|конечно|безусловно|стоит того|имеет смысл|не имеет смысла)(?=$|[\s,.;!?])/i,
  /(?:^|[\s,.;!?])(?:выгодн|удобн|эффективн)/i,
  /(?:^|[\s,.;!?])(?:so overall|in the end|basically|i think|i believe|makes sense|important|better to|should|definitely|obviously|worth it)(?=$|[\s,.;!?])/i,
];

const EMPATHY_CUES: readonly RegExp[] = [
  /(?:^|[\s,.;!?])(?:проблем|сложн|трудн|тяжел|неудобн|устал|надоел|пережива|волну|боюсь|страшн|обидн|жаль|к сожалению|случил|произошл|столкнул|пришлось|пытались|пробовали|искали|муча|не получа|не выход|подвел|сорвал|затянул|потерял|ошиб|раньше|недавно|вчера|в прошлом|истори|ситуаци|случай|болит|беспокоит|сломал)/i,
  /(?:^|[\s,.;!?])(?:problem|issue|difficult|hard to|frustrat|worried|unfortunately|happened|tried to|struggl|failed|lost|broke|recently|yesterday|situation|experience)/i,
];

export function classifyBackchannelContext(segment: string): BackchannelContextKind {
  const clean = segment.replace(/\s+/g, " ").trim();
  if (!clean) return "statement";

  let conclusionScore = 0;
  for (const pattern of CONCLUSION_CUES) {
    if (pattern.test(clean)) conclusionScore += 1;
  }

  let empathyScore = 0;
  for (const pattern of EMPATHY_CUES) {
    if (pattern.test(clean)) empathyScore += 1;
  }

  if (conclusionScore > empathyScore && conclusionScore > 0) {
    return "conclusion";
  }
  if (empathyScore > 0) {
    return "empathy";
  }
  return "statement";
}

const DIRECT_QUESTION_TRAILING_RE =
  /(?:подскажите|скажите(?:\s+пожалуйста)?|сколько\s+стоит|какая\s+цена|как\s+можно|когда\s+можно|можете\s+(?:ли|рассказать|подсказать|помочь)|есть\s+ли|работаете\s+ли|у\s+вас\s+есть|вы\s+делаете|а\s+вы\s+можете|что\s+вы\s+посоветуете|как\s+это\s+работает|how\s+much|can\s+you|could\s+you|do\s+you\s+have|what\s+is|tell\s+me)\b/i;

const DANGLING_TAIL_WORDS = new Set([
  // RU prepositions, conjunctions, relatives, fillers
  "и",
  "а",
  "но",
  "или",
  "либо",
  "да",
  "что",
  "чтобы",
  "чтоб",
  "если",
  "когда",
  "потому",
  "поскольку",
  "хотя",
  "как",
  "где",
  "куда",
  "откуда",
  "который",
  "которая",
  "которое",
  "которые",
  "которого",
  "которой",
  "которым",
  "в",
  "во",
  "на",
  "с",
  "со",
  "к",
  "ко",
  "о",
  "об",
  "обо",
  "от",
  "до",
  "по",
  "из",
  "изо",
  "у",
  "за",
  "под",
  "над",
  "при",
  "про",
  "для",
  "без",
  "через",
  "между",
  "перед",
  "после",
  "не",
  "ни",
  "бы",
  "ли",
  "же",
  "вот",
  "ну",
  "это",
  "то",
  "так",
  "значит",
  "короче",
  "типа",
  "просто",
  "очень",
  "ещё",
  "еще",
  "уже",
  "там",
  "тут",
  "здесь",
  "мой",
  "моя",
  "моё",
  "мои",
  "наш",
  "наша",
  "наше",
  "наши",
  "ваш",
  "ваша",
  "свой",
  "этот",
  "эта",
  "эти",
  "такой",
  "такая",
  "такие",
  "какой",
  "какая",
  "сколько",
  "почему",
  "зачем",
  "например",
  "допустим",
  "скажем",
  "я",
  // EN dangling tails
  "and",
  "or",
  "but",
  "so",
  "because",
  "if",
  "when",
  "while",
  "that",
  "which",
  "who",
  "where",
  "to",
  "in",
  "on",
  "at",
  "for",
  "of",
  "with",
  "from",
  "by",
  "about",
  "into",
  "the",
  "a",
  "an",
  "my",
  "our",
  "your",
  "this",
  "these",
  "very",
  "just",
  "like",
  "um",
  "uh",
]);

export function analyzeBackchannelTranscript(
  segment: string,
  options?: { isFinal?: boolean },
): BackchannelTranscriptAnalysis {
  const clean = segment.replace(/\s+/g, " ").trim();
  if (!clean) {
    return { ready: false, reason: "empty", context: "statement", segment: "", wordCount: 0 };
  }

  const tokens = clean.match(/[a-zа-яёіїєґ0-9]+(?:-[a-zа-яёіїєґ0-9]+)*/gi) ?? [];
  const context = classifyBackchannelContext(clean);
  const trailingClause = clean.split(/[.!?]+/).pop()?.trim() ?? clean;

  if (clean.endsWith("?") || DIRECT_QUESTION_TRAILING_RE.test(trailingClause)) {
    return {
      ready: false,
      reason: "direct_question",
      context,
      segment: clean,
      wordCount: tokens.length,
    };
  }

  const lastWord = tokens[tokens.length - 1]?.toLowerCase() ?? "";
  if (/[,:—–-]\s*$/.test(clean) || (lastWord && DANGLING_TAIL_WORDS.has(lastWord))) {
    return {
      ready: false,
      reason: "dangling_tail",
      context,
      segment: clean,
      wordCount: tokens.length,
    };
  }

  const hasTerminalPunctuation = /[.!…]+(?:[»"')\]])?$/.test(clean);
  if (hasTerminalPunctuation || options?.isFinal) {
    if (tokens.length < 4 || clean.length < 20) {
      return {
        ready: false,
        reason: "too_short",
        context,
        segment: clean,
        wordCount: tokens.length,
      };
    }
    return {
      ready: true,
      reason: hasTerminalPunctuation ? "complete_punctuation" : "complete_final",
      context,
      segment: clean,
      wordCount: tokens.length,
    };
  }

  if (tokens.length < 6 || clean.length < 32) {
    return {
      ready: false,
      reason: "too_short",
      context,
      segment: clean,
      wordCount: tokens.length,
    };
  }

  return {
    ready: true,
    reason: "complete_clause",
    context,
    segment: clean,
    wordCount: tokens.length,
  };
}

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
  voiceId?: string;
  voiceGender?: "female" | "male" | "neutral";
  context?: BackchannelContextKind;
}): string[] {
  if (input.backchanneling.custom_phrases.length > 0) {
    return [...input.backchanneling.custom_phrases];
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText);
  const style = resolveEffectiveFillerStyle(input.backchanneling.style, input.speechPreset);
  const effectiveGender = input.voiceGender ?? resolveKnownVoiceGender(input.voiceId);
  const contextualBank = BACKCHANNEL_CONTEXT_BANKS[lang];
  if (contextualBank) {
    const styleEntry = contextualBank[style];
    const raw = input.context ? styleEntry[input.context] : mergeStyleBackchannelContexts(styleEntry);
    return [...new Set(raw.map((phrase) => adaptPhraseForVoiceGender(phrase, effectiveGender)))];
  }
  const bank = BACKCHANNEL_BANKS[lang] ?? BACKCHANNEL_BANKS.ru!;
  return bank[style].map((phrase) => adaptPhraseForVoiceGender(phrase, effectiveGender));
}

export function selectContextualBackchannelPhrase(input: {
  backchanneling: VoiceBackchannelingConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  context: BackchannelContextKind;
  lastPhrase: string | null;
  lastUserText?: string;
  voiceId?: string;
  voiceGender?: "female" | "male" | "neutral";
  allowedPhrases?: readonly string[];
}): string | null {
  const preferred = resolveBackchannelPhrases({
    backchanneling: input.backchanneling,
    speechPreset: input.speechPreset,
    language: input.language,
    lastUserText: input.lastUserText,
    voiceId: input.voiceId,
    voiceGender: input.voiceGender,
    context: input.context,
  });

  let pool = preferred;
  if (input.allowedPhrases && input.allowedPhrases.length > 0) {
    const allowedSet = new Set(input.allowedPhrases);
    const matchingPreferred = preferred.filter((item) => allowedSet.has(item));
    if (matchingPreferred.length > 0) {
      pool = matchingPreferred;
    } else {
      const allStyle = resolveBackchannelPhrases({
        backchanneling: input.backchanneling,
        speechPreset: input.speechPreset,
        language: input.language,
        lastUserText: input.lastUserText,
        voiceId: input.voiceId,
        voiceGender: input.voiceGender,
      });
      const matchingAll = allStyle.filter((item) => allowedSet.has(item));
      pool = matchingAll.length > 0 ? matchingAll : [...input.allowedPhrases];
    }
  }

  return pickNextFillerPhrase(pool, input.lastPhrase);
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
