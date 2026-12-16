import { createHmac, timingSafeEqual } from "node:crypto";

export const PLATFORM_SUPPORT_SYSTEM_ROLE = "platform_support" as const;
export const SUPPORT_CHAT_CHARGES_SC = false as const;
export const DEFAULT_TELEGRAM_BOT_USERNAME = "strikeplatformsupport_bot";
export const DEFAULT_WELCOME_MESSAGE =
  "Здравствуйте! Я STRIKE Concierge — помогу настроить агентов, каналы, CRM и тарифы.";
export const DEFAULT_RESPONSE_TIME_HINT = "Обычно отвечаем в течение 15 минут";
export const DEFAULT_TELEGRAM_START_GREETING =
  "Здравствуйте! Напишите ваш вопрос — команда поддержки STRIKE ответит вам здесь в ближайшее время.";
export const ESCALATION_MARKER = "[[ESCALATE_TO_HUMAN]]";
export const MAX_SUPPORT_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_SUPPORT_ATTACHMENTS = 2;

export const SUPPORT_CATEGORIES = ["setup", "technical", "billing", "feedback"] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_TICKET_STATUSES = ["new", "in_progress", "resolved"] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

export const SUPPORT_TICKET_SOURCES = ["widget", "telegram"] as const;
export type SupportTicketSource = (typeof SUPPORT_TICKET_SOURCES)[number];

export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, { ru: string; en: string }> = {
  setup: { ru: "Настройка", en: "Setup" },
  technical: { ru: "Технический вопрос", en: "Technical" },
  billing: { ru: "Биллинг", en: "Billing" },
  feedback: { ru: "Идея / баг", en: "Idea / bug" },
};

export const SUPPORT_STATUS_LABELS: Record<SupportTicketStatus, { ru: string; en: string }> = {
  new: { ru: "Новый", en: "New" },
  in_progress: { ru: "В работе", en: "In progress" },
  resolved: { ru: "Решён", en: "Resolved" },
};

export type SupportQuickPromptsMap = Record<string, string[]>;

export type SupportSettingsPublic = {
  enabled: boolean;
  telegramBotUsername: string;
  welcomeMessage: string;
  responseTimeHint: string;
  quickPrompts: SupportQuickPromptsMap;
};

export type SupportSettingsRecord = SupportSettingsPublic & {
  adminNotifyTelegramChatId: string | null;
  adminNotifyEmail: string | null;
  telegramBotConnected: boolean;
  telegramBotTokenSource: "db" | "env" | null;
  telegramWebhookConnectedAt: string | null;
  telegramStartGreeting: string;
  updatedAt: string | null;
  migrationMissing?: boolean;
};

export type SupportMessageRecord = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  shouldEscalate?: boolean;
  createdAt: string;
};

export type SupportTicketSummary = {
  id: string;
  ticketNumber: string;
  category: SupportCategory;
  status: SupportTicketStatus;
  message: string;
  createdAt: string;
};

export type SupportAttachmentMeta = {
  path: string;
  name: string;
  size: number;
  mimeType: string;
  signedUrl?: string | null;
};

export type SupportTechContext = {
  userId: string;
  tier: string;
  strikeCredits: number;
  language: string;
  pageUrl: string | null;
  userAgent: string | null;
  viewport: string | null;
  capturedAt: string;
};

export type SupportAdminTicket = SupportTicketSummary & {
  source: SupportTicketSource;
  userId: string | null;
  threadId: string | null;
  userName: string;
  userEmail: string | null;
  userTelegram: string | null;
  telegramChatId: number | null;
  telegramUsername: string | null;
  unreadCount: number;
  lastMessageAt: string;
  aiSummary: string | null;
  pageUrl: string | null;
  attachments: SupportAttachmentMeta[];
  techContext: Partial<SupportTechContext>;
  updatedAt: string;
};

export type SupportTicketMessageRecord = {
  id: string;
  ticketId: string;
  senderRole: "user" | "admin" | "system";
  content: string;
  telegramMessageId: number | null;
  attachments: SupportAttachmentMeta[];
  createdAt: string;
};

