export type HumanizeTone = "calm_business" | "casual_messenger" | "very_informal";

export type HumanizeSettings = {
  enabled: boolean;
  tone: HumanizeTone;
  cleanTypography: boolean;
  useBrackets: boolean;
  banAiCliches: boolean;
  dropTrailingDots: boolean;
  lowercaseStart: boolean;
};

export const DEFAULT_HUMANIZE: HumanizeSettings = {
  enabled: false,
  tone: "casual_messenger",
  cleanTypography: true,
  useBrackets: true,
  banAiCliches: true,
  dropTrailingDots: true,
  lowercaseStart: false,
};

const TONES = new Set<HumanizeTone>(["calm_business", "casual_messenger", "very_informal"]);

/** Пример для карточки настроек: типичный ответ модели и то, что уйдёт в мессенджер. */
export const HUMANIZE_PREVIEW_BEFORE = "Отличный вопрос. Цена — **«5 000»**.";

const CLICHES = [
  "справедливый вопрос",
  "отличный вопрос",
  "хорошее замечание",
  "понимаю вашу позицию",
  "понимаю вашу обеспокоенность",
  "спасибо за обратную связь",
  "буду рад помочь",
  "если у вас возникнут вопросы",
  "с моей стороны было некорректно",
];

const PROTECTED_START =
  /^(whatsapp|google|meta|crm|seo|ai|instagram|telegram|facebook|youtube|tiktok|strike)\b/i;

export function readHumanize(value: unknown): HumanizeSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_HUMANIZE };
  const row = value as Record<string, unknown>;
  const tone = typeof row.tone === "string" && TONES.has(row.tone as HumanizeTone) ? (row.tone as HumanizeTone) : DEFAULT_HUMANIZE.tone;
  return {
    enabled: row.enabled === true,
    tone,
    cleanTypography: row.cleanTypography !== false,
    useBrackets: row.useBrackets !== false,
    banAiCliches: row.banAiCliches !== false,
    dropTrailingDots: row.dropTrailingDots !== false,
    lowercaseStart: row.lowercaseStart === true,
  };
}

export function humanizePrompt(settings: HumanizeSettings) {
  if (!settings.enabled) return "";
  const tone =
    settings.tone === "calm_business"
      ? "Тон: спокойный и деловой, но простыми словами. Без канцелярита, официоза и шаблонной вежливости."
      : settings.tone === "very_informal"
        ? "Тон: максимально свой. Кратко и разговорно, как в личке с коллегой."
        : "Тон: неформальный мессенджер. Живые короткие фразы и естественный ритм переписки.";
  const lines = [
    "ПРИОРИТЕТ ВЫШЕ РОЛИ: форму ответа подчини этому блоку. Роль, факты и запреты владельца не отменяй.",
    "Пиши так, как живой человек печатает пальцами в WhatsApp или Telegram. Ответ — 1–3 коротких естественных фразы, без структуры «вступление → 3 аргумента → формальный вопрос в конце». Не повторяй вопрос собеседника и не поддакивай шаблонно.",
    tone,
  ];
  if (settings.banAiCliches) {
    lines.push(
      "Строго запрещены фразы «Справедливый вопрос», «Отличный вопрос», «Хорошее замечание», «Понимаю вашу позицию», «Понимаю вашу обеспокоенность», «Спасибо за обратную связь», «Буду рад помочь», «Если у вас возникнут вопросы» и излишне вежливые самооправдания («с моей стороны было некорректно»). Отвечай по-человечески, спокойно и на равных.",
    );
  }
  if (settings.cleanTypography) {
    lines.push("Никогда не используй длинное тире, кавычки-ёлочки, нумерованные или маркированные списки без явной просьбы и Markdown (** , ###).");
  }
  if (settings.useBrackets) {
    lines.push(
      "Если диалог идёт на русском, украинском или белорусском, иногда смягчай тон одной скобкой ) — примерно в 1 сообщении из 2–3, только где это уместно по эмоции. Не в каждом сообщении, без ))) и без жёлтых эмодзи. Если клиент пишет на английском, польском, иврите или другом языке — скобку ) не ставь.",
    );
  }
  if (settings.lowercaseStart) {
    lines.push("В коротких бытовых репликах можно начинать со строчной буквы, например «понял, гляну».");
  }
  if (settings.dropTrailingDots) {
    lines.push("В короткой реплике не ставь точку в конце. Знаки ? и ! оставляй.");
  }
  return lines.join("\n");
}

/** Стабильное превью для карточки: те же правила, без случайного регистра между рендерами. */
export function humanizePreview(settings: HumanizeSettings) {
  return humanizeText(HUMANIZE_PREVIEW_BEFORE, { ...settings, enabled: true }, () => (settings.lowercaseStart ? 0 : 1));
}

export function humanizeText(text: string, settings: HumanizeSettings, random: () => number = Math.random) {
  if (!settings.enabled || !text) return text;
  let out = text;
  if (settings.banAiCliches) out = stripCliches(out);
  if (settings.cleanTypography) out = cleanTypography(out);
  if (settings.dropTrailingDots) out = dropTrailingDot(out);
  if (settings.lowercaseStart) out = maybeLowercase(out, random);
  return out.trim();
}

function stripCliches(text: string) {
  let out = text;
  for (const source of CLICHES) {
    out = out.replace(new RegExp(`${source}(?:\\s*[,.!?])?(?:\\s*[—–]\\s*|\\s+-\\s+)?`, "gi"), " ");
  }
  return out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([.!?])/g, "$1").trim();
}

function cleanTypography(text: string) {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/[—–]/g, "-")
    .replace(/[«»]/g, '"')
    .replace(/\){3,}(?=\s*$)/g, ")");
}

function dropTrailingDot(text: string) {
  const trimmed = text.trimEnd();
  if (trimmed.length === 0 || trimmed.length >= 140 || !trimmed.endsWith(".")) return text;
  if (trimmed.endsWith("...") || trimmed.endsWith("…")) return text;
  const last = trimmed.split(/\s/).pop() ?? "";
  if (/^(https?:\/\/|www\.)\S+$/i.test(last)) return text;
  const cut = trimmed.slice(0, -1).trimEnd();
  if (!cut) return text;
  return text.endsWith(trimmed) ? `${text.slice(0, text.length - trimmed.length)}${cut}` : cut;
}

function maybeLowercase(text: string, random: () => number) {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 60) return text;
  if (random() >= 0.4) return text;
  const first = trimmed[0] ?? "";
  if (!/\p{L}/u.test(first) || first === first.toLocaleLowerCase("ru-RU")) return text;
  const word = trimmed.split(/\s/)[0] ?? "";
  if (PROTECTED_START.test(word) || /^[A-Z]{2,}/.test(word)) return text;
  const next = first.toLocaleLowerCase("ru-RU") + trimmed.slice(1);
  const start = text.indexOf(trimmed);
  return `${text.slice(0, start)}${next}`;
}
