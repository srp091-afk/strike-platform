import "server-only";

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { fireDealCreatedHooks } from "@/lib/crm/ingest";
import { normalizeDealAnswersPayload } from "@/lib/crm/normalize";
import { createTaskCore } from "@/lib/crm/phase3";
import {
  isMissingLandingsCrmConfigColumnError,
  normalizeSiteCrmConfig,
  routeSiteLeadToCrmCore,
  type SiteCrmConfig,
} from "@/lib/crm/site-routing";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import {
  computeAvailableSlots,
  formatBookingDateTime,
  normalizeWorkingHours,
  renderBookingEventTitle,
  type AvailableBookingSlot,
  type BookingConfirmationData,
  type BookingProvider,
  type BusyInterval,
  type FunnelCalendarBookingConfig,
} from "@/lib/funnels/calendar-booking";
import { calendarApi, type AgentCalendarEntry } from "@/lib/google-calendar";
import { handleSiteFormSubmitForEmailSequences } from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLOTS_CACHE_TTL_MS = 45_000;
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

export type CabinetGoogleAccount = {
  id: string;
  source: "profile" | "agent";
  label: string;
  email: string | null;
  defaultCalendarId: string;
  defaultTimezone: string;
  calendars: AgentCalendarEntry[];
  unavailable?: boolean;
};

export type PublishedFunnelRow = {
  id: string;
  user_id: string;
  title: string;
  slug: string | null;
  subdomain: string | null;
  site_type: string | null;
  agent_id: string | null;
  status: string;
  draft_schema: unknown;
  published_schema: unknown;
  analytics_config?: unknown;
};

// ---------------------------------------------------------------------------
// Published funnel lookup
// ---------------------------------------------------------------------------

export async function findPublishedFunnelBySlugOrId(
  admin: SupabaseClient,
  slugOrId: string,
): Promise<PublishedFunnelRow | null> {
  const clean = slugOrId.trim();
  if (!clean) return null;
  const columns =
    "id, user_id, title, slug, subdomain, site_type, agent_id, status, draft_schema, published_schema, analytics_config";

  if (UUID_RE.test(clean)) {
    const byId = await admin
      .from("landings")
      .select(columns)
      .eq("id", clean)
      .eq("status", "published")
      .maybeSingle();
    if (!byId.error && byId.data) return byId.data as PublishedFunnelRow;
  }

  const bySubdomain = await admin
    .from("landings")
    .select(columns)
    .eq("subdomain", clean.toLowerCase())
    .eq("status", "published")
    .maybeSingle();
  if (!bySubdomain.error && bySubdomain.data) return bySubdomain.data as PublishedFunnelRow;

  const bySlug = await admin
    .from("landings")
    .select(columns)
    .eq("slug", clean)
    .eq("status", "published")
    .maybeSingle();
  if (!bySlug.error && bySlug.data) return bySlug.data as PublishedFunnelRow;

  return null;
}

// ---------------------------------------------------------------------------
// IP hashing & sliding-window rate limiting
// ---------------------------------------------------------------------------

export function hashBookingIp(forwardedFor: string | null): string {
  const ip = (forwardedFor ?? "").split(",")[0]?.trim() ?? "";
  if (!ip) return "unknown";
  return createHash("sha256").update(`${ip}|strike-booking`).digest("hex").slice(0, 32);
}

const rateBuckets = new Map<string, number[]>();

