import assert from "node:assert/strict";

import { blankQuiz, defaultConsultant, emptySeo, parseQuizSchema } from "@/lib/sites/quiz-schema";
import { applyQuizTranslations, extractQuizTranslatableFields, validateTranslatedQuiz } from "@/lib/sites/translate";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Updating, trimming, and max-length clamping of consultant.name and consultant.role across languages
  {
    for (const language of ["sk", "ru", "en"] as const) {
      const base = blankQuiz("Test", language);
      const longName = `  ${"N".repeat(75)}  `;
      const longRole = `  ${"R".repeat(95)}  `;

      const custom = parseQuizSchema(
        {
          ...base,
          consultant: {
            ...base.consultant,
            enabled: true,
            name: "  Marek Novák  ",
            role: "  Odborník na renovácie  ",
          },
        },
        language,
      );
      assert.equal(custom.language, language);
      assert.equal(custom.consultant.enabled, true);
      assert.equal(custom.consultant.name, "Marek Novák");
      assert.equal(custom.consultant.role, "Odborník na renovácie");

      const clamped = parseQuizSchema(
        {
          ...base,
          consultant: {
            ...base.consultant,
            name: longName,
            role: longRole,
          },
        },
        language,
      );
      assert.equal(clamped.consultant.name.length, 60);
      assert.equal(clamped.consultant.role.length, 80);
    }
    pass("Custom consultant.name and consultant.role are saved, trimmed, and clamped cleanly across languages");
  }

  // 2. Intentionally cleared role/name stay empty (no fallback resurrection on parse/reload/publish)
  {
    const baseSk = blankQuiz("Rekonštrukcia", "sk");
    const clearedRole = parseQuizSchema(
      {
        ...baseSk,
        consultant: {
          ...baseSk.consultant,
          enabled: true,
          name: "Marek Novák",
          role: "",
        },
      },
      "sk",
    );
    assert.equal(clearedRole.consultant.name, "Marek Novák");
    assert.equal(clearedRole.consultant.role, "");

    const whitespaceCleared = parseQuizSchema(
      {
        ...baseSk,
        consultant: {
          ...baseSk.consultant,
          enabled: true,
          name: "   ",
          role: "   ",
        },
      },
      "sk",
    );
    assert.equal(whitespaceCleared.consultant.name, "");
    assert.equal(whitespaceCleared.consultant.role, "");
    pass("Intentionally cleared consultant name/role remain empty after parseQuizSchema");
  }

  // 3. Backward compatibility: omitted consultant or omitted name/role fall back to localized defaults
  {
    const omittedConsultant = parseQuizSchema({ language: "sk", startScreen: { headline: "Kvíz" }, steps: [] }, "sk");
    const expectedSk = defaultConsultant(false, "sk");
    assert.equal(omittedConsultant.consultant.name, expectedSk.name);
    assert.equal(omittedConsultant.consultant.role, expectedSk.role);

    const omittedFields = parseQuizSchema(
      {
        language: "en",
        consultant: {
          enabled: true,
          defaultMode: "text",
        },
      },
      "en",
    );
    const expectedEn = defaultConsultant(true, "en");
    assert.equal(omittedFields.consultant.enabled, true);
    assert.equal(omittedFields.consultant.name, expectedEn.name);
    assert.equal(omittedFields.consultant.role, expectedEn.role);
    pass("Omitted consultant or omitted name/role safely fall back to localized defaults");
  }

  // 4. Active language switching and AI translation round-trip respect both filled and cleared consultant fields
  {
    const skQuiz = blankQuiz("Renovácia kúpeľne", "sk");
    skQuiz.consultant = {
      ...skQuiz.consultant,
      enabled: true,
      name: "Marek Novák",
      role: "Odborník na renovácie",
    };

    // Switching active language in studio preserves edited consultant profile (including cleared role)
    const switchedToRu = parseQuizSchema({ ...skQuiz, language: "ru", consultant: { ...skQuiz.consultant, role: "" } }, "sk");
    assert.equal(switchedToRu.language, "ru");
    assert.equal(switchedToRu.consultant.name, "Marek Novák");
    assert.equal(switchedToRu.consultant.role, "");

    // Translating non-empty name & role from sk -> en and sk -> ru
    const seo = emptySeo("Renovácia kúpeľne");
    const fields = extractQuizTranslatableFields({ title: "Renovácia kúpeľne", subtitle: "", seo, draft: skQuiz });
    assert.equal(fields["consultant.name"], "Marek Novák");
    assert.equal(fields["consultant.role"], "Odborník na renovácie");

    const enMap = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        key === "consultant.name" ? "Marek Novak" : key === "consultant.role" ? "Renovation Expert" : `[EN] ${value}`,
      ]),
    );
    const enApplied = applyQuizTranslations({ title: "Renovácia kúpeľne", subtitle: "", seo, draft: skQuiz }, enMap, "en");
    assert.equal(validateTranslatedQuiz(skQuiz, enApplied.draft, "en").ok, true);
    assert.equal(enApplied.draft.consultant.name, "Marek Novak");
    assert.equal(enApplied.draft.consultant.role, "Renovation Expert");

    const ruMap = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        key === "consultant.name" ? "Марек Новак" : key === "consultant.role" ? "Эксперт по ремонту" : `[RU] ${value}`,
      ]),
    );
    const ruApplied = applyQuizTranslations({ title: "Renovácia kúpeľne", subtitle: "", seo, draft: skQuiz }, ruMap, "ru");
    assert.equal(validateTranslatedQuiz(skQuiz, ruApplied.draft, "ru").ok, true);
    assert.equal(ruApplied.draft.consultant.name, "Марек Новак");
    assert.equal(ruApplied.draft.consultant.role, "Эксперт по ремонту");

    // Translating when role was intentionally cleared must keep role empty in target language
    const noRoleQuiz = {
      ...skQuiz,
      consultant: { ...skQuiz.consultant, role: "" },
    };
    const noRoleFields = extractQuizTranslatableFields({ title: "Renovácia kúpeľne", subtitle: "", seo, draft: noRoleQuiz });
    assert.equal(noRoleFields["consultant.name"], "Marek Novák");
    assert.equal("consultant.role" in noRoleFields, false);

    const noRoleEnMap = Object.fromEntries(
      Object.entries(noRoleFields).map(([key, value]) => [
        key,
        key === "consultant.name" ? "Marek Novak" : `[EN] ${value}`,
      ]),
    );
    const noRoleApplied = applyQuizTranslations({ title: "Renovácia kúpeľne", subtitle: "", seo, draft: noRoleQuiz }, noRoleEnMap, "en");
    assert.equal(validateTranslatedQuiz(noRoleQuiz, noRoleApplied.draft, "en").ok, true);
    assert.equal(noRoleApplied.draft.consultant.name, "Marek Novak");
    assert.equal(noRoleApplied.draft.consultant.role, "");
    pass("Active language switching and translations preserve and update consultant name/role without resurrecting cleared role");
  }

  console.log(`\nALL ${passed} CONSULTANT PROFILE TESTS PASSED`);
}

runTests();
