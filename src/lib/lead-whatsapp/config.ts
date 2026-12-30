/** Pure, browser-safe types and config normalization for automated WhatsApp lead sequences. */

import { phoneToWhatsAppDigits } from "@/lib/crm/whatsapp-lead-automation";
import {
  SEQUENCE_TIMEZONES,
  isValidIanaTimeZone,
} from "@/lib/leads/sequence-schedule";
import {
  MAX_EXACT_TEXT_LENGTH,
  MAX_EXACT_TEXT_VARIANTS,
  normalizeExactTextVariants,
  pickExactTextVariant,
  type PickExactTextVariantOptions,
  type PickedExactTextVariant,
} from "@/lib/outreach/exact-text-variants";

export type LeadInboundSourceType = "funnel" | "meta_lead_form";

export type LeadInboundAnswer = {
  question: string;
  answer: string;
  stepId?: string;
};

export type LeadInboundEvent = {
  userId: string;
  sourceType: LeadInboundSourceType;
  sourceId: string;
  sourceTitle: string;
  submissionId?: string | null;
  dealId?: string | null;
  contactId?: string | null;
  language?: string | null;
  leadName?: string | null;
  phone?: string | null;
  email?: string | null;
  answers?: LeadInboundAnswer[];
  fields?: Record<string, string>;
  utm?: Record<string, string>;
  bonusTitle?: string | null;
  resultText?: string | null;
  pageUrl?: string | null;
  defaultCountryCode?: string;
};

export type LeadWhatsAppMessageMode = "ai" | "exact";
export type LeadWhatsAppScheduleMode = "always" | "working_hours";

export type LeadWhatsAppFirstMessageConfig = {
  delaySeconds: number;
  scheduleMode: LeadWhatsAppScheduleMode;
  workStartHour: number;
  workEndHour: number;
  timezone: string;
  mode: LeadWhatsAppMessageMode;
  aiPrompt: string;
  exactVariants: string[];
};

export type LeadWhatsAppFollowUpConfig = {
  enabled: boolean;
  delayMinutes: number;
  mode: LeadWhatsAppMessageMode;
  aiPrompt: string;
  exactVariants: string[];
};

export type LeadWhatsAppConfig = {
  enabled: boolean;
  agentId: string | null;
  channelId: string | null;
  dedupeWindowHours: number;
  firstMessage: LeadWhatsAppFirstMessageConfig;
  followUps: LeadWhatsAppFollowUpConfig[];
};

export type LeadWhatsAppStepSnapshot = {
  stepIndex: 0 | 1 | 2;
  delaySeconds?: number;
  delayMinutes?: number;
  scheduleMode: LeadWhatsAppScheduleMode;
  workStartHour: number;
  workEndHour: number;
  timezone: string;
  mode: LeadWhatsAppMessageMode;
  aiPrompt: string;
  exactVariants: string[];
};

export type LeadWhatsAppSentMessage = {
  stepIndex: number;
  text: string;
  sentAt: string;
  messageId?: string | null;
  externalMessageId?: string | null;
};

export type LeadWhatsAppEnrollmentStatus =
  | "scheduled"
  | "processing"
  | "completed"
  | "stopped_replied"
  | "stopped_manager"
  | "stopped_deal_closed"
  | "stopped_manual"
  | "failed_no_whatsapp"
  | "failed";

export type LeadWhatsAppStats = {
  migrationPending: boolean;
  total: number;
  queued: number;
  sent: number;
  replied: number;
  noWhatsapp: number;
};

export const DEFAULT_LEAD_WHATSAPP_TIMEZONE = "Europe/Bratislava";
export const FIRST_MESSAGE_DELAY_PRESETS = [0, 30, 45, 60, 180, 300] as const;
export const FOLLOWUP_DELAY_PRESETS = [120, 360, 1440, 2880] as const;
export const MAX_LEAD_WHATSAPP_FOLLOWUPS = 2;
export const MAX_LEAD_WHATSAPP_AI_PROMPT_LENGTH = 1000;
export const LEAD_WHATSAPP_TIMEZONES = SEQUENCE_TIMEZONES;

export const LEAD_WHATSAPP_TEMPLATE_CHIPS: Record<"ru" | "en" | "sk", readonly string[]> = {
  ru: ["{{Имя}}", "{{Сайт}}", "{{Ответы}}", "{{Телефон}}", "{{Email}}"],
  en: ["{{Name}}", "{{Site}}", "{{Answers}}", "{{Phone}}", "{{Email}}"],
  sk: ["{{Meno}}", "{{Web}}", "{{Odpovede}}", "{{Telefon}}", "{{Email}}"],
};

