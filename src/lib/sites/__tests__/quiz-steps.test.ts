import assert from "node:assert/strict";

import { blankQuiz, MAX_OPTION_DESCRIPTION_LENGTH, MAX_STEP_OPTIONS, MIN_STEP_OPTIONS, parseQuizSchema, type QuizStep } from "@/lib/sites/quiz-schema";
import { addStepOption, duplicateQuizStep, moveOption, moveStepOption, nextUniqueVariableKey, removeStepOption, reorderQuizSteps } from "@/lib/sites/quiz-steps";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const base = blankQuiz("Тест", "ru");
  const richSteps = base.steps.map((step, index) =>
    index === 1
      ? {
          ...step,
          id: "step-cards",
          title: "Какой стиль интерьера вам ближе?",
          subtitle: "Выберите один вариант",
          type: "image_cards" as const,
          variableKey: "style_tier",
          defaultNumericValue: 2,
          sliderConfig: { min: 1, max: 10, step: 1, unit: "уровень", defaultValue: 2 },
          helper: {
            ...step.helper,
            enabled: true,
            text: "Стиль влияет на бюджет.",
            aiAvatar: { ...step.helper.aiAvatar, script: "Стиль влияет на бюджет." },
          },
          options: [
            {
              id: "opt-a",
              label: "Минимализм",
              description: "Светлые тона",
              imageUrl: "https://cdn.example.com/a.webp",
              nextStepId: null,
              priceImpact: 100,
              numericValue: 1,
            },
            {
              id: "opt-b",
              label: "Лофт",
              description: "Тёплый бетон",
              imageUrl: "https://cdn.example.com/b.webp",
              nextStepId: null,
              priceImpact: 250,
              numericValue: 2,
            },
          ],
        }
      : { ...step, id: `step-${index + 1}`, variableKey: index === 0 ? "budget" : undefined },
  );

  // 1. duplicateQuizStep creates deep clone with unique IDs, inserts after source, and reindexes order
  {
    const res1 = duplicateQuizStep(richSteps, "step-cards");
    assert.ok(res1, "Should duplicate existing step");
    assert.equal(res1.steps.length, richSteps.length + 1);
    assert.equal(res1.steps[1]?.id, "step-cards");
    assert.equal(res1.steps[2]?.id, res1.duplicated.id);
    assert.notEqual(res1.duplicated.id, "step-cards");
    assert.equal(res1.duplicated.title, "Какой стиль интерьера вам ближе?");
    assert.equal(res1.duplicated.subtitle, "Выберите один вариант");
    assert.equal(res1.duplicated.type, "image_cards");
    assert.equal(res1.duplicated.variableKey, "style_tier_2");
    assert.equal(res1.duplicated.options.length, 2);
    assert.notEqual(res1.duplicated.options[0]?.id, "opt-a");
    assert.notEqual(res1.duplicated.options[1]?.id, "opt-b");
    assert.equal(res1.duplicated.options[0]?.imageUrl, "https://cdn.example.com/a.webp");
    assert.equal(res1.duplicated.options[1]?.numericValue, 2);
    assert.deepEqual(res1.steps.map((s) => s.order), [0, 1, 2, 3]);

    // Deep clone isolation: mutating duplicated nested objects does not mutate original step
    res1.duplicated.options[0]!.label = "Изменено";
    res1.duplicated.sliderConfig.max = 99;
    res1.duplicated.helper.aiAvatar.script = "Другой текст";
    assert.equal(res1.steps[1]?.options[0]?.label, "Минимализм");
    assert.equal(res1.steps[1]?.sliderConfig.max, 10);
    assert.equal(res1.steps[1]?.helper.aiAvatar.script, "Стиль влияет на бюджет.");

    // Second duplication increments variableKey suffix to _3
    const res2 = duplicateQuizStep(res1.steps, "step-cards");
    assert.ok(res2);
    assert.equal(res2.duplicated.variableKey, "style_tier_3");

    // Step without variableKey keeps variableKey unset on duplicate
    const noVarRes = duplicateQuizStep(richSteps, "step-3");
    assert.ok(noVarRes);
    assert.equal(noVarRes.duplicated.variableKey, undefined);

    // Missing stepId returns null
    assert.equal(duplicateQuizStep(richSteps, "non-existent"), null);
    pass("duplicateQuizStep clones deeply with unique step/option IDs, safe variableKey suffixes, and correct insertion order");
  }

  // 2. nextUniqueVariableKey respects 32-char limit
  {
    const longKey = "very_long_calculator_variable_nm"; // 32 chars
    const key = nextUniqueVariableKey(longKey, [{ ...richSteps[0]!, variableKey: longKey }]);
    assert.ok(key && key.length <= 32 && key.endsWith("_2"), `Unexpected key: ${key}`);
    pass("nextUniqueVariableKey respects 32-char limit");
  }

  // 3. reorderQuizSteps moves steps up and down and reindexes order cleanly
  {
    const movedDown = reorderQuizSteps(richSteps, "step-1", "step-3");
    assert.ok(movedDown);
    assert.deepEqual(movedDown.map((s) => s.id), ["step-cards", "step-3", "step-1"]);
    assert.deepEqual(movedDown.map((s) => s.order), [0, 1, 2]);

    const movedUp = reorderQuizSteps(movedDown, "step-3", "step-cards");
    assert.ok(movedUp);
    assert.deepEqual(movedUp.map((s) => s.id), ["step-3", "step-cards", "step-1"]);
    assert.deepEqual(movedUp.map((s) => s.order), [0, 1, 2]);

    assert.equal(reorderQuizSteps(richSteps, "step-1", "step-1"), null);
    assert.equal(reorderQuizSteps(richSteps, "step-1", "missing"), null);
    pass("reorderQuizSteps updates order cleanly for drag-and-drop moves");
  }

  // 4. addStepOption / removeStepOption enforce unique IDs, min/max bounds, and parseQuizSchema preserves >8 options
  {
    const step: QuizStep = richSteps[1]!; // 2 options initially
    assert.equal(step.options.length, MIN_STEP_OPTIONS);
    assert.equal(removeStepOption(step, step.options[0]!.id), null, "Cannot delete below MIN_STEP_OPTIONS");

    const added = addStepOption(step, "ru");
    assert.ok(added);
    assert.equal(added.step.options.length, 3);
    assert.equal(added.option.label, "Вариант 3");
    assert.equal(added.option.nextStepId, null);
    assert.equal(added.option.priceImpact, 0);
    assert.equal(new Set(added.step.options.map((o) => o.id)).size, 3);

    const removed = removeStepOption(added.step, "opt-b");
    assert.ok(removed);
    assert.deepEqual(removed.options.map((o) => o.id), ["opt-a", added.option.id]);

    let full: QuizStep = step;
    while (full.options.length < MAX_STEP_OPTIONS) {
      const next = addStepOption(full, "sk");
      assert.ok(next);
      full = next.step;
    }
    assert.equal(full.options.length, MAX_STEP_OPTIONS);
    assert.equal(addStepOption(full, "sk"), null, "Cannot exceed MAX_STEP_OPTIONS");

    const parsedMany = parseQuizSchema({ language: "ru", steps: [full] }, "ru");
    assert.equal(parsedMany.steps[0]?.options.length, MAX_STEP_OPTIONS);
    pass("addStepOption, removeStepOption, and parseQuizSchema preserve up to 20 options and enforce minimum 2");
  }

  // 5. Option description preserves full text up to MAX_OPTION_DESCRIPTION_LENGTH and clears cleanly
  {
    const sampleDesc = "Elegantné a čisté línie s minimalistickým dizajnom.";
    const longDesc = "Kompletná rekonštrukcia kúpeľne na kľúč vrátane demontáže pôvodného jadra, hydroizolácie, pokládky veľkoformátových obkladov, montáže sanity a revízie elektroinštalácie v rámci Bratislavy."; // 193 chars
    assert.ok(longDesc.length > 140 && longDesc.length <= MAX_OPTION_DESCRIPTION_LENGTH);

    const added = addStepOption(richSteps[0]!, "sk");
    assert.ok(added);
    assert.equal(added.option.description, "");

    const parsed = parseQuizSchema(
      {
        language: "sk",
        steps: [
          {
            ...richSteps[0]!,
            type: "single_choice",
            options: [
              { id: "o1", label: "Malá (do 4 m²)", description: sampleDesc },
              { id: "o2", label: "Štandard", description: longDesc },
              { id: "o3", label: "Klasický", description: "" },
              { id: "o4", label: "Rustikálny", description: "   " },
            ],
          },
        ],
      },
      "sk",
    );
    const parsedOptions = parsed.steps[0]?.options ?? [];
    assert.equal(parsedOptions[0]?.description, sampleDesc);
    assert.equal(parsedOptions[1]?.description, longDesc);
    assert.equal(parsedOptions[2]?.description, "");
    assert.equal(parsedOptions[3]?.description, "");
    pass("parseQuizSchema preserves full option descriptions up to 200 chars and clears empty/whitespace values");
  }

  // 6. moveOption & moveStepOption reorder immutably, handle boundaries, and preserve all option fields
  {
    const options = [
      {
        id: "opt-1",
        label: "Эконом",
        description: "Базовый пакет",
        imageUrl: "https://cdn.example.com/1.jpg",
        nextStepId: "step-a",
        priceImpact: 1000,
        numericValue: 1,
      },
      {
        id: "opt-2",
        label: "Стандарт",
        description: "Оптимальный выбор",
        imageUrl: "https://cdn.example.com/2.jpg",
        nextStepId: "step-b",
        priceImpact: 2500,
        numericValue: 2,
      },
      {
        id: "opt-3",
        label: "Премиум",
        description: "Максимум опций",
        imageUrl: "https://cdn.example.com/3.jpg",
        nextStepId: null,
        priceImpact: 5000,
        numericValue: 3,
      },
    ];
    const snapshot = options.map((o) => ({ ...o }));

    // Move middle option up
    const movedUp = moveOption(options, 1, "up");
    assert.deepEqual(movedUp.map((o) => o.id), ["opt-2", "opt-1", "opt-3"]);
    assert.deepEqual(options, snapshot, "Original array must not be mutated");
    assert.deepEqual(movedUp[0], snapshot[1], "All fields must be preserved when moved up");
    assert.deepEqual(movedUp[1], snapshot[0], "All fields must be preserved for swapped element");

    // Move middle option down
    const movedDown = moveOption(options, 1, "down");
    assert.deepEqual(movedDown.map((o) => o.id), ["opt-1", "opt-3", "opt-2"]);
    assert.deepEqual(options, snapshot, "Original array must not be mutated");
    assert.deepEqual(movedDown[2], snapshot[1], "All fields must be preserved when moved down");

    // Boundary: index 0 up -> unchanged copy
    const boundUp = moveOption(options, 0, "up");
    assert.deepEqual(boundUp.map((o) => o.id), ["opt-1", "opt-2", "opt-3"]);
    assert.notEqual(boundUp, options, "Should return a new array copy");

    // Boundary: last index down -> unchanged copy
    const boundDown = moveOption(options, options.length - 1, "down");
    assert.deepEqual(boundDown.map((o) => o.id), ["opt-1", "opt-2", "opt-3"]);
    assert.notEqual(boundDown, options, "Should return a new array copy");

    // moveStepOption wrapper
    const step: QuizStep = { ...richSteps[1]!, options };
    assert.equal(moveStepOption(step, 0, "up"), null);
    assert.equal(moveStepOption(step, options.length - 1, "down"), null);
    const stepMoved = moveStepOption(step, 2, "up");
    assert.ok(stepMoved);
    assert.deepEqual(stepMoved.options.map((o) => o.id), ["opt-1", "opt-3", "opt-2"]);
    assert.equal(stepMoved.options[1]?.numericValue, 3);
    assert.equal(stepMoved.options[1]?.imageUrl, "https://cdn.example.com/3.jpg");
    assert.equal(stepMoved.options[2]?.nextStepId, "step-b");

    pass("moveOption and moveStepOption reorder immutably, guard boundaries, and preserve all fields");
  }

  console.log(`\nALL ${passed} QUIZ STEPS TESTS PASSED`);
}

runTests();
