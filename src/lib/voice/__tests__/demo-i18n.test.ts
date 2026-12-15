import assert from "node:assert/strict";

import {
  buildDemoLanguageSystemDirective,
  buildDemoTranslationCacheKey,
  DEMO_LANGUAGE_CODES,
  DEMO_LANGUAGES,
  DEMO_UI_DICTIONARIES,
  getDemoDictionary,
  getDemoDirection,
  isDemoContentAlreadyInLanguage,
  isDemoLanguageCode,
  parseDemoLangParam,
  resolveDemoLangFromAcceptLanguage,
  type DemoLanguageCode,
} from "../demo-i18n";
import { resolveMicButtonVisualState } from "../widget-message";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. All 14 required languages exist with exact codes, short codes, native names, and RTL metadata
  {
    const expected: Array<{ code: DemoLanguageCode; shortCode: string; nativeName: string; dir: "ltr" | "rtl" }> = [
      { code: "en", shortCode: "EN", nativeName: "English", dir: "ltr" },
      { code: "ru", shortCode: "RU", nativeName: "Русский", dir: "ltr" },
      { code: "de", shortCode: "DE", nativeName: "Deutsch", dir: "ltr" },
      { code: "es", shortCode: "ES", nativeName: "Español", dir: "ltr" },
      { code: "pl", shortCode: "PL", nativeName: "Polski", dir: "ltr" },
      { code: "sk", shortCode: "SK", nativeName: "Slovenčina", dir: "ltr" },
      { code: "cs", shortCode: "CS", nativeName: "Čeština", dir: "ltr" },
      { code: "ka", shortCode: "KA", nativeName: "ქართული", dir: "ltr" },
      { code: "pt", shortCode: "PT", nativeName: "Português", dir: "ltr" },
      { code: "it", shortCode: "IT", nativeName: "Italiano", dir: "ltr" },
      { code: "fr", shortCode: "FR", nativeName: "Français", dir: "ltr" },
      { code: "lt", shortCode: "LT", nativeName: "Lietuvių", dir: "ltr" },
      { code: "tr", shortCode: "TR", nativeName: "Türkçe", dir: "ltr" },
      { code: "ar", shortCode: "AR", nativeName: "العربية", dir: "rtl" },
    ];

    assert.equal(DEMO_LANGUAGE_CODES.length, 14);
    assert.equal(DEMO_LANGUAGES.length, 14);

    for (const item of expected) {
      assert.equal(isDemoLanguageCode(item.code), true);
      const option = DEMO_LANGUAGES.find((entry) => entry.code === item.code);
      assert.ok(option, `Missing language option for ${item.code}`);
      assert.equal(option.shortCode, item.shortCode);
      assert.equal(option.nativeName, item.nativeName);
      assert.equal(option.dir, item.dir);
      assert.equal(getDemoDirection(item.code), item.dir);
    }
    pass("All 14 languages have exact codes, short codes, native names, and RTL metadata for Arabic");
  }

  // 2. UI dictionaries are complete, non-empty, and free of Cyrillic leaks in non-Russian locales
  {
    const baseKeys = Object.keys(DEMO_UI_DICTIONARIES.en).sort();
    assert.ok(baseKeys.length >= 30);

    for (const code of DEMO_LANGUAGE_CODES) {
      const dict = getDemoDictionary(code);
      assert.deepEqual(Object.keys(dict).sort(), baseKeys, `Dictionary key mismatch for ${code}`);
      for (const key of baseKeys) {
        const value = dict[key as keyof typeof dict];
        assert.equal(typeof value, "string", `Expected string for ${code}.${key}`);
        assert.ok(value.trim().length > 0, `Empty string in ${code}.${key}`);
        if (code !== "ru") {
          assert.equal(/[\u0400-\u04FF]/.test(value), false, `Cyrillic leak in ${code}.${key}: ${value}`);
        }
      }
    }
    pass("All 14 UI dictionaries have identical keys, zero empty values, and zero Cyrillic leaks");
  }

  // 3. URL ?lang= normalization, aliases, case-insensitivity, regional tags, and Accept-Language parsing
  {
    assert.equal(parseDemoLangParam("en"), "en");
    assert.equal(parseDemoLangParam("TR"), "tr");
    assert.equal(parseDemoLangParam("  De  "), "de");
    assert.equal(parseDemoLangParam("en-US"), "en");
    assert.equal(parseDemoLangParam("pt_BR"), "pt");
    assert.equal(parseDemoLangParam("ar-AE"), "ar");
    assert.equal(parseDemoLangParam("ka-GE"), "ka");
    assert.equal(parseDemoLangParam("cz"), "cs");
    assert.equal(parseDemoLangParam("CZ"), "cs");
    assert.equal(parseDemoLangParam("cs-CZ"), "cs");
    assert.equal(parseDemoLangParam("ge"), "ka");
    assert.equal(parseDemoLangParam("tur"), "tr");
    assert.equal(parseDemoLangParam("ara"), "ar");
    assert.equal(parseDemoLangParam(["", "sk-SK"]), "sk");

    assert.equal(parseDemoLangParam("ua"), null);
    assert.equal(parseDemoLangParam("uk"), null);
    assert.equal(parseDemoLangParam("xx"), null);
    assert.equal(parseDemoLangParam(""), null);
    assert.equal(parseDemoLangParam(null), null);
    assert.equal(parseDemoLangParam(undefined), null);

    assert.equal(resolveDemoLangFromAcceptLanguage("uk-UA,ru;q=0.9,en-US;q=0.8"), "ru");
    assert.equal(resolveDemoLangFromAcceptLanguage("tr-TR,tr;q=0.9,en;q=0.8"), "tr");
    assert.equal(resolveDemoLangFromAcceptLanguage("ja-JP,ko;q=0.8"), null);
    pass("parseDemoLangParam and resolveDemoLangFromAcceptLanguage normalize aliases, case, and unknown codes safely");
  }

  // 4. Deterministic greeting translation cache key generation
  {
    const base = buildDemoTranslationCacheKey({
      agentIdOrSlug: "k26rk2u7k",
      greetingText: "Здравствуйте! Чем могу помочь?",
      suggestedQuestions: ["Какие цены?", "Как записаться?"],
      targetLang: "tr",
    });
    const sameWithWhitespace = buildDemoTranslationCacheKey({
      agentIdOrSlug: "  K26RK2U7K ",
      greetingText: "  Здравствуйте!   Чем могу помочь? ",
      suggestedQuestions: [" Какие цены? ", "Как   записаться?"],
      targetLang: "tr",
    });
    assert.equal(base.cacheKey, sameWithWhitespace.cacheKey);
    assert.equal(base.sourceHash, sameWithWhitespace.sourceHash);
    assert.ok(base.cacheKey.startsWith("v1:k26rk2u7k:tr:"));

    const diffLang = buildDemoTranslationCacheKey({
      agentIdOrSlug: "k26rk2u7k",
      greetingText: "Здравствуйте! Чем могу помочь?",
      suggestedQuestions: ["Какие цены?", "Как записаться?"],
      targetLang: "de",
    });
    assert.notEqual(base.cacheKey, diffLang.cacheKey);
    assert.equal(base.sourceHash, diffLang.sourceHash);

    const diffGreeting = buildDemoTranslationCacheKey({
      agentIdOrSlug: "k26rk2u7k",
      greetingText: "Добрый день! Чем помочь?",
      suggestedQuestions: ["Какие цены?", "Как записаться?"],
      targetLang: "tr",
    });
    assert.notEqual(base.sourceHash, diffGreeting.sourceHash);

    const diffQuestions = buildDemoTranslationCacheKey({
      agentIdOrSlug: "k26rk2u7k",
      greetingText: "Здравствуйте! Чем могу помочь?",
      suggestedQuestions: ["Какие цены?"],
      targetLang: "tr",
    });
    assert.notEqual(base.sourceHash, diffQuestions.sourceHash);
    pass("buildDemoTranslationCacheKey produces stable, collision-resistant keys sensitive to slug, lang, greeting, and chips");
  }

  // 5. Language detection skip check & LLM directive & mic button localization
  {
    assert.equal(
      isDemoContentAlreadyInLanguage({
        greetingText: "Здравствуйте! Чем я могу вам помочь?",
        suggestedQuestions: ["Сколько стоит?", "Какие сроки?"],
        targetLang: "ru",
      }),
      true,
    );
    assert.equal(
      isDemoContentAlreadyInLanguage({
        greetingText: "Здравствуйте! Чем я могу вам помочь?",
        suggestedQuestions: ["Сколько стоит?", "Какие сроки?"],
        targetLang: "tr",
        agentLanguage: "ru",
      }),
      false,
    );
    assert.equal(
      isDemoContentAlreadyInLanguage({
        greetingText: "مرحباً، كيف يمكنني مساعدتك اليوم؟",
        targetLang: "ar",
      }),
      true,
    );

    const directive = buildDemoLanguageSystemDirective("tr");
    assert.ok(directive.includes("Turkish"));
    assert.ok(directive.includes("Türkçe"));
    assert.ok(directive.includes("tr"));

    const customIdle = resolveMicButtonVisualState({
      supported: true,
      isRecording: false,
      labels: { idle: getDemoDictionary("tr").micLabelIdle },
    });
    assert.equal(customIdle.label, "Konuşmak için dokunun");
    assert.equal(customIdle.tooltip, "Konuşmak için dokunun");
    pass("isDemoContentAlreadyInLanguage, buildDemoLanguageSystemDirective, and localized mic button states work accurately");
  }

  console.log(`\nALL ${passed} DEMO I18N TESTS PASSED`);
}

runTests();
