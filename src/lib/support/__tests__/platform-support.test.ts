import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  DEFAULT_TELEGRAM_BOT_USERNAME,
  ESCALATION_MARKER,
  PLATFORM_SUPPORT_SYSTEM_ROLE,
  SUPPORT_CHAT_CHARGES_SC,
  buildSupportTechContext,
  buildTelegramDeepLink,
  dispatchSupportNotifications,
  extractEscalationSignal,
  filterOutSystemAgents,
  isMissingSystemRoleColumnError,
  isPlatformAdminUser,
  resolveQuickPrompts,
  validateSupportAttachment,
  validateTicketInput,
  verifyTelegramStartPayload,
} from "@/lib/support/pure";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. System agent isolation
  {
    const rows = [
      { id: "a1", name: "Sales Bot", system_role: null },
      { id: "a2", name: "STRIKE Concierge", system_role: PLATFORM_SUPPORT_SYSTEM_ROLE },
      { id: "a3", name: "Voice Bot" },
    ];
    const visible = filterOutSystemAgents(rows);
    assert.deepEqual(
      visible.map((r) => r.id),
      ["a1", "a3"],
    );
    assert.equal(isMissingSystemRoleColumnError('column agents.system_role does not exist'), true);
    assert.equal(isMissingSystemRoleColumnError('Could not find the "system_role" column in schema cache'), true);
    assert.equal(isMissingSystemRoleColumnError("duplicate key value violates unique constraint"), false);
    pass("excludes system_role='platform_support' agents from client datasets");
  }

  // 2. isPlatformAdminUser fail-closed checks
  {
    assert.equal(isPlatformAdminUser(null, "admin@strikeplatform.io"), false);
    assert.equal(isPlatformAdminUser(undefined, "admin@strikeplatform.io"), false);
    assert.equal(isPlatformAdminUser({ email: "client@example.com", isAdmin: false, role: "user" }, "admin@strikeplatform.io"), false);
    assert.equal(isPlatformAdminUser({ email: "admin@strikeplatform.io", isAdmin: false }, ""), false);

    assert.equal(isPlatformAdminUser({ email: "client@example.com", isAdmin: true }, ""), true);
    assert.equal(isPlatformAdminUser({ email: "client@example.com", isAdmin: false, role: "admin" }, ""), true);
    assert.equal(
      isPlatformAdminUser({ email: "Admin@StrikePlatform.io", isAdmin: false }, "ops@strikeplatform.io, admin@strikeplatform.io"),
      true,
    );
    pass("enforces fail-closed isPlatformAdmin checks for regular users and allows admins");
  }

  // 3. Telegram deep-link generation and HMAC verification
  {
    const userId = "b361877b-db6c-4fd4-bf25-6a4c97bdbb7d";
    const secret = "super-secret-support-hmac-key";
    const link = buildTelegramDeepLink({
      botUsername: "@strikeplatformsupport_bot",
      userId,
      secret,
    });

    assert.equal(link.botUsername, DEFAULT_TELEGRAM_BOT_USERNAME);
    assert.ok(link.url.startsWith(`https://t.me/${DEFAULT_TELEGRAM_BOT_USERNAME}?start=`));
    assert.ok(link.payload.length <= 64, `Payload too long: ${link.payload.length}`);
    assert.match(link.payload, /^[A-Za-z0-9_-]{1,64}$/);

    const verified = verifyTelegramStartPayload({ payload: link.payload, secret });
    assert.equal(verified.valid, true);
    if (verified.valid) {
      assert.equal(verified.userId, userId);
    }

    // Tampered signature rejected
    const tampered = `${link.payload.slice(0, -1)}${link.payload.endsWith("A") ? "B" : "A"}`;
    const tamperedRes = verifyTelegramStartPayload({ payload: tampered, secret });
    assert.equal(tamperedRes.valid, false);

    // Wrong secret rejected
    const wrongSecretRes = verifyTelegramStartPayload({ payload: link.payload, secret: "wrong-secret" });
    assert.equal(wrongSecretRes.valid, false);

    // Invalid format / overlong rejected
    assert.equal(verifyTelegramStartPayload({ payload: "a".repeat(65), secret }).valid, false);
    assert.equal(verifyTelegramStartPayload({ payload: "bad payload!", secret }).valid, false);

    pass("builds valid <=64 char [A-Za-z0-9_-] Telegram deep-links and rejects tampered signatures");
  }

  // 4. Ticket validation, tech context, attachments & resilient admin notifications
  {
    const badEmail = validateTicketInput({
      name: "Иван",
      email: "not-an-email",
      category: "technical",
      message: "Не работает вебхук",
    });
    assert.equal(badEmail.ok, false);

    const badCategory = validateTicketInput({
      name: "Иван",
      email: "ivan@example.com",
      category: "unknown",
      message: "Нужна помощь с настройкой",
    });
    assert.equal(badCategory.ok, false);

    const valid = validateTicketInput({
      name: "  Иван Петров ",
      email: "ivan@example.com",
      category: "billing",
      message: "Вопрос по списанию кредитов за агента",
      telegramUsername: "https://t.me/ivan_petrov",
      includeAiContext: true,
      pageUrl: "/dashboard/billing",
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.data.telegramUsername, "@ivan_petrov");
      assert.equal(valid.data.includeAiContext, true);
    }

    assert.equal(validateSupportAttachment({ name: "shot.png", type: "image/png", size: 1024 * 100 }).ok, true);
    assert.equal(validateSupportAttachment({ name: "huge.png", type: "image/png", size: 6 * 1024 * 1024 }).ok, false);
    assert.equal(validateSupportAttachment({ name: "script.svg", type: "image/svg+xml", size: 512 }).ok, false);

    const tech = buildSupportTechContext({
      userId: "u-1",
      tier: "pro",
      strikeCredits: 420,
      language: "ru",
      pageUrl: "/agents",
      userAgent: "Mozilla/5.0",
      viewport: "1440x900",
    });
    assert.equal(tech.tier, "pro");
    assert.equal(tech.strikeCredits, 420);
    assert.equal(tech.pageUrl, "/agents");

    const notifyResults = await dispatchSupportNotifications([
      {
        channel: "telegram",
        send: async () => {
          throw new Error("Telegram timeout");
        },
      },
      {
        channel: "email",
        send: async () => ({ ok: true }),
      },
    ]);
    assert.equal(notifyResults.length, 2);
    assert.deepEqual(notifyResults[0], { channel: "telegram", ok: false, error: "Telegram timeout" });
    assert.deepEqual(notifyResults[1], { channel: "email", ok: true, error: undefined });

    pass("validates ticket payloads, builds tech context, and isolates notification failures");
  }

  // 5. Contextual quick prompts by pathname, escalation extraction & zero SC deduction guarantee
  {
    const billingPrompts = resolveQuickPrompts("/dashboard/billing?tab=usage");
    assert.equal(billingPrompts.length, 3);
    assert.ok(billingPrompts.some((q) => /SC|тариф/i.test(q)));

    const customPrompts = resolveQuickPrompts("/agents/123", {
      "/agents": ["Кастомный вопрос 1", "Кастомный вопрос 2"],
    });
    assert.deepEqual(customPrompts, ["Кастомный вопрос 1", "Кастомный вопрос 2"]);

    const enPrompts = resolveQuickPrompts("/crm", null, "en");
    assert.equal(enPrompts.length, 3);
    assert.ok(enPrompts.every((q) => /[a-zA-Z]/.test(q)));

    const escalated = extractEscalationSignal(`Вот что удалось найти.\n\n${ESCALATION_MARKER}`);
    assert.equal(escalated.shouldEscalate, true);
    assert.equal(escalated.cleanText, "Вот что удалось найти.");

    const normal = extractEscalationSignal("Обычный ответ без эскалации.");
    assert.equal(normal.shouldEscalate, false);
    assert.equal(normal.cleanText, "Обычный ответ без эскалации.");

    assert.equal(SUPPORT_CHAT_CHARGES_SC, false);
    const supportServerSrc = readFileSync(path.resolve(process.cwd(), "src/lib/support/server.ts"), "utf8");
    const supportChatRouteSrc = readFileSync(path.resolve(process.cwd(), "src/app/api/support/chat/route.ts"), "utf8");
    assert.equal(
      /(?:strike-credits|spendAgentReply\(|assertCanSpendAgentReply\(|completeWithCalendar\(|completeWithNotifyManager\()/.test(
        supportServerSrc,
      ),
      false,
    );
    assert.equal(
      /(?:strike-credits|spendAgentReply\(|assertCanSpendAgentReply\(|completeWithCalendar\(|completeWithNotifyManager\()/.test(
        supportChatRouteSrc,
      ),
      false,
    );

    pass("resolves route-aware quick prompts, extracts escalation signal, and guarantees zero SC deduction");
  }

  console.log(`\nALL ${passed} PLATFORM SUPPORT TESTS PASSED`);
}

void runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
