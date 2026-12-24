export const BOOKING_PROVIDERS = [
  "google_native",
  "calendly",
  "cal_com",
  "google_embed",
] as const;

export type BookingProvider = (typeof BOOKING_PROVIDERS)[number];

export const BOOKING_DISPLAY_MODES = [
  "inline",
  "after_contact",
  "calendar_only",
] as const;

export type BookingDisplayMode = (typeof BOOKING_DISPLAY_MODES)[number];

export type BookingWorkingHours = {
  timezone: string;
  /** ISO weekdays: 1 = Monday ... 7 = Sunday. */
  days: number[];
  /** HH:MM 24h format. */
  start: string;
  /** HH:MM 24h format. */
  end: string;
};

export type FunnelCalendarBookingConfig = {
  enabled: boolean;
  provider: BookingProvider;
  displayMode: BookingDisplayMode;
  heading?: string;
  subheading?: string;
  badgeText?: string;
  optionalSlot?: boolean;
  allowSkip?: boolean;
  skipLabel?: string;

  // External embeds (Calendly / Cal.com / Google Appointment Schedule)
  embedUrl?: string;

  // Native Google Calendar picker
  calendarId?: string;
  calendarAccountId?: string;
  durationMinutes?: number;
  daysAhead?: number;
  bufferMinutes?: number;
  slotStepMinutes?: number;
  workingHours?: BookingWorkingHours;
  createMeetLink?: boolean;
  eventTitleTemplate?: string;
};

export type BookingConfirmationData = {
  provider: BookingProvider;
  startAt: string;
  endAt?: string | null;
  timezone?: string | null;
  meetUrl?: string | null;
  eventUrl?: string | null;
  title?: string | null;
  durationMinutes?: number;
};

export type AvailableBookingSlot = {
  startIso: string;
  endIso: string;
  /** YYYY-MM-DD in owner's workingHours timezone. */
  ownerDate: string;
};

export type BusyInterval = {
  start: string | number | Date;
  end: string | number | Date;
};

export const BOOKING_DURATION_OPTIONS = [15, 30, 45, 60] as const;
export const BOOKING_BUFFER_OPTIONS = [0, 10, 15, 30] as const;
export const BOOKING_DAYS_AHEAD_OPTIONS = [7, 14, 30] as const;

const TIME_HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const DEFAULT_WORKING_HOURS: BookingWorkingHours = {
  timezone: "Europe/Moscow",
  days: [1, 2, 3, 4, 5],
  start: "09:00",
  end: "18:00",
};

export function getDefaultDisplayMode(provider: BookingProvider): BookingDisplayMode {
  return provider === "google_native" ? "inline" : "after_contact";
}

