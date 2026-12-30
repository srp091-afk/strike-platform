import type { CabinetNotice } from "@/lib/notifications/feed";

export type NotificationSettings = {
  lowBalance: boolean;
  subscription: boolean;
  channelAlerts: boolean;
  crmAiMeetings: boolean;
  crmHandoff: boolean;
  crmAutoMessages: boolean;
};

export type NotificationPreferenceKey = keyof NotificationSettings;

export type CrmAutomationNoticeKind =
  | "crm_ai_meetings"
  | "crm_handoff"
  | "crm_auto_messages";

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  lowBalance: true,
  subscription: true,
  channelAlerts: true,
  crmAiMeetings: true,
  crmHandoff: false,
  crmAutoMessages: false,
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function parseNotificationSettings(value: unknown): NotificationSettings {
  const record = asRecord(value);
  return {
    lowBalance: record.low_balance !== false,
    subscription: record.subscription !== false,
    channelAlerts: record.channel_alerts !== false,
    crmAiMeetings: record.crm_ai_meetings !== false,
    crmHandoff: record.crm_handoff === true,
    crmAutoMessages: record.crm_auto_messages === true,
  };
}

export function serializeNotificationSettings(settings: NotificationSettings) {
  return {
    low_balance: settings.lowBalance,
    subscription: settings.subscription,
    channel_alerts: settings.channelAlerts,
    crm_ai_meetings: settings.crmAiMeetings,
    crm_handoff: settings.crmHandoff,
    crm_auto_messages: settings.crmAutoMessages,
  };
}

const HANDOFF_BODY_RE = /передана в реализацию|создан из сделки/i;
const AUTO_MESSAGE_BODY_RE =
  /^whatsapp:|авто-приветствие в whatsapp|отправлено авто-приветствие|дожим №|не найден в whatsapp|повторное обращение/i;
const AI_MEETING_BODY_RE =
  /квалификация ии|назначил(?:а)? встреч|встреч[ауи]|замер|бронирован|календар|meeting|qualified|appointment|booking|stretnut/i;

export function classifyCrmAutomationNotice(input: {
  metadata?: Record<string, unknown> | null;
  body?: string | null;
}): CrmAutomationNoticeKind {
  const meta = asRecord(input.metadata);
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const kind = typeof meta.kind === "string" ? meta.kind : "";
  const source = typeof meta.source === "string" ? meta.source : "";
  const channel = typeof meta.channel === "string" ? meta.channel : "";

  if (
    kind === "handoff_to_project" ||
    kind === "created_from_deal" ||
    HANDOFF_BODY_RE.test(body)
  ) {
    return "crm_handoff";
  }

  if (
    source === "lead_whatsapp_followup" ||
    channel === "whatsapp" ||
    Boolean(meta.automationRuleId) ||
    AUTO_MESSAGE_BODY_RE.test(body)
  ) {
    return "crm_auto_messages";
  }

  if (
    (source === "chat_agent" && (Boolean(meta.eventReason) || Boolean(meta.extractedData))) ||
    kind === "ai_meeting" ||
    kind === "ai_qualification" ||
    kind === "calendar_booking" ||
    AI_MEETING_BODY_RE.test(body)
  ) {
    return "crm_ai_meetings";
  }

  return "crm_auto_messages";
}

export function crmNoticeKindToPreferenceKey(
  kind: CrmAutomationNoticeKind,
): NotificationPreferenceKey {
  if (kind === "crm_ai_meetings") return "crmAiMeetings";
  if (kind === "crm_handoff") return "crmHandoff";
  return "crmAutoMessages";
}

export function isCrmAutomationNoticeEnabled(
  kind: CrmAutomationNoticeKind,
  settings: NotificationSettings,
): boolean {
  return settings[crmNoticeKindToPreferenceKey(kind)] === true;
}

export function resolveCrmAutomationNoticeTitle(
  kind: CrmAutomationNoticeKind,
  input?: { metadata?: Record<string, unknown> | null; body?: string | null },
): string {
  if (kind === "crm_ai_meetings") {
    return "Квалификация ИИ · Встреча";
  }
  if (kind === "crm_handoff") {
    return "Передача в реализацию";
  }
  const meta = asRecord(input?.metadata);
  const body = typeof input?.body === "string" ? input.body.trim() : "";
  const source = typeof meta.source === "string" ? meta.source : "";
  const channel = typeof meta.channel === "string" ? meta.channel : "";
  if (
    source === "lead_whatsapp_followup" ||
    channel === "whatsapp" ||
    Boolean(meta.automationRuleId) ||
    /^whatsapp:|авто-приветствие в whatsapp|отправлено авто-приветствие|дожим №|не найден в whatsapp/i.test(
      body,
    )
  ) {
    return "Автоотправка WhatsApp";
  }
  const stageName = typeof meta.stageName === "string" ? meta.stageName.trim() : "";
  return stageName ? `CRM: ${stageName}` : "Автоматизация CRM";
}

export function filterNoticesByPreferences(
  notices: readonly CabinetNotice[],
  settings: NotificationSettings,
): CabinetNotice[] {
  return notices.filter((notice) => {
    if (!notice.preferenceKey) return true;
    return settings[notice.preferenceKey] !== false;
  });
}
