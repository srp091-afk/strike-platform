import type OpenAI from "openai";

import { sanitizeTextForTts } from "@/lib/voice/widget-message";

export type VoiceActionCardType = "payment_link" | "booking_link" | "booking_confirmed";

export type VoiceActionCardProvider =
  | "stripe"
  | "yookassa"
  | "prodamus"
  | "dikidi"
  | "google_calendar"
  | "yclients";

export type VoiceActionCardData = {
  id: string;
  type: VoiceActionCardType;
  provider: VoiceActionCardProvider;
  title: string;
  subtitle?: string;
  amountFormatted?: string;
  url?: string;
  ctaLabel?: string;
};

export type VoiceToolCapabilities = {
  leadCaptureEnabled: boolean;
  googleCalendarEnabled: boolean;
  yclientsEnabled: boolean;
  dikidiEnabled: boolean;
  paymentsEnabled: boolean;
};

const VALID_TYPES = new Set<VoiceActionCardType>(["payment_link", "booking_link", "booking_confirmed"]);
const VALID_PROVIDERS = new Set<VoiceActionCardProvider>([
  "stripe",
  "yookassa",
  "prodamus",
  "dikidi",
  "google_calendar",
  "yclients",
]);

/**
 * Разрешает только безопасные HTTPS-ссылки для action_card.
 * Блокирует http:, javascript:, data:, vbscript:, пустые и повреждённые URL.
 */
export function normalizeActionCardUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\s]/.test(trimmed)) return undefined;
  if (!/^https:\/\//i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return undefined;
    if (parsed.username || parsed.password) return undefined;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".")) return undefined;
    return parsed.toString().slice(0, 2000);
  } catch {
    return undefined;
  }
}

export function validateVoiceActionCard(raw: unknown): VoiceActionCardData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;

  const type = typeof source.type === "string" && VALID_TYPES.has(source.type as VoiceActionCardType)
    ? (source.type as VoiceActionCardType)
    : null;
  const provider =
    typeof source.provider === "string" && VALID_PROVIDERS.has(source.provider as VoiceActionCardProvider)
      ? (source.provider as VoiceActionCardProvider)
      : null;
  const title = typeof source.title === "string" ? source.title.trim().slice(0, 140) : "";

  if (!type || !provider || !title) return null;

  const hasRawUrl = typeof source.url === "string" && source.url.trim().length > 0;
  const safeUrl = normalizeActionCardUrl(source.url);

  if (type === "payment_link" || type === "booking_link") {
    if (!safeUrl) return null;
  } else if (hasRawUrl && !safeUrl) {
    return null;
  }

  const id =
    typeof source.id === "string" && source.id.trim()
      ? source.id.trim().slice(0, 80)
      : `${type}-${provider}`;
  const subtitle =
    typeof source.subtitle === "string" && source.subtitle.trim()
      ? source.subtitle.trim().slice(0, 200)
      : undefined;
  const amountFormatted =
    typeof source.amountFormatted === "string" && source.amountFormatted.trim()
      ? source.amountFormatted.trim().slice(0, 64)
      : undefined;
  const ctaLabel =
    typeof source.ctaLabel === "string" && source.ctaLabel.trim()
      ? source.ctaLabel.trim().slice(0, 48)
      : undefined;

  return {
    id,
    type,
    provider,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(amountFormatted ? { amountFormatted } : {}),
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(ctaLabel ? { ctaLabel } : {}),
  };
}

export function formatVoicePaymentAmount(amount: number, currency: string, lang?: string): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const code = (currency || "RUB").trim().toUpperCase();
  const locale = lang?.trim().toLowerCase().startsWith("en") ? "en-US" : "ru-RU";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      maximumFractionDigits: Number.isInteger(safeAmount) ? 0 : 2,
    }).format(safeAmount);
  } catch {
    const formatted = Number.isInteger(safeAmount) ? String(safeAmount) : safeAmount.toFixed(2);
    return `${formatted} ${code}`;
  }
}

export function getDefaultActionCardCta(type: VoiceActionCardType, lang?: string | null): string {
  const isEn = typeof lang === "string" && lang.trim().toLowerCase().startsWith("en");
  if (type === "payment_link") return isEn ? "Pay now" : "Перейти к оплате";
  if (type === "booking_link") return isEn ? "Book online" : "Записаться онлайн";
  return isEn ? "Open event" : "Открыть запись";
}

/**
 * Удаляет любые сырые URL и markdown-ссылки перед озвучиванием речи через TTS.
 */
