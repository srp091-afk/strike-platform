import assert from "node:assert/strict";
import { test } from "node:test";

import { renderEmailMessage } from "@/lib/leads/email-marketing";
import { createUnsubscribeToken, verifyUnsubscribeToken } from "@/lib/leads/email-security";
import {
  canEnrollEmailContact,
  computeNextSendAt,
  matchesEmailSequenceTrigger,
  shouldPreserveInactiveContactStatus,
  shouldStopEmailEnrollmentOnCrmStage,
  validateEmailSequenceSteps,
} from "@/lib/leads/email-sequences";

test("computeNextSendAt handles immediate, +1d/+2d/+3d and quiet hours in IANA timezone", () => {
  // 2026-12-28 10:00 UTC == 11:00 CET (Europe/Bratislava)
  const base = new Date("2026-12-28T10:00:00.000Z");

  assert.equal(computeNextSendAt(base, 0, "days").toISOString(), "2026-12-28T10:00:00.000Z");
  assert.equal(computeNextSendAt(base, 1, "days").toISOString(), "2026-12-29T10:00:00.000Z");
  assert.equal(computeNextSendAt(base, 2, "days").toISOString(), "2026-12-30T10:00:00.000Z");
  assert.equal(computeNextSendAt(base, 3, "days").toISOString(), "2026-12-31T10:00:00.000Z");

  const quietWindow = { enabled: true, startHour: 9, endHour: 21, timezone: "Europe/Bratislava" };

  // 02:30 UTC == 03:30 CET -> shifted to 09:00 CET == 08:00 UTC same day
  const early = new Date("2026-12-28T02:30:00.000Z");
  assert.equal(computeNextSendAt(early, 0, "minutes", quietWindow).toISOString(), "2026-12-28T08:00:00.000Z");

  // 21:15 UTC == 22:15 CET -> shifted to 09:00 CET next day == 2026-12-29T08:00:00Z
  const late = new Date("2026-12-28T21:15:00.000Z");
  assert.equal(computeNextSendAt(late, 0, "minutes", quietWindow).toISOString(), "2026-12-29T08:00:00.000Z");

  // Inside window stays unchanged
  assert.equal(computeNextSendAt(base, 0, "minutes", quietWindow).toISOString(), "2026-12-28T10:00:00.000Z");
});

test("matchesEmailSequenceTrigger covers site_form, crm_stage_changed, tag_added and new_contact", () => {
  // Specific site
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "site_form", trigger_config: { landingId: "site-1" } },
      { type: "site_form", landingId: "site-1" },
    ),
    true,
  );
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "site_form", trigger_config: { landingId: "site-1" } },
      { type: "site_form", landingId: "site-2" },
    ),
    false,
  );
  // Any site
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "site_form", trigger_config: {} },
      { type: "site_form", landingId: "site-any" },
    ),
    true,
  );
  // Inactive sequence never matches
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "paused", trigger_type: "site_form", trigger_config: {} },
      { type: "site_form", landingId: "site-1" },
    ),
    false,
  );
  // CRM stage
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "crm_stage_changed", trigger_config: { pipelineId: "p1", stageId: "s2" } },
      { type: "crm_stage_changed", pipelineId: "p1", stageId: "s2" },
    ),
    true,
  );
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "crm_stage_changed", trigger_config: { pipelineId: "p1", stageId: "s2" } },
      { type: "crm_stage_changed", pipelineId: "p2", stageId: "s2" },
    ),
    false,
  );
  // Tag added (case-insensitive)
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "tag_added", trigger_config: { tag: "Hot" } },
      { type: "tag_added", tag: "hot" },
    ),
    true,
  );
  // New contact
  assert.equal(
    matchesEmailSequenceTrigger(
      { status: "active", trigger_type: "new_contact", trigger_config: {} },
      { type: "new_contact" },
    ),
    true,
  );
});

