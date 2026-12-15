import { readGa4MeasurementId, readYmCounterId } from "@/lib/widget-analytics";
import type { VoiceTranscriptEntry } from "@/lib/voice/types";

export const VOICE_WEBHOOK_EVENTS = [
  "voice.session.started",
  "voice.lead.captured",
  "voice.booking.created",
  "voice.payment.created",
  "voice.payment.succeeded",
  "voice.session.ended",
] as const;

export type VoiceWebhookEvent = (typeof VOICE_WEBHOOK_EVENTS)[number];

export const DEFAULT_VOICE_WEBHOOK_EVENTS: readonly VoiceWebhookEvent[] = [
  "voice.session.started",
  "voice.lead.captured",
  "voice.booking.created",
  "voice.payment.created",
  "voice.payment.succeeded",
  "voice.session.ended",
];

export const DEFAULT_VOICE_ANALYTICS_GOALS = {
  widget_opened: "voice_widget_opened",
  call_started: "voice_call_started",
  lead_captured: "voice_lead_captured",
  call_ended: "voice_call_ended",
} as const;

export type VoiceAnalyticsGoalKey = keyof typeof DEFAULT_VOICE_ANALYTICS_GOALS;
export type VoiceAnalyticsGoalsConfig = Record<VoiceAnalyticsGoalKey, string>;

export type VoiceIntegrationsConfig = {
  webhook_events: VoiceWebhookEvent[];
  analytics_goals: VoiceAnalyticsGoalsConfig;
  gcal_slot_minutes: number;
  gcal_buffer_minutes: number;
  dikidi_instructions: string;
};

export const DEFAULT_VOICE_INTEGRATIONS_CONFIG: VoiceIntegrationsConfig = {
  webhook_events: [...DEFAULT_VOICE_WEBHOOK_EVENTS],
  analytics_goals: { ...DEFAULT_VOICE_ANALYTICS_GOALS },
  gcal_slot_minutes: 30,
  gcal_buffer_minutes: 0,
  dikidi_instructions: "",
};

export type VoicePublicAnalyticsConfig = {
  ymCounterId: string | null;
  ga4MeasurementId: string | null;
  ga4Enabled: boolean;
  goals: VoiceAnalyticsGoalsConfig;
};

export type VoiceLeadSnapshot = {
  name: string | null;
  phone: string | null;
  email: string | null;
  messenger: string | null;
  reason: string | null;
  extractedData: Record<string, string>;
};

export type VoiceSessionBookingRecord = {
  id: string;
  provider: "google_calendar" | "yclients";
  title: string;
  dateTime: string;
  service?: string;
  staff?: string;
  clientName?: string;
  clientPhone?: string;
  clientEmail?: string;
  eventUrl?: string;
  createdAt: string;
};

export type VoiceSessionPaymentRecord = {
  id: string;
  provider: "stripe" | "yookassa" | "prodamus";
  amount: number;
  currency: string;
  description: string;
  paymentUrl?: string;
  status: "pending" | "paid";
  createdAt: string;
  paidAt?: string;
};

export type VoiceCallContext = {
  sessionId: string;
  agentId: string;
  agentName: string;
  source: "widget" | "demo";
  originHost: string | null;
  pageUrl: string | null;
  language: string | null;
  durationSec: number;
  status: string;
  startedAt: string;
  endedAt: string | null;
  lead: VoiceLeadSnapshot | null;
  bookings?: VoiceSessionBookingRecord[];
  payments?: VoiceSessionPaymentRecord[];
  summary: string;
  transcript: VoiceTranscriptEntry[];
};

export const VOICE_TAB_VALUES = [
  "main",
  "speech",
  "prompt",
  "knowledge",
  "widget",
  "integrations",
  "sessions",
] as const;

export type VoiceTabValue = (typeof VOICE_TAB_VALUES)[number];

const GOAL_NAME_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const VOICE_TAB_SET = new Set<string>(VOICE_TAB_VALUES);
const VOICE_WEBHOOK_EVENT_SET = new Set<string>(VOICE_WEBHOOK_EVENTS);

export function normalizeVoiceTab(value?: string | null): VoiceTabValue {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (normalized === "limits") return "integrations";
  return VOICE_TAB_SET.has(normalized) ? (normalized as VoiceTabValue) : "main";
}

