import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SUPPORT_WIDGET_ALLOWED_ROUTES,
  acquireSupportWidgetHideLock,
  getSupportWidgetHideCount,
  isSupportWidgetHidden,
  normalizeSupportWidgetPathname,
  shouldShowSupportWidgetOnRoute,
  subscribeSupportWidgetHidden,
} from "@/lib/ui/support-widget-visibility";

test("allows all authenticated portal overview routes", () => {
  const expected = [
    "/dashboard",
    "/dashboard/billing",
    "/billing",
    "/agents",
    "/leads",
    "/ai-tasks",
    "/funnels",
    "/crm",
    "/ads",
    "/smm",
    "/chats",
    "/settings",
  ];
  assert.deepEqual([...SUPPORT_WIDGET_ALLOWED_ROUTES], expected);
  for (const route of expected) {
    assert.equal(shouldShowSupportWidgetOnRoute(route), true, `expected ${route} to be allowed`);
  }
});

test("normalizes trailing slashes, query strings, hashes, and missing leading slash", () => {
  const cases = [
    ["/dashboard/", "/dashboard"],
    ["/agents/", "/agents"],
    ["/funnels/", "/funnels"],
    ["/funnels///", "/funnels"],
    ["/leads/", "/leads"],
    ["/crm/", "/crm"],
    ["/billing/", "/billing"],
    ["/dashboard/billing/", "/dashboard/billing"],
    ["/settings/", "/settings"],
    ["/crm?siteId=123", "/crm"],
    ["/dashboard/billing?tab=sites", "/dashboard/billing"],
    ["/chats?agentId=all#bottom", "/chats"],
    ["dashboard/", "/dashboard"],
    ["   /ads/?view=grid#top  ", "/ads"],
  ] as const;

  for (const [input, normalized] of cases) {
    assert.equal(normalizeSupportWidgetPathname(input), normalized);
    assert.equal(shouldShowSupportWidgetOnRoute(input), true, `expected ${input} to be allowed`);
  }

  assert.equal(normalizeSupportWidgetPathname(""), "");
  assert.equal(normalizeSupportWidgetPathname("   "), "");
  assert.equal(normalizeSupportWidgetPathname("/"), "/");
  assert.equal(normalizeSupportWidgetPathname("///"), "/");
});

test("hides widget in all builders, studios, editors, and sub-routes", () => {
  const hiddenRoutes = [
    "/funnels/03385618-1234-4abc-8def-1234567890ab",
    "/funnels/builder",
    "/funnels/123/settings",
    "/sites",
    "/sites/123",
    "/sites/123/editor",
    "/leads/335649ff-1234-4abc-8def-1234567890ab",
    "/agents/agent-123",
    "/ads/new",
    "/ads/ad-123",
    "/smm/p/proj-1/studio",
    "/smm/p/proj-1/settings",
    "/crm/deals/123",
    "/assistant",
  ];

  for (const route of hiddenRoutes) {
    assert.equal(shouldShowSupportWidgetOnRoute(route), false, `expected ${route} to be hidden`);
  }
});

test("hides widget on public, auth, admin, and internal routes", () => {
  const hiddenRoutes = [
    "/",
    "/login",
    "/auth/reset-password",
    "/demo/abc",
    "/demo/voice-agent",
    "/admin/support",
    "/pricing",
    "/privacy",
    "/terms",
    "/refund",
    "/f/slug",
    "/l/slug",
    "/s/sub",
    "/widget/chat/123",
    "/playground",
    "/test-creatives",
    "",
  ];

  for (const route of hiddenRoutes) {
    assert.equal(shouldShowSupportWidgetOnRoute(route), false, `expected ${route} to be hidden`);
  }
});

test("reference-counted hide store tracks nested locks and idempotent releases", () => {
  assert.equal(getSupportWidgetHideCount(), 0);
  assert.equal(isSupportWidgetHidden(), false);

  let notifications = 0;
  const unsubscribe = subscribeSupportWidgetHidden(() => {
    notifications += 1;
  });

  try {
    const releaseFirst = acquireSupportWidgetHideLock();
    assert.equal(getSupportWidgetHideCount(), 1);
    assert.equal(isSupportWidgetHidden(), true);
    assert.equal(notifications, 1);

    const releaseSecond = acquireSupportWidgetHideLock();
    assert.equal(getSupportWidgetHideCount(), 2);
    assert.equal(isSupportWidgetHidden(), true);
    assert.equal(notifications, 2);

    releaseFirst();
    assert.equal(getSupportWidgetHideCount(), 1);
    assert.equal(isSupportWidgetHidden(), true);
    assert.equal(notifications, 3);

    // Double-release must be a no-op and must not affect the second lock
    releaseFirst();
    assert.equal(getSupportWidgetHideCount(), 1);
    assert.equal(isSupportWidgetHidden(), true);
    assert.equal(notifications, 3);

    releaseSecond();
    assert.equal(getSupportWidgetHideCount(), 0);
    assert.equal(isSupportWidgetHidden(), false);
    assert.equal(notifications, 4);

    // Double-release after count reaches 0 must stay at 0
    releaseSecond();
    assert.equal(getSupportWidgetHideCount(), 0);
    assert.equal(isSupportWidgetHidden(), false);
    assert.equal(notifications, 4);
  } finally {
    unsubscribe();
  }
});
