import type { AntiBotSettings } from "@/lib/agents/anti-bot";
import type { HumanizeSettings } from "@/lib/agents/humanize-text";
import type { AgentCrmConfig } from "@/lib/crm/agent-routing";
import type { TextDemoSummary } from "@/lib/demo/text-demo-config";

export type AgentType = "text" | "voice";

export function readAgentType(value: unknown): AgentType {
  return value === "voice" ? "voice" : "text";
}

export type VoiceAgentSummary = {
  voice_name: string;
  voice_engine: string;
  language: string;
  widget_enabled: boolean;
};

export const AGENT_MODELS = [
  { value: "gpt-4.1-mini", label: "Быстрая для голоса" },
  { value: "gpt-4o-mini", label: "Базовая" },
  { value: "gpt-4o", label: "Продвинутая" },
  { value: "gpt-6-astra", label: "GPT-6 Astra" },
  { value: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
] as const;

export type AgentModel = (typeof AGENT_MODELS)[number]["value"];

export const DEFAULT_AGENT_MODEL: AgentModel = "gpt-4o";
export const DEFAULT_VOICE_AGENT_MODEL: AgentModel = "gpt-4.1-mini";

export function normalizeAgentModel(value: unknown): AgentModel {
  if (typeof value === "string" && isAgentModel(value)) return value;
  return DEFAULT_AGENT_MODEL;
}

export type ActiveChannels = {
  whatsapp: boolean;
  telegram: boolean;
  instagram: boolean;
  /** Веб-виджет подключён (инициализирован) для агента. */
  widget: boolean;
};

/**
 * Новый агент: ни один канал ещё физически не подключён, поэтому все тумблеры
 * строго выключены (wa_is_active в БД при создании тоже остаётся false —
 * saveAgent ставит его только вместе с реальными кредами WhatsApp).
 */
export const DEFAULT_ACTIVE_CHANNELS: ActiveChannels = {
  whatsapp: false,
  telegram: false,
  instagram: false,
  widget: false,
};

export function readActiveChannels(value: unknown): ActiveChannels {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_ACTIVE_CHANNELS };
  }

  const record = value as Record<string, unknown>;
  return {
    whatsapp: record.whatsapp === true,
    telegram: record.telegram === true,
    instagram: record.instagram === true,
    widget: record.widget === true,
  };
}

/** Способ подключения Telegram: обычный бот (@BotFather) или личный аккаунт (MTProto). */
export type TelegramType = "bot" | "userbot";

export const TELEGRAM_TYPES: { value: TelegramType; label: string }[] = [
  { value: "bot", label: "Telegram Bot" },
  { value: "userbot", label: "Личный аккаунт" },
];

export function readTelegramType(value: unknown): TelegramType {
  return value === "userbot" ? "userbot" : "bot";
}

/**
 * Конфигурация канала Telegram в таблице `agents`.
 * Для `bot` заполняется только `telegram_bot_token`, для `userbot` —
 * `telegram_phone` + `telegram_api_id` + `telegram_api_hash`.
 */
export type TelegramConfig = {
  telegram_type: TelegramType;
  telegram_bot_token: string | null;
  telegram_phone: string | null;
  telegram_api_id: string | null;
  telegram_api_hash: string | null;
  /** StringSession GramJS после успешного MTProto-входа (секрет, равен доступу к аккаунту). */
  telegram_session: string | null;
};

export const WIDGET_POSITIONS = ["bottom-right", "bottom-center", "bottom-left"] as const;
export type WidgetPosition = (typeof WIDGET_POSITIONS)[number];

export function readWidgetPosition(value: unknown): WidgetPosition {
  return WIDGET_POSITIONS.includes(value as WidgetPosition) ? (value as WidgetPosition) : "bottom-right";
}

/** Настройки веб-виджета чата на сайте клиента. */
export type WidgetSettings = {
  widget_position: WidgetPosition;
  widget_agent_name: string;
  widget_operator_name: string;
  widget_auto_open: boolean;
  widget_open_delay: number;
  widget_color_header_bg: string;
  widget_color_header_text: string;
  widget_greeting: string;
  widget_avatar_agent: string | null;
  widget_avatar_operator: string | null;
  widget_hide_branding?: boolean;
};

export const DEFAULT_WIDGET_SETTINGS: WidgetSettings = {
  widget_position: "bottom-right",
  widget_agent_name: "AI-Ассистент",
  widget_operator_name: "Менеджер",
  widget_auto_open: false,
  widget_open_delay: 5,
  widget_color_header_bg: "#171717",
  widget_color_header_text: "#f5f5f5",
  widget_greeting: "Здравствуйте! Я — AI-ассистент. Готов ответить на ваши вопросы.",
  widget_avatar_agent: null,
  widget_avatar_operator: null,
  widget_hide_branding: false,
};

