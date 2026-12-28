import assert from "node:assert/strict";

import {
  buildThankYouUrl,
  clearStaleThankYouParam,
  stripThankYouParam,
  trackLeadConversion,
  trackScheduleConversion,
  type ConversionTrackingDocument,
  type ConversionTrackingWindow,
} from "@/lib/sites/conversion-tracking";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. buildThankYouUrl
  {
    assert.equal(
      buildThankYouUrl("https://ubclub.strikeplatform.io/"),
      "https://ubclub.strikeplatform.io/?thank-you=1",
    );
    assert.equal(
      buildThankYouUrl("https://ubclub.strikeplatform.io/?utm_source=fb&utm_medium=cpc&fbclid=IwAR123#offer"),
      "https://ubclub.strikeplatform.io/?utm_source=fb&utm_medium=cpc&fbclid=IwAR123&thank-you=1#offer",
    );
    assert.equal(
      buildThankYouUrl("https://custom-domain.com/quiz?gclid=abc&thank-you=1#done"),
      "https://custom-domain.com/quiz?gclid=abc&thank-you=1#done",
    );
    // Overwrites stale value without duplicating key
    assert.equal(
      buildThankYouUrl("https://example.com/?thank-you=0&utm_campaign=spring"),
      "https://example.com/?thank-you=1&utm_campaign=spring",
    );
    // Invalid URL returned untouched
    assert.equal(buildThankYouUrl("not-a-valid-url"), "not-a-valid-url");
    pass("buildThankYouUrl adds ?thank-you=1 idempotently while preserving UTM, click IDs, and #hash");
  }

  // 2. stripThankYouParam & clearStaleThankYouParam
  {
    assert.deepEqual(
      stripThankYouParam("https://ubclub.strikeplatform.io/?utm_source=fb&fbclid=abc"),
      { changed: false, url: "https://ubclub.strikeplatform.io/?utm_source=fb&fbclid=abc" },
    );
    assert.deepEqual(
      stripThankYouParam("https://ubclub.strikeplatform.io/?utm_source=fb&thank-you=1&utm_campaign=test#top"),
      { changed: true, url: "https://ubclub.strikeplatform.io/?utm_source=fb&utm_campaign=test#top" },
    );
    assert.deepEqual(stripThankYouParam("not-a-url"), { changed: false, url: "not-a-url" });

    const calls: string[] = [];
    const win: ConversionTrackingWindow = {
      location: { href: "https://example.com/?utm_source=ig&thank-you=1" },
      history: {
        replaceState: (_data, _unused, url) => {
          calls.push(String(url));
          if (win.location) win.location.href = String(url);
        },
      },
    };
    assert.equal(clearStaleThankYouParam(win), true);
    assert.deepEqual(calls, ["https://example.com/?utm_source=ig"]);
    assert.equal(clearStaleThankYouParam(win), false);
    assert.equal(calls.length, 1);

    // Swallows replaceState errors gracefully
    const throwingWin: ConversionTrackingWindow = {
      location: { href: "https://example.com/?thank-you=1" },
      history: {
        replaceState: () => {
          throw new Error("SecurityError");
        },
      },
    };
    assert.equal(clearStaleThankYouParam(throwingWin), false);
    pass("stripThankYouParam and clearStaleThankYouParam remove only thank-you safely");
  }

  // 3. trackLeadConversion exact call order & full tracker suite
  {
    const events: Array<{ source: string; args: unknown[]; hrefAtCall: string }> = [];
    const win: ConversionTrackingWindow = {
      location: { href: "https://ubclub.strikeplatform.io/?utm_source=fb&fbclid=XYZ#lead" },
      history: {
        replaceState: (_data, _unused, url) => {
          events.push({ source: "replaceState", args: [url], hrefAtCall: win.location!.href });
          win.location!.href = String(url);
        },
      },
      fbq: (...args) => {
        events.push({ source: "fbq", args, hrefAtCall: win.location!.href });
      },
      gtag: (...args) => {
        events.push({ source: "gtag", args, hrefAtCall: win.location!.href });
      },
      ym: (...args) => {
        events.push({ source: "ym", args, hrefAtCall: win.location!.href });
      },
      dataLayer: [],
    };
    const doc: ConversionTrackingDocument = {
      querySelector: (selector) =>
        selector === "script[data-metrika]" ? { getAttribute: () => "98765432" } : null,
    };

    const result = trackLeadConversion({ siteTitle: "UB Club Quiz", win, doc });
    const expectedUrl = "https://ubclub.strikeplatform.io/?utm_source=fb&fbclid=XYZ&thank-you=1#lead";
    assert.equal(result.thankYouUrl, expectedUrl);

    assert.equal(events[0]?.source, "replaceState");
    assert.deepEqual(events[0]?.args, [expectedUrl]);

    assert.equal(events[1]?.source, "fbq");
    assert.deepEqual(events[1]?.args, ["track", "PageView"]);
    assert.equal(events[1]?.hrefAtCall, expectedUrl);

    assert.equal(events[2]?.source, "fbq");
    assert.deepEqual(events[2]?.args, ["track", "Lead", { content_name: "UB Club Quiz" }]);
    assert.equal(events[2]?.hrefAtCall, expectedUrl);

    // Exactly one Lead event sent
    const fbqLeads = events.filter((e) => e.source === "fbq" && e.args[1] === "Lead");
    assert.equal(fbqLeads.length, 1);

    assert.equal(events[3]?.source, "gtag");
    assert.deepEqual(events[3]?.args, [
      "event",
      "page_view",
      { page_location: expectedUrl, page_title: "UB Club Quiz" },
    ]);
    assert.equal(events[4]?.source, "gtag");
    assert.deepEqual(events[4]?.args, [
      "event",
      "generate_lead",
      { page_location: expectedUrl, content_name: "UB Club Quiz" },
    ]);

    assert.equal(events[5]?.source, "ym");
    assert.deepEqual(events[5]?.args, [98765432, "hit", expectedUrl]);
    assert.equal(events[6]?.source, "ym");
    assert.deepEqual(events[6]?.args, [98765432, "reachGoal", "quiz_lead"]);

    assert.deepEqual(win.dataLayer, [
      { event: "strike_lead", page_location: expectedUrl, site_title: "UB Club Quiz" },
    ]);
    pass("trackLeadConversion updates URL first and fires PageView/Lead/GA4/YM/dataLayer once in order");
  }

  // 4. Manual Meta Pixel-only setup without siteTitle
  {
    const fbqCalls: unknown[][] = [];
    const win: ConversionTrackingWindow = {
      location: { href: "https://manual.example.com/" },
      history: {
        replaceState: (_d, _u, url) => {
          win.location!.href = String(url);
        },
      },
      fbq: (...args) => {
        fbqCalls.push(args);
      },
    };
    trackLeadConversion({ siteTitle: "   ", win, doc: {} });
    assert.deepEqual(fbqCalls, [
      ["track", "PageView"],
      ["track", "Lead"],
    ]);
    pass("trackLeadConversion supports manual Meta Pixel-only setup with bare Lead call when siteTitle is empty");
  }

  // 5. Resilience to AdBlock / throwing replaceState & fbq
  {
    let gtagCalled = false;
    let dataLayerPushed = false;
    const mockDataLayer: unknown[] = [];
    mockDataLayer.push = () => {
      dataLayerPushed = true;
      return 1;
    };
    const win: ConversionTrackingWindow = {
      location: { href: "https://blocked.example.com/?utm_source=meta" },
      history: {
        replaceState: () => {
          throw new Error("Blocked history");
        },
      },
      fbq: () => {
        throw new Error("AdBlock error");
      },
      gtag: () => {
        gtagCalled = true;
      },
      dataLayer: mockDataLayer,
    };
    const res = trackLeadConversion({ siteTitle: "Safe Quiz", win, doc: {} });
    assert.equal(res.thankYouUrl, "https://blocked.example.com/?utm_source=meta&thank-you=1");
    assert.equal(gtagCalled, true);
    assert.equal(dataLayerPushed, true);
    pass("trackLeadConversion isolates exceptions so blocked pixels never break the Thank-You screen");
  }

  // 6. eventID deduplication for Lead and Schedule
  {
    const fbqCalls: unknown[][] = [];
    const win: ConversionTrackingWindow = {
      location: { href: "https://dedupe.example.com/" },
      history: {
        replaceState: (_d, _u, url) => {
          win.location!.href = String(url);
        },
      },
      fbq: (...args) => {
        fbqCalls.push(args);
      },
    };
    trackLeadConversion({ siteTitle: "Dedupe Quiz", eventId: "lead-uuid-123", win, doc: {} });
    trackScheduleConversion({ siteTitle: "Dedupe Quiz", eventId: "sched-uuid-456", win });
    assert.deepEqual(fbqCalls, [
      ["track", "PageView"],
      ["track", "Lead", { content_name: "Dedupe Quiz" }, { eventID: "lead-uuid-123" }],
      ["track", "Schedule", { content_name: "Dedupe Quiz" }, { eventID: "sched-uuid-456" }],
    ]);
    pass("trackLeadConversion and trackScheduleConversion pass { eventID } for CAPI deduplication");
  }

  console.log(`\nALL ${passed} CONVERSION TRACKING TESTS PASSED`);
}

runTests();
