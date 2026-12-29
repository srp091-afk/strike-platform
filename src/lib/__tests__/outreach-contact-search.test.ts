import assert from "node:assert/strict";
import { test } from "node:test";

import {
  filterOutreachContacts,
  getEffectiveOutreachContactStatus,
  isOutreachContactDeletable,
  matchesOutreachContactQuery,
  matchesOutreachContactStatus,
  normalizePhoneDigits,
  parseOutreachStatusFilter,
} from "@/lib/outreach/contact-search";

const SAMPLE_CONTACTS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    strike_status: "queued",
    strike_sent_time: null,
    is_processing: false,
    contact_data: {
      Имя: "Анна Иванова",
      Телефон: "+351 916-828-876",
      Компания: "Lisbon Dental Studio",
      Город: "Лиссабон",
      WhatsApp: "https://wa.me/351916828876",
    },
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    strike_status: "queued",
    strike_sent_time: null,
    is_processing: true,
    contact_data: {
      Имя: "Марк Петров",
      Телефон: "+421 (905) 123-456",
      Компания: "Bratislava Auto",
      Город: "Bratislava",
    },
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    strike_status: "success",
    strike_sent_time: "2026-12-28T10:15:00.000Z",
    is_processing: false,
    contact_data: {
      Имя: "Elena Kováčová",
      Телефон: "420777888999",
      Компания: "Praha Spa",
      Комментарий: "VIP клиент",
    },
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    strike_status: "error",
    strike_sent_time: null,
    is_processing: false,
    contact_data: {
      Имя: "Sergey",
      Телефон: "12345",
      Компания: "Short Phone Corp",
    },
  },
];

test("normalizePhoneDigits strips +, spaces, hyphens, parentheses, and URL prefixes", () => {
  assert.equal(normalizePhoneDigits("+351 916-828-876"), "351916828876");
  assert.equal(normalizePhoneDigits("https://wa.me/+421 (905) 123-456"), "421905123456");
  assert.equal(normalizePhoneDigits("no digits here"), "");
  assert.equal(normalizePhoneDigits(""), "");
});

test("isOutreachContactDeletable returns true strictly for queued status", () => {
  assert.equal(isOutreachContactDeletable("queued"), true);
  assert.equal(isOutreachContactDeletable("QUEUED"), true);
  assert.equal(isOutreachContactDeletable("  queued  "), true);

  for (const status of [
    "success",
    "sent",
    "processing",
    "sending",
    "error",
    "failed",
    "skipped",
    "replied",
    "pending",
    "",
  ]) {
    assert.equal(
      isOutreachContactDeletable(status),
      false,
      `Expected status "${status}" to NOT be deletable`,
    );
  }
});

test("getEffectiveOutreachContactStatus marks worker-claimed rows as processing", () => {
  assert.equal(
    getEffectiveOutreachContactStatus({ strike_status: "queued", is_processing: true }),
    "processing",
  );
  assert.equal(
    isOutreachContactDeletable(
      getEffectiveOutreachContactStatus({ strike_status: "queued", is_processing: true }),
    ),
    false,
  );
  assert.equal(
    getEffectiveOutreachContactStatus({ strike_status: "queued", is_processing: false }),
    "queued",
  );
});

test("matchesOutreachContactQuery matches empty query, case-insensitive names, phones, and custom columns", () => {
  const anna = SAMPLE_CONTACTS[0]!;
  const elena = SAMPLE_CONTACTS[2]!;

  // Empty / whitespace
  assert.equal(matchesOutreachContactQuery(anna, ""), true);
  assert.equal(matchesOutreachContactQuery(anna, "   "), true);

  // Case-insensitive name
  assert.equal(matchesOutreachContactQuery(anna, "анна"), true);
  assert.equal(matchesOutreachContactQuery(anna, "ИВАНОВА"), true);
  assert.equal(matchesOutreachContactQuery(elena, "elena kováčová"), true);

  // Phone in various formats (full, spaced, hyphenated, raw digits, wa.me URL)
  assert.equal(matchesOutreachContactQuery(anna, "+351 916-828-876"), true);
  assert.equal(matchesOutreachContactQuery(anna, "351916828876"), true);
  assert.equal(matchesOutreachContactQuery(anna, "916 828"), true);
  assert.equal(matchesOutreachContactQuery(anna, "916828"), true);
  assert.equal(matchesOutreachContactQuery(anna, "wa.me/351916"), true);

  // Arbitrary custom columns
  assert.equal(matchesOutreachContactQuery(anna, "dental studio"), true);
  assert.equal(matchesOutreachContactQuery(elena, "vip клиент"), true);

  // No false positives on unrelated queries, short digit runs, or metadata UUID/timestamps
  assert.equal(matchesOutreachContactQuery(anna, "999999"), false);
  assert.equal(matchesOutreachContactQuery(anna, "Офис 916"), false);
  assert.equal(matchesOutreachContactQuery(anna, "11111111-1111"), false);
  assert.equal(matchesOutreachContactQuery(elena, "2026-12-28"), false);
  assert.equal(matchesOutreachContactQuery(anna, "91-"), false);
});

test("filterOutreachContacts and status helpers combine status filter and query accurately", () => {
  assert.equal(parseOutreachStatusFilter("queued"), "queued");
  assert.equal(parseOutreachStatusFilter("sent"), "sent");
  assert.equal(parseOutreachStatusFilter("success"), "sent");
  assert.equal(parseOutreachStatusFilter("failed"), "failed");
  assert.equal(parseOutreachStatusFilter("error"), "failed");
  assert.equal(parseOutreachStatusFilter("unknown"), "all");

  assert.equal(matchesOutreachContactStatus("queued", "queued"), true);
  assert.equal(matchesOutreachContactStatus("success", "sent"), true);
  assert.equal(matchesOutreachContactStatus("error", "failed"), true);
  assert.equal(matchesOutreachContactStatus("queued", "sent"), false);

  assert.deepEqual(
    filterOutreachContacts(SAMPLE_CONTACTS, "", "queued").map((c) => c.id),
    [SAMPLE_CONTACTS[0]!.id, SAMPLE_CONTACTS[1]!.id],
  );
  assert.deepEqual(
    filterOutreachContacts(SAMPLE_CONTACTS, "", "sent").map((c) => c.id),
    [SAMPLE_CONTACTS[2]!.id],
  );
  assert.deepEqual(
    filterOutreachContacts(SAMPLE_CONTACTS, "", "failed").map((c) => c.id),
    [SAMPLE_CONTACTS[3]!.id],
  );
  assert.deepEqual(
    filterOutreachContacts(SAMPLE_CONTACTS, "905 123", "queued").map((c) => c.id),
    [SAMPLE_CONTACTS[1]!.id],
  );
  assert.deepEqual(filterOutreachContacts(SAMPLE_CONTACTS, "905 123", "sent"), []);
});
