import assert from "node:assert/strict";
import { test } from "node:test";

import {
  TELEGRAM_CALLBACK_DATA_MAX_BYTES,
  buildBroadcastCallbackData,
  buildTelegramDeepLinkUrl,
  buildTelegramReplyMarkup,
  classifyTelegramApiError,
  matchesTelegramAudienceFilter,
  parseBroadcastCallbackData,
  parseTelegramStartCommand,
  renderTelegramBroadcastText,
  slugifyDeepLinkCode,
  validateBroadcastContent,
  validateDeepLinkCode,
} from "@/lib/leads/telegram-marketing";

test("parseTelegramStartCommand parses /start, bot mentions and payloads", () => {
  assert.deepEqual(parseTelegramStartCommand("/start"), { isStart: true, payload: null });
  assert.deepEqual(parseTelegramStartCommand("/start@my_strike_bot"), { isStart: true, payload: null });
  assert.deepEqual(parseTelegramStartCommand("/start quiz_bali-2026"), {
    isStart: true,
    payload: "quiz_bali-2026",
  });
  assert.deepEqual(parseTelegramStartCommand("/start@my_strike_bot promo_vip extra"), {
    isStart: true,
    payload: "promo_vip",
  });
  assert.deepEqual(parseTelegramStartCommand("Привет"), { isStart: false, payload: null });
  assert.deepEqual(parseTelegramStartCommand(""), { isStart: false, payload: null });
});

test("validateDeepLinkCode, slugifyDeepLinkCode and buildTelegramDeepLinkUrl", () => {
  assert.deepEqual(validateDeepLinkCode("quiz_2026-vip"), { ok: true, code: "quiz_2026-vip" });
  assert.equal(validateDeepLinkCode("").ok, false);
  assert.equal(validateDeepLinkCode("bad code with space").ok, false);
  assert.equal(validateDeepLinkCode("кириллица").ok, false);
  assert.equal(validateDeepLinkCode("a".repeat(49)).ok, false);

  assert.equal(slugifyDeepLinkCode("Quiz Bali 2026!"), "quiz_bali_2026");
  assert.equal(slugifyDeepLinkCode("!!!"), "link");

  assert.equal(
    buildTelegramDeepLinkUrl("@strike_test_bot", "quiz_1"),
    "https://t.me/strike_test_bot?start=quiz_1",
  );
  assert.equal(buildTelegramDeepLinkUrl("", "quiz_1"), "");
});

test("renderTelegramBroadcastText substitutes variables and safely escapes HTML", () => {
  const html = renderTelegramBroadcastText(
    "Привет, **{{first_name}}** ({{name}}, {{username}})!",
    {
      first_name: "<script>alert(1)</script>",
      last_name: "O'Reilly & Co",
      username: "alex_dev",
    },
    { html: true },
  );
  assert.equal(
    html,
    "Привет, <b>&lt;script&gt;alert(1)&lt;/script&gt;</b> (&lt;script&gt;alert(1)&lt;/script&gt; O'Reilly &amp; Co, @alex_dev)!",
  );

  const plain = renderTelegramBroadcastText(
    "Привет, {{first_name}} ({{username}})!",
    { first_name: "Иван", username: "@ivan" },
    { html: false },
  );
  assert.equal(plain, "Привет, Иван (@ivan)!");
});

test("buildBroadcastCallbackData and parseBroadcastCallbackData stay within 64 bytes", () => {
  const uuid = "550e8400-e29b-41d4-a716-446655440000";
  const encoded = buildBroadcastCallbackData(uuid, 2);
  assert.ok(new TextEncoder().encode(encoded).length <= TELEGRAM_CALLBACK_DATA_MAX_BYTES);
  assert.equal(encoded, "tgbc:550e8400e29b41d4a716446655440000:2");
  assert.deepEqual(parseBroadcastCallbackData(encoded), { broadcastId: uuid, buttonIndex: 2 });
  assert.equal(parseBroadcastCallbackData("other:123:0"), null);

  const markup = buildTelegramReplyMarkup(uuid, [
    { text: "Открыть сайт", type: "url", url: "https://example.com" },
    { text: "Хочу консультацию", type: "callback", prompt: "Расскажите подробнее" },
  ]);
  assert.ok(markup);
  assert.equal(markup.inline_keyboard.length, 2);
  assert.equal(markup.inline_keyboard[0][0].url, "https://example.com");
  assert.equal(markup.inline_keyboard[1][0].callback_data, "tgbc:550e8400e29b41d4a716446655440000:1");
});