export const DEFAULT_LEAD_WHATSAPP_CONFIG: LeadWhatsAppConfig = {
  enabled: false,
  agentId: null,
  channelId: null,
  dedupeWindowHours: 24,
  firstMessage: {
    delaySeconds: 45,
    scheduleMode: "always",
    workStartHour: 9,
    workEndHour: 21,
    timezone: DEFAULT_LEAD_WHATSAPP_TIMEZONE,
    mode: "ai",
    aiPrompt: "",
    exactVariants: [],
  },
  followUps: [],
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && UUID_RE.test(trimmed) ? trimmed : null;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export type NormalizeLeadWhatsAppConfigOptions = {
  /** Keep empty/whitespace-only slots and trailing spaces while editing in the UI. */
  preserveDraftVariants?: boolean;
};

function normalizeDraftVariants(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    result.push(item.slice(0, MAX_EXACT_TEXT_LENGTH));
    if (result.length >= MAX_EXACT_TEXT_VARIANTS) break;
  }
  return result;
}

function normalizeVariants(value: unknown, preserveDraft = false): string[] {
  if (preserveDraft) return normalizeDraftVariants(value);
  return normalizeExactTextVariants(value)
    .map((item) => item.slice(0, MAX_EXACT_TEXT_LENGTH))
    .slice(0, MAX_EXACT_TEXT_VARIANTS);
}

function normalizeAiPrompt(value: unknown, preserveDraft = false): string {
  if (typeof value !== "string") return "";
  const clipped = value.slice(0, MAX_LEAD_WHATSAPP_AI_PROMPT_LENGTH);
  return preserveDraft ? clipped : clipped.trim();
}

function normalizeMessageMode(value: unknown): LeadWhatsAppMessageMode {
  return value === "exact" ? "exact" : "ai";
}

function normalizeScheduleMode(value: unknown): LeadWhatsAppScheduleMode {
  return value === "working_hours" ? "working_hours" : "always";
}

function normalizeTimeZone(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_LEAD_WHATSAPP_TIMEZONE;
  const trimmed = value.trim();
  return trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_LEAD_WHATSAPP_TIMEZONE;
}

function normalizeDedupeWindowHours(value: unknown): number {
  if (value === false || value === 0) return 0;
  if (value === undefined || value === null || value === "") return 24;
  const num = Number(value);
  if (!Number.isFinite(num)) return 24;
  if (num <= 0) return 0;
  return Math.min(168, Math.max(1, Math.round(num)));
}

export function normalizeLeadWhatsAppConfig(
  raw: unknown,
  options?: NormalizeLeadWhatsAppConfigOptions,
): LeadWhatsAppConfig {
  const preserveDraft = options?.preserveDraftVariants === true;
  const obj = asRecord(raw);
  const firstRaw = asRecord(obj.firstMessage ?? obj.first_message);

  const workStartHour = clampInt(
    firstRaw.workStartHour ?? firstRaw.work_start_hour ?? obj.workStartHour,
    0,
    22,
    9,
  );
  const workEndHour = clampInt(
    firstRaw.workEndHour ?? firstRaw.work_end_hour ?? obj.workEndHour,
    workStartHour + 1,
    23,
    21,
  );

  const firstMessage: LeadWhatsAppFirstMessageConfig = {
    delaySeconds: clampInt(firstRaw.delaySeconds ?? firstRaw.delay_seconds, 0, 600, 45),
    scheduleMode: normalizeScheduleMode(firstRaw.scheduleMode ?? firstRaw.schedule_mode),
    workStartHour,
    workEndHour,
    timezone: normalizeTimeZone(firstRaw.timezone ?? obj.timezone),
    mode: normalizeMessageMode(firstRaw.mode),
    aiPrompt: normalizeAiPrompt(firstRaw.aiPrompt ?? firstRaw.ai_prompt, preserveDraft),
    exactVariants: normalizeVariants(firstRaw.exactVariants ?? firstRaw.exact_variants, preserveDraft),
  };

  const rawFollowUps = obj.followUps ?? obj.follow_ups;
  const followUps: LeadWhatsAppFollowUpConfig[] = [];
  if (Array.isArray(rawFollowUps)) {
    for (let i = 0; i < rawFollowUps.length && i < MAX_LEAD_WHATSAPP_FOLLOWUPS; i += 1) {
      const item = asRecord(rawFollowUps[i]);
      const defaultDelay = i === 0 ? 120 : 1440;
      followUps.push({
        enabled: item.enabled === true,
        delayMinutes: clampInt(item.delayMinutes ?? item.delay_minutes, 15, 10_080, defaultDelay),
        mode: normalizeMessageMode(item.mode),
        aiPrompt: normalizeAiPrompt(item.aiPrompt ?? item.ai_prompt, preserveDraft),
        exactVariants: normalizeVariants(item.exactVariants ?? item.exact_variants, preserveDraft),
      });
    }
  }

  // Cascade rule: follow-up #2 cannot stay active when follow-up #1 is disabled
  if (followUps.length >= 2 && !followUps[0]?.enabled) {
    followUps[1] = { ...followUps[1]!, enabled: false };
  }

  return {
    enabled: obj.enabled === true,
    agentId: uuidOrNull(obj.agentId ?? obj.agent_id),
    channelId: uuidOrNull(obj.channelId ?? obj.channel_id),
    dedupeWindowHours: normalizeDedupeWindowHours(obj.dedupeWindowHours ?? obj.dedupe_window_hours),
    firstMessage,
    followUps,
  };
}

