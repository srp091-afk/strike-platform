/** Pure, browser-safe scheduling, templating, and stop-reason helpers for WhatsApp lead follow-ups. */

import { isValidIanaTimeZone } from "@/lib/leads/sequence-schedule";
import {
  DEFAULT_LEAD_WHATSAPP_TIMEZONE,
  type LeadInboundAnswer,
  type LeadInboundEvent,
  type LeadWhatsAppScheduleMode,
} from "@/lib/lead-whatsapp/config";

export type ComputeNextRunAtInput = {
  stepIndex: number;
  baseTime: Date;
  delaySeconds?: number;
  delayMinutes?: number;
  scheduleMode?: LeadWhatsAppScheduleMode;
  workStartHour?: number;
  workEndHour?: number;
  timezone?: string;
  rng?: () => number;
};

export type FollowUpStopSignals = {
  clientRepliedAfterEnrollment: boolean;
  managerSentMessageAfterEnrollment: boolean;
  dealIsClosed: boolean;
  automationDisabled: boolean;
};

export type FollowUpStopReason =
  | "stopped_replied"
  | "stopped_manager"
  | "stopped_deal_closed"
  | "stopped_manual";

type ZonedDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function getLocalParts(date: Date, timeZone: string): ZonedDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  let year = read("year");
  let month = read("month");
  let day = read("day");
  let hour = read("hour");
  if (hour === 24) {
    hour = 0;
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    year = next.getUTCFullYear();
    month = next.getUTCMonth() + 1;
    day = next.getUTCDate();
  }
  return {
    year,
    month,
    day,
    hour,
    minute: read("minute"),
    second: read("second"),
  };
}

/** DST-safe 2-pass conversion from local wall-clock time in IANA timezone to UTC Date. */
function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const desiredUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  let guessMs = desiredUtcMs;
  for (let pass = 0; pass < 2; pass += 1) {
    const local = getLocalParts(new Date(guessMs), timeZone);
    const actualAsUtcMs = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
      0,
    );
    const diff = desiredUtcMs - actualAsUtcMs;
    guessMs += diff;
    if (diff === 0) break;
  }
  return new Date(guessMs);
}

function jitterSeconds(rng?: () => number): number {
  const fn = rng ?? Math.random;
  const raw = fn();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0.5;
  // 1 to 3 minutes (60..180 seconds)
  return Math.round(60 + clamped * 120);
}

function shiftIntoDayWindow(
  target: Date,
  workStartHour: number,
  workEndHour: number,
  timezone: string,
  rng?: () => number,
): Date {
  const tz = timezone && isValidIanaTimeZone(timezone) ? timezone : DEFAULT_LEAD_WHATSAPP_TIMEZONE;
  const startHour = Math.min(22, Math.max(0, Math.floor(workStartHour)));
  const endHour = Math.min(23, Math.max(startHour + 1, Math.floor(workEndHour)));

  const local = getLocalParts(target, tz);
  if (local.hour >= startHour && local.hour < endHour) {
    return target;
  }

  let targetYear = local.year;
  let targetMonth = local.month;
  let targetDay = local.day;
  if (local.hour >= endHour) {
    const nextDay = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    targetYear = nextDay.getUTCFullYear();
    targetMonth = nextDay.getUTCMonth() + 1;
    targetDay = nextDay.getUTCDate();
  }

  const morning = zonedWallClockToUtc(targetYear, targetMonth, targetDay, startHour, 0, 0, tz);
  return new Date(morning.getTime() + jitterSeconds(rng) * 1000);
}

/**
 * Computes the next scheduled send timestamp:
 * - Step 0: baseTime + delaySeconds. Only shifts to working hours when scheduleMode === "working_hours".
 * - Follow-ups (Step 1, 2): baseTime + delayMinutes. ALWAYS shifts nighttime times into
 *   [workStartHour, workEndHour) in the campaign timezone (+1–3 min jitter) to avoid waking clients.
 */
export function computeNextRunAt(input: ComputeNextRunAtInput): Date {
  const workStartHour = input.workStartHour ?? 9;
  const workEndHour = input.workEndHour ?? 21;
  const timezone = input.timezone ?? DEFAULT_LEAD_WHATSAPP_TIMEZONE;

  if (input.stepIndex <= 0) {
    const safeDelaySec = Math.max(0, Number.isFinite(input.delaySeconds) ? Number(input.delaySeconds) : 0);
    const rawTarget = new Date(input.baseTime.getTime() + safeDelaySec * 1000);
    if (input.scheduleMode !== "working_hours") {
      return rawTarget;
    }
    return shiftIntoDayWindow(rawTarget, workStartHour, workEndHour, timezone, input.rng);
  }

  const safeDelayMin = Math.max(0, Number.isFinite(input.delayMinutes) ? Number(input.delayMinutes) : 0);
  const rawTarget = new Date(input.baseTime.getTime() + safeDelayMin * 60_000);
  // Follow-ups are ALWAYS protected against nighttime delivery
  return shiftIntoDayWindow(rawTarget, workStartHour, workEndHour, timezone, input.rng);
}