/** Фильтр системных агентов на уровне массива: страховка к SQL-фильтру `.is("system_role", null)`. */
export function filterOutSystemAgents<T extends { system_role?: string | null }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.system_role == null);
}

export function isMissingSystemRoleColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /system_role/i.test(message) && /column|schema cache|does not exist/i.test(message);
}

export function isMissingSupportSchemaError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /platform_support_settings|support_threads|support_messages|support_tickets|support_ticket_messages|support_telegram_links|schema cache|does not exist/i.test(
    message,
  );
}

export function isMissingTelegramInboxSchemaError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /telegram_bot_token|telegram_webhook_secret|telegram_webhook_connected_at|telegram_start_greeting|support_ticket_messages|support_telegram_links|unread_count|last_message_at|telegram_chat_id|telegram_username|source|schema cache|does not exist/i.test(
    message,
  );
}

export function isValidTelegramBotToken(token: string): boolean {
  return /^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token.trim());
}

export function verifyTelegramWebhookSecret(
  provided: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  const aStr = typeof provided === "string" ? provided.trim() : "";
  const bStr = typeof expected === "string" ? expected.trim() : "";
  if (!aStr || !bStr) return false;
  const a = Buffer.from(aStr, "utf8");
  const b = Buffer.from(bStr, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type ParsedTelegramSupportUpdate =
  | {
      kind: "start";
      chatId: number;
      messageId: number;
      payload: string | null;
      firstName: string;
      lastName: string;
      username: string | null;
    }
  | {
      kind: "message";
      chatId: number;
      messageId: number;
      text: string;
      photoFileId: string | null;
      firstName: string;
      lastName: string;
      username: string | null;
    };

/**
 * Разбирает входящий update от Telegram Bot API для бота поддержки.
 * Игнорирует сообщения от ботов и не-private чаты.
 */
export function parseTelegramSupportUpdate(body: unknown): ParsedTelegramSupportUpdate | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const update = body as Record<string, unknown>;
  const msg = update.message && typeof update.message === "object" && !Array.isArray(update.message)
    ? (update.message as Record<string, unknown>)
    : null;
  if (!msg) return null;

  const chat = msg.chat && typeof msg.chat === "object" && !Array.isArray(msg.chat)
    ? (msg.chat as Record<string, unknown>)
    : null;
  const from = msg.from && typeof msg.from === "object" && !Array.isArray(msg.from)
    ? (msg.from as Record<string, unknown>)
    : null;

  if (!chat || chat.type !== "private") return null;
  if (from?.is_bot === true) return null;

  const chatId = Number(chat.id);
  const messageId = Number(msg.message_id);
  if (!Number.isSafeInteger(chatId) || !Number.isSafeInteger(messageId) || messageId <= 0) return null;

  const firstName = typeof from?.first_name === "string" ? from.first_name.trim() : "";
  const lastName = typeof from?.last_name === "string" ? from.last_name.trim() : "";
  const usernameRaw = typeof from?.username === "string" ? from.username.trim().replace(/^@+/, "") : "";
  const username = usernameRaw ? `@${usernameRaw}` : null;

  const rawText =
    typeof msg.text === "string"
      ? msg.text.trim()
      : typeof msg.caption === "string"
        ? msg.caption.trim()
        : "";

  const startMatch = rawText.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?$/);
  if (startMatch) {
    return {
      kind: "start",
      chatId,
      messageId,
      payload: startMatch[1] ?? null,
      firstName,
      lastName,
      username,
    };
  }

  let photoFileId: string | null = null;
  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1];
    if (largest && typeof largest === "object" && typeof (largest as Record<string, unknown>).file_id === "string") {
      photoFileId = String((largest as Record<string, unknown>).file_id);
    }
  }

  if (!rawText && !photoFileId) return null;

  return {
    kind: "message",
    chatId,
    messageId,
    text: rawText || "[Фото]",
    photoFileId,
    firstName,
    lastName,
    username,
  };
}

export function parseAdminEmails(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes("@"));
}

/**
 * Единая чистая функция проверки прав администратора платформы.
 * Строгий fail-closed: возвращает true только при явном флаге `is_admin`, `role === 'admin'`
 * или совпадении email с разрешённым списком из env.
 */