export function readWidgetText(value: unknown, fallback: string, maxLength = 120): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, maxLength);
  return trimmed || fallback;
}

export function readWidgetDelay(value: unknown): number {
  const delay = Number(value);
  if (!Number.isFinite(delay)) return DEFAULT_WIDGET_SETTINGS.widget_open_delay;
  return Math.min(60, Math.max(1, Math.round(delay)));
}

export function readWidgetColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : fallback;
}

export function readWidgetAvatar(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Собрать WidgetSettings из плоских колонок widget_* (и active_channels.widget_hide_branding) строки агента. */
export function readWidgetSettings(source: Record<string, unknown> | null | undefined): WidgetSettings {
  const row = source ?? {};
  const activeChannels =
    row.active_channels && typeof row.active_channels === "object" && !Array.isArray(row.active_channels)
      ? (row.active_channels as Record<string, unknown>)
      : null;
  return {
    widget_position: readWidgetPosition(row.widget_position),
    widget_agent_name: readWidgetText(row.widget_agent_name, DEFAULT_WIDGET_SETTINGS.widget_agent_name),
    widget_operator_name: readWidgetText(row.widget_operator_name, DEFAULT_WIDGET_SETTINGS.widget_operator_name),
    widget_auto_open: row.widget_auto_open === true,
    widget_open_delay: readWidgetDelay(row.widget_open_delay),
    widget_color_header_bg: readWidgetColor(row.widget_color_header_bg, DEFAULT_WIDGET_SETTINGS.widget_color_header_bg),
    widget_color_header_text: readWidgetColor(row.widget_color_header_text, DEFAULT_WIDGET_SETTINGS.widget_color_header_text),
    widget_greeting: readWidgetText(row.widget_greeting, DEFAULT_WIDGET_SETTINGS.widget_greeting, 1000),
    widget_avatar_agent: readWidgetAvatar(row.widget_avatar_agent),
    widget_avatar_operator: readWidgetAvatar(row.widget_avatar_operator),
    widget_hide_branding: row.widget_hide_branding === true || activeChannels?.widget_hide_branding === true,
  };
}

export type AgentRecord = {
  id: string;
  agent_type: AgentType;
  voiceSummary?: VoiceAgentSummary | null;
  textDemo?: TextDemoSummary | null;
  /** Позиция в списке (drag-and-drop), меньше — выше. */
  order_index: number;
  name: string;
  system_prompt: string;
  model: string;
  temperature: number;
  is_active: boolean;
  active_channels: ActiveChannels;
  channel_delays: ChannelDelays;
  human_handoff_duration: HandoffDuration;
  limit_agent_messages: number;
  limit_client_messages: number;
  limit_total_messages: number;
  split_messages: boolean;
  split_pause_min_sec: number;
  split_pause_max_sec: number;
  followup_enabled: boolean;
  followup_interval_hours: number;
  followup_max_count: number;
  followup_template: string | null;
  humanize: HumanizeSettings;
  anti_bot: AntiBotSettings;
  read_links_in_chat: boolean;
  waInstanceId: string | null;
  waApiToken: string | null;
  waPhoneNumber: string | null;
  waIsActive: boolean;
  tgBotUsername: string | null;
  tgIsActive: boolean;
  /** Instagram Direct: токен в клиент не отдаётся. */
  igAccountId: string | null;
  igUsername: string | null;
  igAvatarUrl: string | null;
  telegram_type: TelegramType;
  telegram_bot_token: string | null;
  telegram_phone: string | null;
  telegram_api_id: string | null;
  telegram_api_hash: string | null;
  telegram_session: string | null;
  telegram_chat_id: string | null;
  notify_email_enabled: boolean;
  notify_email_address: string | null;
  /** Маршрутизация агента в встроенную STRIKE CRM. */
  crm_config: AgentCrmConfig;
  /** Google Calendar подключён. Сам refresh token в клиент не попадает. */
  gcalConnected: boolean;
  gcalTimezone: string;
  webhook_url: string | null;
  webhook_secret: string | null;
  /** amoCRM/Kommo подключён. Долгосрочный токен в клиент не попадает. */
  amoConnected: boolean;
  amo_domain: string | null;
  amo_pipeline_id: string | null;
  amo_handoff_status_id: string | null;
  /** Pipedrive подключён. API-токен в клиент не попадает. */
  pipedriveConnected: boolean;
  pipedrive_pipeline_id: string | null;
  pipedrive_handoff_stage_id: string | null;
  /** Битрикс24 подключён. URL входящего вебхука в клиент не попадает. */
  bitrixConnected: boolean;
  bitrix_openline_id: string | null;
  bitrix_responsible_id: string | null;
  bitrix_handoff_status_id: string | null;
  /** YCLIENTS / Altegio подключён. Partner Token и User Token в клиент не попадают. */
  yclientsConnected: boolean;
  yclients_platform: "yclients" | "altegio";
  yclients_company_id: string | null;
  /** Прямая ссылка онлайн-записи DIKIDI. Пустая строка на клиенте значит, что ссылки нет. */
  dikidi_booking_url: string | null;
  /** Stripe подключён. Secret Key и Webhook Secret в клиент не попадают. */
  stripeConnected: boolean;
  stripe_currency: string;
  /** ЮKassa подключена. Секретный ключ в клиент не попадает. */
  yookassaConnected: boolean;
  yookassa_shop_id: string | null;
  /** Продамус подключён. Секретный ключ в клиент не попадает. */
  prodamusConnected: boolean;
  prodamus_shop_url: string | null;
  payment_success_message: string | null;
  payment_return_url: string | null;
  /** Номер счётчика Яндекс.Метрики. Публичный идентификатор. */
  ym_counter_id: string | null;
  /** Measurement ID GA4. Публичный идентификатор. */
  ga4_measurement_id: string | null;
  /** Отправлять события виджета в уже установленный gtag / dataLayer. */
  ga4_enabled: boolean;
  /** SMS (Twilio) включён. Auth Token в клиент не попадает. */
  twilio_sms_enabled: boolean;
  twilioSmsConnected: boolean;
  twilio_account_sid: string | null;
  twilio_sms_number: string | null;
  /** Viber-бот включён. Auth Token в клиент не попадает. */
  viber_enabled: boolean;
  viberConnected: boolean;
  viber_bot_name: string | null;
  /** Почтовый ящик IMAP/SMTP включён. Пароль в клиент не попадает. */
  email_enabled: boolean;
  emailConnected: boolean;
  email_address: string | null;
  email_imap_host: string | null;
  email_imap_port: number;
  email_smtp_host: string | null;
  email_smtp_port: number;
  /** Facebook Messenger включён. Токен страницы в клиент не попадает. */
  fb_messenger_enabled: boolean;
  fbMessengerConnected: boolean;
  fb_page_id: string | null;
  fb_page_name: string | null;
  widget_position: WidgetPosition;
  widget_agent_name: string;
  widget_operator_name: string;
  widget_auto_open: boolean;
  widget_open_delay: number;
  widget_color_header_bg: string;
  widget_color_header_text: string;
  widget_greeting: string;
  widget_avatar_agent: string | null;
  widget_avatar_operator: string | null;
  widget_hide_branding?: boolean;
  created_at: string;
};

/** Подпись подключённого Telegram-канала: @username бота или номер личного аккаунта. */
export function telegramChannelLabel(
  agent: Pick<AgentRecord, "telegram_type" | "telegram_phone" | "telegram_session" | "tgBotUsername" | "telegram_bot_token">,
): string | null {
  if (agent.telegram_type === "userbot") {
    // Личный аккаунт считается подключённым только после MTProto-входа (есть сессия).
    return agent.telegram_phone && agent.telegram_session ? agent.telegram_phone : null;
  }
  if (agent.tgBotUsername) {
    const username = agent.tgBotUsername.replace(/^@/, "");
    return username ? `@${username}` : null;
  }
  return agent.telegram_bot_token ? "Telegram Bot" : null;
}

export function isTelegramConnected(
  agent: Pick<AgentRecord, "telegram_type" | "telegram_phone" | "telegram_session" | "tgBotUsername" | "telegram_bot_token">,
): boolean {
  return telegramChannelLabel(agent) !== null;
}

/**
 * Канал реально работает, только если он физически подключён И включён тумблером.
 * Флаги в active_channels могут «залипнуть» (по умолчанию/после отключения номера), поэтому
 * WhatsApp и Telegram проверяем по наличию подключения. Instagram и виджет подключения не требуют.
 */
export function effectiveActiveChannels(
  agent: Pick<
    AgentRecord,
    | "active_channels"
    | "waInstanceId"
    | "waPhoneNumber"
    | "waIsActive"
    | "telegram_type"
    | "telegram_phone"
    | "telegram_session"
    | "tgBotUsername"
    | "telegram_bot_token"
  >,
): ActiveChannels {
  const whatsappConnected = Boolean(agent.waInstanceId || agent.waPhoneNumber || agent.waIsActive);
  return {
    whatsapp: whatsappConnected && agent.active_channels.whatsapp,
    telegram: isTelegramConnected(agent) && agent.active_channels.telegram,
    instagram: agent.active_channels.instagram,
    widget: agent.active_channels.widget,
  };
}

export const HANDOFF_DURATIONS = [
  { value: "1_hour", label: "1 час" },
  { value: "3_hours", label: "3 часа" },
  { value: "24_hours", label: "24 часа" },
  { value: "forever", label: "Бессрочно, до ручного включения" },
] as const;

export type HandoffDuration = (typeof HANDOFF_DURATIONS)[number]["value"];

export function readHandoffDuration(value: unknown): HandoffDuration {
  if (value === "1_hour" || value === "3_hours" || value === "24_hours" || value === "forever") {
    return value;
  }
  return "1_hour";
}

export function handoffPauseUntil(duration: HandoffDuration, now = Date.now()) {
  if (duration === "forever") {
    const date = new Date(now);
    date.setUTCFullYear(date.getUTCFullYear() + 100);
    return date.toISOString();
  }
  const hours = duration === "1_hour" ? 1 : duration === "3_hours" ? 3 : 24;
  return new Date(now + hours * 60 * 60 * 1000).toISOString();
}

export function isBotPauseActive(until: unknown, now = Date.now()) {
  if (until == null || until === "") return false;
  const time = Date.parse(String(until));
  return Number.isFinite(time) && time > now;
}

export function readMessageLimit(value: unknown) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit < 0) return 0;
  return Math.round(limit);
}

