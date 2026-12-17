import assert from "node:assert/strict";

import {
  isModuleAccessError,
  ModuleAccessError,
  moduleAccessErrorResponse,
} from "@/lib/access-errors";
import { readWidgetSettings } from "@/lib/agent-models";
import {
  getAgentTierLimits,
  isPaidModuleTier,
  lockedModuleHrefs,
  moduleAllowed,
  resolveAccess,
} from "@/lib/config/pricing";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Trial: CRM, Agents, and Sites (Free tier) open; leads/ads/smm locked
  {
    const access = resolveAccess({ tier_agents: "trial", is_admin: false });
    assert.equal(access.isAdmin, false);
    assert.equal(access.tier, "trial");
    assert.equal(access.maxAgents, 1);
    assert.equal(moduleAllowed(access.allowedModules, "agents"), true);
    assert.equal(moduleAllowed(access.allowedModules, "crm"), true);
    assert.equal(moduleAllowed(access.allowedModules, "sites"), true);
    assert.equal(moduleAllowed(access.allowedModules, "leads"), false);
    assert.equal(moduleAllowed(access.allowedModules, "ads"), false);
    assert.equal(moduleAllowed(access.allowedModules, "smm"), false);

    const locked = lockedModuleHrefs(access.allowedModules);
    assert.equal(locked.includes("/crm"), false);
    assert.equal(locked.includes("/funnels"), false);
    assert.equal(locked.includes("/leads"), true);
    assert.equal(locked.includes("/ads"), true);
    assert.equal(locked.includes("/smm"), true);
    pass("trial opens CRM, Agents & Sites (Free), locks leads/ads/smm");
  }

  // 2. Start / Pro / Agency module & feature progression
  {
    const start = resolveAccess({ tier_agents: "start", is_admin: false });
    assert.equal(moduleAllowed(start.allowedModules, "crm"), true);
    assert.equal(moduleAllowed(start.allowedModules, "leads"), true);
    assert.equal(moduleAllowed(start.allowedModules, "ads"), false);
    assert.equal(start.limits.allowVoiceAgents, false);
    assert.equal(start.limits.allowWhiteLabel, false);

    const pro = resolveAccess({ tier_agents: "pro", is_admin: false });
    assert.equal(moduleAllowed(pro.allowedModules, "leads"), true);
    assert.equal(pro.maxAgents, 10);
    assert.equal(pro.limits.allowVoiceAgents, true);
    assert.equal(pro.limits.allowWhiteLabel, false);

    const agency = resolveAccess({ tier_agents: "agency", is_admin: false });
    assert.equal(agency.maxAgents, Number.POSITIVE_INFINITY);
    assert.equal(agency.limits.allowVoiceAgents, true);
    assert.equal(agency.limits.allowWhiteLabel, true);
    pass("start unlocks leads, pro unlocks voice agents, agency unlocks white-label and unlimited agents");
  }

  // 3. is_bundle_active and individual tier_smm/tier_ads/tier_sites unlock modules
  {
    const bundle = resolveAccess({
      tier_agents: "trial",
      is_bundle_active: true,
      is_admin: false,
    });
    for (const mod of ["agents", "crm", "leads", "smm", "ads", "sites"] as const) {
      assert.equal(moduleAllowed(bundle.allowedModules, mod), true);
    }
    assert.deepEqual(lockedModuleHrefs(bundle.allowedModules), []);

    const individual = resolveAccess({
      tier_agents: "trial",
      tier_smm: "pro",
      tier_ads: "start",
      tier_sites: "free",
      is_admin: false,
    });
    assert.equal(moduleAllowed(individual.allowedModules, "smm"), true);
    assert.equal(moduleAllowed(individual.allowedModules, "ads"), true);
    assert.equal(moduleAllowed(individual.allowedModules, "sites"), true);
    assert.equal(moduleAllowed(individual.allowedModules, "leads"), false);

    for (const unpaid of [null, undefined, "", "free", "none", "trial", "inactive", "null"]) {
      assert.equal(isPaidModuleTier(unpaid), false);
    }
    for (const paid of ["start", "pro", "agency", "growth"]) {
      assert.equal(isPaidModuleTier(paid), true);
    }

    const admin = resolveAccess({ tier_agents: "trial", is_admin: true });
    assert.equal(admin.isAdmin, true);
    assert.equal(admin.maxAgents, Number.POSITIVE_INFINITY);
    assert.equal(admin.limits.allowVoiceAgents, true);
    assert.equal(admin.limits.allowWhiteLabel, true);
    assert.deepEqual(lockedModuleHrefs(admin.allowedModules), []);
    pass("is_bundle_active, individual paid module tiers, and is_admin resolve modules accurately");
  }

  // 4. getAgentTierLimits across all tiers + admin
  {
    assert.deepEqual(getAgentTierLimits("trial", false), {
      maxAgents: 1,
      allowVoiceAgents: false,
      allowWhiteLabel: false,
      maxKnowledgeFiles: 5,
      maxWebPages: 5,
      maxWebSubpagesPerRequest: 4,
    });
    assert.deepEqual(getAgentTierLimits("start", false), {
      maxAgents: 3,
      allowVoiceAgents: false,
      allowWhiteLabel: false,
      maxKnowledgeFiles: 10,
      maxWebPages: 10,
      maxWebSubpagesPerRequest: 9,
    });
    assert.deepEqual(getAgentTierLimits("pro", false), {
      maxAgents: 10,
      allowVoiceAgents: true,
      allowWhiteLabel: false,
      maxKnowledgeFiles: 100,
      maxWebPages: 100,
      maxWebSubpagesPerRequest: 14,
    });
    assert.deepEqual(getAgentTierLimits("agency", false), {
      maxAgents: Number.POSITIVE_INFINITY,
      allowVoiceAgents: true,
      allowWhiteLabel: true,
      maxKnowledgeFiles: 500,
      maxWebPages: 500,
      maxWebSubpagesPerRequest: 20,
    });
    const adminLimits = getAgentTierLimits("trial", true);
    assert.equal(adminLimits.maxAgents, Number.POSITIVE_INFINITY);
    assert.equal(adminLimits.maxKnowledgeFiles, Number.POSITIVE_INFINITY);
    assert.equal(adminLimits.allowVoiceAgents, true);
    assert.equal(adminLimits.allowWhiteLabel, true);
    pass("getAgentTierLimits matches billing-catalog tiers and admin overrides");
  }

  // 5. ModuleAccessError returns 403 module_locked JSON
  {
    const err = new ModuleAccessError("ads");
    assert.equal(err.status, 403);
    assert.equal(err.code, "module_locked");
    assert.equal(isModuleAccessError(err), true);
    assert.equal(isModuleAccessError(new Error("other")), false);

    const res = moduleAccessErrorResponse(err);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: string; module: string; message: string };
    assert.equal(body.error, "module_locked");
    assert.equal(body.module, "ads");
    assert.ok(body.message.length > 0);
    pass("ModuleAccessError produces standardized 403 module_locked response");
  }

  // 6. readWidgetSettings reads white-label flag safely
  {
    assert.equal(readWidgetSettings({}).widget_hide_branding, false);
    assert.equal(
      readWidgetSettings({ active_channels: { widget: true, widget_hide_branding: true } }).widget_hide_branding,
      true,
    );
    assert.equal(readWidgetSettings({ widget_hide_branding: true }).widget_hide_branding, true);
    pass("readWidgetSettings reads widget_hide_branding cleanly");
  }

  console.log(`\nALL ${passed} ACCESS & LIMITS TESTS PASSED`);
}

void runTests();