export function defaultCalendarBookingConfig(
  provider: BookingProvider = "google_native",
): FunnelCalendarBookingConfig {
  return {
    enabled: false,
    provider,
    displayMode: getDefaultDisplayMode(provider),
    heading: "",
    subheading: "",
    badgeText: "",
    optionalSlot: true,
    allowSkip: true,
    skipLabel: "",
    embedUrl: "",
    calendarId: "primary",
    calendarAccountId: "",
    durationMinutes: 30,
    daysAhead: 14,
    bufferMinutes: 15,
    slotStepMinutes: 30,
    workingHours: {
      timezone: DEFAULT_WORKING_HOURS.timezone,
      days: [...DEFAULT_WORKING_HOURS.days],
      start: DEFAULT_WORKING_HOURS.start,
      end: DEFAULT_WORKING_HOURS.end,
    },
    createMeetLink: true,
    eventTitleTemplate: "Диагностика: {{name}}",
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed || undefined;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function isBookingProvider(value: unknown): value is BookingProvider {
  return typeof value === "string" && (BOOKING_PROVIDERS as readonly string[]).includes(value);
}

export function isBookingDisplayMode(value: unknown): value is BookingDisplayMode {
  return typeof value === "string" && (BOOKING_DISPLAY_MODES as readonly string[]).includes(value);
}

export function isValidIanaTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function parseMinutes(hhmm: string): number | null {
  const match = hhmm.trim().match(TIME_HH_MM_RE);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function normalizeWorkingHours(raw: unknown): BookingWorkingHours {
  const record = asRecord(raw);
  if (!record) {
    return {
      timezone: DEFAULT_WORKING_HOURS.timezone,
      days: [...DEFAULT_WORKING_HOURS.days],
      start: DEFAULT_WORKING_HOURS.start,
      end: DEFAULT_WORKING_HOURS.end,
    };
  }

  const timezone =
    typeof record.timezone === "string" && isValidIanaTimeZone(record.timezone.trim())
      ? record.timezone.trim()
      : DEFAULT_WORKING_HOURS.timezone;

  const rawDays = Array.isArray(record.days) ? record.days : DEFAULT_WORKING_HOURS.days;
  const daysSet = new Set<number>();
  for (const d of rawDays) {
    const n = Number(d);
    if (Number.isInteger(n) && n >= 1 && n <= 7) daysSet.add(n);
  }
  const days = daysSet.size > 0 ? [...daysSet].sort((a, b) => a - b) : [...DEFAULT_WORKING_HOURS.days];

  const startCandidate = typeof record.start === "string" ? record.start.trim() : "";
  const endCandidate = typeof record.end === "string" ? record.end.trim() : "";
  const startMin = parseMinutes(startCandidate);
  const endMin = parseMinutes(endCandidate);
  const validRange = startMin !== null && endMin !== null && endMin > startMin;

  return {
    timezone,
    days,
    start: validRange ? startCandidate : DEFAULT_WORKING_HOURS.start,
    end: validRange ? endCandidate : DEFAULT_WORKING_HOURS.end,
  };
}

export function normalizeCalendarBookingConfig(
  raw: unknown,
): FunnelCalendarBookingConfig | undefined {
  const record = asRecord(raw);
  if (!record) return undefined;

  const provider: BookingProvider = isBookingProvider(record.provider)
    ? record.provider
    : "google_native";
  const displayMode: BookingDisplayMode = isBookingDisplayMode(record.displayMode)
    ? record.displayMode
    : getDefaultDisplayMode(provider);

  const heading = cleanText(record.heading, 140);
  const subheading = cleanText(record.subheading, 280);
  const badgeText = cleanText(record.badgeText, 60);
  const skipLabel = cleanText(record.skipLabel, 80);
  const embedUrl = cleanText(record.embedUrl, 1000);
  const calendarId = cleanText(record.calendarId, 256) ?? "primary";
  const calendarAccountId = cleanText(record.calendarAccountId, 128);
  const eventTitleTemplate = cleanText(record.eventTitleTemplate, 160);

  const durationMinutes = clampInt(record.durationMinutes, 30, 10, 240);
  const daysAhead = clampInt(record.daysAhead, 14, 1, 60);
  const bufferMinutes = clampInt(record.bufferMinutes, 15, 0, 120);
  const slotStepMinutes = clampInt(record.slotStepMinutes, durationMinutes, 10, 120);

  return {
    enabled: record.enabled === true,
    provider,
    displayMode,
    ...(heading ? { heading } : {}),
    ...(subheading ? { subheading } : {}),
    ...(badgeText ? { badgeText } : {}),
    optionalSlot: record.optionalSlot !== false,
    allowSkip: record.allowSkip !== false,
    ...(skipLabel ? { skipLabel } : {}),
    ...(embedUrl ? { embedUrl } : {}),
    calendarId,
    ...(calendarAccountId ? { calendarAccountId } : {}),
    durationMinutes,
    daysAhead,
    bufferMinutes,
    slotStepMinutes,
    workingHours: normalizeWorkingHours(record.workingHours),
    createMeetLink: record.createMeetLink !== false,
    ...(eventTitleTemplate ? { eventTitleTemplate } : {}),
  };
}

export type EmbedUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; errorCode: "empty" | "invalid_url" | "disallowed_protocol" | "disallowed_host" };

function hostMatches(hostname: string, allowed: readonly string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowed.some((domain) => {
    if (domain.startsWith("*.")) {
      const base = domain.slice(2);
      return lower === base || lower.endsWith(`.${base}`);
    }
    return lower === domain;
  });
}

const PROVIDER_ALLOWED_HOSTS: Record<Exclude<BookingProvider, "google_native">, readonly string[]> = {
  calendly: ["*.calendly.com"],
  cal_com: ["*.cal.com"],
  google_embed: ["calendar.google.com", "calendar.app.google"],
};

export function validateBookingEmbedUrl(
  provider: BookingProvider,
  rawUrl: string,
): EmbedUrlValidationResult {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) return { ok: false, errorCode: "empty" };
  if (provider === "google_native") return { ok: false, errorCode: "disallowed_host" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, errorCode: "invalid_url" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, errorCode: "disallowed_protocol" };
  }

  const allowed = PROVIDER_ALLOWED_HOSTS[provider];
  if (!hostMatches(parsed.hostname, allowed)) {
    return { ok: false, errorCode: "disallowed_host" };
  }

  return { ok: true, url: parsed.toString() };
}