export function isPlatformAdminUser(
  user: {
    email?: string | null;
    isAdmin?: boolean | null;
    role?: string | null;
  } | null | undefined,
  allowlistRaw?: string | null,
): boolean {
  if (!user) return false;
  if (user.isAdmin === true) return true;
  if (typeof user.role === "string" && user.role.trim().toLowerCase() === "admin") return true;

  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  if (!email) return false;

  const allowlist = parseAdminEmails(allowlistRaw);
  return allowlist.includes(email);
}

export function normalizeTelegramBotUsername(raw?: string | null): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/^https?:\/\/t\.me\//i, "")
    .replace(/^@+/, "")
    .split(/[/?#]/)[0]
    ?.replace(/[^A-Za-z0-9_]/g, "") ?? "";
  return cleaned || DEFAULT_TELEGRAM_BOT_USERNAME;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TELEGRAM_PAYLOAD_RE = /^[A-Za-z0-9_-]{1,64}$/;

function uuidToCompactBase64Url(userId: string): string {
  const normalized = userId.trim().toLowerCase();
  if (UUID_PATTERN.test(normalized)) {
    const hex = normalized.replace(/-/g, "");
    return Buffer.from(hex, "hex").toString("base64url");
  }
  return Buffer.from(normalized, "utf8").toString("base64url");
}

function compactBase64UrlToUserId(encoded: string): string | null {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const buf = Buffer.from(encoded, "base64url");
    if (buf.length === 16) {
      const hex = buf.toString("hex");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    }
    const text = buf.toString("utf8");
    return text.trim() || null;
  } catch {
    return null;
  }
}

function signTelegramPart(encodedUser: string, secret: string): string {
  // Hex uses only [0-9a-f] so it never contains '_', keeping `u_<encodedUser>_<sig>` unambiguous while staying <= 64 chars.
  return createHmac("sha256", secret).update(`tg_support:${encodedUser}`).digest().subarray(0, 12).toString("hex");
}

/**
 * Генерирует подписанный start-payload для Telegram deep-link (`<= 64` символов, алфавит `[A-Za-z0-9_-]`).
 * Формат: `u_<base64url(uuid16)>_<hmac12_base64url>` = 41 символ для стандартного UUID.
 */
export function buildTelegramStartPayload(userId: string, secret: string): string {
  const cleanUserId = userId.trim();
  const cleanSecret = secret.trim();
  if (!cleanUserId) throw new Error("userId is required for Telegram payload");
  if (!cleanSecret) throw new Error("secret is required for Telegram payload");

  const encodedUser = uuidToCompactBase64Url(cleanUserId);
  const sig = signTelegramPart(encodedUser, cleanSecret);
  const payload = `u_${encodedUser}_${sig}`;
  if (payload.length > 64 || !TELEGRAM_PAYLOAD_RE.test(payload)) {
    throw new Error("Telegram start payload exceeds Telegram constraints");
  }
  return payload;
}

export function buildTelegramDeepLink(input: {
  botUsername?: string | null;
  userId: string;
  secret: string;
}): { url: string; payload: string; botUsername: string } {
  const botUsername = normalizeTelegramBotUsername(input.botUsername);
  const payload = buildTelegramStartPayload(input.userId, input.secret);
  return {
    botUsername,
    payload,
    url: `https://t.me/${botUsername}?start=${payload}`,
  };
}

/**
 * Верифицирует start-payload из Telegram-бота и возвращает исходный `userId`, либо `null` при подделке/ошибке.
 */
export function verifyTelegramStartPayload(input: {
  payload: string;
  secret: string;
}): { valid: true; userId: string } | { valid: false; reason: string } {
  const raw = input.payload.trim();
  const cleanSecret = input.secret.trim();
  if (!raw || raw.length > 64 || !TELEGRAM_PAYLOAD_RE.test(raw)) {
    return { valid: false, reason: "invalid_format" };
  }
  if (!cleanSecret) {
    return { valid: false, reason: "missing_secret" };
  }

  const sep = raw.lastIndexOf("_");
  if (!raw.startsWith("u_") || sep <= 2) {
    return { valid: false, reason: "invalid_structure" };
  }

  const encodedUser = raw.slice(2, sep);
  const providedSig = raw.slice(sep + 1);
  if (!encodedUser || !providedSig) {
    return { valid: false, reason: "invalid_structure" };
  }
  const expectedSig = signTelegramPart(encodedUser, cleanSecret);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: "invalid_signature" };
  }

  const userId = compactBase64UrlToUserId(encodedUser);
  if (!userId) {
    return { valid: false, reason: "invalid_user_encoding" };
  }

  return { valid: true, userId };
}

