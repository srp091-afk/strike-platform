import { CURATED_VOICE_GENDERS } from "@/lib/voice/catalog";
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
  long: 2400,
  moderate: 1450,
};

export const THINKING_FILLER_MIN_CHAT_WAIT_MS: Record<VoiceThinkingFillerMode, number> = {
  long: 1300,
  moderate: 550,
};

/**
 * Рассчитывает задержку до запуска короткого мостика ожидания после конца речи клиента
 * с учётом уже потраченного времени STT, чтобы звучать живо, как в естественном диалоге.
 */
export function computeThinkingFillerWaitMs(mode: VoiceThinkingFillerMode, sttMs = 0): number {
  const safeStt = Number.isFinite(sttMs) ? Math.max(0, Math.min(1400, Math.round(sttMs))) : 0;
  return Math.max(THINKING_FILLER_MIN_CHAT_WAIT_MS[mode], THINKING_FILLER_DELAY_MS[mode] - safeStt);
}

const BARE_PHATIC_TOKEN =
  "(?:привет(?:ик)?|здравствуйте|здрасьте|добрый\\s+(?:день|вечер|утро)|алло|спасибо|благодарю|пока|до\\s+свидания|до\\s+связи|всего\\s+доброго|hi|hello|hey|thanks|thank\\s+you|bye|goodbye)";

const BARE_PHATIC_ONLY_RE = new RegExp(`^${BARE_PHATIC_TOKEN}(?:[,\\s]+${BARE_PHATIC_TOKEN})*[.!?,…\\s]*$`, "i");

/**
 * Отсеивает только совсем голые приветствия, прощания и «спасибо».
 * Для содержательных реплик и просьб («Привет, да, расскажи», «Да, давай», вопросов)
 * короткий постречевой мостик («Угу.», «Так.», «Поняла.») звучит естественно.
 */
export function shouldAllowThinkingFillerForUtterance(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (BARE_PHATIC_ONLY_RE.test(clean)) return false;

  const words = clean.split(/\s+/).filter(Boolean);
  if (
    words.length === 1 &&
    clean.length < 10 &&
    !clean.includes("?") &&
    !/(?:цен|стои|скольк|тариф|срок|адрес|график|запис|давай|расскаж|price|cost)/i.test(clean)
  ) {
    return false;
  }

  return true;
}

const SKIP_RAG_TOKEN =
  "(?:привет(?:ик)?|здравствуйте|здрасьте|добрый\\s+(?:день|вечер|утро)|алло|да|нет|ага|угу|давай(?:те)?|хорошо|ладно|окей|ок|понятно|ясно|спасибо|благодарю|пока|до\\s+свидания|до\\s+связи|всего\\s+доброго|расскажи(?:те)?|подробнее|продолжай(?:те)?|слушаю|говорите|hi|hello|hey|yes|no|yeah|ok|okay|sure|go\\s+ahead|tell\\s+me|more|thanks|thank\\s+you|bye|goodbye)";

const SKIP_RAG_UTTERANCE_RE = new RegExp(`^${SKIP_RAG_TOKEN}(?:[,\\s]+${SKIP_RAG_TOKEN}){0,3}[.!,…\\s]*$`, "i");

/**
 * Пропускает RAG-эмбеддинг и RPC-поиск на чисто фатических/разговорных ходах без вопроса и фактов
 * («Привет», «Да, давай», «Привет, да, расскажи»), экономя ~400–1400 мс перед первым токеном.
 */
export function shouldSkipVoiceRagLookup(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (clean.includes("?") || /\d/.test(clean)) return false;
  if (/(?:цен|стои|скольк|тариф|срок|адрес|график|запис|ремонт|метр|квадрат|объект|гарант|контакт|услуг|услов|скид|рассроч|price|cost|how\s+much|address|time|book)/i.test(clean)) {
    return false;
  }
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  return SKIP_RAG_UTTERANCE_RE.test(clean);
}

export const BACKCHANNEL_TIMING_MS: Record<VoiceBackchannelFrequency, { triggerMs: number; cooldownMs: number }> = {
  rare: { triggerMs: 9500, cooldownMs: 20000 },
  moderate: { triggerMs: 6500, cooldownMs: 14000 },
  active: { triggerMs: 3800, cooldownMs: 9000 },
};

type ConcreteFillerStyle = Exclude<VoiceThinkingFillerStyle, "auto">;
type StyleBank = Record<ConcreteFillerStyle, readonly string[]>;