export function checkPublicBookingRateLimit(
  key: string,
  limit = 30,
  windowMs = 60_000,
  nowMs = Date.now(),
): boolean {
  const cutoff = nowMs - windowMs;
  const current = rateBuckets.get(key) ?? [];
  const fresh = current.filter((ts) => ts > cutoff);
  if (fresh.length >= limit) {
    rateBuckets.set(key, fresh);
    return false;
  }
  fresh.push(nowMs);
  rateBuckets.set(key, fresh);
  if (rateBuckets.size > 2000) {
    for (const [bucketKey, timestamps] of rateBuckets.entries()) {
      if (timestamps.length === 0 || (timestamps[timestamps.length - 1] ?? 0) <= cutoff) {
        rateBuckets.delete(bucketKey);
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// HMAC-signed bookingToken (prevents spoofing booking onto another deal)
// ---------------------------------------------------------------------------

export type BookingTokenPayload = {
  submissionId: string;
  siteId: string;
  dealId: string | null;
  contactId: string | null;
  exp: number;
};

function bookingSecret(): string {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    "strike-funnel-booking-dev-secret"
  );
}

function signDigest(payloadB64: string): string {
  return createHmac("sha256", bookingSecret()).update(payloadB64).digest("base64url");
}

export function signBookingToken(input: {
  submissionId: string;
  siteId: string;
  dealId: string | null;
  contactId: string | null;
}): string {
  const payload: BookingTokenPayload = {
    submissionId: input.submissionId,
    siteId: input.siteId,
    dealId: input.dealId,
    contactId: input.contactId,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${payloadB64}.${signDigest(payloadB64)}`;
}

export function verifyBookingToken(token: string | null | undefined): BookingTokenPayload | null {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!payloadB64 || !signature) return null;

  const expected = signDigest(payloadB64);
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as BookingTokenPayload;
    if (!parsed || typeof parsed.siteId !== "string" || typeof parsed.submissionId !== "string") {
      return null;
    }
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Google Calendar connection lookup & cabinet token storage
// ---------------------------------------------------------------------------

function isMissingColumnError(message: string | null | undefined, colPattern: RegExp): boolean {
  if (!message) return false;
  return colPattern.test(message) && /(does not exist|schema cache|Could not find)/i.test(message);
}

export async function saveCabinetCalendarToken(
  userId: string,
  refreshToken: string,
  email: string | null,
): Promise<{ savedTo: "profile" | "agent" }> {
  const admin = createSupabaseAdminClient();
  const updateProfile = await admin
    .from("profiles")
    .update({
      gcal_refresh_token: refreshToken,
      gcal_email: email,
    })
    .eq("id", userId);

  if (!updateProfile.error) {
    return { savedTo: "profile" };
  }

  if (!isMissingColumnError(updateProfile.error.message, /gcal_refresh_token|gcal_email/i)) {
    throw new Error(updateProfile.error.message);
  }

  // Fallback if migration 20261234 has not been applied yet: store on the user's first agent
  const agentRow = await admin
    .from("agents")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (agentRow.data?.id) {
    const updateAgent = await admin
      .from("agents")
      .update({ gcal_refresh_token: refreshToken })
      .eq("id", agentRow.data.id)
      .eq("user_id", userId);
    if (!updateAgent.error) {
      return { savedTo: "agent" };
    }
  }

  throw new Error(
    "Примените SQL-миграцию 20261234_funnel_calendar_booking.sql для сохранения подключения Google Calendar.",
  );
}

export async function fetchGoogleAccountPrimaryEmail(refreshToken: string): Promise<string | null> {
  try {
    const cal = calendarApi(refreshToken);
    const list = await cal.calendarList.list({ minAccessRole: "owner" }, { timeout: 6000 });
    const primary = (list.data.items ?? []).find((item) => item.primary === true);
    const id = typeof primary?.id === "string" ? primary.id.trim() : "";
    return id && id.includes("@") ? id : null;
  } catch {
    return null;
  }
}

type ResolvedCredentials = {
  accountId: string;
  refreshToken: string;
  email: string | null;
  defaultCalendarId: string;
  defaultTimezone: string;
};

async function loadRawCalendarCredentials(
  ownerId: string,
): Promise<ResolvedCredentials[]> {
  const admin = createSupabaseAdminClient();
  const list: ResolvedCredentials[] = [];

  const profileRes = await admin
    .from("profiles")
    .select("gcal_refresh_token, gcal_email")
    .eq("id", ownerId)
    .maybeSingle();

  if (!profileRes.error && profileRes.data) {
    const token = typeof profileRes.data.gcal_refresh_token === "string" ? profileRes.data.gcal_refresh_token.trim() : "";
    if (token) {
      list.push({
        accountId: "profile",
        refreshToken: token,
        email: typeof profileRes.data.gcal_email === "string" ? profileRes.data.gcal_email.trim() || null : null,
        defaultCalendarId: "primary",
        defaultTimezone: "UTC",
      });
    }
  }

  const agentsRes = await admin
    .from("agents")
    .select("id, name, gcal_refresh_token, gcal_calendar_id, gcal_timezone")
    .eq("user_id", ownerId)
    .not("gcal_refresh_token", "is", null)
    .order("created_at", { ascending: true });

  if (!agentsRes.error && Array.isArray(agentsRes.data)) {
    for (const row of agentsRes.data) {
      const token = typeof row.gcal_refresh_token === "string" ? row.gcal_refresh_token.trim() : "";
      if (!token) continue;
      list.push({
        accountId: String(row.id),
        refreshToken: token,
        email: typeof row.name === "string" && row.name.trim() ? row.name.trim() : null,
        defaultCalendarId:
          typeof row.gcal_calendar_id === "string" && row.gcal_calendar_id.trim()
            ? row.gcal_calendar_id.trim()
            : "primary",
        defaultTimezone:
          typeof row.gcal_timezone === "string" && row.gcal_timezone.trim()
            ? row.gcal_timezone.trim()
            : "UTC",
      });
    }
  }

  return list;
}

export async function listCabinetGoogleConnections(
  userId: string,
): Promise<CabinetGoogleAccount[]> {
  const creds = await loadRawCalendarCredentials(userId);
  if (creds.length === 0) return [];

  const results = await Promise.all(
    creds.map(async (cred): Promise<CabinetGoogleAccount> => {
      try {
        const cal = calendarApi(cred.refreshToken);
        const res = await cal.calendarList.list({ minAccessRole: "writer" }, { timeout: 6000 });
        const calendars: AgentCalendarEntry[] = (res.data.items ?? [])
          .filter((item) => typeof item.id === "string" && item.id.trim().length > 0)
          .map((item) => ({
            id: String(item.id),
            summary:
              (typeof item.summaryOverride === "string" && item.summaryOverride.trim()) ||
              item.summary ||
              String(item.id),
            primary: item.primary === true,
            ...(typeof item.timeZone === "string" && item.timeZone ? { timeZone: item.timeZone } : {}),
          }));
        const primary = calendars.find((c) => c.primary);
        const resolvedEmail =
          cred.email && cred.email.includes("@")
            ? cred.email
            : primary && primary.id.includes("@")
              ? primary.id
              : null;
        return {
          id: cred.accountId,
          source: cred.accountId === "profile" ? "profile" : "agent",
          label:
            cred.accountId === "profile"
              ? resolvedEmail || "Google Calendar"
              : cred.email || resolvedEmail || "Google Calendar (Agent)",
          email: resolvedEmail,
          defaultCalendarId: cred.defaultCalendarId,
          defaultTimezone: primary?.timeZone || cred.defaultTimezone,
          calendars,
        };
      } catch {
        return {
          id: cred.accountId,
          source: cred.accountId === "profile" ? "profile" : "agent",
          label: cred.accountId === "profile" ? cred.email || "Google Calendar" : cred.email || "Google Calendar (Agent)",
          email: cred.email,
          defaultCalendarId: cred.defaultCalendarId,
          defaultTimezone: cred.defaultTimezone,
          calendars: [],
          unavailable: true,
        };
      }
    }),
  );

  return results;
}

export async function resolveOwnerCalendarCredentials(
  ownerId: string,
  preferredAccountId?: string | null,
  siteAgentId?: string | null,
): Promise<ResolvedCredentials | null> {
  const creds = await loadRawCalendarCredentials(ownerId);
  if (creds.length === 0) return null;

  if (preferredAccountId) {
    const exact = creds.find((c) => c.accountId === preferredAccountId);
    if (exact) return exact;
  }

  const profileCred = creds.find((c) => c.accountId === "profile");
  if (profileCred) return profileCred;

  if (siteAgentId) {
    const byAgent = creds.find((c) => c.accountId === siteAgentId);
    if (byAgent) return byAgent;
  }

  return creds[0] ?? null;
}

// ---------------------------------------------------------------------------
// Busy intervals cache (30-60s) & slot availability
// ---------------------------------------------------------------------------

type BusyCacheEntry = {
  expiresAt: number;
  busyIntervals: BusyInterval[];
};

const busyCache = new Map<string, BusyCacheEntry>();

function busyCacheKey(siteId: string, accountId: string, calendarId: string): string {
  return `${siteId}:${accountId}:${calendarId}`;
}

export function invalidateSlotsCache(siteId: string): void {
  const prefix = `${siteId}:`;
  for (const key of busyCache.keys()) {
    if (key.startsWith(prefix)) busyCache.delete(key);
  }
}

export async function fetchNativeFreeSlots(input: {
  ownerId: string;
  siteId: string;
  siteAgentId?: string | null;
  booking: FunnelCalendarBookingConfig;
  now?: Date;
}): Promise<
  | { ok: true; slots: AvailableBookingSlot[]; ownerTimezone: string; durationMinutes: number }
  | { ok: false; unavailable: true }
> {
  const now = input.now ?? new Date();
  const workingHours = normalizeWorkingHours(input.booking.workingHours);
  const durationMinutes = input.booking.durationMinutes ?? 30;
  const daysAhead = input.booking.daysAhead ?? 14;
  const bufferMinutes = input.booking.bufferMinutes ?? 15;
  const slotStepMinutes = input.booking.slotStepMinutes ?? durationMinutes;

  const cred = await resolveOwnerCalendarCredentials(
    input.ownerId,
    input.booking.calendarAccountId,
    input.siteAgentId,
  );
  if (!cred) {
    return { ok: false, unavailable: true };
  }

  const calendarId = input.booking.calendarId?.trim() || cred.defaultCalendarId || "primary";
  const cacheKey = busyCacheKey(input.siteId, cred.accountId, calendarId);
  const cached = busyCache.get(cacheKey);
  let busyIntervals: BusyInterval[];

  if (cached && cached.expiresAt > Date.now()) {
    busyIntervals = cached.busyIntervals;
  } else {
    try {
      const timeMin = now.toISOString();
      const timeMax = new Date(now.getTime() + (daysAhead + 2) * 24 * 60 * 60_000).toISOString();
      const cal = calendarApi(cred.refreshToken);
      const res = await cal.freebusy.query(
        {
          requestBody: {
            timeMin,
            timeMax,
            timeZone: workingHours.timezone,
            items: [{ id: calendarId }],
          },
        },
        { timeout: 8000 },
      );

      const calData = res.data.calendars?.[calendarId];
      if (calData?.errors && calData.errors.length > 0) {
        return { ok: false, unavailable: true };
      }

      busyIntervals = (calData?.busy ?? [])
        .filter((item) => typeof item.start === "string" && typeof item.end === "string")
        .map((item) => ({
          start: item.start as string,
          end: item.end as string,
        }));

      busyCache.set(cacheKey, {
        expiresAt: Date.now() + SLOTS_CACHE_TTL_MS,
        busyIntervals,
      });
    } catch (error) {
      console.error("[funnel-calendar-slots]", error instanceof Error ? error.message : error);
      return { ok: false, unavailable: true };
    }
  }

  const slots = computeAvailableSlots({
    workingHours,
    busyIntervals,
    durationMinutes,
    bufferMinutes,
    slotStepMinutes,
    daysAhead,
    minLeadMinutes: 60,
    now,
  });

  return {
    ok: true,
    slots,
    ownerTimezone: workingHours.timezone,
    durationMinutes,
  };
}

// ---------------------------------------------------------------------------
// Native Google Calendar booking creation with double-check
// ---------------------------------------------------------------------------

export async function createNativeCalendarBooking(input: {
  ownerId: string;
  siteId: string;
  siteTitle: string;
  siteAgentId?: string | null;
  booking: FunnelCalendarBookingConfig;
  slotStartIso: string;
  visitorTimezone?: string | null;
  name?: string;
  email?: string;
  phone?: string;
  messenger?: string | null;
  answers?: ReadonlyArray<{ question?: string; answer?: string }>;
}): Promise<
  | { ok: true; booking: BookingConfirmationData }
  | { ok: false; conflict: true; code: "SLOT_TAKEN"; error: string }
  | { ok: false; conflict: false; code: "INVALID_SLOT" | "UNAVAILABLE"; error: string }
> {
  const startMs = Date.parse(input.slotStartIso);
  if (!Number.isFinite(startMs) || startMs < Date.now() - 60_000) {
    return { ok: false, conflict: false, code: "INVALID_SLOT", error: "Некорректное время встречи." };
  }

  const durationMinutes = input.booking.durationMinutes ?? 30;
  const bufferMinutes = input.booking.bufferMinutes ?? 15;
  const endMs = startMs + durationMinutes * 60_000;
  const bufferMs = bufferMinutes * 60_000;
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  const cred = await resolveOwnerCalendarCredentials(
    input.ownerId,
    input.booking.calendarAccountId,
    input.siteAgentId,
  );
  if (!cred) {
    return {
      ok: false,
      conflict: false,
      code: "UNAVAILABLE",
      error: "Google Calendar временно недоступен.",
    };
  }

  const calendarId = input.booking.calendarId?.trim() || cred.defaultCalendarId || "primary";
  const cal = calendarApi(cred.refreshToken);

  try {
    // Re-check real-time availability before inserting
    const busyRes = await cal.freebusy.query(
      {
        requestBody: {
          timeMin: new Date(startMs - bufferMs - 60_000).toISOString(),
          timeMax: new Date(endMs + bufferMs + 60_000).toISOString(),
          items: [{ id: calendarId }],
        },
      },
      { timeout: 8000 },
    );

    const busy = busyRes.data.calendars?.[calendarId]?.busy ?? [];
    const paddedStart = startMs - bufferMs;
    const paddedEnd = endMs + bufferMs;
    const overlaps = busy.some((block) => {
      const bStart = block.start ? Date.parse(block.start) : Number.NaN;
      const bEnd = block.end ? Date.parse(block.end) : Number.NaN;
      if (!Number.isFinite(bStart) || !Number.isFinite(bEnd) || bEnd <= bStart) return false;
      return paddedStart < bEnd && paddedEnd > bStart;
    });

    if (overlaps) {
      invalidateSlotsCache(input.siteId);
      return {
        ok: false,
        conflict: true,
        code: "SLOT_TAKEN",
        error: "Выбранное время уже занято.",
      };
    }

    const title = renderBookingEventTitle(input.booking.eventTitleTemplate, {
      name: input.name,
      siteTitle: input.siteTitle,
    });

    const descLines: string[] = [];
    if (input.siteTitle) descLines.push(`Квиз / Воронка: ${input.siteTitle}`);
    if (input.name?.trim()) descLines.push(`Имя: ${input.name.trim()}`);
    if (input.phone?.trim()) descLines.push(`Телефон: ${input.phone.trim()}`);
    if (input.email?.trim()) descLines.push(`Email: ${input.email.trim()}`);
    if (input.messenger?.trim()) descLines.push(`Способ связи: ${input.messenger.trim()}`);
    if (input.answers && input.answers.length > 0) {
      descLines.push("", "Ответы квиза:");
      for (const item of input.answers) {
        const q = item.question?.trim() ?? "";
        const a = item.answer?.trim() ?? "";
        if (q || a) descLines.push(`• ${q}: ${a}`);
      }
    }

    const validEmail =
      typeof input.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())
        ? input.email.trim()
        : null;
    const createMeet = input.booking.createMeetLink !== false;

    const inserted = await cal.events.insert(
      {
        calendarId,
        conferenceDataVersion: createMeet ? 1 : 0,
        requestBody: {
          summary: title,
          description: descLines.join("\n").slice(0, 7500),
          start: { dateTime: startIso },
          end: { dateTime: endIso },
          ...(validEmail
            ? { attendees: [{ email: validEmail, ...(input.name?.trim() ? { displayName: input.name.trim() } : {}) }] }
            : {}),
          ...(createMeet
            ? {
                conferenceData: {
                  createRequest: {
                    requestId: randomUUID(),
                    conferenceSolutionKey: { type: "hangoutsMeet" },
                  },
                },
              }
            : {}),
        },
      },
      { timeout: 10_000 },
    );

    invalidateSlotsCache(input.siteId);

    const videoEntry = (inserted.data.conferenceData?.entryPoints ?? []).find(
      (ep) => ep.entryPointType === "video" && typeof ep.uri === "string" && ep.uri.startsWith("https://"),
    );
    const meetUrl =
      (typeof inserted.data.hangoutLink === "string" && inserted.data.hangoutLink.startsWith("https://")
        ? inserted.data.hangoutLink
        : null) ??
      (typeof videoEntry?.uri === "string" ? videoEntry.uri : null);
    const eventUrl =
      typeof inserted.data.htmlLink === "string" && inserted.data.htmlLink.startsWith("https://")
        ? inserted.data.htmlLink
        : null;

    return {
      ok: true,
      booking: {
        provider: "google_native",
        startAt: startIso,
        endAt: endIso,
        timezone: input.visitorTimezone?.trim() || input.booking.workingHours?.timezone || "UTC",
        meetUrl,
        eventUrl,
        title,
        durationMinutes,
      },
    };
  } catch (error) {
    console.error("[funnel-calendar-book]", error instanceof Error ? error.message : error);
    return {
      ok: false,
      conflict: false,
      code: "UNAVAILABLE",
      error: "Не удалось создать встречу в Google Calendar.",
    };
  }
}

// ---------------------------------------------------------------------------
// Sync booking into site_submissions + CRM deal + timeline + meeting task
// ---------------------------------------------------------------------------

const PROVIDER_LABELS: Record<BookingProvider, string> = {
  google_native: "Google Calendar",
  calendly: "Calendly",
  cal_com: "Cal.com",
  google_embed: "Google Schedule",
};

export async function syncBookingToCrm(input: {
  admin: SupabaseClient;
  ownerId: string;
  siteId: string;
  siteTitle: string;
  siteCrmConfig?: SiteCrmConfig | null;
  submissionId: string | null;
  dealId: string | null;
  contactId: string | null;
  booking: BookingConfirmationData;
  name?: string;
  phone?: string;
  email?: string;
  messenger?: string | null;
  answers?: ReadonlyArray<{ question?: string; answer?: string; stepId?: string }>;
  metaAttribution?: Record<string, unknown> | null;
  skipLegacyWhatsAppAutomation?: boolean;
}): Promise<{ dealId: string | null; contactId: string | null }> {
  const { admin, ownerId, booking } = input;
  const hasMetaAttr =
    input.metaAttribution &&
    typeof input.metaAttribution === "object" &&
    !Array.isArray(input.metaAttribution) &&
    Object.keys(input.metaAttribution).length > 0;

  if (input.submissionId && UUID_RE.test(input.submissionId)) {
    const subPatch: Record<string, unknown> = {
      booking_data: booking,
      updated_at: new Date().toISOString(),
      ...(hasMetaAttr ? { meta_attribution: input.metaAttribution } : {}),
    };
    let subUpdate = await admin
      .from("site_submissions")
      .update(subPatch)
      .eq("id", input.submissionId)
      .eq("user_id", ownerId);
    if (subUpdate.error && subPatch.meta_attribution && isMissingColumnError(subUpdate.error.message, /meta_attribution/i)) {
      delete subPatch.meta_attribution;
      subUpdate = await admin
        .from("site_submissions")
        .update(subPatch)
        .eq("id", input.submissionId)
        .eq("user_id", ownerId);
    }
    if (subUpdate.error && !isMissingColumnError(subUpdate.error.message, /booking_data|updated_at|meta_attribution/i)) {
      console.error("[funnel-booking-sub]", subUpdate.error.message);
    }
  }

  let dealId = input.dealId && UUID_RE.test(input.dealId) ? input.dealId : null;
  let contactId = input.contactId && UUID_RE.test(input.contactId) ? input.contactId : null;

  if (!dealId) {
    let siteCrmCfg: SiteCrmConfig | null = input.siteCrmConfig ?? null;
    if (!siteCrmCfg && UUID_RE.test(input.siteId)) {
      const siteRes = await admin
        .from("landings")
        .select("crm_config")
        .eq("id", input.siteId)
        .eq("user_id", ownerId)
        .maybeSingle();
      if (!siteRes.error && siteRes.data) {
        siteCrmCfg = normalizeSiteCrmConfig((siteRes.data as Record<string, unknown>).crm_config);
      } else if (siteRes.error && !isMissingLandingsCrmConfigColumnError(siteRes.error.message)) {
        console.error("[funnel-booking-site-crm]", siteRes.error.message);
      }
    }
    const effectiveCfg = normalizeSiteCrmConfig(siteCrmCfg);
    if (!effectiveCfg.enabled) {
      return { dealId: null, contactId: null };
    }

    try {
      const ingested = await routeSiteLeadToCrmCore(admin, {
        siteCrmConfig: effectiveCfg,
        lead: {
          userId: ownerId,
          legacyLeadId: input.submissionId,
          source: "quiz",
          sourceLabel: input.siteTitle,
          name: input.name,
          phone: input.phone,
          email: input.email,
          messenger: input.messenger,
          ...(hasMetaAttr ? { metaAttribution: input.metaAttribution } : {}),
          answers: {
            siteId: input.siteId,
            ...(input.answers
              ? {
                  items: input.answers.map((item) => ({
                    questionId: item.stepId ?? "",
                    questionTitle: item.question ?? "",
                    answerText: item.answer ?? "",
                  })),
                }
              : {}),
            booking: {
              provider: booking.provider,
              startAt: booking.startAt,
              endAt: booking.endAt ?? null,
              timezone: booking.timezone ?? null,
              meetUrl: booking.meetUrl ?? null,
              eventUrl: booking.eventUrl ?? null,
              title: booking.title ?? null,
            },
          },
        },
      });
      dealId = ingested.dealId;
      contactId = ingested.contactId;
      if (
        !ingested.skipped &&
        ingested.dealId &&
        !ingested.updated &&
        !ingested.deduplicated &&
        ingested.pipelineId &&
        ingested.stageId
      ) {
        await fireDealCreatedHooks({
          userId: ownerId,
          dealId: ingested.dealId,
          contactId: ingested.contactId,
          pipelineId: ingested.pipelineId,
          stageId: ingested.stageId,
          source: "quiz",
          sourceLabel: input.siteTitle,
          dealTitle: input.name || input.siteTitle,
          contactName: input.name || null,
          skipLegacyWhatsAppAutomation: input.skipLegacyWhatsAppAutomation,
        }).catch((err) =>
          console.error("[funnel-booking-hooks]", err instanceof Error ? err.message : err),
        );
      }
      if (input.email?.trim()) {
        await handleSiteFormSubmitForEmailSequences({
          userId: ownerId,
          landingId: input.siteId,
          siteTitle: input.siteTitle,
          email: input.email,
          name: input.name,
          crmContactId: ingested.contactId,
          crmDealId: ingested.dealId,
          configuredSequenceId: effectiveCfg.emailSequenceId,
        }).catch((err) =>
          console.error("[funnel-booking-email-seq]", err instanceof Error ? err.message : err),
        );
      }
    } catch (error) {
      console.error("[funnel-booking-ingest]", error instanceof Error ? error.message : error);
      return { dealId: null, contactId: null };
    }
  } else {
    const dealRow = await admin
      .from("crm_deals")
      .select("answers, contact_id")
      .eq("id", dealId)
      .eq("user_id", ownerId)
      .maybeSingle();

    if (!dealRow.error && dealRow.data) {
      if (!contactId && typeof dealRow.data.contact_id === "string") {
        contactId = dealRow.data.contact_id;
      }
      const existingAnswers = normalizeDealAnswersPayload(dealRow.data.answers);
      const nextAnswers = {
        ...existingAnswers,
        booking: {
          provider: booking.provider,
          startAt: booking.startAt,
          endAt: booking.endAt ?? null,
          timezone: booking.timezone ?? null,
          meetUrl: booking.meetUrl ?? null,
          eventUrl: booking.eventUrl ?? null,
          title: booking.title ?? null,
        },
      };
      const dealPatch: Record<string, unknown> = {
        answers: nextAnswers,
        updated_at: new Date().toISOString(),
        ...(hasMetaAttr ? { meta_attribution: input.metaAttribution } : {}),
      };
      const dealUpd = await admin
        .from("crm_deals")
        .update(dealPatch)
        .eq("id", dealId)
        .eq("user_id", ownerId);
      if (dealUpd.error && dealPatch.meta_attribution && isMissingColumnError(dealUpd.error.message, /meta_attribution/i)) {
        delete dealPatch.meta_attribution;
        await admin
          .from("crm_deals")
          .update(dealPatch)
          .eq("id", dealId)
          .eq("user_id", ownerId);
      }
    }
  }

  if (!dealId) return { dealId: null, contactId };

  const tz = booking.timezone || "UTC";
  const hasRealStart = Boolean(booking.startAt && Number.isFinite(Date.parse(booking.startAt)));
  const formattedWhen = hasRealStart ? formatBookingDateTime(booking.startAt, tz, "ru") : "";
  const providerLabel = PROVIDER_LABELS[booking.provider] ?? booking.provider;
  const activityLines = [
    formattedWhen
      ? `Клиент записался на встречу через квиз: ${formattedWhen} (${tz}) · ${providerLabel}`
      : `Клиент подтвердил запись через квиз · ${providerLabel}`,
  ];
  if (booking.meetUrl) activityLines.push(`Google Meet: ${booking.meetUrl}`);
  else if (booking.eventUrl) activityLines.push(`Ссылка: ${booking.eventUrl}`);

  const taskDueIso = hasRealStart
    ? new Date(Date.parse(booking.startAt)).toISOString()
    : new Date(Date.now() + 60 * 60_000).toISOString();
  const taskTitle =
    booking.title?.trim() ||
    `Встреча: ${input.name?.trim() || input.email?.trim() || input.phone?.trim() || input.siteTitle}`;
  const taskDescription = [
    `Источник: квиз «${input.siteTitle}» (${providerLabel})`,
    !hasRealStart ? "Точное время не передано виджетом — проверьте в календаре провайдера." : "",
    booking.meetUrl ? `Google Meet: ${booking.meetUrl}` : "",
    booking.eventUrl ? `Событие: ${booking.eventUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  await Promise.allSettled([
    recordDealActivityCore(admin, {
      userId: ownerId,
      dealId,
      contactId,
      type: "note_text",
      body: activityLines.join("\n"),
      metadata: {
        kind: "calendar_booking",
        provider: booking.provider,
        startAt: booking.startAt,
        endAt: booking.endAt ?? null,
        timezone: tz,
        meetUrl: booking.meetUrl ?? null,
        eventUrl: booking.eventUrl ?? null,
      },
    }),
    createTaskCore(admin, ownerId, {
      dealId,
      contactId,
      type: "meeting",
      title: taskTitle.slice(0, 180),
      description: taskDescription,
      dueAt: taskDueIso,
    }),
  ]);

  return { dealId, contactId };
}
