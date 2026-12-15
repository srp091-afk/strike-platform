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
  PRIMARY_DEMO_LANGUAGE_CODES,
  PRIMARY_DEMO_LANGUAGES,
  resolveDemoLangFromAcceptLanguage,
  searchDemoLanguages,
  type DemoLanguageCode,
} from "../demo-i18n";
import {
  resolveBackchannelPhrases,
  resolveSilenceReengagePhrases,
  resolveThinkingFillerPhrases,
} from "../fillers";
import {
  DEFAULT_VOICE_BACKCHANNELING,
  DEFAULT_VOICE_SILENCE_REENGAGE,
  DEFAULT_VOICE_THINKING_FILLERS,
} from "../types";
import { resolveMicButtonVisualState } from "../widget-message";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. All 40 languages exist with complete metadata, primary row, and RTL for Arabic + Hebrew
  {
    const requiredCodes: readonly DemoLanguageCode[] = [
      "en", "ru", "de", "es", "fr",
      "pl", "sk", "cs", "ka", "pt", "it", "lt", "tr", "ar",
      "uk", "kk", "uz", "az", "hy", "ro", "hu", "bg", "hr", "sr", "lv", "et",
      "nl", "el", "sv", "no", "da", "fi", "he",
      "zh", "ja", "ko", "hi", "th", "vi", "id",
    ];

    assert.equal(DEMO_LANGUAGE_CODES.length, 40);
    assert.equal(DEMO_LANGUAGES.length, 40);
    assert.deepEqual(PRIMARY_DEMO_LANGUAGE_CODES, ["en", "ru", "de", "es", "fr"]);
    assert.equal(PRIMARY_DEMO_LANGUAGES.length, 5);

    const rtlCodes = new Set<DemoLanguageCode>(["ar", "he"]);
    for (const code of requiredCodes) {
      assert.equal(isDemoLanguageCode(code), true, `Missing code: ${code}`);
      const option = DEMO_LANGUAGES.find((entry) => entry.code === code);
      assert.ok(option, `Missing language option for ${code}`);
      assert.ok(option.shortCode.length >= 2);
      assert.ok(option.nativeName.trim().length > 0);
      assert.ok(option.englishName.trim().length > 0);
      assert.ok(option.searchTerms.length >= 2);
      assert.ok(/^[a-z]{2}-[A-Z]{2}$/.test(option.bcp47), `Invalid BCP-47 tag: ${option.bcp47}`);
      const expectedDir = rtlCodes.has(code) ? "rtl" : "ltr";
      assert.equal(option.dir, expectedDir);
      assert.equal(getDemoDirection(code), expectedDir);
    }
    pass("All 40 languages have complete metadata, 5 primary languages, and RTL for ar + he");
  }

  // 2. UI dictionaries are complete, non-empty, and free of Cyrillic leaks in non-Cyrillic locales
  {
    const baseKeys = Object.keys(DEMO_UI_DICTIONARIES.en).sort();
    assert.ok(baseKeys.length >= 38);
    const cyrillicLocales = new Set<DemoLanguageCode>(["ru", "uk", "kk", "bg", "sr"]);

    for (const code of DEMO_LANGUAGE_CODES) {
      const dict = getDemoDictionary(code);
      assert.deepEqual(Object.keys(dict).sort(), baseKeys, `Dictionary key mismatch for ${code}`);
      for (const key of baseKeys) {
        const value = dict[key as keyof typeof dict];
        assert.equal(typeof value, "string", `Expected string for ${code}.${key}`);
        assert.ok(value.trim().length > 0, `Empty string in ${code}.${key}`);
        if (!cyrillicLocales.has(code)) {
          assert.equal(/[\u0400-\u04FF]/.test(value), false, `Cyrillic leak in ${code}.${key}: ${value}`);
        }
      }
    }
    pass("All 40 UI dictionaries have identical keys, zero empty values, and zero Cyrillic leaks");
  }

  // 3. Search across English names, native names, diacritic-free queries, codes, and aliases
  {
    assert.equal(searchDemoLanguages("").length, 40);
    assert.equal(searchDemoLanguages("Georgian")[0]?.code, "ka");
    assert.equal(searchDemoLanguages("ქართული")[0]?.code, "ka");
    assert.equal(searchDemoLanguages("ka")[0]?.code, "ka");

    assert.equal(searchDemoLanguages("Czech")[0]?.code, "cs");
    assert.equal(searchDemoLanguages("Čeština")[0]?.code, "cs");
    assert.equal(searchDemoLanguages("cestina")[0]?.code, "cs");
    assert.equal(searchDemoLanguages("cz")[0]?.code, "cs");

    assert.equal(searchDemoLanguages("Ukrainian")[0]?.code, "uk");
    assert.equal(searchDemoLanguages("Українська")[0]?.code, "uk");
    assert.equal(searchDemoLanguages("ua")[0]?.code, "uk");

    assert.equal(searchDemoLanguages("Hebrew")[0]?.code, "he");
    assert.equal(searchDemoLanguages("עברית")[0]?.code, "he");
    assert.equal(searchDemoLanguages("il")[0]?.code, "he");

    assert.equal(searchDemoLanguages("francais")[0]?.code, "fr");
    assert.equal(searchDemoLanguages("kz")[0]?.code, "kk");
    assert.equal(searchDemoLanguages("zzqxnonexistent99").length, 0);
    pass("searchDemoLanguages matches English, native, diacritic-free, codes, and aliases accurately");
  }

  // 4. URL ?lang= normalization, aliases, case-insensitivity, regional tags, and Accept-Language parsing
  {
    assert.equal(parseDemoLangParam("en"), "en");
    assert.equal(parseDemoLangParam("TR"), "tr");
    assert.equal(parseDemoLangParam("  De  "), "de");
    assert.equal(parseDemoLangParam("en-US"), "en");
    assert.equal(parseDemoLangParam("pt_BR"), "pt");
    assert.equal(parseDemoLangParam("zh-CN"), "zh");
    assert.equal(parseDemoLangParam("nb-NO"), "no");
    assert.equal(parseDemoLangParam("uk-UA"), "uk");
    assert.equal(parseDemoLangParam("he-IL"), "he");
    assert.equal(parseDemoLangParam("ar-AE"), "ar");
    assert.equal(parseDemoLangParam("ka-GE"), "ka");

    // Aliases
    assert.equal(parseDemoLangParam("ua"), "uk");
    assert.equal(parseDemoLangParam("kz"), "kk");
    assert.equal(parseDemoLangParam("am"), "hy");
    assert.equal(parseDemoLangParam("il"), "he");
    assert.equal(parseDemoLangParam("gr"), "el");
    assert.equal(parseDemoLangParam("cz"), "cs");
    assert.equal(parseDemoLangParam("ge"), "ka");
    assert.equal(parseDemoLangParam("tur"), "tr");
    assert.equal(parseDemoLangParam("ara"), "ar");
    assert.equal(parseDemoLangParam(["", "sk-SK"]), "sk");

    // Unknown / empty
    assert.equal(parseDemoLangParam("xx"), null);
    assert.equal(parseDemoLangParam(""), null);
    assert.equal(parseDemoLangParam(null), null);
    assert.equal(parseDemoLangParam(undefined), null);

    assert.equal(resolveDemoLangFromAcceptLanguage("uk-UA,ru;q=0.9,en-US;q=0.8"), "uk");
    assert.equal(resolveDemoLangFromAcceptLanguage("he-IL,en;q=0.8"), "he");
    assert.equal(resolveDemoLangFromAcceptLanguage("xx-XX,yy;q=0.8"), null);
    pass("parseDemoLangParam and resolveDemoLangFromAcceptLanguage normalize all aliases and regional tags");
  }

  // 5. Deterministic greeting translation cache key generation
  {
    const base = buildDemoTranslationCacheKey({
      agentIdOrSlug: "k26rk2u7k",
      greetingText: "Здравствуйте! Чем могу помочь?",
      suggestedQuestions: ["Какие цены?", "Как записаться?"],
      targetLang: "uk",
    });
    const sameWithWhitespace = buildDemoTranslationCacheKey({
      agentIdOrSlug: "  K26RK2U7K ",
      greetingText: "  Здравствуйте!   Чем могу помочь? ",
      suggestedQuestions: [" Какие цены? ", "Как   записаться?"],
      targetLang: "uk",
    });
    assert.equal(base.cacheKey, sameWithWhitespace.cacheKey);
    assert.equal(base.sourceHash, sameWithWhitespace.sourceHash);
    assert.ok(base.cacheKey.startsWith("v1:k26rk2u7k:uk:"));

    const diffLang = buildDemoTranslationCacheKey({
      agentIdOrSlug: "k26rk2u7k",
      greetingText: "Здравствуйте! Чем могу помочь?",
      suggestedQuestions: ["Какие цены?", "Как записаться?"],
      targetLang: "he",
    });
    assert.notEqual(base.cacheKey, diffLang.cacheKey);
    assert.equal(base.sourceHash, diffLang.sourceHash);
    pass("buildDemoTranslationCacheKey produces deterministic keys for new and existing languages");
  }

  // 6. Language detection, LLM directive, mic labels, and English filler fallback for uncovered languages
  {
    assert.equal(
      isDemoContentAlreadyInLanguage({
        greetingText: "שלום, איך אוכל לעזור לך היום?",
        targetLang: "he",
      }),
      true,
    );
    assert.equal(
      isDemoContentAlreadyInLanguage({
        greetingText: "Вітаю! Чим можу допомогти?",
        targetLang: "uk",
      }),
      true,
    );
    assert.equal(
      isDemoContentAlreadyInLanguage({
        greetingText: "Здравствуйте! Чем я могу вам помочь?",
        targetLang: "uk",
        agentLanguage: "ru",
      }),
      false,
    );

    const directive = buildDemoLanguageSystemDirective("he");
    assert.ok(directive.includes("Hebrew"));
    assert.ok(directive.includes("עברית"));
    assert.ok(directive.includes("he"));

    const customIdle = resolveMicButtonVisualState({
      supported: true,
      isRecording: false,
      labels: { idle: getDemoDictionary("tr").micLabelIdle },
    });
    assert.equal(customIdle.label, "Konuşmak için dokunun");

    // Rare languages without dedicated filler banks fall back cleanly to English, while ru stays Russian
    const viFillers = resolveThinkingFillerPhrases({
      fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "vi",
    });
    assert.ok(viFillers.includes("Got it."));

    const etBackchannels = resolveBackchannelPhrases({
      backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "et",
    });
    assert.ok(etBackchannels.includes("Right.") || etBackchannels.includes("Uh-huh."));

    const jaReengage = resolveSilenceReengagePhrases({
      reengage: { ...DEFAULT_VOICE_SILENCE_REENGAGE, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ja",
    });
    assert.ok(jaReengage.includes("Are you still there?"));

    const ruFillers = resolveThinkingFillerPhrases({
      fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ru",
    });
    assert.ok(ruFillers.includes("Угу."));
    pass("Script detection, LLM directive, mic labels, and English filler fallback behave accurately");
  }

  console.log(`\nALL ${passed} DEMO I18N TESTS PASSED`);
}

runTests();
