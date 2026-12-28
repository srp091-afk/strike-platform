import {
  TELEGRAM_CALLBACK_DATA_MAX_BYTES,
  TELEGRAM_MAX_BUTTONS,
  normalizeBroadcastButtons,
  validateBroadcastContent,
  type TelegramBroadcastButton,
  type TelegramBroadcastMediaType,
} from "@/lib/leads/telegram-marketing";

export type TelegramSequenceStatus = "draft" | "active" | "paused" | "archived";
export type TelegramSequenceTriggerType =
  | "new_subscriber"
  | "deep_link"
  | "tag_added"
  | "crm_stage_changed"
  | "manual";
export type TelegramSequenceDelayUnit = "minutes" | "hours" | "days";
export type TelegramSequenceEnrollmentStatus = "active" | "completed" | "stopped" | "paused" | "failed";
export type TelegramSequenceStopReason = "replied" | "crm_stage" | "blocked" | "manual" | "no_steps";

export type TelegramSequenceTriggerConfig = {
  deepLinkCode?: string | null;
  tag?: string | null;
  pipelineId?: string | null;
  stageId?: string | null;
};

export type TelegramSequenceStopConfig = {
  stopOnReply: boolean;
  stopOnCrmWonLost: boolean;
  stopOnCrmStageIds: string[];
};

export type TelegramSequenceSendWindow = {
  enabled: boolean;
  startHour: number;
  endHour: number;
  timezone: string;
};

export type TelegramSequenceStepRecord = {
  id: string;
  sequence_id: string;
  position: number;
  delay_value: number;
  delay_unit: TelegramSequenceDelayUnit;
  message_text: string;
  media_type: TelegramBroadcastMediaType;
  media_url: string | null;
  buttons: TelegramBroadcastButton[];
  sent_count: number;
  clicks_count: number;
  failed_count: number;
  waiting_count?: number;
  created_at?: string;
  updated_at?: string;
};

export type TelegramSequenceRecord = {
  id: string;
  user_id: string;
  agent_id: string;
  name: string;
  status: TelegramSequenceStatus;
  trigger_type: TelegramSequenceTriggerType;
  trigger_config: TelegramSequenceTriggerConfig;
  stop_config: TelegramSequenceStopConfig;
  send_window: TelegramSequenceSendWindow;
  inject_to_agent_context: boolean;
  allow_reentry: boolean;
  enrolled_count: number;
  completed_count: number;
  stopped_count: number;
  active_count?: number;
  steps: TelegramSequenceStepRecord[];
  created_at: string;
  updated_at: string;
};

export type TelegramSequenceEnrollmentRecord = {
  id: string;
  user_id: string;
  sequence_id: string;
  subscriber_id: string;
  agent_id: string;
  chat_id: string;
  crm_deal_id: string | null;
  status: TelegramSequenceEnrollmentStatus;
  stop_reason: string | null;
  current_step_position: number;
  next_send_at: string | null;
  last_sent_at: string | null;
  enrolled_at: string;
  completed_at: string | null;
  stopped_at: string | null;
  subscriber?: {
    first_name: string | null;
    last_name: string | null;
    username: string | null;
  } | null;
};

export type TelegramSequenceTriggerEvent =
  | { type: "new_subscriber" }
  | { type: "deep_link"; code: string }
  | { type: "tag_added"; tag: string }
  | { type: "crm_stage_changed"; pipelineId: string; stageId: string; stageType?: string | null };

export type TelegramSequenceCrmPipelineOption = {
  id: string;
  name: string;
  stages: Array<{ id: string; name: string; stageType: string }>;
};

export const DEFAULT_STOP_CONFIG: TelegramSequenceStopConfig = {
  stopOnReply: true,
  stopOnCrmWonLost: true,
  stopOnCrmStageIds: [],
};

export const DEFAULT_SEND_WINDOW: TelegramSequenceSendWindow = {
  enabled: false,
  startHour: 9,
  endHour: 21,
  timezone: "Europe/Bratislava",
};

