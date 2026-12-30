import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AGENTS_INCLUDED_SITES_BONUS, BUNDLE, MODULE_ORDER, TIERS } from "@/lib/billing-catalog";
import {
  getIncludedSitesTierFromAgents,
  resolveEffectiveSitesTier,
  resolveUserSitesPlan,
  resolveUserSitesPlanDetails,
  SITES_PLANS,
} from "@/lib/billing/sites-plans";
import { PADDLE_PLANS } from "@/lib/paddle-catalog";

describe("billing Sites Starter inclusion & Business bundle alignment", () => {
  it("Agents Trial + Sites Free -> effective free (source: purchased)", () => {
    assert.equal(getIncludedSitesTierFromAgents("trial"), "free");
    assert.equal(getIncludedSitesTierFromAgents(null), "free");
    assert.equal(getIncludedSitesTierFromAgents(undefined), "free");

    const resolved = resolveEffectiveSitesTier("free", "trial");
    assert.deepEqual(resolved, {
      plan: "free",
      sitesTierSource: "purchased",
      purchasedPlan: "free",
      includedPlan: "free",
    });

    const details = resolveUserSitesPlanDetails({
      tierSites: "free",
      tierAgents: "trial",
      isBundleActive: false,
      isAdmin: false,
    });
    assert.equal(details.plan, "free");
    assert.equal(details.sitesTierSource, "purchased");
  });

  it("Agents Start / Pro / Agency + Sites Free -> effective starter (source: included_in_agents)", () => {
    for (const agentsTier of ["start", "pro", "agency"] as const) {
      assert.equal(getIncludedSitesTierFromAgents(agentsTier), "starter");
      const resolved = resolveEffectiveSitesTier("free", agentsTier);
      assert.deepEqual(resolved, {
        plan: "starter",
        sitesTierSource: "included_in_agents",
        purchasedPlan: "free",
        includedPlan: "starter",
      });

      const details = resolveUserSitesPlanDetails({
        tierSites: "trial",
        tierAgents: agentsTier,
        isBundleActive: false,
        isAdmin: false,
      });
      assert.equal(details.plan, "starter");
      assert.equal(details.sitesTierSource, "included_in_agents");
      assert.equal(details.purchasedPlan, "free");

      // Functional limits match Starter: 3 sites, 3 domains, unlimited leads
      const spec = SITES_PLANS[details.plan];
      assert.equal(spec.maxSites, 3);
      assert.equal(spec.maxPublishedSites, 3);
      assert.equal(spec.maxCustomDomains, 3);
      assert.equal(spec.leadLimit, null);
    }
  });

  it("Agents Start + Sites Pro -> keeps purchased pro", () => {
    const details = resolveUserSitesPlanDetails({
      tierSites: "pro",
      tierAgents: "start",
      isBundleActive: false,
      isAdmin: false,
    });
    assert.equal(details.plan, "pro");
    assert.equal(details.sitesTierSource, "purchased");
    assert.equal(details.purchasedPlan, "pro");
    assert.equal(SITES_PLANS[details.plan].maxSites, 10);
  });

  it("Agents Start + Sites Agency -> keeps purchased agency (white-label preserved)", () => {
    const details = resolveUserSitesPlanDetails({
      tierSites: "agency",
      tierAgents: "start",
      isBundleActive: false,
      isAdmin: false,
    });
    assert.equal(details.plan, "agency");
    assert.equal(details.sitesTierSource, "purchased");
    assert.equal(details.purchasedPlan, "agency");
    assert.equal(SITES_PLANS[details.plan].canHideStrikeBadge, true);
    assert.equal(SITES_PLANS[details.plan].canTransferSite, true);
  });

  it("canceling Agents Start back to trial safely reverts effective Sites tier to free", () => {
    const active = resolveUserSitesPlan({ tierSites: "free", tierAgents: "start" });
    assert.equal(active, "starter");

    const canceled = resolveUserSitesPlanDetails({ tierSites: "free", tierAgents: "trial" });
    assert.equal(canceled.plan, "free");
    assert.equal(canceled.sitesTierSource, "purchased");
  });

  it("STRIKE Business bundle copy matches real DB patch rights", () => {
    const patch = PADDLE_PLANS.bundle.patch;
    assert.equal(patch.tier_agents, "pro");
    assert.equal(patch.tier_sites, "pro");
    assert.equal(patch.tier_smm, "creator");
    assert.equal(patch.tier_ads, "pro");
    assert.equal(PADDLE_PLANS.bundle.credits, 15000);

    const ruText = BUNDLE.features.map((f) => f.ru).join(" | ");
    assert.match(ruText, /10 агентов/);
    assert.match(ruText, /10 сайтов/);
    assert.match(ruText, /10 доменов/);
    assert.match(ruText, /SMM Creator/);
    assert.match(ruText, /Ads Pro/);
    assert.match(ruText, /15 000 SC/);

    assert.match(AGENTS_INCLUDED_SITES_BONUS.title.ru, /Starter/);
    assert.match(AGENTS_INCLUDED_SITES_BONUS.detail.ru, /3 сайтов/);
    assert.deepEqual(MODULE_ORDER, ["agents", "sites", "smm", "ads", "bundle"]);
    for (const tier of TIERS.agents) {
      assert.ok(tier.tagline?.ru && tier.tagline?.en);
      assert.equal(tier.features.length, 6);
    }
  });
});
