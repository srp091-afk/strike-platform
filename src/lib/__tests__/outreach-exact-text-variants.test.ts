import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_EXACT_TEXT_VARIANTS,
  getEditableExactTextVariants,
  normalizeExactTextVariants,
  pickExactTextVariant,
} from "@/lib/outreach/exact-text-variants";
import { renderFixedMessage } from "@/lib/outreach-types";

test("MAX_EXACT_TEXT_VARIANTS is strictly 5", () => {
  assert.equal(MAX_EXACT_TEXT_VARIANTS, 5);
});

test("normalizeExactTextVariants falls back to legacy single field when variants are empty", () => {
  assert.deepEqual(normalizeExactTextVariants([], "  Привет!\nКак дела?  "), ["Привет!\nКак дела?"]);
  assert.deepEqual(normalizeExactTextVariants(null, "  Добрый день  "), ["Добрый день"]);
  assert.deepEqual(normalizeExactTextVariants(undefined, "Здравствуйте"), ["Здравствуйте"]);
  assert.deepEqual(normalizeExactTextVariants(["", "   \n  "], "Запасной текст"), ["Запасной текст"]);
});

test("normalizeExactTextVariants prefers non-empty variants over legacyFallback", () => {
  assert.deepEqual(
    normalizeExactTextVariants(["  Вариант 1  ", "Вариант 2"], "Старый текст"),
    ["Вариант 1", "Вариант 2"],
  );
});

test("normalizeExactTextVariants drops empty/non-string items, preserves internal newlines, and caps at 5", () => {
  const input = [
    "  Первая строка\nВторая строка  ",
    "",
    "   \t\n  ",
    42,
    null,
    "Второй",
    "Третий\nс переносом",
    "Четвёртый",
    "Пятый",
    "Шестой (лишний)",
    "Седьмой (лишний)",
  ];
  assert.deepEqual(normalizeExactTextVariants(input), [
    "Первая строка\nВторая строка",
    "Второй",
    "Третий\nс переносом",
    "Четвёртый",
    "Пятый",
  ]);
});

test("normalizeExactTextVariants returns [] when both variants and legacyFallback are empty", () => {
  assert.deepEqual(normalizeExactTextVariants([], ""), []);
  assert.deepEqual(normalizeExactTextVariants(["   "], "   \n "), []);
  assert.deepEqual(getEditableExactTextVariants([], ""), [""]);
});

test("pickExactTextVariant handles 0 and 1 variants deterministically", () => {
  assert.equal(pickExactTextVariant([]), null);
  assert.deepEqual(pickExactTextVariant(["Один вариант"]), { text: "Один вариант", index: 0 });
  assert.deepEqual(pickExactTextVariant(["Один вариант"], { excludeIndex: 0, rng: () => 0.99 }), {
    text: "Один вариант",
    index: 0,
  });
});

test("pickExactTextVariant samples uniformly using deterministic rng", () => {
  const variants = ["A", "B", "C", "D"];
  assert.deepEqual(pickExactTextVariant(variants, { rng: () => 0 }), { text: "A", index: 0 });
  assert.deepEqual(pickExactTextVariant(variants, { rng: () => 0.25 }), { text: "B", index: 1 });
  assert.deepEqual(pickExactTextVariant(variants, { rng: () => 0.5 }), { text: "C", index: 2 });
  assert.deepEqual(pickExactTextVariant(variants, { rng: () => 0.99 }), { text: "D", index: 3 });
  assert.deepEqual(pickExactTextVariant(variants, { rng: () => 1 }), { text: "D", index: 3 });
  assert.deepEqual(pickExactTextVariant(variants, { rng: () => Number.NaN }), { text: "A", index: 0 });
});

test("pickExactTextVariant never returns excludeIndex when variants.length >= 2", () => {
  const variants = ["V1", "V2", "V3", "V4", "V5"];
  const rngValues = [0, 0.1, 0.24, 0.25, 0.49, 0.5, 0.74, 0.75, 0.99, 0.99999, 1];

  for (let excludeIndex = 0; excludeIndex < variants.length; excludeIndex += 1) {
    for (const r of rngValues) {
      const picked = pickExactTextVariant(variants, { excludeIndex, rng: () => r });
      assert.ok(picked !== null);
      assert.notEqual(
        picked.index,
        excludeIndex,
        `excludeIndex=${excludeIndex} should not be picked for rng=${r}`,
      );
      assert.equal(picked.text, variants[picked.index]);
    }
  }

  // Two variants strictly alternate when excluding the previous index
  assert.deepEqual(pickExactTextVariant(["X", "Y"], { excludeIndex: 0, rng: () => 0 }), {
    text: "Y",
    index: 1,
  });
  assert.deepEqual(pickExactTextVariant(["X", "Y"], { excludeIndex: 1, rng: () => 0.99 }), {
    text: "X",
    index: 0,
  });

  // Out-of-bounds or null excludeIndex does not restrict candidates
  assert.deepEqual(pickExactTextVariant(["X", "Y"], { excludeIndex: null, rng: () => 0 }), {
    text: "X",
    index: 0,
  });
  assert.deepEqual(pickExactTextVariant(["X", "Y"], { excludeIndex: 99, rng: () => 0.99 }), {
    text: "Y",
    index: 1,
  });
});

test("picked variant renders placeholders while preserving internal line breaks", () => {
  const variants = [
    "Привет, {{Имя}}!\nСмотрел ваш сайт {{Сайт}}.\nГород: {{Город}}.",
    "Здравствуйте, {{Имя}}!\nПишу по номеру {{Телефон}}, нашёл вас в {{Соцсети}}.",
  ];
  const contact = {
    Имя: "Анна",
    Сайт: "https://example.com",
    Соцсети: "@anna_studio",
    Телефон: "+421905111222",
    Город: "Братислава",
  };
  const mapping = {
    contact: "Телефон",
    website: "Сайт",
    name: "Имя",
    social: "Соцсети",
  };

  const picked0 = pickExactTextVariant(variants, { excludeIndex: 1, rng: () => 0 });
  assert.ok(picked0);
  assert.equal(
    renderFixedMessage(picked0.text, contact, mapping),
    "Привет, Анна!\nСмотрел ваш сайт https://example.com.\nГород: Братислава.",
  );

  const picked1 = pickExactTextVariant(variants, { excludeIndex: 0, rng: () => 0 });
  assert.ok(picked1);
  assert.equal(
    renderFixedMessage(picked1.text, contact, mapping),
    "Здравствуйте, Анна!\nПишу по номеру +421905111222, нашёл вас в @anna_studio.",
  );
});
