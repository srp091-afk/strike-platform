import { escapeTelegramHtml, markdownToTelegramHtml } from "@/lib/telegram-format";

export { escapeTelegramHtml };

export const TELEGRAM_CAPTION_LIMIT = 1024;
export const TELEGRAM_MESSAGE_LIMIT = 4096;
export const TELEGRAM_MAX_BUTTONS = 4;
export const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64;
export const TELEGRAM_DEEP_LINK_CODE_REGEX = /^[a-zA-Z0-9_-]{1,48}$/;

export type TelegramSubscriberStatus = "active" | "blocked" | "unsubscribed";
export type TelegramSubscriberSource = "bot_start" | "deep_link" | "message" | "backfill";
export type TelegramBroadcastStatus = "draft" | "scheduled" | "sending" | "paused" | "completed" | "failed";
export type TelegramBroadcastMediaType = "none" | "photo" | "document";

export type TelegramBroadcastButton =
  | { text: string; type: "url"; url: string }
  | { text: string; type: "callback"; prompt?: string };

export type TelegramAudienceFilter = {
  mode: "all" | "tags" | "deep_link";
  tags?: string[];
  deepLinkCode?: string;
};

export type TelegramBotOption = {
  id: string;
  name: string;
  username: string | null;
  isActive: boolean;
  activeSubscribers: number;
  totalSubscribers: number;
};

