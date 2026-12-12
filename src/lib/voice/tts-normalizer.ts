/**
 * Детерминированный нормализатор текста перед отправкой в TTS (ElevenLabs TTD / WS / HTTP)
 * и генератор .pls XML-словаря произношений (alias + IPA в двух регистрах).
 *
 * Задача слоя: подстраховать промпт LLM, если в тексте всё же остались цифры, годы,
 * валюты, проценты, сокращения с точками, телефоны, коды заказов, аббревиатуры
 * или пропущенная буква «ё». При чисто английской фразе русские правила не применяются.
 */

import { sanitizeTextForTts } from "@/lib/voice/widget-message";

export type ElevenLabsPronunciationLocator = {
  pronunciation_dictionary_id: string;
  version_id?: string;
};

export type PlsLexemeRule =
  | { grapheme: string; alias: string; ipa?: undefined }
  | { grapheme: string; ipa: string; alias?: undefined };

/**
 * Базовый набор правил произношения для .pls-словаря ElevenLabs v4 Turbo (RU/EN).
 * Каждое правило при генерации XML дублируется в строчном и заглавном виде, т.к. ElevenLabs PLS чувствителен к регистру.
 */
export const DEFAULT_RU_PLS_LEXEMES: readonly PlsLexemeRule[] = [
  { grapheme: "KPI", alias: "кей пи ай" },
  { grapheme: "CRM", alias: "си эр эм" },
  { grapheme: "API", alias: "эй пи ай" },
  { grapheme: "SLA", alias: "эс эл эй" },
  { grapheme: "ROI", alias: "ар оу ай" },
  { grapheme: "B2B", alias: "би ту би" },
  { grapheme: "B2C", alias: "би ту си" },
  { grapheme: "3D", alias: "тридэ" },
  { grapheme: "2D", alias: "двадэ" },
  { grapheme: "замок", ipa: "zɐˈmok" },
  { grapheme: "стоит", ipa: "ˈstoɪt" },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function expandCaseVariants(grapheme: string): string[] {
  const trimmed = grapheme.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  const upper = trimmed.toUpperCase();
  const capitalized = lower.charAt(0).toUpperCase() + lower.slice(1);
  return [...new Set([trimmed, lower, capitalized, upper])];
}

/**
 * Генерирует валидный W3C PLS 1.0 XML-словарь для загрузки в ElevenLabs
 * (`/v1/pronunciation-dictionaries/add-from-file`), автоматически дублируя регистры графем.
 */
export function buildElevenLabsPlsLexicon(
  rules: readonly PlsLexemeRule[] = DEFAULT_RU_PLS_LEXEMES,
  xmlLang = "ru-RU",
): string {
  const entries: string[] = [];
  const seen = new Set<string>();

  for (const rule of rules) {
    for (const variant of expandCaseVariants(rule.grapheme)) {
      if (seen.has(variant)) continue;
      seen.add(variant);
      if (rule.alias) {
        entries.push(
          `  <lexeme>\n    <grapheme>${escapeXml(variant)}</grapheme>\n    <alias>${escapeXml(rule.alias)}</alias>\n  </lexeme>`,
        );
      } else if (rule.ipa) {
        entries.push(
          `  <lexeme>\n    <grapheme>${escapeXml(variant)}</grapheme>\n    <phoneme>${escapeXml(rule.ipa)}</phoneme>\n  </lexeme>`,
        );
      }
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<lexicon version="1.0"
  xmlns="http://www.w3.org/2005/01/pronunciation-lexicon"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.w3.org/2005/01/pronunciation-lexicon
    http://www.w3.org/TR/2007/CR-pronunciation-lexicon-20071212/pls.xsd"
  alphabet="ipa" xml:lang="${escapeXml(xmlLang)}">
${entries.join("\n")}
</lexicon>`;
}

/**
 * Читает список `pronunciation_dictionary_locators` из переменных окружения или массива конфигурации.
 */
export function resolvePronunciationDictionaryLocators(
  envDictId?: string | null,
  envVersionId?: string | null,
): ElevenLabsPronunciationLocator[] {
  const id = typeof envDictId === "string" ? envDictId.trim() : "";
  if (!id) return [];
  const version = typeof envVersionId === "string" ? envVersionId.trim() : "";
  return [
    {
      pronunciation_dictionary_id: id,
      ...(version ? { version_id: version } : {}),
    },
  ];
}

// --- Русские числительные и склонения ---

const UNITS_M = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const UNITS_F = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const TEENS = [
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать",
];
const TENS = [
  "",
  "",
  "двадцать",
  "тридцать",
  "сорок",
  "пятьдесят",
  "шестьдесят",
  "семьдесят",
  "восемьдесят",
  "девяносто",
];
const HUNDREDS = [
  "",
  "сто",
  "двести",
  "триста",
  "четыреста",
  "пятьсот",
  "шестьсот",
  "семьсот",
  "восемьсот",
  "девятьсот",
];

const DIGIT_WORDS = ["ноль", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];

type RussianCase = "nom" | "gen" | "dat" | "prep";

const ORDINAL_UNITS: Record<RussianCase, readonly string[]> = {
  nom: ["", "первый", "второй", "третий", "четвёртый", "пятый", "шестой", "седьмой", "восьмой", "девятый"],
  gen: ["", "первого", "второго", "третьего", "четвёртого", "пятого", "шестого", "седьмого", "восьмого", "девятого"],
  dat: ["", "первому", "второму", "третьему", "четвёртому", "пятому", "шестому", "седьмому", "восьмому", "девятому"],
  prep: ["", "первом", "втором", "третьем", "четвёртом", "пятом", "шестом", "седьмом", "восьмом", "девятом"],
};

const ORDINAL_TEENS: Record<RussianCase, readonly string[]> = {
  nom: [
    "десятый",
    "одиннадцатый",
    "двенадцатый",
    "тринадцатый",
    "четырнадцатый",
    "пятнадцатый",
    "шестнадцатый",
    "семнадцатый",
    "восемнадцатый",
    "девятнадцатый",
  ],
  gen: [
    "десятого",
    "одиннадцатого",
    "двенадцатого",
    "тринадцатого",
    "четырнадцатого",
    "пятнадцатого",
    "шестнадцатого",
    "семнадцатого",
    "восемнадцатого",
    "девятнадцатого",
  ],
  dat: [
    "десятому",
    "одиннадцатому",
    "двенадцатому",
    "тринадцатому",
    "четырнадцатому",
    "пятнадцатому",
    "шестнадцатому",
    "семнадцатому",
    "восемнадцатому",
    "девятнадцатому",
  ],
  prep: [
    "десятом",
    "одиннадцатом",
    "двенадцатом",
    "тринадцатом",
    "четырнадцатом",
    "пятнадцатом",
    "шестнадцатом",
    "семнадцатом",
    "восемнадцатом",
    "девятнадцатом",
  ],
};

const ORDINAL_TENS: Record<RussianCase, readonly string[]> = {
  nom: ["", "", "двадцатый", "тридцатый", "сороковой", "пятидесятый", "шестидесятый", "семидесятый", "восьмидесятый", "девяностый"],
  gen: ["", "", "двадцатого", "тридцатого", "сорокового", "пятидесятого", "шестидесятого", "семидесятого", "восьмидесятого", "девяностого"],
  dat: ["", "", "двадцатому", "тридцатому", "сороковому", "пятидесятому", "шестидесятому", "семидесятому", "восьмидесятому", "девяностому"],
  prep: ["", "", "двадцатом", "тридцатом", "сороковом", "пятидесятом", "шестидесятом", "семидесятом", "восьмидесятом", "девяностом"],
};

const YEAR_NOUN_BY_CASE: Record<RussianCase, string> = {
  nom: "год",
  gen: "года",
  dat: "году",
  prep: "году",
};

function selectPluralForm(n: number, forms: readonly [string, string, string]): string {
  const abs = Math.abs(Math.floor(n));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 19) return forms[2];
  if (mod10 === 1) return forms[0];
  if (mod10 >= 2 && mod10 <= 4) return forms[1];
  return forms[2];
}

function triadToWords(num: number, feminine: boolean): string {
  const parts: string[] = [];
  const h = Math.floor(num / 100);
  const rem = num % 100;
  if (h > 0) parts.push(HUNDREDS[h]!);
  if (rem >= 10 && rem <= 19) {
    parts.push(TEENS[rem - 10]!);
  } else {
    const t = Math.floor(rem / 10);
    const u = rem % 10;
    if (t > 0) parts.push(TENS[t]!);
    if (u > 0) parts.push((feminine ? UNITS_F : UNITS_M)[u]!);
  }
  return parts.join(" ");
}

export function russianIntegerToWords(value: number, feminine = false): string {
  if (!Number.isFinite(value)) return String(value);
  const intVal = Math.trunc(value);
  if (intVal === 0) return "ноль";
  if (intVal < 0) return `минус ${russianIntegerToWords(-intVal, feminine)}`;
  if (intVal > 999_999_999) {
    return String(intVal)
      .split("")
      .map((d) => DIGIT_WORDS[Number(d)] ?? d)
      .join(" ");
  }

  const parts: string[] = [];
  const millions = Math.floor(intVal / 1_000_000);
  const thousands = Math.floor((intVal % 1_000_000) / 1_000);
  const rest = intVal % 1_000;

  if (millions > 0) {
    parts.push(triadToWords(millions, false));
    parts.push(selectPluralForm(millions, ["миллион", "миллиона", "миллионов"]));
  }
  if (thousands > 0) {
    parts.push(triadToWords(thousands, true));
    parts.push(selectPluralForm(thousands, ["тысяча", "тысячи", "тысяч"]));
  }
  if (rest > 0) {
    parts.push(triadToWords(rest, feminine));
  }
  return parts.join(" ").trim();
}

function russianYearToOrdinalWords(year: number, gramCase: RussianCase): string {
  if (year < 1000 || year > 2999) return russianIntegerToWords(year);
  if (year === 2000) {
    return gramCase === "nom"
      ? "двухтысячный"
      : gramCase === "gen"
        ? "двухтысячного"
        : gramCase === "dat"
          ? "двухтысячному"
          : "двухтысячном";
  }

  const parts: string[] = [];
  const thousands = Math.floor(year / 1000);
  const hundreds = Math.floor((year % 1000) / 100);
  const rem = year % 100;

  parts.push(thousands === 1 ? "одна тысяча" : "две тысячи");
  if (hundreds > 0) {
    parts.push(HUNDREDS[hundreds]!);
  }

  if (rem === 0) {
    // Напр. 2100 -> редкий случай
    return parts.join(" ");
  }

  if (rem >= 10 && rem <= 19) {
    parts.push(ORDINAL_TEENS[gramCase][rem - 10]!);
  } else {
    const t = Math.floor(rem / 10);
    const u = rem % 10;
    if (t > 0 && u === 0) {
      parts.push(ORDINAL_TENS[gramCase][t]!);
    } else {
      if (t > 0) parts.push(TENS[t]!);
      if (u > 0) parts.push(ORDINAL_UNITS[gramCase][u]!);
    }
  }
  return parts.join(" ");
}

function russianDecimalToWords(intStr: string, fracStr: string, unitType: "percent" | "generic"): string {
  const intNum = Number(intStr.replace(/\s+/g, ""));
  const cleanFrac = fracStr.replace(/0+$/, "") || "0";
  if (cleanFrac === "5") {
    const whole = intNum === 0 ? "ноль" : russianIntegerToWords(intNum, false);
    if (unitType === "percent") {
      return `${whole} с половиной процентов`;
    }
    return `${whole} с половиной`;
  }
  const fracNum = Number(cleanFrac);
  const whole = russianIntegerToWords(intNum, true);
  const wholeLabel = selectPluralForm(intNum, ["целая", "целых", "целых"]);
  const fracWords = russianIntegerToWords(fracNum, true);
  const denomForms: readonly [string, string, string] =
    cleanFrac.length === 1
      ? ["десятая", "десятых", "десятых"]
      : cleanFrac.length === 2
        ? ["сотая", "сотых", "сотых"]
        : ["тысячная", "тысячных", "тысячных"];
  const denom = selectPluralForm(fracNum, denomForms);
  return unitType === "percent"
    ? `${whole} ${wholeLabel} ${fracWords} ${denom} процента`
    : `${whole} ${wholeLabel} ${fracWords} ${denom}`;
}

const LATIN_LETTER_RU: Record<string, string> = {
  A: "Эй",
  B: "Би",
  C: "Си",
  D: "Ди",
  E: "И",
  F: "Эф",
  G: "Джи",
  H: "Эйч",
  I: "Ай",
  J: "Джей",
  K: "Кей",
  L: "Эл",
  M: "Эм",
  N: "Эн",
  O: "Оу",
  P: "Пи",
  Q: "Кью",
  R: "Ар",
  S: "Эс",
  T: "Ти",
  U: "Ю",
  V: "Ви",
  W: "Дабл-ю",
  X: "Икс",
  Y: "Уай",
  Z: "Зет",
};

function speakPhoneGroupRu(group: string): string {
  const digits = group.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 1) return DIGIT_WORDS[Number(digits)] ?? digits;
  if (digits.startsWith("0")) {
    return digits
      .split("")
      .map((d) => DIGIT_WORDS[Number(d)] ?? d)
      .join(" ");
  }
  if (digits.length === 2 || digits.length === 3) {
    return russianIntegerToWords(Number(digits), false);
  }
  if (digits.length === 4) {
    return `${speakPhoneGroupRu(digits.slice(0, 2))}, ${speakPhoneGroupRu(digits.slice(2))}`;
  }
  return digits
    .split("")
    .map((d) => DIGIT_WORDS[Number(d)] ?? d)
    .join(" ");
}

function speakDigitsListRu(digits: string): string {
  return digits
    .split("")
    .map((d) => DIGIT_WORDS[Number(d)] ?? d)
    .join(", ");
}

// Безопасные доменные аббревиатуры (не трогаем обычные английские слова вроде backend, Python, pipeline)
const DOMAIN_ABBREV_RU: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b3D(?=[-–\s.,!?;:)]|$)/gi, "тридэ"],
  [/\b2D(?=[-–\s.,!?;:)]|$)/gi, "двадэ"],
  [/\bKPI\b/gi, "кей пи ай"],
  [/\bCRM[-–](система|системы|системе|систему|системой|системах|системи)/gi, "си эр эм $1"],
  [/\bCRM\b/gi, "си эр эм"],
  [/\bSLA\b/gi, "эс эл эй"],
  [/\bAPI\b/gi, "эй пи ай"],
  [/\bROI\b/gi, "ар оу ай"],
  [/\bB2B\b/gi, "би ту би"],
  [/\bB2C\b/gi, "би ту си"],
  [/\bFAQ\b/gi, "эф эй кью"],
  [/\bSMS\b/gi, "эс эм эс"],
  [/\bPDF\b/gi, "пи ди эф"],
];

// Безопасная подстраховка частых однозначных русских слов с буквой «ё»
const SAFE_YO_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|[^А-Яа-яЁё])еще(?=$|[^А-Яа-яЁё])/g, "$1ещё"],
  [/(^|[^А-Яа-яЁё])Еще(?=$|[^А-Яа-яЁё])/g, "$1Ещё"],
  [/(^|[^А-Яа-яЁё])отчет(а|у|ом|е|ы|ов|ам|ами|ах)?(?=$|[^А-Яа-яЁё])/g, "$1отчёт$2"],
  [/(^|[^А-Яа-яЁё])Отчет(а|у|ом|е|ы|ов|ам|ами|ах)?(?=$|[^А-Яа-яЁё])/g, "$1Отчёт$2"],
  [/(^|[^А-Яа-яЁё])расчет(а|у|ом|е|ы|ов|ам|ами|ах)?(?=$|[^А-Яа-яЁё])/g, "$1расчёт$2"],
  [/(^|[^А-Яа-яЁё])Расчет(а|у|ом|е|ы|ов|ам|ами|ах)?(?=$|[^А-Яа-яЁё])/g, "$1Расчёт$2"],
  [/(^|[^А-Яа-яЁё])пересчет(а|у|ом|е)?(?=$|[^А-Яа-яЁё])/g, "$1пересчёт$2"],
  [/(^|[^А-Яа-яЁё])черн(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых)(?=$|[^А-Яа-яЁё])/g, "$1чёрн$2"],
  [/(^|[^А-Яа-яЁё])Черн(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых)(?=$|[^А-Яа-яЁё])/g, "$1Чёрн$2"],
  [/(^|[^А-Яа-яЁё])зелен(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых)(?=$|[^А-Яа-яЁё])/g, "$1зелён$2"],
  [/(^|[^А-Яа-яЁё])жилье(?=$|[^А-Яа-яЁё])/g, "$1жильё"],
  [/(^|[^А-Яа-яЁё])четк(ий|ого|ому|им|ом|ая|ой|ую|ое|ие|их|о)(?=$|[^А-Яа-яЁё])/g, "$1чётк$2"],
  [/(^|[^А-Яа-яЁё])тепл(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых)(?=$|[^А-Яа-яЁё])/g, "$1тёпл$2"],
  [/(^|[^А-Яа-яЁё])надежн(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых|о)(?=$|[^А-Яа-яЁё])/g, "$1надёжн$2"],
  [/(^|[^А-Яа-яЁё])объем(а|у|ом|е|ы|ов)?(?=$|[^А-Яа-яЁё])/g, "$1объём$2"],
  [/(^|[^А-Яа-яЁё])прием(а|у|ом|е|к[аиеуой])?(?=$|[^А-Яа-яЁё])/g, "$1приём$2"],
  [/(^|[^А-Яа-яЁё])четверт(ый|ого|ому|ым|ом|ая|ой|ую|ое)(?=$|[^А-Яа-яЁё])/g, "$1четвёрт$2"],
  [/(^|[^А-Яа-яЁё])четырех(?=$|[^А-Яа-яЁё])/g, "$1четырёх"],
  [/(^|[^А-Яа-яЁё])трех(?=$|[^А-Яа-яЁё])/g, "$1трёх"],
  [/(^|[^А-Яа-яЁё])даем(?=$|[^А-Яа-яЁё])/g, "$1даём"],
  [/(^|[^А-Яа-яЁё])дает(?=$|[^А-Яа-яЁё])/g, "$1даёт"],
  [/(^|[^А-Яа-яЁё])идет(?=$|[^А-Яа-яЁё])/g, "$1идёт"],
  [/(^|[^А-Яа-яЁё])ждет(?=$|[^А-Яа-яЁё])/g, "$1ждёт"],
  [/(^|[^А-Яа-яЁё])ждем(?=$|[^А-Яа-яЁё])/g, "$1ждём"],
  [/(^|[^А-Яа-яЁё])займет(?=$|[^А-Яа-яЁё])/g, "$1займёт"],
  [/(^|[^А-Яа-яЁё])подойдет(?=$|[^А-Яа-яЁё])/g, "$1подойдёт"],
  [/(^|[^А-Яа-яЁё])пройдет(?=$|[^А-Яа-яЁё])/g, "$1пройдёт"],
  [/(^|[^А-Яа-яЁё])начнем(?=$|[^А-Яа-яЁё])/g, "$1начнём"],
  [/(^|[^А-Яа-яЁё])перейдем(?=$|[^А-Яа-яЁё])/g, "$1перейдём"],
  [/(^|[^А-Яа-яЁё])подберем(?=$|[^А-Яа-яЁё])/g, "$1подберём"],
  [/(^|[^А-Яа-яЁё])пришлем(?=$|[^А-Яа-яЁё])/g, "$1пришлём"],
  [/(^|[^А-Яа-яЁё])вернемся(?=$|[^А-Яа-яЁё])/g, "$1вернёмся"],
  [/(^|[^А-Яа-яЁё])остается(?=$|[^А-Яа-яЁё])/g, "$1остаётся"],
  [/(^|[^А-Яа-яЁё])вперед(?=$|[^А-Яа-яЁё])/g, "$1вперёд"],
  // Контекстное восстановление «все» -> «всё» только в однозначных устойчивых сочетаниях
  [
    /(^|[^А-Яа-яЁё])все(?=\s+(?:пересчитаем|верно|готово|понятно|хорошо|отлично|равно|ещё|еще|под\s+ключ|правильно|учтём|учтем|сделаем|проверим|согласуем|работает)(?=$|[^А-Яа-яЁё])|-таки(?=$|[^А-Яа-яЁё]))/g,
    "$1всё",
  ],
  [
    /(^|[^А-Яа-яЁё])Все(?=\s+(?:верно|готово|понятно|хорошо|отлично|равно|ещё|еще|правильно)(?=$|[^А-Яа-яЁё])|-таки(?=$|[^А-Яа-яЁё]))/g,
    "$1Всё",
  ],
  // Контекстное снятие омографии для eleven_v4_turbo (комбинируемый акут U+0301 проверен на живом API)
  [/(^|[^А-Яа-яЁё])замок(?=\s+(?:на\s+двер|открыт|закрыт|сломан|заклинил))/g, "$1замо\u0301к"],
  [/(^|[^А-Яа-яЁё])Замок(?=\s+(?:на\s+двер|открыт|закрыт|сломан|заклинил))/g, "$1Замо\u0301к"],
  [/(^|[^А-Яа-яЁё])(это|сколько|тариф|услуга|ремонт|он|она|оно)\s+стоит(?=$|[^А-Яа-яЁё])/gi, "$1$2 сто\u0301ит"],
];

function inferYearCase(preposition: string, suffixWord: string): RussianCase {
  const prep = preposition.trim().toLowerCase();
  const suf = suffixWord.trim().toLowerCase();
  if (suf === "года") return "gen";
  if (prep === "к" || prep === "ко") return "dat";
  if (prep === "с" || prep === "со" || prep === "до" || prep === "от" || prep === "из" || prep === "после" || prep === "начала" || prep === "конца") {
    return "gen";
  }
  if (prep === "в" || prep === "во" || prep === "о" || prep === "об" || prep === "при" || suf === "году") {
    return "prep";
  }
  return "nom";
}

function normalizeRussianTextForTts(input: string): string {
  let out = input;

  // 1. Номера телефонов: +7 (999) 123-45-67, +995-599-123-456, 8 (800) 555-35-35
  out = out.replace(/(?:\+\s*)?(?:\d[\d\s()–-]{6,}\d)/g, (match) => {
    const hasPlus = match.trim().startsWith("+");
    const groups = match
      .replace(/^\+/, "")
      .split(/[\s()–-]+/)
      .filter((g) => /\d/.test(g));
    const digitCount = groups.join("").length;
    if (digitCount < 7 || digitCount > 15) return match;
    const spokenGroups = groups.map((g) => speakPhoneGroupRu(g)).filter(Boolean).join(", ");
    return hasPlus ? `плюс ${spokenGroups}` : spokenGroups;
  });

  // 2. Коды заказов / идентификаторы вида A-4092, B-105
  out = out.replace(/\b([A-Za-z])-(\d{2,8})\b/g, (_m, letter: string, digits: string) => {
    const letterWord = LATIN_LETTER_RU[letter.toUpperCase()] ?? letter;
    return `${letterWord}, ${speakDigitsListRu(digits)}`;
  });

  // 3. Годы с предлогами и сокращением «г.» (в 2025 году, к 2026 г., с 2024 г., 2025 год)
  out = out.replace(
    /(?:^|(?<=[\s(«"—–-]))(?:(в|во|к|ко|с|со|до|от|после|за)\s+)?((?:19|20)\d{2})\s*(году|года|год|г\.)(?=$|[\s,.;:!?»")])/gi,
    (_m, prepRaw: string | undefined, yearStr: string, unitRaw: string) => {
      const prep = prepRaw ?? "";
      const year = Number(yearStr);
      const gramCase = inferYearCase(prep, unitRaw);
      const yearWords = russianYearToOrdinalWords(year, gramCase);
      const noun = unitRaw.toLowerCase() === "г." ? YEAR_NOUN_BY_CASE[gramCase] : unitRaw.toLowerCase();
      return prep ? `${prep} ${yearWords} ${noun}` : `${yearWords} ${noun}`;
    },
  );

  // 4. Валюты (14 500 руб., 14 500 ₽, $500, 500$, 200 €, 200 USD)
  out = out.replace(
    /(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)\s*(руб\.|руб|₽)(?=$|[\s,.;:!?»")])/gi,
    (_m, numRaw: string, unitRaw: string, offset: number, full: string) => {
      const num = Number(numRaw.replace(/[\s\u00A0]+/g, ""));
      const word = `${russianIntegerToWords(num, false)} ${selectPluralForm(num, ["рубль", "рубля", "рублей"])}`;
      if (unitRaw.endsWith(".")) {
        const after = full.slice(offset + _m.length);
        const endsSentence = /^\s*$/.test(after) || /^\s+[А-ЯЁA-Z]/.test(after);
        if (endsSentence) return `${word}.`;
      }
      return word;
    },
  );
  out = out.replace(
    /\$\s*(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)|(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)\s*(?:\$|USD\b)/gi,
    (_m, leftNum: string | undefined, rightNum: string | undefined) => {
      const num = Number((leftNum ?? rightNum ?? "0").replace(/[\s\u00A0]+/g, ""));
      return `${russianIntegerToWords(num, false)} ${selectPluralForm(num, ["доллар", "доллара", "долларов"])}`;
    },
  );
  out = out.replace(
    /€\s*(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)|(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)\s*(?:€|EUR\b)/gi,
    (_m, leftNum: string | undefined, rightNum: string | undefined) => {
      const num = Number((leftNum ?? rightNum ?? "0").replace(/[\s\u00A0]+/g, ""));
      return `${russianIntegerToWords(num, false)} евро`;
    },
  );

  // 5. Проценты (12,5%, 12.5%, 15%)
  out = out.replace(/(\d+)[,.](\d+)\s*%/g, (_m, intStr: string, fracStr: string) =>
    russianDecimalToWords(intStr, fracStr, "percent"),
  );
  out = out.replace(/(\d+)\s*%/g, (_m, numRaw: string) => {
    const num = Number(numRaw);
    return `${russianIntegerToWords(num, false)} ${selectPluralForm(num, ["процент", "процента", "процентов"])}`;
  });

  // 6. Площадь (150 м², 150 кв. м., 150 кв.м)
  out = out.replace(
    /(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)\s*(?:м²|кв\.\s*м\.?|кв\.м)(?=$|[\s,.;:!?»")])/gi,
    (_m, numRaw: string) => {
      const num = Number(numRaw.replace(/[\s\u00A0]+/g, ""));
      return `${russianIntegerToWords(num, false)} ${selectPluralForm(num, ["квадратный метр", "квадратных метра", "квадратных метров"])}`;
    },
  );

  // 7. Стандартные русские сокращения с точками
  out = out
    .replace(/(?:^|(?<=[\s(]))и\s+т\.\s*д\./gi, "и так далее")
    .replace(/(?:^|(?<=[\s(]))и\s+т\.\s*п\./gi, "и тому подобное")
    .replace(/(?:^|(?<=[\s(]))т\.\s*д\./gi, "так далее")
    .replace(/(?:^|(?<=[\s(]))т\.\s*п\./gi, "тому подобное")
    .replace(/(?:^|(?<=[\s(]))т\.\s*е\./gi, "то есть")
    .replace(/(?:^|(?<=[\s(]))т\.\s*к\./gi, "так как")
    .replace(/(?:^|(?<=[\s(]))руб\.(?=$|[\s,.;:!?»")])/gi, "рублей")
    .replace(/(?:^|(?<=[\s(]))тыс\.(?=$|[\s,.;:!?»")])/gi, "тысяч")
    .replace(/(?:^|(?<=[\s(]))млн\.?(?=$|[\s,.;:!?»")])/gi, "миллионов")
    .replace(/(?:^|(?<=[\s(]))тел\.(?=$|[\s,.;:!?»")])/gi, "телефон");

  // 8. Доменные аббревиатуры (KPI, CRM, 3D, API...) — без порчи обычных EN-слов (backend, Python, pipeline)
  for (const [pattern, replacement] of DOMAIN_ABBREV_RU) {
    out = out.replace(pattern, replacement);
  }

  // 9. Резервное раскрытие оставшихся десятичных дробей и целых чисел
  out = out.replace(/(^|[^\p{L}\p{N}])(\d+)[,.](\d+)(?=$|[^\p{L}\p{N}])/gu, (_m, lead: string, a: string, b: string) => {
    return `${lead}${russianDecimalToWords(a, b, "generic")}`;
  });
  out = out.replace(
    /(^|[^\p{L}\p{N}])(\d{1,3}(?:[\s\u00A0]\d{3})+|\d+)(?=$|[^\p{L}\p{N}])/gu,
    (_m, lead: string, numRaw: string) => {
      const clean = numRaw.replace(/[\s\u00A0]+/g, "");
      if (clean.length > 9) return `${lead}${speakDigitsListRu(clean)}`;
      return `${lead}${russianIntegerToWords(Number(clean), false)}`;
    },
  );

  // 10. Подстраховка буквы «ё» в однозначных русских словах и контекстах
  for (const [pattern, replacement] of SAFE_YO_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }

  // Сохраняем ведущий/хвостовой пробел для потоковой склейки, схлопывая лишь двойные пробелы внутри
  return out.replace(/[ \t]{2,}/g, " ");
}

/**
 * Детерминированная нормализация текста перед отправкой в TTS.
 * - Для русских и смешанных RU/EN реплик раскрывает телефоны, коды, годы с падежами,
 *   валюты, проценты, сокращения, доменные аббревиатуры и восстанавливает «ё».
 * - Для чисто английских реплик (без кириллицы) сохраняет английский текст нетронутым,
 *   разделяя лишь телефоны с дефисами на группы цифр через запятые.
 */
export function normalizeTextForVoiceTts(text: string): string {
  if (!text) return text;
  const leadingSpace = /^\s/.test(text) ? " " : "";
  const trailingSpace = /\s$/.test(text) ? " " : "";
  const sanitized = sanitizeTextForTts(text);
  if (!sanitized) return "";

  const hasCyrillic = /[А-Яа-яЁё]/.test(sanitized);
  if (!hasCyrillic) {
    const normalizedEn = sanitized.replace(/(?:\+\s*)?(?:\d[\d\s()–-]{6,}\d)/g, (match) => {
      const hasPlus = match.trim().startsWith("+");
      const groups = match
        .replace(/^\+/, "")
        .split(/[\s()–-]+/)
        .filter((g) => /\d/.test(g));
      const digitCount = groups.join("").length;
      if (digitCount < 7 || digitCount > 15) return match;
      const spokenGroups = groups.map((g) => g.split("").join(" ")).join(", ");
      return hasPlus ? `plus ${spokenGroups}` : spokenGroups;
    });
    return `${leadingSpace}${normalizedEn}${trailingSpace}`;
  }
  return `${leadingSpace}${normalizeRussianTextForTts(sanitized)}${trailingSpace}`;
}
