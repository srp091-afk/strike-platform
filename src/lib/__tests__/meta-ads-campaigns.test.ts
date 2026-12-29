import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildLeadgenFormPayload,
  buildMetaAdCreativePayload,
  buildMetaTargetingSpec,
  buildUtmDestinationUrl,
  formatMinorCurrency,
  fromMinorCurrencyUnits,
  isEuLocation,
  normalizeAdCopyConfig,
  normalizeLeadFormConfig,
  parseCampaignInsights,
  preparePublishedCampaignUpdate,
  toMinorCurrencyUnits,
  validateAdCopyConfig,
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
    ["FULL_NAME", "PHONE", "EMAIL"],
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

test("buildMetaTargetingSpec handles broad Advantage+, narrowed age/gender, and Special Ad Category", () => {
  // Broad audience (18–65, all genders) keeps Advantage+ enabled
  const broad = buildMetaTargetingSpec({
    locations: [{ key: "SK", name: "Slovakia", type: "country" }],
    ageMin: 18,
    ageMax: 65,
    gender: "all",
    specialAdCategory: "NONE",
  });
  assert.equal(broad.age_min, 18);
  assert.equal(broad.age_max, 65);
  assert.equal("genders" in broad, false);
  assert.deepEqual(broad.targeting_automation, { advantage_audience: 1 });

  // Narrowed age (21–55) disables Advantage+ so Meta v21.0 accepts age_max < 65
  const narrowed = buildMetaTargetingSpec({
    locations: [{ key: "234", name: "Bratislava", type: "city", country_code: "SK", radius: 20 }],
    ageMin: 21,
    ageMax: 55,
    gender: "all",
    specialAdCategory: "NONE",
  });
  assert.equal(narrowed.age_min, 21);
  assert.equal(narrowed.age_max, 55);
  assert.deepEqual(narrowed.targeting_automation, { advantage_audience: 0 });
  assert.deepEqual((narrowed.geo_locations as { cities: unknown[] }).cities, [
    { key: "234", radius: 20, distance_unit: "kilometer" },
  ]);

  // Narrowed age_min > 25 (30–65) disables Advantage+
  const narrowedMin = buildMetaTargetingSpec({
    locations: [{ key: "SK", name: "Slovakia", type: "country" }],
    ageMin: 30,
    ageMax: 65,
    gender: "all",
    specialAdCategory: "NONE",
  });
  assert.equal(narrowedMin.age_min, 30);
  assert.equal(narrowedMin.age_max, 65);
  assert.deepEqual(narrowedMin.targeting_automation, { advantage_audience: 0 });

  // Narrowed gender disables Advantage+ and passes exact genders array
  const narrowedGender = buildMetaTargetingSpec({
    locations: [{ key: "SK", name: "Slovakia", type: "country" }],
    ageMin: 18,
    ageMax: 65,
    gender: "female",
    specialAdCategory: "NONE",
  });
  assert.deepEqual(narrowedGender.genders, [2]);
  assert.deepEqual(narrowedGender.targeting_automation, { advantage_audience: 0 });

  // Special category HOUSING enforces 18–65, no genders, radius >= 25 km, advantage_audience: 0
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
  assert.deepEqual(housing.targeting_automation, { advantage_audience: 0 });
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

test("preparePublishedCampaignUpdate preserves specialAdCategory, recalculates budget, and computes change flags", () => {
  const baseHousing = {
    name: "Bratislava Flats",
    currency: "EUR",
    dailyBudgetMinor: 1500,
    destinationType: "lead_form" as const,
    destinationUrl: null,
    adCopyConfig: {
      primaryText: "New flats in center",
      headline: "Book viewing",
      description: "2-3 room units",
      ctaType: "LEARN_MORE",
    },
    targetingConfig: {
      locations: [{ key: "234", name: "Bratislava", type: "city" as const, country_code: "SK", radius: 25 }],
      ageMin: 18,
      ageMax: 65,
      gender: "all" as const,
      specialAdCategory: "HOUSING" as const,
      dsaBeneficiary: "Acme s.r.o.",
      dsaPayor: "Acme s.r.o.",
    },
    creativeIds: ["cr-1", "cr-2"],
  };

  // Attempting to switch off HOUSING or narrow age/gender is ignored; HOUSING stays locked
  const updated = preparePublishedCampaignUpdate({
    existing: baseHousing,
    input: {
      name: "Bratislava Flats v2",
      dailyBudgetMajor: 25.5,
      destinationUrl: "https://ignored-on-lead-form.example.com",
      targetingConfig: {
        locations: [{ key: "234", name: "Bratislava", type: "city", country_code: "SK", radius: 17 }],
        ageMin: 25,
        ageMax: 45,
        gender: "female",
        specialAdCategory: "NONE",
        dsaBeneficiary: "Acme s.r.o.",
        dsaPayor: "Acme s.r.o.",
      },
      creativeIds: ["cr-1", "cr-2", "cr-2"],
    },
  });

  assert.equal(updated.name, "Bratislava Flats v2");
  assert.equal(updated.dailyBudgetMinor, 2550);
  assert.equal(updated.destinationUrl, null);
  assert.equal(updated.targetingConfig.specialAdCategory, "HOUSING");
  assert.equal(updated.targetingSpec.age_min, 18);
  assert.equal(updated.targetingSpec.age_max, 65);
  assert.equal("genders" in updated.targetingSpec, false);
  assert.deepEqual(updated.targetingSpec.targeting_automation, { advantage_audience: 0 });
  assert.deepEqual((updated.targetingSpec.geo_locations as { cities: unknown[] }).cities, [
    { key: "234", radius: 25, distance_unit: "kilometer" },
  ]);
  assert.deepEqual(updated.creativeIds, ["cr-1", "cr-2"]);
  assert.equal(updated.nameChanged, true);
  assert.equal(updated.budgetChanged, true);
  assert.equal(updated.targetingChanged, false);
  assert.equal(updated.adSetNeedsUpdate, true);
  assert.equal(updated.creativesNeedUpdate, false);

  // Zero-decimal currency (JPY) budget recalculation
  const jpyPlan = preparePublishedCampaignUpdate({
    existing: {
      ...baseHousing,
      currency: "JPY",
      dailyBudgetMinor: 2000,
      destinationType: "website",
      destinationUrl: "https://example.jp/offer",
      targetingConfig: {
        locations: [{ key: "JP", name: "Japan", type: "country" }],
        ageMin: 18,
        ageMax: 65,
        gender: "all",
        specialAdCategory: "NONE",
      },
    },
    input: {
      dailyBudgetMajor: 3500,
      destinationUrl: "https://example.jp/new-offer",
    },
  });
  assert.equal(jpyPlan.dailyBudgetMinor, 3500);
  assert.equal(jpyPlan.destinationUrl, "https://example.jp/new-offer");
  assert.equal(jpyPlan.isEu, false);
  assert.equal(jpyPlan.budgetChanged, true);
  assert.equal(jpyPlan.creativesNeedUpdate, true);

  // Missing EU DSA throws
  assert.throws(
    () =>
      preparePublishedCampaignUpdate({
        existing: {
          ...baseHousing,
          targetingConfig: {
            locations: [{ key: "SK", name: "Slovakia", type: "country" }],
            specialAdCategory: "NONE",
          },
        },
        input: {
          targetingConfig: {
            locations: [{ key: "DE", name: "Germany", type: "country" }],
            specialAdCategory: "NONE",
          },
        },
      }),
    /EU DSA/,
  );

  // Website with invalid URL throws
  assert.throws(
    () =>
      preparePublishedCampaignUpdate({
        existing: {
          ...baseHousing,
          destinationType: "website",
          destinationUrl: "https://example.com",
        },
        input: { destinationUrl: "ftp://bad.example.com" },
      }),
    /ссылку/,
  );

  // leadFormChanged flag: false when unchanged, true + creativesNeedUpdate when question/option/thankYou changes
  const withForm = {
    ...baseHousing,
    privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
    leadFormConfig: {
      locale: "SK_SK" as const,
      showIntro: true,
      headline: "Free Estimate",
      introStyle: "LIST_STYLE" as const,
      introBullets: ["Fixed price"],
      customQuestions: [
        { id: "q1", type: "multiple_choice" as const, label: "Budget?", options: ["Low", "High"] },
      ],
      contactFields: ["FULL_NAME" as const, "PHONE" as const],
      thankYouTitle: "Thanks!",
      thankYouBody: "We call soon",
      thankYouButtonType: "VIEW_WEBSITE" as const,
      thankYouButtonText: "Visit",
      thankYouWebsiteUrl: "https://example.sk",
    },
  };

  const unchangedForm = preparePublishedCampaignUpdate({
    existing: withForm,
    input: {
      leadFormConfig: {
        ...withForm.leadFormConfig,
        // Changing only internal question id should NOT trigger a new Meta form
        customQuestions: [
          { id: "different-id", type: "multiple_choice", label: "Budget?", options: ["Low", "High"] },
        ],
      },
      privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
    },
  });
  assert.equal(unchangedForm.leadFormChanged, false);
  assert.equal(unchangedForm.creativesNeedUpdate, false);

  const changedOption = preparePublishedCampaignUpdate({
    existing: withForm,
    input: {
      leadFormConfig: {
        ...withForm.leadFormConfig,
        customQuestions: [
          { id: "q1", type: "multiple_choice", label: "Budget?", options: ["Low", "Medium", "High"] },
        ],
      },
    },
  });
  assert.equal(changedOption.leadFormChanged, true);
  assert.equal(changedOption.creativesNeedUpdate, true);

  const changedThankYou = preparePublishedCampaignUpdate({
    existing: withForm,
    input: {
      leadFormConfig: {
        ...withForm.leadFormConfig,
        thankYouTitle: "All set!",
      },
    },
  });
  assert.equal(changedThankYou.leadFormChanged, true);
  assert.equal(changedThankYou.creativesNeedUpdate, true);
});

test("normalizeLeadFormConfig keeps legacy compatibility and preserves explicit empty contactFields", () => {
  const legacy = normalizeLeadFormConfig({
    headline: "Old Form",
    introBullets: ["Fast", " "],
    questions: [
      { label: "Timeline?", options: ["Now", "Later"] },
      { label: "Any notes?" },
    ],
    followUpActionUrl: "https://example.com/after",
  });
  assert.equal(legacy.locale, "RU_RU");
  assert.equal(legacy.showIntro, true);
  assert.equal(legacy.introStyle, "LIST_STYLE");
  assert.deepEqual(legacy.introBullets, ["Fast"]);
  assert.deepEqual(legacy.contactFields, ["FULL_NAME", "PHONE", "EMAIL"]);
  assert.equal(legacy.customQuestions.length, 2);
  assert.equal(legacy.customQuestions[0]?.type, "multiple_choice");
  assert.deepEqual(legacy.customQuestions[0]?.options, ["Now", "Later"]);
  assert.equal(legacy.customQuestions[1]?.type, "short_answer");
  assert.equal(legacy.thankYouWebsiteUrl, "https://example.com/after");

  const emptyContacts = normalizeLeadFormConfig({ contactFields: [] });
  assert.deepEqual(emptyContacts.contactFields, []);
});

test("buildLeadgenFormPayload covers intro styles, custom questions, contact fields, thank you variants, and validation", () => {
  // PARAGRAPH_STYLE + short_answer + multiple_choice + CITY/COMPANY_NAME + CALL_BUSINESS
  const callPayload = buildLeadgenFormPayload({
    name: "Full Form SK",
    privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
    leadFormConfig: {
      locale: "SK_SK",
      showIntro: true,
      headline: "Bezplatná konzultácia",
      introStyle: "PARAGRAPH_STYLE",
      introParagraph: "Line one\nLine two",
      customQuestions: [
        { id: "1", type: "multiple_choice", label: "Typ bytu?", options: ["2-izbový", "3-izbový"] },
        { id: "2", type: "short_answer", label: "Kedy môžete?", options: [] },
      ],
      contactHeadline: "Kam poslať ponuku?",
      contactFields: ["FULL_NAME", "PHONE", "CITY", "COMPANY_NAME"],
      privacyPolicyText: "Zásady súkromia",
      thankYouTitle: "Ďakujeme!",
      thankYouBody: "Zavoláme vám čoskoro.",
      thankYouButtonType: "CALL_BUSINESS",
      thankYouButtonText: "Zavolať",
      thankYouPhone: "+421 900 123 456",
    },
  });

  assert.equal(callPayload.locale, "SK_SK");
  assert.equal(callPayload.question_page_custom_headline, "Kam poslať ponuku?");
  assert.equal(callPayload.follow_up_action_url, "https://www.strikeplatform.io/privacy");
  assert.deepEqual(callPayload.context_card, {
    title: "Bezplatná konzultácia",
    style: "PARAGRAPH_STYLE",
    content: ["Line one", "Line two"],
  });
  assert.deepEqual(callPayload.privacy_policy, {
    url: "https://www.strikeplatform.io/privacy",
    link_text: "Zásady súkromia",
  });

  const qs = callPayload.questions as Array<Record<string, unknown>>;
  assert.deepEqual(
    qs.slice(0, 4).map((q) => q.type),
    ["FULL_NAME", "PHONE", "CITY", "COMPANY_NAME"],
  );
  assert.equal(qs[4]?.type, "CUSTOM");
  assert.equal((qs[4]?.options as unknown[]).length, 2);
  assert.equal(qs[5]?.type, "CUSTOM");
  assert.equal("options" in qs[5]!, false);

  assert.deepEqual(callPayload.thank_you_page, {
    title: "Ďakujeme!",
    body: "Zavoláme vám čoskoro.",
    button_type: "CALL_BUSINESS",
    button_text: "Zavolať",
    business_phone_number: "+421900123456",
  });

  // showIntro: false omits context_card; DOWNLOAD uses website_url
  const downloadPayload = buildLeadgenFormPayload({
    name: "Guide Download",
    privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
    leadFormConfig: {
      locale: "EN_US",
      showIntro: false,
      headline: "Ignored headline",
      introBullets: ["Ignored bullet"],
      contactFields: ["EMAIL"],
      thankYouTitle: "Ready!",
      thankYouBody: "Grab your PDF.",
      thankYouButtonType: "DOWNLOAD",
      thankYouButtonText: "Download PDF",
      thankYouWebsiteUrl: "https://example.com/guide.pdf",
    },
  });
  assert.equal("context_card" in downloadPayload, false);
  assert.equal(downloadPayload.follow_up_action_url, "https://example.com/guide.pdf");
  assert.deepEqual(downloadPayload.thank_you_page, {
    title: "Ready!",
    body: "Grab your PDF.",
    button_type: "DOWNLOAD",
    button_text: "Download PDF",
    website_url: "https://example.com/guide.pdf",
  });

  // Validation: < 2 options on multiple_choice throws
  assert.throws(
    () =>
      buildLeadgenFormPayload({
        name: "Bad MC",
        privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
        leadFormConfig: {
          customQuestions: [
            { id: "1", type: "multiple_choice", label: "Pick one", options: ["Only one"] },
          ],
        },
      }),
    /минимум 2/,
  );

  // Validation: 0 contactFields throws
  assert.throws(
    () =>
      buildLeadgenFormPayload({
        name: "No contacts",
        privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
        leadFormConfig: { contactFields: [] },
      }),
    /контактное поле/,
  );

  // Validation: CALL_BUSINESS without valid phone throws
  assert.throws(
    () =>
      buildLeadgenFormPayload({
        name: "Bad phone",
        privacyPolicyUrl: "https://www.strikeplatform.io/privacy",
        leadFormConfig: {
          thankYouButtonType: "CALL_BUSINESS",
          thankYouPhone: "abc",
        },
      }),
    /телефона/,
  );
});

test("normalizeAdCopyConfig and validateAdCopyConfig support legacy single-text and 1..5 arrays", () => {
  const legacy = normalizeAdCopyConfig({
    primaryText: "  Main copy  ",
    headline: "  Big Headline ",
    description: "  Short desc ",
    ctaType: "GET_QUOTE",
  });
  assert.deepEqual(legacy.primaryTexts, ["Main copy"]);
  assert.deepEqual(legacy.headlines, ["Big Headline"]);
  assert.deepEqual(legacy.descriptions, ["Short desc"]);
  assert.equal(legacy.primaryText, "Main copy");
  assert.equal(legacy.headline, "Big Headline");
  assert.equal(legacy.description, "Short desc");
  assert.equal(legacy.ctaType, "GET_QUOTE");

  const capped = normalizeAdCopyConfig({
    primaryText: "",
    headline: "",
    primaryTexts: ["p1", " ", "p2", "p3", "p4", "p5", "p6"],
    headlines: ["h1", "h2", ""],
    descriptions: ["d1", "d2"],
    ctaType: "SIGN_UP",
  });
  assert.deepEqual(capped.primaryTexts, ["p1", "p2", "p3", "p4", "p5"]);
  assert.equal(capped.primaryText, "p1");
  assert.deepEqual(capped.headlines, ["h1", "h2"]);
  assert.equal(capped.headline, "h1");
  assert.deepEqual(capped.descriptions, ["d1", "d2"]);
  assert.equal(capped.description, "d1");

  assert.equal(validateAdCopyConfig(capped), null);
  assert.match(
    validateAdCopyConfig({ primaryText: "", headline: "Ok", primaryTexts: ["  "], ctaType: "LEARN_MORE" }) ?? "",
    /основной текст/,
  );
  assert.match(
    validateAdCopyConfig({ primaryText: "Ok", headline: "", headlines: [], ctaType: "LEARN_MORE" }) ?? "",
    /заголовок/,
  );
});

test("preparePublishedCampaignUpdate detects changes in 2nd text/headline variant", () => {
  const existing = {
    name: "Multi Copy Test",
    currency: "EUR",
    dailyBudgetMinor: 1500,
    destinationType: "website" as const,
    destinationUrl: "https://example.com",
    adCopyConfig: normalizeAdCopyConfig({
      primaryText: "P1",
      headline: "H1",
      primaryTexts: ["P1", "P2"],
      headlines: ["H1", "H2"],
      descriptions: ["D1"],
      ctaType: "LEARN_MORE",
    }),
    targetingConfig: {
      locations: [{ key: "US", name: "United States", type: "country" as const }],
      ageMin: 18,
      ageMax: 65,
      gender: "all" as const,
      specialAdCategory: "NONE" as const,
    },
    creativeIds: ["cr-1"],
  };

  const unchanged = preparePublishedCampaignUpdate({
    existing,
    input: {
      adCopyConfig: {
        primaryTexts: ["P1", "P2"],
        headlines: ["H1", "H2"],
        descriptions: ["D1"],
        ctaType: "LEARN_MORE",
      },
    },
  });
  assert.equal(unchanged.creativesNeedUpdate, false);

  const modifiedSecond = preparePublishedCampaignUpdate({
    existing,
    input: {
      adCopyConfig: {
        primaryTexts: ["P1", "P2 edited"],
        headlines: ["H1", "H2"],
        descriptions: ["D1"],
        ctaType: "LEARN_MORE",
      },
    },
  });
  assert.equal(modifiedSecond.creativesNeedUpdate, true);

  const addedThirdHeadline = preparePublishedCampaignUpdate({
    existing,
    input: {
      adCopyConfig: {
        primaryTexts: ["P1", "P2"],
        headlines: ["H1", "H2", "H3"],
        descriptions: ["D1"],
        ctaType: "LEARN_MORE",
      },
    },
  });
  assert.equal(addedThirdHeadline.creativesNeedUpdate, true);
});

test("buildMetaAdCreativePayload emits link_data for 1 variant and asset_feed_spec for multi-text (website & lead_form)", () => {
  // Single variant -> standard object_story_spec.link_data
  const single = buildMetaAdCreativePayload({
    name: "Single",
    pageId: "123",
    instagramUserId: "456",
    imageHash: "hash_1",
    adCopy: { primaryText: "One", headline: "Title", description: "Desc", ctaType: "LEARN_MORE" },
    destinationType: "website",
    destinationUrl: "https://example.com?utm_source=meta",
  });
  assert.equal("asset_feed_spec" in single, false);
  const ossSingle = single.object_story_spec as Record<string, unknown>;
  assert.equal(ossSingle.page_id, "123");
  assert.equal(ossSingle.instagram_user_id, "456");
  assert.ok(ossSingle.link_data);

  // Multi variant (website) -> asset_feed_spec
  const multiWeb = buildMetaAdCreativePayload({
    name: "Multi Web",
    pageId: "123",
    imageHash: "hash_2",
    adCopy: {
      primaryTexts: ["Body 1", "Body 2"],
      headlines: ["Head 1", "Head 2"],
      descriptions: ["Desc 1"],
      ctaType: "GET_QUOTE",
    },
    destinationType: "website",
    destinationUrl: "https://example.com/offer",
  });
  const ossWeb = multiWeb.object_story_spec as Record<string, unknown>;
  assert.equal("link_data" in ossWeb, false);
  const afsWeb = multiWeb.asset_feed_spec as Record<string, unknown>;
  assert.deepEqual(afsWeb.ad_formats, ["SINGLE_IMAGE"]);
  assert.equal(afsWeb.optimization_type, "DEGREES_OF_FREEDOM");
  assert.deepEqual(afsWeb.images, [{ hash: "hash_2" }]);
  assert.deepEqual(afsWeb.bodies, [{ text: "Body 1" }, { text: "Body 2" }]);
  assert.deepEqual(afsWeb.titles, [{ text: "Head 1" }, { text: "Head 2" }]);
  assert.deepEqual(afsWeb.descriptions, [{ text: "Desc 1" }]);
  assert.deepEqual(afsWeb.call_to_action_types, ["GET_QUOTE"]);
  assert.deepEqual(afsWeb.link_urls, [{ website_url: "https://example.com/offer" }]);

  // Multi variant (lead_form) -> asset_feed_spec with call_to_actions + link_urls fallback
  const multiLead = buildMetaAdCreativePayload({
    name: "Multi Lead",
    pageId: "123",
    imageHash: "hash_3",
    adCopy: {
      primaryTexts: ["Lead body 1", "Lead body 2"],
      headlines: ["Lead head 1"],
      ctaType: "SIGN_UP",
    },
    destinationType: "lead_form",
    leadFormId: "999888",
    leadFormFallbackUrl: "https://www.strikeplatform.io/privacy",
  });
  const afsLead = multiLead.asset_feed_spec as Record<string, unknown>;
  assert.deepEqual(afsLead.ad_formats, ["SINGLE_IMAGE"]);
  assert.equal(afsLead.optimization_type, "DEGREES_OF_FREEDOM");
  assert.deepEqual(afsLead.call_to_action_types, ["SIGN_UP"]);
  assert.deepEqual(afsLead.call_to_actions, [
    { type: "SIGN_UP", value: { lead_gen_form_id: "999888" } },
  ]);
  assert.deepEqual(afsLead.link_urls, [
    { website_url: "https://www.strikeplatform.io/privacy" },
  ]);
});