export function formatLeadAnswersList(answers: readonly LeadInboundAnswer[] | undefined): string {
  if (!answers || answers.length === 0) return "";
  return answers
    .slice(0, 30)
    .map((item) => {
      const q = item.question.trim();
      const a = item.answer.trim();
      if (q && a) return `- ${q}: ${a}`;
      return a || q ? `- ${a || q}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

const NAME_TOKEN_RE = /^(имя|name|first_?name|meno)$/i;
const PHONE_TOKEN_RE = /^(телефон|номер|phone|telefon|tel)$/i;
const EMAIL_TOKEN_RE = /^(email|e-?mail|почта|mail)$/i;
const SITE_TOKEN_RE = /^(сайт|site|web|website|source|квиз|quiz|страница)$/i;
const ANSWERS_TOKEN_RE = /^(ответы|answers|odpovede|квиз_ответы|quiz_answers)$/i;

function resolveTokenValue(
  rawKey: string,
  event: Pick<LeadInboundEvent, "leadName" | "phone" | "email" | "sourceTitle" | "answers" | "fields">,
): { value: string; isName: boolean } {
  const key = rawKey.trim();
  if (NAME_TOKEN_RE.test(key)) {
    return { value: (event.leadName ?? "").trim(), isName: true };
  }
  if (PHONE_TOKEN_RE.test(key)) {
    return { value: (event.phone ?? "").trim(), isName: false };
  }
  if (EMAIL_TOKEN_RE.test(key)) {
    return { value: (event.email ?? "").trim(), isName: false };
  }
  if (SITE_TOKEN_RE.test(key)) {
    return { value: (event.sourceTitle ?? "").trim(), isName: false };
  }
  if (ANSWERS_TOKEN_RE.test(key)) {
    return { value: formatLeadAnswersList(event.answers), isName: false };
  }

  const lower = key.toLowerCase();
  if (event.fields) {
    if (event.fields[key] !== undefined) {
      return { value: String(event.fields[key] ?? "").trim(), isName: false };
    }
    const fieldKey = Object.keys(event.fields).find((k) => k.toLowerCase() === lower);
    if (fieldKey) {
      return { value: String(event.fields[fieldKey] ?? "").trim(), isName: false };
    }
  }

  if (event.answers && event.answers.length > 0) {
    const matched = event.answers.find(
      (item) =>
        item.question.trim().toLowerCase() === lower ||
        (item.stepId && item.stepId.trim().toLowerCase() === lower),
    );
    if (matched) {
      return { value: matched.answer.trim(), isName: false };
    }
  }

  return { value: "", isName: false };
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toLocaleUpperCase() + value.slice(1);
}

/**
 * Renders WhatsApp template variables (`{{Имя}}`, `{{Телефон}}`, `{{Email}}`, `{{Сайт}}`, `{{Ответы}}`,
 * plus EN/SK aliases and individual form fields/questions) with graceful cleanup when `leadName` is empty.
 */
export function renderLeadWhatsAppTemplate(
  template: string,
  event: Pick<LeadInboundEvent, "leadName" | "phone" | "email" | "sourceTitle" | "answers" | "fields">,
): string {
  const nameEmpty = !(event.leadName ?? "").trim();

  // First clean up patterns where an empty name token leaves awkward punctuation like "Здравствуйте, !" or "{{Имя}}, добрый день!"
  let working = template;
  if (nameEmpty) {
    working = working
      .replace(/(?:^|\n)[ \t]*\{\{\s*(?:имя|name|first_?name|meno)\s*\}\}[ \t]*[,!:;-]+[ \t]*/gi, (match) =>
        match.startsWith("\n") ? "\n" : "",
      )
      .replace(/,[ \t]*\{\{\s*(?:имя|name|first_?name|meno)\s*\}\}/gi, "")
      .replace(/[ \t]+\{\{\s*(?:имя|name|first_?name|meno)\s*\}\}/gi, "");
  }

  const lines = working.split(/\r?\n/).map((line, lineIdx) => {
    const hadLeadingNameRemoved =
      nameEmpty &&
      new RegExp(`^\\s*\\{\\{\\s*(?:имя|name|first_?name|meno)\\s*\\}\\}\\s*[,!:;-]+`, "i").test(
        template.split(/\r?\n/)[lineIdx] ?? "",
      );

    let replaced = line
      .replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, rawKey: string) => {
        return resolveTokenValue(rawKey, event).value;
      })
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+([,.!?;:])/g, "$1")
      .replace(/,([!?])/g, "$1")
      .trim();

    if (hadLeadingNameRemoved && replaced) {
      replaced = capitalizeFirst(replaced);
    }
    return replaced;
  });

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Pure stop-signal evaluator checked before sending follow-up steps (Steps 1 & 2).
 */
export function evaluateFollowUpStopReason(signals: FollowUpStopSignals): FollowUpStopReason | null {
  if (signals.clientRepliedAfterEnrollment) return "stopped_replied";
  if (signals.managerSentMessageAfterEnrollment) return "stopped_manager";
  if (signals.dealIsClosed) return "stopped_deal_closed";
  if (signals.automationDisabled) return "stopped_manual";
  return null;
}

/** Detects provider errors indicating the recipient phone number is not registered on WhatsApp. */
export function isNoWhatsAppProviderError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /not\s+registered|not\s+on\s+whatsapp|no\s+whatsapp|not\s+a\s+whatsapp|invalid\s+jid|exists"?\s*:\s*false|does\s+not\s+exist/i.test(
      message,
    ) || (/\b400\b/.test(message) && /\bexists\b/i.test(message))
  );
}
