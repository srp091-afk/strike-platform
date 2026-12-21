import assert from "node:assert/strict";

import {
  buildAdminSitesProfileUpdate,
  computePresetEndsAt,
  parseAdminTierSitesInput,
  parseSitesFreeLeadLimitInput,
  parseSubscriptionEndsAtInput,
} from "@/lib/admin/sites-access";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const uid = "7178cc93-b4dc-4c94-8a57-6158e108cd0d";
  const now = new Date("2026-12-21T10:00:00.000Z");

  // 1. parseSitesFreeLeadLimitInput
  {
    assert.deepEqual(parseSitesFreeLeadLimitInput(null), { ok: true, value: null });
    assert.deepEqual(parseSitesFreeLeadLimitInput(""), { ok: true, value: null });
    assert.deepEqual(parseSitesFreeLeadLimitInput("   "), { ok: true, value: null });
    assert.deepEqual(parseSitesFreeLeadLimitInput(0), { ok: true, value: 0 });
    assert.deepEqual(parseSitesFreeLeadLimitInput(30), { ok: true, value: 30 });
    assert.deepEqual(parseSitesFreeLeadLimitInput(50), { ok: true, value: 50 });
    assert.deepEqual(parseSitesFreeLeadLimitInput("50"), { ok: true, value: 50 });
    assert.deepEqual(parseSitesFreeLeadLimitInput("0"), { ok: true, value: 0 });

    assert.equal(parseSitesFreeLeadLimitInput(-1).ok, false);
    assert.equal(parseSitesFreeLeadLimitInput("-5").ok, false);
    assert.equal(parseSitesFreeLeadLimitInput(12.5).ok, false);
    assert.equal(parseSitesFreeLeadLimitInput("abc").ok, false);
    assert.equal(parseSitesFreeLeadLimitInput(Number.NaN).ok, false);
    assert.equal(parseSitesFreeLeadLimitInput(Number.POSITIVE_INFINITY).ok, false);
    assert.equal(parseSitesFreeLeadLimitInput(true).ok, false);
    assert.equal(parseSitesFreeLeadLimitInput(2_000_000).ok, false);
    pass("parseSitesFreeLeadLimitInput accepts null/empty and valid integers >= 0, rejects invalid inputs");
  }

  // 2. parseAdminTierSitesInput
  {
    assert.deepEqual(parseAdminTierSitesInput("free"), { ok: true, value: "free" });
    assert.deepEqual(parseAdminTierSitesInput("starter"), { ok: true, value: "starter" });
    assert.deepEqual(parseAdminTierSitesInput("PRO"), { ok: true, value: "pro" });
    assert.deepEqual(parseAdminTierSitesInput(" agency "), { ok: true, value: "agency" });

    assert.equal(parseAdminTierSitesInput("enterprise").ok, false);
    assert.equal(parseAdminTierSitesInput("").ok, false);
    assert.equal(parseAdminTierSitesInput(null).ok, false);
    pass("parseAdminTierSitesInput allows free/starter/pro/agency and rejects unknown tiers");
  }

  // 3. parseSubscriptionEndsAtInput & computePresetEndsAt
  {
    assert.deepEqual(parseSubscriptionEndsAtInput(null), { ok: true, value: null });
    assert.deepEqual(parseSubscriptionEndsAtInput(""), { ok: true, value: null });
    assert.deepEqual(parseSubscriptionEndsAtInput("2026-12-28T10:00:00.000Z"), {
      ok: true,
      value: "2026-12-28T10:00:00.000Z",
    });
    assert.equal(parseSubscriptionEndsAtInput("not-a-date").ok, false);
    assert.equal(parseSubscriptionEndsAtInput(12345).ok, false);
    assert.equal(computePresetEndsAt(7, now), "2026-12-28T10:00:00.000Z");
    pass("parseSubscriptionEndsAtInput and computePresetEndsAt validate and calculate dates accurately");
  }

  // 4. buildAdminSitesProfileUpdate
  {
    assert.equal(buildAdminSitesProfileUpdate({ userId: "bad-id", sitesFreeLeadLimit: 50 }, {}, now).ok, false);
    assert.equal(buildAdminSitesProfileUpdate({ userId: uid }, {}, now).ok, false);

    // Custom limit set & reset
    const setLimit = buildAdminSitesProfileUpdate({ userId: uid, sitesFreeLeadLimit: 50 }, {}, now);
    assert.equal(setLimit.ok, true);
    if (setLimit.ok) {
      assert.deepEqual(setLimit.patch, {
        sites_free_lead_limit: 50,
        updated_at: now.toISOString(),
      });
      assert.equal(setLimit.touchesPaddleSubscription, false);
    }

    const resetLimit = buildAdminSitesProfileUpdate({ userId: uid, sitesFreeLeadLimit: null }, {}, now);
    assert.equal(resetLimit.ok, true);
    if (resetLimit.ok) {
      assert.deepEqual(resetLimit.patch, {
        sites_free_lead_limit: null,
        updated_at: now.toISOString(),
      });
    }

    // Grant temporary starter (no Paddle)
    const futureIso = computePresetEndsAt(7, now);
    const tempGrant = buildAdminSitesProfileUpdate(
      { userId: uid, tierSites: "starter", subscriptionEndsAt: futureIso },
      { paddleSubscriptionId: null },
      now,
    );
    assert.equal(tempGrant.ok, true);
    if (tempGrant.ok) {
      assert.deepEqual(tempGrant.patch, {
        tier_sites: "starter",
        subscription_ends_at: futureIso,
        subscription_status: "active",
        updated_at: now.toISOString(),
      });
      assert.equal(tempGrant.touchesPaddleSubscription, false);
    }

    // Reset to Free (no Paddle)
    const resetFree = buildAdminSitesProfileUpdate(
      { userId: uid, resetToFree: true },
      { paddleSubscriptionId: null },
      now,
    );
    assert.equal(resetFree.ok, true);
    if (resetFree.ok) {
      assert.deepEqual(resetFree.patch, {
        tier_sites: "free",
        subscription_ends_at: null,
        subscription_status: null,
        updated_at: now.toISOString(),
      });
      assert.equal(resetFree.touchesPaddleSubscription, false);
    }

    // Paddle warning flag when touching tier_sites, and no warning when touching only limit
    const paddleTier = buildAdminSitesProfileUpdate(
      { userId: uid, tierSites: "pro" },
      { paddleSubscriptionId: "sub_12345" },
      now,
    );
    assert.equal(paddleTier.ok, true);
    if (paddleTier.ok) {
      assert.equal(paddleTier.touchesPaddleSubscription, true);
      assert.equal("subscription_status" in paddleTier.patch, false);
    }

    const paddleLimitOnly = buildAdminSitesProfileUpdate(
      { userId: uid, sitesFreeLeadLimit: 30 },
      { paddleSubscriptionId: "sub_12345" },
      now,
    );
    assert.equal(paddleLimitOnly.ok, true);
    if (paddleLimitOnly.ok) {
      assert.equal(paddleLimitOnly.touchesPaddleSubscription, false);
    }

    pass("buildAdminSitesProfileUpdate builds safe patches, handles resetToFree, and flags Paddle subscriptions");
  }

  console.log(`\nALL ${passed} ADMIN SITES ACCESS TESTS PASSED`);
}

runTests();