test("classifyTelegramApiError distinguishes 403 blocked, 429 retry_after, and generic errors", () => {
  assert.equal(
    classifyTelegramApiError(403, { error_code: 403, description: "Forbidden: bot was blocked by the user" }).kind,
    "blocked",
  );
  assert.equal(
    classifyTelegramApiError(400, { error_code: 400, description: "Bad Request: chat not found" }).kind,
    "blocked",
  );
  const rate = classifyTelegramApiError(429, {
    error_code: 429,
    description: "Too Many Requests: retry after 12",
    parameters: { retry_after: 12 },
  });
  assert.equal(rate.kind, "rate_limit");
  assert.equal(rate.retryAfterSeconds, 12);

  assert.equal(
    classifyTelegramApiError(500, { error_code: 500, description: "Internal Server Error" }).kind,
    "failed",
  );
});

test("validateBroadcastContent enforces 1024-char caption limit and media URL rules", () => {
  assert.equal(
    validateBroadcastContent({
      message_text: "a".repeat(1024),
      media_type: "photo",
      media_url: "https://cdn.example.com/pic.jpg",
    }).ok,
    true,
  );
  assert.equal(
    validateBroadcastContent({
      message_text: "a".repeat(1025),
      media_type: "photo",
      media_url: "https://cdn.example.com/pic.jpg",
    }).ok,
    false,
  );
  assert.equal(
    validateBroadcastContent({
      message_text: "OK",
      media_type: "document",
      media_url: "http://insecure.example.com/file.pdf",
    }).ok,
    false,
  );
  assert.equal(
    validateBroadcastContent({
      message_text: "",
      media_type: "none",
    }).ok,
    false,
  );
  assert.equal(
    validateBroadcastContent({
      message_text: "a".repeat(4096),
      media_type: "none",
    }).ok,
    true,
  );
});

test("matchesTelegramAudienceFilter filters active subscribers by all, tags and deep_link", () => {
  const activeTagged = { status: "active" as const, tags: ["VIP", "quiz"], deep_link_code: "quiz_1" };
  const blockedTagged = { status: "blocked" as const, tags: ["VIP"], deep_link_code: "quiz_1" };
  const activePlain = { status: "active" as const, tags: [], deep_link_code: null };

  assert.equal(matchesTelegramAudienceFilter(activeTagged, { mode: "all" }), true);
  assert.equal(matchesTelegramAudienceFilter(blockedTagged, { mode: "all" }), false);
  assert.equal(matchesTelegramAudienceFilter(activePlain, { mode: "all" }), true);

  assert.equal(matchesTelegramAudienceFilter(activeTagged, { mode: "tags", tags: ["vip"] }), true);
  assert.equal(matchesTelegramAudienceFilter(activePlain, { mode: "tags", tags: ["vip"] }), false);
  assert.equal(matchesTelegramAudienceFilter(blockedTagged, { mode: "tags", tags: ["vip"] }), false);

  assert.equal(matchesTelegramAudienceFilter(activeTagged, { mode: "deep_link", deepLinkCode: "quiz_1" }), true);
  assert.equal(matchesTelegramAudienceFilter(activeTagged, { mode: "deep_link", deepLinkCode: "quiz_2" }), false);
  assert.equal(matchesTelegramAudienceFilter(activePlain, { mode: "deep_link", deepLinkCode: "quiz_1" }), false);
});