export const DEFAULT_QUICK_PROMPTS_RU: SupportQuickPromptsMap = {
  "/agents": [
    "Как подключить WhatsApp или Telegram к агенту?",
    "Как правильно настроить Базу знаний (RAG)?",
    "Почему агент не отвечает клиенту в канале?",
  ],
  "/chats": [
    "Как передать диалог живому оператору?",
    "Как работает пауза бота после ответа менеджера?",
    "Где посмотреть, почему бот не ответил?",
  ],
  "/crm": [
    "Как настроить этапы и автоматический захват лидов?",
    "Как подключить amoCRM, Битрикс24 или Pipedrive?",
    "Как получать уведомления о новых лидах в Telegram?",
  ],
  "/billing": [
    "Как рассчитываются и списываются SC-кредиты?",
    "Чем отличаются тарифы и что входит в подписку?",
    "Как обновить тариф или отменить продление?",
  ],
  "/dashboard/billing": [
    "Как рассчитываются и списываются SC-кредиты?",
    "Чем отличаются тарифы и что входит в подписку?",
    "Как обновить тариф или отменить продление?",
  ],
  "/leads": [
    "Как запустить кампанию лидогенерации без блокировок?",
    "Какие лимиты сообщений рекомендуются в сутки?",
    "Как подключить Google Таблицы для выгрузки контактов?",
  ],
  "/funnels": [
    "Как привязать свой домен или поддомен к сайту?",
    "Как подключить агента к квизу или лендингу?",
    "Где смотреть заявки и аналитику с сайта?",
  ],
  "/ads": [
    "Как сгенерировать креативы и стратегию кампании?",
    "Какие форматы креативов поддерживаются?",
    "Сколько кредитов тратится на генерацию креатива?",
  ],
  "/smm": [
    "Как настроить контент-план и автопубликацию?",
    "Как генерируются короткие видео и посты?",
    "Как подключить соцсети к проекту SMM?",
  ],
  "/settings": [
    "Как выдать доступ к кабинету сотруднику или клиенту?",
    "Как настроить уведомления о низком балансе SC?",
    "Как сменить пароль или часовой пояс?",
  ],
  default: [
    "Как создать и запустить первого ИИ-агента?",
    "Как подключить WhatsApp, Telegram или виджет на сайт?",
    "Как работают SC-кредиты и тарифы платформы?",
  ],
};

export const DEFAULT_QUICK_PROMPTS_EN: SupportQuickPromptsMap = {
  "/agents": [
    "How do I connect WhatsApp or Telegram to an agent?",
    "How do I set up the Knowledge Base (RAG)?",
    "Why is my agent not replying in a channel?",
  ],
  "/chats": [
    "How do I hand over a conversation to a human operator?",
    "How does the bot pause work after an operator replies?",
    "Where can I see why an agent skipped a reply?",
  ],
  "/crm": [
    "How do pipeline stages and lead capture work?",
    "How do I connect amoCRM, Bitrix24, or Pipedrive?",
    "How do I get Telegram alerts for new leads?",
  ],
  "/billing": [
    "How are SC credits calculated and deducted?",
    "What is included in each STRIKE plan?",
    "How do I upgrade or manage my subscription?",
  ],
  "/dashboard/billing": [
    "How are SC credits calculated and deducted?",
    "What is included in each STRIKE plan?",
    "How do I upgrade or manage my subscription?",
  ],
  "/leads": [
    "How do I run an outreach campaign safely?",
    "What daily message limits do you recommend?",
    "How do I sync leads with Google Sheets?",
  ],
  "/funnels": [
    "How do I connect a custom domain to my site or quiz?",
    "How do I attach an AI agent to a landing page?",
    "Where do form submissions and analytics appear?",
  ],
  default: [
    "How do I create and launch my first AI agent?",
    "How do I connect WhatsApp, Telegram, or the web widget?",
    "How do SC credits and subscription plans work?",
  ],
};