export function createDefaultFollowUp(index: 0 | 1): LeadWhatsAppFollowUpConfig {
  return {
    enabled: false,
    delayMinutes: index === 0 ? 120 : 1440,
    mode: "ai",
    aiPrompt: "",
    exactVariants: [],
  };
}

export function countEnabledFollowUps(config: LeadWhatsAppConfig): number {
  let count = 0;
  for (let i = 0; i < config.followUps.length && i < MAX_LEAD_WHATSAPP_FOLLOWUPS; i += 1) {
    if (config.followUps[i]?.enabled) count += 1;
    else break;
  }
  return count;
}

export function buildStepsSnapshot(config: LeadWhatsAppConfig): LeadWhatsAppStepSnapshot[] {
  const normalized = normalizeLeadWhatsAppConfig(config);
  const { firstMessage } = normalized;
  const steps: LeadWhatsAppStepSnapshot[] = [
    {
      stepIndex: 0,
      delaySeconds: firstMessage.delaySeconds,
      scheduleMode: firstMessage.scheduleMode,
      workStartHour: firstMessage.workStartHour,
      workEndHour: firstMessage.workEndHour,
      timezone: firstMessage.timezone,
      mode: firstMessage.mode,
      aiPrompt: firstMessage.aiPrompt,
      exactVariants: [...firstMessage.exactVariants],
    },
  ];

  for (let i = 0; i < normalized.followUps.length && i < MAX_LEAD_WHATSAPP_FOLLOWUPS; i += 1) {
    const fu = normalized.followUps[i];
    if (!fu?.enabled) break;
    steps.push({
      stepIndex: (i + 1) as 1 | 2,
      delayMinutes: fu.delayMinutes,
      // Follow-ups always enforce daytime-only sending using the campaign window
      scheduleMode: "working_hours",
      workStartHour: firstMessage.workStartHour,
      workEndHour: firstMessage.workEndHour,
      timezone: firstMessage.timezone,
      mode: fu.mode,
      aiPrompt: fu.aiPrompt,
      exactVariants: [...fu.exactVariants],
    });
  }

  return steps;
}

export function pickLeadWhatsAppExactVariant(
  variants: readonly string[],
  options?: PickExactTextVariantOptions,
): PickedExactTextVariant | null {
  const clean = normalizeExactTextVariants(variants);
  return pickExactTextVariant(clean, options);
}

export function normalizePhoneDigits(
  raw: string | null | undefined,
  defaultCountryCode?: string,
): string | null {
  return phoneToWhatsAppDigits(raw, defaultCountryCode ? { defaultCountryCode } : undefined);
}

/**
 * Returns true when the site's new `whatsapp_auto_followup` automation is enabled,
 * so legacy deal-created WhatsApp greeting automation MUST be skipped to avoid double sends.
 */
export function shouldSkipLegacyWhatsAppAutomation(
  config: Pick<LeadWhatsAppConfig, "enabled"> | null | undefined,
): boolean {
  return config?.enabled === true;
}

export function isMissingLeadWhatsAppTableError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === "object" ? (err as { code?: unknown; message?: unknown }) : null;
  const code = typeof obj?.code === "string" ? obj.code : "";
  if (code === "42P01" || code === "PGRST205") return true;
  const message =
    typeof err === "string"
      ? err
      : typeof obj?.message === "string"
        ? obj.message
        : "";
  return (
    /lead_whatsapp_enrollments/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}
