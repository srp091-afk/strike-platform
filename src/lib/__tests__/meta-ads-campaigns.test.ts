import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildLeadgenFormPayload,
  buildMetaTargetingSpec,
  buildUtmDestinationUrl,
  formatMinorCurrency,
  fromMinorCurrencyUnits,
  isEuLocation,
  parseCampaignInsights,
  toMinorCurrencyUnits,
} from "@/lib/meta/ads-utils";

test("isEuLocation accurately detects EU vs non-EU targeting locations", () => {
  assert.equal(isEuLocation([{ key: "SK", name: "Slovakia", type: "country" }]), true);
  assert.equal(
    isEuLocation([{ key: "123", name: "Berlin", type: "city", country_code: "DE", radius: 25 }]),
    true,
  );
  assert.equal(isEuLocation([{ key: "US", name: "United States", type: "country" }]), false);
  assert.equal(
    isEuLocation([{ key: "456", name: "Tbilisi", type: "city", country_code: "GE", radius: 25 }]),
    false,
  );
  assert.equal(isEuLocation([]), false);
});

test("toMinorCurrencyUnits, fromMinorCurrencyUnits, and formatMinorCurrency handle 2-decimal and zero-decimal currencies", () => {
  assert.equal(toMinorCurrencyUnits(15, "USD"), 1500);
  assert.equal(toMinorCurrencyUnits(19.95, "EUR"), 1995);
  assert.equal(toMinorCurrencyUnits(2500, "JPY"), 2500);
  assert.equal(toMinorCurrencyUnits(10000, "KRW"), 10000);

  assert.equal(fromMinorCurrencyUnits(1500, "USD"), 15);
  assert.equal(fromMinorCurrencyUnits(1995, "EUR"), 19.95);
  assert.equal(fromMinorCurrencyUnits(2500, "JPY"), 2500);

  assert.ok(formatMinorCurrency(1500, "USD", "en-US").includes("15"));
  assert.ok(formatMinorCurrency(2500, "JPY", "en-US").includes("2,500"));
});

test("buildUtmDestinationUrl appends UTM params without losing existing query parameters", () => {
  const clean = buildUtmDestinationUrl("https://example.com/quiz", "Spring Launch SK");
  const parsedClean = new URL(clean);
  assert.equal(parsedClean.searchParams.get("utm_source"), "meta");
  assert.equal(parsedClean.searchParams.get("utm_medium"), "paid");
  assert.equal(parsedClean.searchParams.get("utm_campaign"), "spring-launch-sk");

  const withQuery = buildUtmDestinationUrl(
    "https://example.com/quiz?ref=partner&utm_source=old#top",
    "Summer Promo",
  );
  const parsedQuery = new URL(withQuery);
  assert.equal(parsedQuery.searchParams.get("ref"), "partner");
  assert.equal(parsedQuery.searchParams.get("utm_source"), "meta");
  assert.equal(parsedQuery.searchParams.get("utm_medium"), "paid");
  assert.equal(parsedQuery.searchParams.get("utm_campaign"), "summer-promo");
  assert.equal(parsedQuery.hash, "#top");
});

test("buildLeadgenFormPayload uses Meta v21.0 PHONE enum, privacy_policy, and required follow_up_action_url", () => {
  const payload = buildLeadgenFormPayload({
    name: "Bathrooms Form",
    privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
    followUpActionUrl: "https://example.com/thanks",
    leadFormConfig: {
      headline: "Free Estimate",
      introBullets: ["Fixed price", "14 days"],
      questions: [{ label: "When to start?", options: ["This week", "Next month"] }],
      thankYouTitle: "Done!",
      thankYouBody: "We will call soon.",
    },
  });

  const questions = payload.questions as Array<{ type: string; key?: string; options?: unknown[] }>;
  assert.deepEqual(
    questions.slice(0, 3).map((q) => q.type),
    ["FULL_NAME", "EMAIL", "PHONE"],
  );
  assert.equal(questions[3]?.type, "CUSTOM");
  assert.equal(questions[3]?.key, "q_1");
  assert.equal(questions[3]?.options?.length, 2);

  assert.deepEqual(payload.privacy_policy, {
    url: "https://www.strikeplatform.io/privacy",
    link_text: "Privacy Policy",
  });
  assert.equal(payload.follow_up_action_url, "https://example.com/thanks");
  assert.ok(payload.context_card);
  assert.ok(payload.thank_you_page);
});

test("buildMetaTargetingSpec supports Advantage+ regular targeting and normalizes Special Ad Category rules", () => {
  const regular = buildMetaTargetingSpec({
    locations: [{ key: "234", name: "Bratislava", type: "city", country_code: "SK", radius: 20 }],
    ageMin: 25,
    ageMax: 45,
    gender: "female",
    specialAdCategory: "NONE",
  });
  assert.equal(regular.age_min, 25);
  assert.equal(regular.age_max, 45);
  assert.deepEqual(regular.genders, [2]);
  assert.deepEqual(regular.targeting_automation, { advantage_audience: 1 });
  assert.deepEqual((regular.geo_locations as { cities: unknown[] }).cities, [
    { key: "234", radius: 20, distance_unit: "kilometer" },
  ]);

  const housing = buildMetaTargetingSpec({
    locations: [{ key: "234", name: "Bratislava", type: "city", country_code: "SK", radius: 17 }],
    ageMin: 25,
    ageMax: 40,
    gender: "male",
    specialAdCategory: "HOUSING",
  });
  assert.equal(housing.age_min, 18);
  assert.equal(housing.age_max, 65);
  assert.equal("genders" in housing, false);
  assert.deepEqual((housing.geo_locations as { cities: unknown[] }).cities, [
    { key: "234", radius: 25, distance_unit: "kilometer" },
  ]);
});

test("parseCampaignInsights calculates spend, leads, and cpl accurately", () => {
  const withLeads = parseCampaignInsights(
    {
      data: [
        {
          spend: "45.50",
          impressions: "3200",
          clicks: "110",
          actions: [
            { action_type: "link_click", value: "95" },
            { action_type: "lead", value: "5" },
          ],
        },
      ],
    },
    "2026-12-29T00:00:00.000Z",
  );
  assert.deepEqual(withLeads, {
    spend: 45.5,
    leads: 5,
    cpl: 9.1,
    impressions: 3200,
    clicks: 110,
    syncedAt: "2026-12-29T00:00:00.000Z",
  });

  const zeroLeads = parseCampaignInsights(
    {
      data: [{ spend: "12.00", impressions: "500", clicks: "12", actions: [] }],
    },
    "2026-12-29T00:00:00.000Z",
  );
  assert.equal(zeroLeads.leads, 0);
  assert.equal(zeroLeads.cpl, null);
});
