import assert from "node:assert/strict";

import {
  ANALYTICS_DIRECT_UTM,
  ANALYTICS_MAX_COMPLETION_MS,
  aggregateQuizAnalytics,
  formatDurationRu,
  isLikelyBotUserAgent,
  resolveAnalyticsDateRange,
  shouldTrackQuizEvent,
  type RawSiteEvent,
} from "@/lib/sites/quiz-analytics";
import { blankQuiz } from "@/lib/sites/quiz-schema";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const schema = blankQuiz("Ремонт ванной", "ru");
  const q1 = schema.steps[0]!;
  const q2 = schema.steps[1]!;
  const q3 = schema.steps[2]!;
  const q1OptA = q1.options[0]!;
  const q1OptB = q1.options[1]!;
  const q2OptA = q2.options[0]!;
  const q2OptB = q2.options[1]!;

  // 1. Deduplication by session_id (Back/Next navigation does not inflate counts; latest answer wins)
  {
    const events: RawSiteEvent[] = [
      // Session A bounces back and forth across Q1 -> Q2 -> Q1 -> Q2 -> Contact -> Lead
      { event_type: "start_view", session_id: "s1", device_type: "mobile", utm_source: "meta", utm_campaign: "spring", created_at: "2026-12-20T10:00:00Z" },
      { event_type: "start_view", session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:02Z" },
      { event_type: "quiz_start", session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:05Z" },
      { event_type: "step_view", step_id: q1.id, session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:06Z" },
      { event_type: "step_answer", step_id: q1.id, session_id: "s1", metadata: { optionIds: [q1OptA.id], optionLabels: [q1OptA.label] }, created_at: "2026-12-20T10:00:10Z" },
      { event_type: "step_view", step_id: q2.id, session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:11Z" },
      // User goes back to Q1 and changes answer to optB
      { event_type: "step_view", step_id: q1.id, session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:15Z" },
      { event_type: "step_answer", step_id: q1.id, session_id: "s1", metadata: { optionIds: [q1OptB.id], optionLabels: [q1OptB.label] }, created_at: "2026-12-20T10:00:18Z" },
      { event_type: "step_view", step_id: q2.id, session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:19Z" },
      { event_type: "step_answer", step_id: q2.id, session_id: "s1", metadata: { optionIds: [q2OptA.id], optionLabels: [q2OptA.label] }, created_at: "2026-12-20T10:00:25Z" },
      { event_type: "step_view", step_id: q3.id, session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:26Z" },
      { event_type: "contact_view", step_id: "contact", session_id: "s1", device_type: "mobile", created_at: "2026-12-20T10:00:40Z" },
      { event_type: "lead_submit", step_id: "thank_you", session_id: "s1", device_type: "mobile", metadata: { elapsedMs: 55_000 }, created_at: "2026-12-20T10:00:55Z" },
      { event_type: "lead_submit", step_id: "thank_you", session_id: "s1", device_type: "mobile", metadata: { elapsedMs: 99_000 }, created_at: "2026-12-20T10:01:39Z" },
    ];

    const report = aggregateQuizAnalytics({
      schema,
      events,
      period: "all",
      tz: "UTC",
    });

    assert.equal(report.kpis.visits, 1);
    assert.equal(report.kpis.quizStarts, 1);
    assert.equal(report.kpis.contactViews, 1);
    assert.equal(report.kpis.leads, 1);
    assert.equal(report.kpis.conversionRate, 100);
    assert.equal(report.kpis.avgCompletionMs, 55_000);

    const q1Funnel = report.funnel.find((f) => f.stepId === q1.id);
    assert.equal(q1Funnel?.sessions, 1, "Repeated Back/Next must still count 1 unique session");

    const q1Dist = report.answerDistributions.find((d) => d.stepId === q1.id)!;
    assert.equal(q1Dist.answeredSessions, 1);
    assert.equal(q1Dist.options.find((o) => o.id === q1OptA.id)?.count, 0, "Replaced answer should not double-count");
    assert.equal(q1Dist.options.find((o) => o.id === q1OptB.id)?.count, 1, "Latest answer must win");
    assert.equal(q1Dist.options.find((o) => o.id === q1OptB.id)?.share, 100);

    pass("Deduplicates repeated Back/Next events per session_id and keeps latest answer");
  }

  // 2. Funnel conversion %, dropOffRate, and bottleneck detection
  {
    const mkSession = (
      id: string,
      opts: {
        started?: boolean;
        q1?: boolean;
        q2?: boolean;
        q3?: boolean;
        contact?: boolean;
        lead?: boolean;
        elapsedMs?: number;
        device?: "mobile" | "desktop";
        utm?: string;
      },
    ): RawSiteEvent[] => {
      const out: RawSiteEvent[] = [
        { event_type: "start_view", session_id: id, device_type: opts.device ?? "mobile", utm_source: opts.utm ?? null, created_at: "2026-12-20T12:00:00Z" },
      ];
      if (opts.started) out.push({ event_type: "quiz_start", session_id: id, device_type: opts.device ?? "mobile", created_at: "2026-12-20T12:00:05Z" });
      if (opts.q1) {
        out.push({ event_type: "step_view", step_id: q1.id, session_id: id, device_type: opts.device ?? "mobile", created_at: "2026-12-20T12:00:06Z" });
        out.push({ event_type: "step_answer", step_id: q1.id, session_id: id, metadata: { optionIds: [q1OptA.id], optionLabels: [q1OptA.label] }, created_at: "2026-12-20T12:00:10Z" });
      }
      if (opts.q2) {
        out.push({ event_type: "step_view", step_id: q2.id, session_id: id, device_type: opts.device ?? "mobile", created_at: "2026-12-20T12:00:12Z" });
        out.push({ event_type: "step_answer", step_id: q2.id, session_id: id, metadata: { optionIds: [q2OptB.id], optionLabels: [q2OptB.label] }, created_at: "2026-12-20T12:00:18Z" });
      }
      if (opts.q3) out.push({ event_type: "step_view", step_id: q3.id, session_id: id, device_type: opts.device ?? "mobile", created_at: "2026-12-20T12:00:22Z" });
      if (opts.contact) out.push({ event_type: "contact_view", step_id: "contact", session_id: id, device_type: opts.device ?? "mobile", created_at: "2026-12-20T12:00:35Z" });
      if (opts.lead) out.push({ event_type: "lead_submit", step_id: "thank_you", session_id: id, device_type: opts.device ?? "mobile", metadata: opts.elapsedMs ? { elapsedMs: opts.elapsedMs } : null, created_at: "2026-12-20T12:01:00Z" });
      return out;
    };

    // 10 visits -> 8 start -> 8 Q1 -> 3 Q2 (BIG DROP: 5/8 = 62.5%!) -> 3 Q3 -> 2 contact -> 2 leads
    const events: RawSiteEvent[] = [
      ...mkSession("u1", { device: "mobile", utm: "google" }),
      ...mkSession("u2", { device: "desktop", utm: "google" }),
      ...mkSession("u3", { started: true, q1: true, device: "mobile", utm: "meta" }),
      ...mkSession("u4", { started: true, q1: true, device: "mobile", utm: "meta" }),
      ...mkSession("u5", { started: true, q1: true, device: "mobile", utm: "meta" }),
      ...mkSession("u6", { started: true, q1: true, device: "desktop" }),
      ...mkSession("u7", { started: true, q1: true, device: "desktop" }),
      ...mkSession("u8", { started: true, q1: true, q2: true, q3: true, device: "desktop", utm: "google" }),
      ...mkSession("u9", { started: true, q1: true, q2: true, q3: true, contact: true, lead: true, elapsedMs: 60_000, device: "mobile", utm: "google" }),
      ...mkSession("u10", { started: true, q1: true, q2: true, q3: true, contact: true, lead: true, elapsedMs: ANALYTICS_MAX_COMPLETION_MS + 10_000, device: "desktop", utm: "meta" }),
    ];

    const report = aggregateQuizAnalytics({ schema, events, period: "all", tz: "UTC" });
    assert.equal(report.kpis.visits, 10);
    assert.equal(report.kpis.quizStarts, 8);
    assert.equal(report.kpis.quizStartRate, 80);
    assert.equal(report.kpis.contactViews, 2);
    assert.equal(report.kpis.leads, 2);
    assert.equal(report.kpis.conversionRate, 20);
    // u10 completion time > 30 min must be filtered out, leaving only u9 = 60_000 ms
    assert.equal(report.kpis.avgCompletionMs, 60_000);
    assert.equal(report.kpis.medianCompletionMs, 60_000);

    const q2Row = report.funnel.find((f) => f.stepId === q2.id)!;
    assert.equal(q2Row.sessions, 3);
    assert.equal(q2Row.conversionFromStart, 30);
    assert.equal(q2Row.dropOffCount, 5);
    assert.equal(q2Row.dropOffRate, 62.5);

    assert.ok(report.bottleneck, "Should detect bottleneck");
    assert.equal(report.bottleneck.stepId, q1.id, "Bottleneck should point to Q1 where 5 of 8 dropped before Q2");
    assert.equal(report.bottleneck.dropOffRate, 62.5);
    assert.equal(report.funnel.find((f) => f.stepId === q1.id)?.isBottleneck, true);

    // Device filter
    const mobileOnly = aggregateQuizAnalytics({ schema, events, period: "all", tz: "UTC", device: "mobile" });
    assert.equal(mobileOnly.kpis.visits, 5);
    assert.equal(mobileOnly.kpis.leads, 1);
    assert.equal(mobileOnly.kpis.conversionRate, 20);

    // UTM filter (google vs direct) + availableUtmSources stays populated
    const googleOnly = aggregateQuizAnalytics({ schema, events, period: "all", tz: "UTC", utmSource: "google" });
    assert.equal(googleOnly.kpis.visits, 4);
    assert.equal(googleOnly.kpis.leads, 1);
    assert.deepEqual(googleOnly.availableUtmSources, ["google", "meta"]);

    const directOnly = aggregateQuizAnalytics({ schema, events, period: "all", tz: "UTC", utmSource: ANALYTICS_DIRECT_UTM });
    assert.equal(directOnly.kpis.visits, 2);
    assert.equal(directOnly.kpis.leads, 0);

    pass("Calculates funnel rates, drop-off, bottleneck, device/UTM filters, and completion outlier cutoff");
  }

  // 3. Specific day filter (period=day&date=YYYY-MM-DD) respects IANA timezone boundaries & 24h timeline
  {
    // In Asia/Tbilisi (UTC+4, no DST):
    // 2026-12-20 local day is [2026-12-19T20:00:00Z, 2026-12-20T20:00:00Z)
    const tz = "Asia/Tbilisi";
    const range = resolveAnalyticsDateRange({ period: "day", date: "2026-12-20", tz });
    assert.equal(range.granularity, "hour");
    assert.equal(range.startIso, "2026-12-19T20:00:00.000Z");
    assert.equal(range.endIso, "2026-12-20T20:00:00.000Z");

    const events: RawSiteEvent[] = [
      // 1 minute BEFORE local midnight (belongs to 2026-12-19 in Tbilisi) -> EXCLUDED
      { event_type: "start_view", session_id: "prev-day", created_at: "2026-12-19T19:59:00Z" },
      // 1 minute AFTER local midnight (00:01 local on 2026-12-20) -> INCLUDED at hour 00
      { event_type: "start_view", session_id: "day-start", created_at: "2026-12-19T20:01:00Z" },
      // 23:30 local on 2026-12-20 -> INCLUDED at hour 23
      { event_type: "start_view", session_id: "day-end", created_at: "2026-12-20T19:30:00Z" },
      { event_type: "lead_submit", session_id: "day-end", created_at: "2026-12-20T19:32:00Z" },
      // Exactly next midnight (00:00 local on 2026-12-21) -> EXCLUDED
      { event_type: "start_view", session_id: "next-day", created_at: "2026-12-20T20:00:00Z" },
    ];

    const report = aggregateQuizAnalytics({
      schema,
      events,
      period: "day",
      date: "2026-12-20",
      tz,
    });

    assert.equal(report.kpis.visits, 2);
    assert.equal(report.kpis.leads, 1);
    assert.equal(report.timeline.length, 24);
    assert.equal(report.timeline[0]?.visits, 1, "Hour 00 should contain day-start");
    assert.equal(report.timeline[23]?.visits, 1, "Hour 23 should contain day-end");
    assert.equal(report.timeline[23]?.leads, 1, "Hour 23 should contain day-end lead");

    pass("Specific day filter respects timezone midnight boundaries and builds 24-hour timeline");
  }

  // 4. Bot and preview exclusion + duration formatter
  {
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, search: "", userAgent: "Mozilla/5.0" }), true);
    assert.equal(shouldTrackQuizEvent({ live: false, editable: false, forced: false }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: true, forced: false }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: true }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, search: "?preview=1" }), false);
    assert.equal(isLikelyBotUserAgent("Googlebot/2.1 (+http://www.google.com/bot.html)"), true);
    assert.equal(isLikelyBotUserAgent("HeadlessChrome/120.0"), true);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, userAgent: "TelegramBot (like TwitterBot)" }), false);

    assert.equal(formatDurationRu(null), "—");
    assert.equal(formatDurationRu(45_000), "45 сек");
    assert.equal(formatDurationRu(60_000), "1 мин");
    assert.equal(formatDurationRu(75_000), "1 мин 15 сек");

    pass("Excludes preview mode, ?preview=1, editor mode, and bot traffic; formats durations cleanly");
  }

  console.log(`\nALL ${passed} QUIZ ANALYTICS TESTS PASSED`);
}

runTests();
