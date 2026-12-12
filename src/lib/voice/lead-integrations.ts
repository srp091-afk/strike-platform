import {
  escapeHtml,
  isValidEmail,
  MAX_EMAIL_RECIPIENTS,
  parseEmailRecipients,
} from "@/lib/sites/email-lead";

export { isValidEmail, MAX_EMAIL_RECIPIENTS, parseEmailRecipients };

export const VOICE_SHEETS_MODES = ["new_sheet", "existing_table"] as const;
export type VoiceSheetsMode = (typeof VOICE_SHEETS_MODES)[number];

export const DEFAULT_VOICE_NEW_SHEET_NAME = "Заявки STRIKE";
export const DEFAULT_VOICE_EXISTING_SHEET_NAME = "Лист1";

export const VOICE_LEAD_TEMPLATE_VARS = [
  "{agent}",
  "{name}",
  "{phone}",
  "{email}",
  "{summary}",
  "{transcript}",
  "{date}",
  "{source}",
] as const;

export const DEFAULT_VOICE_TELEGRAM_TEMPLATE = `🔥 Новый лид — {agent}

📅 Дата: {date}
👤 Имя: {name}
📞 Телефон: {phone}
✉️ Email: {email}
🌐 Источник: {source}

📝 Резюме диалога:
{summary}

💬 Транскрипт:
{transcript}`;

export const DEFAULT_VOICE_EMAIL_SUBJECT = "Новый лид — {agent}";

export const DEFAULT_VOICE_EMAIL_TEMPLATE = `Новый лид — {agent}

Дата: {date}
Имя: {name}
Телефон: {phone}
Email: {email}
Источник: {source}

Резюме диалога:
{summary}

Транскрипт:
{transcript}`;

export type VoiceLeadTemplateData = {
  agentId: string;
  agentName: string;
  name: string;
  phone: string;
  email: string;
  summary: string;
  transcript: string;
  date: string;
  source: string;
  test?: boolean;
};

const VOICE_VAR_RE = /\{(agent|name|phone|email|summary|transcript|date|source)\}/g;

export function normalizeVoiceSheetsMode(value: unknown): VoiceSheetsMode {
  return value === "existing_table" || value === "existing_sheet" ? "existing_table" : "new_sheet";
}

export function normalizeVoiceSheetName(value: unknown, mode: VoiceSheetsMode): string {
  const fallback = mode === "existing_table" ? DEFAULT_VOICE_EXISTING_SHEET_NAME : DEFAULT_VOICE_NEW_SHEET_NAME;
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 100);
  return cleaned || fallback;
}