export function isTrustedBookingMessageOrigin(provider: BookingProvider, origin: string): boolean {
  if (provider === "google_native" || !origin || typeof origin !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  return hostMatches(parsed.hostname, PROVIDER_ALLOWED_HOSTS[provider]);
}

export type ExternalBookingEventData = {
  startAt?: string;
  endAt?: string;
  inviteeName?: string;
  inviteeEmail?: string;
  meetUrl?: string;
  eventUrl?: string;
};

function safeIsoOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

function safeHttpsOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function parseExternalBookingPostMessage(
  provider: BookingProvider,
  data: unknown,
): ExternalBookingEventData | null {
  let payloadObj = asRecord(data);
  if (!payloadObj && typeof data === "string") {
    try {
      payloadObj = asRecord(JSON.parse(data));
    } catch {
      return null;
    }
  }
  if (!payloadObj) return null;

  if (provider === "calendly") {
    if (payloadObj.event !== "calendly.event_scheduled") return null;
    const inner = asRecord(payloadObj.payload) ?? {};
    const eventObj = asRecord(inner.event);
    const inviteeObj = asRecord(inner.invitee);
    return {
      startAt: safeIsoOrUndefined(eventObj?.start_time),
      endAt: safeIsoOrUndefined(eventObj?.end_time),
      inviteeName: cleanText(inviteeObj?.name, 120),
      inviteeEmail: cleanText(inviteeObj?.email, 160),
      eventUrl: safeHttpsOrUndefined(eventObj?.uri),
    };
  }

  if (provider === "cal_com") {
    const type = typeof payloadObj.type === "string" ? payloadObj.type : "";
    const isCalSuccess =
      type === "bookingSuccessful" ||
      type === "bookingSuccessfulV2" ||
      (payloadObj.originator === "CAL" &&
        (type.toLowerCase().includes("bookingsuccessful") ||
          payloadObj.namespace === "bookingSuccessful"));
    if (!isCalSuccess) return null;

    const rawData = asRecord(payloadObj.data) ?? asRecord(payloadObj.payload) ?? {};
    const nestedData = asRecord(rawData.data) ?? rawData;
    const bookingObj = asRecord(nestedData.booking) ?? nestedData;

    return {
      startAt:
        safeIsoOrUndefined(bookingObj.startTime) ??
        safeIsoOrUndefined(bookingObj.start) ??
        safeIsoOrUndefined(nestedData.date),
      endAt:
        safeIsoOrUndefined(bookingObj.endTime) ??
        safeIsoOrUndefined(bookingObj.end),
      inviteeName: cleanText(bookingObj.name ?? nestedData.name, 120),
      inviteeEmail: cleanText(bookingObj.email ?? nestedData.email, 160),
      meetUrl:
        safeHttpsOrUndefined(bookingObj.videoCallUrl) ??
        safeHttpsOrUndefined(nestedData.videoCallUrl),
      eventUrl:
        safeHttpsOrUndefined(bookingObj.url) ??
        safeHttpsOrUndefined(nestedData.url),
    };
  }

  return null;
}

function toHex6(color: string | undefined): string | null {
  if (!color || typeof color !== "string") return null;
  const cleaned = color.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toLowerCase();
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split("")
      .map((ch) => ch + ch)
      .join("")
      .toLowerCase();
  }
  return null;
}

export type BuildEmbedUrlOptions = {
  name?: string;
  email?: string;
  phone?: string;
  theme?: "dark" | "light";
  accentColor?: string;
  backgroundColor?: string;
  textColor?: string;
  locale?: string;
  notes?: string;
};

