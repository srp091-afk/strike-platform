import assert from "node:assert/strict";

import {
  buildStrikeBadgeHref,
  canAttachCustomDomain,
  canCreateSite,
  canHideStrikeBadge,
  canPublishSite,
  canTransferSite,
  canUseCustomDomain,
  FREE_SITES_LEAD_LIMIT,
  isSiteLeadUnlocked,
  normalizeSitesPlan,
  resolveUserSitesPlan,
  SITES_PLANS,
  sitesCheckoutKey,
  sitesPlanPrice,
} from "@/lib/billing/sites-plans";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Site creation and publish limits across free, starter, pro, agency
  {
    assert.equal(canCreateSite("free", 0), true);
    assert.equal(canCreateSite("free", 1), true);
    assert.equal(canCreateSite("free", 2), false);

    assert.equal(canPublishSite("free", 0), true);
    assert.equal(canPublishSite("free", 1), false);

    assert.equal(canCreateSite("starter", 2), true);
    assert.equal(canCreateSite("starter", 3), false);
    assert.equal(canPublishSite("starter", 2), true);
    assert.equal(canPublishSite("starter", 3), false);

    assert.equal(canCreateSite("pro", 9), true);
    assert.equal(canCreateSite("pro", 10), false);
    assert.equal(canPublishSite("pro", 9), true);
    assert.equal(canPublishSite("pro", 10), false);

    assert.equal(canCreateSite("agency", 29), true);
    assert.equal(canCreateSite("agency", 30), false);
    assert.equal(canPublishSite("agency", 29), true);
    assert.equal(canPublishSite("agency", 30), false);
    pass("Site creation and publication limits match free(2/1), starter(3/3), pro(10/10), agency(30/30)");
  }

  // 2. 10 free leads mechanic + instant unlock on any paid plan
  {
    assert.equal(FREE_SITES_LEAD_LIMIT, 10);
    for (let idx = 1; idx <= 10; idx += 1) {
      assert.equal(isSiteLeadUnlocked("free", idx), true, `Lead #${idx} must be unlocked on free`);
    }
    assert.equal(isSiteLeadUnlocked("free", 11), false);
    assert.equal(isSiteLeadUnlocked("free", 42), false);

    for (const paidPlan of ["starter", "pro", "agency"] as const) {
      assert.equal(isSiteLeadUnlocked(paidPlan, 1), true);
      assert.equal(isSiteLeadUnlocked(paidPlan, 11), true);
      assert.equal(isSiteLeadUnlocked(paidPlan, 1000), true);
    }
    pass("10 free leads unlock for 1..10 on free, lock 11+ on free, and unlock immediately on starter/pro/agency");
  }

  // 3. White-label badge removal & email site transfer strictly limited to agency; custom domain from starter
  {
    assert.equal(canUseCustomDomain("free"), false);
    assert.equal(canAttachCustomDomain("free", 0), false);
    assert.equal(canUseCustomDomain("starter"), true);
    assert.equal(canAttachCustomDomain("starter", 2), true);
    assert.equal(canAttachCustomDomain("starter", 3), false);
    assert.equal(canUseCustomDomain("pro"), true);
    assert.equal(canUseCustomDomain("agency"), true);

    assert.equal(canHideStrikeBadge("free"), false);
    assert.equal(canHideStrikeBadge("starter"), false);
    assert.equal(canHideStrikeBadge("pro"), false);
    assert.equal(canHideStrikeBadge("agency"), true);

    assert.equal(canTransferSite("free"), false);
    assert.equal(canTransferSite("starter"), false);
    assert.equal(canTransferSite("pro"), false);
    assert.equal(canTransferSite("agency"), true);
    pass("Custom domain opens from starter; white-label badge removal and site transfer are strictly agency-only");
  }

  // 4. resolveUserSitesPlan (bundle compatibility, admin override, legacy aliases)
  {
    assert.equal(normalizeSitesPlan(null), "free");
    assert.equal(normalizeSitesPlan("trial"), "free");
    assert.equal(normalizeSitesPlan("basic"), "starter");
    assert.equal(normalizeSitesPlan("start"), "starter");
    assert.equal(normalizeSitesPlan("starter"), "starter");
    assert.equal(normalizeSitesPlan("pro"), "pro");
    assert.equal(normalizeSitesPlan("agency"), "agency");

    assert.equal(resolveUserSitesPlan({ tierSites: "trial", isBundleActive: false, isAdmin: false }), "free");
    assert.equal(resolveUserSitesPlan({ tierSites: "trial", isBundleActive: true, isAdmin: false }), "pro");
    assert.equal(resolveUserSitesPlan({ tierSites: "agency", isBundleActive: true, isAdmin: false }), "agency");
    assert.equal(resolveUserSitesPlan({ tierSites: "free", isBundleActive: false, isAdmin: true }), "agency");
    pass("resolveUserSitesPlan handles free/legacy, STRIKE Business bundle (pro+), and admin (agency)");
  }

  // 5. Monthly & yearly (-20%) prices, SC credits, checkout keys, and badge referral URL
  {
    assert.equal(SITES_PLANS.starter.monthlyCredits, 500);
    assert.equal(SITES_PLANS.pro.monthlyCredits, 2000);
    assert.equal(SITES_PLANS.agency.monthlyCredits, 6000);

    assert.deepEqual(sitesPlanPrice("starter", "monthly"), {
      monthlyEquivalentUsd: 19,
      billedTotalUsd: 19,
      periodLabel: "в месяц",
    });
    assert.deepEqual(sitesPlanPrice("starter", "yearly"), {
      monthlyEquivalentUsd: 15,
      billedTotalUsd: 180,
      periodLabel: "в год",
    });
    assert.deepEqual(sitesPlanPrice("pro", "monthly"), {
      monthlyEquivalentUsd: 39,
      billedTotalUsd: 39,
      periodLabel: "в месяц",
    });
    assert.deepEqual(sitesPlanPrice("pro", "yearly"), {
      monthlyEquivalentUsd: 31,
      billedTotalUsd: 372,
      periodLabel: "в год",
    });
    assert.deepEqual(sitesPlanPrice("agency", "monthly"), {
      monthlyEquivalentUsd: 89,
      billedTotalUsd: 89,
      periodLabel: "в месяц",
    });
    assert.deepEqual(sitesPlanPrice("agency", "yearly"), {
      monthlyEquivalentUsd: 71,
      billedTotalUsd: 852,
      periodLabel: "в год",
    });

    assert.equal(sitesCheckoutKey("starter", "monthly"), "sites_starter_monthly");
    assert.equal(sitesCheckoutKey("pro", "yearly"), "sites_pro_yearly");
    assert.equal(sitesCheckoutKey("agency", "yearly"), "sites_agency_yearly");

    assert.equal(buildStrikeBadgeHref(null), "https://strikeplatform.io/sites?ref=badge");
    assert.equal(buildStrikeBadgeHref("villa-bali"), "https://strikeplatform.io/sites?ref=badge&from=villa-bali");
    pass("Monthly/yearly (-20%) prices, monthly SC credits, checkout keys, and badge URLs are accurate");
  }

  console.log(`\nALL ${passed} SITES PLANS TESTS PASSED`);
}

runTests();
