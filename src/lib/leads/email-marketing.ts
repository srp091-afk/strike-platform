/** Pure, browser-safe email marketing helpers (validation, templates, CSV parsing, quota). */

export type EmailDomainProvider = "resend" | "ses";
export type EmailDomainStatus = "pending" | "verified" | "failed";

export type EmailDnsRecord = {
  type: string;
  name: string;
  value: string;
  priority?: number;
  status?: string;
  record?: string;
  ttl?: string;
};

export type EmailDomainRecord = {
  id: string;
  user_id: string;
  provider: EmailDomainProvider;
  domain: string;
  provider_domain_id: string | null;
  status: EmailDomainStatus;
  dns_records: EmailDnsRecord[];
  last_checked_at: string | null;
  verified_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailSenderKind = "domain_api" | "smtp";
export type EmailSenderStatus = "active" | "pending_verification" | "error" | "disabled";

export type EmailSenderPublicRecord = {
  id: string;
  user_id: string;
  kind: EmailSenderKind;
  name: string;
  from_email: string;
  reply_to: string | null;
  domain_id: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_secure: boolean;
  smtp_user: string | null;
  daily_limit: number;
  sent_today: number;
  sent_today_date: string;
  remaining_today: number;
  status: EmailSenderStatus;
  is_default: boolean;
  last_verified_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailContactStatus = "active" | "unsubscribed" | "bounced" | "complained";
export type EmailContactSource = "manual" | "csv" | "crm_sync" | "site_form" | "backfill";

export type EmailContactRecord = {
  id: string;
  user_id: string;
  email: string;
  email_normalized: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  status: EmailContactStatus;
  tags: string[];
  source: EmailContactSource;
  crm_contact_id: string | null;
  custom_fields: Record<string, unknown>;
  last_emailed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailSuppressionReason = "unsubscribed" | "hard_bounce" | "spam_complaint" | "manual";

export type EmailSuppressionRecord = {
  id: string;
  user_id: string;
  email_normalized: string;
  reason: EmailSuppressionReason;
  source_broadcast_id: string | null;
  note: string | null;
  created_at: string;
};

export type EmailTemplateMode = "minimal" | "branded";
export type EmailBroadcastStatus = "draft" | "scheduled" | "sending" | "paused" | "completed" | "failed";

export type EmailDesignConfig = {
  logoUrl?: string;
  headline?: string;
  imageUrl?: string;
  ctaText?: string;
  ctaUrl?: string;
  accentColor?: string;
  footerText?: string;
};

export type EmailAudienceFilter = {
  mode: "all" | "tags" | "source";
  tags?: string[];
  source?: EmailContactSource;
};

export type EmailBroadcastRecord = {
  id: string;
  user_id: string;
  sender_id: string | null;
  name: string;
  subject: string;
  preheader: string;
  template_mode: EmailTemplateMode;
  body_text: string;
  design_config: EmailDesignConfig;
  audience_filter: EmailAudienceFilter;
  status: EmailBroadcastStatus;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  opened_count: number;
  clicked_count: number;
  bounced_count: number;
  unsubscribed_count: number;
  failed_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailTemplateContact = {
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  company?: string | null;
  site_name?: string | null;
};

export const SMTP_DEFAULT_DAILY_LIMIT = 100;
export const SMTP_MAX_DAILY_LIMIT = 500;
export const DOMAIN_API_DEFAULT_DAILY_LIMIT = 5000;

const FORBIDDEN_PLATFORM_DOMAINS = ["strikeplatform.io"] as const;

const PUBLIC_FREEMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "icloud.com",
  "me.com",
  "mail.ru",
  "bk.ru",
  "inbox.ru",
  "list.ru",
  "yandex.ru",
  "yandex.com",
  "ya.ru",
  "rambler.ru",
  "proton.me",
  "protonmail.com",
  "zoho.com",
  "aol.com",
  "gmx.com",
  "gmx.de",
  "ukr.net",
  "seznam.cz",
  "azet.sk",
  "centrum.sk",
  "post.sk",
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeEmail(raw: string | null | undefined): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function isValidEmail(raw: string | null | undefined): boolean {
  const email = normalizeEmail(raw);
  return email.length > 3 && email.length <= 320 && EMAIL_RE.test(email);
}

export function normalizeSenderDomain(raw: string | null | undefined): string {
  let value = String(raw ?? "").trim().toLowerCase();
  value = value.replace(/^https?:\/\//i, "");
  value = value.split(/[/?#]/)[0] ?? "";
  value = value.replace(/:\d+$/, "");
  value = value.replace(/^www\./, "");
  value = value.replace(/\.+$/, "");
  return value.trim();
}

export function isForbiddenPlatformDomain(domainInput: string): boolean {
  const domain = normalizeSenderDomain(domainInput);
  return FORBIDDEN_PLATFORM_DOMAINS.some(
    (blocked) => domain === blocked || domain.endsWith(`.${blocked}`),
  );
}

export function isPublicFreemailDomain(domainInput: string): boolean {
  return PUBLIC_FREEMAIL_DOMAINS.has(normalizeSenderDomain(domainInput));
}

export function validateCustomSenderDomain(
  raw: string,
): { ok: true; domain: string } | { ok: false; error: string } {
  const domain = normalizeSenderDomain(raw);
  if (!domain || !DOMAIN_RE.test(domain)) {
    return { ok: false, error: "Укажите корректный домен (например: ubclub.sk)." };
  }
  if (isForbiddenPlatformDomain(domain)) {
    return {
      ok: false,
      error: "Домен strikeplatform.io и его поддомены запрещены для клиентских рассылок.",
    };
  }
  if (isPublicFreemailDomain(domain)) {
    return {
      ok: false,
      error: "Публичный почтовый домен нельзя подтвердить по DNS. Используйте свой домен или подключите SMTP.",
    };
  }
  return { ok: true, domain };
}

export function isMissingEmailMarketingTableError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "";
  const message =
    typeof error === "string"
      ? error
      : typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";
  if (code === "42P01" || code === "PGRST205") {
    return /email_(domains|senders|contacts|suppressions|broadcasts|broadcast_recipients)/i.test(message) || code === "PGRST205";
  }
  return (
    /email_(domains|senders|contacts|suppressions|broadcasts|broadcast_recipients)/i.test(message) &&
    /(does not exist|schema cache|could not find)/i.test(message)
  );
}

export function normalizeEmailTags(raw: unknown): string[] {
  let items: unknown[] = [];
  if (Array.isArray(raw)) items = raw;
  else if (typeof raw === "string") items = raw.split(/[,;\n]+/);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().replace(/\s+/g, " ").slice(0, 48);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 30) break;
  }
  return out;
}

export function normalizeEmailAudienceFilter(raw: unknown): EmailAudienceFilter {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { mode: "all" };
  const obj = raw as Record<string, unknown>;
  if (obj.mode === "tags") {
    const tags = normalizeEmailTags(obj.tags);
    return tags.length > 0 ? { mode: "tags", tags } : { mode: "all" };
  }
  if (
    obj.mode === "source" &&
    (obj.source === "manual" ||
      obj.source === "csv" ||
      obj.source === "crm_sync" ||
      obj.source === "site_form" ||
      obj.source === "backfill")
  ) {
    return { mode: "source", source: obj.source };
  }
  return { mode: "all" };
}

export function normalizeEmailDesignConfig(raw: unknown): EmailDesignConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const safeStr = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
  const rawColor = typeof obj.accentColor === "string" ? obj.accentColor.trim() : "";
  const accentColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#cf0234";
  return {
    logoUrl: safeStr(obj.logoUrl, 800),
    headline: safeStr(obj.headline, 240),
    imageUrl: safeStr(obj.imageUrl, 800),
    ctaText: safeStr(obj.ctaText, 80),
    ctaUrl: safeStr(obj.ctaUrl, 800),
    accentColor,
    footerText: safeStr(obj.footerText, 300),
  };
}

export function escapeEmailHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveVar(key: string, contact: EmailTemplateContact): string {
  const first = String(contact.first_name ?? "").trim();
  const last = String(contact.last_name ?? "").trim();
  const company = String(contact.company ?? "").trim();
  const email = String(contact.email ?? "").trim();
  const siteName = String(contact.site_name ?? "").trim();
  switch (key.toLowerCase()) {
    case "first_name":
      return first;
    case "name":
      return [first, last].filter(Boolean).join(" ").trim() || first;
    case "company":
      return company;
    case "email":
      return email;
    case "site_name":
      return siteName;
    default:
      return "";
  }
}

export function substituteEmailVariables(
  template: string,
  contact: EmailTemplateContact,
  options?: { html?: boolean },
): string {
  const html = options?.html === true;
  return String(template ?? "")
    .replace(/\{\{\s*(first_name|name|company|email|site_name)\s*\}\}/gi, (_m, key: string) => {
      const val = resolveVar(key, contact);
      return html ? escapeEmailHtml(val) : val;
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?;:])/g, "$1")
    .trim();
}

function formatParagraphsHtml(escapedBody: string, textColor: string, fontSize: string): string {
  const blocks = escapedBody
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) return "";
  return blocks
    .map(
      (block) =>
        `<p style="margin:0 0 14px;font-size:${fontSize};line-height:1.6;color:${textColor};">${block.replace(/\n/g, "<br/>")}</p>`,
    )
    .join("");
}

function escapeBodyKeepingVariables(template: string, contact: EmailTemplateContact): string {
  const tokens: string[] = [];
  const tokenized = String(template ?? "").replace(
    /\{\{\s*(first_name|name|company|email|site_name)\s*\}\}/gi,
    (_m, key: string) => {
      const idx = tokens.length;
      tokens.push(escapeEmailHtml(resolveVar(key, contact)));
      return `\u0000EMVAR_${idx}\u0000`;
    },
  );
  return escapeEmailHtml(tokenized).replace(/\u0000EMVAR_(\d+)\u0000/g, (_m, idxStr: string) => tokens[Number(idxStr)] ?? "");
}

export function renderEmailMessage(input: {
  templateMode: EmailTemplateMode;
  subject: string;
  preheader?: string;
  bodyText: string;
  designConfig?: EmailDesignConfig;
  contact: EmailTemplateContact;
  unsubscribeUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = substituteEmailVariables(input.subject, input.contact, { html: false });
  const preheaderPlain = substituteEmailVariables(input.preheader ?? "", input.contact, { html: false });
  const bodyPlain = substituteEmailVariables(input.bodyText, input.contact, { html: false });
  const bodyEscaped = escapeBodyKeepingVariables(input.bodyText, input.contact);
  const design = normalizeEmailDesignConfig(input.designConfig);
  const safeUnsubUrl = escapeEmailHtml(input.unsubscribeUrl || "#");
  const accent = design.accentColor ?? "#cf0234";

  const preheaderHtml = preheaderPlain
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeEmailHtml(preheaderPlain)}</div>`
    : "";

  const footerNote = design.footerText ? escapeEmailHtml(design.footerText) : "";

  if (input.templateMode === "minimal") {
    const html = `<!doctype html>
<html>
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
  <body style="margin:0;padding:24px 16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
    ${preheaderHtml}
    <div style="max-width:600px;margin:0 auto;">
      ${formatParagraphsHtml(bodyEscaped, "#1f2937", "15px")}
      <div style="margin-top:28px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#6b7280;">
        ${footerNote ? `<div style="margin-bottom:4px;">${footerNote}</div>` : ""}
        <a href="${safeUnsubUrl}" style="color:#6b7280;text-decoration:underline;">Unsubscribe / Отписаться</a>
      </div>
    </div>
  </body>
</html>`;

    const textParts = [bodyPlain];
    if (design.footerText) textParts.push(design.footerText);
    textParts.push(`Unsubscribe: ${input.unsubscribeUrl}`);
    return { subject, html, text: textParts.filter(Boolean).join("\n\n") };
  }

  const headlineEscaped = design.headline ? escapeBodyKeepingVariables(design.headline, input.contact) : "";
  const logoHtml = design.logoUrl && /^https?:\/\//i.test(design.logoUrl)
    ? `<tr><td style="padding:24px 28px 8px;"><img src="${escapeEmailHtml(design.logoUrl)}" alt="" style="max-height:36px;max-width:180px;display:block;border:0;" /></td></tr>`
    : "";
  const headlineHtml = headlineEscaped
    ? `<tr><td style="padding:${logoHtml ? "12px" : "28px"} 28px 8px;font-size:22px;line-height:1.3;font-weight:700;color:#111827;">${headlineEscaped}</td></tr>`
    : "";
  const imageHtml = design.imageUrl && /^https?:\/\//i.test(design.imageUrl)
    ? `<tr><td style="padding:12px 28px;"><img src="${escapeEmailHtml(design.imageUrl)}" alt="" style="width:100%;max-width:544px;height:auto;border-radius:12px;display:block;border:0;" /></td></tr>`
    : "";
  const ctaHtml =
    design.ctaText && design.ctaUrl && /^https?:\/\//i.test(design.ctaUrl)
      ? `<tr><td style="padding:8px 28px 28px;"><a href="${escapeEmailHtml(design.ctaUrl)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:${accent};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">${escapeEmailHtml(design.ctaText)}</a></td></tr>`
      : `<tr><td style="padding:0 28px 20px;"></td></tr>`;

  const html = `<!doctype html>
<html>
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
  <body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
    ${preheaderHtml}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;">
            ${logoHtml}
            ${headlineHtml}
            ${imageHtml}
            <tr>
              <td style="padding:${!logoHtml && !headlineHtml && !imageHtml ? "28px" : "12px"} 28px 8px;">
                ${formatParagraphsHtml(bodyEscaped, "#374151", "15px")}
              </td>
            </tr>
            ${ctaHtml}
          </table>
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
            <tr>
              <td style="padding:16px 24px 8px;text-align:center;font-size:12px;line-height:1.5;color:#6b7280;">
                ${footerNote ? `<div style="margin-bottom:4px;">${footerNote}</div>` : ""}
                <a href="${safeUnsubUrl}" style="color:#6b7280;text-decoration:underline;">Unsubscribe / Отписаться</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textParts = [
    design.headline ? substituteEmailVariables(design.headline, input.contact, { html: false }) : "",
    bodyPlain,
    design.ctaText && design.ctaUrl ? `${design.ctaText}: ${design.ctaUrl}` : "",
    design.footerText ?? "",
    `Unsubscribe: ${input.unsubscribeUrl}`,
  ];
  return { subject, html, text: textParts.filter(Boolean).join("\n\n") };
}

export function evaluateSenderDailyQuota(
  sender: { daily_limit: number; sent_today: number; sent_today_date: string },
  now: Date = new Date(),
): {
  todayIsoDate: string;
  effectiveSentToday: number;
  remainingToday: number;
  rolledOver: boolean;
  nextWindowIso: string;
} {
  const todayIsoDate = now.toISOString().slice(0, 10);
  const savedDate = String(sender.sent_today_date ?? "").slice(0, 10);
  const rolledOver = savedDate !== todayIsoDate;
  const effectiveSentToday = rolledOver ? 0 : Math.max(0, Number(sender.sent_today ?? 0));
  const dailyLimit = Math.max(1, Number(sender.daily_limit ?? SMTP_DEFAULT_DAILY_LIMIT));
  const remainingToday = Math.max(0, dailyLimit - effectiveSentToday);

  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 9, 0, 0, 0));
  return {
    todayIsoDate,
    effectiveSentToday,
    remainingToday,
    rolledOver,
    nextWindowIso: tomorrow.toISOString(),
  };
}

