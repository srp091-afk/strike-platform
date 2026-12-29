import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildLeadgenTosUrl,
  buildMetaBillingUrl,
  computeMissingMetaAdsScopes,
  evaluateAdAccountReadiness,
  isMissingMetaAdsTableError,
  META_ADS_OAUTH_TTL_MS,
  META_ADS_REQUIRED_SCOPES,
  normalizeAdAccountId,
  signMetaAdsOAuthState,
  toMetaAdsConnectionSummary,
  verifyMetaAdsOAuthState,
} from "@/lib/meta/ads-utils";

test("signMetaAdsOAuthState and verifyMetaAdsOAuthState enforce signature, nonce and TTL", () => {
  const secret = "test-meta-ads-oauth-secret";
  const now = Date.now();
  const state = signMetaAdsOAuthState(
    {
      userId: "user-abc-123",
      nonce: "nonce-xyz-999",
      returnTo: "/leads/meta-ads?tab=setup",
      iat: now,
    },
    secret,
  );

  const valid = verifyMetaAdsOAuthState(state, "nonce-xyz-999", secret, now + 1000);
  assert.deepEqual(valid, {
    userId: "user-abc-123",
    nonce: "nonce-xyz-999",
    returnTo: "/leads/meta-ads?tab=setup",
    iat: now,
  });

  // Wrong nonce
  assert.equal(verifyMetaAdsOAuthState(state, "wrong-nonce", secret, now + 1000), null);

  // Tampered signature
  const [payload, sig] = state.split(".");
  const tampered = `${payload}.${sig!.slice(0, -1)}${sig!.endsWith("a") ? "b" : "a"}`;
  assert.equal(verifyMetaAdsOAuthState(tampered, "nonce-xyz-999", secret, now + 1000), null);

  // Expired TTL
  assert.equal(
    verifyMetaAdsOAuthState(state, "nonce-xyz-999", secret, now + META_ADS_OAUTH_TTL_MS + 1),
    null,
  );

  // Wrong secret
  assert.equal(verifyMetaAdsOAuthState(state, "nonce-xyz-999", "other-secret", now + 1000), null);

  // Open redirect sanitized
  const externalReturn = signMetaAdsOAuthState(
    { userId: "u1", nonce: "n1", returnTo: "https://evil.example/steal", iat: now },
    secret,
  );
  assert.equal(
    verifyMetaAdsOAuthState(externalReturn, "n1", secret, now + 1000)?.returnTo,
    "/leads/meta-ads",
  );
});

test("normalizeAdAccountId strips act_ prefix and non-digits", () => {
  assert.equal(normalizeAdAccountId("act_1234567890"), "1234567890");
  assert.equal(normalizeAdAccountId("ACT_987-654-321"), "987654321");
  assert.equal(normalizeAdAccountId("  555111  "), "555111");
  assert.equal(normalizeAdAccountId(""), "");
  assert.equal(normalizeAdAccountId(null), "");
});

test("evaluateAdAccountReadiness classifies statuses and builds billing URL", () => {
  const ready = evaluateAdAccountReadiness({
    id: "act_111222",
    account_status: 1,
    funding_source: "fs_123",
  });
  assert.equal(ready.status, "ready");
  assert.equal(ready.hasPaymentMethod, true);
  assert.equal(
    ready.billingUrl,
    "https://adsmanager.facebook.com/ads/manager/account_settings/account_billing/?act=111222",
  );

  const readyViaDetails = evaluateAdAccountReadiness({
    account_id: "333444",
    account_status: 1,
    funding_source_details: { display_string: "Visa *4242" },
  });
  assert.equal(readyViaDetails.status, "ready");
  assert.equal(readyViaDetails.hasPaymentMethod, true);

  const missingPayment = evaluateAdAccountReadiness({
    id: "act_555666",
    account_status: 1,
  });
  assert.equal(missingPayment.status, "missing_payment");
  assert.equal(missingPayment.hasPaymentMethod, false);

  assert.equal(
    evaluateAdAccountReadiness({ id: "act_1", account_status: 3, funding_source: "x" }).status,
    "unsettled",
  );
  assert.equal(evaluateAdAccountReadiness({ id: "act_1", account_status: 2 }).status, "disabled");
  assert.equal(evaluateAdAccountReadiness({ id: "act_1", account_status: 100 }).status, "disabled");
  assert.equal(evaluateAdAccountReadiness({ id: "act_1", account_status: 7 }).status, "review");

  assert.equal(
    buildMetaBillingUrl("act_42"),
    "https://adsmanager.facebook.com/ads/manager/account_settings/account_billing/?act=42",
  );
  assert.equal(buildLeadgenTosUrl("page_1"), "https://www.facebook.com/ads/leadgen/tos");
});

test("toMetaAdsConnectionSummary strips all encrypted/raw tokens and computes missing scopes", () => {
  const secretUserToken = "enc:v1:SUPER_SECRET_USER_CIPHERTEXT";
  const secretPageToken = "enc:v1:SUPER_SECRET_PAGE_CIPHERTEXT";

  const summary = toMetaAdsConnectionSummary({
    user_id: "u1",
    meta_user_id: "102030",
    meta_user_name: "Anna Test",
    access_token_encrypted: secretUserToken,
    selected_page_token_encrypted: secretPageToken,
    token_expires_at: "2027-02-01T00:00:00.000Z",
    granted_scopes: ["ads_management", "ads_read", "pages_show_list"],
    selected_ad_account_id: "act_998877",
    selected_ad_account_name: "Main EUR",
    selected_currency: "EUR",
    selected_timezone: "Europe/Bratislava",
    selected_account_status: 1,
    has_payment_method: true,
    selected_page_id: "555666",
    selected_page_name: "Brand Page",
    leadgen_tos_accepted: false,
    selected_ig_account_id: "777888",
    selected_ig_username: "brand.sk",
    selected_pixel_id: "123456789",
    default_dsa_beneficiary: "Brand s.r.o.",
    default_dsa_payor: "Brand s.r.o.",
  });

  const serialized = JSON.stringify(summary);
  assert.equal(serialized.includes(secretUserToken), false);
  assert.equal(serialized.includes(secretPageToken), false);
  assert.equal(serialized.includes("access_token_encrypted"), false);
  assert.equal(serialized.includes("selected_page_token_encrypted"), false);
  assert.equal("accessTokenEncrypted" in summary, false);
  assert.equal("selectedPageTokenEncrypted" in summary, false);

  assert.equal(summary.connected, true);
  assert.equal(summary.hasPageToken, true);
  assert.equal(summary.selectedAdAccountId, "998877");
  assert.equal(summary.adAccountReadiness, "ready");
  assert.deepEqual(summary.missingScopes, [
    "pages_read_engagement",
    "pages_manage_ads",
    "leads_retrieval",
    "business_management",
  ]);
  assert.deepEqual(computeMissingMetaAdsScopes([...META_ADS_REQUIRED_SCOPES]), []);
});

test("isMissingMetaAdsTableError detects missing table accurately", () => {
  assert.equal(isMissingMetaAdsTableError({ code: "42P01", message: "relation does not exist" }), true);
  assert.equal(
    isMissingMetaAdsTableError("Could not find the table 'public.meta_ads_connections' in the schema cache"),
    true,
  );
  assert.equal(isMissingMetaAdsTableError({ code: "23505", message: "duplicate key" }), false);
});