export const TELEGRAM_SEQUENCE_TIMEZONES: readonly string[] = [
  "Europe/Bratislava",
  "Europe/Prague",
  "Europe/Warsaw",
  "Europe/Berlin",
  "Europe/Kyiv",
  "Europe/Moscow",
  "Asia/Tbilisi",
  "Asia/Dubai",
  "Asia/Almaty",
  "America/New_York",
  "America/Los_Angeles",
  "UTC",
];

export function isMissingTelegramSequenceTableError(error: unknown): boolean {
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
    return /tg_sequence/i.test(message) || code === "PGRST205";
  }
  return /tg_sequence/i.test(message) && /(does not exist|schema cache|could not find)/i.test(message);
}

export function normalizeSequenceTriggerConfig(raw: unknown): TelegramSequenceTriggerConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: TelegramSequenceTriggerConfig = {};
  if (typeof obj.deepLinkCode === "string" && obj.deepLinkCode.trim()) {
    out.deepLinkCode = obj.deepLinkCode.trim().slice(0, 48);
  }
  if (typeof obj.tag === "string" && obj.tag.trim()) {
    out.tag = obj.tag.trim().slice(0, 48);
  }
  if (typeof obj.pipelineId === "string" && obj.pipelineId.trim()) {
    out.pipelineId = obj.pipelineId.trim();
  }
  if (typeof obj.stageId === "string" && obj.stageId.trim()) {
    out.stageId = obj.stageId.trim();
  }
  return out;
}

export function normalizeSequenceStopConfig(raw: unknown): TelegramSequenceStopConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_STOP_CONFIG, stopOnCrmStageIds: [] };
  }
  const obj = raw as Record<string, unknown>;
  const stageIds = Array.isArray(obj.stopOnCrmStageIds)
    ? [...new Set(obj.stopOnCrmStageIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()))]
    : [];
  return {
    stopOnReply: obj.stopOnReply !== false,
    stopOnCrmWonLost: obj.stopOnCrmWonLost !== false,
    stopOnCrmStageIds: stageIds,
  };
}

export function isValidIanaTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeSequenceSendWindow(raw: unknown): TelegramSequenceSendWindow {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_SEND_WINDOW };
  }
  const obj = raw as Record<string, unknown>;
  const startRaw = Number(obj.startHour);
  const endRaw = Number(obj.endHour);
  const startHour = Number.isFinite(startRaw) ? Math.min(22, Math.max(0, Math.floor(startRaw))) : 9;
  const endHour = Number.isFinite(endRaw) ? Math.min(23, Math.max(startHour + 1, Math.floor(endRaw))) : 21;
  const tzRaw = typeof obj.timezone === "string" ? obj.timezone.trim() : "";
  const timezone = tzRaw && isValidIanaTimeZone(tzRaw) ? tzRaw : DEFAULT_SEND_WINDOW.timezone;
  return {
    enabled: obj.enabled === true,
    startHour,
    endHour,
    timezone,
  };
}

export function mapSequenceStepRow(row: Record<string, unknown>): TelegramSequenceStepRecord {
  const delayUnit: TelegramSequenceDelayUnit =
    row.delay_unit === "minutes" || row.delay_unit === "hours" ? row.delay_unit : "days";
  const mediaType: TelegramBroadcastMediaType =
    row.media_type === "photo" || row.media_type === "document" ? row.media_type : "none";
  return {
    id: String(row.id),
    sequence_id: String(row.sequence_id),
    position: Math.max(0, Number(row.position ?? 0)),
    delay_value: Math.max(0, Math.floor(Number(row.delay_value ?? 0) || 0)),
    delay_unit: delayUnit,
    message_text: typeof row.message_text === "string" ? row.message_text : "",
    media_type: mediaType,
    media_url: typeof row.media_url === "string" && row.media_url.trim() ? row.media_url.trim() : null,
    buttons: normalizeBroadcastButtons(row.buttons),
    sent_count: Number(row.sent_count ?? 0),
    clicks_count: Number(row.clicks_count ?? 0),
    failed_count: Number(row.failed_count ?? 0),
    created_at: typeof row.created_at === "string" ? row.created_at : undefined,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : undefined,
  };
}