export function stripUrlsForVoiceSpeech(text: string): string {
  const cleaned = sanitizeTextForTts(text);
  if (!cleaned) return "";
  return cleaned
    .replace(/\b(?:https?|javascript|data):\/\/\S+/gi, "")
    .replace(/\bwww\.\S+/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

const NOTIFY_DESCRIPTION =
  "Сохранить лид клиента в CRM и уведомить менеджера. Вызывай, когда клиент назвал контактные данные (телефон, email, мессенджер) или попросил связаться с менеджером.";

const NOTIFY_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    event_reason: {
      type: "string",
      description: "Краткая причина передачи лида менеджеру.",
    },
    extracted_data: {
      type: "object",
      description: "Собранные из диалога данные: name (имя), phone (телефон), email, интерес/услуга и любые другие поля.",
      additionalProperties: { type: "string" },
    },
  },
  required: ["event_reason", "extracted_data"],
};

const CHECK_AVAILABILITY_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    date: { type: "string", description: "Дата в формате YYYY-MM-DD." },
  },
  required: ["date"],
};

const BOOK_SLOT_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    start_time: { type: "string", description: "Начало слота, как в ответе check_availability (ISO YYYY-MM-DDTHH:MM:SS)." },
    end_time: { type: "string", description: "Конец слота, как в ответе check_availability." },
    client_name: { type: "string", description: "Имя клиента." },
    client_contact: { type: "string", description: "Телефон или email клиента." },
  },
  required: ["start_time", "end_time", "client_name", "client_contact"],
};

const BOOKING_SERVICES_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    staff_id: { type: "number", description: "Необязательный ID мастера." },
  },
  required: [],
};

const BOOKING_STAFF_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    service_ids: {
      type: "array",
      items: { type: "number" },
      description: "Необязательные ID услуг.",
    },
  },
  required: [],
};

const BOOKING_SLOTS_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    date: { type: "string", description: "Дата в формате YYYY-MM-DD." },
    staff_id: { type: "number", description: "ID мастера. Не передавай, если клиент ещё не выбрал мастера." },
    service_ids: { type: "array", items: { type: "number" }, description: "ID выбранных услуг." },
  },
  required: ["date"],
};

const BOOKING_RECORD_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    fullname: { type: "string", description: "Имя клиента. Сначала уточни в диалоге." },
    phone: { type: "string", description: "Телефон клиента. Сначала уточни в диалоге." },
    email: { type: "string", description: "Email клиента, если назвал." },
    service_ids: { type: "array", items: { type: "number" }, description: "ID услуг из booking_get_services." },
    staff_id: { type: "number", description: "ID мастера из booking_get_staff или слота." },
    datetime: { type: "string", description: "Дата и время слота из booking_check_slots (YYYY-MM-DDTHH:MM:SS)." },
    comment: { type: "string", description: "Короткий комментарий, если есть." },
  },
  required: ["fullname", "phone", "service_ids", "staff_id", "datetime"],
};

const DIKIDI_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    service_name: { type: "string", description: "Название услуги или мастера, если клиент уже уточнил." },
    note: { type: "string", description: "Короткая подсказка для карточки записи (например, желаемая дата)." },
  },
  required: [],
};

const PAYMENT_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    amount: { type: "number", description: "Итоговая сумма к оплате. Бери строго из Базы Знаний или инструкций." },
    description: { type: "string", description: "Название товара, курса или услуги." },
    currency: { type: "string", description: "Валюта: USD, EUR, RUB. Если не указана, берётся валюта шлюза." },
    provider: {
      type: "string",
      enum: ["stripe", "yookassa", "prodamus"],
      description: "Платёжный шлюз. Не передавай, если подключён только один.",
    },
  },
  required: ["amount", "description"],
};