/** Проверяет URL веб-приложения Google Apps Script (защита от SSRF). */
export function normalizeGoogleAppsScriptUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001f\s]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "script.google.com") return null;
    if (!url.pathname.includes("/macros/s/") || !url.pathname.endsWith("/exec")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function resolveVoiceEmailRecipients(
  configRecipients?: string | null,
  legacyEmail?: string | null,
): string {
  const primary = typeof configRecipients === "string" ? configRecipients.trim() : "";
  if (primary) return primary.slice(0, 1000);
  const legacy = typeof legacyEmail === "string" ? legacyEmail.trim() : "";
  return legacy.slice(0, 1000);
}

export function isVoiceTelegramEnabled(
  config: { telegram_enabled?: boolean | null; notify_on_lead: boolean },
  telegramChatId: string | null | undefined,
): boolean {
  if (typeof config.telegram_enabled === "boolean") {
    return config.telegram_enabled;
  }
  return config.notify_on_lead && Boolean(telegramChatId?.trim());
}

/** Генерирует Google Apps Script для голосового агента (новый лист или действующая таблица по заголовкам). */
export function buildVoiceSheetsAppsScript(options?: { mode?: VoiceSheetsMode; sheetName?: string }): string {
  const mode = normalizeVoiceSheetsMode(options?.mode);
  const sheetName = normalizeVoiceSheetName(options?.sheetName, mode);
  const serializedSheetName = JSON.stringify(sheetName);

  if (mode === "existing_table") {
    return `function doPost(e) {
  var SHEET_NAME = ${serializedSheetName};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: 'Лист "' + SHEET_NAME + '" не найден в таблице' })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  var data = JSON.parse(e.postData.contents);
  var lastCol = sheet.getLastColumn();
  var headers = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  var hasHeaders = headers.some(function (cell) {
    return String(cell || '').trim() !== '';
  });

  if (sheet.getLastRow() === 0 || !hasHeaders) {
    sheet.appendRow(['Дата', 'Агент', 'Имя', 'Телефон', 'Email', 'Резюме диалога', 'Транскрипт', 'Источник']);
    sheet.appendRow([
      data.date || '',
      data.agent || '',
      data.name || '',
      data.phone || '',
      data.email || '',
      data.summary || '',
      data.transcript || '',
      data.source || ''
    ]);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  var row = headers.map(function (header) {
    return mapHeaderToValue(String(header || ''), data);
  });
  sheet.appendRow(row);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}

function mapHeaderToValue(header, data) {
  var h = header.toLowerCase().trim();
  if (!h) return '';
  if (h.indexOf('email') !== -1 || h.indexOf('e-mail') !== -1 || h.indexOf('почта') !== -1 || h.indexOf('mail') !== -1) {
    return data.email || '';
  }
  if (h.indexOf('телефон') !== -1 || h.indexOf('phone') !== -1 || h.indexOf('тел') !== -1 || h.indexOf('номер') !== -1) {
    return data.phone || '';
  }
  if (h.indexOf('дата') !== -1 || h.indexOf('date') !== -1 || h.indexOf('время') !== -1 || h.indexOf('time') !== -1 || h.indexOf('created') !== -1) {
    return data.date || '';
  }
  if (h.indexOf('транскрипт') !== -1 || h.indexOf('диалог') !== -1 || h.indexOf('переписк') !== -1 || h.indexOf('transcript') !== -1) {
    return data.transcript || '';
  }
  if (h.indexOf('резюме') !== -1 || h.indexOf('summary') !== -1 || h.indexOf('комментар') !== -1 || h.indexOf('суть') !== -1 || h.indexOf('заявк') !== -1 || h.indexOf('детали') !== -1 || h.indexOf('notes') !== -1) {
    return data.summary || '';
  }
  if (h.indexOf('агент') !== -1 || h.indexOf('agent') !== -1 || h.indexOf('бот') !== -1 || h.indexOf('менеджер') !== -1) {
    return data.agent || '';
  }
  if (h.indexOf('источник') !== -1 || h.indexOf('сайт') !== -1 || h.indexOf('source') !== -1 || h.indexOf('site') !== -1 || h.indexOf('url') !== -1) {
    return data.source || '';
  }
  if (h.indexOf('имя') !== -1 || h.indexOf('name') !== -1 || h.indexOf('клиент') !== -1 || h.indexOf('фио') !== -1) {
    return data.name || '';
  }
  return '';
}`;
  }

  return `function doPost(e) {
  var SHEET_NAME = ${serializedSheetName};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  var data = JSON.parse(e.postData.contents);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Дата', 'Агент', 'Имя', 'Телефон', 'Email', 'Резюме диалога', 'Транскрипт', 'Источник']);
  }
  sheet.appendRow([
    data.date || '',
    data.agent || '',
    data.name || '',
    data.phone || '',
    data.email || '',
    data.summary || '',
    data.transcript || '',
    data.source || ''
  ]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}`;
}

function buildTemplateVars(lead: VoiceLeadTemplateData): Record<string, string> {
  return {
    agent: lead.agentName.trim() || "Голосовой агент",
    name: lead.name.trim(),
    phone: lead.phone.trim(),
    email: lead.email.trim(),
    summary: lead.summary.trim(),
    transcript: lead.transcript.trim(),
    date: lead.date.trim() || new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }),
    source: lead.source.trim(),
  };
}