export function normalizeVoiceGoalName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return GOAL_NAME_RE.test(trimmed) ? trimmed : fallback;
}

function clampIntRange(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function readVoiceIntegrationsConfig(raw: unknown): VoiceIntegrationsConfig {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  let webhookEvents: VoiceWebhookEvent[] = [...DEFAULT_VOICE_WEBHOOK_EVENTS];
  if (Array.isArray(source.webhook_events)) {
    const seen = new Set<VoiceWebhookEvent>();
    const filtered: VoiceWebhookEvent[] = [];
    for (const item of source.webhook_events) {
      if (typeof item !== "string" || !VOICE_WEBHOOK_EVENT_SET.has(item)) continue;
      const typed = item as VoiceWebhookEvent;
      if (seen.has(typed)) continue;
      seen.add(typed);
      filtered.push(typed);
    }
    webhookEvents = filtered;
  }

  const rawGoals =
    source.analytics_goals && typeof source.analytics_goals === "object" && !Array.isArray(source.analytics_goals)
      ? (source.analytics_goals as Record<string, unknown>)
      : {};

  return {
    webhook_events: webhookEvents,
    analytics_goals: {
      widget_opened: normalizeVoiceGoalName(rawGoals.widget_opened, DEFAULT_VOICE_ANALYTICS_GOALS.widget_opened),
      call_started: normalizeVoiceGoalName(rawGoals.call_started, DEFAULT_VOICE_ANALYTICS_GOALS.call_started),
      lead_captured: normalizeVoiceGoalName(rawGoals.lead_captured, DEFAULT_VOICE_ANALYTICS_GOALS.lead_captured),
      call_ended: normalizeVoiceGoalName(rawGoals.call_ended, DEFAULT_VOICE_ANALYTICS_GOALS.call_ended),
    },
    gcal_slot_minutes: clampIntRange(source.gcal_slot_minutes, DEFAULT_VOICE_INTEGRATIONS_CONFIG.gcal_slot_minutes, 15, 120),
    gcal_buffer_minutes: clampIntRange(source.gcal_buffer_minutes, DEFAULT_VOICE_INTEGRATIONS_CONFIG.gcal_buffer_minutes, 0, 60),
    dikidi_instructions:
      typeof source.dikidi_instructions === "string" ? source.dikidi_instructions.trim().slice(0, 400) : "",
  };
}

export function isVoiceWebhookEventEnabled(
  config: VoiceIntegrationsConfig,
  event: VoiceWebhookEvent,
): boolean {
  return config.webhook_events.includes(event);
}

export function buildPublicVoiceAnalytics(
  agentRow: Record<string, unknown> | null | undefined,
  integrationsConfig: VoiceIntegrationsConfig = DEFAULT_VOICE_INTEGRATIONS_CONFIG,
): VoicePublicAnalyticsConfig {
  const counter = readYmCounterId(typeof agentRow?.ym_counter_id === "string" ? agentRow.ym_counter_id : "");
  const measurement = readGa4MeasurementId(
    typeof agentRow?.ga4_measurement_id === "string" ? agentRow.ga4_measurement_id : "",
  );
  return {
    ymCounterId: counter || null,
    ga4MeasurementId: measurement || null,
    ga4Enabled: agentRow?.ga4_enabled === true,
    goals: { ...integrationsConfig.analytics_goals },
  };
}

function detectIpVersion(value: string): 0 | 4 | 6 {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    const parts = value.split(".").map(Number);
    return parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? 4 : 0;
  }
  if (value.includes(":") && /^[0-9a-f:.]+$/i.test(value)) {
    return 6;
  }
  return 0;
}

export function isPrivateIpAddress(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const value = mapped ? mapped[1]! : address.toLowerCase();
  const version = detectIpVersion(value);
  if (version === 4) {
    const parts = value.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (version === 6) {
    return (
      value === "::" ||
      value === "::1" ||
      /^f[cd]/.test(value) ||
      /^fe[89ab]/.test(value)
    );
  }
  return true;
}

export function isValidAmoDomainSyntax(value: string): boolean {
  const host = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!host) return true;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    return false;
  }
  return host.endsWith(".amocrm.ru") || host.endsWith(".amocrm.com") || host.endsWith(".kommo.com");
}

