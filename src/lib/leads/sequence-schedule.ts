/** Pure, browser-safe scheduling helpers shared by Telegram and Email sequences. */

export type SequenceDelayUnit = "minutes" | "hours" | "days";

export type SequenceSendWindow = {
  enabled: boolean;
  startHour: number;
  endHour: number;
  timezone: string;
};

export const DEFAULT_SEQUENCE_SEND_WINDOW: SequenceSendWindow = {
  enabled: false,
  startHour: 9,
  endHour: 21,
  timezone: "Europe/Bratislava",
};

export const SEQUENCE_TIMEZONES: readonly string[] = [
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

export function isValidIanaTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeSequenceSendWindow(raw: unknown): SequenceSendWindow {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_SEQUENCE_SEND_WINDOW };
  }
  const obj = raw as Record<string, unknown>;
  const startRaw = Number(obj.startHour);
  const endRaw = Number(obj.endHour);
  const startHour = Number.isFinite(startRaw) ? Math.min(22, Math.max(0, Math.floor(startRaw))) : 9;
  const endHour = Number.isFinite(endRaw) ? Math.min(23, Math.max(startHour + 1, Math.floor(endRaw))) : 21;
  const tzRaw = typeof obj.timezone === "string" ? obj.timezone.trim() : "";
  const timezone = tzRaw && isValidIanaTimeZone(tzRaw) ? tzRaw : DEFAULT_SEQUENCE_SEND_WINDOW.timezone;
  return {
    enabled: obj.enabled === true,
    startHour,
    endHour,
    timezone,
  };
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
  delayUnit: SequenceDelayUnit,
  sendWindow?: SequenceSendWindow | null,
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

  const tz = isValidIanaTimeZone(sendWindow.timezone) ? sendWindow.timezone : DEFAULT_SEQUENCE_SEND_WINDOW.timezone;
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
