import assert from "node:assert/strict";
import type OpenAI from "openai";

import { landingPaletteForPreset, resolveLandingTheme } from "@/lib/landing-types";
import { detectCurrency } from "@/lib/sites/currency";
import { finalizeFluxCardPrompt, finalizeFluxHeroPrompt } from "@/lib/sites/image-prompts";
import { generateLandingDraftPayload, validateGeneratedLanding } from "@/lib/sites/landing-generation";
import { clampAccent, polishGeneratedQuiz, stripMarkers, tightenHeadline } from "@/lib/sites/quiz-polish";
import {
  extractBriefConstraints,
  generateQuizDraftPayload,
  validateGeneratedRelevance,
} from "@/lib/sites/quiz-generation";
import { blankQuiz, parseQuizSchema } from "@/lib/sites/quiz-schema";

function validBathroomQuizJson() {
  return {
    title: "Renovácia kúpeľne",
    subtitle: "Odhad ceny v Bratislave",
    seoTitle: "Renovácia kúpeľne na kľúč v Bratislave",
    seoDescription: "Zistite cenu rekonštrukcie kúpeľne v Bratislave za minútu.",
    heroImagePrompt: "Minimalist newly renovated bathroom with stone tiles and glass walk-in shower in bright apartment interior.",
    startScreen: {
      layout: "cinematic_hero",
      brand: { show: true, name: "BathStudio BA" },
      eyebrow: { show: true, text: "Bratislava · na kľúč" },
      trustBadge: { show: true, primaryText: "Bez záväzku", secondaryText: "Viac ako 180 kúpeľní" },
      trustBadgeVariant: "avatars",
      trustBadgePosition: "below_cta",
      trustBadgeRating: "4.9",
      headline: "Cena renovácie ==kúpeľne== v Bratislave",
      highlightStyle: "badge",
      subheadline: { show: true, text: "Spočítajte si realistický rozpočet a harmonogram prác." },
      bullets: {
        show: true,
        layout: "auto",
        items: [
          { id: "b1", text: "Rozpočet už od **4 500 €**" },
          { id: "b2", text: "Realizácia za **14 dní**" },
          { id: "b3", text: "Pevná cena v zmluve" },
          { id: "b4", text: "PDF plán prác v cene" },
        ],
      },
      ctaText: "Vypočítať cenu",
      ctaAnimation: "sheen",
      ctaMicroText: { show: true, text: "4 otázky · zaberie 45 sek" },
    },
    giftsConfig: {
      showOnStart: true,
      showInProgress: true,
      showOnThankYou: true,
      sectionLabel: "BONUS",
      items: [{ id: "g1", type: "file", title: "Kontrolný zoznam renovácie", subtitle: "PDF príručka", actionLabel: "Stiahnuť" }],
    },
    steps: [
      {
        id: "style",
        order: 0,
        title: "Aký štýl kúpeľne preferujete?",
        subtitle: "",
        required: true,
        type: "image_cards",
        allowMultiple: false,
        variableKey: "style_tier",
        defaultNumericValue: 1,
        options: [
          { id: "o1", label: "Moderný minimalizmus", description: "", imagePrompt: "Modern minimalist stone bathroom with black fixtures and glass walk-in shower", priceImpact: 0, numericValue: 1 },
          { id: "o2", label: "Teplé prírodné tóny", description: "", imagePrompt: "Warm oak vanity and beige travertine bathroom with soft architectural lighting", priceImpact: 0, numericValue: 1.2 },
          { id: "o3", label: "Prémiový mramor", description: "", imagePrompt: "Luxury marble bathroom with freestanding tub and recessed ceiling glow", priceImpact: 0, numericValue: 1.5 },
        ],
        sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 0 },
        placeholder: "",
        fileHint: "",
        helper: { enabled: true, mode: "inherit", text: "Dizajn určuje výber obkladov aj dobu dodania sanity." },
      },
      {
        id: "area",
        order: 1,
        title: "Aká je plocha kúpeľne v m²?",
        subtitle: "",
        required: true,
        type: "range_slider",
        allowMultiple: false,
        variableKey: "area",
        defaultNumericValue: 6,
        options: [],
        sliderConfig: { min: 3, max: 20, step: 1, unit: "m²", defaultValue: 6 },
        placeholder: "",
        fileHint: "",
        helper: { enabled: true, mode: "inherit", text: "Bežná bratislavská kúpeľňa má **4–8 m²**." },
      },
      {
        id: "budget",
        order: 2,
        title: "Aký rozpočet zvažujete na komplet?",
        subtitle: "",
        required: true,
        type: "single_choice",
        allowMultiple: false,
        variableKey: "budget",
        defaultNumericValue: 7500,
        options: [
          { id: "b1", label: "4 500–6 500 €", description: "", imagePrompt: "", priceImpact: 0, numericValue: 5500 },
          { id: "b2", label: "6 500–10 000 €", description: "", imagePrompt: "", priceImpact: 0, numericValue: 8000 },
          { id: "b3", label: "10 000–16 000 €", description: "", imagePrompt: "", priceImpact: 0, numericValue: 12500 },
        ],
        sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 0 },
        placeholder: "",
        fileHint: "",
        helper: { enabled: true, mode: "inherit", text: "Pripravíme variant presne pre váš strop." },
      },
      {
        id: "timing",
        order: 3,
        title: "Kedy plánujete realizáciu v Bratislave?",
        subtitle: "",
        required: true,
        type: "single_choice",
        allowMultiple: false,
        variableKey: "weeks",
        defaultNumericValue: 4,
        options: [
          { id: "t1", label: "Do 2 týždňov", description: "", imagePrompt: "", priceImpact: 0, numericValue: 2 },
          { id: "t2", label: "Do 1 mesiaca", description: "", imagePrompt: "", priceImpact: 0, numericValue: 4 },
          { id: "t3", label: "Neskoršie", description: "", imagePrompt: "", priceImpact: 0, numericValue: 8 },
        ],
        sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 0 },
        placeholder: "",
        fileHint: "",
        helper: { enabled: true, mode: "inherit", text: "Voľný tím máme už **od budúceho mesiaca**." },
      },
    ],
    calculator: { enabled: false, basePrice: 0, currency: "€", label: "Odhad ceny" },
    leadScreen: {
      headline: "Kam poslať rozpis prác?",
      subheadline: "Pošleme orientačný rozpočet podľa etáp.",
      ctaText: "Získať rozpočet",
      privacyText: "Súhlasím so spracovaním kontaktných údajov.",
    },
    calculatingScreen: {
      enabled: false,
      durationMs: 2500,
      title: "Pripravujeme váš výpočet…",
      steps: ["Kontrolujeme rozsah prác", "Počítame materiál", "Pripravujeme rozpočet"],
    },
    thankYouScreen: { headline: "Ďakujeme!", subheadline: "Ozveme sa do 15 minút.", showSummary: true },
    resultPreview: {
      enabled: true,
      template: "estimate_breakdown",
      currency: { symbol: "€", position: "after", decimals: 0 },
      eyebrow: "Orientačný výsledok",
      defaultHeadline: "Odhad pre kúpeľňu {{area}} m²",
      defaultDescription: "Základná etapa je viditeľná hneď.",
      sampleDefaults: { area: 6, budget: 8000, style_tier: 1, weeks: 4 },
      rules: [],
      kpis: [
        { id: "k1", valueExpr: "=round(area * 1250)", label: "Odhad spolu", format: "currency", accent: true },
        { id: "k2", valueExpr: "=14", label: "Doba prác, dní", format: "number", accent: false },
      ],
      table: {
        columns: [
          { key: "stage", label: "Etapa", format: "text", align: "left" },
          { key: "sum", label: "Suma", format: "currency", align: "right" },
        ],
        rows: [
          { id: "r1", locked: false, cells: { stage: "Búranie a rozvody", sum: "=round(area * 420)" } },
          { id: "r2", locked: true, cells: { stage: "Obklady a dlažba", sum: "=round(area * 520)" } },
          { id: "r3", locked: true, cells: { stage: "Montáž sanity", sum: "=round(area * 310)" } },
        ],
      },
      matches: null,
      audit: null,
      lockBadgeText: "Plný rozpočet po zadaní kontaktu",
      footnote: "Predbežný odhad ceny.",
    },
    consultant: {
      enabled: true,
      defaultMode: "text",
      name: "Marek Kováč",
      role: "Hlavný stavbyvedúci",
      aiAvatarId: "mark",
      showOnLeadScreen: false,
    },
  };
}