export type TelegramSubscriberRecord = {
  id: string;
  user_id: string;
  agent_id: string;
  chat_id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  language_code: string | null;
  status: TelegramSubscriberStatus;
  tags: string[];
  source: TelegramSubscriberSource;
  deep_link_code: string | null;
  crm_contact_id: string | null;
  subscribed_at: string;
  last_interaction_at: string;
  blocked_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TelegramDeepLinkRecord = {
  id: string;
  user_id: string;
  agent_id: string;
  code: string;
  name: string;
  assign_tags: string[];
  welcome_text: string | null;
  clicks_count: number;
  created_at: string;
  url: string | null;
};

export type TelegramBroadcastRecord = {
  id: string;
  user_id: string;
  agent_id: string;
  name: string;
  status: TelegramBroadcastStatus;
  message_text: string;
  media_type: TelegramBroadcastMediaType;
  media_url: string | null;
  buttons: TelegramBroadcastButton[];
  audience_filter: TelegramAudienceFilter;
  inject_to_agent_context: boolean;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  total_recipients: number;
  sent_count: number;
  blocked_count: number;
  failed_count: number;
  clicks_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type TelegramSubscriberTemplateData = {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
};

export type TelegramApiErrorPayload = {
  ok?: boolean;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
} | null;

export type TelegramClassifiedError = {
  kind: "blocked" | "rate_limit" | "failed";
  retryAfterSeconds?: number;
  message: string;
};

export function isMissingTelegramMarketingTableError(error: unknown): boolean {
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
    return /tg_(subscribers|deep_links|broadcasts|broadcast_recipients)/i.test(message) || code === "PGRST205";
  }
  return (
    /tg_(subscribers|deep_links|broadcasts|broadcast_recipients)/i.test(message) &&
    /(does not exist|schema cache|could not find)/i.test(message)
  );
}

export function parseTelegramStartCommand(text: string | null | undefined): {
  isStart: boolean;
  payload: string | null;
} {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { isStart: false, payload: null };
  const match = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?/.exec(trimmed);
  if (!match) return { isStart: false, payload: null };
  const payload = match[1]?.trim() ?? "";
  return { isStart: true, payload: payload || null };
}

export function validateDeepLinkCode(raw: string): { ok: true; code: string } | { ok: false; error: string } {
  const code = String(raw ?? "").trim();
  if (!code) return { ok: false, error: "Укажите код ссылки." };
  if (code.length > 48) return { ok: false, error: "Код ссылки не должен превышать 48 символов." };
  if (!TELEGRAM_DEEP_LINK_CODE_REGEX.test(code)) {
    return { ok: false, error: "Код может содержать только латинские буквы, цифры, дефис и подчёркивание." };
  }
  return { ok: true, code };
}

export function slugifyDeepLinkCode(name: string): string {
  const base = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return base || "link";
}

export function buildTelegramDeepLinkUrl(botUsername: string | null | undefined, code: string): string {
  const cleanUser = String(botUsername ?? "").trim().replace(/^@/, "");
  const cleanCode = String(code ?? "").trim();
  if (!cleanUser || !cleanCode) return "";
  return `https://t.me/${cleanUser}?start=${encodeURIComponent(cleanCode)}`;
}

export function normalizeTags(raw: unknown): string[] {
  let items: unknown[] = [];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (typeof raw === "string") {
    items = raw.split(/[,;\n]+/);
  }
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

export function mergeUniqueTags(existing: readonly string[], incoming: readonly string[]): string[] {
  return normalizeTags([...existing, ...incoming]);
}

export function normalizeAudienceFilter(raw: unknown): TelegramAudienceFilter {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { mode: "all" };
  }
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode === "tags" || obj.mode === "deep_link" ? obj.mode : "all";
  if (mode === "tags") {
    const tags = normalizeTags(obj.tags);
    return tags.length > 0 ? { mode: "tags", tags } : { mode: "all" };
  }
  if (mode === "deep_link") {
    const deepLinkCode = typeof obj.deepLinkCode === "string" ? obj.deepLinkCode.trim().slice(0, 48) : "";
    return deepLinkCode ? { mode: "deep_link", deepLinkCode } : { mode: "all" };
  }
  return { mode: "all" };
}

export function normalizeBroadcastButtons(raw: unknown): TelegramBroadcastButton[] {
  if (!Array.isArray(raw)) return [];
  const out: TelegramBroadcastButton[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === "string" ? obj.text.trim().slice(0, 64) : "";
    if (!text) continue;
    if (obj.type === "url") {
      const url = typeof obj.url === "string" ? obj.url.trim().slice(0, 500) : "";
      if (!url) continue;
      out.push({ text, type: "url", url });
    } else {
      const prompt = typeof obj.prompt === "string" ? obj.prompt.trim().slice(0, 300) : "";
      out.push(prompt ? { text, type: "callback", prompt } : { text, type: "callback" });
    }
    if (out.length >= TELEGRAM_MAX_BUTTONS) break;
  }
  return out;
}

function resolveTemplateVariable(key: string, subscriber: TelegramSubscriberTemplateData): string {
  const first = String(subscriber.first_name ?? "").trim();
  const last = String(subscriber.last_name ?? "").trim();
  const username = String(subscriber.username ?? "").trim().replace(/^@/, "");
  const normalized = key.trim().toLowerCase();
  if (normalized === "first_name") return first;
  if (normalized === "name") return [first, last].filter(Boolean).join(" ").trim() || first;
  if (normalized === "username") return username ? `@${username}` : "";
  return "";
}

export function renderTelegramBroadcastText(
  template: string,
  subscriber: TelegramSubscriberTemplateData,
  options?: { html?: boolean },
): string {
  const source = String(template ?? "");
  const html = options?.html !== false;
  if (!html) {
    return source
      .replace(/\{\{\s*(first_name|name|username)\s*\}\}/gi, (_m, key: string) =>
        resolveTemplateVariable(key, subscriber),
      )
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ +([,.!?;:])/g, "$1")
      .trim();
  }

  // Replace variables with sentinels first so HTML escaping always protects user values
  // and markdown tokens inside user names never turn into formatting tags.
  const values: string[] = [];
  const tokenized = source.replace(/\{\{\s*(first_name|name|username)\s*\}\}/gi, (_m, key: string) => {
    const idx = values.length;
    values.push(escapeTelegramHtml(resolveTemplateVariable(key, subscriber)));
    return `\u0000TGBCVAR_${idx}\u0000`;
  });

  const formatted = markdownToTelegramHtml(tokenized);
  return formatted
    .replace(/\u0000TGBCVAR_(\d+)\u0000/g, (_m, idxStr: string) => values[Number(idxStr)] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?;:])/g, "$1")
    .trim();
}