export function mapSequenceRow(
  row: Record<string, unknown>,
  steps: TelegramSequenceStepRecord[] = [],
): TelegramSequenceRecord {
  const status: TelegramSequenceStatus =
    row.status === "active" || row.status === "paused" || row.status === "archived"
      ? row.status
      : "draft";
  const triggerType: TelegramSequenceTriggerType =
    row.trigger_type === "new_subscriber" ||
    row.trigger_type === "tag_added" ||
    row.trigger_type === "crm_stage_changed" ||
    row.trigger_type === "manual"
      ? row.trigger_type
      : "deep_link";
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    agent_id: String(row.agent_id),
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Новая цепочка",
    status,
    trigger_type: triggerType,
    trigger_config: normalizeSequenceTriggerConfig(row.trigger_config),
    stop_config: normalizeSequenceStopConfig(row.stop_config),
    send_window: normalizeSequenceSendWindow(row.send_window),
    inject_to_agent_context: row.inject_to_agent_context !== false,
    allow_reentry: row.allow_reentry === true,
    enrolled_count: Number(row.enrolled_count ?? 0),
    completed_count: Number(row.completed_count ?? 0),
    stopped_count: Number(row.stopped_count ?? 0),
    steps: [...steps].sort((a, b) => a.position - b.position),
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

export function validateSequenceSteps(
  steps: ReadonlyArray<{
    message_text: string;
    media_type: TelegramBroadcastMediaType;
    media_url?: string | null;
    buttons?: readonly TelegramBroadcastButton[];
  }>,
  options?: { requireNonEmpty?: boolean },
): { ok: true } | { ok: false; error: string } {
  if (steps.length === 0) {
    if (options?.requireNonEmpty !== false) {
      return { ok: false, error: "Добавьте хотя бы один шаг в цепочку." };
    }
    return { ok: true };
  }
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const check = validateBroadcastContent({
      message_text: step.message_text,
      media_type: step.media_type,
      media_url: step.media_url,
      buttons: step.buttons,
    });
    if (!check.ok) {
      return { ok: false, error: `Шаг ${i + 1}: ${check.error}` };
    }
  }
  return { ok: true };
}

function getLocalParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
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
  let hour = read("hour");
  if (hour === 24) hour = 0;
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour,
    minute: read("minute"),
    second: read("second"),
  };
}

/** Converts a wall-clock local date/time in an IANA timezone to the exact UTC Date (DST-safe 2-pass refinement). */
function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const desiredUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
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

/** Computes the next send timestamp after adding delay and applying optional quiet-hours send window. */
export function computeNextSendAt(
  baseDate: Date,
  delayValue: number,
  delayUnit: TelegramSequenceDelayUnit,
  sendWindow?: TelegramSequenceSendWindow | null,
): Date {
  const safeValue = Math.max(0, Number.isFinite(delayValue) ? Math.floor(delayValue) : 0);
  const multiplierMs =
    delayUnit === "minutes"
      ? 60 * 1000
      : delayUnit === "hours"
        ? 60 * 60 * 1000
        : 24 * 60 * 60 * 1000;

  const target = new Date(baseDate.getTime() + safeValue * multiplierMs);
  if (!sendWindow || !sendWindow.enabled) return target;

  const tz = isValidIanaTimeZone(sendWindow.timezone) ? sendWindow.timezone : DEFAULT_SEND_WINDOW.timezone;
  const startHour = Math.min(22, Math.max(0, Math.floor(sendWindow.startHour)));
  const endHour = Math.min(23, Math.max(startHour + 1, Math.floor(sendWindow.endHour)));

  const local = getLocalParts(target, tz);
  if (local.hour < startHour) {
    return zonedWallClockToUtc(local.year, local.month, local.day, startHour, 0, tz);
  }
  if (local.hour >= endHour) {
    const nextDay = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    return zonedWallClockToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      startHour,
      0,
      tz,
    );
  }
  return target;
}

