import assert from "node:assert/strict";
import { test } from "node:test";

import {
  LEADS_HUB_MODULES,
  getLeadsHubModule,
  resolveActiveLeadsModule,
} from "@/lib/leads/hub-modules";

test("LEADS_HUB_MODULES defines all 6 modules in strict order", () => {
  assert.deepEqual(
    LEADS_HUB_MODULES.map((mod) => mod.id),
    ["meta-ads", "whatsapp", "telegram", "email", "google-ads", "query-scanner"],
  );
  assert.deepEqual(
    LEADS_HUB_MODULES.map((mod) => ({ id: mod.id, href: mod.href, status: mod.status })),
    [
      { id: "meta-ads", href: "/leads/meta-ads", status: "active" },
      { id: "whatsapp", href: "/leads/whatsapp", status: "active" },
      { id: "telegram", href: "/leads/telegram", status: "active" },
      { id: "email", href: "/leads/email", status: "active" },
      { id: "google-ads", href: "/leads/google-ads", status: "coming_soon" },
      { id: "query-scanner", href: "/leads/scanner", status: "coming_soon" },
    ],
  );
});

test("getLeadsHubModule returns exact module configuration", () => {
  assert.equal(getLeadsHubModule("meta-ads").href, "/leads/meta-ads");
  assert.equal(getLeadsHubModule("meta-ads").status, "active");
  assert.equal(getLeadsHubModule("whatsapp").href, "/leads/whatsapp");
  assert.equal(getLeadsHubModule("whatsapp").status, "active");
  assert.equal(getLeadsHubModule("telegram").href, "/leads/telegram");
  assert.equal(getLeadsHubModule("email").href, "/leads/email");
  assert.equal(getLeadsHubModule("google-ads").href, "/leads/google-ads");
  assert.equal(getLeadsHubModule("query-scanner").href, "/leads/scanner");
});

test("resolveActiveLeadsModule maps root, campaign detail, static and nested routes accurately", () => {
  // Root defaults to Meta Ads (first tab)
  assert.equal(resolveActiveLeadsModule("/leads"), "meta-ads");
  assert.equal(resolveActiveLeadsModule("/leads/"), "meta-ads");
  assert.equal(resolveActiveLeadsModule(null), "meta-ads");
  assert.equal(resolveActiveLeadsModule(undefined), "meta-ads");
  assert.equal(resolveActiveLeadsModule(""), "meta-ads");

  // WhatsApp tab and campaign details
  assert.equal(resolveActiveLeadsModule("/leads/whatsapp"), "whatsapp");
  assert.equal(resolveActiveLeadsModule("/leads/whatsapp/"), "whatsapp");
  assert.equal(resolveActiveLeadsModule("/leads/550e8400-e29b-41d4-a716-446655440000"), "whatsapp");
  assert.equal(resolveActiveLeadsModule("/leads/550e8400-e29b-41d4-a716-446655440000/"), "whatsapp");

  // Telegram
  assert.equal(resolveActiveLeadsModule("/leads/telegram"), "telegram");
  assert.equal(resolveActiveLeadsModule("/leads/telegram/"), "telegram");
  assert.equal(resolveActiveLeadsModule("/leads/telegram/broadcasts/123"), "telegram");

  // Email
  assert.equal(resolveActiveLeadsModule("/leads/email"), "email");
  assert.equal(resolveActiveLeadsModule("/leads/email/sequences/new"), "email");

  // Meta Ads
  assert.equal(resolveActiveLeadsModule("/leads/meta-ads"), "meta-ads");
  assert.equal(resolveActiveLeadsModule("/leads/meta-ads/"), "meta-ads");
  assert.equal(resolveActiveLeadsModule("/leads/meta-ads/campaigns/new"), "meta-ads");

  // Google Ads
  assert.equal(resolveActiveLeadsModule("/leads/google-ads"), "google-ads");
  assert.equal(resolveActiveLeadsModule("/leads/google-ads/campaigns"), "google-ads");

  // Query Scanner
  assert.equal(resolveActiveLeadsModule("/leads/scanner"), "query-scanner");
  assert.equal(resolveActiveLeadsModule("/leads/scanner/signals?tab=hot"), "query-scanner");

  // Legacy fallback
  assert.equal(resolveActiveLeadsModule("/leads/telegram-legacy-id"), "whatsapp");
  assert.equal(resolveActiveLeadsModule("/leads/email-old?foo=bar"), "whatsapp");
});
