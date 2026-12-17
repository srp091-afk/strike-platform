import assert from "node:assert/strict";

import {
  applyStepBindings,
  normalizeAdaptedResult,
  resolveAdaptCurrency,
  type AdaptQuestionInput,
} from "@/lib/sites/adapt-result-preview";
import { computeQuizResult, formatValue, renderPiece } from "@/lib/sites/quiz-calculator";
import { blankQuiz, parseQuizSchema } from "@/lib/sites/quiz-schema";
import { resultPreset } from "@/lib/sites/result-presets";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. quiz-calculator: format: "text" preserves plain ASCII words ("Core", "Standard", "Modern") and still evaluates =expr
  {
    const currency = { symbol: "€", position: "after" as const, decimals: 0 };
    const vars = { area: 12, rate_m2: 450 };

    assert.equal(renderPiece("Core", vars, {}, currency, "text", "sk").text, "Core");
    assert.equal(renderPiece("Standard", vars, {}, currency, "text", "en").text, "Standard");
    assert.equal(renderPiece("Modern", vars, {}, currency, "text", "ru").text, "Modern");
    assert.equal(renderPiece("=area * 2", vars, {}, currency, "text", "sk").text, "24");
    assert.equal(renderPiece("=10", vars, {}, currency, "number", "sk").text, "10");
    assert.equal(formatValue(10, "number", currency, "sk"), "10");
    assert.equal(formatValue(10, "currency", currency, "sk"), "10 €");

    pass("renderPiece keeps ASCII words in text columns as text and formats number KPIs without currency");
  }

  // 2. quiz-calculator: live site (useSampleFallback: false) keeps unbound sampleDefaults constants while using real answers for step-bound keys
  {
    const quiz = blankQuiz("Renovácia kúpeľne", "sk");
    quiz.steps = [
      {
        ...quiz.steps[0]!,
        id: "s-area",
        type: "range_slider",
        variableKey: "area",
        defaultNumericValue: 6,
        sliderConfig: { min: 2, max: 30, step: 1, unit: "m²", defaultValue: 6 },
      },
      {
        ...quiz.steps[1]!,
        id: "s-style",
        type: "single_choice",
        variableKey: "tier",
        defaultNumericValue: 1,
        options: [
          { id: "o1", label: "Štandard", description: "", imageUrl: "", nextStepId: null, priceImpact: 0, numericValue: 1 },
          { id: "o2", label: "Prémiový", description: "", imageUrl: "", nextStepId: null, priceImpact: 0, numericValue: 1.5 },
        ],
      },
      {
        ...quiz.steps[2]!,
        id: "s-city",
        type: "text_input",
        variableKey: "city_bonus",
        defaultNumericValue: 200,
      },
    ];
    quiz.resultPreview = {
      ...resultPreset("renovation_estimate", "€"),
      currency: { symbol: "€", position: "after", decimals: 0 },
      sampleDefaults: { area: 10, rate_m2: 500, tier: 1 },
      rules: [],
      kpis: [
        { id: "total", valueExpr: "=round(area * rate_m2 * tier + city_bonus)", label: "Odhad ceny", format: "currency", accent: true },
        { id: "days", valueExpr: "=area + 4", label: "Doba trvania (dni)", format: "number" },
      ],
      table: {
        columns: [
          { key: "stage", label: "Etapa", format: "text", align: "left" },
          { key: "sum", label: "Suma", format: "currency", align: "right" },
        ],
        rows: [
          { id: "r1", locked: false, cells: { stage: "Core", sum: "=area * rate_m2 * 0.4" } },
          { id: "r2", locked: true, cells: { stage: "Finish", sum: "=area * rate_m2 * 0.6" } },
        ],
      },
    };

    const liveResult = computeQuizResult(
      quiz,
      {
        "s-area": { value: 8 },
        "s-style": { optionIds: ["o2"] },
        "s-city": { text: "Bratislava" }, // non-numeric text -> falls back to defaultNumericValue (200)
      },
      { useSampleFallback: false },
    );

    assert.equal(liveResult.variablesUsed.area, 8);
    assert.equal(liveResult.variablesUsed.tier, 1.5);
    assert.equal(liveResult.variablesUsed.city_bonus, 200);
    assert.equal(liveResult.variablesUsed.rate_m2, 500);
    assert.equal(liveResult.kpis[0]?.raw, 6200); // 8 * 500 * 1.5 + 200
    assert.equal(liveResult.kpis[1]?.text, "12");
    assert.equal(liveResult.table?.rows[0]?.cells[0]?.text, "Core");
    assert.equal(liveResult.table?.rows[0]?.cells[1]?.raw, 1600);
    pass("computeQuizResult preserves unbound sampleDefaults constants on live sites and uses user answers for step-bound variables");
  }

  // 3. quiz-schema & result-presets: presetId is stored, parsed, and backward-compatible
  {
    const preset = resultPreset("renovation_estimate", "€");
    assert.equal(preset.presetId, "renovation_estimate");

    const parsed = parseQuizSchema({
      ...blankQuiz("Test", "sk"),
      resultPreview: preset,
    }, "sk");
    assert.equal(parsed.resultPreview.presetId, "renovation_estimate");

    const legacy = parseQuizSchema({
      language: "ru",
      resultPreview: { enabled: true, template: "financial_forecast" },
    }, "ru");
    assert.equal(legacy.resultPreview.presetId, undefined);
    pass("ResultPreview persists presetId in schema and maintains backward compatibility");
  }

  // 4. adapt-result-preview: currency preservation, locked rows, stepBindings without text mutation, validation rejection, and missingQuestionsAdvice
  {
    const chosenCurrency = resolveAdaptCurrency({ symbol: "€", position: "after", decimals: 0 }, "Ремонт в Москве", "ru");
    assert.deepEqual(chosenCurrency, { symbol: "€", position: "after", decimals: 0 });

    const fallbackCurrency = resolveAdaptCurrency(undefined, "Renovácia kúpeľne v Bratislave", "sk");
    assert.equal(fallbackCurrency.symbol, "€");

    const baseQuiz = blankQuiz("Renovácia kúpeľne", "sk");
    const steps = baseQuiz.steps.map((step, idx) => ({
      ...step,
      id: `step-${idx + 1}`,
      title: idx === 0 ? "Aká je plocha kúpeľne?" : "Aký štýl preferujete?",
      variableKey: undefined,
      options: step.options.map((opt, oIdx) => ({
        ...opt,
        id: `opt-${idx + 1}-${oIdx + 1}`,
        label: idx === 0 ? `${(oIdx + 1) * 4} m²` : `Štýl ${oIdx + 1}`,
      })),
    }));
    const questions: AdaptQuestionInput[] = steps.map((step) => ({
      id: step.id,
      type: step.type,
      title: step.title,
      variableKey: step.variableKey,
      defaultNumericValue: step.defaultNumericValue,
      sliderConfig: step.sliderConfig,
      options: step.options.map((opt) => ({ id: opt.id, label: opt.label, numericValue: opt.numericValue })),
    }));

    const validModelOutput = {
      eyebrow: "Predbežný výsledok",
      defaultHeadline: "Odhad ceny pre {{area}} m²",
      defaultDescription: "Prvá etapa je odomknutá.",
      footnote: "Orientačný rozpočet.",
      lockBadgeText: "Plný rozpočet po zadaní kontaktu",
      loaderSteps: ["Počítame plochu", "Pripravujeme etapy", "Finalizujeme"],
      kpis: [
        { id: "k1", valueExpr: "=round(area * rate_m2 * style_factor)", label: "Odhad spolu", format: "currency", accent: true },
        { id: "k2", valueExpr: "=round(area * 2)", label: "Doba trvania (dni)", format: "number", accent: false },
      ],
      table: {
        columns: [
          { key: "stage", label: "Etapa", format: "text", align: "left" },
          { key: "sum", label: "Suma", format: "currency", align: "right" },
        ],
        rows: [
          { id: "r1", locked: true, cells: [{ key: "stage", value: "Búranie a príprava" }, { key: "sum", value: "=round(area * rate_m2 * 0.3)" }] },
          { id: "r2", locked: false, cells: [{ key: "stage", value: "Obklady a dlažba" }, { key: "sum", value: "=round(area * rate_m2 * 0.45)" }] },
          { id: "r3", locked: false, cells: [{ key: "stage", value: "Sanita a montáž" }, { key: "sum", value: "=round(area * rate_m2 * 0.25)" }] },
        ],
      },
      matches: null,
      audit: null,
      sampleDefaults: [
        { key: "area", value: 8 },
        { key: "rate_m2", value: 650 },
        { key: "style_factor", value: 1.2 },
      ],
      stepBindings: [
        {
          stepId: "step-1",
          variableKey: "area",
          defaultNumericValue: 8,
          options: [
            { optionId: "opt-1-1", numericValue: 4 },
            { optionId: "opt-1-2", numericValue: 8 },
            { optionId: "opt-1-3", numericValue: 12 },
          ],
        },
        {
          stepId: "step-2",
          variableKey: "style_factor",
          defaultNumericValue: 1.2,
          options: [
            { optionId: "opt-2-1", numericValue: 1 },
            { optionId: "opt-2-2", numericValue: 1.2 },
            { optionId: "opt-2-3", numericValue: 1.5 },
          ],
        },
      ],
      missingQuestionsAdvice: {
        needed: false,
        summary: "",
        suggestedQuestions: [],
      },
    };

    const normalized = normalizeAdaptedResult(validModelOutput, {
      template: "estimate_breakdown",
      language: "sk",
      currency: chosenCurrency,
      presetId: "renovation_estimate",
      questions,
      baseSteps: steps,
      revealFullResultOnThankYou: true,
      loaderEnabled: true,
    });

    assert.equal(normalized.ok, true, normalized.ok ? "" : normalized.reasons.join("; "));
    if (normalized.ok) {
      assert.deepEqual(normalized.data.resultPreview.currency, chosenCurrency);
      assert.equal(normalized.data.resultPreview.presetId, "renovation_estimate");
      assert.equal(normalized.data.resultPreview.revealFullResultOnThankYou, true);
      // Enforce row 0 unlocked and rows 1..n locked regardless of model output
      assert.equal(normalized.data.resultPreview.table?.rows[0]?.locked, false);
      assert.equal(normalized.data.resultPreview.table?.rows[1]?.locked, true);
      assert.equal(normalized.data.resultPreview.table?.rows[2]?.locked, true);
      assert.equal(normalized.data.resultPreview.kpis[1]?.format, "number");
      assert.equal(normalized.data.missingQuestionsAdvice.needed, false);

      // stepBindings updates only variableKey / numericValue, preserving original titles & labels
      const updatedSteps = applyStepBindings(steps, normalized.data.stepBindings);
      assert.equal(updatedSteps[0]?.title, "Aká je plocha kúpeľne?");
      assert.equal(updatedSteps[0]?.variableKey, "area");
      assert.equal(updatedSteps[0]?.defaultNumericValue, 8);
      assert.equal(updatedSteps[0]?.options[0]?.label, "4 m²");
      assert.equal(updatedSteps[0]?.options[0]?.numericValue, 4);
      assert.equal(updatedSteps[1]?.variableKey, "style_factor");
      assert.equal(updatedSteps[1]?.options[2]?.numericValue, 1.5);
    }

    // Malformed table (fewer than 3 rows) must fail validation instead of silently returning English Item/Amount
    const brokenOutput = {
      ...validModelOutput,
      table: {
        columns: validModelOutput.table.columns,
        rows: [validModelOutput.table.rows[0]],
      },
    };
    const rejected = normalizeAdaptedResult(brokenOutput, {
      template: "estimate_breakdown",
      language: "sk",
      currency: chosenCurrency,
      questions,
      baseSteps: steps,
    });
    assert.equal(rejected.ok, false);

    // Missing questions advice propagates cleanly
    const withAdvice = normalizeAdaptedResult(
      {
        ...validModelOutput,
        missingQuestionsAdvice: {
          needed: true,
          summary: "Для точного расчёта сметы не хватает площади помещения.",
          suggestedQuestions: ["Площадь ванной (м²) — ползунок", "Класс отделки — список"],
        },
      },
      {
        template: "estimate_breakdown",
        language: "sk",
        currency: chosenCurrency,
        questions: [],
        baseSteps: [],
      },
    );
    assert.equal(withAdvice.ok, true, withAdvice.ok ? "" : withAdvice.reasons.join("; "));
    if (withAdvice.ok) {
      assert.equal(withAdvice.data.missingQuestionsAdvice.needed, true);
      assert.equal(withAdvice.data.missingQuestionsAdvice.suggestedQuestions.length, 2);
    }

    pass("adapt-result-preview preserves currency, enforces locked rows, binds steps without mutating copy, rejects invalid tables, and passes missingQuestionsAdvice");
  }

  console.log(`\nALL ${passed} RESULT CALCULATOR & ADAPT TESTS PASSED`);
}

runTests();