export function buildSequenceCallbackData(stepLogId: string, buttonIndex: number): string {
  const compactId = String(stepLogId ?? "").trim().replace(/-/g, "");
  const safeIndex = Math.max(0, Math.floor(Number(buttonIndex) || 0));
  const data = `tgseq:${compactId}:${safeIndex}`;
  if (new TextEncoder().encode(data).length > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
    throw new Error(`Telegram callback_data exceeds ${TELEGRAM_CALLBACK_DATA_MAX_BYTES} bytes`);
  }
  return data;
}

export function parseSequenceCallbackData(
  data: string | null | undefined,
): { stepLogId: string; buttonIndex: number } | null {
  const raw = String(data ?? "").trim();
  const match = /^tgseq:([0-9a-fA-F-]+):(\d+)$/.exec(raw);
  if (!match) return null;
  const rawId = match[1];
  const buttonIndex = Number(match[2]);
  if (!Number.isInteger(buttonIndex) || buttonIndex < 0) return null;

  let stepLogId = rawId.toLowerCase();
  if (/^[0-9a-f]{32}$/.test(stepLogId)) {
    stepLogId = `${stepLogId.slice(0, 8)}-${stepLogId.slice(8, 12)}-${stepLogId.slice(12, 16)}-${stepLogId.slice(16, 20)}-${stepLogId.slice(20)}`;
  }
  return { stepLogId, buttonIndex };
}

export function buildTelegramSequenceReplyMarkup(
  stepLogId: string,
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
      rows.push([{ text: label, callback_data: buildSequenceCallbackData(stepLogId, index) }]);
    }
  });
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

export function matchesSequenceTrigger(
  sequence: Pick<TelegramSequenceRecord, "status" | "trigger_type" | "trigger_config">,
  event: TelegramSequenceTriggerEvent,
): boolean {
  if (sequence.status !== "active") return false;
  if (sequence.trigger_type !== event.type) return false;

  if (event.type === "new_subscriber") {
    return true;
  }

  if (event.type === "deep_link") {
    const configured = (sequence.trigger_config.deepLinkCode ?? "").trim();
    if (!configured) return true; // Any deep link of this bot
    return configured === event.code.trim();
  }

  if (event.type === "tag_added") {
    const configured = (sequence.trigger_config.tag ?? "").trim().toLowerCase();
    if (!configured) return false;
    return configured === event.tag.trim().toLowerCase();
  }

  if (event.type === "crm_stage_changed") {
    const cfgPipeline = (sequence.trigger_config.pipelineId ?? "").trim();
    const cfgStage = (sequence.trigger_config.stageId ?? "").trim();
    if (!cfgStage) return false;
    if (cfgPipeline && cfgPipeline !== event.pipelineId) return false;
    return cfgStage === event.stageId;
  }

  return false;
}

export function shouldStopEnrollmentOnCrmStage(
  stopConfig: TelegramSequenceStopConfig,
  event: { stageId: string; stageType?: string | null },
): boolean {
  if (stopConfig.stopOnCrmWonLost && (event.stageType === "won" || event.stageType === "lost")) {
    return true;
  }
  if (stopConfig.stopOnCrmStageIds.length > 0 && stopConfig.stopOnCrmStageIds.includes(event.stageId)) {
    return true;
  }
  return false;
}

export function canEnrollSubscriber(
  allowReentry: boolean,
  existingStatuses: readonly TelegramSequenceEnrollmentStatus[],
): boolean {
  if (existingStatuses.length === 0) return true;
  if (!allowReentry) return false;
  return !existingStatuses.includes("active");
}