/** Ключи задержек по каналам (в JSONB agents.channel_delays). Веб-виджет там называется web_widget. */
export type ChannelDelayKey = "whatsapp" | "telegram" | "instagram" | "web_widget";
export type ChannelDelays = Record<ChannelDelayKey, number>;

export const DEFAULT_CHANNEL_DELAYS: ChannelDelays = { whatsapp: 0, telegram: 0, instagram: 0, web_widget: 0 };

/** Верхняя граница для WhatsApp/Telegram/Instagram: маршруты вебхуков живут до 300 с. */
export const MAX_CHANNEL_DELAY_SECONDS = 120;
/** Веб-виджет и симулятор отвечают в рамках одного HTTP-запроса, поэтому ждут не дольше 30 с. */
export const WIDGET_DELAY_CAP_SECONDS = 30;

export function readDelaySeconds(value: unknown, max = MAX_CHANNEL_DELAY_SECONDS) {
  const delay = Number(value);
  if (!Number.isFinite(delay) || delay < 0) return 0;
  return Math.min(max, Math.round(delay));
}

export function readChannelDelays(value: unknown): ChannelDelays {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    whatsapp: readDelaySeconds(record.whatsapp),
    telegram: readDelaySeconds(record.telegram),
    instagram: readDelaySeconds(record.instagram),
    web_widget: readDelaySeconds(record.web_widget, WIDGET_DELAY_CAP_SECONDS),
  };
}

