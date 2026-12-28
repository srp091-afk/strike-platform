import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { decryptSecret, encryptSecret } from "@/lib/crypto-secrets";
import { decryptSmtpPassword, encryptSmtpPassword } from "@/lib/leads/email-security";
import {
  buildFbcFromFbclid,
  buildMetaCapiRequestPayload,
  extractClientIpFromHeaders,
  mergeMetaAttribution,
  normalizeMetaEmail,
  normalizeMetaName,
  normalizeMetaPhone,
  redactMetaError,
  sanitizeFbc,
  sanitizeFbp,
  sha256Hex,
  splitMetaFullName,
  toMetaCapiClientSummary,
} from "@/lib/meta/capi";

function refSha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

test("normalizeMetaEmail and sha256Hex match Meta specification", () => {
  const normalized = normalizeMetaEmail(" User@Example.COM ");
  assert.equal(normalized, "user@example.com");
  assert.equal(sha256Hex(normalized!), refSha256("user@example.com"));
  assert.equal(normalizeMetaEmail("not-an-email"), null);
  assert.equal(normalizeMetaEmail(""), null);
  assert.equal(normalizeMetaEmail(null), null);
});

test("normalizeMetaPhone strips formatting and leading 00 and hashes correctly", () => {
  const p1 = normalizeMetaPhone("+421 905-123-456");
  const p2 = normalizeMetaPhone("00421 905 123 456");
  assert.equal(p1, "421905123456");
  assert.equal(p2, "421905123456");
  assert.equal(sha256Hex(p1!), refSha256("421905123456"));
  assert.equal(normalizeMetaPhone("12345"), null);
  assert.equal(normalizeMetaPhone("1234567890123456"), null);
  assert.equal(normalizeMetaPhone(undefined), null);
});

test("normalizeMetaName and splitMetaFullName clean punctuation and split names", () => {
  assert.equal(normalizeMetaName("  Ján,  Kováč! "), "ján kováč");
  assert.deepEqual(splitMetaFullName("  Anna  Maria-Petrova "), {
    firstName: "anna",
    lastName: "maria petrova",
  });
  assert.equal(sha256Hex(splitMetaFullName("  Anna  Petrova ").firstName!), refSha256("anna"));
  assert.equal(sha256Hex(splitMetaFullName("  Anna  Petrova ").lastName!), refSha256("petrova"));
  assert.deepEqual(splitMetaFullName("   "), { firstName: null, lastName: null });
});

test("buildFbcFromFbclid preserves exact fbclid casing", () => {
  const fbclid = "IwAR2AbCdEfXyZ123_test-9";
  const fbc = buildFbcFromFbclid(fbclid, 1735400000123.9);
  assert.equal(fbc, "fb.1.1735400000123.IwAR2AbCdEfXyZ123_test-9");
  assert.equal(fbc?.includes("iwar2abcdef"), false);
  assert.equal(buildFbcFromFbclid("bad space!"), null);
});

test("sanitizeFbp and sanitizeFbc validate format and reject garbage", () => {
  assert.equal(sanitizeFbp("fb.1.1735400000000.1234567890"), "fb.1.1735400000000.1234567890");
  assert.equal(sanitizeFbp("not-a-fbp"), null);
  assert.equal(
    sanitizeFbc("fb.1.1735400000000.IwAR2AbCdEfXyZ"),
    "fb.1.1735400000000.IwAR2AbCdEfXyZ",
  );
  assert.equal(sanitizeFbc("fb.1.bad"), null);
});

test("extractClientIpFromHeaders enforces cf-connecting-ip > x-forwarded-for > x-real-ip", () => {
  assert.equal(
    extractClientIpFromHeaders(
      new Headers({
        "cf-connecting-ip": "198.51.100.7",
        "x-forwarded-for": "203.0.113.10, 10.0.0.1",
        "x-real-ip": "192.0.2.5",
      }),
    ),
    "198.51.100.7",
  );

  assert.equal(
    extractClientIpFromHeaders({
      "X-Forwarded-For": "garbage, 203.0.113.22:8080, 10.0.0.2",
      "x-real-ip": "192.0.2.5",
    }),
    "203.0.113.22",
  );

  assert.equal(
    extractClientIpFromHeaders({
      "x-real-ip": "[2001:db8::1]:443",
    }),
    "2001:db8::1",
  );

  assert.equal(extractClientIpFromHeaders({}), null);
});

test("mergeMetaAttribution builds fbc from fbclid when _fbc cookie is absent", () => {
  const merged = mergeMetaAttribution(
    {
      eventId: "ev-123",
      fbp: "fb.1.1735400000000.99887766",
      fbclid: "IwAR2CaseSensitiveABC",
      eventSourceUrl: "https://quiz.example.com/?fbclid=IwAR2CaseSensitiveABC",
    },
    {
      headers: new Headers({
        "cf-connecting-ip": "198.51.100.42",
        "user-agent": "Mozilla/5.0 TestBrowser",
      }),
      pixelId: "123456789012345",
      nowMs: 1735400000500,
    },
  );

  assert.equal(merged.eventId, "ev-123");
  assert.equal(merged.fbp, "fb.1.1735400000000.99887766");
  assert.equal(merged.fbc, "fb.1.1735400000500.IwAR2CaseSensitiveABC");
  assert.equal(merged.clientIp, "198.51.100.42");
  assert.equal(merged.clientUserAgent, "Mozilla/5.0 TestBrowser");
  assert.equal(merged.pixelId, "123456789012345");
});

