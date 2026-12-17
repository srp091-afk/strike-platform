import assert from "node:assert/strict";

import {
  canAccessDealByScope,
  canAccessSection,
  canClaimUnassignedDeal,
  canInviteRole,
  canModifyTeamMember,
  evaluateInviteStatus,
  generateInviteToken,
  hashInviteToken,
  maskEmail,
  resolveTeamPermissions,
  sectionForNavHref,
} from "@/lib/team-permissions";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. resolveTeamPermissions matrix
  {
    const owner = resolveTeamPermissions({ isOwner: true });
    assert.equal(owner.role, "owner");
    assert.equal(owner.crmScope, "all");
    assert.equal(owner.canAccessBilling, true);
    assert.equal(owner.canSeeCreditsBalance, true);
    assert.equal(owner.canManageCrmStructure, true);
    assert.equal(owner.canManageTeam, true);
    assert.equal(owner.canViewAnalytics, true);
    assert.equal(owner.canExportCsv, true);
    assert.equal(owner.canDeleteDeals, true);
    assert.equal(canAccessSection(owner, "agents"), true);
    assert.equal(canAccessSection(owner, "billing"), true);

    const fullDelegate = resolveTeamPermissions({ isOwner: false, role: "full_delegate" });
    assert.equal(fullDelegate.role, "full_delegate");
    assert.equal(fullDelegate.crmScope, "all");
    assert.equal(fullDelegate.canAccessBilling, false);
    assert.equal(fullDelegate.canSeeCreditsBalance, true);
    assert.equal(fullDelegate.canManageCrmStructure, false);
    assert.equal(fullDelegate.canManageTeam, false);
    assert.equal(fullDelegate.canViewAnalytics, true);
    assert.equal(fullDelegate.canExportCsv, true);
    assert.equal(fullDelegate.canDeleteDeals, true);
    assert.equal(canAccessSection(fullDelegate, "agents"), true);
    assert.equal(canAccessSection(fullDelegate, "billing"), false);

    const rop = resolveTeamPermissions({ isOwner: false, role: "rop" });
    assert.equal(rop.role, "rop");
    assert.equal(rop.crmScope, "all");
    assert.deepEqual([...rop.allowedSections], ["dashboard", "crm", "chats"]);
    assert.equal(rop.canAccessBilling, false);
    assert.equal(rop.canSeeCreditsBalance, false);
    assert.equal(rop.canManageCrmStructure, false);
    assert.equal(rop.canManageTeam, true);
    assert.equal(rop.canViewAnalytics, true);
    assert.equal(rop.canDeleteDeals, true);
    assert.equal(canAccessSection(rop, "dashboard"), true);
    assert.equal(canAccessSection(rop, "crm"), true);
    assert.equal(canAccessSection(rop, "chats"), true);
    assert.equal(canAccessSection(rop, "agents"), false);
    assert.equal(canAccessSection(rop, "leads"), false);

    const mgrDefault = resolveTeamPermissions({
      isOwner: false,
      role: "manager",
      crmScope: "own_and_unassigned",
      canExportCsv: false,
    });
    assert.equal(mgrDefault.role, "manager");
    assert.equal(mgrDefault.crmScope, "own_and_unassigned");
    assert.deepEqual([...mgrDefault.allowedSections], ["crm", "chats"]);
    assert.equal(mgrDefault.canAccessBilling, false);
    assert.equal(mgrDefault.canSeeCreditsBalance, false);
    assert.equal(mgrDefault.canManageCrmStructure, false);
    assert.equal(mgrDefault.canManageTeam, false);
    assert.equal(mgrDefault.canViewAnalytics, false);
    assert.equal(mgrDefault.canExportCsv, false);
    assert.equal(mgrDefault.canDeleteDeals, false);
    assert.equal(canAccessSection(mgrDefault, "dashboard"), false);
    assert.equal(canAccessSection(mgrDefault, "crm"), true);
    assert.equal(canAccessSection(mgrDefault, "chats"), true);

    const mgrOwnWithCsv = resolveTeamPermissions({
      isOwner: false,
      role: "manager",
      crmScope: "own_only",
      canExportCsv: true,
    });
    assert.equal(mgrOwnWithCsv.crmScope, "own_only");
    assert.equal(mgrOwnWithCsv.canExportCsv, true);
    assert.equal(mgrOwnWithCsv.canViewAnalytics, false);

    const mgrAll = resolveTeamPermissions({
      isOwner: false,
      role: "manager",
      crmScope: "all",
      canExportCsv: false,
    });
    assert.equal(mgrAll.crmScope, "all");
    assert.equal(mgrAll.canExportCsv, false);
    pass("resolves owner, full_delegate, rop, and manager permission matrices accurately");
  }

  // 2. Deal scope access & claiming unassigned deals
  {
    const actorId = "user-a";
    const otherId = "user-b";

    // own_only
    assert.equal(canAccessDealByScope({ actorId, crmScope: "own_only", dealOwnerId: actorId }), true);
    assert.equal(canAccessDealByScope({ actorId, crmScope: "own_only", dealOwnerId: null }), false);
    assert.equal(canAccessDealByScope({ actorId, crmScope: "own_only", dealOwnerId: otherId }), false);
    assert.equal(canClaimUnassignedDeal({ crmScope: "own_only", dealOwnerId: null }), false);

    // own_and_unassigned
    assert.equal(canAccessDealByScope({ actorId, crmScope: "own_and_unassigned", dealOwnerId: actorId }), true);
    assert.equal(canAccessDealByScope({ actorId, crmScope: "own_and_unassigned", dealOwnerId: null }), true);
    assert.equal(canAccessDealByScope({ actorId, crmScope: "own_and_unassigned", dealOwnerId: otherId }), false);
    assert.equal(canClaimUnassignedDeal({ crmScope: "own_and_unassigned", dealOwnerId: null }), true);
    assert.equal(canClaimUnassignedDeal({ crmScope: "own_and_unassigned", dealOwnerId: actorId }), false);

    // all
    assert.equal(canAccessDealByScope({ actorId, crmScope: "all", dealOwnerId: otherId }), true);
    assert.equal(canClaimUnassignedDeal({ crmScope: "all", dealOwnerId: null }), true);
    pass("enforces deal scope access and unassigned claiming across all scopes");
  }

  // 3. Team management hierarchy (owner vs rop vs manager)
  {
    assert.equal(canInviteRole("owner", "manager"), true);
    assert.equal(canInviteRole("owner", "rop"), true);
    assert.equal(canInviteRole("rop", "manager"), true);
    assert.equal(canInviteRole("rop", "rop"), false);
    assert.equal(canInviteRole("manager", "manager"), false);

    assert.equal(canModifyTeamMember("owner", "rop", "manager"), true);
    assert.equal(canModifyTeamMember("owner", "owner"), false);
    assert.equal(canModifyTeamMember("rop", "manager"), true);
    assert.equal(canModifyTeamMember("rop", "manager", "rop"), false);
    assert.equal(canModifyTeamMember("rop", "rop"), false);
    assert.equal(canModifyTeamMember("rop", "owner"), false);
    assert.equal(canModifyTeamMember("rop", "full_delegate"), false);
    assert.equal(canModifyTeamMember("manager", "manager"), false);
    pass("enforces role hierarchy for inviting and modifying team members");
  }

  // 4. Invite tokens, hashing, expiry/revocation & email masking
  {
    const { rawToken, tokenHash } = generateInviteToken();
    assert.ok(rawToken.length >= 32);
    assert.equal(tokenHash.length, 64);
    assert.equal(hashInviteToken(` ${rawToken} `), tokenHash);
    assert.notEqual(hashInviteToken(`${rawToken}x`), tokenHash);

    const now = Date.parse("2026-12-17T12:00:00.000Z");
    assert.deepEqual(evaluateInviteStatus("pending", "2026-12-24T12:00:00.000Z", now), {
      valid: true,
      effectiveStatus: "pending",
    });
    assert.deepEqual(evaluateInviteStatus("pending", "2026-12-16T12:00:00.000Z", now), {
      valid: false,
      effectiveStatus: "expired",
    });
    assert.deepEqual(evaluateInviteStatus("revoked", "2026-12-24T12:00:00.000Z", now), {
      valid: false,
      effectiveStatus: "revoked",
    });
    assert.deepEqual(evaluateInviteStatus("accepted", "2026-12-24T12:00:00.000Z", now), {
      valid: false,
      effectiveStatus: "accepted",
    });

    assert.equal(maskEmail("alexey@company.ru"), "a***y@company.ru");
    assert.equal(sectionForNavHref("/dashboard/billing"), "billing");
    assert.equal(sectionForNavHref("/dashboard"), "dashboard");
    assert.equal(sectionForNavHref("/crm"), "crm");
    assert.equal(sectionForNavHref("/chats"), "chats");
    pass("generates/verifies SHA-256 invite tokens, validates expiry/revocation, and maps sections");
  }

  console.log(`\nALL ${passed} TEAM ROLES & INVITES TESTS PASSED`);
}

void runTests();
