import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { emptyDocument, readDocument, type LandingRecord } from "@/lib/landing-types";
import { answerFormatLine } from "@/lib/sites/answer-files";
import { adaptContactCta, resolveMessengerOptions } from "@/lib/sites/contact-channels";
import { detectCurrency } from "@/lib/sites/currency";
import {
  DEFAULT_SITE_LANGUAGE,
  SITE_DICTIONARIES,
  SITE_LANGUAGES,
  detectPromptLanguage,
  formatLocalizedBytes,
  formatLocalizedDate,
  formatQuestionCount,
  formatQuestionNumber,
  formatQuizMicroText,
  formatStepOfTotal,
  formatStepsLeft,
  formatStepsLeftPrefix,
  getSiteDirection,
  isSiteLanguage,
  normalizeSiteLanguage,
  replaceMicroQuestionCount,
  type SiteLanguage,
} from "@/lib/sites/i18n";
import { computeQuizResult, formatValue } from "@/lib/sites/quiz-calculator";
import { polishGeneratedQuiz } from "@/lib/sites/quiz-polish";
import { blankQuiz, parseQuizSchema, resolveCalculating, emptySeo } from "@/lib/sites/quiz-schema";
import { readCardPreview } from "@/lib/sites/site-preview";
import {
  applyLandingTranslations,
  applyQuizTranslations,
  extractLandingTranslatableFields,
  extractQuizTranslatableFields,
  validateTranslatedLanding,
  validateTranslatedQuiz,
} from "@/lib/sites/translate";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. All 16 required languages exist with complete, non-empty dictionaries, direction metadata, and zero Cyrillic leaks in non-Cyrillic locales
  {
    const required: SiteLanguage[] = [
      "ru",
      "en",
      "ka",
      "uk",
      "de",
      "es",
      "fr",
      "tr",
      "pl",
      "it",
      "sk",
      "cs",
      "pt",
      "ar",
      "nl",
      "sv",
    ];
    for (const code of required) {
      assert.equal(isSiteLanguage(code), true, `Missing language in SITE_LANGUAGES: ${code}`);
      assert.ok(SITE_DICTIONARIES[code], `Missing dictionary for: ${code}`);
    }
    assert.equal(SITE_LANGUAGES.length >= 16, true);
    assert.equal(getSiteDirection("ar"), "rtl");
    assert.equal(getSiteDirection("sk"), "ltr");
    assert.equal(getSiteDirection("ru"), "ltr");

    const baseKeys = Object.keys(SITE_DICTIONARIES.ru).sort();
    for (const lang of SITE_LANGUAGES) {
      const dict = SITE_DICTIONARIES[lang.code];
      assert.deepEqual(Object.keys(dict).sort(), baseKeys, `Key mismatch in ${lang.code}`);
      for (const key of baseKeys) {
        const value = dict[key as keyof typeof dict];
        if (typeof value === "string") {
          assert.ok(value.trim().length > 0, `Empty string in ${lang.code}.${key}`);
          if (lang.code !== "ru" && lang.code !== "uk") {
            assert.equal(/[\u0400-\u04FF]/.test(value), false, `Cyrillic leak in ${lang.code}.${key}: ${value}`);
          }
        } else if (Array.isArray(value)) {
          assert.ok(value.length >= 3, `Array too short in ${lang.code}.${key}`);
          for (const item of value) {
            if (typeof item === "string") {
              assert.ok(item.trim().length > 0, `Empty array item in ${lang.code}.${key}`);
              if (lang.code !== "ru" && lang.code !== "uk") {
                assert.equal(/[\u0400-\u04FF]/.test(item), false, `Cyrillic leak in ${lang.code}.${key}: ${item}`);
              }
            }
          }
        }
      }
    }
    pass("All 10+ language dictionaries have complete keys, non-empty strings, and zero Cyrillic leaks in non-Cyrillic languages");
  }

  // 2. Counter pluralization & formatting across languages
  {
    assert.equal(formatQuestionCount(1, "ru"), "1 вопрос");
    assert.equal(formatQuestionCount(2, "ru"), "2 вопроса");
    assert.equal(formatQuestionCount(4, "ru"), "4 вопроса");
    assert.equal(formatQuestionCount(5, "ru"), "5 вопросов");
    assert.equal(formatQuestionCount(11, "ru"), "11 вопросов");
    assert.equal(formatQuestionCount(21, "ru"), "21 вопрос");

    assert.equal(formatStepsLeft(1, "ru"), "1 шаг");
    assert.equal(formatStepsLeft(2, "ru"), "2 шага");
    assert.equal(formatStepsLeft(5, "ru"), "5 шагов");

    assert.equal(formatQuestionCount(1, "uk"), "1 питання");
    assert.equal(formatQuestionCount(4, "uk"), "4 питання");
    assert.equal(formatQuestionCount(5, "uk"), "5 питань");

    assert.equal(formatQuestionCount(1, "pl"), "1 pytanie");
    assert.equal(formatQuestionCount(4, "pl"), "4 pytania");
    assert.equal(formatQuestionCount(5, "pl"), "5 pytań");

    assert.equal(formatQuestionCount(1, "en"), "1 question");
    assert.equal(formatQuestionCount(4, "en"), "4 questions");
    assert.equal(formatStepsLeft(1, "en"), "1 step");
    assert.equal(formatStepsLeft(3, "en"), "3 steps");

    assert.equal(formatQuestionCount(4, "ka"), "4 კითხვა");
    assert.equal(formatStepsLeft(3, "ka"), "3 ნაბიჯი");

    assert.equal(formatStepOfTotal(2, 5, "ru"), "Шаг 2 из 5");
    assert.equal(formatStepOfTotal(2, 5, "en"), "Step 2 of 5");
    assert.equal(formatStepOfTotal(2, 5, "ka"), "ნაბიჯი 2 / 5");
    assert.equal(formatQuestionNumber(3, "en"), "Question 3");
    assert.equal(formatStepsLeftPrefix(3, "en"), "3 steps left · ");
    assert.equal(formatQuizMicroText(4, "ru"), "4 вопроса · займёт 45 сек");
    assert.equal(formatQuizMicroText(4, "en"), "4 questions · takes 45 sec");
    assert.equal(replaceMicroQuestionCount("3 questions · takes 45 sec", 6, "en"), "6 questions · takes 45 sec");

    // Slovak & Czech (1 / 2-4 / 5+)
    assert.equal(formatQuestionCount(1, "sk"), "1 otázka");
    assert.equal(formatQuestionCount(4, "sk"), "4 otázky");
    assert.equal(formatQuestionCount(5, "sk"), "5 otázok");
    assert.equal(formatQuizMicroText(4, "sk"), "4 otázky · zaberie 45 sek");
    assert.equal(replaceMicroQuestionCount("3 otázky · zaberie 45 sek", 6, "sk"), "6 otázok · zaberie 45 sek");

    assert.equal(formatQuestionCount(1, "cs"), "1 otázka");
    assert.equal(formatQuestionCount(4, "cs"), "4 otázky");
    assert.equal(formatQuestionCount(5, "cs"), "5 otázek");
    assert.equal(formatStepOfTotal(2, 5, "cs"), "Krok 2 z 5");

    // Portuguese, Dutch, Swedish
    assert.equal(formatQuestionCount(1, "pt"), "1 pergunta");
    assert.equal(formatQuestionCount(4, "pt"), "4 perguntas");
    assert.equal(formatQuestionCount(1, "nl"), "1 vraag");
    assert.equal(formatQuestionCount(4, "nl"), "4 vragen");
    assert.equal(formatQuestionCount(1, "sv"), "1 fråga");
    assert.equal(formatQuestionCount(4, "sv"), "4 frågor");

    // Arabic (singular 1 / plural 2-10 / compound 11+)
    assert.equal(formatQuestionCount(1, "ar"), "1 سؤال");
    assert.equal(formatQuestionCount(4, "ar"), "4 أسئلة");
    assert.equal(formatQuestionCount(12, "ar"), "12 سؤالاً");
    assert.equal(formatStepsLeft(3, "ar"), "3 خطوات");
    assert.equal(formatStepOfTotal(2, 5, "ar"), "الخطوة 2 من 5");

    assert.equal(formatLocalizedBytes(2048, "en"), "2 KB");
    assert.equal(formatLocalizedBytes(2048, "ru"), "2 КБ");
    assert.equal(formatLocalizedDate("2026-12-09", "en"), "12/09/2026");
    assert.equal(formatLocalizedDate("2026-12-09", "ru"), "09.12.2026");
    assert.equal(answerFormatLine("images", "en"), "JPG, PNG, WEBP · up to 10 MB");
    assert.equal(answerFormatLine("images", "ka"), "JPG, PNG, WEBP · 10 მბ-მდე");
    assert.equal(answerFormatLine("images", "sk"), "JPG, PNG, WEBP · do 10 MB");
    assert.equal(answerFormatLine("images", "ar"), "JPG, PNG, WEBP · حتى 10 ميجابايت");
    pass("Pluralization and localized formatting for counters, dates, bytes, and file hints work accurately");
  }

  // 3. Language detection from prompt & normalization
  {
    assert.equal(normalizeSiteLanguage(undefined), DEFAULT_SITE_LANGUAGE);
    assert.equal(normalizeSiteLanguage("en-US"), "en");
    assert.equal(normalizeSiteLanguage("ka_GE"), "ka");
    assert.equal(normalizeSiteLanguage("unknown"), "ru");

    assert.equal(detectPromptLanguage("Квиз по подбору вилл на Бали с расчётом доходности"), "ru");
    assert.equal(detectPromptLanguage("Квіз для стоматологічної клініки в Києві та розрахунок вартості"), "uk");
    assert.equal(detectPromptLanguage("უძრავი ქონების შერჩევის ქვიზი თბილისში შემოსავლიანობის გათვლით"), "ka");
    assert.equal(detectPromptLanguage("Real estate ROI quiz for luxury villas with instant estimate"), "en");
    assert.equal(detectPromptLanguage("Immobilien Rechner für Wohnung und Haus mit Kostenanalyse"), "de");
    assert.equal(detectPromptLanguage("Cuestionario para calcular el presupuesto de reforma en tu casa"), "es");
    assert.equal(detectPromptLanguage("Quiz pour calculer le devis de rénovation de votre maison"), "fr");
    assert.equal(detectPromptLanguage("Emlak yatırımı için bütçe ve getiri hesaplama testi"), "tr");
    assert.equal(detectPromptLanguage("Quiz wyceny remontu mieszkania i kosztorysu dla klientów"), "pl");
    assert.equal(detectPromptLanguage("Quiz per calcolare il preventivo di ristrutturazione casa"), "it");
    assert.equal(detectPromptLanguage("Kvíz pre výpočet ceny rekonštrukcie bytu v Bratislave s odhadom rozpočtu"), "sk");
    assert.equal(detectPromptLanguage("Kvíz pro výpočet ceny rekonstrukce bytu v Praze s odhadem rozpočtu"), "cs");
    assert.equal(detectPromptLanguage("Quiz para calcular o orçamento de reforma da sua casa com estimativa"), "pt");
    assert.equal(detectPromptLanguage("استبيان لحساب تكلفة تصميم وتجديد الفيلا في دبي خلال دقيقة"), "ar");
    assert.equal(detectPromptLanguage("Quiz om de offerte voor verbouwing van uw woning in Nederland te berekenen"), "nl");
    assert.equal(detectPromptLanguage("Quiz för att beräkna pris och offert för renovering av bostad i Stockholm"), "sv");
    assert.equal(normalizeSiteLanguage("sk-SK"), "sk");
    assert.equal(normalizeSiteLanguage("pt_BR"), "pt");
    assert.equal(normalizeSiteLanguage("ar-AE"), "ar");
    pass("Prompt language auto-detection and locale normalization cover all 16 supported languages");
  }

  // 4. Backward compatibility for existing sites without `language` + non-RU defaults & currency/channels
  {
    const legacyQuiz = parseQuizSchema({
      startScreen: { headline: "Старый квиз" },
      steps: [{ id: "s1", title: "Вопрос 1", type: "single_choice", options: [{ id: "o1", label: "Да" }] }],
    });
    assert.equal(legacyQuiz.language, "ru");

    const legacyDoc = readDocument({ sections: [] });
    assert.equal(legacyDoc.language, "ru");

    const legacyPreview = readCardPreview({ bullets: { sections: [] } }, "Old Site", "landing");
    assert.equal(legacyPreview.language, "ru");

    const enQuiz = blankQuiz("Luxury Villas", "en");
    assert.equal(enQuiz.language, "en");
    assert.equal(enQuiz.startScreen.ctaText, "Start");
    assert.equal(resolveMessengerOptions(enQuiz.leadScreen, "en")[2]?.label, "Call");
    assert.equal(adaptContactCta("Get report via WhatsApp", "Call", resolveMessengerOptions(enQuiz.leadScreen, "en")), "Get report via Call");
    assert.equal(resolveCalculating(undefined, "en").title, SITE_DICTIONARIES.en.calculatingTitle);

    const kaQuiz = blankQuiz("ვილები", "ka");
    assert.equal(kaQuiz.language, "ka");
    assert.equal(kaQuiz.startScreen.ctaText, "დაწყება");
    assert.equal(resolveMessengerOptions(kaQuiz.leadScreen, "ka")[2]?.label, "ზარი");
    assert.equal(detectCurrency("Renovation in Tbilisi", "ka").symbol, "₾");
    assert.equal(detectCurrency("Rekonstrukce bytu v Praze", "cs").symbol, "Kč");
    assert.equal(detectCurrency("Villas in Dubai, AED", "ar").symbol, "AED");
    assert.equal(detectCurrency("فلل فاخرة في دبي", "ar").symbol, "AED");
    assert.equal(detectCurrency("Инвестиции в недвижимость Дубая", "ru").symbol, "$");
    assert.equal(detectCurrency("Orçamento R$ 500 mil", "pt").symbol, "R$");
    assert.equal(detectCurrency("تطوير عقاري في الرياض", "ar").symbol, "SAR");
    assert.equal(detectCurrency("Reforma em São Paulo", "pt").symbol, "R$");
    assert.equal(detectCurrency("Renovering i Stockholm", "sv").symbol, "kr");
    assert.equal(formatValue(2_500_000, "currency", { symbol: "$", position: "before", decimals: 0 }, "en"), "$2.5 M");

    const skQuiz = blankQuiz("Rekonštrukcia bytu", "sk");
    assert.equal(skQuiz.language, "sk");
    assert.equal(skQuiz.startScreen.ctaText, "Začať");
    assert.equal(resolveMessengerOptions(skQuiz.leadScreen, "sk")[2]?.label, "Telefonát");

    const arQuiz = blankQuiz("تصميم فيلا", "ar");
    assert.equal(arQuiz.language, "ar");
    assert.equal(arQuiz.startScreen.ctaText, "ابدأ الآن");
    assert.equal(resolveMessengerOptions(arQuiz.leadScreen, "ar")[2]?.label, "مكالمة");

    const polishedEn = polishGeneratedQuiz(enQuiz, "Luxury villa investment quiz", "Luxury Villas", "en");
    assert.equal(polishedEn.schema.language, "en");
    assert.equal(/вопрос/i.test(polishedEn.schema.startScreen.ctaMicroText.text), false);
    pass("Legacy schemas default safely to 'ru' and non-Russian quizzes never leak Russian defaults");
  }

  // 5. Full quiz & landing translation extraction, application, and validation
  {
    const quiz = blankQuiz("Ремонт квартир", "ru");
    quiz.startScreen.brand.name = "StrikeBuild";
    quiz.startScreen.media.url = "https://cdn.example.com/hero.jpg";
    quiz.startScreen.headline = "Рассчитайте смету ремонта ==за 1 минуту==";
    quiz.leadScreen.messengerOptions = [
      { id: "whatsapp", label: "WhatsApp" },
      { id: "phone", label: "Звонок" },
    ];
    quiz.resultPreview = {
      ...quiz.resultPreview,
      enabled: true,
      defaultHeadline: "Ориентир по {{budget}}",
      kpis: [{ id: "k1", valueExpr: "=budget", label: "Бюджет", format: "currency", accent: true }],
      table: {
        columns: [
          { key: "stage", label: "Этап", format: "text", align: "left" },
          { key: "sum", label: "Сумма", format: "currency", align: "right" },
        ],
        rows: [
          { id: "r1", cells: { stage: "Черновые работы", sum: "=budget * 0.4" }, locked: false },
          { id: "r2", cells: { stage: "Чистовая отделка", sum: "=budget * 0.6" }, locked: true },
        ],
      },
    };
    quiz.footer = {
      enabled: true,
      companyName: "StrikeBuild LLC",
      legalDetails: "ИНН 1234567890",
      contactInfo: "hello@strikebuild.io",
      disclaimer: "Не является офертой",
      links: [
        { id: "l1", label: "Политика", mode: "modal", url: "", content: "Текст политики" },
        { id: "l2", label: "Сайт", mode: "url", url: "https://strikebuild.io", content: "" },
      ],
    };

    const seo = { ...emptySeo("Ремонт квартир"), description: "Смета за минуту" };
    const fields = extractQuizTranslatableFields({ title: "Ремонт квартир", subtitle: "Под ключ", seo, draft: quiz });

    // Excluded invariant fields
    assert.equal("startScreen.brand.name" in fields, false);
    assert.equal("footer.companyName" in fields, false);
    assert.equal("leadScreen.messengerOptions.0" in fields, false); // WhatsApp excluded
    assert.equal(fields["leadScreen.messengerOptions.1"], "Звонок"); // Phone label included
    assert.equal("resultPreview.table.rows.0.cells.sum" in fields, false); // Formula excluded
    assert.equal(fields["resultPreview.table.rows.0.cells.stage"], "Черновые работы");

    // Mock full translation into English
    const translatedFields: Record<string, string> = {};
    for (const [key, val] of Object.entries(fields)) {
      if (key === "startScreen.headline") translatedFields[key] = "Calculate your renovation cost ==in 1 minute==";
      else if (key === "startScreen.ctaMicroText") translatedFields[key] = "3 questions · takes 45 sec";
      else if (key === "resultPreview.defaultHeadline") translatedFields[key] = "Estimate for {{budget}}";
      else translatedFields[key] = `[EN] ${val}`;
    }

    const applied = applyQuizTranslations({ title: "Ремонт квартир", subtitle: "Под ключ", seo, draft: quiz }, translatedFields, "en");
    const validation = validateTranslatedQuiz(quiz, applied.draft, "en");
    assert.equal(validation.ok, true, validation.ok ? "" : validation.reason);
    assert.equal(applied.draft.language, "en");
    assert.equal(applied.draft.startScreen.brand.name, "StrikeBuild");
    assert.equal(applied.draft.startScreen.media.url, "https://cdn.example.com/hero.jpg");
    assert.equal(applied.draft.resultPreview.table?.rows[0]?.cells.sum, "=budget * 0.4");
    assert.equal(applied.draft.resultPreview.table?.rows[1]?.locked, true);
    assert.equal(applied.draft.footer.companyName, "StrikeBuild LLC");
    assert.equal(applied.draft.footer.links?.[1]?.url, "https://strikebuild.io");
    assert.equal(applied.draft.consultant.aiVoiceLocale, "en");
    assert.equal(computeQuizResult(applied.draft, {}, { useSampleFallback: true }).kpis[0]?.label, "[EN] Бюджет");

    // Reject dropped placeholder {{budget}}
    const broken = { ...translatedFields, "resultPreview.defaultHeadline": "Estimate without variable" };
    assert.throws(() => applyQuizTranslations({ title: "Ремонт квартир", subtitle: "Под ключ", seo, draft: quiz }, broken, "en"));

    // Reject missing key
    const incomplete = { ...translatedFields };
    delete incomplete["leadScreen.ctaText"];
    assert.throws(() => applyQuizTranslations({ title: "Ремонт квартир", subtitle: "Под ключ", seo, draft: quiz }, incomplete, "en"));

    // Landing translation round-trip
    const landing: LandingRecord = {
      id: "l1",
      slug: "demo",
      title: "Ремонт",
      subtitle: "Под ключ",
      imageUrl: null,
      agentId: null,
      agentName: null,
      captureMode: "chat",
      welcomeMessage: "Привет!",
      successMessage: "Спасибо!",
      crmConfig: { enabled: true, pipelineId: null, stageId: null, dedupeOpenDeal: false, emailSequenceId: null },
      createdAt: "2026-12-09T00:00:00Z",
      document: {
        ...emptyDocument("prompt", "ru"),
        sections: [
          {
            type: "hero",
            content: {
              eyebrow: "Студия",
              headline: "Ремонт за 45 дней",
              text: "Смета и договор",
              primaryCta: "Рассчитать",
              secondaryCta: "",
              items: [{ title: "Гарантия", text: "3 года", meta: "100%" }],
            },
          },
        ],
      },
    };
    const landingFields = extractLandingTranslatableFields(landing);
    const landingTranslatedMap = Object.fromEntries(Object.entries(landingFields).map(([k, v]) => [k, `[KA] ${v}`]));
    const translatedLanding = applyLandingTranslations(landing, landingTranslatedMap, "ka");
    const landingCheck = validateTranslatedLanding(landing, translatedLanding, "ka");
    assert.equal(landingCheck.ok, true);
    assert.equal(translatedLanding.document.language, "ka");
    assert.equal(translatedLanding.document.sections[0]?.content.headline, "[KA] Ремонт за 45 дней");

    // Slovak and Arabic quiz & landing round-trip
    const skApplied = applyQuizTranslations(
      { title: "Ремонт квартир", subtitle: "Под ключ", seo, draft: quiz },
      Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [
          k,
          k === "resultPreview.defaultHeadline" ? "Odhad pre {{budget}}" : k === "startScreen.headline" ? "Cena ==za minútu==" : `[SK] ${v}`,
        ]),
      ),
      "sk",
    );
    assert.equal(validateTranslatedQuiz(quiz, skApplied.draft, "sk").ok, true);
    assert.equal(skApplied.draft.language, "sk");

    const arLandingMap = Object.fromEntries(Object.entries(landingFields).map(([k, v]) => [k, `[AR] ${v}`]));
    const arLanding = applyLandingTranslations(landing, arLandingMap, "ar");
    assert.equal(validateTranslatedLanding(landing, arLanding, "ar").ok, true);
    assert.equal(arLanding.document.language, "ar");
    pass("Translation extractor, placeholder/structure validator, and round-trip merger work for quizzes and landings");
  }

  // 6. Powered by STRIKE badge remains invariant and untranslated
  {
    const badgeSource = fs.readFileSync(path.resolve("src/components/shared/strike-powered-badge.tsx"), "utf8");
    assert.ok(badgeSource.includes("Powered by"), "STRIKE badge must keep 'Powered by'");
    assert.ok(badgeSource.includes("STRIKE"), "STRIKE badge must keep 'STRIKE'");
    assert.ok(badgeSource.includes('dir="ltr"'), "STRIKE badge must stay LTR even on RTL pages");
    assert.equal(badgeSource.includes("i18n"), false, "STRIKE badge must not depend on i18n");
    pass("Powered by STRIKE badge remains invariant and untranslated");
  }

  // 7. Public render components must not contain hardcoded Cyrillic UI copy
  {
    const publicFiles = [
      "src/components/sites/published-site.tsx",
      "src/components/sites/start-screen.tsx",
      "src/components/sites/quiz-runner.tsx",
      "src/components/sites/result-preview.tsx",
      "src/components/sites/step-consultant.tsx",
      "src/components/landing-view.tsx",
      "src/components/landing-widget.tsx",
    ];
    for (const rel of publicFiles) {
      const content = fs.readFileSync(path.resolve(rel), "utf8");
      // Strip single-line // comments and /* */ block comments before scanning for Cyrillic string literals
      const stripped = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      const matches = stripped.match(/["'`>][^"'`<\n]*[\u0400-\u04FF][^"'`<\n]*["'`<]/g) ?? [];
      assert.equal(matches.length, 0, `Unexpected Cyrillic literal in ${rel}: ${JSON.stringify(matches)}`);
    }
    pass("Public render components contain zero hardcoded Cyrillic UI strings");
  }

  console.log(`\nALL ${passed} MULTILINGUAL & TRANSLATION TESTS PASSED`);
}

runTests();
