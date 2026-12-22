import assert from "node:assert/strict";

import {
  ANALYTICS_DIRECT_UTM,
  ANALYTICS_MAX_COMPLETION_MS,
  aggregateQuizAnalytics,
  formatDurationRu,
  isLikelyBotUserAgent,
  isPrefetchRequest,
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

    // No duplicate quiz_start row in the funnel
    assert.equal(report.funnel.some((f) => f.kind === "quiz_start"), false);
    assert.deepEqual(
      report.funnel.map((f) => f.kind),
      ["start", "question", "question", "question", "contact", "lead_submit"],
    );

    const q1Funnel = report.funnel.find((f) => f.stepId === q1.id);
    assert.equal(q1Funnel?.sessions, 1, "Repeated Back/Next must still count 1 unique session");
    assert.equal(q1Funnel?.questionNumber, 1);

    const q1Dist = report.answerDistributions.find((d) => d.stepId === q1.id)!;
    assert.equal(q1Dist.answeredSessions, 1);
    assert.equal(q1Dist.options.find((o) => o.id === q1OptA.id)?.count, 0, "Replaced answer should not double-count");
    assert.equal(q1Dist.options.find((o) => o.id === q1OptB.id)?.count, 1, "Latest answer must win");
    assert.equal(q1Dist.options.find((o) => o.id === q1OptB.id)?.share, 100);

    pass("Deduplicates repeated Back/Next events per session_id and omits duplicate quiz_start funnel row");
  }

  // 2. dropOffCount, dropOffRate, and bottleneck are strictly aligned to the SAME step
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

    // 10 visits -> 8 Q1 (drop on Start: -20%, 2) -> 3 Q2 (drop on Q1: -62.5%, 5!) -> 3 Q3 (0%) -> 2 contact (drop on Q3: -33.3%, 1) -> 2 leads (0%)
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
    assert.equal(report.kpis.avgCompletionMs, 60_000);
    assert.equal(report.kpis.medianCompletionMs, 60_000);

    const startRow = report.funnel.find((f) => f.kind === "start")!;
    assert.equal(startRow.dropOffCount, 2);
    assert.equal(startRow.dropOffRate, 20);

    const q1Row = report.funnel.find((f) => f.stepId === q1.id)!;
    assert.equal(q1Row.sessions, 8);
    assert.equal(q1Row.dropOffCount, 5);
    assert.equal(q1Row.dropOffRate, 62.5);
    assert.equal(q1Row.isBottleneck, true);

    const q2Row = report.funnel.find((f) => f.stepId === q2.id)!;
    assert.equal(q2Row.sessions, 3);
    assert.equal(q2Row.dropOffCount, 0);
    assert.equal(q2Row.dropOffRate, 0);
    assert.equal(q2Row.isBottleneck, false);

    const leadRow = report.funnel.find((f) => f.kind === "lead_submit")!;
    assert.equal(leadRow.dropOffCount, 0);
    assert.equal(leadRow.dropOffRate, 0);

    assert.ok(report.bottleneck, "Should detect bottleneck");
    assert.equal(report.bottleneck.stepId, q1.id);
    assert.equal(report.bottleneck.dropOffCount, q1Row.dropOffCount);
    assert.equal(report.bottleneck.dropOffRate, q1Row.dropOffRate);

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

    pass("Aligns dropOffCount, dropOffRate, and bottleneck on the exact same funnel step row");
  }

  // 3. Funnel with preloader enabled distinguishes Q3 drop-off vs Preloader drop-off vs Contact drop-off + server lead_submit
  {
    const schemaWithPreloader = {
      ...schema,
      calculatingScreen: { enabled: true, title: "Считаем…", steps: ["Анализ", "Итог"], durationMs: 2500 as const },
    };

    const events: RawSiteEvent[] = [
      // p1: reached Q3 and left before answering
      { event_type: "start_view", session_id: "p1", created_at: "2026-12-22T09:00:00Z" },
      { event_type: "step_view", step_id: q1.id, session_id: "p1", created_at: "2026-12-22T09:00:02Z" },
      { event_type: "step_view", step_id: q2.id, session_id: "p1", created_at: "2026-12-22T09:00:05Z" },
      { event_type: "step_view", step_id: q3.id, session_id: "p1", created_at: "2026-12-22T09:00:08Z" },

      // p2, p3: answered Q3, entered preloader, closed tab during 2.5s calculating screen
      ...["p2", "p3"].flatMap((sid) => [
        { event_type: "start_view", session_id: sid, created_at: "2026-12-22T09:01:00Z" },
        { event_type: "step_view", step_id: q1.id, session_id: sid, created_at: "2026-12-22T09:01:02Z" },
        { event_type: "step_view", step_id: q2.id, session_id: sid, created_at: "2026-12-22T09:01:05Z" },
        { event_type: "step_view", step_id: q3.id, session_id: sid, created_at: "2026-12-22T09:01:08Z" },
        { event_type: "step_answer", step_id: q3.id, session_id: sid, created_at: "2026-12-22T09:01:12Z" },
        { event_type: "preloader_view", step_id: "preloader", session_id: sid, created_at: "2026-12-22T09:01:12Z" },
      ]),

      // p4: reached contact and left
      { event_type: "start_view", session_id: "p4", created_at: "2026-12-22T09:02:00Z" },
      { event_type: "step_view", step_id: q1.id, session_id: "p4", created_at: "2026-12-22T09:02:02Z" },
      { event_type: "step_view", step_id: q2.id, session_id: "p4", created_at: "2026-12-22T09:02:05Z" },
      { event_type: "step_view", step_id: q3.id, session_id: "p4", created_at: "2026-12-22T09:02:08Z" },
      { event_type: "preloader_view", step_id: "preloader", session_id: "p4", created_at: "2026-12-22T09:02:12Z" },
      { event_type: "contact_view", step_id: "contact", session_id: "p4", created_at: "2026-12-22T09:02:15Z" },

      // p5: completed and submitted server-side lead_submit (even if contact_view was blocked by adblock)
      { event_type: "start_view", session_id: "p5", created_at: "2026-12-22T09:03:00Z" },
      { event_type: "step_view", step_id: q1.id, session_id: "p5", created_at: "2026-12-22T09:03:02Z" },
      { event_type: "step_view", step_id: q2.id, session_id: "p5", created_at: "2026-12-22T09:03:05Z" },
      { event_type: "step_view", step_id: q3.id, session_id: "p5", created_at: "2026-12-22T09:03:08Z" },
      { event_type: "lead_submit", step_id: "thank_you", session_id: "p5", metadata: { elapsedMs: 42_000 }, created_at: "2026-12-22T09:03:42Z" },
    ];

    const report = aggregateQuizAnalytics({ schema: schemaWithPreloader, events, period: "all", tz: "UTC" });
    assert.deepEqual(
      report.funnel.map((f) => f.kind),
      ["start", "question", "question", "question", "preloader", "contact", "lead_submit"],
    );
    const q3Row = report.funnel.find((f) => f.stepId === q3.id)!;
    const preloaderRow = report.funnel.find((f) => f.kind === "preloader")!;
    const contactRow = report.funnel.find((f) => f.kind === "contact")!;
    const leadRow = report.funnel.find((f) => f.kind === "lead_submit")!;

    assert.equal(q3Row.sessions, 5);
    assert.equal(q3Row.dropOffCount, 1);
    assert.equal(q3Row.dropOffRate, 20);

    assert.equal(preloaderRow.sessions, 4);
    assert.equal(preloaderRow.dropOffCount, 2);
    assert.equal(preloaderRow.dropOffRate, 50);

    assert.equal(contactRow.sessions, 2);
    assert.equal(contactRow.dropOffCount, 1);
    assert.equal(contactRow.dropOffRate, 50);

    assert.equal(leadRow.sessions, 1);
    assert.equal(report.kpis.leads, 1);
    assert.equal(report.kpis.avgCompletionMs, 42_000);

    // Bottleneck is on preloader (50%, 2 lost) beating contact (50%, 1 lost) by tie-break dropOffCount
    assert.equal(report.bottleneck?.stepKey, "preloader");
    assert.equal(preloaderRow.isBottleneck, true);

    pass("Preloader row isolates calculating-screen drop-offs and preserves server-side lead_submit parity");
  }

  // 4. Specific day filter (period=day&date=YYYY-MM-DD) respects IANA timezone boundaries & 24h timeline
  {
    const tz = "Asia/Tbilisi";
    const range = resolveAnalyticsDateRange({ period: "day", date: "2026-12-20", tz });
    assert.equal(range.granularity, "hour");
    assert.equal(range.startIso, "2026-12-19T20:00:00.000Z");
    assert.equal(range.endIso, "2026-12-20T20:00:00.000Z");

    const events: RawSiteEvent[] = [
      { event_type: "start_view", session_id: "prev-day", created_at: "2026-12-19T19:59:00Z" },
      { event_type: "start_view", session_id: "day-start", created_at: "2026-12-19T20:01:00Z" },
      { event_type: "start_view", session_id: "day-end", created_at: "2026-12-20T19:30:00Z" },
      { event_type: "lead_submit", session_id: "day-end", created_at: "2026-12-20T19:32:00Z" },
      { event_type: "start_view", session_id: "next-day", created_at: "2026-12-20T20:00:00Z" },
    ];

    const report = aggregateQuizAnalytics({ schema, events, period: "day", date: "2026-12-20", tz });
    assert.equal(report.kpis.visits, 2);
    assert.equal(report.kpis.leads, 1);
    assert.equal(report.timeline.length, 24);
    assert.equal(report.timeline[0]?.visits, 1);
    assert.equal(report.timeline[23]?.visits, 1);
    assert.equal(report.timeline[23]?.leads, 1);

    pass("Specific day filter respects timezone midnight boundaries and builds 24-hour timeline");
  }

  // 5. Bot, link-preview crawler, prefetch, iframe, and preview exclusions + real browser acceptance
  {
    const botUAs = [
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Facebot/1.0",
      "WhatsApp/2.23.20.0 A",
      "TelegramBot (like TwitterBot)",
      "Slackbot-LinkExpanding 1.0",
      "Discordbot/2.0",
      "Twitterbot/1.0",
      "Googlebot/2.1 (+http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "Mozilla/5.0 HeadlessChrome/120.0",
      "Chrome-Lighthouse",
    ];
    for (const ua of botUAs) {
      assert.equal(isLikelyBotUserAgent(ua), true, `Expected bot UA to be rejected: ${ua}`);
      assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, userAgent: ua }), false);
    }

    const humanUAs = [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 310.0.0.15.109",
    ];
    for (const ua of humanUAs) {
      assert.equal(isLikelyBotUserAgent(ua), false, `Expected real browser UA to be accepted: ${ua}`);
      assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, userAgent: ua }), true);
    }

    assert.equal(isPrefetchRequest({ purpose: "prefetch" }), true);
    assert.equal(isPrefetchRequest({ secPurpose: "prefetch;prerender" }), true);
    assert.equal(isPrefetchRequest({ nextRouterPrefetch: "1" }), true);
    assert.equal(isPrefetchRequest({ purpose: null, secPurpose: null }), false);

    assert.equal(shouldTrackQuizEvent({ live: false, editable: false, forced: false }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: true, forced: false }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: true }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, embedded: true }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, inIframe: true }), false);
    assert.equal(shouldTrackQuizEvent({ live: true, editable: false, forced: false, search: "?preview=1" }), false);

    assert.equal(formatDurationRu(null), "—");
    assert.equal(formatDurationRu(45_000), "45 сек");
    assert.equal(formatDurationRu(60_000), "1 мин");
    assert.equal(formatDurationRu(75_000), "1 мин 15 сек");

    pass("Blocks bots, link-preview crawlers, prefetch, iframe, and preview mode while accepting real browsers");
  }

  console.log(`\nALL ${passed} QUIZ ANALYTICS TESTS PASSED`);
}

runTests();