test("shouldStopEmailEnrollmentOnCrmStage stops on won/lost and explicit stage IDs", () => {
  assert.equal(
    shouldStopEmailEnrollmentOnCrmStage({ stopOnCrmWonLost: true, stopOnCrmStageIds: [] }, { stageId: "s1", stageType: "won" }),
    true,
  );
  assert.equal(
    shouldStopEmailEnrollmentOnCrmStage({ stopOnCrmWonLost: true, stopOnCrmStageIds: [] }, { stageId: "s2", stageType: "lost" }),
    true,
  );
  assert.equal(
    shouldStopEmailEnrollmentOnCrmStage({ stopOnCrmWonLost: false, stopOnCrmStageIds: [] }, { stageId: "s1", stageType: "won" }),
    false,
  );
  assert.equal(
    shouldStopEmailEnrollmentOnCrmStage({ stopOnCrmWonLost: false, stopOnCrmStageIds: ["s9"] }, { stageId: "s9", stageType: "active" }),
    true,
  );
});

test("canEnrollEmailContact and shouldPreserveInactiveContactStatus protect against duplicates and reactivation", () => {
  assert.equal(canEnrollEmailContact(false, []), true);
  assert.equal(canEnrollEmailContact(false, ["completed"]), false);
  assert.equal(canEnrollEmailContact(true, ["completed"]), true);
  assert.equal(canEnrollEmailContact(true, ["active"]), false);

  assert.equal(shouldPreserveInactiveContactStatus("unsubscribed"), true);
  assert.equal(shouldPreserveInactiveContactStatus("bounced"), true);
  assert.equal(shouldPreserveInactiveContactStatus("complained"), true);
  assert.equal(shouldPreserveInactiveContactStatus("active"), false);
});

test("createUnsubscribeToken keeps backward compatibility and supports sequence step log IDs", () => {
  const secret = "test-seq-unsub-secret";

  const legacyToken = createUnsubscribeToken(
    { userId: "u1", email: "user@example.com", broadcastId: "bc1" },
    secret,
  );
  assert.deepEqual(verifyUnsubscribeToken(legacyToken, secret), {
    userId: "u1",
    email: "user@example.com",
    broadcastId: "bc1",
  });

  const seqToken = createUnsubscribeToken(
    {
      userId: "u1",
      email: "user@example.com",
      sequenceId: "seq-123",
      sequenceStepLogId: "log-456",
    },
    secret,
  );
  assert.deepEqual(verifyUnsubscribeToken(seqToken, secret), {
    userId: "u1",
    email: "user@example.com",
    broadcastId: null,
    sequenceId: "seq-123",
    sequenceStepLogId: "log-456",
  });
});

test("renderEmailMessage substitutes {{site_name}} and escapes XSS safely", () => {
  const rendered = renderEmailMessage({
    templateMode: "branded",
    subject: "Спасибо за заявку на {{site_name}}",
    bodyText: "Привет, {{first_name}}! Вы оставили заявку на сайте {{site_name}}.",
    designConfig: { headline: "Заявка с {{site_name}}", accentColor: "#cf0234" },
    contact: {
      email: "lead@example.com",
      first_name: "Анна",
      site_name: '<script>alert("x")</script> & Quiz',
    },
    unsubscribeUrl: "https://www.strikeplatform.io/unsubscribe?token=abc",
  });

  assert.equal(rendered.html.includes("<script>"), false);
  assert.equal(rendered.html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Quiz"), true);
  assert.equal(rendered.text.includes("Анна"), true);
});

test("validateEmailSequenceSteps enforces required subject and body on activation", () => {
  assert.equal(
    validateEmailSequenceSteps([{ subject: "", body_text: "Text", template_mode: "minimal" }], { requireNonEmpty: true }).ok,
    false,
  );
  assert.equal(
    validateEmailSequenceSteps([{ subject: "Hello", body_text: "Text", template_mode: "minimal" }], { requireNonEmpty: true }).ok,
    true,
  );
});