export function matchesEmailAudienceFilter(
  contact: Pick<EmailContactRecord, "status" | "tags" | "source">,
  filter: EmailAudienceFilter,
): boolean {
  if (contact.status !== "active") return false;
  if (filter.mode === "tags") {
    const wanted = normalizeEmailTags(filter.tags).map((t) => t.toLowerCase());
    if (wanted.length === 0) return true;
    const held = new Set((contact.tags ?? []).map((t) => t.trim().toLowerCase()));
    return wanted.some((t) => held.has(t));
  }
  if (filter.mode === "source" && filter.source) {
    return contact.source === filter.source;
  }
  return true;
}

export function validateEmailBroadcastContent(input: {
  subject: string;
  body_text: string;
  template_mode: EmailTemplateMode;
  design_config?: EmailDesignConfig;
}): { ok: true } | { ok: false; error: string } {
  if (!String(input.subject ?? "").trim()) {
    return { ok: false, error: "Укажите тему письма (Subject)." };
  }
  if (!String(input.body_text ?? "").trim()) {
    return { ok: false, error: "Введите текст письма." };
  }
  if (input.template_mode === "branded" && input.design_config?.ctaUrl) {
    if (!/^https?:\/\/\S+$/i.test(input.design_config.ctaUrl.trim())) {
      return { ok: false, error: "Ссылка CTA-кнопки должна начинаться с http:// или https://." };
    }
  }
  return { ok: true };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseContactsCsvText(csvText: string): {
  headers: string[];
  rows: Array<Record<string, string>>;
  delimiter: "," | ";";
} {
  const clean = String(csvText ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = clean.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [], delimiter: "," };

  const headerLine = lines[0];
  const commas = (headerLine.match(/,/g) ?? []).length;
  const semis = (headerLine.match(/;/g) ?? []).length;
  const delimiter: "," | ";" = semis > commas ? ";" : ",";

  const headers = splitCsvLine(headerLine, delimiter).map((h, i) => h || `Column_${i + 1}`);
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < lines.length; i += 1) {
    const values = splitCsvLine(lines[i], delimiter);
    if (values.every((v) => !v)) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = values[idx] ?? "";
    });
    rows.push(obj);
  }
  return { headers, rows, delimiter };
}