test("buildMetaCapiRequestPayload produces hashed user_data, matchKeys, event_id, and optional test_event_code", () => {
  const withTest = buildMetaCapiRequestPayload({
    eventName: "Lead",
    eventId: "uuid-lead-001",
    eventTimeSec: 1735400000,
    eventSourceUrl: "https://quiz.example.com/",
    testEventCode: "TEST12345",
    contact: {
      email: " User@Example.COM ",
      phone: "+421 905-123-456",
      name: "Anna Petrova",
      externalId: "sub-001",
    },
    attribution: {
      clientIp: "198.51.100.9",
      clientUserAgent: "StrikeAgent/1.0",
      fbp: "fb.1.1735400000000.112233",
      fbclid: "IwAR2KeepMyCase",
    },
    customData: { content_name: "Demo Quiz" },
    nowMs: 1735400000000,
  });

  assert.equal(withTest.payload.test_event_code, "TEST12345");
  assert.equal(withTest.payload.data.length, 1);
  const event = withTest.payload.data[0]!;
  assert.equal(event.event_name, "Lead");
  assert.equal(event.event_id, "uuid-lead-001");
  assert.equal(event.event_time, 1735400000);
  assert.equal(event.action_source, "website");
  assert.equal(event.event_source_url, "https://quiz.example.com/");
  assert.deepEqual(event.user_data.em, [refSha256("user@example.com")]);
  assert.deepEqual(event.user_data.ph, [refSha256("421905123456")]);
  assert.deepEqual(event.user_data.fn, [refSha256("anna")]);
  assert.deepEqual(event.user_data.ln, [refSha256("petrova")]);
  assert.deepEqual(event.user_data.external_id, [refSha256("sub-001")]);
  assert.equal(event.user_data.client_ip_address, "198.51.100.9");
  assert.equal(event.user_data.client_user_agent, "StrikeAgent/1.0");
  assert.equal(event.user_data.fbp, "fb.1.1735400000000.112233");
  assert.equal(event.user_data.fbc, "fb.1.1735400000000.IwAR2KeepMyCase");
  assert.deepEqual(withTest.matchKeys, [
    "em",
    "ph",
    "fn",
    "ln",
    "external_id",
    "ip",
    "ua",
    "fbp",
    "fbc",
  ]);
  assert.equal("access_token" in withTest.payload, false);

  const withoutTest = buildMetaCapiRequestPayload({
    eventName: "Schedule",
    eventId: "uuid-sched-001",
    testEventCode: "   ",
  });
  assert.equal("test_event_code" in withoutTest.payload, false);
  assert.deepEqual(withoutTest.matchKeys, []);
});

test("toMetaCapiClientSummary never exposes tokenEncrypted or raw token", () => {
  const summary = toMetaCapiClientSummary({
    enabled: true,
    tokenEncrypted: "enc:v1:abc:def:ghi",
    tokenLast4: "9XYZ",
    testEventCode: "TEST99",
    sendLead: true,
    sendSchedule: false,
  });

  assert.deepEqual(summary, {
    enabled: true,
    hasToken: true,
    tokenLast4: "9XYZ",
    testEventCode: "TEST99",
    sendLead: true,
    sendSchedule: false,
  });
  const json = JSON.stringify(summary);
  assert.equal(json.includes("tokenEncrypted"), false);
  assert.equal(json.includes("enc:v1:"), false);
});

test("redactMetaError strips raw token, URL-encoded token, and EAA tokens", () => {
  const token = "EAABsbCS1iHgBA1234567890+secret/value=";
  const msg = `Request failed for ${token} and ${encodeURIComponent(token)} with access_token=fooBar123 and "access_token":"secret99" and EAAOtherSecretToken999`;
  const redacted = redactMetaError(msg, token);
  assert.equal(redacted.includes(token), false);
  assert.equal(redacted.includes(encodeURIComponent(token)), false);
  assert.equal(redacted.includes("fooBar123"), false);
  assert.equal(redacted.includes("secret99"), false);
  assert.equal(redacted.includes("EAAOtherSecretToken999"), false);
  assert.ok(redacted.includes("[REDACTED]"));
});

test("encryptSecret and decryptSecret round-trip and stay compatible with SMTP helpers", () => {
  const secret = "unit-test-encryption-key";
  const rawToken = "EAABsbCS1iHg_test_token_123456";
  const encrypted = encryptSecret(rawToken, secret);
  assert.equal(encrypted.startsWith("enc:v1:"), true);
  assert.equal(encrypted.includes(rawToken), false);
  assert.equal(decryptSecret(encrypted, secret), rawToken);
  assert.throws(() => decryptSecret(encrypted, "wrong-secret"));

  // Cross-compatibility with existing SMTP credential helpers
  const smtpEncrypted = encryptSmtpPassword("my-smtp-pass", secret);
  assert.equal(decryptSecret(smtpEncrypted, secret), "my-smtp-pass");
  assert.equal(decryptSmtpPassword(encrypted, secret), rawToken);
});
