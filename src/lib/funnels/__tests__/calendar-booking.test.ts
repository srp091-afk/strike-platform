import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildBookingIcs,
  buildEmbedUrl,
  computeAvailableSlots,
  defaultCalendarBookingConfig,
  getDefaultDisplayMode,
  isTrustedBookingMessageOrigin,
  normalizeCalendarBookingConfig,
  parseExternalBookingPostMessage,
  renderBookingEventTitle,
  validateBookingEmbedUrl,
} from "@/lib/funnels/calendar-booking";

test("getDefaultDisplayMode returns smart default per provider", () => {
  assert.equal(getDefaultDisplayMode("google_native"), "inline");
  assert.equal(getDefaultDisplayMode("calendly"), "after_contact");
  assert.equal(getDefaultDisplayMode("cal_com"), "after_contact");
  assert.equal(getDefaultDisplayMode("google_embed"), "after_contact");
});

test("validateBookingEmbedUrl allows official domains and blocks unsafe or spoofed URLs", () => {
  assert.deepEqual(
    validateBookingEmbedUrl("calendly", "https://calendly.com/acme/intro"),
    { ok: true, url: "https://calendly.com/acme/intro" },
  );
  assert.equal(validateBookingEmbedUrl("cal_com", "https://app.cal.com/acme/30min").ok, true);
  assert.equal(validateBookingEmbedUrl("cal_com", "https://cal.com/acme/15min").ok, true);
  assert.equal(
    validateBookingEmbedUrl("google_embed", "https://calendar.google.com/calendar/appointments/schedules/abc").ok,
    true,
  );
  assert.equal(validateBookingEmbedUrl("google_embed", "https://calendar.app.google/xyz123").ok, true);

  // Blocked protocols / hosts / spoofing
  assert.equal(validateBookingEmbedUrl("calendly", "javascript:alert(1)").ok, false);
  assert.equal(validateBookingEmbedUrl("calendly", "http://calendly.com/acme/15min").ok, false);
  assert.equal(validateBookingEmbedUrl("calendly", "data:text/html,hi").ok, false);
  assert.equal(validateBookingEmbedUrl("calendly", "https://evilcalendly.com/acme").ok, false);
  assert.equal(validateBookingEmbedUrl("calendly", "https://calendly.com.evil.io/acme").ok, false);
  assert.equal(validateBookingEmbedUrl("cal_com", "https://calendly.com/acme").ok, false);
  assert.equal(validateBookingEmbedUrl("google_embed", "https://evil.com/calendar").ok, false);
  assert.equal(validateBookingEmbedUrl("calendly", "").ok, false);
  assert.equal(validateBookingEmbedUrl("google_native", "https://calendar.google.com/x").ok, false);
});

test("buildEmbedUrl builds prefill and theme params for Calendly, Cal.com, and Google Schedule", () => {
  const calendly = buildEmbedUrl(
    {
      ...defaultCalendarBookingConfig("calendly"),
      embedUrl: "https://calendly.com/acme/discovery",
    },
    {
      name: "Anna",
      email: "anna@example.com",
      phone: "+421900111222",
      backgroundColor: "#0B0B0E",
      textColor: "#F4F4F5",
      accentColor: "#CF0234",
    },
  );
  assert.ok(calendly);
  const cUrl = new URL(calendly);
  assert.equal(cUrl.searchParams.get("hide_gdpr_banner"), "1");
  assert.equal(cUrl.searchParams.get("hide_event_type_details"), "1");
  assert.equal(cUrl.searchParams.get("name"), "Anna");
  assert.equal(cUrl.searchParams.get("email"), "anna@example.com");
  assert.equal(cUrl.searchParams.get("a1"), "+421900111222");
  assert.equal(cUrl.searchParams.get("background_color"), "0b0b0e");
  assert.equal(cUrl.searchParams.get("text_color"), "f4f4f5");
  assert.equal(cUrl.searchParams.get("primary_color"), "cf0234");

  const calCom = buildEmbedUrl(
    {
      ...defaultCalendarBookingConfig("cal_com"),
      embedUrl: "https://cal.com/acme/15min",
    },
    { name: "Petr", email: "petr@example.com", theme: "dark", notes: "Quiz context" },
  );
  assert.ok(calCom);
  const calUrl = new URL(calCom);
  assert.equal(calUrl.searchParams.get("embed"), "true");
  assert.equal(calUrl.searchParams.get("theme"), "dark");
  assert.equal(calUrl.searchParams.get("name"), "Petr");
  assert.equal(calUrl.searchParams.get("email"), "petr@example.com");
  assert.equal(calUrl.searchParams.get("notes"), "Quiz context");

  const googleEmbed = buildEmbedUrl({
    ...defaultCalendarBookingConfig("google_embed"),
    embedUrl: "https://calendar.google.com/calendar/appointments/schedules/test",
  });
  assert.ok(googleEmbed);
  assert.equal(new URL(googleEmbed).searchParams.get("gv"), "true");
});

