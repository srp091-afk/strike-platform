import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  DEFAULT_TELEGRAM_BOT_USERNAME,
  ESCALATION_MARKER,
  PLATFORM_SUPPORT_SYSTEM_ROLE,
  SUPPORT_CHAT_CHARGES_SC,
  buildSupportCabinetNoticePayload,
  buildSupportTechContext,
  buildTelegramDeepLink,
  dispatchSupportNotifications,
  extractEscalationSignal,
  filterOutSystemAgents,
  isMissingSystemRoleColumnError,
  isPlatformAdminUser,
  isValidTelegramBotToken,
  parseTelegramSupportUpdate,
  recordSupportCabinetNoticeSafe,
  resolveQuickPrompts,
  validateSupportAttachment,
  validateTicketInput,
  verifyTelegramStartPayload,
  verifyTelegramWebhookSecret,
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

  // 6. Telegram webhook secret verification, update parser, and zero AI auto-reply guarantee
  {
    assert.equal(verifyTelegramWebhookSecret("secret-123", "secret-123"), true);
    assert.equal(verifyTelegramWebhookSecret("secret-124", "secret-123"), false);
    assert.equal(verifyTelegramWebhookSecret(null, "secret-123"), false);
    assert.equal(verifyTelegramWebhookSecret("secret-123", ""), false);

    assert.equal(isValidTelegramBotToken("123456789:AAHbcdefghijklmnopqrstuvwxyz12345"), true);
    assert.equal(isValidTelegramBotToken("invalid-token"), false);

    const secret = "tg-webhook-deep-link-secret";
    const userId = "b361877b-db6c-4fd4-bf25-6a4c97bdbb7d";
    const deepLink = buildTelegramDeepLink({ userId, secret });

    const startUpdate = parseTelegramSupportUpdate({
      update_id: 1,
      message: {
        message_id: 10,
        chat: { id: 555001, type: "private" },
        from: { id: 555001, is_bot: false, first_name: "Сергей", username: "sergey_s" },
        text: `/start ${deepLink.payload}`,
      },
    });
    assert.ok(startUpdate && startUpdate.kind === "start");
    if (startUpdate && startUpdate.kind === "start") {
      assert.equal(startUpdate.chatId, 555001);
      assert.equal(startUpdate.username, "@sergey_s");
      assert.equal(startUpdate.payload, deepLink.payload);
      const verified = verifyTelegramStartPayload({ payload: startUpdate.payload ?? "", secret });
      assert.equal(verified.valid, true);
      if (verified.valid) assert.equal(verified.userId, userId);
    }

    const photoUpdate = parseTelegramSupportUpdate({
      update_id: 2,
      message: {
        message_id: 11,
        chat: { id: 555001, type: "private" },
        from: { id: 555001, is_bot: false, first_name: "Сергей" },
        photo: [
          { file_id: "small_id", width: 90 },
          { file_id: "large_id", width: 1280 },
        ],
        caption: "Ошибка на экране биллинга",
      },
    });
    assert.ok(photoUpdate && photoUpdate.kind === "message");
    if (photoUpdate && photoUpdate.kind === "message") {
      assert.equal(photoUpdate.photoFileId, "large_id");
      assert.equal(photoUpdate.text, "Ошибка на экране биллинга");
    }

    const photoNoCaption = parseTelegramSupportUpdate({
      update_id: 3,
      message: {
        message_id: 12,
        chat: { id: 555001, type: "private" },
        from: { id: 555001, is_bot: false, first_name: "Сергей" },
        photo: [{ file_id: "only_photo" }],
      },
    });
    assert.ok(photoNoCaption && photoNoCaption.kind === "message" && photoNoCaption.text === "[Фото]");

    // Ignores bot messages and group chats
    assert.equal(
      parseTelegramSupportUpdate({
        message: {
          message_id: 13,
          chat: { id: -100123, type: "supergroup" },
          from: { id: 555001, is_bot: false },
          text: "hello",
        },
      }),
      null,
    );
    assert.equal(
      parseTelegramSupportUpdate({
        message: {
          message_id: 14,
          chat: { id: 555001, type: "private" },
          from: { id: 999, is_bot: true },
          text: "bot echo",
        },
      }),
      null,
    );

    const tgWebhookSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/support/telegram/webhook/route.ts"),
      "utf8",
    );
    assert.equal(/getOpenAI|streamSupportChatCompletion|withKnowledge|completeWith/.test(tgWebhookSrc), false);

    pass("validates Telegram webhook secrets, parses /start & photo updates, and guarantees zero AI replies");
  }

  // 7. Cabinet bell notifications for widget tickets, new Telegram tickets, follow-up Telegram messages & resilience
  {
    const ticketId = "c5e4b77d-8a19-4f7c-b334-1d48d04a1101";
    const noticeIdPattern = /^[a-z0-9-]{1,120}$/i;

    const widgetNotice = buildSupportCabinetNoticePayload({
      eventType: "widget_ticket",
      ticketId,
      ticketNumber: "STR-1042",
      senderName: "Анна Иванова",
      senderEmail: "anna@company.ru",
      category: "billing",
      messagePreview: "Не сработала оплата картой и токен 123456:AAHabcdefghijklmnopqrstuvwx",
    });
    assert.equal(widgetNotice.tone, "warning");
    assert.ok(widgetNotice.title.includes("STR-1042"));
    assert.ok(widgetNotice.title.includes("Виджет"));
    assert.ok(widgetNotice.detail.includes("Анна Иванова"));
    assert.ok(widgetNotice.detail.includes("anna@company.ru"));
    assert.ok(widgetNotice.detail.includes("Биллинг"));
    assert.equal(widgetNotice.detail.includes("AAHabcdefghijklmnopqrstuvwx"), false);
    assert.equal(widgetNotice.href, `/admin/support?tab=tickets&ticket=${ticketId}`);
    assert.match(widgetNotice.noticeId, noticeIdPattern);

    const tgNewTicket = buildSupportCabinetNoticePayload({
      eventType: "telegram_ticket",
      ticketId,
      ticketNumber: "STR-1043",
      senderName: "Дмитрий",
      senderTelegram: "@dmitry_k",
      messagePreview: "Здравствуйте, не подключается WhatsApp канал",
    });
    assert.equal(tgNewTicket.tone, "warning");
    assert.ok(tgNewTicket.title.includes("STR-1043"));
    assert.ok(tgNewTicket.title.includes("Telegram"));
    assert.ok(tgNewTicket.detail.includes("@dmitry_k"));
    assert.equal(tgNewTicket.href, `/admin/support?tab=tickets&ticket=${ticketId}`);
    assert.match(tgNewTicket.noticeId, noticeIdPattern);

    const tgFollowup1 = buildSupportCabinetNoticePayload({
      eventType: "telegram_message",
      ticketId,
      ticketNumber: "STR-1043",
      senderName: "Дмитрий",
      senderTelegram: "@dmitry_k",
      messagePreview: "Вот скриншот ошибки авторизации",
      telegramMessageId: 501,
    });
    const tgFollowup2 = buildSupportCabinetNoticePayload({
      eventType: "telegram_message",
      ticketId,
      ticketNumber: "STR-1043",
      senderName: "Дмитрий",
      senderTelegram: "@dmitry_k",
      messagePreview: "И ещё вопрос по лимитам",
      telegramMessageId: 502,
    });
    assert.equal(tgFollowup1.tone, "info");
    assert.ok(tgFollowup1.title.includes("STR-1043"));
    assert.equal(tgFollowup1.href, `/admin/support?tab=tickets&ticket=${ticketId}`);
    assert.match(tgFollowup1.noticeId, noticeIdPattern);
    assert.notEqual(tgFollowup1.dedupKey, tgFollowup2.dedupKey);

    // Retry of the same message produces the exact same dedupKey
    const tgFollowup1Retry = buildSupportCabinetNoticePayload({
      eventType: "telegram_message",
      ticketId,
      ticketNumber: "STR-1043",
      senderName: "Дмитрий",
      senderTelegram: "@dmitry_k",
      messagePreview: "Вот скриншот ошибки авторизации",
      telegramMessageId: 501,
    });
    assert.equal(tgFollowup1Retry.dedupKey, tgFollowup1.dedupKey);

    // Resilient against persistence errors
    const failedWrite = await recordSupportCabinetNoticeSafe(
      {
        eventType: "widget_ticket",
        ticketId,
        ticketNumber: "STR-1042",
        senderName: "Анна Иванова",
        senderEmail: "anna@company.ru",
        category: "billing",
        messagePreview: "Не прошла оплата",
      },
      async () => {
        throw new Error("DB connection refused");
      },
    );
    assert.equal(failedWrite.ok, false);
    if (!failedWrite.ok) {
      assert.equal(failedWrite.error, "DB connection refused");
    }

    pass("builds deduplicated cabinet bell notices for widget & Telegram events and isolates write failures");
  }

  console.log(`\nALL ${passed} PLATFORM SUPPORT TESTS PASSED`);
}

void runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