function selectVoiceTemplateLines(source: string, vars: Record<string, string>): string[] {
  const rows = source.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const line = rows[index] ?? "";
    const next = rows[index + 1]?.trim() ?? "";
    if (!vars.summary && /резюме диалога/i.test(line) && next === "{summary}") continue;
    if (!vars.transcript && /транскрипт/i.test(line) && next === "{transcript}") continue;

    const tokens = [...line.matchAll(VOICE_VAR_RE)];
    if (tokens.length > 0 && tokens.every((token) => !vars[token[1] ?? ""])) continue;
    kept.push(line);
  }

  return collapseVoiceBlankLines(kept);
}

function collapseVoiceBlankLines(lines: string[]): string[] {
  const result: string[] = [];
  for (const line of lines) {
    const isBlank = !line.trim();
    if (isBlank && (result.length === 0 || !result[result.length - 1]?.trim())) continue;
    result.push(line);
  }
  while (result.length > 0 && !result[result.length - 1]?.trim()) result.pop();
  return result;
}

function formatStaticTelegramChunk(chunk: string): string {
  if (!chunk) return "";
  const match = chunk.match(/^([\s\S]*?)([\p{L}][^:]*:)([\s\S]*)$/u);
  if (!match) return escapeHtml(chunk);
  return `${escapeHtml(match[1] ?? "")}<b>${escapeHtml(match[2] ?? "")}</b>${escapeHtml(match[3] ?? "")}`;
}

function renderTelegramLine(line: string, vars: Record<string, string>): string {
  if (!line.trim()) return "";
  const tokens = [...line.matchAll(VOICE_VAR_RE)];
  if (tokens.length === 0) return formatStaticTelegramChunk(line);

  let html = "";
  let cursor = 0;
  for (const token of tokens) {
    const key = token[1] ?? "";
    const start = token.index ?? 0;
    html += formatStaticTelegramChunk(line.slice(cursor, start));
    html += escapeHtml(vars[key] ?? "");
    cursor = start + token[0].length;
  }
  html += formatStaticTelegramChunk(line.slice(cursor));
  if (line.includes("Новый лид") && line.includes("{agent}")) return `<b>${html}</b>`;
  return html;
}

/** Рендерит HTML-сообщение для Telegram с безопасным экранированием и фолбэком на дефолтный шаблон. */
export function renderVoiceTelegramMessage(template: string | undefined, lead: VoiceLeadTemplateData): string {
  const vars = buildTemplateVars(lead);
  const source = template?.trim() || DEFAULT_VOICE_TELEGRAM_TEMPLATE;
  const lines = selectVoiceTemplateLines(source, vars);
  const body = lines.map((line) => renderTelegramLine(line, vars)).join("\n");
  const full = lead.test ? `<i>Тестовое уведомление голосового агента STRIKE.</i>\n\n${body}` : body;
  return full.slice(0, 3900);
}

function formatStaticEmailChunk(chunk: string): string {
  if (!chunk) return "";
  const match = chunk.match(/^([\s\S]*?)([\p{L}][^:]*:)([\s\S]*)$/u);
  if (!match) return escapeHtml(chunk);
  return `${escapeHtml(match[1] ?? "")}<span style="color:#71717a;">${escapeHtml(match[2] ?? "")}</span>${escapeHtml(match[3] ?? "")}`;
}

function renderEmailValueHtml(key: string, value: string): string {
  if (key === "email" && isValidEmail(value)) {
    const clean = value.trim();
    return `<a href="mailto:${escapeHtml(clean)}" style="color:#18181b;text-decoration:underline;">${escapeHtml(clean)}</a>`;
  }
  if (key === "phone") {
    const telHref = value.replace(/[^\d+]/g, "");
    if (telHref.length >= 5) {
      return `<a href="tel:${escapeHtml(telHref)}" style="color:#18181b;font-weight:600;text-decoration:none;">${escapeHtml(value)}</a>`;
    }
  }
  if (key === "transcript") {
    const cleanRows = value
      .split("\n")
      .map((row) => row.trim())
      .filter(Boolean)
      .map((row) => `<div style="padding:3px 0;font-size:13px;line-height:1.5;color:#27272a;">${escapeHtml(row)}</div>`)
      .join("");
    if (!cleanRows) return "";
    return `<div style="margin:6px 0;padding:10px 12px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;">${cleanRows}</div>`;
  }
  if (key === "summary") {
    return `<div style="margin:4px 0;padding:8px 12px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;font-size:13.5px;line-height:1.5;color:#18181b;">${escapeHtml(value)}</div>`;
  }
  return `<span style="color:#18181b;font-weight:500;">${escapeHtml(value)}</span>`;
}