export function isValidBitrixWebhookSyntax(value: string): boolean {
  const raw = value.trim();
  if (!raw) return true;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return false;
    const parts = url.hostname.toLowerCase().split(".");
    const idx = parts.indexOf("bitrix24");
    if (idx <= 0) return false;
    return /^\/rest\/\d{1,12}\/[A-Za-z0-9]{8,128}\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function validateOutboundWebhookUrlSyntax(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Укажите Webhook URL, начинающийся с http:// или https://." };
  }
  if (/[\u0000-\u001f\s]/.test(trimmed)) {
    return { ok: false, error: "Webhook URL содержит недопустимые символы." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Некорректный формат Webhook URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URL должен начинаться с http:// или https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Webhook URL не должен содержать логин или пароль." };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    return { ok: false, error: "Webhook URL должен содержать домен." };
  }
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, error: "Локальные и внутренние адреса для Webhook запрещены." };
  }
  if (detectIpVersion(host) !== 0 && isPrivateIpAddress(host)) {
    return { ok: false, error: "Приватные и локальные IP-адреса для Webhook запрещены." };
  }
  return { ok: true, url: parsed };
}

export function formatVoiceDurationRu(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (safe < 60) return `${safe} сек`;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem > 0 ? `${mins} мин ${rem} сек` : `${mins} мин`;
}

export function formatVoiceCallTranscriptText(
  transcript: VoiceTranscriptEntry[],
  maxChars = 6000,
): string {
  if (!Array.isArray(transcript) || transcript.length === 0) return "";
  const lines = transcript
    .filter((entry) => entry && typeof entry.text === "string" && entry.text.trim())
    .map((entry) => `${entry.role === "user" ? "Клиент" : "Агент"}: ${entry.text.trim()}`);
  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;
  return joined.slice(joined.length - maxChars);
}

export function buildFallbackVoiceSummary(
  ctx: Pick<VoiceCallContext, "lead" | "transcript">,
): string {
  const parts: string[] = [];
  if (ctx.lead?.reason) {
    parts.push(`Причина: ${ctx.lead.reason}`);
  }
  const details = ctx.lead
    ? Object.entries(ctx.lead.extractedData ?? {})
        .filter(([, value]) => Boolean(value))
        .slice(0, 6)
        .map(([key, value]) => `${key}: ${value}`)
    : [];
  if (details.length > 0) {
    parts.push(details.join("; "));
  }
  if (parts.length > 0) {
    return parts.join(" · ").slice(0, 600);
  }
  const userMessages = ctx.transcript
    .filter((entry) => entry.role === "user" && entry.text.trim())
    .map((entry) => entry.text.trim());
  if (userMessages.length > 0) {
    return `Голосовой диалог (${ctx.transcript.length} реплик). Запрос клиента: ${userMessages[0]!.slice(0, 220)}`.slice(
      0,
      600,
    );
  }
  return "Голосовой диалог завершён.";
}

export function buildVoiceCrmClient(ctx: VoiceCallContext): {
  channel: string;
  chatId: string;
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  customTitle: string;
} {
  const clientName = ctx.lead?.name?.trim() || null;
  const clientPhone = ctx.lead?.phone?.trim() || null;
  const clientEmail = ctx.lead?.email?.trim() || null;
  const who = clientName || clientPhone || clientEmail || ctx.sessionId.slice(0, 8);
  const sourceLabel = ctx.source === "demo" ? "Демо-звонок" : "Голосовой виджет";
  const customTitle = `${sourceLabel} (${ctx.agentName}): ${who}`.slice(0, 200);
  return {
    channel: "voice",
    chatId: ctx.sessionId,
    clientName,
    clientPhone,
    clientEmail,
    customTitle,
  };
}

