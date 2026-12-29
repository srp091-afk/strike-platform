import assert from "node:assert/strict";
import { test } from "node:test";

import {
  OUTREACH_CHANNELS,
  filterWhatsAppOutreachChannels,
  isWhatsAppOutreachChannel,
  type OutreachChannel,
} from "@/lib/outreach-types";

test("isWhatsAppOutreachChannel returns true strictly for WhatsApp channels", () => {
  assert.equal(isWhatsAppOutreachChannel("whatsapp"), true);
  assert.equal(isWhatsAppOutreachChannel("WHATSAPP"), true);
  assert.equal(isWhatsAppOutreachChannel("  whatsapp  "), true);
  assert.equal(isWhatsAppOutreachChannel({ value: "whatsapp", label: "WhatsApp" }), true);
  assert.equal(isWhatsAppOutreachChannel({ channel_type: "whatsapp" }), true);
  assert.equal(isWhatsAppOutreachChannel({ type: "whatsapp" }), true);
  assert.equal(isWhatsAppOutreachChannel({ provider: "whatsapp" }), true);
});

test("isWhatsAppOutreachChannel rejects non-WhatsApp and empty values", () => {
  const rejected: unknown[] = [
    "instagram",
    "telegram",
    "email",
    "widget",
    "messenger",
    "viber",
    "sms",
    "whatsapp_fake",
    "",
    "   ",
    null,
    undefined,
    {},
    { value: "instagram" },
    { value: "telegram" },
    { provider: "email" },
    123,
  ];
  for (const value of rejected) {
    assert.equal(
      isWhatsAppOutreachChannel(value),
      false,
      `Expected ${JSON.stringify(value)} to be rejected as non-WhatsApp`,
    );
  }
});

test("filterWhatsAppOutreachChannels keeps only WhatsApp entries", () => {
  assert.deepEqual(
    filterWhatsAppOutreachChannels(OUTREACH_CHANNELS).map((item) => item.value),
    ["whatsapp"],
  );

  const mixed: OutreachChannel[] = ["instagram", "telegram", "whatsapp"];
  assert.deepEqual(filterWhatsAppOutreachChannels(mixed), ["whatsapp"]);

  const noWhatsApp: OutreachChannel[] = ["instagram", "telegram"];
  assert.deepEqual(filterWhatsAppOutreachChannels(noWhatsApp), []);
});