function renderEmailHtmlLine(line: string, vars: Record<string, string>): string {
  if (!line.trim()) return `<div style="height:10px;"></div>`;
  const tokens = [...line.matchAll(VOICE_VAR_RE)];
  if (tokens.length === 0) {
    return `<div style="padding:3px 0;font-size:14px;line-height:1.55;color:#3f3f46;">${formatStaticEmailChunk(line)}</div>`;
  }

  let html = "";
  let cursor = 0;
  for (const token of tokens) {
    const key = token[1] ?? "";
    const start = token.index ?? 0;
    html += formatStaticEmailChunk(line.slice(cursor, start));
    html += renderEmailValueHtml(key, vars[key] ?? "");
    cursor = start + token[0].length;
  }
  html += formatStaticEmailChunk(line.slice(cursor));
  return `<div style="padding:3px 0;font-size:14px;line-height:1.55;color:#18181b;">${html}</div>`;
}

/** Рендерит тему, текстовую и HTML-версию Email-уведомления для голосового агента. */
export function renderVoiceLeadEmail(options: {
  subject?: string;
  template?: string;
  lead: VoiceLeadTemplateData;
}): {
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
} {
  const vars = buildTemplateVars(options.lead);
  const subjectSource = options.subject?.trim() || DEFAULT_VOICE_EMAIL_SUBJECT;
  const rawSubject = subjectSource
    .replace(VOICE_VAR_RE, (_full, key: string) => vars[key] ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim() || "Новый лид";
  const subject = (
    options.lead.test && !/^\[Тест\]/i.test(rawSubject) ? `[Тест] ${rawSubject}` : rawSubject
  ).slice(0, 180);

  const templateSource = options.template?.trim() || DEFAULT_VOICE_EMAIL_TEMPLATE;
  const lines = selectVoiceTemplateLines(templateSource, vars);

  const textBody = lines
    .map((line) => (line.trim() ? line.replace(VOICE_VAR_RE, (_full, key: string) => vars[key] ?? "") : ""))
    .join("\n");
  const text = options.lead.test ? `Тестовое письмо голосового агента STRIKE.\n\n${textBody}` : textBody;

  const crmUrl = `https://strikeplatform.io/crm?agentId=${encodeURIComponent(options.lead.agentId)}`;
  const testBanner = options.lead.test
    ? `<tr><td style="padding:18px 24px 0;"><div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fef3c7;border:1px solid #fde68a;font-size:11px;font-weight:600;color:#92400e;">Тестовое письмо голосового агента STRIKE</div></td></tr>`
    : "";
  const bodyBlocks = lines.map((line) => renderEmailHtmlLine(line, vars)).join("");

  const html = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:14px;">
      ${testBanner}
      <tr><td style="padding:20px 24px 10px;font-size:18px;font-weight:700;line-height:1.35;color:#18181b;border-bottom:1px solid #f4f4f5;">${escapeHtml(subject)}</td></tr>
      <tr><td style="padding:14px 24px 6px;">${bodyBlocks}</td></tr>
      <tr><td style="padding:14px 24px 20px;"><a href="${escapeHtml(crmUrl)}" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#18181b;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;">Открыть заявку в CRM</a></td></tr>
      <tr><td style="padding:12px 24px 18px;border-top:1px solid #f4f4f5;font-size:12px;color:#a1a1aa;">STRIKE</td></tr>
    </table>
  </body>
</html>`;

  const replyTo = isValidEmail(vars.email) ? vars.email : undefined;
  return { subject, text, html, ...(replyTo ? { replyTo } : {}) };
}