export function buildBroadcastCallbackData(broadcastId: string, buttonIndex: number): string {
  const compactId = String(broadcastId ?? "").trim().replace(/-/g, "");
  const safeIndex = Math.max(0, Math.floor(Number(buttonIndex) || 0));
  const data = `tgbc:${compactId}:${safeIndex}`;
  if (new TextEncoder().encode(data).length > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
    throw new Error(`Telegram callback_data exceeds ${TELEGRAM_CALLBACK_DATA_MAX_BYTES} bytes`);
  }
  return data;
}

export function parseBroadcastCallbackData(
  data: string | null | undefined,
): { broadcastId: string; buttonIndex: number } | null {
  const raw = String(data ?? "").trim();
  const match = /^tgbc:([0-9a-fA-F-]+):(\d+)$/.exec(raw);
  if (!match) return null;
  const rawId = match[1];
  const buttonIndex = Number(match[2]);
  if (!Number.isInteger(buttonIndex) || buttonIndex < 0) return null;

  let broadcastId = rawId.toLowerCase();
  if (/^[0-9a-f]{32}$/.test(broadcastId)) {
    broadcastId = `${broadcastId.slice(0, 8)}-${broadcastId.slice(8, 12)}-${broadcastId.slice(12, 16)}-${broadcastId.slice(16, 20)}-${broadcastId.slice(20)}`;
  }
  return { broadcastId, buttonIndex };
}