const FILLER_BANKS: Record<string, StyleBank> = {
  ru: {
    friendly: ["Угу.", "Так.", "Понимаю.", "Понял.", "Хорошо."],
    business: ["Так.", "Понимаю.", "Понял.", "Хорошо.", "Секунду."],
    calm: ["Угу.", "Понимаю.", "Так.", "Понял.", "Хорошо."],
  },
  en: {
    friendly: ["Got it.", "Right.", "Okay.", "Sure."],
    business: ["Understood.", "Right.", "One moment.", "Sure."],
    calm: ["I see.", "Right.", "Okay.", "One moment."],
  },
  uk: {
    friendly: ["Угу.", "Так.", "Розумію.", "Зрозумів.", "Добре."],
    business: ["Так.", "Розумію.", "Зрозумів.", "Добре.", "Секунду."],
    calm: ["Угу.", "Розумію.", "Так.", "Зрозумів.", "Добре."],
  },
  de: {
    friendly: ["Mhm.", "Verstanden.", "Alles klar."],
    business: ["Verstanden.", "Einen Moment.", "Alles klar."],
    calm: ["Verstanden.", "Gern.", "Einen Moment."],
  },
  es: {
    friendly: ["Entendido.", "Vale.", "Un segundo."],
    business: ["Entendido.", "Un momento.", "De acuerdo."],
    calm: ["Claro.", "Entendido.", "Un momento."],
  },
  fr: {
    friendly: ["D’accord.", "Très bien.", "Un instant."],
    business: ["Compris.", "Très bien.", "Un instant."],
    calm: ["D’accord.", "Très bien.", "Un moment."],
  },
  tr: {
    friendly: ["Anladım.", "Tamam.", "Bir saniye."],
    business: ["Anlaşıldı.", "Tabii.", "Bir dakika."],
    calm: ["Anladım.", "Tabii.", "Bir saniye."],
  },
  ka: {
    friendly: ["გასაგებია.", "კარგი.", "ერთ წამს."],
    business: ["გასაგებია.", "მიღებულია.", "ერთი წამით."],
    calm: ["კარგი.", "გასაგებია.", "ახლავე."],
  },
  kk: {
    friendly: ["Түсіндім.", "Жарайды.", "Бір секунд."],
    business: ["Түсіндім.", "Жақсы.", "Бір минут."],
    calm: ["Жақсы.", "Түсіндім.", "Бір секунд."],
  },
  pl: {
    friendly: ["Rozumiem.", "Jasne.", "Chwileczkę."],
    business: ["Rozumiem.", "Oczywiście.", "Chwilę."],
    calm: ["Rozumiem.", "Dobrze.", "Chwileczkę."],
  },
  sk: {
    friendly: ["Rozumiem.", "Jasné.", "Moment."],
    business: ["Rozumiem.", "Dobre.", "Chvíľku."],
    calm: ["Chápem.", "Dobre.", "Moment."],
  },
  cs: {
    friendly: ["Rozumím.", "Jasně.", "Moment."],
    business: ["Rozumím.", "Dobře.", "Chvilku."],
    calm: ["Chápu.", "Dobře.", "Moment."],
  },
  pt: {
    friendly: ["Entendi.", "Certo.", "Um segundo."],
    business: ["Compreendido.", "Certo.", "Um momento."],
    calm: ["Entendi.", "Tudo bem.", "Um momento."],
  },
  it: {
    friendly: ["Capito.", "Certo.", "Un attimo."],
    business: ["Perfetto.", "Chiaro.", "Un momento."],
    calm: ["Capisco.", "Va bene.", "Un attimo."],
  },
  lt: {
    friendly: ["Supratau.", "Gerai.", "Sekundėlę."],
    business: ["Supratau.", "Žinoma.", "Akimirką."],
    calm: ["Supratau.", "Gerai.", "Akimirką."],
  },
  ar: {
    friendly: ["فهمت.", "حسناً.", "لحظة من فضلك."],
    business: ["مفهوم.", "بالتأكيد.", "لحظة واحدة."],
    calm: ["فهمت.", "حسناً.", "لحظة."],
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

export function resolveKnownVoiceGender(voiceId?: string): "female" | "male" | "neutral" {
  if (!voiceId) return "neutral";
  return CURATED_VOICE_GENDERS[voiceId.trim()] ?? "neutral";
}

function adaptPhraseForVoiceGender(phrase: string, voiceGender?: "female" | "male" | "neutral"): string {
  const trimmed = phrase.trim();
  if (voiceGender === "female") {
    const ruAgree = trimmed.match(/^(согласен)([.!?,…]*)$/i);
    if (ruAgree) {
      const isCapitalized = ruAgree[1]![0] === ruAgree[1]![0]!.toUpperCase();
      return `${isCapitalized ? "Согласна" : "согласна"}${ruAgree[2] ?? ""}`;
    }
    const ruGot = trimmed.match(/^(понял)([.!?,…]*)$/i);
    if (ruGot) {
      const isCapitalized = ruGot[1]![0] === ruGot[1]![0]!.toUpperCase();
      return `${isCapitalized ? "Поняла" : "поняла"}${ruGot[2] ?? ""}`;
    }
    const ukAgree = trimmed.match(/^(згоден)([.!?,…]*)$/i);
    if (ukAgree) {
      const isCapitalized = ukAgree[1]![0] === ukAgree[1]![0]!.toUpperCase();
      return `${isCapitalized ? "Згодна" : "згодна"}${ukAgree[2] ?? ""}`;
    }
    const ukGot = trimmed.match(/^(зрозумів)([.!?,…]*)$/i);
    if (ukGot) {
      const isCapitalized = ukGot[1]![0] === ukGot[1]![0]!.toUpperCase();
      return `${isCapitalized ? "Зрозуміла" : "зрозуміла"}${ukGot[2] ?? ""}`;
    }
    return phrase;
  }
  if (voiceGender === "neutral") {
    const ruGot = trimmed.match(/^(понял)([.!?,…]*)$/i);
    if (ruGot) {
      const isCapitalized = ruGot[1]![0] === ruGot[1]![0]!.toUpperCase();
      return `${isCapitalized ? "Понимаю" : "понимаю"}${ruGot[2] ?? ""}`;
    }
    const ukGot = trimmed.match(/^(зрозумів)([.!?,…]*)$/i);
    if (ukGot) {
      const isCapitalized = ukGot[1]![0] === ukGot[1]![0]!.toUpperCase();
      return `${isCapitalized ? "Розумію" : "розумію"}${ukGot[2] ?? ""}`;
    }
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
  pl: {
    friendly: ["Aha.", "Tak.", "Jasne."],
    business: ["Rozumiem.", "Tak.", "Zgadza się."],
    calm: ["Tak.", "Dobrze.", "Aha."],
  },
  sk: {
    friendly: ["Aha.", "Áno.", "Jasné."],
    business: ["Rozumiem.", "Áno.", "Dobre."],
    calm: ["Áno.", "Dobre.", "Aha."],
  },
  cs: {
    friendly: ["Aha.", "Ano.", "Jasně."],
    business: ["Rozumím.", "Ano.", "Dobře."],
    calm: ["Ano.", "Dobře.", "Aha."],
  },
  pt: {
    friendly: ["Aham.", "Sim.", "Claro."],
    business: ["Entendi.", "Sim.", "Certo."],
    calm: ["Sim.", "Certo.", "Aham."],
  },
  it: {
    friendly: ["Sì.", "Certo.", "Esatto."],
    business: ["Capito.", "Sì.", "Chiaro."],
    calm: ["Sì.", "Va bene.", "Mm-hm."],
  },
  lt: {
    friendly: ["Aha.", "Taip.", "Žinoma."],
    business: ["Supratau.", "Taip.", "Gerai."],
    calm: ["Taip.", "Gerai.", "Aha."],
  },
  ar: {
    friendly: ["نعم.", "أها.", "صحيح."],
    business: ["فهمت.", "نعم.", "حسناً."],
    calm: ["نعم.", "حسناً.", "تمام."],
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
    friendly: ["Меня слышно?", "Вы тут?", "Алло, вы на связи?"],
    business: ["Меня слышно?", "Вы на связи?", "Подскажите, вы меня слышите?"],
    calm: ["Меня слышно?", "Вы здесь?", "Не торопитесь, я на связи."],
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
  pl: {
    friendly: ["Czy nadal tam jesteś?", "Halo, słyszysz mnie?", "Nadal tu jestem i czekam na odpowiedź…"],
    business: ["Czy nadal jest Pan na linii?", "Czy dobrze mnie słychać?", "Czekam na odpowiedź…"],
    calm: ["Czy tam jesteś?", "Bez pośpiechu, nadal słucham…", "Czy słyszysz mnie dobrze?"],
  },
  sk: {
    friendly: ["Ste ešte tu?", "Haló, počujete ma?", "Stále som tu a čakám na vašu odpoveď…"],
    business: ["Ste stále na linke?", "Počujete ma prosím?", "Čakám na vašu odpoveď…"],
    calm: ["Ste tu?", "Neponáhľajte sa, stále počúvam…", "Počujete ma dobre?"],
  },
  cs: {
    friendly: ["Jste ještě tam?", "Haló, slyšíte mě?", "Stále jsem tu a čekám na vaši odpověď…"],
    business: ["Jste stále na lince?", "Slyšíte mě prosím?", "Čekám na vaši odpověď…"],
    calm: ["Jste tady?", "Nespěchejte, stále poslouchám…", "Slyšíte mě dobře?"],
  },
  pt: {
    friendly: ["Ainda está aí?", "Olá, consegue ouvir-me?", "Continuo aqui à espera da sua resposta…"],
    business: ["Ainda está em linha?", "Confirma que me consegue ouvir?", "Aguardo a sua resposta…"],
    calm: ["Está aí?", "Sem pressa, continuo aqui…", "Consegue ouvir-me bem?"],
  },
  it: {
    friendly: ["Ci sei ancora?", "Pronto, mi senti?", "Sono ancora qui, aspetto una tua risposta…"],
    business: ["È ancora in linea?", "Mi sente bene?", "Resto in attesa di una sua risposta…"],
    calm: ["È ancora lì?", "Faccia pure con calma, sono qui…", "Mi sente chiaramente?"],
  },
  lt: {
    friendly: ["Ar dar esate čia?", "Alio, ar girdite mane?", "Vis dar esu čia ir laukiu jūsų atsakymo…"],
    business: ["Ar vis dar esate linijoje?", "Ar gerai mane girdite?", "Laukiu jūsų atsakymo…"],
    calm: ["Ar esate čia?", "Neskubėkite, aš vis dar klausau…", "Ar gerai mane girdite?"],
  },
  ar: {
    friendly: ["هل ما زلت هنا؟", "مرحباً، هل تسمعني؟", "ما زلت هنا بانتظار ردك…"],
    business: ["هل ما زلت على الخط؟", "هل يمكنك تأكيد سماعي؟", "أنا بانتظار ردك…"],
    calm: ["هل أنت هنا؟", "خذ وقتك، ما زلت أستمع…", "هل تسمعني جيداً؟"],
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

const NON_ENGLISH_LATIN_LOANWORDS = new Set([
  "ok",
  "okay",
  "whatsapp",
  "telegram",
  "viber",
  "gomasters",
  "gomaster",
  "crm",
  "pdf",
  "ai",
  "wifi",
  "wi",
  "fi",
  "loft",
  "vip",
  "spa",
  "sms",
  "email",
  "site",
  "web",
  "app",
  "pro",
  "studio",
  "design",
  "manager",
  "demo",
  "test",
  "hi",
  "hey",
  "yes",
  "no",
]);

function isClearEnglishUtterance(text: string): boolean {
  if (!text || /[а-яёіїєґ]/i.test(text)) return false;
  const latinWords = text.toLowerCase().match(/[a-z]{2,}/g) ?? [];
  if (latinWords.length === 0) return false;
  const totalLetters = latinWords.reduce((acc, w) => acc + w.length, 0);
  const meaningfulWords = latinWords.filter((w) => !NON_ENGLISH_LATIN_LOANWORDS.has(w));
  if (meaningfulWords.length >= 2 && totalLetters >= 8) return true;
  if (latinWords.length >= 3 && totalLetters >= 10) return true;
  return false;
}

/** Определяет язык реплики без ложных переключений на англицизмах («WhatsApp», «GoMasters», «OK», «CRM»). */
export function detectUtteranceLanguage(text: string, fallbackLang = "ru"): string {
  const sample = text.trim();
  const safeFallback = fallbackLang && fallbackLang !== "auto" ? fallbackLang : "ru";
  if (!sample) return safeFallback;
  if (/[іїєґ]/i.test(sample)) return "uk";
  if (/[а-яё]/i.test(sample)) return "ru";
  if (isClearEnglishUtterance(sample)) return "en";
  return safeFallback;
}

export function resolveFillerLanguage(configLanguage: string, lastUserText?: string, fallbackLang = "ru"): string {
  const normalized = configLanguage.trim().toLowerCase();
  if (normalized && normalized !== "auto") return normalized;
  return detectUtteranceLanguage(lastUserText ?? "", fallbackLang);
}

const DIRECT_QUESTION_PROMPT_RE =
  /^(?:расскаж|подскаж|скаж|скольк|как(?:ой|ая|ие|ое)?|что|где|когда|почему|зачем|можно\s+ли|есть\s+ли|а\s+(?:как|что|сколько|когда)|how|what|when|where|can\s+you|tell\s+me)(?=$|[\s,?.!])|(?:расскажите|подскажите|сколько\s+стоит|как\s+сделать)/i;

const QUESTION_REDUNDANT_ACK_SET = new Set(["поняла.", "понял.", "зрозуміла.", "зрозумів."]);

export function resolveThinkingFillerPhrases(input: {
  fillers: VoiceThinkingFillersConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  lastUserText?: string;
  fallbackLanguage?: string;
  voiceId?: string;
  voiceGender?: "female" | "male" | "neutral";
}): string[] {
  if (input.fillers.custom_phrases.length > 0) {
    return [...input.fillers.custom_phrases];
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText, input.fallbackLanguage ?? "ru");
  const bank = FILLER_BANKS[lang] ?? FILLER_BANKS.en!;
  const style = resolveEffectiveFillerStyle(input.fillers.style, input.speechPreset);
  const effectiveGender = input.voiceGender ?? resolveKnownVoiceGender(input.voiceId);
  const adapted = [...new Set(bank[style].map((phrase) => adaptPhraseForVoiceGender(phrase, effectiveGender)))];
  const userText = (input.lastUserText ?? "").trim();
  const isQuestion = Boolean(userText && (userText.includes("?") || DIRECT_QUESTION_PROMPT_RE.test(userText)));
  if (!isQuestion) {
    return adapted;
  }
  const filtered = adapted.filter((phrase) => !QUESTION_REDUNDANT_ACK_SET.has(phrase.trim().toLowerCase()));
  return filtered.length > 0 ? filtered : adapted;
}

export function resolveBackchannelPhrases(input: {
  backchanneling: VoiceBackchannelingConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  lastUserText?: string;
  fallbackLanguage?: string;
  voiceId?: string;
  voiceGender?: "female" | "male" | "neutral";
  context?: BackchannelContextKind;
}): string[] {
  if (input.backchanneling.custom_phrases.length > 0) {
    return [...input.backchanneling.custom_phrases];
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText, input.fallbackLanguage ?? "ru");
  const style = resolveEffectiveFillerStyle(input.backchanneling.style, input.speechPreset);
  const effectiveGender = input.voiceGender ?? resolveKnownVoiceGender(input.voiceId);
  const contextualBank = BACKCHANNEL_CONTEXT_BANKS[lang];
  if (contextualBank) {
    const styleEntry = contextualBank[style];
    const raw = input.context ? styleEntry[input.context] : mergeStyleBackchannelContexts(styleEntry);
    return [...new Set(raw.map((phrase) => adaptPhraseForVoiceGender(phrase, effectiveGender)))];
  }
  const bank = BACKCHANNEL_BANKS[lang] ?? BACKCHANNEL_BANKS.en!;
  return bank[style].map((phrase) => adaptPhraseForVoiceGender(phrase, effectiveGender));
}

export function selectContextualBackchannelPhrase(input: {
  backchanneling: VoiceBackchannelingConfig;
  speechPreset: VoiceSpeechPresetId | null;
  language: string;
  context: BackchannelContextKind;
  lastPhrase: string | null;
  lastUserText?: string;
  fallbackLanguage?: string;
  voiceId?: string;
  voiceGender?: "female" | "male" | "neutral";
  allowedPhrases?: readonly string[];
}): string | null {
  const preferred = resolveBackchannelPhrases({
    backchanneling: input.backchanneling,
    speechPreset: input.speechPreset,
    language: input.language,
    lastUserText: input.lastUserText,
    fallbackLanguage: input.fallbackLanguage,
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
        fallbackLanguage: input.fallbackLanguage,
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
  fallbackLanguage?: string;
}): string[] {
  if (input.reengage.custom_phrases.length > 0) {
    return input.reengage.custom_phrases;
  }
  const lang = resolveFillerLanguage(input.language, input.lastUserText, input.fallbackLanguage ?? "ru");
  const bank = SILENCE_REENGAGE_BANKS[lang] ?? SILENCE_REENGAGE_BANKS.en!;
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