export function buildEmbedUrl(
  config: FunnelCalendarBookingConfig,
  options: BuildEmbedUrlOptions = {},
): string | null {
  if (config.provider === "google_native") return null;
  const validated = validateBookingEmbedUrl(config.provider, config.embedUrl ?? "");
  if (!validated.ok) return null;

  const url = new URL(validated.url);
  const name = options.name?.trim();
  const email = options.email?.trim();
  const phone = options.phone?.trim();
  const notes = options.notes?.trim().slice(0, 400);

  if (config.provider === "calendly") {
    url.searchParams.set("hide_gdpr_banner", "1");
    url.searchParams.set("hide_event_type_details", "1");
    if (name) url.searchParams.set("name", name);
    if (email) url.searchParams.set("email", email);
    if (phone) url.searchParams.set("a1", phone);
    const bgHex = toHex6(options.backgroundColor);
    const textHex = toHex6(options.textColor);
    const primaryHex = toHex6(options.accentColor);
    if (bgHex) url.searchParams.set("background_color", bgHex);
    if (textHex) url.searchParams.set("text_color", textHex);
    if (primaryHex) url.searchParams.set("primary_color", primaryHex);
    return url.toString();
  }

  if (config.provider === "cal_com") {
    url.searchParams.set("embed", "true");
    if (options.theme === "dark" || options.theme === "light") {
      url.searchParams.set("theme", options.theme);
    }
    if (name) url.searchParams.set("name", name);
    if (email) url.searchParams.set("email", email);
    if (notes) url.searchParams.set("notes", notes);
    return url.toString();
  }

  // google_embed
  url.searchParams.set("gv", "true");
  return url.toString();
}

// ---------------------------------------------------------------------------
// Timezone-safe slot computation (works with ANY IANA timezone)
// ---------------------------------------------------------------------------

function getTimeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    pick("year"),
    pick("month") - 1,
    pick("day"),
    pick("hour") % 24,
    pick("minute"),
    pick("second"),
  );
  return asUtc - instant.getTime();
}

function zonedWallToDate(
  dateStr: string,
  hours: number,
  minutes: number,
  timeZone: string,
): Date {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7)) - 1;
  const day = Number(dateStr.slice(8, 10));
  const wallUtc = Date.UTC(year, month, day, hours, minutes, 0, 0);
  // Two-pass adjustment handles DST boundaries cleanly.
  const firstPass = new Date(wallUtc - getTimeZoneOffsetMs(new Date(wallUtc), timeZone));
  return new Date(wallUtc - getTimeZoneOffsetMs(firstPass, timeZone));
}

function getLocalDateParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  isoWeekday: number;
  dateStr: string;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "1970");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  const utcMidday = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const jsDay = utcMidday.getUTCDay(); // 0 = Sun ... 6 = Sat
  const isoWeekday = jsDay === 0 ? 7 : jsDay;
  const dateStr = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, isoWeekday, dateStr };
}

