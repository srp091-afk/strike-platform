import assert from "node:assert/strict";
import { test } from "node:test";

import {
  APP_DICTIONARIES,
  formatChatTimestamp,
  formatRelativeDate,
  interpolate,
  localizeDefaultCrmLabel,
  translate,
} from "@/lib/i18n";

function flattenLeaves(obj: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (!obj || typeof obj !== "object") return out;
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out[path] = value;
    } else if (value && typeof value === "object") {
      Object.assign(out, flattenLeaves(value, path));
    }
  }
  return out;
}

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

test("dictionaries have 100% leaf key parity across ru, en, sk", () => {
  const ruKeys = Object.keys(flattenLeaves(APP_DICTIONARIES.ru)).sort();
  const enKeys = Object.keys(flattenLeaves(APP_DICTIONARIES.en)).sort();
  const skKeys = Object.keys(flattenLeaves(APP_DICTIONARIES.sk)).sort();

  assert.deepEqual(enKeys, ruKeys, "en dictionary keys must match ru");
  assert.deepEqual(skKeys, ruKeys, "sk dictionary keys must match ru");
});

test("dictionaries have no empty strings and identical placeholders", () => {
  const ruLeaves = flattenLeaves(APP_DICTIONARIES.ru);
  const enLeaves = flattenLeaves(APP_DICTIONARIES.en);
  const skLeaves = flattenLeaves(APP_DICTIONARIES.sk);

  for (const key of Object.keys(ruLeaves)) {
    for (const [locale, map] of [
      ["ru", ruLeaves],
      ["en", enLeaves],
      ["sk", skLeaves],
    ] as const) {
      const value = map[key];
      assert.equal(typeof value, "string", `${locale}:${key} must be a string`);
      assert.ok(value.trim().length > 0, `${locale}:${key} must not be empty`);
    }

    const ruVars = extractPlaceholders(ruLeaves[key]!);
    assert.deepEqual(
      extractPlaceholders(enLeaves[key]!),
      ruVars,
      `en:${key} placeholders mismatch`,
    );
    assert.deepEqual(
      extractPlaceholders(skLeaves[key]!),
      ruVars,
      `sk:${key} placeholders mismatch`,
    );
  }
});

test("en and sk dictionaries contain no Cyrillic characters", () => {
  const cyrillic = /[\u0400-\u04FF]/;
  for (const locale of ["en", "sk"] as const) {
    const leaves = flattenLeaves(APP_DICTIONARIES[locale]);
    for (const [key, value] of Object.entries(leaves)) {
      // Skip explicit native language self-names in metadata only (none in dicts).
      assert.equal(
        cyrillic.test(value),
        false,
        `${locale}:${key} unexpectedly contains Cyrillic: "${value}"`,
      );
    }
  }
});

test("interpolate and translate replace placeholders cleanly", () => {
  assert.equal(interpolate("Hello, {name}!", { name: "Alex" }), "Hello, Alex!");
  assert.equal(interpolate("Keep {missing}", {}), "Keep {missing}");
  assert.equal(
    translate("en", "crm.deals.dealDeleted", { title: "Audit" }),
    "Deal “Audit” deleted",
  );
  assert.equal(
    translate("sk", "crm.deals.dealDeleted", { title: "Audit" }),
    "Obchod „Audit“ bol odstránený",
  );
});

test("formatRelativeDate handles today/yesterday/tomorrow across locales", () => {
  const now = new Date(2026, 5, 10, 14, 30, 0); // June 10, 2026 14:30 local
  const todayIso = new Date(2026, 5, 10, 8, 5, 0).toISOString();
  const yesterdayIso = new Date(2026, 5, 9, 19, 15, 0).toISOString();
  const tomorrowIso = new Date(2026, 5, 11, 10, 0, 0).toISOString();

  assert.equal(formatRelativeDate(todayIso, "ru", now.getTime(), "past"), "Сегодня, 08:05");
  assert.equal(formatRelativeDate(todayIso, "en", now.getTime(), "past"), "Today, 08:05");
  assert.equal(formatRelativeDate(todayIso, "sk", now.getTime(), "past"), "Dnes, 08:05");

  assert.equal(formatRelativeDate(yesterdayIso, "en", now.getTime(), "past"), "Yesterday, 19:15");
  assert.equal(formatRelativeDate(yesterdayIso, "sk", now.getTime(), "past"), "Včera, 19:15");

  assert.equal(formatRelativeDate(tomorrowIso, "en", now.getTime(), "future"), "Tomorrow, 10:00");
  assert.equal(formatRelativeDate(tomorrowIso, "sk", now.getTime(), "future"), "Zajtra, 10:00");
});

test("formatChatTimestamp formats valid timestamps and ignores empty values", () => {
  assert.equal(formatChatTimestamp(null, "en"), "");
  const stamp = formatChatTimestamp("2026-06-10T04:05:00.000Z", "sk");
  assert.ok(stamp.includes("08:05"), `Expected UTC+4 08:05 in "${stamp}"`);
});

test("localizeDefaultCrmLabel translates system defaults and preserves custom labels", () => {
  assert.equal(localizeDefaultCrmLabel("Основные продажи", "en"), "Main Sales");
  assert.equal(localizeDefaultCrmLabel("Основные продажи", "sk"), "Hlavný predaj");
  assert.equal(localizeDefaultCrmLabel("Новая", "en"), "New");
  assert.equal(localizeDefaultCrmLabel("В работе", "sk"), "V riešení");
  assert.equal(localizeDefaultCrmLabel("Дорого", "en"), "Too expensive");
  assert.equal(localizeDefaultCrmLabel("Custom VIP Stage", "sk"), "Custom VIP Stage");
  assert.equal(localizeDefaultCrmLabel("Моя воронка B2B", "en"), "Моя воронка B2B");
});
