import assert from "node:assert/strict";

import {
  CRM_GUIDE_SEEN_KEY,
  CRM_GUIDE_STEPS,
  CRM_GUIDE_STEP_IDS,
  clampGuideStepIndex,
  getGuideStepById,
  getNextGuideStepIndex,
  getPrevGuideStepIndex,
  isFirstGuideStep,
  isLastGuideStep,
} from "@/lib/crm/crm-guide";
import { translate } from "@/lib/i18n";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Structure and order of 6 steps
  {
    assert.equal(CRM_GUIDE_SEEN_KEY, "strike_crm_guide_seen_v1");
    assert.equal(CRM_GUIDE_STEPS.length, 6);
    assert.deepEqual(
      CRM_GUIDE_STEPS.map((s) => s.id),
      [...CRM_GUIDE_STEP_IDS],
    );
    assert.equal(getGuideStepById("tasks").actionTab, "tasks");
    assert.equal(getGuideStepById("overview").actionTab, "deals");
    pass("defines all 6 CRM guide steps in the expected order");
  }

  // 2. Navigation boundary helpers
  {
    assert.equal(clampGuideStepIndex(-5), 0);
    assert.equal(clampGuideStepIndex(99), 5);
    assert.equal(clampGuideStepIndex(2.8), 2);
    assert.equal(clampGuideStepIndex(Number.NaN), 0);

    assert.equal(isFirstGuideStep(0), true);
    assert.equal(isFirstGuideStep(1), false);
    assert.equal(isLastGuideStep(5), true);
    assert.equal(isLastGuideStep(4), false);

    assert.equal(getPrevGuideStepIndex(0), 0);
    assert.equal(getPrevGuideStepIndex(3), 2);
    assert.equal(getNextGuideStepIndex(5), 5);
    assert.equal(getNextGuideStepIndex(2), 3);
    pass("clamps step indices and handles prev/next boundaries cleanly");
  }

  // 3. Every step translation key resolves to a non-empty string in ru, en, and sk
  {
    for (const locale of ["ru", "en", "sk"] as const) {
      for (const step of CRM_GUIDE_STEPS) {
        const keys = [
          step.navTitleKey,
          step.titleKey,
          step.subtitleKey,
          ...step.pointKeys,
          step.tipKey,
          ...(step.actionLabelKey ? [step.actionLabelKey] : []),
        ];
        for (const key of keys) {
          const val = translate(locale, key);
          assert.ok(val && val !== key, `Missing or empty translation for ${key} in ${locale}`);
        }
      }
      const counter = translate(locale, "crm.guide.stepCounter", { current: 2, total: 6 });
      assert.equal(counter.includes("2") && counter.includes("6"), true);
    }
    pass("all CRM guide keys resolve to non-empty strings in ru, en, and sk");
  }

  console.log(`\nALL ${passed} CRM GUIDE TESTS PASSED`);
}

runTests();
