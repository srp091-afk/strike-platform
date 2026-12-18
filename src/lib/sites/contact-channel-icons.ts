export const CONTACT_CHANNEL_ICON_KEYS = [
  "whatsapp",
  "telegram",
  "viber",
  "wechat",
  "line",
  "phone",
  "email",
  "sms",
  "instagram",
  "messenger",
  "signal",
  "none",
] as const;

export type ContactChannelIconKey = (typeof CONTACT_CHANNEL_ICON_KEYS)[number];

export const CONTACT_CHANNEL_ICON_OPTIONS: readonly { key: ContactChannelIconKey; label: string }[] = [
  { key: "whatsapp", label: "WhatsApp" },
  { key: "telegram", label: "Telegram" },
  { key: "viber", label: "Viber" },
  { key: "wechat", label: "WeChat" },
  { key: "line", label: "LINE" },
  { key: "phone", label: "Звонок" },
  { key: "email", label: "Email" },
  { key: "sms", label: "SMS" },
  { key: "instagram", label: "Instagram" },
  { key: "messenger", label: "Messenger" },
  { key: "signal", label: "Signal" },
  { key: "none", label: "Без иконки" },
];

const KEY_SET = new Set<string>(CONTACT_CHANNEL_ICON_KEYS);

export function isContactChannelIconKey(value: unknown): value is ContactChannelIconKey {
  return typeof value === "string" && KEY_SET.has(value);
}

const KEYWORD_RULES: ReadonlyArray<{ key: Exclude<ContactChannelIconKey, "none">; pattern: RegExp }> = [
  { key: "whatsapp", pattern: /\b(whatsapp|wa)\b|whats\s*app|ватсап|вотсап/i },
  { key: "telegram", pattern: /\b(telegram|tg)\b|телеграм|\bтг\b/i },
  { key: "viber", pattern: /\bviber\b|вайбер/i },
  { key: "wechat", pattern: /\bwechat\b|we\s*chat|вичат/i },
  { key: "line", pattern: /\bline\b/i },
  { key: "instagram", pattern: /\b(instagram|insta|ig)\b|инстаграм/i },
  { key: "messenger", pattern: /\b(messenger|facebook|fb)\b|мессенджер/i },
  { key: "signal", pattern: /\bsignal\b|сигнал/i },
  { key: "email", pattern: /\b(e-?mail|mail)\b|почт|емейл|имэйл/i },
  { key: "sms", pattern: /\bsms\b|смс|сообщен|sprava|zprava|text\s*message/i },
  {
    key: "phone",
    pattern:
      /telefon|phone|\bcall\b|звон|позвон|\bтел\b|дзвин|hovor|anruf|appel|llamad|chamad|arama|polaczeni|ზარ|مكالمة/i,
  },
];

function normalizeForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function matchText(raw: string): ContactChannelIconKey | null {
  const normalized = normalizeForMatch(raw);
  if (!normalized) return null;
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(normalized)) return rule.key;
  }
  return null;
}

/** Подбирает иконку канала связи по локализованному названию (или fallback ID). */
export function inferContactChannelIcon(label: string, fallbackId?: string): ContactChannelIconKey {
  const byLabel = matchText(label);
  if (byLabel) return byLabel;
  if (fallbackId) {
    const byId = matchText(fallbackId);
    if (byId) return byId;
  }
  return "none";
}

/** Возвращает явно заданную иконку канала или автоматически выведенную по названию. */
export function resolveContactChannelIcon(option: {
  id?: string;
  label: string;
  icon?: ContactChannelIconKey;
}): ContactChannelIconKey {
  if (option.icon && isContactChannelIconKey(option.icon)) {
    return option.icon;
  }
  return inferContactChannelIcon(option.label, option.id);
}
