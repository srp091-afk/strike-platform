/** Типы и константы модуля «Рассылки». Без серверных импортов: используются и в клиентских компонентах. */

export type OutreachStatus = "draft" | "active" | "paused" | "completed";
export type OutreachChannel = "whatsapp" | "telegram" | "instagram";
export type OutreachLogStatus = "queued" | "success" | "error";
export type OutreachMessageType = "ai" | "fixed";
export type OutreachDelayMode = "random" | "fixed";

export const OUTREACH_CHANNELS: ReadonlyArray<{ value: OutreachChannel; label: string }> = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" },
  { value: "instagram", label: "Instagram" },
];

export const OUTREACH_STATUS_LABEL: Record<OutreachStatus, string> = {
  draft: "Черновик",
  active: "В работе",
  paused: "Пауза",
  completed: "Завершена",
};

export const OUTREACH_MAX_ROWS = 5000;

export const OUTREACH_LANGUAGES = [
  "Русский",
  "Английский",
  "Испанский",
  "Немецкий",
  "Французский",
  "Итальянский",
  "Португальский",
  "Арабский",
  "Турецкий",
  "Польский",
  "Украинский",
  "Китайский",
] as const;
export const DEFAULT_OUTREACH_LANGUAGE = "Русский";

export type GoogleSheetsDateFormat = "DD.MM.YY" | "DD.MM.YYYY" | "DD.MM.YYYY HH:mm";

export const GOOGLE_SHEETS_DATE_FORMATS: ReadonlyArray<{ value: GoogleSheetsDateFormat; label: string }> = [
  { value: "DD.MM.YY", label: "03.12.26 (DD.MM.YY)" },
  { value: "DD.MM.YYYY", label: "03.12.2026 (DD.MM.YYYY)" },
  { value: "DD.MM.YYYY HH:mm", label: "03.12.2026 18:08 (DD.MM.YYYY HH:mm)" },
];

export type GoogleSheetsSyncConfig = {
  enabled: boolean;
  spreadsheet_url: string;
  spreadsheet_id: string;
  spreadsheet_title?: string;
  sheet_name: string;
  columns: {
    phone: string;
    date?: string | null;
    status?: string | null;
    sender?: string | null;
    comment?: string | null;
  };
  values: {
    date_format: GoogleSheetsDateFormat;
    status_sent?: string;
    status_error?: string;
    sender_label?: string;
    write_error_to_comment: boolean;
  };
  rules: {
    strict_sender_match: boolean;
    overwrite_existing_date: boolean;
    overwrite_existing_status: boolean;
  };
  last_sync_at?: string | null;
  last_sync_error?: string | null;
};

export const DEFAULT_GOOGLE_SHEETS_CONFIG: GoogleSheetsSyncConfig = {
  enabled: false,
  spreadsheet_url: "",
  spreadsheet_id: "",
  spreadsheet_title: "",
  sheet_name: "",
  columns: {
    phone: "",
    date: null,
    status: null,
    sender: null,
    comment: null,
  },
  values: {
    date_format: "DD.MM.YY",
    status_sent: "",
    status_error: "",
    sender_label: "",
    write_error_to_comment: true,
  },
  rules: {
    strict_sender_match: true,
    overwrite_existing_date: false,
    overwrite_existing_status: false,
  },
  last_sync_at: null,
  last_sync_error: null,
};

function readSheetsCol(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toUpperCase();
  return /^[A-Z]{1,3}$/.test(trimmed) ? trimmed : null;
}

function readDateFormat(value: unknown): GoogleSheetsDateFormat {
  return value === "DD.MM.YYYY" || value === "DD.MM.YYYY HH:mm" ? value : "DD.MM.YY";
}

export function readGoogleSheetsConfig(raw: unknown): GoogleSheetsSyncConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const cols = obj.columns && typeof obj.columns === "object" && !Array.isArray(obj.columns)
    ? (obj.columns as Record<string, unknown>)
    : {};
  const vals = obj.values && typeof obj.values === "object" && !Array.isArray(obj.values)
    ? (obj.values as Record<string, unknown>)
    : {};
  const rules = obj.rules && typeof obj.rules === "object" && !Array.isArray(obj.rules)
    ? (obj.rules as Record<string, unknown>)
    : {};

  return {
    enabled: obj.enabled === true,
    spreadsheet_url: typeof obj.spreadsheet_url === "string" ? obj.spreadsheet_url.trim().slice(0, 500) : "",
    spreadsheet_id: typeof obj.spreadsheet_id === "string" ? obj.spreadsheet_id.trim().slice(0, 200) : "",
    spreadsheet_title: typeof obj.spreadsheet_title === "string" ? obj.spreadsheet_title.trim().slice(0, 200) : undefined,
    sheet_name: typeof obj.sheet_name === "string" ? obj.sheet_name.trim().slice(0, 200) : "",
    columns: {
      phone: readSheetsCol(cols.phone) ?? "",
      date: readSheetsCol(cols.date),
      status: readSheetsCol(cols.status),
      sender: readSheetsCol(cols.sender),
      comment: readSheetsCol(cols.comment),
    },
    values: {
      date_format: readDateFormat(vals.date_format),
      status_sent: typeof vals.status_sent === "string" ? vals.status_sent.trim().slice(0, 200) : "",
      status_error: typeof vals.status_error === "string" ? vals.status_error.trim().slice(0, 200) : "",
      sender_label: typeof vals.sender_label === "string" ? vals.sender_label.trim().slice(0, 200) : "",
      write_error_to_comment: vals.write_error_to_comment !== false,
    },
    rules: {
      strict_sender_match: rules.strict_sender_match !== false,
      overwrite_existing_date: rules.overwrite_existing_date === true,
      overwrite_existing_status: rules.overwrite_existing_status === true,
    },
    last_sync_at: typeof obj.last_sync_at === "string" ? obj.last_sync_at : null,
    last_sync_error: typeof obj.last_sync_error === "string" ? obj.last_sync_error : null,
  };
}