export function sameChannelDelays(a: ChannelDelays, b: ChannelDelays) {
  return a.whatsapp === b.whatsapp && a.telegram === b.telegram && a.instagram === b.instagram && a.web_widget === b.web_widget;
}

export function readSplitMessages(value: unknown) {
  return value === true || value === "true";
}

export const DEFAULT_SPLIT_PAUSE_MIN_SEC = 2;
export const DEFAULT_SPLIT_PAUSE_MAX_SEC = 4;
export const MAX_SPLIT_PAUSE_SEC = 60;

function readSplitPauseValue(value: unknown, fallback: number) {
  if (value == null || value === "") return fallback;
  const sec = Number(value);
  if (!Number.isFinite(sec) || sec < 0) return fallback;
  return Math.min(MAX_SPLIT_PAUSE_SEC, Math.round(sec));
}

/** Пауза между пузырями (сек). Пустые/некорректные значения → 2–4 с; max < min поднимается до min. */
export function readSplitPause(minValue: unknown, maxValue: unknown) {
  const min = readSplitPauseValue(minValue, DEFAULT_SPLIT_PAUSE_MIN_SEC);
  const max = Math.max(min, readSplitPauseValue(maxValue, Math.max(min, DEFAULT_SPLIT_PAUSE_MAX_SEC)));
  return { min, max };
}

export const DEFAULT_FOLLOWUP_INTERVAL_HOURS = 24;
export const DEFAULT_FOLLOWUP_MAX_COUNT = 2;

export function readFollowupInterval(value: unknown) {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 1) return DEFAULT_FOLLOWUP_INTERVAL_HOURS;
  return Math.min(24 * 30, Math.round(hours));
}

export function readFollowupMaxCount(value: unknown) {
  const count = Number(value);
  if (!Number.isFinite(count) || count < 0) return DEFAULT_FOLLOWUP_MAX_COUNT;
  return Math.min(20, Math.round(count));
}

export function isAgentModel(value: string): value is AgentModel {
  return AGENT_MODELS.some((model) => model.value === value);
}
