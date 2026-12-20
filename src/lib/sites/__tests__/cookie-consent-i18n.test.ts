import assert from "node:assert/strict";
import { test } from "node:test";

import {
  COOKIE_CONSENT_COPY,
  getCookieConsentCopy,
  resolveCookieLanguage,
  type CookieConsentCopy,
} from "@/lib/sites/cookie-consent-i18n";
import { SITE_LANGUAGES } from "@/lib/sites/i18n";

const CYRILLIC = /[\u0400-\u04FF]/;
const CYRILLIC_LANGS = new Set(["ru", "uk"]);
const KEYS = Object.keys(COOKIE_CONSENT_COPY.en) as (keyof CookieConsentCopy)[];

test("cookie copy covers all 16 site languages with non-empty strings", () => {
  assert.equal(SITE_LANGUAGES.length, 16);
  for (const { code } of SITE_LANGUAGES) {
    const copy = COOKIE_CONSENT_COPY[code];
    assert.ok(copy, `missing ${code}`);
    assert.deepEqual(Object.keys(copy).sort(), [...KEYS].sort(), `keys differ for ${code}`);
    for (const key of KEYS) assert.ok(copy[key].trim().length > 0, `${code}.${key} is empty`);
  }
  assert.ok(COOKIE_CONSENT_COPY.sk);
});

test("no Cyrillic in non-Cyrillic locales", () => {
  for (const { code } of SITE_LANGUAGES) {
    if (CYRILLIC_LANGS.has(code)) continue;
    for (const key of KEYS) assert.ok(!CYRILLIC.test(COOKIE_CONSENT_COPY[code][key]), `${code}.${key} has Cyrillic`);
  }
});

test("site copy does not mention a platform", () => {
  assert.ok(!/платформ/i.test(COOKIE_CONSENT_COPY.ru.intro));
});

test("unknown language falls back to EN, regional codes resolve", () => {
  assert.equal(getCookieConsentCopy("xx"), COOKIE_CONSENT_COPY.en);
  assert.equal(getCookieConsentCopy(undefined), COOKIE_CONSENT_COPY.en);
  assert.equal(getCookieConsentCopy(42), COOKIE_CONSENT_COPY.en);
  assert.equal(resolveCookieLanguage("SK"), "sk");
  assert.equal(resolveCookieLanguage("de-DE"), "de");
  assert.equal(getCookieConsentCopy("sk"), COOKIE_CONSENT_COPY.sk);
});

test("platform copy (null) stays Russian", () => {
  assert.match(getCookieConsentCopy(null).intro, /платформа/);
});
