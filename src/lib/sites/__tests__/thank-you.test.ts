import assert from "node:assert/strict";

import { SITE_LANGUAGES } from "@/lib/sites/i18n";
import { blankQuiz, emptySeo, parseQuizSchema } from "@/lib/sites/quiz-schema";
import {
  THANK_YOU_I18N,
  buildSocialLinkHref,
  buildThankYouActionHref,
  clampAutoRedirectDelay,
  createActionPreset,
  formatChannelHintText,
  formatRedirectCountdown,
  sanitizeExternalUrl,
  shouldShowDeliveryFields,
} from "@/lib/sites/thank-you";
import { applyQuizTranslations, extractQuizTranslatableFields } from "@/lib/sites/translate";
import { buildClonedSitePayload, type SourceSiteRow } from "@/lib/sites/transfer-site";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  function richThanks() {
    const schema = blankQuiz("Thanks", "ru");
    schema.thankYouScreen = {
      ...schema.thankYouScreen,
      showSuccessBadge: true,
      alignment: "left",
      actions: [
        { id: "a1", type: "whatsapp", label: "Написать в WhatsApp", style: "primary", icon: "whatsapp", whatsappPhone: "+7 (900) 123-45-67", whatsappMessage: "Привет! Я оставил заявку" },
        { id: "a2", type: "telegram", label: "Telegram", style: "secondary", icon: "telegram", telegramUsername: "@strike_team" },
      ],
      nextStepsEnabled: true,
      nextStepsTitle: "Что дальше",
      nextSteps: ["Шаг один", "Шаг два", "Шаг три"],
      channelHintEnabled: true,
      channelHintTemplate: "Проверьте {channel} — всё уже летит",
      showExpert: true,
      expertMessage: "Отвечу лично в течение часа",
      socialLinksEnabled: true,
      socialLinksTitle: "Наши работы",
      socialLinks: [{ id: "s1", network: "instagram", url: "@strike" }],
      autoRedirectEnabled: true,
      autoRedirectUrl: "https://example.com/next",
      autoRedirectDelaySec: 9,
    };
    return schema;
  }

  // 1. Delivery fields visibility (bug fix)
  {
    assert.equal(shouldShowDeliveryFields({ showOnThankYou: false, items: [{}] }), false);
    assert.equal(shouldShowDeliveryFields({ showOnThankYou: true, items: [] }), false);
    assert.equal(shouldShowDeliveryFields({ showOnThankYou: true, items: [{}] }), true);
    pass("shouldShowDeliveryFields shows 'Способ выдачи' only when delivery is on and bonuses exist");
  }

  // 2. Schema backward compatibility and roundtrip
  {
    const legacy = parseQuizSchema({ steps: [], thankYouScreen: { headline: "Спасибо", subheadline: "Ждите", primaryAction: { label: "Открыть", url: "https://a.io", type: "link" } } });
    const t = legacy.thankYouScreen;
    assert.equal(t.showSuccessBadge, undefined);
    assert.equal(t.alignment, undefined);
    assert.equal(t.actions, undefined);
    assert.equal(t.nextStepsEnabled, undefined);
    assert.equal(t.autoRedirectEnabled, undefined);
    assert.equal(t.primaryAction.url, "https://a.io");

    const parsed = parseQuizSchema(richThanks()).thankYouScreen;
    assert.equal(parsed.showSuccessBadge, true);
    assert.equal(parsed.alignment, "left");
    assert.equal(parsed.actions?.length, 2);
    assert.equal(parsed.actions?.[0].whatsappPhone, "+7 (900) 123-45-67");
    assert.equal(parsed.actions?.[1].telegramUsername, "@strike_team");
    assert.deepEqual(parsed.nextSteps, ["Шаг один", "Шаг два", "Шаг три"]);
    assert.equal(parsed.channelHintTemplate, "Проверьте {channel} — всё уже летит");
    assert.equal(parsed.expertMessage, "Отвечу лично в течение часа");
    assert.equal(parsed.socialLinks?.[0].network, "instagram");
    assert.equal(parsed.autoRedirectDelaySec, 9);

    const raw = {
      ...blankQuiz("X"),
      thankYouScreen: {
        ...blankQuiz("X").thankYouScreen,
        actions: Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, type: "custom", label: "L".repeat(200), style: "weird", icon: "hack", url: "https://x.io" })).concat([{ id: "bad", type: "nope" } as never]),
        nextSteps: ["1", "2", "3", "4", "5", "6"],
        autoRedirectDelaySec: 999,
        alignment: "diagonal",
      },
    };
    const clamped = parseQuizSchema(raw).thankYouScreen;
    assert.equal(clamped.actions?.length, 4);
    assert.equal(clamped.actions?.[0].label.length, 60);
    assert.equal(clamped.actions?.[0].style, "primary");
    assert.equal(clamped.actions?.[0].icon, undefined);
    assert.equal(clamped.nextSteps?.length, 4);
    assert.equal(clamped.autoRedirectDelaySec, 30);
    assert.equal(clamped.alignment, undefined);
    assert.equal(clampAutoRedirectDelay("x"), 6);
    assert.equal(clampAutoRedirectDelay(1), 3);
    pass("parseQuizSchema keeps legacy thankYouScreen untouched and persists/clamps all new fields");
  }

  // 3. URL sanitization and href builders
  {
    assert.equal(sanitizeExternalUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeExternalUrl("JaVaScRiPt:alert(1)"), null);
    assert.equal(sanitizeExternalUrl("data:text/html,<script>"), null);
    assert.equal(sanitizeExternalUrl("vbscript:x"), null);
    assert.equal(sanitizeExternalUrl("instagram.com/strike"), "https://instagram.com/strike");
    assert.equal(sanitizeExternalUrl("https://example.com/a"), "https://example.com/a");
    assert.equal(sanitizeExternalUrl("tel:+79001234567"), "tel:+79001234567");
    assert.equal(sanitizeExternalUrl("mailto:a@b.co"), "mailto:a@b.co");
    assert.equal(sanitizeExternalUrl("not a url"), null);
    assert.equal(sanitizeExternalUrl(""), null);

    assert.equal(
      buildThankYouActionHref({ type: "whatsapp", whatsappPhone: "+7 (900) 123-45-67", whatsappMessage: "Привет! Я из квиза" }),
      `https://wa.me/79001234567?text=${encodeURIComponent("Привет! Я из квиза")}`,
    );
    assert.equal(buildThankYouActionHref({ type: "whatsapp", whatsappPhone: "+7 900 123-45-67" }), "https://wa.me/79001234567");
    assert.equal(
      buildThankYouActionHref({ type: "whatsapp", whatsappPhone: "https://wa.me/79001234567", whatsappMessage: "Hi there" }),
      "https://wa.me/79001234567?text=Hi+there",
    );
    assert.equal(buildThankYouActionHref({ type: "whatsapp", whatsappPhone: "javascript:alert(1)" }), null);
    assert.equal(buildThankYouActionHref({ type: "whatsapp", whatsappPhone: "12" }), null);
    assert.equal(buildThankYouActionHref({ type: "telegram", telegramUsername: "@strike_team" }), "https://t.me/strike_team");
    assert.equal(buildThankYouActionHref({ type: "telegram", telegramUsername: "strike_team" }), "https://t.me/strike_team");
    assert.equal(buildThankYouActionHref({ type: "telegram", telegramUsername: "https://t.me/strike_team" }), "https://t.me/strike_team");
    assert.equal(buildThankYouActionHref({ type: "instagram", url: "@strike.studio" }), "https://instagram.com/strike.studio");
    assert.equal(buildThankYouActionHref({ type: "instagram", url: "https://instagram.com/strike" }), "https://instagram.com/strike");
    assert.equal(buildThankYouActionHref({ type: "website", url: "example.com/portfolio" }), "https://example.com/portfolio");
    assert.equal(buildThankYouActionHref({ type: "custom", url: "javascript:alert(1)" }), null);
    assert.equal(buildThankYouActionHref({ type: "custom", url: "data:text/html;base64,AAAA" }), null);

    assert.equal(buildSocialLinkHref({ network: "instagram", url: "@strike" }), "https://instagram.com/strike");
    assert.equal(buildSocialLinkHref({ network: "tiktok", url: "@strike" }), "https://www.tiktok.com/@strike");
    assert.equal(buildSocialLinkHref({ network: "youtube", url: "@strike" }), "https://www.youtube.com/@strike");
    assert.equal(buildSocialLinkHref({ network: "website", url: "javascript:1" }), null);
    assert.equal(createActionPreset("whatsapp", true).style, "primary");
    assert.equal(createActionPreset("telegram", false).style, "secondary");
    pass("sanitizeExternalUrl blocks javascript:/data:/vbscript: and href builders produce safe WhatsApp, Telegram, Instagram and social links");
  }

  // 4. Channel hint + localized strings for all 16 languages
  {
    assert.equal(formatChannelHintText("Проверьте {channel} — готово", "WhatsApp", "ru"), "Проверьте WhatsApp — готово");
    assert.equal(formatChannelHintText("", "Telegram", "en"), "Check Telegram — details are on their way");
    assert.equal(formatChannelHintText("Check {channel}", null, "en"), THANK_YOU_I18N.en.channelHintGeneric);
    assert.equal(formatChannelHintText("Just wait for us", null, "en"), "Just wait for us");
    assert.equal(/\{channel\}/.test(formatChannelHintText(undefined, "", "de")), false);
    assert.equal(formatRedirectCountdown(5, "en"), "Redirecting in 5s…");

    assert.equal(Object.keys(THANK_YOU_I18N).length, SITE_LANGUAGES.length);
    for (const lang of SITE_LANGUAGES) {
      const strings = THANK_YOU_I18N[lang.code];
      assert.ok(strings, `Missing thank-you strings for ${lang.code}`);
      const values = [strings.channelHintTemplate, strings.channelHintGeneric, strings.nextStepsDefaultTitle, ...strings.defaultNextSteps, strings.socialDefaultTitle, strings.redirectCountdownTemplate, strings.redirectOpenNow, strings.redirectCancel, strings.redirectEditorPreviewTemplate, strings.successBadgeAria];
      for (const value of values) {
        assert.ok(value.trim().length > 0, `Empty string in ${lang.code}`);
        if (lang.code !== "ru" && lang.code !== "uk") assert.equal(/[\u0400-\u04FF]/.test(value), false, `Cyrillic leak in ${lang.code}: ${value}`);
      }
      assert.ok(strings.channelHintTemplate.includes("{channel}"), `No {channel} in ${lang.code}`);
      assert.equal(strings.channelHintGeneric.includes("{channel}"), false);
      assert.ok(strings.redirectCountdownTemplate.includes("{sec}"), `No {sec} in ${lang.code}`);
      assert.ok(strings.redirectEditorPreviewTemplate.includes("{sec}") && strings.redirectEditorPreviewTemplate.includes("{host}"));
    }
    pass("formatChannelHintText substitutes {channel}, never leaks the placeholder, and all 16 languages are complete without Cyrillic leaks");
  }

  // 5. Translation keeps URLs/phones/icons and translates texts
  {
    const draft = parseQuizSchema(richThanks());
    const input = { title: "T", subtitle: "", seo: emptySeo("T"), draft };
    const fields = extractQuizTranslatableFields(input);
    for (const key of [
      "thankYouScreen.actions.0.label",
      "thankYouScreen.actions.0.whatsappMessage",
      "thankYouScreen.nextStepsTitle",
      "thankYouScreen.nextSteps.2",
      "thankYouScreen.channelHintTemplate",
      "thankYouScreen.expertMessage",
      "thankYouScreen.socialLinksTitle",
    ]) {
      assert.ok(fields[key], `Missing translatable field ${key}`);
    }
    assert.equal(fields["thankYouScreen.actions.1.telegramUsername"], undefined);
    assert.equal(fields["thankYouScreen.autoRedirectUrl"], undefined);

    const translated: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields)) translated[key] = `EN ${value}`.replace("Проверьте {channel}", "Check {channel}");
    const applied = applyQuizTranslations(input, translated, "en").draft.thankYouScreen;
    assert.equal(applied.actions?.[0].label, "EN Написать в WhatsApp");
    assert.equal(applied.actions?.[0].whatsappMessage, "EN Привет! Я оставил заявку");
    assert.equal(applied.actions?.[0].whatsappPhone, "+7 (900) 123-45-67");
    assert.equal(applied.actions?.[1].telegramUsername, "@strike_team");
    assert.equal(applied.actions?.[1].icon, "telegram");
    assert.equal(applied.nextSteps?.[1], "EN Шаг два");
    assert.ok(applied.channelHintTemplate?.includes("{channel}"));
    assert.equal(applied.expertMessage, "EN Отвечу лично в течение часа");
    assert.equal(applied.socialLinksTitle, "EN Наши работы");
    assert.equal(applied.socialLinks?.[0].url, "@strike");
    assert.equal(applied.autoRedirectUrl, "https://example.com/next");
    assert.equal(applied.autoRedirectDelaySec, 9);
    assert.equal(applied.alignment, "left");
    pass("translate extracts/applies all new thank-you texts while keeping links, phones, icons, delay and {channel}");
  }

  // 6. transfer-site deep clones all thank-you fields
  {
    const schema = parseQuizSchema(richThanks());
    const source: SourceSiteRow = {
      id: "s1",
      user_id: "u1",
      slug: "thanks",
      title: "Thanks",
      status: "published",
      draft_schema: schema,
      published_schema: schema,
      seo_config: emptySeo("Thanks"),
    };
    for (const includeIntegrations of [false, true]) {
      const cloned = buildClonedSitePayload(source, { recipientUserId: "u2", newSlug: "thanks-copy", includeIntegrations });
      const copy = (cloned.draft_schema as typeof schema).thankYouScreen;
      assert.deepEqual(copy, schema.thankYouScreen);
      assert.notEqual(copy.actions, schema.thankYouScreen.actions);
      assert.notEqual(copy.actions?.[0], schema.thankYouScreen.actions?.[0]);
      assert.notEqual(copy.nextSteps, schema.thankYouScreen.nextSteps);
      assert.notEqual(copy.socialLinks, schema.thankYouScreen.socialLinks);
    }
    pass("buildClonedSitePayload deep-clones every thankYouScreen field regardless of includeIntegrations");
  }

  console.log(`\nALL ${passed} THANK-YOU TESTS PASSED`);
}

runTests();