export type OutreachCampaign = {
  id: string;
  name: string;
  agent_id: string | null;
  channel_type: OutreachChannel | null;
  outreach_prompt: string;
  min_delay_minutes: number;
  max_delay_minutes: number;
  daily_limit: number;
  status: OutreachStatus;
  source_columns: string[];
  contact_column: string | null;
  website_column: string | null;
  name_column: string | null;
  social_column: string | null;
  message_type: OutreachMessageType;
  fixed_message: string;
  exact_text_variants: string[];
  fallback_message: string;
  language: string;
  delay_mode: OutreachDelayMode;
  fixed_delay_minutes: number;
  webhook_url: string | null;
  /** HH:MM в часовом поясе кампании. Пустое значение на клиенте трактуется как весь день. */
  work_time_start: string;
  work_time_end: string;
  timezone: string;
  /** true — пояс ещё не выбирали, null — колонка в базе пока не применена. */
  timezone_is_default: boolean | null;
  /** Сообщения QStash с другим номером относятся к прошлому плану и не отправляются. */
  queue_generation: number;
  order_index: number;
  google_sheets_config: GoogleSheetsSyncConfig | null;
  force_activate_agent: boolean;
  created_at: string;
};

export type OutreachCounts = {
  total: number;
  sent: number;
  failed: number;
  sent_today: number;
  daily_limit: number;
  remaining_today: number | null;
};

export function computeRemainingToday(dailyLimit: number, sentToday: number): number | null {
  return dailyLimit > 0 ? Math.max(0, dailyLimit - sentToday) : null;
}

export type OutreachCampaignCard = OutreachCampaign &
  OutreachCounts & {
    agent_name: string | null;
  };

export type OutreachLog = {
  id: string;
  row_index: number;
  contact_data: Record<string, string>;
  strike_status: OutreachLogStatus;
  strike_sent_time: string | null;
  strike_message: string | null;
  strike_error: string | null;
  /** True when the worker has claimed the queued row and is actively sending it. */
  is_processing?: boolean;
};

/**
 * Агент для селекта. `channels` — физически подключённые каналы, с которых можно слать исходящие.
 * `inbound` — те же каналы, у которых включён автоответ бота на входящие.
 */
export type OutreachAgentOption = {
  id: string;
  name: string;
  channels: OutreachChannel[];
  /** Подключённый аккаунт-отправитель по каналам: номер WhatsApp, @бот Telegram. */
  accounts: Partial<Record<OutreachChannel, string>>;
  inbound: OutreachChannel[];
};

export function readOutreachChannel(value: unknown): OutreachChannel | null {
  return value === "whatsapp" || value === "telegram" || value === "instagram" ? value : null;
}

/**
 * Returns true strictly for WhatsApp outreach channels (the canonical `"whatsapp"` channel type
 * shared by both Evolution API and Green API integrations). Returns false for Instagram, Telegram,
 * Email, widget, messenger, viber, sms, empty values, and any other channel.
 */
export function isWhatsAppOutreachChannel(channel: unknown): boolean {
  let raw: unknown = channel;
  if (channel && typeof channel === "object" && !Array.isArray(channel)) {
    const obj = channel as Record<string, unknown>;
    raw = obj.value ?? obj.channel_type ?? obj.type ?? obj.provider;
  }
  if (typeof raw !== "string") return false;
  return raw.trim().toLowerCase() === "whatsapp";
}

export function filterWhatsAppOutreachChannels<T extends OutreachChannel | { value: OutreachChannel }>(
  channels: readonly T[],
): T[] {
  return channels.filter((item) => isWhatsAppOutreachChannel(item));
}

export function readOutreachStatus(value: unknown): OutreachStatus {
  return value === "active" || value === "paused" || value === "completed" ? value : "draft";
}

export type OutreachMapping = {
  contact: string | null;
  website: string | null;
  name: string | null;
  social: string | null;
};

const VARIABLE_ALIASES: Array<{ pattern: RegExp; key: keyof OutreachMapping }> = [
  { pattern: /^(имя|name|first_?name)$/i, key: "name" },
  { pattern: /^(сайт|site|website|url)$/i, key: "website" },
  { pattern: /^(соцсети|соцсеть|social|socials)$/i, key: "social" },
  { pattern: /^(телефон|номер|контакт|phone|contact|email|e-?mail)$/i, key: "contact" },
];

/**
 * Подставляет {{Переменные}} в «точный текст». Сначала проверяются алиасы колонок из маппинга
 * ({{Имя}}, {{Сайт}}, {{Соцсети}}, {{Телефон}}), затем точное название любой колонки базы.
 * Неизвестная переменная заменяется пустой строкой, чтобы {{...}} никогда не попал клиенту.
 */
export function renderFixedMessage(template: string, contact: Record<string, string>, mapping: OutreachMapping) {
  return template
    .replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, raw: string) => {
      const variable = raw.trim();
      const alias = VARIABLE_ALIASES.find((item) => item.pattern.test(variable));
      const mapped = alias ? mapping[alias.key] : null;
      if (mapped && contact[mapped] !== undefined) return contact[mapped].trim();
      if (contact[variable] !== undefined) return contact[variable].trim();
      const insensitive = Object.keys(contact).find((column) => column.toLowerCase() === variable.toLowerCase());
      return insensitive ? contact[insensitive].trim() : "";
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?;:])/g, "$1")
    .trim();
}