function addCalendarDays(dateStr: string, offsetDays: number): {
  dateStr: string;
  isoWeekday: number;
} {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7)) - 1;
  const day = Number(dateStr.slice(8, 10));
  const shifted = new Date(Date.UTC(year, month, day + offsetDays, 12, 0, 0));
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth() + 1;
  const d = shifted.getUTCDate();
  const jsDay = shifted.getUTCDay();
  return {
    dateStr: `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    isoWeekday: jsDay === 0 ? 7 : jsDay,
  };
}

export function computeAvailableSlots(input: {
  workingHours?: BookingWorkingHours;
  busyIntervals?: readonly BusyInterval[];
  durationMinutes?: number;
  bufferMinutes?: number;
  slotStepMinutes?: number;
  daysAhead?: number;
  minLeadMinutes?: number;
  now?: Date;
}): AvailableBookingSlot[] {
  const workingHours = normalizeWorkingHours(input.workingHours);
  const durationMinutes = clampInt(input.durationMinutes, 30, 10, 240);
  const bufferMinutes = clampInt(input.bufferMinutes, 0, 0, 120);
  const stepMinutes = clampInt(input.slotStepMinutes, durationMinutes, 10, 120);
  const daysAhead = clampInt(input.daysAhead, 14, 1, 60);
  const minLeadMinutes = clampInt(input.minLeadMinutes, 60, 0, 24 * 60 * 7);
  const now = input.now ?? new Date();
  const minStartMs = now.getTime() + minLeadMinutes * 60_000;
  const durationMs = durationMinutes * 60_000;
  const bufferMs = bufferMinutes * 60_000;

  const startMinutes = parseMinutes(workingHours.start) ?? 9 * 60;
  const endMinutes = parseMinutes(workingHours.end) ?? 18 * 60;
  if (endMinutes <= startMinutes + durationMinutes - 1) return [];

  const allowedDays = new Set(workingHours.days);
  const busy = (input.busyIntervals ?? [])
    .map((item) => ({
      start: new Date(item.start).getTime(),
      end: new Date(item.end).getTime(),
    }))
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start);

  const todayOwner = getLocalDateParts(now, workingHours.timezone).dateStr;
  const slots: AvailableBookingSlot[] = [];

  for (let offset = 0; offset <= daysAhead; offset += 1) {
    const { dateStr, isoWeekday } = addCalendarDays(todayOwner, offset);
    if (!allowedDays.has(isoWeekday)) continue;

    for (let m = startMinutes; m + durationMinutes <= endMinutes; m += stepMinutes) {
      const startDate = zonedWallToDate(
        dateStr,
        Math.floor(m / 60),
        m % 60,
        workingHours.timezone,
      );
      const startMs = startDate.getTime();
      if (startMs < minStartMs) continue;
      const endMs = startMs + durationMs;

      const paddedStart = startMs - bufferMs;
      const paddedEnd = endMs + bufferMs;
      const overlaps = busy.some((block) => paddedStart < block.end && paddedEnd > block.start);
      if (overlaps) continue;

      slots.push({
        startIso: startDate.toISOString(),
        endIso: new Date(endMs).toISOString(),
        ownerDate: dateStr,
      });
    }
  }

  return slots;
}

// ---------------------------------------------------------------------------
// Formatting & ICS generator
// ---------------------------------------------------------------------------

export function renderBookingEventTitle(
  template: string | undefined,
  vars: { name?: string; siteTitle?: string },
): string {
  const safeName = vars.name?.trim() || "Клиент";
  const safeSite = vars.siteTitle?.trim() || "";
  const raw = template?.trim() || "Диагностика: {{name}}";
  const rendered = raw
    .replace(/\{\{\s*name\s*\}\}|\{\s*name\s*\}/gi, safeName)
    .replace(/\{\{\s*site\s*\}\}|\{\s*site\s*\}/gi, safeSite)
    .replace(/\s+/g, " ")
    .trim();
  return (rendered || `Диагностика: ${safeName}`).slice(0, 160);
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\n|\r/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function formatIcsUtcStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const h = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  const sec = String(date.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${d}T${h}${min}${sec}Z`;
}

export function buildBookingIcs(input: {
  uid?: string;
  title: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso?: string | null;
  durationMinutes?: number;
  now?: Date;
}): string {
  const start = new Date(input.startIso);
  if (Number.isNaN(start.getTime())) {
    throw new Error("Invalid startIso for ICS generation");
  }
  const endCandidate = input.endIso ? new Date(input.endIso) : null;
  const durationMs = clampInt(input.durationMinutes, 30, 10, 240) * 60_000;
  const end =
    endCandidate && !Number.isNaN(endCandidate.getTime()) && endCandidate.getTime() > start.getTime()
      ? endCandidate
      : new Date(start.getTime() + durationMs);
  const stamp = formatIcsUtcStamp(input.now ?? new Date());
  const uid = (input.uid?.trim() || `strike-${start.getTime()}@strikeplatform.io`).replace(/[^a-zA-Z0-9._@-]/g, "-");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//STRIKE//Funnel Booking//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${formatIcsUtcStamp(start)}`,
    `DTEND:${formatIcsUtcStamp(end)}`,
    `SUMMARY:${escapeIcsText(input.title.trim() || "Meeting")}`,
  ];
  if (input.description?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description.trim())}`);
  }
  if (input.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`);
  }
  lines.push("END:VEVENT", "END:VCALENDAR", "");
  return lines.join("\r\n");
}

export function formatTimezoneOffsetLabel(timeZone: string, date: Date = new Date()): string {
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";
  const offsetMin = Math.round(getTimeZoneOffsetMs(date, safeTz) / 60_000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  const suffix = mins > 0 ? `${hours}:${String(mins).padStart(2, "0")}` : String(hours);
  return `${safeTz} (UTC${sign}${suffix})`;
}

export function formatBookingDateTime(
  iso: string,
  timeZone: string,
  locale: string,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";
  const intlLocale =
    locale === "ru" ? "ru-RU" : locale === "sk" ? "sk-SK" : locale.includes("-") ? locale : "en-US";
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      timeZone: safeTz,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
