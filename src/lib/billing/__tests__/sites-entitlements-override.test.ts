import assert from "node:assert/strict";

import {
  computeLockedSubmissionIds,
  FREE_SITES_LEAD_LIMIT,
  isManualSitesGrantExpired,
  isSiteLeadUnlocked,
  resolveFreeSitesLeadLimit,
  resolveUserSitesPlan,
} from "@/lib/billing/sites-plans";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. resolveFreeSitesLeadLimit
  {
    assert.equal(resolveFreeSitesLeadLimit(null), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(undefined), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(-1), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(-100), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(Number.NaN), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(Number.POSITIVE_INFINITY), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(12.5), FREE_SITES_LEAD_LIMIT);
    assert.equal(resolveFreeSitesLeadLimit(50), 50);
    assert.equal(resolveFreeSitesLeadLimit(30), 30);
    assert.equal(resolveFreeSitesLeadLimit(0), 0);
    pass("resolveFreeSitesLeadLimit handles null/undefined/invalid values and valid non-negative integers");
  }

  // 2. isSiteLeadUnlocked & computeLockedSubmissionIds with custom limits
  {
    const ids = Array.from({ length: 15 }, (_, index) => `lead-${index + 1}`);

    // Limit 50 on free: all 15 unlocked
    assert.equal(isSiteLeadUnlocked("free", 15, 50), true);
    assert.equal(isSiteLeadUnlocked("free", 50, 50), true);
    assert.equal(isSiteLeadUnlocked("free", 51, 50), false);
    assert.equal(computeLockedSubmissionIds(ids, "free", 50).size, 0);

    // Default limit (null / 10) on free: first 10 unlocked, last 5 locked
    assert.equal(isSiteLeadUnlocked("free", 10, null), true);
    assert.equal(isSiteLeadUnlocked("free", 11, null), false);
    const lockedDefault = computeLockedSubmissionIds(ids, "free", null);
    assert.deepEqual([...lockedDefault], ["lead-11", "lead-12", "lead-13", "lead-14", "lead-15"]);

    // Limit 0 on free: every lead locked
    assert.equal(isSiteLeadUnlocked("free", 1, 0), false);
    const lockedZero = computeLockedSubmissionIds(["lead-1", "lead-2", "lead-3"], "free", 0);
    assert.deepEqual([...lockedZero], ["lead-1", "lead-2", "lead-3"]);

    // Paid plans always unlocked regardless of custom limit
    for (const plan of ["starter", "pro", "agency"] as const) {
      assert.equal(isSiteLeadUnlocked(plan, 1, 0), true);
      assert.equal(isSiteLeadUnlocked(plan, 999, 10), true);
      assert.equal(computeLockedSubmissionIds(ids, plan, 0).size, 0);
    }
    pass("isSiteLeadUnlocked and computeLockedSubmissionIds respect custom free lead limits and paid plans");
  }

  // 3. isManualSitesGrantExpired & resolveUserSitesPlan
  {
    const now = new Date("2026-12-21T10:00:00.000Z");
    const future = "2026-12-28T10:00:00.000Z";
    const past = "2026-12-20T10:00:00.000Z";
    const exact = now.toISOString();

    // Manual starter with future expiration stays active
    assert.equal(
      isManualSitesGrantExpired({ subscriptionEndsAt: future, paddleSubscriptionId: null }, now),
      false,
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "starter", subscriptionEndsAt: future, paddleSubscriptionId: null }, now),
      "starter",
    );

    // Manual starter/pro with past or exact expiration falls back to free
    assert.equal(
      isManualSitesGrantExpired({ subscriptionEndsAt: past, paddleSubscriptionId: null }, now),
      true,
    );
    assert.equal(
      isManualSitesGrantExpired({ subscriptionEndsAt: exact, paddleSubscriptionId: "" }, now),
      true,
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "starter", subscriptionEndsAt: past, paddleSubscriptionId: null }, now),
      "free",
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "pro", subscriptionEndsAt: exact, paddleSubscriptionId: "   " }, now),
      "free",
    );

    // Manual starter without expiration stays active indefinitely
    assert.equal(
      isManualSitesGrantExpired({ subscriptionEndsAt: null, paddleSubscriptionId: null }, now),
      false,
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "starter", subscriptionEndsAt: null, paddleSubscriptionId: null }, now),
      "starter",
    );

    // Paddle-backed subscription is NOT expired by manual grant check
    assert.equal(
      isManualSitesGrantExpired({ subscriptionEndsAt: past, paddleSubscriptionId: "sub_12345" }, now),
      false,
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "starter", subscriptionEndsAt: past, paddleSubscriptionId: "sub_12345" }, now),
      "starter",
    );

    // Admin and bundle bypass manual expiration
    assert.equal(
      isManualSitesGrantExpired({ isAdmin: true, subscriptionEndsAt: past, paddleSubscriptionId: null }, now),
      false,
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "starter", isAdmin: true, subscriptionEndsAt: past }, now),
      "agency",
    );
    assert.equal(
      isManualSitesGrantExpired({ isBundleActive: true, subscriptionEndsAt: past, paddleSubscriptionId: null }, now),
      false,
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "starter", isBundleActive: true, subscriptionEndsAt: past }, now),
      "pro",
    );
    assert.equal(
      resolveUserSitesPlan({ tierSites: "agency", isBundleActive: true, subscriptionEndsAt: past }, now),
      "agency",
    );

    // Snake_case DB row shape
    assert.equal(
      isManualSitesGrantExpired({ is_admin: false, is_bundle_active: false, paddle_subscription_id: null, subscription_ends_at: past }, now),
      true,
    );
    assert.equal(
      isManualSitesGrantExpired({ is_admin: false, is_bundle_active: false, paddle_subscription_id: "sub_999", subscription_ends_at: past }, now),
      false,
    );
    pass("isManualSitesGrantExpired and resolveUserSitesPlan handle manual expiry, Paddle, admin, bundle, and snake_case");
  }

  console.log(`\nALL ${passed} SITES ENTITLEMENTS OVERRIDE TESTS PASSED`);
}

runTests();
