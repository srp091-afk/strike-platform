import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  evaluateSenderDailyQuota,
  extractContactsFromRows,
  isForbiddenPlatformDomain,
  isValidEmail,
  normalizeEmail,
  normalizeSenderDomain,
  parseContactsCsvText,
  renderEmailMessage,
  validateCustomSenderDomain,
} from "@/lib/leads/email-marketing";
import {
  createUnsubscribeToken,
  decryptSmtpPassword,
  encryptSmtpPassword,
  verifyResendSvixSignature,
  verifyUnsubscribeToken,
} from "@/lib/leads/email-security";

test("normalizeEmail and isValidEmail validate addresses accurately", () => {
  assert.equal(normalizeEmail("  Hello@UBClub.SK "), "hello@ubclub.sk");
  assert.equal(isValidEmail("hello@ubclub.sk"), true);
  assert.equal(isValidEmail("bad-email"), false);
  assert.equal(isValidEmail("user@domain"), false);
  assert.equal(isValidEmail(""), false);
});

test("normalizeSenderDomain and validateCustomSenderDomain block platform and freemail domains", () => {
  assert.equal(normalizeSenderDomain("https://www.UBClub.SK/path?x=1"), "ubclub.sk");
  assert.equal(isForbiddenPlatformDomain("strikeplatform.io"), true);
  assert.equal(isForbiddenPlatformDomain("mail.strikeplatform.io"), true);
  assert.equal(isForbiddenPlatformDomain("notstrikeplatform.io"), false);

  assert.equal(validateCustomSenderDomain("strikeplatform.io").ok, false);
  assert.equal(validateCustomSenderDomain("news.strikeplatform.io").ok, false);
  assert.equal(validateCustomSenderDomain("gmail.com").ok, false);
  assert.equal(validateCustomSenderDomain("mail.ru").ok, false);

  const ok = validateCustomSenderDomain("https://www.ubclub.sk/");
  assert.deepEqual(ok, { ok: true, domain: "ubclub.sk" });
});

test("createUnsubscribeToken and verifyUnsubscribeToken enforce HMAC integrity", () => {
  const secret = "test-unsub-secret-key";
  const token = createUnsubscribeToken(
    {
      userId: "user-123",
      email: "Client@Example.com",
      broadcastId: "bc-456",
    },
    secret,
  );

  const verified = verifyUnsubscribeToken(token, secret);
  assert.deepEqual(verified, {
    userId: "user-123",
    email: "client@example.com",
    broadcastId: "bc-456",
  });

  // Wrong secret
  assert.equal(verifyUnsubscribeToken(token, "wrong-secret"), null);

  // Tampered signature
  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
  assert.equal(verifyUnsubscribeToken(tampered, secret), null);

  // Malformed
  assert.equal(verifyUnsubscribeToken("not-a-valid-token", secret), null);
  assert.equal(verifyUnsubscribeToken("", secret), null);
});

test("encryptSmtpPassword and decryptSmtpPassword round-trip with AES-256-GCM", () => {
  const secret = "test-smtp-encryption-key";
  const cipher = encryptSmtpPassword("s3cr3t!Pass", secret);
  assert.equal(cipher.startsWith("enc:v1:"), true);
  assert.equal(cipher.includes("s3cr3t"), false);
  assert.equal(decryptSmtpPassword(cipher, secret), "s3cr3t!Pass");
  assert.throws(() => decryptSmtpPassword(cipher, "wrong-key"));
});

test("renderEmailMessage substitutes variables and escapes XSS in minimal and branded modes", () => {
  const contact = {
    email: "anna@example.com",
    first_name: '<script>alert("xss")</script>',
    last_name: "Petrova",
    company: "Acme & Co",
  };

  const minimal = renderEmailMessage({
    templateMode: "minimal",
    subject: "Привет, {{first_name}} из {{company}}",
    preheader: "Короткое превью",
    bodyText: "Здравствуйте, {{name}}!\n\nПишем на {{email}}.",
    contact,
    unsubscribeUrl: "https://www.strikeplatform.io/unsubscribe?token=abc",
  });

  assert.equal(minimal.html.includes("<script>"), false);
  assert.equal(minimal.html.includes("&lt;script&gt;"), true);
  assert.equal(minimal.html.includes("anna@example.com"), true);
  assert.equal(minimal.html.includes("https://www.strikeplatform.io/unsubscribe?token=abc"), true);
  assert.equal(minimal.text.includes("Unsubscribe: https://www.strikeplatform.io/unsubscribe?token=abc"), true);

  const branded = renderEmailMessage({
    templateMode: "branded",
    subject: "Спецпредложение для {{company}}",
    bodyText: "Привет, {{first_name}}! Проверьте предложение.",
    designConfig: {
      headline: "Для {{company}}",
      ctaText: "Открыть",
      ctaUrl: "https://example.com/offer",
      accentColor: "#cf0234",
      footerText: "Вы получили письмо как клиент",
    },
    contact,
    unsubscribeUrl: "https://www.strikeplatform.io/unsubscribe?token=xyz",
  });

  assert.equal(branded.html.includes("<script>"), false);
  assert.equal(branded.html.includes("Acme &amp; Co"), true);
  assert.equal(branded.html.includes("https://example.com/offer"), true);
  assert.equal(branded.html.includes("background:#cf0234"), true);
  assert.equal(branded.html.includes("https://www.strikeplatform.io/unsubscribe?token=xyz"), true);
});