export function normalizePathname(pathname?: string | null): string {
  const clean = (pathname ?? "").trim().split("?")[0]?.split("#")[0] ?? "";
  if (!clean || !clean.startsWith("/")) return "/";
  return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
}

export function resolveQuickPrompts(
  pathname?: string | null,
  customPrompts?: SupportQuickPromptsMap | null,
  lang: "ru" | "en" = "ru",
): string[] {
  const path = normalizePathname(pathname);
  const defaults = lang === "en" ? DEFAULT_QUICK_PROMPTS_EN : DEFAULT_QUICK_PROMPTS_RU;
  const merged: SupportQuickPromptsMap = { ...defaults };

  if (lang !== "en" && customPrompts && typeof customPrompts === "object") {
    for (const [key, list] of Object.entries(customPrompts)) {
      if (!Array.isArray(list)) continue;
      const cleaned = list.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean).slice(0, 3);
      if (cleaned.length > 0) merged[key] = cleaned;
    }
  }

  const keys = Object.keys(merged)
    .filter((key) => key !== "default" && key.startsWith("/"))
    .sort((a, b) => b.length - a.length);

  for (const prefix of keys) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      const matched = merged[prefix];
      if (matched && matched.length > 0) return matched.slice(0, 3);
    }
  }

  return (merged.default ?? DEFAULT_QUICK_PROMPTS_RU.default).slice(0, 3);
}

export function extractEscalationSignal(text: string): { cleanText: string; shouldEscalate: boolean } {
  const hasMarker = text.includes(ESCALATION_MARKER);
  const cleanText = text
    .replaceAll(ESCALATION_MARKER, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { cleanText, shouldEscalate: hasMarker };
}

export function sanitizeQuickPromptsInput(raw: unknown): SupportQuickPromptsMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: SupportQuickPromptsMap = {};
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key) continue;
    if (!Array.isArray(value)) continue;
    const prompts = value
      .map((item) => (typeof item === "string" ? item.trim().slice(0, 160) : ""))
      .filter(Boolean)
      .slice(0, 3);
    if (prompts.length > 0) result[key] = prompts;
  }
  return result;
}