function mockOpenAI(responses: string[]): OpenAI {
  let idx = 0;
  return {
    chat: {
      completions: {
        create: async () => {
          const content = responses[idx] ?? responses[responses.length - 1] ?? "";
          idx += 1;
          return { choices: [{ message: { content } }] };
        },
      },
    },
  } as unknown as OpenAI;
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Brief constraints extraction
  {
    const c1 = extractBriefConstraints("Квиз для школы робототехники, ровно 6 вопросов, второй — карточки с направлениями");
    assert.equal(c1.exactStepCount, 6);
    assert.equal(c1.wantsImageCards, true);

    const c2 = extractBriefConstraints("Ремонт ванных комнат под ключ в Братиславе с результатом за 1 минуту");
    assert.equal(c2.exactStepCount, null);
    assert.equal(c2.wantsImageCards, false);

    const c3 = extractBriefConstraints("Short quiz with 5 questions and visual image cards");
    assert.equal(c3.exactStepCount, 5);
    assert.equal(c3.wantsImageCards, true);
    pass("extractBriefConstraints parses explicit step counts and image_cards requests");
  }

  // 2. Reject blank placeholders and enforce relevance rules
  {
    const skBlank = blankQuiz(undefined, "sk");
    const checkBlank = validateGeneratedRelevance({
      rawPayload: { title: "Nový kvíz", heroImagePrompt: "Bathroom remodel", steps: skBlank.steps, resultPreview: skBlank.resultPreview },
      parsed: skBlank,
      prompt: "Ремонт ванных комнат под ключ в Братиславе",
      language: "sk",
    });
    assert.equal(checkBlank.ok, false);
    if (!checkBlank.ok) {
      assert.ok(checkBlank.reasons.some((r) => r.includes("banned blank placeholder")));
      assert.ok(checkBlank.reasons.some((r) => r.includes("generic blank fallback")));
    }

    const validJson = validBathroomQuizJson();
    const validParsed = parseQuizSchema(validJson, "sk");
    const checkValid = validateGeneratedRelevance({
      rawPayload: validJson,
      parsed: validParsed,
      prompt: "Ремонт ванных комнат под ключ в Братиславе",
      language: "sk",
    });
    assert.equal(checkValid.ok, true, checkValid.ok ? "" : checkValid.reasons.join("; "));
    pass("validateGeneratedRelevance rejects Nový kvíz/blank fallbacks and accepts rich niche quiz");
  }

  // 3. No silent fallback: retries on garbage then fails loudly if second attempt also fails
  {
    const blankAttempt = JSON.stringify({
      title: "Nový kvíz",
      heroImagePrompt: "Modern bathroom in Bratislava",
      startScreen: blankQuiz(undefined, "sk").startScreen,
      steps: blankQuiz(undefined, "sk").steps,
      resultPreview: { enabled: true, kpis: [{ id: "k1", valueExpr: "100", label: "Odhad", format: "currency", accent: true }] },
    });
    const recovered = await generateQuizDraftPayload({
      openai: mockOpenAI([blankAttempt, JSON.stringify(validBathroomQuizJson())]),
      prompt: "Ремонт ванных комнат под ключ в Братиславе",
      preset: "dark_premium",
      language: "sk",
    });
    assert.equal(recovered.attempts, 2);
    assert.equal(recovered.title, "Renovácia kúpeľne");
    assert.equal(recovered.cardImagePrompts.length, 3);

    await assert.rejects(
      () =>
        generateQuizDraftPayload({
          openai: mockOpenAI(["{broken json", blankAttempt]),
          prompt: "Ремонт ванных комнат под ключ в Братиславе",
          preset: "dark_premium",
          language: "sk",
        }),
      /Не удалось собрать/i,
    );
    pass("generateQuizDraftPayload retries once on bad JSON/placeholder and throws loudly instead of saving stub");
  }

  // 4. polishGeneratedQuiz keeps arbitrary niche steps without hard-coded swaps
  {
    const parsed = parseQuizSchema(validBathroomQuizJson(), "sk");
    const polished = polishGeneratedQuiz(parsed, "Ремонт ванных комнат под ключ в Братиславе", "Renovácia kúpeľne", "sk");
    assert.equal(polished.replacedSteps, false);
    assert.equal(polished.schema.steps.length, 4);
    assert.equal(polished.schema.steps[0]?.type, "image_cards");
    assert.equal(polished.schema.resultPreview.currency.symbol, "€");
    assert.equal(polished.schema.startScreen.ctaMicroText.text, "4 otázky · zaberie 45 sek");
    assert.equal(detectCurrency("Школа робототехники в Варшаве", "pl").symbol, "zł");
    assert.equal(detectCurrency("Химчистка ковров в Тбилиси", "ru").symbol, "₾");

    const longAccentHeadline = "==REKONŠTRUKCIA KÚPEĽNE V BRATISLAVE:== ZISTITE CENU A TERMÍN ZA 45 SEKÚND";
    const clamped = clampAccent(longAccentHeadline);
    assert.ok(clamped.includes("BRATISLAVE:"));
    assert.equal(stripMarkers(clamped), stripMarkers(longAccentHeadline));
    const multiAccent = "==Rýchla== kalkulácia ==v Bratislave==";
    assert.equal(tightenHeadline(multiAccent), multiAccent);

    const longPrimaryTrust = "Viac než 200 zrekonštruovaných kúpeľní v Bratislave";
    const longSecondaryTrust = "Stály tím majstrov · Bratislava a okolie · záruka 5 rokov";
    const parsedLongTrust = parseQuizSchema(
      {
        language: "sk",
        startScreen: {
          headline: "Cena renovácie ==kúpeľne==",
          trustBadge: { show: true, primaryText: longPrimaryTrust, secondaryText: longSecondaryTrust },
        },
        steps: validBathroomQuizJson().steps,
      },
      "sk",
    );
    assert.equal(parsedLongTrust.startScreen.trustBadge.primaryText, longPrimaryTrust);
    assert.equal(parsedLongTrust.startScreen.trustBadge.secondaryText, longSecondaryTrust);

    pass("polishGeneratedQuiz preserves niche steps cleanly and applies city currency");
  }

  // 5. Image prompts and landing theme presets
  {
    const heroDark = finalizeFluxHeroPrompt("Newly renovated minimalist bathroom with limestone walls", "dark_premium", "cinematic_hero");
    assert.ok(heroDark.includes("bathroom"));
    assert.ok(heroDark.includes("negative space on the left"));
    assert.ok(heroDark.includes("No text"));

    const card = finalizeFluxCardPrompt("Marble walk-in shower with brushed brass fixtures");
    assert.ok(card.includes("Marble walk-in shower"));
    assert.ok(card.includes("No text"));

    assert.equal(landingPaletteForPreset("dark_premium").background, "#0B0B0E");
    assert.equal(landingPaletteForPreset("editorial_warm").background, "#F5F2EB");
    assert.equal(resolveLandingTheme("editorial_warm", { accent: "#8C6239", background: "#FFFFFF", foreground: "#000000" }).background, "#F5F2EB");

    const invalidLanding = validateGeneratedLanding({
      rawPayload: { title: "Новый лендинг", sections: [] },
      language: "ru",
    });
    assert.equal(invalidLanding.ok, false);

    const landingOk = await generateLandingDraftPayload({
      openai: mockOpenAI([
        JSON.stringify({
          title: "Химчистка ковров в Тбилиси",
          subtitle: "С вывозом и доставкой за 24 часа",
          welcomeMessage: "Здравствуйте! Подскажите размер ковра.",
          successMessage: "Спасибо! Скоро свяжемся.",
          captureMode: "chat",
          heroImagePrompt: "Industrial carpet cleaning workshop in Tbilisi with technicians inspecting woven wool rugs",
          theme: { accent: "#8C6239", background: "#F5F2EB", foreground: "#1C1917" },
          sections: [
            { type: "hero", content: { eyebrow: "Тбилиси", headline: "Чистые ковры без запаха", text: "Вывоз и сушка", primaryCta: "Заказать", secondaryCta: "", imagePrompt: "", items: [] } },
            { type: "services", content: { eyebrow: "", headline: "Услуги", text: "Для дома и офиса", primaryCta: "", secondaryCta: "", imagePrompt: "Freshly cleaned handwoven rug rolled neatly in warm sunlit studio", items: [{ title: "Шерсть", text: "Деликатная стирка", meta: "от 18 ₾/м²" }] } },
            { type: "cta", content: { eyebrow: "", headline: "Закажите вывоз сегодня", text: "", primaryCta: "Написать", secondaryCta: "", imagePrompt: "", items: [] } },
          ],
        }),
      ]),
      prompt: "Промышленная химчистка ковров и штор с вывозом в Тбилиси",
      language: "ru",
      preset: "editorial_warm",
    });
    assert.equal(landingOk.theme.background, "#F5F2EB");
    assert.equal(landingOk.sectionImagePrompts.length, 1);
    pass("Flux prompt builders, landing theme preset enforcement, and landing generation validation pass");
  }

  console.log(`\nALL ${passed} GENERATION PIPELINE TESTS PASSED`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
