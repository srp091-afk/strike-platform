import assert from "node:assert/strict";
import { test } from "node:test";

import { TELEGRAM_CALLBACK_DATA_MAX_BYTES } from "@/lib/leads/telegram-marketing";
import {
  buildSequenceCallbackData,
  buildTelegramSequenceReplyMarkup,
  canEnrollSubscriber,
  computeNextSendAt,
  matchesSequenceTrigger,
  parseSequenceCallbackData,
  shouldStopEnrollmentOnCrmStage,
  validateSequenceSteps,
} from "@/lib/leads/telegram-sequences";

test("computeNextSendAt handles immediate, minutes, hours, days and quiet hours", () => {
  const base = new Date("2026-06-10T10:00:00.000Z");

  // No quiet hours
  assert.equal(computeNextSendAt(base, 0, "minutes", null).toISOString(), "2026-06-10T10:00:00.000Z");
  assert.equal(computeNextSendAt(base, 30, "minutes", null).toISOString(), "2026-06-10T10:30:00.000Z");
  assert.equal(computeNextSendAt(base, 2, "hours", null).toISOString(), "2026-06-10T12:00:00.000Z");
  assert.equal(computeNextSendAt(base, 3, "days", null).toISOString(), "2026-06-13T10:00:00.000Z");

  // Quiet hours enabled: Europe/Bratislava in summer is UTC+2
  const windowCfg = { enabled: true, startHour: 9, endHour: 21, timezone: "Europe/Bratislava" };

  // 03:00 local (01:00Z) -> shifts to 09:00 local same day (07:00Z)
  const earlyNight = new Date("2026-06-10T01:00:00.000Z");
  assert.equal(
    computeNextSendAt(earlyNight, 0, "minutes", windowCfg).toISOString(),
    "2026-06-10T07:00:00.000Z",
  );

  // 22:30 local (20:30Z) -> shifts to 09:00 local next day (2026-06-11T07:00:00.000Z)
  const lateNight = new Date("2026-06-10T20:30:00.000Z");
  assert.equal(
    computeNextSendAt(lateNight, 0, "minutes", windowCfg).toISOString(),
    "2026-06-11T07:00:00.000Z",
  );

  // 14:00 local (12:00Z) inside window -> unchanged
  const daytime = new Date("2026-06-10T12:00:00.000Z");
  assert.equal(
    computeNextSendAt(daytime, 0, "minutes", windowCfg).toISOString(),
    "2026-06-10T12:00:00.000Z",
  );

  // Winter DST check: Europe/Bratislava is UTC+1 -> 09:00 local = 08:00Z
  const winterNight = new Date("2026-01-15T22:00:00.000Z"); // 23:00 local
  assert.equal(
    computeNextSendAt(winterNight, 0, "minutes", windowCfg).toISOString(),
    "2026-01-16T08:00:00.000Z",
  );
});

test("matchesSequenceTrigger handles all trigger types accurately", () => {
  assert.equal(
    matchesSequenceTrigger(
      { status: "active", trigger_type: "new_subscriber", trigger_config: {} },
      { type: "new_subscriber" },
    ),
    true,
  );
  assert.equal(
    matchesSequenceTrigger(
      { status: "paused", trigger_type: "new_subscriber", trigger_config: {} },
      { type: "new_subscriber" },
    ),
    false,
  );

  // Specific deep link vs any deep link
  assert.equal(
    matchesSequenceTrigger(
      { status: "active", trigger_type: "deep_link", trigger_config: { deepLinkCode: "quiz_bath" } },
      { type: "deep_link", code: "quiz_bath" },
    ),
    true,
  );
  assert.equal(
    matchesSequenceTrigger(
      { status: "active", trigger_type: "deep_link", trigger_config: { deepLinkCode: "quiz_bath" } },
      { type: "deep_link", code: "other" },
    ),
    false,
  );
  assert.equal(
    matchesSequenceTrigger(
      { status: "active", trigger_type: "deep_link", trigger_config: {} },
      { type: "deep_link", code: "any_code" },
    ),
    true,
  );

  // Tag added (case-insensitive)
  assert.equal(
    matchesSequenceTrigger(
      { status: "active", trigger_type: "tag_added", trigger_config: { tag: "VIP" } },
      { type: "tag_added", tag: "vip" },
    ),
    true,
  );
  assert.equal(
    matchesSequenceTrigger(
      { status: "active", trigger_type: "tag_added", trigger_config: { tag: "VIP" } },
      { type: "tag_added", tag: "quiz" },
    ),
    false,
  );

  // CRM stage changed
  assert.equal(
    matchesSequenceTrigger(
      {
        status: "active",
        trigger_type: "crm_stage_changed",
        trigger_config: { pipelineId: "pipe-1", stageId: "stage-kp" },
      },
      { type: "crm_stage_changed", pipelineId: "pipe-1", stageId: "stage-kp", stageType: "active" },
    ),
    true,
  );
  assert.equal(
    matchesSequenceTrigger(
      {
        status: "active",
        trigger_type: "crm_stage_changed",
        trigger_config: { pipelineId: "pipe-1", stageId: "stage-kp" },
      },
      { type: "crm_stage_changed", pipelineId: "pipe-2", stageId: "stage-kp", stageType: "active" },
    ),
    false,
  );
});

