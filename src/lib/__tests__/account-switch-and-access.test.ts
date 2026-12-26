import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canManageDelegatedAccess,
  DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN,
  resolvePostSwitchPath,
} from "@/lib/account-switch";

test("resolvePostSwitchPath keeps overview sections on the same route", () => {
  const overviews = [
    "/dashboard",
    "/agents",
    "/leads",
    "/funnels",
    "/sites",
    "/crm",
    "/chats",
    "/ads",
    "/smm",
    "/ai-tasks",
    "/settings",
  ];
  for (const path of overviews) {
    assert.equal(resolvePostSwitchPath(path), path);
    assert.equal(resolvePostSwitchPath(`${path}/`), path);
    assert.equal(resolvePostSwitchPath(`${path}?tab=1#top`), path);
  }
});

test("resolvePostSwitchPath redirects nested entity routes to their section root", () => {
  assert.equal(resolvePostSwitchPath("/leads/123"), "/leads");
  assert.equal(resolvePostSwitchPath("/funnels/abc"), "/funnels");
  assert.equal(resolvePostSwitchPath("/funnels/builder"), "/funnels");
  assert.equal(resolvePostSwitchPath("/sites/my-site"), "/sites");
  assert.equal(resolvePostSwitchPath("/ads/xyz"), "/ads");
  assert.equal(resolvePostSwitchPath("/smm/1"), "/smm");
  assert.equal(resolvePostSwitchPath("/smm/p/proj-1/plan"), "/smm");
  assert.equal(resolvePostSwitchPath("/agents/a1"), "/agents");
  assert.equal(resolvePostSwitchPath("/crm/d1"), "/crm");
  assert.equal(resolvePostSwitchPath("/chats/thread-1"), "/chats");
  assert.equal(resolvePostSwitchPath("/unknown/page"), "/dashboard");
});

test("resolvePostSwitchPath handles billing routes based on target delegated mode", () => {
  assert.equal(resolvePostSwitchPath("/dashboard/billing", { targetIsDelegated: true }), "/dashboard");
  assert.equal(resolvePostSwitchPath("/billing", { targetIsDelegated: true }), "/dashboard");
  assert.equal(resolvePostSwitchPath("/billing/invoices", { targetIsDelegated: true }), "/dashboard");
  assert.equal(resolvePostSwitchPath("/dashboard/billing", { targetIsDelegated: false }), "/dashboard/billing");
  assert.equal(resolvePostSwitchPath("/billing", { targetIsDelegated: false }), "/billing");
  assert.equal(resolvePostSwitchPath("/dashboard/billing"), "/dashboard/billing");
});

test("canManageDelegatedAccess allows only cabinet owners and blocks delegated mode with 403", () => {
  assert.deepEqual(
    canManageDelegatedAccess({
      authUserId: "user-owner",
      effectiveUserId: "user-owner",
    }),
    { allowed: true },
  );

  assert.deepEqual(
    canManageDelegatedAccess({
      authUserId: "user-agency",
      effectiveUserId: "user-client",
    }),
    {
      allowed: false,
      status: 403,
      code: DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN,
    },
  );

  assert.deepEqual(
    canManageDelegatedAccess({
      authUserId: "   ",
      effectiveUserId: "user-client",
    }),
    {
      allowed: false,
      status: 403,
      code: DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN,
    },
  );
});