export function extractContactsFromRows(
  rows: Array<Record<string, unknown>>,
  mapping: {
    email: string;
    first_name?: string | null;
    last_name?: string | null;
    company?: string | null;
    tags?: string | null;
  },
  extraTags: readonly string[] = [],
): {
  contacts: Array<{
    email: string;
    email_normalized: string;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    tags: string[];
  }>;
  invalidCount: number;
  duplicateCount: number;
} {
  const seen = new Set<string>();
  const contacts: Array<{
    email: string;
    email_normalized: string;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    tags: string[];
  }> = [];
  let invalidCount = 0;
  let duplicateCount = 0;

  for (const row of rows) {
    const rawEmail = String(row[mapping.email] ?? "").trim();
    const norm = normalizeEmail(rawEmail);
    if (!isValidEmail(norm)) {
      invalidCount += 1;
      continue;
    }
    if (seen.has(norm)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(norm);

    const rowTags = mapping.tags ? normalizeEmailTags(row[mapping.tags]) : [];
    const mergedTags = normalizeEmailTags([...rowTags, ...extraTags]);
    contacts.push({
      email: rawEmail,
      email_normalized: norm,
      first_name: mapping.first_name ? String(row[mapping.first_name] ?? "").trim().slice(0, 120) || null : null,
      last_name: mapping.last_name ? String(row[mapping.last_name] ?? "").trim().slice(0, 120) || null : null,
      company: mapping.company ? String(row[mapping.company] ?? "").trim().slice(0, 160) || null : null,
      tags: mergedTags,
    });
  }

  return { contacts, invalidCount, duplicateCount };
}

export function mapEmailBroadcastRow(row: Record<string, unknown>): EmailBroadcastRecord {
  const status: EmailBroadcastStatus =
    row.status === "scheduled" ||
    row.status === "sending" ||
    row.status === "paused" ||
    row.status === "completed" ||
    row.status === "failed"
      ? row.status
      : "draft";
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    sender_id: typeof row.sender_id === "string" ? row.sender_id : null,
    name: typeof row.name === "string" && row.name.trim() ? row.name : "Без названия",
    subject: typeof row.subject === "string" ? row.subject : "",
    preheader: typeof row.preheader === "string" ? row.preheader : "",
    template_mode: row.template_mode === "branded" ? "branded" : "minimal",
    body_text: typeof row.body_text === "string" ? row.body_text : "",
    design_config: normalizeEmailDesignConfig(row.design_config),
    audience_filter: normalizeEmailAudienceFilter(row.audience_filter),
    status,
    scheduled_at: typeof row.scheduled_at === "string" ? row.scheduled_at : null,
    started_at: typeof row.started_at === "string" ? row.started_at : null,
    completed_at: typeof row.completed_at === "string" ? row.completed_at : null,
    total_recipients: Number(row.total_recipients ?? 0),
    sent_count: Number(row.sent_count ?? 0),
    delivered_count: Number(row.delivered_count ?? 0),
    opened_count: Number(row.opened_count ?? 0),
    clicked_count: Number(row.clicked_count ?? 0),
    bounced_count: Number(row.bounced_count ?? 0),
    unsubscribed_count: Number(row.unsubscribed_count ?? 0),
    failed_count: Number(row.failed_count ?? 0),
    last_error: typeof row.last_error === "string" ? row.last_error : null,
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}