test("shouldStopEnrollmentOnCrmStage handles won/lost and explicit stop stage IDs", () => {
  const cfg = {
    stopOnReply: true,
    stopOnCrmWonLost: true,
    stopOnCrmStageIds: ["stage-custom-stop"],
  };
  assert.equal(shouldStopEnrollmentOnCrmStage(cfg, { stageId: "s1", stageType: "won" }), true);
  assert.equal(shouldStopEnrollmentOnCrmStage(cfg, { stageId: "s2", stageType: "lost" }), true);
  assert.equal(shouldStopEnrollmentOnCrmStage(cfg, { stageId: "stage-custom-stop", stageType: "active" }), true);
  assert.equal(shouldStopEnrollmentOnCrmStage(cfg, { stageId: "s3", stageType: "active" }), false);

  assert.equal(
    shouldStopEnrollmentOnCrmStage(
      { stopOnReply: true, stopOnCrmWonLost: false, stopOnCrmStageIds: [] },
      { stageId: "s1", stageType: "won" },
    ),
    false,
  );
});

test("buildSequenceCallbackData and parseSequenceCallbackData stay <= 64 bytes", () => {
  const logId = "660e8400-e29b-41d4-a716-446655440099";
  const encoded = buildSequenceCallbackData(logId, 1);
  assert.ok(new TextEncoder().encode(encoded).length <= TELEGRAM_CALLBACK_DATA_MAX_BYTES);
  assert.equal(encoded, "tgseq:660e8400e29b41d4a716446655440099:1");
  assert.deepEqual(parseSequenceCallbackData(encoded), { stepLogId: logId, buttonIndex: 1 });
  assert.equal(parseSequenceCallbackData("tgbc:660e8400e29b41d4a716446655440099:1"), null);

  const markup = buildTelegramSequenceReplyMarkup(logId, [
    { text: "Получить расчёт", type: "callback", prompt: "Хочу расчёт стоимости" },
    { text: "Сайт", type: "url", url: "https://example.com" },
  ]);
  assert.ok(markup);
  assert.equal(markup.inline_keyboard[0][0].callback_data, encoded.replace(":1", ":0"));
  assert.equal(markup.inline_keyboard[1][0].url, "https://example.com");
});

test("canEnrollSubscriber enforces allow_reentry and prevents duplicate active enrollments", () => {
  assert.equal(canEnrollSubscriber(false, []), true);
  assert.equal(canEnrollSubscriber(false, ["completed"]), false);
  assert.equal(canEnrollSubscriber(false, ["stopped"]), false);
  assert.equal(canEnrollSubscriber(false, ["active"]), false);

  assert.equal(canEnrollSubscriber(true, []), true);
  assert.equal(canEnrollSubscriber(true, ["completed"]), true);
  assert.equal(canEnrollSubscriber(true, ["stopped"]), true);
  assert.equal(canEnrollSubscriber(true, ["completed", "active"]), false);
});

test("validateSequenceSteps enforces 1024-char caption limit for media steps", () => {
  assert.equal(validateSequenceSteps([], { requireNonEmpty: true }).ok, false);
  assert.equal(validateSequenceSteps([], { requireNonEmpty: false }).ok, true);
  assert.equal(
    validateSequenceSteps([
      {
        message_text: "Привет!",
        media_type: "none",
      },
      {
        message_text: "a".repeat(1024),
        media_type: "photo",
        media_url: "https://cdn.example.com/ok.jpg",
      },
    ]).ok,
    true,
  );
  const bad = validateSequenceSteps([
    {
      message_text: "a".repeat(1025),
      media_type: "document",
      media_url: "https://cdn.example.com/guide.pdf",
    },
  ]);
  assert.equal(bad.ok, false);
});
