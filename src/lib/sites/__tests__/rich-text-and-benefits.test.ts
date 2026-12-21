import assert from "node:assert/strict";

import {
  CONTACT_BENEFITS_TEMPLATES,
  CONTACT_BENEFITS_TEMPLATE_OPTIONS,
  MAX_CONTACT_BENEFITS,
  getContactBenefitsTemplate,
  resolveContactBenefitsLanguage,
} from "@/lib/sites/contact-benefits";
import { SITE_LANGUAGES } from "@/lib/sites/i18n";
import { blankQuiz, emptySeo, parseQuizSchema } from "@/lib/sites/quiz-schema";
import { parseInlineSegments, parseRichText } from "@/lib/sites/rich-text";
import {
  applyQuizTranslations,
  buildTranslationSystemPrompt,
  extractQuizTranslatableFields,
  validateTranslatedQuiz,
} from "@/lib/sites/translate";
import { buildClonedSitePayload, type SourceSiteRow } from "@/lib/sites/transfer-site";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. parseRichText & parseInlineSegments
  {
    // Empty / whitespace
    assert.deepEqual(parseRichText(""), []);
    assert.deepEqual(parseRichText("   \n\t\n  "), []);

    // Plain single-line text
    assert.deepEqual(parseRichText("Обычный подзаголовок без разметки"), [
      {
        type: "paragraph",
        lines: [[{ type: "text", text: "Обычный подзаголовок без разметки" }]],
      },
    ]);

    // Single newline -> two lines inside one paragraph
    assert.deepEqual(parseRichText("Первая строка\nВторая строка"), [
      {
        type: "paragraph",
        lines: [
          [{ type: "text", text: "Первая строка" }],
          [{ type: "text", text: "Вторая строка" }],
        ],
      },
    ]);

    // Blank line (\n\n, \r\n\r\n, whitespace line) -> separate paragraphs
    assert.deepEqual(parseRichText("Абзац 1\n\nАбзац 2\r\n  \r\nАбзац 3"), [
      { type: "paragraph", lines: [[{ type: "text", text: "Абзац 1" }]] },
      { type: "paragraph", lines: [[{ type: "text", text: "Абзац 2" }]] },
      { type: "paragraph", lines: [[{ type: "text", text: "Абзац 3" }]] },
    ]);

    // Bullet lists with all 5 markers and leading indentation merged into one list block
    const listInput = [
      "  - Первый пункт",
      "• Второй пункт",
      "* Третий пункт",
      "✓ Четвёртый пункт",
      "✔ Пятый пункт",
    ].join("\n");
    assert.deepEqual(parseRichText(listInput), [
      {
        type: "list",
        items: [
          [{ type: "text", text: "Первый пункт" }],
          [{ type: "text", text: "Второй пункт" }],
          [{ type: "text", text: "Третий пункт" }],
          [{ type: "text", text: "Четвёртый пункт" }],
          [{ type: "text", text: "Пятый пункт" }],
        ],
      },
    ]);

    // Line starting with **bold** must NOT be treated as a `* ` bullet item
    assert.deepEqual(parseRichText("**Важный** старт строки"), [
      {
        type: "paragraph",
        lines: [
          [
            { type: "bold", text: "Важный" },
            { type: "text", text: " старт строки" },
          ],
        ],
      },
    ]);

    // Combined paragraph + list + paragraph with inline bold
    const combined = [
      "Мы подготовили расчёт:",
      "- Смета в **3 вариантах**",
      "✓ Скидка **10%** при заказе",
      "",
      "Отправим за **15 минут**.",
    ].join("\n");
    assert.deepEqual(parseRichText(combined), [
      {
        type: "paragraph",
        lines: [[{ type: "text", text: "Мы подготовили расчёт:" }]],
      },
      {
        type: "list",
        items: [
          [
            { type: "text", text: "Смета в " },
            { type: "bold", text: "3 вариантах" },
          ],
          [
            { type: "text", text: "Скидка " },
            { type: "bold", text: "10%" },
            { type: "text", text: " при заказе" },
          ],
        ],
      },
      {
        type: "paragraph",
        lines: [
          [
            { type: "text", text: "Отправим за " },
            { type: "bold", text: "15 минут" },
            { type: "text", text: "." },
          ],
        ],
      },
    ]);

    // Multiple bold spans, unclosed **, single *, empty ****, whitespace **  **
    assert.deepEqual(
      parseInlineSegments("**A** и **B**, но *одна* и **незакрытая"),
      [
        { type: "bold", text: "A" },
        { type: "text", text: " и " },
        { type: "bold", text: "B" },
        { type: "text", text: ", но *одна* и **незакрытая" },
      ],
    );
    assert.deepEqual(parseInlineSegments("Пусто **** и **   ** конец"), [
      { type: "text", text: "Пусто **** и **   ** конец" },
    ]);

    // Security: raw HTML stays escaped literal text
    const xss = "<script>alert(1)</script> <b>bold</b> <img src=x onerror=alert(1)>";
    assert.deepEqual(parseRichText(xss), [
      { type: "paragraph", lines: [[{ type: "text", text: xss }]] },
    ]);
    pass("parseRichText & parseInlineSegments handle paragraphs, newlines, lists, bold, edge cases, and raw HTML safely");
  }

  // 2. parseQuizSchema backward compatibility, persistence & clamping
  {
    const legacy = parseQuizSchema({
      steps: [],
      leadScreen: {
        headline: "Куда отправить?",
        subheadline: "Скоро напишем",
        ctaText: "Получить",
        privacyText: "Согласен",
      },
      thankYouScreen: {
        headline: "Спасибо",
        subheadline: "Ждите",
        primaryAction: { label: "", url: "", type: "none" },
      },
    });
    assert.equal(legacy.leadScreen.benefitsEnabled, undefined);
    assert.equal(legacy.leadScreen.benefitsStyle, undefined);
    assert.equal(legacy.leadScreen.benefitsTitle, undefined);
    assert.equal(legacy.leadScreen.benefits, undefined);

    const multilineLead = "Первая строка\n\n- Пункт **1**\n- Пункт **2**";
    const multilineThanks = "Заявка принята!\n\n✓ Изучаем ответы\n✓ Скоро напишем";
    const withBenefits = parseQuizSchema({
      steps: [],
      leadScreen: {
        headline: "Куда отправить?",
        subheadline: multilineLead,
        ctaText: "Получить",
        privacyText: "Согласен",
        benefitsEnabled: true,
        benefitsStyle: "card",
        benefitsTitle: "Оставьте контакты и получите:",
        benefits: ["  Пункт 1  ", "", "Пункт **2**", "Пункт 3", "Пункт 4", "Пункт 5", "Лишний 6"],
      },
      thankYouScreen: {
        headline: "Спасибо",
        subheadline: multilineThanks,
        primaryAction: { label: "", url: "", type: "none" },
      },
    });
    assert.equal(withBenefits.leadScreen.benefitsEnabled, true);
    assert.equal(withBenefits.leadScreen.benefitsStyle, "card");
    assert.equal(withBenefits.leadScreen.benefitsTitle, "Оставьте контакты и получите:");
    assert.equal(withBenefits.leadScreen.benefits?.length, MAX_CONTACT_BENEFITS);
    assert.deepEqual(withBenefits.leadScreen.benefits, [
      "Пункт 1",
      "Пункт **2**",
      "Пункт 3",
      "Пункт 4",
      "Пункт 5",
    ]);
    assert.equal(withBenefits.leadScreen.subheadline, multilineLead);
    assert.equal(withBenefits.thankYouScreen.subheadline, multilineThanks);

    // Invalid style ignored, long multiline text preserved beyond legacy 220/240 limit
    const longLead = `${"А".repeat(350)}\n\n- ${"Б".repeat(120)}`;
    const invalidStyle = parseQuizSchema({
      steps: [],
      leadScreen: {
        subheadline: longLead,
        benefitsStyle: "grid",
        benefits: ["Только один"],
      },
      thankYouScreen: {
        subheadline: longLead,
      },
    });
    assert.equal(invalidStyle.leadScreen.benefitsStyle, undefined);
    assert.equal(invalidStyle.leadScreen.subheadline, longLead);
    assert.equal(invalidStyle.thankYouScreen.subheadline, longLead);
    pass("parseQuizSchema keeps legacy schemas compatible, persists benefits*, clamps to 5 items, and preserves long multiline copy");
  }

  // 3. contact-benefits.ts templates for all 16 languages + fallback to en
  {
    assert.equal(CONTACT_BENEFITS_TEMPLATE_OPTIONS.length, 3);
    assert.equal(Object.keys(CONTACT_BENEFITS_TEMPLATES).length, SITE_LANGUAGES.length);
    assert.equal(resolveContactBenefitsLanguage(undefined), "en");
    assert.equal(resolveContactBenefitsLanguage(""), "en");
    assert.equal(resolveContactBenefitsLanguage("ja"), "en");
    assert.equal(resolveContactBenefitsLanguage("sk-SK"), "sk");
    assert.equal(resolveContactBenefitsLanguage("DE_at"), "de");

    const templateIds = ["estimate", "discount", "audit"] as const;
    for (const lang of SITE_LANGUAGES) {
      const langTemplates = CONTACT_BENEFITS_TEMPLATES[lang.code];
      assert.ok(langTemplates, `Missing contact benefits templates for ${lang.code}`);
      for (const id of templateIds) {
        const preset = getContactBenefitsTemplate(id, lang.code);
        assert.ok(preset.title.trim().length > 0, `Empty title for ${lang.code}.${id}`);
        assert.equal(preset.items.length, 3, `Expected 3 items for ${lang.code}.${id}`);
        const allStrings = [preset.title, ...preset.items];
        for (const value of allStrings) {
          assert.ok(value.trim().length > 0, `Empty item for ${lang.code}.${id}`);
          if (lang.code !== "ru" && lang.code !== "uk") {
            assert.equal(
              /[\u0400-\u04FF]/.test(value),
              false,
              `Cyrillic leak in ${lang.code}.${id}: ${value}`,
            );
          }
        }
        // Ensure at least one item has a bold accent and no item has an unclosed `**`
        let hasBold = false;
        for (const item of preset.items) {
          const parsed = parseInlineSegments(item);
          if (parsed.some((seg) => seg.type === "bold")) hasBold = true;
          assert.equal(
            parsed.some((seg) => seg.type === "text" && seg.text.includes("**")),
            false,
            `Unbalanced bold marker in ${lang.code}.${id}: ${item}`,
          );
        }
        assert.ok(hasBold, `Expected at least one bold accent in ${lang.code}.${id}`);
      }
    }

    // Fallback returns English copy and fresh array copy
    const fallbackEstimate = getContactBenefitsTemplate("estimate", "unknown-lang");
    assert.deepEqual(fallbackEstimate, getContactBenefitsTemplate("estimate", "en"));
    fallbackEstimate.items.push("MUTATED");
    assert.equal(getContactBenefitsTemplate("estimate", "en").items.length, 3);
    pass("contact-benefits.ts provides all 3 templates across all 16 languages with zero Cyrillic leaks and en fallback");
  }

  // 4. translate.ts preserves benefits* and multiline structure
  {
    const schema = blankQuiz("Offer", "ru");
    schema.leadScreen = {
      ...schema.leadScreen,
      subheadline: "Получите план:\n\n- Быстрый **расчёт**\n- Реальные сроки",
      benefitsEnabled: true,
      benefitsStyle: "card",
      benefitsTitle: "Оставьте контакты и получите:",
      benefits: ["Консультация эксперта", "Смета в **3 вариантах**", "Скидка **10%**"],
    };
    schema.thankYouScreen = {
      ...schema.thankYouScreen,
      subheadline: "Спасибо!\n\n✓ Заявка получена\n✓ Скоро напишем",
    };

    const input = { title: "Offer", subtitle: "", seo: emptySeo("Offer"), draft: schema };
    const fields = extractQuizTranslatableFields(input);
    assert.equal(fields["leadScreen.subheadline"], schema.leadScreen.subheadline);
    assert.equal(fields["thankYouScreen.subheadline"], schema.thankYouScreen.subheadline);
    assert.equal(fields["leadScreen.benefitsTitle"], "Оставьте контакты и получите:");
    assert.equal(fields["leadScreen.benefits.0"], "Консультация эксперта");
    assert.equal(fields["leadScreen.benefits.1"], "Смета в **3 вариантах**");
    assert.equal(fields["leadScreen.benefits.2"], "Скидка **10%**");

    const translatedMap = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [key, `EN ${value}`]),
    );
    const applied = applyQuizTranslations(input, translatedMap, "en");
    assert.equal(validateTranslatedQuiz(schema, applied.draft, "en").ok, true);
    assert.equal(applied.draft.leadScreen.benefitsEnabled, true);
    assert.equal(applied.draft.leadScreen.benefitsStyle, "card");
    assert.equal(applied.draft.leadScreen.benefitsTitle, "EN Оставьте контакты и получите:");
    assert.deepEqual(applied.draft.leadScreen.benefits, [
      "EN Консультация эксперта",
      "EN Смета в **3 вариантах**",
      "EN Скидка **10%**",
    ]);
    assert.equal(applied.draft.leadScreen.subheadline, `EN ${schema.leadScreen.subheadline}`);
    assert.equal(applied.draft.thankYouScreen.subheadline, `EN ${schema.thankYouScreen.subheadline}`);

    const prompt = buildTranslationSystemPrompt("de", { siteType: "quiz" });
    assert.ok(prompt.includes("multi-line"), "Translation prompt should instruct preserving multi-line structure");
    pass("translate.ts extracts, translates, and preserves benefits* and multiline structure");
  }

  // 5. transfer-site.ts deep clones benefits* and multiline strings without shared refs
  {
    const schema = blankQuiz("Clone Benefits", "sk");
    schema.leadScreen = {
      ...schema.leadScreen,
      subheadline: "Prvý riadok\n\n- Položka **1**\n- Položka **2**",
      benefitsEnabled: true,
      benefitsStyle: "card",
      benefitsTitle: "Zanechajte kontakt a získate:",
      benefits: ["Konzultáciu", "Cenovú ponuku v **3 variantoch**", "Zľavu **10 %**"],
    };
    schema.thankYouScreen = {
      ...schema.thankYouScreen,
      subheadline: "Ďakujeme!\n✓ Ozveme sa čoskoro",
    };

    const source: SourceSiteRow = {
      id: "s-benefits",
      user_id: "u1",
      slug: "benefits",
      title: "Clone Benefits",
      status: "published",
      draft_schema: schema,
      published_schema: schema,
      seo_config: emptySeo("Clone Benefits"),
    };

    for (const includeIntegrations of [false, true]) {
      const cloned = buildClonedSitePayload(source, {
        recipientUserId: "u2",
        newSlug: "benefits-copy",
        includeIntegrations,
      });
      const copy = cloned.draft_schema as typeof schema;
      assert.deepEqual(copy.leadScreen, schema.leadScreen);
      assert.deepEqual(copy.thankYouScreen, schema.thankYouScreen);
      assert.notEqual(copy.leadScreen.benefits, schema.leadScreen.benefits);
      copy.leadScreen.benefits![0] = "MUTATED";
      assert.equal(schema.leadScreen.benefits![0], "Konzultáciu");
    }
    pass("transfer-site.ts deep-clones leadScreen.benefits* and multiline copy without shared refs");
  }

  console.log(`\nALL ${passed} RICH-TEXT & BENEFITS TESTS PASSED`);
}

runTests();