export type ValidatedTicketInput = {
  name: string;
  email: string;
  category: SupportCategory;
  message: string;
  telegramUsername: string | null;
  includeAiContext: boolean;
  pageUrl: string | null;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateTicketInput(raw: unknown):
  | { ok: true; data: ValidatedTicketInput }
  | { ok: false; error: string } {
  const record = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const name = typeof record.name === "string" ? record.name.trim().slice(0, 120) : "";
  const email = typeof record.email === "string" ? record.email.trim().slice(0, 180) : "";
  const categoryRaw = typeof record.category === "string" ? record.category.trim() : "";
  const message = typeof record.message === "string" ? record.message.trim().slice(0, 4000) : "";
  const telegramRaw = typeof record.telegramUsername === "string" ? record.telegramUsername.trim().slice(0, 64) : "";
  const includeAiContext = record.includeAiContext === true || record.includeAiContext === "true";
  const pageUrlRaw = typeof record.pageUrl === "string" ? record.pageUrl.trim().slice(0, 500) : "";

  if (name.length < 2) return { ok: false, error: "Укажите имя (минимум 2 символа)." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Укажите корректный email." };
  if (!SUPPORT_CATEGORIES.includes(categoryRaw as SupportCategory)) {
    return { ok: false, error: "Выберите корректную категорию обращения." };
  }
  if (message.length < 5) return { ok: false, error: "Опишите вопрос чуть подробнее (минимум 5 символов)." };

  const cleanTelegram = telegramRaw
    ? `@${telegramRaw.replace(/^https?:\/\/t\.me\//i, "").replace(/^@+/, "").replace(/[^A-Za-z0-9_]/g, "")}`
    : null;

  return {
    ok: true,
    data: {
      name,
      email,
      category: categoryRaw as SupportCategory,
      message,
      telegramUsername: cleanTelegram && cleanTelegram.length > 1 ? cleanTelegram : null,
      includeAiContext,
      pageUrl: pageUrlRaw || null,
    },
  };
}

const ALLOWED_IMAGE_MIMES = new Map<string, "png" | "jpg" | "webp">([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/webp", "webp"],
]);

const ALLOWED_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp"]);

export function validateSupportAttachment(file: {
  name: string;
  type: string;
  size: number;
}): { ok: true; ext: "png" | "jpg" | "webp"; mimeType: string } | { ok: false; error: string } {
  if (file.size <= 0) return { ok: false, error: `Файл «${file.name}» пустой.` };
  if (file.size > MAX_SUPPORT_ATTACHMENT_BYTES) {
    return { ok: false, error: `Скриншот «${file.name}» больше 5 МБ.` };
  }

  const mime = file.type.trim().toLowerCase();
  const extFromName = file.name.split(".").pop()?.trim().toLowerCase() ?? "";

  if (mime && ALLOWED_IMAGE_MIMES.has(mime)) {
    const ext = ALLOWED_IMAGE_MIMES.get(mime)!;
    return { ok: true, ext, mimeType: mime === "image/jpg" ? "image/jpeg" : mime };
  }
  if (!mime && ALLOWED_IMAGE_EXTS.has(extFromName)) {
    const ext = extFromName === "jpeg" ? "jpg" : (extFromName as "png" | "jpg" | "webp");
    const resolvedMime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    return { ok: true, ext, mimeType: resolvedMime };
  }

  return { ok: false, error: "Поддерживаются только скриншоты PNG, JPG или WebP до 5 МБ." };
}

export function buildSupportTechContext(input: {
  userId: string;
  tier?: string | null;
  strikeCredits?: number | null;
  language?: string | null;
  pageUrl?: string | null;
  userAgent?: string | null;
  viewport?: string | null;
  now?: Date;
}): SupportTechContext {
  return {
    userId: input.userId,
    tier: typeof input.tier === "string" && input.tier.trim() ? input.tier.trim() : "trial",
    strikeCredits:
      typeof input.strikeCredits === "number" && Number.isFinite(input.strikeCredits)
        ? Math.max(0, Math.round(input.strikeCredits))
        : 0,
    language: input.language === "en" ? "en" : "ru",
    pageUrl: input.pageUrl ? input.pageUrl.trim().slice(0, 500) : null,
    userAgent: input.userAgent ? input.userAgent.trim().slice(0, 300) : null,
    viewport: input.viewport ? input.viewport.trim().slice(0, 64) : null,
    capturedAt: (input.now ?? new Date()).toISOString(),
  };
}

export type NotificationTask = {
  channel: "telegram" | "email";
  send: () => Promise<{ ok: boolean; error?: string }>;
};

/**
 * Безопасная параллельная отправка уведомлений админу: сбой или исключение в любом
 * канале логируется и возвращается в отчёте, но никогда не роняет создание тикета.
 */
export async function dispatchSupportNotifications(
  tasks: readonly NotificationTask[],
): Promise<Array<{ channel: "telegram" | "email"; ok: boolean; error?: string }>> {
  const settled = await Promise.all(
    tasks.map(async (task) => {
      try {
        const res = await task.send();
        return { channel: task.channel, ok: res.ok === true, error: res.error };
      } catch (err) {
        return {
          channel: task.channel,
          ok: false,
          error: err instanceof Error ? err.message : "Notification failed",
        };
      }
    }),
  );
  return settled;
}

export type SupportCabinetNoticeEventType = "widget_ticket" | "telegram_ticket" | "telegram_message";

export type SupportCabinetNoticeEventInput = {
  eventType: SupportCabinetNoticeEventType;
  ticketId: string;
  ticketNumber: string;
  senderName: string;
  senderEmail?: string | null;
  senderTelegram?: string | null;
  category?: SupportCategory | null;
  messagePreview: string;
  messageId?: string | null;
  telegramMessageId?: number | null;
};

export type SupportCabinetNoticePayload = {
  dedupKey: string;
  noticeId: string;
  eventType: SupportCabinetNoticeEventType;
  ticketId: string;
  tone: "warning" | "info";
  title: string;
  detail: string;
  href: string;
};

export function isMissingAdminNotificationsSchemaError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /platform_admin_notifications|schema cache|does not exist/i.test(message);
}

function sanitizeNoticeIdSegment(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function sanitizeNoticeText(raw: string, maxLen: number): string {
  const redacted = raw
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "[hidden]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._-]+)\b/gi, "[hidden]")
    .replace(/\s+/g, " ")
    .trim();
  if (redacted.length <= maxLen) return redacted;
  return `${redacted.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Формирует системное уведомление для колокольчика администраторов в кабинете.
 * `noticeId` строго соответствует /^[a-z0-9-]{1,120}$/ для совместимости с user_notification_reads.
 */
export function buildSupportCabinetNoticePayload(
  input: SupportCabinetNoticeEventInput,
): SupportCabinetNoticePayload {
  const ticketIdRaw = input.ticketId.trim();
  const ticketSeg = sanitizeNoticeIdSegment(ticketIdRaw) || "ticket";
  const msgSegSource =
    typeof input.telegramMessageId === "number" && Number.isSafeInteger(input.telegramMessageId)
      ? String(input.telegramMessageId)
      : input.messageId
        ? sanitizeNoticeIdSegment(input.messageId)
        : "msg";

  const rawNoticeId =
    input.eventType === "widget_ticket"
      ? `sup-w-${ticketSeg}`
      : input.eventType === "telegram_ticket"
        ? `sup-tg-${ticketSeg}`
        : `sup-tgm-${ticketSeg}-${msgSegSource || "msg"}`;
  const noticeId = rawNoticeId.slice(0, 120).replace(/-+$/g, "") || "sup-notice";

  const ticketNum = sanitizeNoticeText(input.ticketNumber || "STR", 32);
  const name = sanitizeNoticeText(input.senderName || "Клиент", 60);
  const email = input.senderEmail ? sanitizeNoticeText(input.senderEmail, 80) : "";
  const telegram = input.senderTelegram ? sanitizeNoticeText(input.senderTelegram, 48) : "";
  const contactTag = email || telegram;
  const identity = contactTag && !name.includes(contactTag) ? `${name} (${contactTag})` : name;

  const categoryLabel =
    input.category && input.category in SUPPORT_CATEGORY_LABELS
      ? SUPPORT_CATEGORY_LABELS[input.category].ru
      : null;
  const preview = sanitizeNoticeText(input.messagePreview || "Новое сообщение", 130);

  let title: string;
  let detail: string;
  let tone: "warning" | "info";

  if (input.eventType === "widget_ticket") {
    title = `Новое обращение ${ticketNum} · Виджет`;
    detail = categoryLabel ? `${identity} · ${categoryLabel}: ${preview}` : `${identity}: ${preview}`;
    tone = "warning";
  } else if (input.eventType === "telegram_ticket") {
    title = `Новое обращение ${ticketNum} · Telegram`;
    detail = `${identity}: ${preview}`;
    tone = "warning";
  } else {
    title = `Новое сообщение ${ticketNum} · Telegram`;
    detail = `${identity}: ${preview}`;
    tone = "info";
  }

  return {
    dedupKey: noticeId,
    noticeId,
    eventType: input.eventType,
    ticketId: ticketIdRaw,
    tone,
    title: title.slice(0, 140),
    detail: detail.slice(0, 260),
    href: `/admin/support?tab=tickets&ticket=${encodeURIComponent(ticketIdRaw)}`,
  };
}

export async function recordSupportCabinetNoticeSafe(
  input: SupportCabinetNoticeEventInput,
  writer: (payload: SupportCabinetNoticePayload) => Promise<void>,
): Promise<{ ok: true; payload: SupportCabinetNoticePayload } | { ok: false; payload: SupportCabinetNoticePayload; error: string }> {
  const payload = buildSupportCabinetNoticePayload(input);
  try {
    await writer(payload);
    return { ok: true, payload };
  } catch (err) {
    return {
      ok: false,
      payload,
      error: err instanceof Error ? err.message : "Failed to persist support notification",
    };
  }
}