export function buildTelegramReplyMarkup(
  broadcastId: string,
  buttons: readonly TelegramBroadcastButton[],
): { inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> } | undefined {
  if (!Array.isArray(buttons) || buttons.length === 0) return undefined;
  const rows: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [];
  buttons.slice(0, TELEGRAM_MAX_BUTTONS).forEach((btn, index) => {
    const label = btn.text.trim();
    if (!label) return;
    if (btn.type === "url") {
      if (!/^https?:\/\/\S+$/i.test(btn.url.trim())) return;
      rows.push([{ text: label, url: btn.url.trim() }]);
    } else {
      rows.push([{ text: label, callback_data: buildBroadcastCallbackData(broadcastId, index) }]);
    }
  });
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

export function classifyTelegramApiError(
  httpStatus: number,
  body: TelegramApiErrorPayload,
): TelegramClassifiedError {
  const code = typeof body?.error_code === "number" ? body.error_code : httpStatus;
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const lower = description.toLowerCase();

  if (
    code === 403 ||
    lower.includes("bot was blocked by the user") ||
    lower.includes("user is deactivated") ||
    lower.includes("chat not found") ||
    lower.includes("bot can't initiate conversation")
  ) {
    return {
      kind: "blocked",
      message: description || "Бот заблокирован пользователем или чат недоступен.",
    };
  }

  if (code === 429 || lower.includes("too many requests")) {
    const retryAfter =
      typeof body?.parameters?.retry_after === "number" && Number.isFinite(body.parameters.retry_after)
        ? Math.max(1, Math.ceil(body.parameters.retry_after))
        : 5;
    return {
      kind: "rate_limit",
      retryAfterSeconds: retryAfter,
      message: description || `Превышен лимит Telegram API (повтор через ${retryAfter} с).`,
    };
  }

  return {
    kind: "failed",
    message: description || `Telegram API error (${code || httpStatus || "unknown"})`,
  };
}

export function validateBroadcastContent(input: {
  message_text: string;
  media_type: TelegramBroadcastMediaType;
  media_url?: string | null;
  buttons?: readonly TelegramBroadcastButton[];
}): { ok: true } | { ok: false; error: string } {
  const text = String(input.message_text ?? "").trim();
  const mediaType = input.media_type;
  const mediaUrl = String(input.media_url ?? "").trim();
  const buttons = input.buttons ?? [];

  if (mediaType !== "none") {
    if (!mediaUrl || !/^https:\/\/\S+$/i.test(mediaUrl)) {
      return { ok: false, error: "Укажите корректную https:// ссылку или загрузите файл." };
    }
    if (text.length > TELEGRAM_CAPTION_LIMIT) {
      return {
        ok: false,
        error: `Подпись к медиа не может превышать ${TELEGRAM_CAPTION_LIMIT} символов (сейчас ${text.length}).`,
      };
    }
  } else {
    if (!text) {
      return { ok: false, error: "Введите текст сообщения рассылки." };
    }
    if (text.length > TELEGRAM_MESSAGE_LIMIT) {
      return {
        ok: false,
        error: `Текст сообщения не может превышать ${TELEGRAM_MESSAGE_LIMIT} символов (сейчас ${text.length}).`,
      };
    }
  }

  if (buttons.length > TELEGRAM_MAX_BUTTONS) {
    return { ok: false, error: `Можно добавить не более ${TELEGRAM_MAX_BUTTONS} кнопок.` };
  }

  for (const btn of buttons) {
    if (!btn.text.trim()) {
      return { ok: false, error: "Укажите текст для каждой кнопки." };
    }
    if (btn.type === "url" && !/^https?:\/\/\S+$/i.test(btn.url.trim())) {
      return { ok: false, error: `Некорректный URL в кнопке «${btn.text}».` };
    }
  }

  return { ok: true };
}

export function matchesTelegramAudienceFilter(
  subscriber: Pick<TelegramSubscriberRecord, "status" | "tags" | "deep_link_code">,
  filter: TelegramAudienceFilter,
): boolean {
  if (subscriber.status !== "active") return false;
  if (filter.mode === "tags") {
    const wanted = normalizeTags(filter.tags).map((t) => t.toLowerCase());
    if (wanted.length === 0) return true;
    const held = new Set((subscriber.tags ?? []).map((t) => t.trim().toLowerCase()));
    return wanted.some((tag) => held.has(tag));
  }
  if (filter.mode === "deep_link") {
    const code = (filter.deepLinkCode ?? "").trim();
    if (!code) return true;
    return (subscriber.deep_link_code ?? "").trim() === code;
  }
  return true;
}

export function buildBroadcastPreviewRow(row: Record<string, unknown>): TelegramBroadcastRecord {
  const mediaType =
    row.media_type === "photo" || row.media_type === "document" ? row.media_type : "none";
  const status: TelegramBroadcastStatus =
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
    agent_id: String(row.agent_id),
    name: typeof row.name === "string" && row.name.trim() ? row.name : "Без названия",
    status,
    message_text: typeof row.message_text === "string" ? row.message_text : "",
    media_type: mediaType,
    media_url: typeof row.media_url === "string" && row.media_url.trim() ? row.media_url.trim() : null,
    buttons: normalizeBroadcastButtons(row.buttons),
    audience_filter: normalizeAudienceFilter(row.audience_filter),
    inject_to_agent_context: row.inject_to_agent_context !== false,
    scheduled_at: typeof row.scheduled_at === "string" ? row.scheduled_at : null,
    started_at: typeof row.started_at === "string" ? row.started_at : null,
    completed_at: typeof row.completed_at === "string" ? row.completed_at : null,
    total_recipients: Number(row.total_recipients ?? 0),
    sent_count: Number(row.sent_count ?? 0),
    blocked_count: Number(row.blocked_count ?? 0),
    failed_count: Number(row.failed_count ?? 0),
    clicks_count: Number(row.clicks_count ?? 0),
    last_error: typeof row.last_error === "string" ? row.last_error : null,
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}