export function buildVoiceCrmCallNote(ctx: VoiceCallContext): string {
  const sourceLabel = ctx.source === "demo" ? "Демо-страница" : "Голосовой виджет";
  const sourcePlace = ctx.pageUrl || ctx.originHost || sourceLabel;
  const lines: string[] = [
    `📞 Голосовой звонок — ${ctx.agentName}`,
    `⏱ Длительность: ${formatVoiceDurationRu(ctx.durationSec)} (${Math.max(0, Math.round(ctx.durationSec))} сек)`,
    `🌐 Язык: ${ctx.language || "auto"}`,
    `📍 Источник: ${sourceLabel}${sourcePlace !== sourceLabel ? ` (${sourcePlace})` : ""}`,
  ];

  if (ctx.lead) {
    const contactParts = [
      ctx.lead.name ? `Имя: ${ctx.lead.name}` : "",
      ctx.lead.phone ? `Телефон: ${ctx.lead.phone}` : "",
      ctx.lead.email ? `Email: ${ctx.lead.email}` : "",
      ctx.lead.messenger ? `Мессенджер: ${ctx.lead.messenger}` : "",
    ].filter(Boolean);
    if (contactParts.length > 0) {
      lines.push(`👤 Контакт: ${contactParts.join(" · ")}`);
    }
    if (ctx.lead.reason) {
      lines.push(`🎯 Причина обращения: ${ctx.lead.reason}`);
    }
  }

  if (ctx.bookings && ctx.bookings.length > 0) {
    lines.push("", "📅 Записи:");
    for (const b of ctx.bookings) {
      const providerLabel = b.provider === "yclients" ? "YCLIENTS" : "Google Calendar";
      const parts = [providerLabel, b.title, b.dateTime, b.service, b.staff].filter(Boolean);
      lines.push(`• ${parts.join(" — ")}`);
    }
  }

  if (ctx.payments && ctx.payments.length > 0) {
    lines.push("", "💳 Платежи:");
    for (const p of ctx.payments) {
      const stateLabel = p.status === "paid" ? "оплачен" : "ожидает оплаты";
      lines.push(`• ${p.amount.toFixed(2)} ${p.currency.toUpperCase()} (${stateLabel}) — ${p.description}`);
    }
  }

  const summary = ctx.summary.trim();
  if (summary) {
    lines.push("", "📝 Резюме звонка:", summary);
  }

  const transcriptText = formatVoiceCallTranscriptText(ctx.transcript, 5500);
  if (transcriptText) {
    lines.push("", "💬 Транскрипт:", transcriptText);
  }

  return lines.join("\n").slice(0, 7800);
}

export function buildVoiceWebhookPayload(
  event: VoiceWebhookEvent | "voice.webhook.test",
  ctx: VoiceCallContext,
  options?: {
    test?: boolean;
    booking?: VoiceSessionBookingRecord;
    payment?: VoiceSessionPaymentRecord;
  },
): Record<string, unknown> {
  const timestamp = new Date().toISOString();
  const base = {
    event,
    timestamp,
    sessionId: ctx.sessionId,
    agentId: ctx.agentId,
    agentName: ctx.agentName,
    source: ctx.source,
    originHost: ctx.originHost,
    pageUrl: ctx.pageUrl,
    language: ctx.language,
  };

  if (event === "voice.session.started") {
    return {
      ...base,
      startedAt: ctx.startedAt,
      ...(options?.test ? { test: true } : {}),
    };
  }

  if (event === "voice.booking.created") {
    return {
      ...base,
      booking: options?.booking ?? ctx.bookings?.[ctx.bookings.length - 1] ?? null,
      ...(options?.test ? { test: true } : {}),
    };
  }

  if (event === "voice.payment.created" || event === "voice.payment.succeeded") {
    return {
      ...base,
      payment: options?.payment ?? ctx.payments?.[ctx.payments.length - 1] ?? null,
      ...(options?.test ? { test: true } : {}),
    };
  }

  const transcript = ctx.transcript.map((entry) => ({
    role: entry.role,
    text: entry.text,
    source: entry.source,
    ts: entry.ts,
  }));

  if (event === "voice.lead.captured") {
    return {
      ...base,
      durationSec: Math.max(0, Math.round(ctx.durationSec)),
      lead: ctx.lead,
      summary: ctx.summary,
      transcript,
      ...(options?.test ? { test: true } : {}),
    };
  }

  return {
    ...base,
    durationSec: Math.max(0, Math.round(ctx.durationSec)),
    status: ctx.status,
    startedAt: ctx.startedAt,
    endedAt: ctx.endedAt,
    lead: ctx.lead,
    bookings: ctx.bookings ?? [],
    payments: ctx.payments ?? [],
    summary: ctx.summary,
    transcript,
    ...(options?.test ? { test: true } : {}),
  };
}
