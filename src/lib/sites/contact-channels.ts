import type { ContactChannelIconKey } from "@/lib/sites/contact-channel-icons";
import { SITE_DICTIONARIES, getSiteDictionary, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";

export type MessengerOption = { id: string; label: string; icon?: ContactChannelIconKey };

export const DEFAULT_MESSENGER_OPTIONS: MessengerOption[] = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "telegram", label: "Telegram" },
  { id: "phone", label: "Звонок" },
];

export const MESSENGER_PRESETS: MessengerOption[] = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "telegram", label: "Telegram" },
  { id: "viber", label: "Viber" },
  { id: "wechat", label: "WeChat" },
  { id: "line", label: "LINE" },
  { id: "phone", label: "Звонок" },
];

export function defaultMessengerOptions(language: SiteLanguage = "ru"): MessengerOption[] {
  const dict = getSiteDictionary(language);
  return [
    { id: "whatsapp", label: "WhatsApp" },
    { id: "telegram", label: "Telegram" },
    { id: "phone", label: dict.messengerPhone },
  ];
}

export function messengerPresets(language: SiteLanguage = "ru"): MessengerOption[] {
  const dict = getSiteDictionary(language);
  return [
    { id: "whatsapp", label: "WhatsApp" },
    { id: "telegram", label: "Telegram" },
    { id: "viber", label: "Viber" },
    { id: "wechat", label: "WeChat" },
    { id: "line", label: "LINE" },
    { id: "phone", label: dict.messengerPhone },
  ];
}

const LOCALIZED_PHONE_WORDS = Object.values(SITE_DICTIONARIES).map((dict) => dict.messengerPhone);
const CHANNEL_WORDS = ["WhatsApp", "Telegram", "Viber", "WeChat", "LINE", "Звонок", "звонку", "звонок", ...LOCALIZED_PHONE_WORDS];

const LEGACY_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  phone: "Звонок",
};

const CHANNEL_TONES: Record<string, string> = {
  whatsapp: "bg-[#e8f8ef] text-[#0f766e]",
  telegram: "bg-[#e7f5fd] text-[#0369a1]",
  viber: "bg-[#f3e8ff] text-[#6d28d9]",
  wechat: "bg-[#d1fae5] text-[#047857]",
};

export const DEFAULT_TELEGRAM_TEMPLATE = `🔥 Новая заявка — {site}

👤 Имя: {name}
📞 Телефон: {phone}
✉️ Email: {email}
💬 Способ связи: {messenger}

📋 Ответы квиза:
{answers}
🎁 Бонус: {bonus}

🔗 {crm_url}`;

export function resolveMessengerOptions(lead: { messengerOptions?: MessengerOption[] | undefined }, language: SiteLanguage = "ru"): MessengerOption[] {
  const lang = normalizeSiteLanguage(language);
  const custom = lead.messengerOptions?.filter((item) => item.id.trim() || item.label.trim()).slice(0, 6);
  return custom && custom.length > 0 ? custom : defaultMessengerOptions(lang);
}

export function sameMessengerOptions(left: MessengerOption[], right: MessengerOption[]) {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.id === right[index]?.id &&
        item.label === right[index]?.label &&
        (item.icon ?? undefined) === (right[index]?.icon ?? undefined),
    )
  );
}

export function adaptContactCta(cta: string, label: string, options: MessengerOption[]) {
  const channel = label.trim();
  if (!channel) return cta;
  if (cta.includes("{channel}")) return cta.replaceAll("{channel}", channel);
  const words = [...new Set([...options.map((item) => item.label.trim()), ...CHANNEL_WORDS].filter(Boolean))].sort((a, b) => b.length - a.length);
  const pattern = words.map(escapeRegExp).join("|");
  if (!pattern || !new RegExp(pattern, "i").test(cta)) return cta;
  return cta.replace(new RegExp(pattern, "gi"), channel);
}

export function channelAppearance(value: string) {
  const raw = value.trim();
  const label = LEGACY_LABELS[raw.toLowerCase()] ?? raw;
  const tone = CHANNEL_TONES[label.toLowerCase()] ?? "bg-[#f4f4f5] text-[#52525b]";
  return { label, tone };
}

export function renderTelegramNotice(template: string, lead: {
  siteTitle: string;
  siteId: string;
  name: string;
  phone: string;
  email: string;
  messenger: string;
  answers: Array<{ questionTitle: string; answerText: string; fileUrl?: string; fileName?: string }>;
  bonus: string;
}) {
  const source = template.trim() || DEFAULT_TELEGRAM_TEMPLATE;
  const vars: Record<string, string> = {
    site: lead.siteTitle || "Сайт",
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    messenger: lead.messenger,
    answers: formatAnswers(lead.answers),
    bonus: lead.bonus.trim(),
    crm_url: `https://strikeplatform.io/crm?siteId=${lead.siteId}`,
  };
  const rows = source.split("\n");
  const rendered: string[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const line = rows[index] ?? "";
    const next = rows[index + 1]?.trim() ?? "";
    if (!vars.answers && /ответы квиза/i.test(line) && next === "{answers}") continue;
    const html = renderLine(line, vars);
    if (html === null) continue;
    rendered.push(html);
  }
  return rendered.join("\n");
}

function formatAnswers(answers: Array<{ questionTitle: string; answerText: string; fileUrl?: string; fileName?: string }>) {
  return answers.flatMap((item) => {
    const lines: string[] = [];
    if (item.questionTitle || item.answerText) lines.push(`• ${esc(readable(item.questionTitle || "Вопрос"))}: ${esc(readable(item.answerText || "—"))}`);
    if (item.fileUrl && /^https:\/\//i.test(item.fileUrl)) lines.push(`📎 <b>Файл:</b> <a href="${escAttr(item.fileUrl)}">${esc(item.fileName || "Открыть файл")}</a>`);
    return lines;
  }).join("\n");
}

function renderLine(line: string, vars: Record<string, string>) {
  const tokens = [...line.matchAll(/\{(site|name|phone|email|messenger|answers|bonus|crm_url)\}/g)];
  if (tokens.length > 0 && tokens.every((token) => !vars[token[1] ?? ""])) return null;
  if (!tokens.length) {
    if (!line.trim()) return "";
    return formatStatic(line);
  }
  let html = "";
  let cursor = 0;
  for (const token of tokens) {
    const key = token[1] ?? "";
    html += formatStatic(line.slice(cursor, token.index));
    html += renderValue(key, vars[key] ?? "");
    cursor = (token.index ?? 0) + token[0].length;
  }
  html += formatStatic(line.slice(cursor));
  if (line.includes("Новая заявка") && line.includes("{site}")) return `<b>${html}</b>`;
  return html;
}

function renderValue(key: string, value: string) {
  if (key === "crm_url") return `<a href="${escAttr(value)}">Открыть заявку в CRM</a>`;
  if (key === "answers") return value;
  return esc(value);
}

function formatStatic(chunk: string) {
  if (!chunk) return "";
  const match = chunk.match(/^([\s\S]*?)([\p{L}][^:]*:)([\s\S]*)$/u);
  if (!match) return esc(chunk);
  return `${esc(match[1] ?? "")}<b>${esc(match[2] ?? "")}</b>${esc(match[3] ?? "")}`;
}

function readable(value: string) {
  return value.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function esc(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escAttr(value: string) {
  return esc(value).replace(/"/g, "&quot;");
}