test("parseContactsCsvText and extractContactsFromRows handle comma/semicolon, dedupe and invalid emails", () => {
  const commaCsv = "email,first_name,company,tags\nIvan@Test.com,Ivan,TestCo,\"vip, lead\"\ninvalid-row,Bad,NoCo,\nivan@test.com,Ivan Dup,TestCo,";
  const parsedComma = parseContactsCsvText(commaCsv);
  assert.equal(parsedComma.delimiter, ",");
  assert.equal(parsedComma.rows.length, 3);

  const extractedComma = extractContactsFromRows(
    parsedComma.rows,
    { email: "email", first_name: "first_name", company: "company", tags: "tags" },
    ["imported"],
  );
  assert.equal(extractedComma.contacts.length, 1);
  assert.equal(extractedComma.invalidCount, 1);
  assert.equal(extractedComma.duplicateCount, 1);
  assert.equal(extractedComma.contacts[0].email_normalized, "ivan@test.com");
  assert.deepEqual(extractedComma.contacts[0].tags, ["vip", "lead", "imported"]);

  const semiCsv = "email;first_name\nanna@ubclub.sk;Anna\npeter@ubclub.sk;Peter";
  const parsedSemi = parseContactsCsvText(semiCsv);
  assert.equal(parsedSemi.delimiter, ";");
  assert.equal(parsedSemi.rows.length, 2);
});

test("verifyResendSvixSignature validates signature and rejects expired or tampered payloads", () => {
  const rawSecretBytes = Buffer.from("super-secret-resend-webhook-key-32b", "utf8");
  const secret = `whsec_${rawSecretBytes.toString("base64")}`;
  const rawBody = JSON.stringify({ type: "email.delivered", data: { email_id: "msg_1" } });
  const svixId = "msg_test_123";
  const nowSec = Math.floor(Date.now() / 1000);
  const ts = String(nowSec);
  const sig = createHmac("sha256", rawSecretBytes).update(`${svixId}.${ts}.${rawBody}`).digest("base64");

  assert.equal(
    verifyResendSvixSignature({
      rawBody,
      svixId,
      svixTimestamp: ts,
      svixSignature: `v1,${sig}`,
      secret,
      nowMs: nowSec * 1000,
    }),
    true,
  );

  // Expired (> 5 minutes old)
  const oldTs = String(nowSec - 301);
  const oldSig = createHmac("sha256", rawSecretBytes).update(`${svixId}.${oldTs}.${rawBody}`).digest("base64");
  assert.equal(
    verifyResendSvixSignature({
      rawBody,
      svixId,
      svixTimestamp: oldTs,
      svixSignature: `v1,${oldSig}`,
      secret,
      nowMs: nowSec * 1000,
    }),
    false,
  );

  // Bad signature
  assert.equal(
    verifyResendSvixSignature({
      rawBody,
      svixId,
      svixTimestamp: ts,
      svixSignature: "v1,AAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      secret,
      nowMs: nowSec * 1000,
    }),
    false,
  );
});

test("evaluateSenderDailyQuota handles date rollover reset and next-day 09:00 UTC deferral", () => {
  const now = new Date("2026-12-28T15:30:00.000Z");

  // Previous day resets counter
  const rolled = evaluateSenderDailyQuota(
    { daily_limit: 100, sent_today: 100, sent_today_date: "2026-12-27" },
    now,
  );
  assert.equal(rolled.rolledOver, true);
  assert.equal(rolled.effectiveSentToday, 0);
  assert.equal(rolled.remainingToday, 100);
  assert.equal(rolled.todayIsoDate, "2026-12-28");

  // Same day limit reached defers to next day 09:00 UTC
  const exhausted = evaluateSenderDailyQuota(
    { daily_limit: 100, sent_today: 100, sent_today_date: "2026-12-28" },
    now,
  );
  assert.equal(exhausted.rolledOver, false);
  assert.equal(exhausted.effectiveSentToday, 100);
  assert.equal(exhausted.remainingToday, 0);
  assert.equal(exhausted.nextWindowIso, "2026-12-29T09:00:00.000Z");
});