type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export function buildActiveVoiceToolDefinitions(caps: VoiceToolCapabilities): {
  chatTools: OpenAI.Chat.ChatCompletionTool[];
  responseTools: OpenAI.Responses.FunctionTool[];
  toolNames: string[];
} {
  const specs: ToolSpec[] = [];

  if (caps.leadCaptureEnabled) {
    specs.push({ name: "notify_manager", description: NOTIFY_DESCRIPTION, parameters: NOTIFY_PARAMETERS });
  }
  if (caps.googleCalendarEnabled) {
    specs.push(
      {
        name: "check_availability",
        description: "Проверить свободные слоты Google Календаря на конкретную дату YYYY-MM-DD.",
        parameters: CHECK_AVAILABILITY_PARAMETERS,
      },
      {
        name: "book_slot",
        description: "Записать клиента в Google Календарь после подтверждения времени и контактов.",
        parameters: BOOK_SLOT_PARAMETERS,
      },
    );
  }
  if (caps.yclientsEnabled) {
    specs.push(
      {
        name: "booking_get_services",
        description: "Получить список услуг и цен YCLIENTS / Altegio.",
        parameters: BOOKING_SERVICES_PARAMETERS,
      },
      {
        name: "booking_get_staff",
        description: "Получить список мастеров YCLIENTS / Altegio.",
        parameters: BOOKING_STAFF_PARAMETERS,
      },
      {
        name: "booking_check_slots",
        description: "Проверить свободные окошки YCLIENTS / Altegio на дату YYYY-MM-DD.",
        parameters: BOOKING_SLOTS_PARAMETERS,
      },
      {
        name: "booking_create_record",
        description: "Создать запись клиента в YCLIENTS / Altegio после подтверждения имени, телефона и времени.",
        parameters: BOOKING_RECORD_PARAMETERS,
      },
    );
  }
  if (caps.dikidiEnabled) {
    specs.push({
      name: "open_dikidi_booking",
      description: "Показать клиенту на экране интерактивную карточку-кнопку для онлайн-записи в DIKIDI.",
      parameters: DIKIDI_PARAMETERS,
    });
  }
  if (caps.paymentsEnabled) {
    specs.push({
      name: "create_payment_link",
      description: "Создать платёжную ссылку и сразу вывести кнопку оплаты на экран клиента (без озвучки URL).",
      parameters: PAYMENT_PARAMETERS,
    });
  }

  return {
    toolNames: specs.map((spec) => spec.name),
    chatTools: specs.map((spec) => ({
      type: "function",
      function: {
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
      },
    })),
    responseTools: specs.map((spec) => ({
      type: "function",
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      strict: false,
    })),
  };
}

export function buildVoiceIntegrationsSystemRules(
  caps: VoiceToolCapabilities & {
    gcalDateLabel?: string | null;
    dikidiInstructions?: string;
    paymentProviders?: string[];
  },
): string {
  const blocks: string[] = [];

  if (caps.googleCalendarEnabled || caps.yclientsEnabled) {
    const todayHint = caps.gcalDateLabel ? ` Текущая дата и время: ${caps.gcalDateLabel}.` : "";
    blocks.push(
      `ПРАВИЛА ГОЛОСОВОЙ ЗАПИСИ И КАЛЕНДАРЯ:${todayHint}
- Перед бронированием обязательно уточни нужные детали (услугу или повод, желаемую дату и время, имя клиента и телефон или email).
- Предлагай не больше 3–4 свободных слотов за один ход.
- Проговаривай даты и время естественной устной речью словами, без технических строк и часовых поясов.
- После подтверждения записи коротко подтверди дату, время и имя — карточка записи отобразится у клиента на экране автоматически.`,
    );
  }

  if (caps.dikidiEnabled) {
    const extra = caps.dikidiInstructions?.trim()
      ? ` Доп. указания по записи DIKIDI: ${caps.dikidiInstructions.trim()}`
      : "";
    blocks.push(
      `ПРАВИЛО ОНЛАЙН-ЗАПИСИ DIKIDI:
- У компании подключена онлайн-запись через DIKIDI. Когда клиент готов выбрать время или просит ссылку для записи, вызови функцию open_dikidi_booking.${extra}
- КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО произносить или вставлять в текст URL-ссылки или markdown: просто скажи клиенту на языке диалога, что кнопка онлайн-записи появилась у него на экране.`,
    );
  }

  if (caps.paymentsEnabled) {
    const providersHint =
      caps.paymentProviders && caps.paymentProviders.length > 0
        ? ` Доступные шлюзы: ${caps.paymentProviders.join(", ")}.`
        : "";
    blocks.push(
      `ПРАВИЛА ПРИЁМА ОПЛАТЫ ГОЛОСОМ:${providersHint}
- Бери цены строго из Базы Знаний или инструкций — никогда не придумывай цену сам.
- Когда клиент готов оплатить, вызови create_payment_link.
- КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО произносить или писать в ответе URL, домен или markdown-ссылку! Платёжная карточка появится на экране клиента автоматически. Назови сумму и услугу словами и скажи, что кнопка оплаты уже на экране.`,
    );
  }

  return blocks.join("\n\n");
}