test("parseExternalBookingPostMessage and origin trust guard handle Calendly and Cal.com", () => {
  assert.equal(isTrustedBookingMessageOrigin("calendly", "https://calendly.com"), true);
  assert.equal(isTrustedBookingMessageOrigin("calendly", "https://evil.com"), false);
  assert.equal(isTrustedBookingMessageOrigin("cal_com", "https://app.cal.com"), true);
  assert.equal(isTrustedBookingMessageOrigin("cal_com", "http://cal.com"), false);

  const calendlyEvt = parseExternalBookingPostMessage("calendly", {
    event: "calendly.event_scheduled",
    payload: {
      event: { start_time: "2026-12-28T13:00:00Z", end_time: "2026-12-28T13:30:00Z", uri: "https://calendly.com/events/1" },
      invitee: { name: "Ivan", email: "ivan@test.io" },
    },
  });
  assert.deepEqual(calendlyEvt, {
    startAt: "2026-12-28T13:00:00.000Z",
    endAt: "2026-12-28T13:30:00.000Z",
    inviteeName: "Ivan",
    inviteeEmail: "ivan@test.io",
    eventUrl: "https://calendly.com/events/1",
  });

  const calEvt = parseExternalBookingPostMessage("cal_com", {
    type: "bookingSuccessfulV2",
    data: {
      booking: {
        startTime: "2026-12-29T09:00:00Z",
        endTime: "2026-12-29T09:30:00Z",
        videoCallUrl: "https://meet.google.com/abc-defg-hij",
      },
    },
  });
  assert.equal(calEvt?.startAt, "2026-12-29T09:00:00.000Z");
  assert.equal(calEvt?.meetUrl, "https://meet.google.com/abc-defg-hij");

  assert.equal(parseExternalBookingPostMessage("calendly", { event: "calendly.event_type_viewed" }), null);
});

test("computeAvailableSlots respects working days, hours, timezone, buffer, and minLeadMinutes", () => {
  // Friday 2026-12-25 08:30 UTC => 09:30 in Europe/Bratislava (UTC+1)
  const now = new Date("2026-12-25T08:30:00.000Z");
  const slots = computeAvailableSlots({
    workingHours: {
      timezone: "Europe/Bratislava",
      days: [1, 5], // Mon & Fri only (skips Sat/Sun Dec 26-27)
      start: "10:00",
      end: "12:00",
    },
    busyIntervals: [
      // Friday 11:00–11:30 CET = 10:00–10:30 UTC
      { start: "2026-12-25T10:00:00.000Z", end: "2026-12-25T10:30:00.000Z" },
    ],
    durationMinutes: 30,
    bufferMinutes: 15,
    slotStepMinutes: 30,
    daysAhead: 4, // covers Fri 25, Sat 26, Sun 27, Mon 28, Tue 29
    minLeadMinutes: 60, // Fri earliest allowed = 09:30 UTC (10:30 CET)
    now,
  });

  // Fri 10:30 CET overlaps buffer before 11:00 busy, Fri 11:00 overlaps busy, Fri 11:30 overlaps buffer after 11:30 -> 0 slots on Friday!
  const fridaySlots = slots.filter((s) => s.ownerDate === "2026-12-25");
  assert.equal(fridaySlots.length, 0);

  // Sat & Sun skipped
  assert.equal(slots.filter((s) => s.ownerDate === "2026-12-26").length, 0);
  assert.equal(slots.filter((s) => s.ownerDate === "2026-12-27").length, 0);

  // Monday 2026-12-28: 10:00, 10:30, 11:00, 11:30 CET = 09:00, 09:30, 10:00, 10:30 UTC
  const mondaySlots = slots.filter((s) => s.ownerDate === "2026-12-28");
  assert.deepEqual(
    mondaySlots.map((s) => s.startIso),
    [
      "2026-12-28T09:00:00.000Z",
      "2026-12-28T09:30:00.000Z",
      "2026-12-28T10:00:00.000Z",
      "2026-12-28T10:30:00.000Z",
    ],
  );
});

test("buildBookingIcs outputs RFC 5545 calendar invite with CRLF and escaped text", () => {
  const ics = buildBookingIcs({
    uid: "test-1@strike",
    title: "Call, Demo; Team",
    description: "Line 1\nLine 2",
    location: "https://meet.google.com/abc",
    startIso: "2026-12-28T10:00:00.000Z",
    endIso: "2026-12-28T10:30:00.000Z",
    now: new Date("2026-12-24T12:00:00.000Z"),
  });
  assert.ok(ics.includes("\r\n"));
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.includes("DTSTART:20261228T100000Z\r\n"));
  assert.ok(ics.includes("DTEND:20261228T103000Z\r\n"));
  assert.ok(ics.includes("SUMMARY:Call\\, Demo\\; Team\r\n"));
  assert.ok(ics.includes("DESCRIPTION:Line 1\\nLine 2\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
});

test("normalizeCalendarBookingConfig preserves backwards compatibility and clamps invalid numbers", () => {
  assert.equal(normalizeCalendarBookingConfig(undefined), undefined);
  assert.equal(normalizeCalendarBookingConfig(null), undefined);

  const parsed = normalizeCalendarBookingConfig({
    enabled: true,
    provider: "calendly",
    durationMinutes: 999,
    daysAhead: -5,
    bufferMinutes: 500,
    workingHours: { timezone: "Invalid/Zone", days: [0, 2, 5, 9], start: "19:00", end: "08:00" },
  });
  assert.ok(parsed);
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.provider, "calendly");
  assert.equal(parsed.displayMode, "after_contact");
  assert.equal(parsed.durationMinutes, 240);
  assert.equal(parsed.daysAhead, 1);
  assert.equal(parsed.bufferMinutes, 120);
  assert.deepEqual(parsed.workingHours, {
    timezone: "Europe/Moscow",
    days: [2, 5],
    start: "09:00",
    end: "18:00",
  });

  assert.equal(renderBookingEventTitle("Диагностика: {{name}} ({{site}})", { name: "Олег", siteTitle: "Квиз" }), "Диагностика: Олег (Квиз)");
});
