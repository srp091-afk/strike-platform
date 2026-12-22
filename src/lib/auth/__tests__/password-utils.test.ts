import assert from "node:assert/strict";

import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  formatLoginCredentialsSnippet,
  generateReadablePassword,
  mapLoginErrorToKey,
  validatePasswordPair,
  validateSinglePassword,
} from "@/lib/auth/password-utils";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. validateSinglePassword
  {
    assert.deepEqual(validateSinglePassword("1234567"), { ok: false, code: "too_short" });
    assert.deepEqual(validateSinglePassword("a".repeat(MAX_PASSWORD_LENGTH + 1)), {
      ok: false,
      code: "too_long",
    });
    assert.deepEqual(validateSinglePassword("a".repeat(MIN_PASSWORD_LENGTH)), { ok: true });
    assert.deepEqual(validateSinglePassword("ValidPass99"), { ok: true });
    pass("validateSinglePassword enforces 8..72 length boundaries");
  }

  // 2. validatePasswordPair
  {
    assert.deepEqual(validatePasswordPair("short", "short"), { ok: false, code: "too_short" });
    assert.deepEqual(validatePasswordPair("a".repeat(73), "a".repeat(73)), {
      ok: false,
      code: "too_long",
    });
    assert.deepEqual(validatePasswordPair("ValidPass99", "OtherPass99"), {
      ok: false,
      code: "mismatch",
    });
    assert.deepEqual(validatePasswordPair("ValidPass99", "ValidPass99"), { ok: true });
    pass("validatePasswordPair validates length and confirmation match");
  }

  // 3. generateReadablePassword
  {
    const ambiguous = /[0Oo1lI|]/;
    for (let i = 0; i < 40; i += 1) {
      const pw = generateReadablePassword(12);
      assert.equal(pw.length, 12);
      assert.equal(ambiguous.test(pw), false, `Password contained ambiguous char: ${pw}`);
      assert.equal(/[A-Z]/.test(pw), true, `Password missing uppercase: ${pw}`);
      assert.equal(/[a-z]/.test(pw), true, `Password missing lowercase: ${pw}`);
      assert.equal(/[2-9]/.test(pw), true, `Password missing digit: ${pw}`);
    }
    assert.equal(generateReadablePassword(4).length, MIN_PASSWORD_LENGTH);
    pass("generateReadablePassword creates 12-char readable passwords without ambiguous characters");
  }

  // 4. formatLoginCredentialsSnippet
  {
    const snippet = formatLoginCredentialsSnippet({
      loginUrl: "https://www.strikeplatform.io/login/",
      email: "  client@example.sk  ",
      password: "Abc234Def567",
      passwordLabel: "Пароль",
    });
    assert.equal(
      snippet,
      "URL: https://www.strikeplatform.io/login\nEmail: client@example.sk\nПароль: Abc234Def567",
    );
    pass("formatLoginCredentialsSnippet formats clean copyable login details");
  }

  // 5. mapLoginErrorToKey
  {
    assert.equal(mapLoginErrorToKey("Invalid login credentials"), "errInvalidCredentials");
    assert.equal(mapLoginErrorToKey("Email not confirmed"), "errEmailNotConfirmed");
    assert.equal(mapLoginErrorToKey("User already registered"), "errUserExists");
    assert.equal(mapLoginErrorToKey("Password should be at least 8 characters"), "errPasswordTooShort");
    assert.equal(mapLoginErrorToKey("For security purposes, you can only request this after 58 seconds"), "errRateLimit");
    assert.equal(mapLoginErrorToKey("expired_link"), "errLinkExpired");
    assert.equal(mapLoginErrorToKey("pkce_mismatch"), "errPkceMismatch");
    assert.equal(mapLoginErrorToKey("confirm_failed"), "errConfirmFailed");
    assert.equal(mapLoginErrorToKey("Something unexpected"), "errGeneric");
    pass("mapLoginErrorToKey maps Supabase auth error messages to localized keys");
  }

  console.log(`\nALL ${passed} PASSWORD UTIL TESTS PASSED`);
}

runTests();
