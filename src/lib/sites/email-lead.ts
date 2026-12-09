export type SiteLeadEmailAnswer = {
  questionTitle: string;
  answerText: string;
  fileUrl?: string;
  fileName?: string;
};

export type SiteLeadEmailData = {
  siteId: string;
  siteTitle: string;
  name: string;
  phone: string;
  email: string;
  messenger: string;
  answers: SiteLeadEmailAnswer[];
  bonus: string;
  test?: boolean;
};

export const MAX_EMAIL_RECIPIENTS = 10;

export const DEFAULT_EMAIL_SUBJECT = "Новая заявка — {site}";

export const DEFAULT_EMAIL_TEMPLATE = `Новая заявка — {site}

Имя: {name}
Телефон: {phone}
Email: {email}
Способ связи: {messenger}

Ответы квиза:
{answers}
Бонус: {bonus}

Открыть в CRM: {crm_url}`;

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[a-zA-Z]{2,63}$/;
const TOKEN_RE = /\{(site|name|phone|email|messenger|answers|bonus|crm_url)\}/g;

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 4 || trimmed.length > 254) return false;
  if (/[\r\n\t\s]/.test(trimmed)) return false;
  if (!EMAIL_RE.test(trimmed)) return false;
  const atIndex = trimmed.indexOf("@");
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (!local || !domain || local.length > 64) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  return !domain.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-"));
}

