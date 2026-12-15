import assert from "node:assert/strict";

import {
  buildEnableDemoPatch,
  buildRegeneratedDemoPatch,
  evaluateDemoLinkStatus,
  isDemoLinkExpired,
  sanitizeDemoConfigForSave,
} from "../demo-utils";
import { DEFAULT_VOICE_DEMO_CONFIG, validateDemoSlug, type VoiceDemoConfig } from "../types";

const NOW_MS = Date.parse("2026-12-15T10:00:00.000Z");
const PAST_ISO = "2026-12-14T10:00:00.000Z";
const FUTURE_ISO = "2026-12-20T10:00:00.000Z";

function makeDemo(overrides: Partial<VoiceDemoConfig> = {}): VoiceDemoConfig {
  return {
    ...DEFAULT_VOICE_DEMO_CONFIG,
    enabled: true,
    slug: "opt-big-mak",
    brandName: "Опт биг мак ООО",
    ...overrides,
  };
}

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. isDemoLinkExpired boundary and edge cases
  {
    assert.equal(isDemoLinkExpired(null, NOW_MS), false);
    assert.equal(isDemoLinkExpired(undefined, NOW_MS), false);
    assert.equal(isDemoLinkExpired("", NOW_MS), false);
    assert.equal(isDemoLinkExpired("not-a-date", NOW_MS), false);
    assert.equal(isDemoLinkExpired(FUTURE_ISO, NOW_MS), false);
    assert.equal(isDemoLinkExpired(PAST_ISO, NOW_MS), true);
    assert.equal(isDemoLinkExpired("2026-12-15T10:00:00.000Z", NOW_MS), true);
    pass("isDemoLinkExpired handles null, invalid, future, past, and exact boundary timestamps");
  }

  // 2. evaluateDemoLinkStatus for valid, expired, disabled, and limit_reached links
  {
    const openEnded = evaluateDemoLinkStatus({
      isActive: true,
      demo: makeDemo({ expiresAt: null, maxTotalMinutes: 15 }),
      usedSeconds: 120,
      nowMs: NOW_MS,
    });
    assert.deepEqual(openEnded, { ok: true, remainingTotalSeconds: 780 });

    const validFuture = evaluateDemoLinkStatus({
      isActive: true,
      demo: makeDemo({ expiresAt: FUTURE_ISO, maxTotalMinutes: null }),
      usedSeconds: 0,
      nowMs: NOW_MS,
    });
    assert.deepEqual(validFuture, { ok: true, remainingTotalSeconds: null });

    const expired = evaluateDemoLinkStatus({
      isActive: true,
      demo: makeDemo({ expiresAt: PAST_ISO }),
      usedSeconds: 0,
      nowMs: NOW_MS,
    });
    assert.deepEqual(expired, { ok: false, reason: "expired" });

    const inactiveAgent = evaluateDemoLinkStatus({
      isActive: false,
      demo: makeDemo({ expiresAt: FUTURE_ISO }),
      nowMs: NOW_MS,
    });
    assert.deepEqual(inactiveAgent, { ok: false, reason: "disabled" });

    const disabledDemo = evaluateDemoLinkStatus({
      isActive: true,
      demo: makeDemo({ enabled: false }),
      nowMs: NOW_MS,
    });
    assert.deepEqual(disabledDemo, { ok: false, reason: "disabled" });

    const emptySlug = evaluateDemoLinkStatus({
      isActive: true,
      demo: makeDemo({ slug: "   " }),
      nowMs: NOW_MS,
    });
    assert.deepEqual(emptySlug, { ok: false, reason: "disabled" });

    const limitReached = evaluateDemoLinkStatus({
      isActive: true,
      demo: makeDemo({ expiresAt: FUTURE_ISO, maxTotalMinutes: 5 }),
      usedSeconds: 300,
      nowMs: NOW_MS,
    });
    assert.deepEqual(limitReached, { ok: false, reason: "limit_reached" });
    pass("evaluateDemoLinkStatus accurately classifies active, expired, disabled, and limit-reached links");
  }

  // 3. buildRegeneratedDemoPatch generates a fresh slug, resets usage, and clears expired expiresAt
  {
    const expiredDemo = makeDemo({ slug: "old-slug9", expiresAt: PAST_ISO, usageResetAt: null });
    const patch = buildRegeneratedDemoPatch(expiredDemo, NOW_MS);
    assert.ok(patch.slug && patch.slug !== "old-slug9");
    assert.equal(validateDemoSlug(patch.slug).ok, true);
    assert.equal(patch.usageResetAt, new Date(NOW_MS).toISOString());
    assert.equal(patch.expiresAt, null);

    const regeneratedDemo: VoiceDemoConfig = { ...expiredDemo, ...patch };
    assert.deepEqual(
      evaluateDemoLinkStatus({ isActive: true, demo: regeneratedDemo, usedSeconds: 0, nowMs: NOW_MS }),
      { ok: true, remainingTotalSeconds: 900 },
    );

    const futureDemo = makeDemo({ slug: "valid-slug", expiresAt: FUTURE_ISO });
    const futurePatch = buildRegeneratedDemoPatch(futureDemo, NOW_MS);
    assert.equal("expiresAt" in futurePatch, false);
    pass("buildRegeneratedDemoPatch creates a new valid slug, resets usage, and clears stale expired dates");
  }

  // 4. buildEnableDemoPatch generates slug if missing and clears expired expiresAt
  {
    const disabledExpired = makeDemo({ enabled: false, slug: "", expiresAt: PAST_ISO });
    const patch = buildEnableDemoPatch(disabledExpired, NOW_MS);
    assert.equal(patch.enabled, true);
    assert.ok(patch.slug && validateDemoSlug(patch.slug).ok);
    assert.equal(patch.expiresAt, null);

    const disabledFuture = makeDemo({ enabled: false, slug: "keep-me99", expiresAt: FUTURE_ISO });
    const futurePatch = buildEnableDemoPatch(disabledFuture, NOW_MS);
    assert.deepEqual(futurePatch, { enabled: true });
    pass("buildEnableDemoPatch ensures valid slug and clears stale expired dates when enabling");
  }

  // 5. sanitizeDemoConfigForSave clears stale expired dates only on create/enable/regen/reset
  {
    // Creating new enabled demo with stale expired date
    const created = sanitizeDemoConfigForSave(null, makeDemo({ expiresAt: PAST_ISO }), NOW_MS);
    assert.equal(created.expiresAt, null);

    // Re-enabling a disabled (or duplicated) demo that carried an old expired date
    const reEnabled = sanitizeDemoConfigForSave(
      makeDemo({ enabled: false, slug: "", expiresAt: PAST_ISO }),
      makeDemo({ enabled: true, slug: "freshslug", expiresAt: PAST_ISO }),
      NOW_MS,
    );
    assert.equal(reEnabled.expiresAt, null);

    // Regenerating slug on server save while carrying stale expired date
    const slugChanged = sanitizeDemoConfigForSave(
      makeDemo({ slug: "oldslug12", expiresAt: PAST_ISO }),
      makeDemo({ slug: "newslug34", expiresAt: PAST_ISO }),
      NOW_MS,
    );
    assert.equal(slugChanged.expiresAt, null);

    // Resetting usageResetAt while carrying stale expired date
    const usageReset = sanitizeDemoConfigForSave(
      makeDemo({ expiresAt: PAST_ISO, usageResetAt: null }),
      makeDemo({ expiresAt: PAST_ISO, usageResetAt: new Date(NOW_MS).toISOString() }),
      NOW_MS,
    );
    assert.equal(usageReset.expiresAt, null);

    // Unrelated save on an already-expired demo preserves expired status
    const untouchedExpired = sanitizeDemoConfigForSave(
      makeDemo({ expiresAt: PAST_ISO, brandName: "Old" }),
      makeDemo({ expiresAt: PAST_ISO, brandName: "New" }),
      NOW_MS,
    );
    assert.equal(untouchedExpired.expiresAt, PAST_ISO);

    // Valid future expiresAt is always preserved on regeneration/save
    const futurePreserved = sanitizeDemoConfigForSave(
      makeDemo({ slug: "oldslug12", expiresAt: PAST_ISO }),
      makeDemo({ slug: "newslug34", expiresAt: FUTURE_ISO }),
      NOW_MS,
    );
    assert.equal(futurePreserved.expiresAt, FUTURE_ISO);

    // Disabled demo is left untouched
    const disabledUntouched = sanitizeDemoConfigForSave(
      makeDemo({ enabled: false, expiresAt: PAST_ISO }),
      makeDemo({ enabled: false, expiresAt: PAST_ISO }),
      NOW_MS,
    );
    assert.equal(disabledUntouched.expiresAt, PAST_ISO);
    pass("sanitizeDemoConfigForSave resets stale expired dates on create/enable/regen without silently reviving untouched expired links");
  }

  console.log(`\nALL ${passed} DEMO LINK TESTS PASSED`);
}

runTests();
