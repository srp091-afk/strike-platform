import assert from "node:assert/strict";

import { blankQuiz, emptyFooter, emptySeo } from "@/lib/sites/quiz-schema";
import {
  buildClonedSitePayload,
  checkTransferRateLimit,
  collectInternalMediaUrls,
  createTransferRateLimiter,
  isMissingSiteTransfersTableError,
  normalizeRecipientEmail,
  parseInternalStorageUrl,
  rewriteMediaUrls,
  TRANSFER_RATE_LIMIT_PER_HOUR,
  type SourceSiteRow,
} from "@/lib/sites/transfer-site";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const ORIGIN = "https://projref.supabase.co";
  const heroBgUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/hero/bg.webp`;
  const avatarUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/consultant/avatar.jpg`;
  const customVideoUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/helper/video.mp4`;
  const giftCoverUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/gifts/cover.png`;
  const giftFileUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/gifts/checklist.pdf`;
  const optionImageUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/options/opt-1.webp`;
  const matchImageUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/matches/match-1.webp`;
  const logoUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/theme/logo.svg`;
  const ogUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/seo/og.jpg`;
  const faviconUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/seo/favicon.png`;
  const bulletBgUrl = `${ORIGIN}/storage/v1/object/public/site-assets/sender-1/site-1/landing/hero.jpg`;
  const externalImageUrl = "https://images.unsplash.com/photo-1600585154340-be6161a56a0c";

  function makeSourceSite(): SourceSiteRow {
    const schema = blankQuiz("Smeta & Renovations", "sk");
    schema.startScreen.media.type = "image";
    schema.startScreen.media.url = heroBgUrl;
    schema.consultant = {
      ...schema.consultant,
      enabled: true,
      name: "Marek Novák",
      role: "Odborník",
      avatarUrl,
    };
    schema.giftsConfig.items = [
      {
        id: "gift-1",
        type: "file",
        title: "Checklist",
        subtitle: "PDF",
        coverUrl: giftCoverUrl,
        fileUrl: giftFileUrl,
        fileName: "checklist.pdf",
        actionUrl: null,
        actionLabel: "Download",
      },
    ];
    schema.steps = [
      {
        id: "step-1",
        order: 0,
        title: "Area",
        subtitle: "Choose m2",
        required: true,
        type: "image_cards",
        variableKey: "area",
        defaultNumericValue: 50,
        options: [
          {
            id: "opt-1",
            label: "50 m2",
            description: "Compact",
            imageUrl: optionImageUrl,
            nextStepId: null,
            priceImpact: 1000,
            numericValue: 50,
          },
          {
            id: "opt-2",
            label: "External photo",
            description: "Standard",
            imageUrl: externalImageUrl,
            nextStepId: null,
            priceImpact: 2000,
            numericValue: 80,
          },
        ],
        sliderConfig: { min: 10, max: 200, step: 5, unit: "m2", defaultValue: 50 },
        placeholder: "",
        expertTip: "Measure carefully",
        helper: {
          enabled: true,
          mode: "custom_video",
          text: "Helper tip",
          customVideoUrl,
          customVideoPosterUrl: null,
          aiAvatar: { avatarId: null, script: "", voiceStyle: "calm", status: "idle", videoUrl: null },
        },
      },
    ];
    schema.resultPreview = {
      ...schema.resultPreview,
      enabled: true,
      template: "estimate_breakdown",
      presetId: "renovation_estimate",
      currency: { symbol: "€", position: "after", decimals: 0 },
      rules: [
        {
          id: "rule-1",
          variable: "area",
          operator: "gte",
          value: 70,
          headline: "Large renovation",
          description: "Custom rates",
          overrideVariables: { rate_m2: 390 },
        },
      ],
      kpis: [{ id: "kpi-1", valueExpr: "=area * rate_m2", label: "Total", format: "currency", accent: true }],
      matches: {
        badgeText: "Best match",
        items: [
          {
            id: "match-1",
            title: "Package A",
            subtitle: "Full",
            priceExpr: "=area * rate_m2",
            metricText: "14 days",
            imageUrl: matchImageUrl,
            locked: false,
          },
        ],
      },
      sampleDefaults: { area: 50, rate_m2: 420 },
    };
    schema.footer = {
      ...emptyFooter(),
      enabled: true,
      companyName: "Novak Studio s.r.o.",
      links: [{ id: "doc-1", label: "Privacy", mode: "modal", content: "Policy text" }],
    };
    schema.customHeadCode = '<meta name="facebook-domain-verification" content="verify123" />';
    schema.customFooterCode = '<script>console.log("footer")</script>';
    schema.integrations = {
      telegram: { enabled: true, chatId: "-100999111", template: "New lead {{name}}" },
      email: { enabled: true, recipients: "owner@agency.com", subject: "Lead", template: "Body" },
      googleSheets: {
        enabled: true,
        webhookUrl: "https://script.google.com/macros/s/secret/exec",
        mode: "new_sheet",
        sheetName: "MyLeads",
      },
    };

    const seo = emptySeo("Renovácie");
    seo.description = "Presná kalkulácia";
    seo.ogImageUrl = ogUrl;
    seo.faviconUrl = faviconUrl;

    return {
      id: "site-orig-1",
      user_id: "sender-1",
      slug: "renovation-orig",
      title: "Renovácie v Bratislave",
      subtitle: "Rýchla kalkulácia",
      site_type: "quiz",
      subdomain: "renovation-orig",
      custom_domain: "kalkulacka.sk",
      domain_status: "active",
      status: "published",
      theme_config: {
        preset: "editorial_warm",
        accentColor: "#cf0234",
        fontFamily: "Inter",
        borderRadius: 16,
        logoUrl,
      },
      draft_schema: schema,
      published_schema: schema,
      published_at: "2026-12-01T10:00:00.000Z",
      analytics_config: {
        metaPixelId: "1234567890",
        ga4Id: "G-TEST1234",
        yandexMetrikaId: "99887766",
        tiktokPixelId: "TT-123",
        headCode: "<script>console.log(1)</script>",
        customHeadCode: '<meta name="facebook-domain-verification" content="verify123" />',
        customFooterCode: '<script>console.log("footer")</script>',
        syncLeads: true,
        whatsapp: "+421900111222",
        telegram: "@novak",
      },
      seo_config: seo,
      agent_id: "agent-secret-id",
      capture_mode: "quiz",
      welcome_message: "",
      success_message: "",
      bullets: {
        language: "sk",
        status: "published",
        sections: [{ type: "hero", backgroundImageUrl: bulletBgUrl, fallbackExternal: externalImageUrl }],
      },
      image_url: bulletBgUrl,
      views_count: 1420,
      starts_count: 880,
      leads_count: 95,
    };
  }

  // 1. collectInternalMediaUrls & rewriteMediaUrls
  {
    const src = makeSourceSite();
    const collected = collectInternalMediaUrls(
      {
        draft_schema: src.draft_schema,
        theme_config: src.theme_config,
        seo_config: src.seo_config,
        bullets: src.bullets,
        image_url: src.image_url,
      },
      { supabaseOrigin: ORIGIN },
    );

    for (const expected of [
      heroBgUrl,
      avatarUrl,
      customVideoUrl,
      giftCoverUrl,
      giftFileUrl,
      optionImageUrl,
      matchImageUrl,
      logoUrl,
      ogUrl,
      faviconUrl,
      bulletBgUrl,
    ]) {
      assert.equal(collected.includes(expected), true, `Missing internal URL: ${expected}`);
    }
    assert.equal(collected.includes(externalImageUrl), false);
    assert.equal(collected.length, 11);

    const parsed = parseInternalStorageUrl(heroBgUrl, ORIGIN);
    assert.deepEqual(parsed, {
      bucket: "site-assets",
      path: "sender-1/site-1/hero/bg.webp",
      origin: ORIGIN,
    });
    assert.equal(parseInternalStorageUrl(externalImageUrl, ORIGIN), null);
    assert.equal(parseInternalStorageUrl("https://other.supabase.co/storage/v1/object/public/site-assets/a.png", ORIGIN), null);

    const urlMap: Record<string, string> = {
      [heroBgUrl]: `${ORIGIN}/storage/v1/object/public/site-assets/recipient-2/transferred/site-2/0-bg.webp`,
      [optionImageUrl]: `${ORIGIN}/storage/v1/object/public/site-assets/recipient-2/transferred/site-2/5-opt-1.webp`,
    };
    const rewritten = rewriteMediaUrls(src, urlMap);
    const rewrittenSchema = rewritten.draft_schema as typeof src.draft_schema & {
      startScreen: { media: { url: string } };
      steps: Array<{ options: Array<{ imageUrl: string }> }>;
    };
    assert.equal(rewrittenSchema.startScreen.media.url, urlMap[heroBgUrl]);
    assert.equal(rewrittenSchema.steps[0].options[0].imageUrl, urlMap[optionImageUrl]);
    assert.equal(rewrittenSchema.steps[0].options[1].imageUrl, externalImageUrl);
    // Source remains untouched
    assert.equal((src.draft_schema as typeof rewrittenSchema).startScreen.media.url, heroBgUrl);
    pass("collectInternalMediaUrls and rewriteMediaUrls find/replace internal Storage URLs while keeping external URLs and source intact");
  }

  // 2. buildClonedSitePayload with includeIntegrations = false (default safe clone)
  {
    const src = makeSourceSite();
    const urlMap: Record<string, string> = {
      [heroBgUrl]: `${ORIGIN}/storage/v1/object/public/site-assets/recipient-2/transferred/new/bg.webp`,
      [avatarUrl]: `${ORIGIN}/storage/v1/object/public/site-assets/recipient-2/transferred/new/avatar.jpg`,
    };
    const cloned = buildClonedSitePayload(src, {
      newSiteId: "cloned-site-id",
      recipientUserId: "recipient-2",
      newSlug: "renovation-orig-copy",
      includeIntegrations: false,
      urlMap,
    });

    assert.equal(cloned.id, "cloned-site-id");
    assert.equal(cloned.user_id, "recipient-2");
    assert.equal(cloned.slug, "renovation-orig-copy");
    assert.equal(cloned.subdomain, "renovation-orig-copy");
    assert.equal(cloned.custom_domain, null);
    assert.equal(cloned.domain_status, "subdomain_only");
    assert.equal(cloned.status, "draft");
    assert.equal(cloned.published_schema, null);
    assert.equal(cloned.published_at, null);
    assert.equal(cloned.views_count, 0);
    assert.equal(cloned.starts_count, 0);
    assert.equal(cloned.leads_count, 0);
    assert.equal(cloned.agent_id, null);

    // Content & deep clone independence
    const draft = cloned.draft_schema as ReturnType<typeof blankQuiz>;
    assert.equal(draft.language, "sk");
    assert.equal(draft.startScreen.media.url, urlMap[heroBgUrl]);
    assert.equal(draft.consultant.name, "Marek Novák");
    assert.equal(draft.consultant.avatarUrl, urlMap[avatarUrl]);
    assert.equal(draft.resultPreview.presetId, "renovation_estimate");
    assert.equal(draft.resultPreview.kpis[0].valueExpr, "=area * rate_m2");
    assert.equal(draft.resultPreview.sampleDefaults?.rate_m2, 420);
    assert.equal(draft.resultPreview.rules[0].overrideVariables?.rate_m2, 390);
    assert.equal(draft.steps[0].variableKey, "area");
    assert.equal(draft.steps[0].options[0].numericValue, 50);
    assert.equal(draft.footer.companyName, "Novak Studio s.r.o.");
    assert.equal((cloned.bullets as Record<string, unknown>).status, "draft");

    // Verify zero shared object references with source
    draft.steps[0].title = "MUTATED IN CLONE";
    draft.resultPreview.sampleDefaults!.rate_m2 = 9999;
    const srcDraft = src.draft_schema as ReturnType<typeof blankQuiz>;
    assert.equal(srcDraft.steps[0].title, "Area");
    assert.equal(srcDraft.resultPreview.sampleDefaults?.rate_m2, 420);

    // Integrations and analytics cleared
    assert.deepEqual(draft.integrations?.telegram, { enabled: false, chatId: "", template: "" });
    assert.deepEqual(draft.integrations?.email, { enabled: false, recipients: "", subject: "", template: "" });
    assert.deepEqual(draft.integrations?.googleSheets, {
      enabled: false,
      webhookUrl: "",
      mode: "new_sheet",
      sheetName: "",
    });
    assert.equal(draft.customHeadCode, undefined);
    assert.equal(draft.customFooterCode, undefined);
    assert.deepEqual(cloned.analytics_config, {
      metaPixelId: "",
      ga4Id: "",
      yandexMetrikaId: "",
      tiktokPixelId: "",
      headCode: "",
      customHeadCode: "",
      customFooterCode: "",
      syncLeads: true,
      whatsapp: "",
      telegram: "",
    });
    pass("buildClonedSitePayload(includeIntegrations=false) deeply clones schema/design/SEO/footer without shared refs and resets domain, status, stats, agent, and integrations");
  }

  // 3. buildClonedSitePayload with includeIntegrations = true (preserves Telegram, Email, Analytics, but STILL resets agent_id and Google Sheets)
  {
    const src = makeSourceSite();
    const cloned = buildClonedSitePayload(src, {
      recipientUserId: "recipient-3",
      newSlug: "renovation-copy-2",
      includeIntegrations: true,
    });
    const draft = cloned.draft_schema as ReturnType<typeof blankQuiz>;
    assert.equal(cloned.agent_id, null);
    assert.equal(cloned.custom_domain, null);
    assert.equal(cloned.status, "draft");
    assert.deepEqual(draft.integrations?.telegram, { enabled: true, chatId: "-100999111", template: "New lead {{name}}" });
    assert.deepEqual(draft.integrations?.email, { enabled: true, recipients: "owner@agency.com", subject: "Lead", template: "Body" });
    assert.deepEqual(draft.integrations?.googleSheets, {
      enabled: false,
      webhookUrl: "",
      mode: "new_sheet",
      sheetName: "",
    });
    assert.equal((cloned.analytics_config as { metaPixelId: string }).metaPixelId, "1234567890");
    assert.equal((cloned.analytics_config as { ga4Id: string }).ga4Id, "G-TEST1234");
    assert.equal((cloned.analytics_config as { yandexMetrikaId: string }).yandexMetrikaId, "99887766");
    assert.equal(draft.customHeadCode, '<meta name="facebook-domain-verification" content="verify123" />');
    assert.equal(draft.customFooterCode, '<script>console.log("footer")</script>');
    pass("buildClonedSitePayload(includeIntegrations=true) preserves Telegram, Email, and Analytics while still resetting agent_id, Google Sheets, domain, status, and counters");
  }

  // 4. normalizeRecipientEmail, isMissingSiteTransfersTableError, and rate limiter
  {
    assert.equal(normalizeRecipientEmail("  User.Name+1@Example.COM "), "user.name+1@example.com");
    assert.equal(normalizeRecipientEmail("invalid-email"), null);
    assert.equal(normalizeRecipientEmail(""), null);
    assert.equal(normalizeRecipientEmail(null), null);

    assert.equal(isMissingSiteTransfersTableError({ code: "42P01", message: "relation \"public.site_transfers\" does not exist" }), true);
    assert.equal(isMissingSiteTransfersTableError({ message: "Could not find the table 'public.site_transfers' in the schema cache" }), true);
    assert.equal(isMissingSiteTransfersTableError({ message: "permission denied" }), false);

    const limiter = createTransferRateLimiter();
    const baseTime = 1_700_000_000_000;
    for (let i = 0; i < TRANSFER_RATE_LIMIT_PER_HOUR; i += 1) {
      const check = checkTransferRateLimit(limiter, "user-1", baseTime + i * 1000);
      assert.equal(check.allowed, true);
    }
    const blocked = checkTransferRateLimit(limiter, "user-1", baseTime + 20_000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds > 0);
    const afterWindow = checkTransferRateLimit(limiter, "user-1", baseTime + 60 * 60 * 1000 + 1);
    assert.equal(afterWindow.allowed, true);
    pass("normalizeRecipientEmail, missing-table detector, and 15/hour sliding rate limiter behave accurately");
  }

  console.log(`\nALL ${passed} TRANSFER TESTS PASSED`);
}

runTests();