export function parseEmailRecipients(raw: string): {
  valid: string[];
  invalid: string[];
  truncated: boolean;
} {
  const tokens = raw
    .split(/[,;\r\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const valid: string[] = [];
  const validSeen = new Set<string>();
  const invalid: string[] = [];
  const invalidSeen = new Set<string>();
  let truncated = false;

  for (const token of tokens) {
    const normalized = token.toLowerCase();
    if (isValidEmail(normalized)) {
      if (validSeen.has(normalized)) continue;
      validSeen.add(normalized);
      if (valid.length < MAX_EMAIL_RECIPIENTS) {
        valid.push(normalized);
      } else {
        truncated = true;
      }
      continue;
    }
    if (!invalidSeen.has(normalized)) {
      invalidSeen.add(normalized);
      invalid.push(token);
    }
  }

  return { valid, invalid, truncated };
}

export function renderSiteLeadEmail(options: {
  subject?: string;
  template?: string;
  lead: SiteLeadEmailData;
}): {
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
} {
  const { lead } = options;
  const crmUrl = `https://strikeplatform.io/crm?siteId=${lead.siteId}`;
  const vars: Record<string, string> = {
    site: lead.siteTitle.trim() || "Сайт",
    name: lead.name.trim(),
    phone: lead.phone.trim(),
    email: lead.email.trim(),
    messenger: lead.messenger.trim(),
    answers: formatAnswersText(lead.answers),
    bonus: lead.bonus.trim(),
    crm_url: crmUrl,
  };

  const subject = renderSubject(options.subject, vars, Boolean(lead.test));
  const templateSource = options.template?.trim() || DEFAULT_EMAIL_TEMPLATE;
  const lines = selectTemplateLines(templateSource, vars);

  const textBody = collapseBlankLines(lines.map((line) => renderTextLine(line, vars))).join("\n");
  const text = lead.test ? `Тестовое письмо из Студии STRIKE.\n\n${textBody}` : textBody;

  const html = renderHtmlDocument({
    subject,
    lines,
    vars,
    answers: lead.answers,
    crmUrl,
    test: Boolean(lead.test),
  });

  const leadEmail = lead.email.trim();
  const replyTo = isValidEmail(leadEmail) ? leadEmail : undefined;

  return { subject, text, html, ...(replyTo ? { replyTo } : {}) };
}

function renderSubject(template: string | undefined, vars: Record<string, string>, test: boolean): string {
  const source = template?.trim() || DEFAULT_EMAIL_SUBJECT;
  const substituted = source.replace(/\{(site|name|phone|email|messenger|bonus)\}/g, (_full, key: string) => vars[key] ?? "");
  const clean = substituted.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim() || "Новая заявка";
  const withPrefix = test && !/^\[Тест\]/i.test(clean) ? `[Тест] ${clean}` : clean;
  return withPrefix.slice(0, 180);
}

function selectTemplateLines(source: string, vars: Record<string, string>): string[] {
  const rows = source.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const line = rows[index] ?? "";
    const next = rows[index + 1]?.trim() ?? "";
    if (!vars.answers && /ответы квиза/i.test(line) && next === "{answers}") continue;
    const tokens = [...line.matchAll(TOKEN_RE)];
    if (tokens.length > 0 && tokens.every((token) => !vars[token[1] ?? ""])) continue;
    kept.push(line);
  }

  return kept;
}

function collapseBlankLines(lines: string[]): string[] {
  const result: string[] = [];
  for (const line of lines) {
    const isBlank = !line.trim();
    if (isBlank && (result.length === 0 || !result[result.length - 1]?.trim())) continue;
    result.push(line);
  }
  while (result.length > 0 && !result[result.length - 1]?.trim()) result.pop();
  return result;
}

function renderTextLine(line: string, vars: Record<string, string>): string {
  if (!line.trim()) return "";
  return line.replace(TOKEN_RE, (_full, key: string) => vars[key] ?? "");
}

function formatAnswersText(answers: SiteLeadEmailAnswer[]): string {
  return answers
    .flatMap((item) => {
      const rows: string[] = [];
      if (item.questionTitle || item.answerText) {
        rows.push(`• ${readable(item.questionTitle || "Вопрос")}: ${readable(item.answerText || "—")}`);
      }
      const safeUrl = sanitizeHttpUrl(item.fileUrl);
      if (safeUrl) {
        rows.push(`  Файл: ${readable(item.fileName || "Открыть файл")} — ${safeUrl}`);
      }
      return rows;
    })
    .join("\n");
}

function formatAnswersHtml(answers: SiteLeadEmailAnswer[]): string {
  const items = answers.flatMap((item) => {
    const rows: string[] = [];
    if (item.questionTitle || item.answerText) {
      const q = escapeHtml(readable(item.questionTitle || "Вопрос"));
      const a = escapeHtml(readable(item.answerText || "—"));
      rows.push(
        `<div style="padding:4px 0;font-size:14px;line-height:1.5;color:#18181b;"><span style="color:#71717a;">• ${q}:</span> ${a}</div>`,
      );
    }
    const safeUrl = sanitizeHttpUrl(item.fileUrl);
    if (safeUrl) {
      const label = escapeHtml(readable(item.fileName || "Открыть файл"));
      rows.push(
        `<div style="padding:2px 0 4px 12px;font-size:13px;line-height:1.45;color:#3f3f46;">📎 <a href="${escapeAttr(safeUrl)}" style="color:#b91c1c;text-decoration:underline;">${label}</a></div>`,
      );
    }
    return rows;
  });

  if (items.length === 0) return "";
  return `<div style="margin:6px 0;padding:10px 12px;background:#fafafa;border:1px solid #e4e4e7;border-radius:10px;">${items.join("")}</div>`;
}

function renderHtmlDocument(options: {
  subject: string;
  lines: string[];
  vars: Record<string, string>;
  answers: SiteLeadEmailAnswer[];
  crmUrl: string;
  test: boolean;
}): string {
  const collapsed = collapseBlankLines(options.lines);
  const bodyBlocks = collapsed
    .map((line) => renderHtmlLine(line, options.vars, options.answers))
    .join("");

  const testBanner = options.test
    ? `<tr><td style="padding:18px 24px 0;"><div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fef3c7;border:1px solid #fde68a;font-size:11px;font-weight:600;color:#92400e;">Тестовое письмо из Студии STRIKE</div></td></tr>`
    : "";

  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(options.subject)}</title>
  </head>
  <body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:14px;">
      ${testBanner}
      <tr><td style="padding:20px 24px 10px;font-size:18px;font-weight:700;line-height:1.35;color:#18181b;border-bottom:1px solid #f4f4f5;">${escapeHtml(options.subject)}</td></tr>
      <tr><td style="padding:14px 24px 6px;">${bodyBlocks}</td></tr>
      <tr><td style="padding:14px 24px 20px;"><a href="${escapeAttr(options.crmUrl)}" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#18181b;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;">Открыть заявку в CRM</a></td></tr>
      <tr><td style="padding:12px 24px 18px;border-top:1px solid #f4f4f5;font-size:12px;color:#a1a1aa;">STRIKE</td></tr>
    </table>
  </body>
</html>`;
}

function renderHtmlLine(
  line: string,
  vars: Record<string, string>,
  answers: SiteLeadEmailAnswer[],
): string {
  if (!line.trim()) return `<div style="height:10px;"></div>`;

  const tokens = [...line.matchAll(TOKEN_RE)];
  if (tokens.length === 0) {
    return `<div style="padding:3px 0;font-size:14px;line-height:1.55;color:#3f3f46;">${formatStaticHtml(line)}</div>`;
  }

  let html = "";
  let cursor = 0;
  for (const token of tokens) {
    const key = token[1] ?? "";
    const start = token.index ?? 0;
    html += formatStaticHtml(line.slice(cursor, start));
    html += renderHtmlValue(key, vars[key] ?? "", answers);
    cursor = start + token[0].length;
  }
  html += formatStaticHtml(line.slice(cursor));

  return `<div style="padding:3px 0;font-size:14px;line-height:1.55;color:#18181b;">${html}</div>`;
}

function renderHtmlValue(
  key: string,
  value: string,
  answers: SiteLeadEmailAnswer[],
): string {
  if (key === "answers") return formatAnswersHtml(answers);
  if (key === "crm_url") {
    return `<a href="${escapeAttr(value)}" style="color:#b91c1c;font-weight:600;text-decoration:underline;">Открыть заявку в CRM</a>`;
  }
  if (key === "email" && isValidEmail(value)) {
    const clean = value.trim();
    return `<a href="mailto:${escapeAttr(clean)}" style="color:#18181b;text-decoration:underline;">${escapeHtml(clean)}</a>`;
  }
  if (key === "phone") {
    const telHref = value.replace(/[^\d+]/g, "");
    if (telHref.length >= 5) {
      return `<a href="tel:${escapeAttr(telHref)}" style="color:#18181b;font-weight:600;text-decoration:none;">${escapeHtml(value)}</a>`;
    }
  }
  return `<span style="color:#18181b;font-weight:500;">${escapeHtml(value)}</span>`;
}

function formatStaticHtml(chunk: string): string {
  if (!chunk) return "";
  const match = chunk.match(/^([\s\S]*?)([\p{L}][^:]*:)([\s\S]*)$/u);
  if (!match) return escapeHtml(chunk);
  return `${escapeHtml(match[1] ?? "")}<span style="color:#71717a;">${escapeHtml(match[2] ?? "")}</span>${escapeHtml(match[3] ?? "")}`;
}

function readable(value: string): string {
  return value.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function sanitizeHttpUrl(value: string | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}
