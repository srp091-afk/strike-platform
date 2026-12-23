import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildAudienceCsv,
  buildInternalImportPlan,
  deduplicateChatItems,
  deduplicateCrmItems,
  extractChatContactFields,
  extractContactKeysFromLogRow,
  matchesAddressKeywords,
} from "@/lib/outreach-audience-core";

test("extractChatContactFields parses WhatsApp JIDs, skips groups, and avoids email confusion", () => {
  const wa = extractChatContactFields({
    contactHandle: "",
    externalChatId: "421901234567@s.whatsapp.net",
    provider: "whatsapp",
  });
  assert.equal(wa.isGroup, false);
  assert.equal(wa.phone, "+421901234567");
  assert.equal(wa.email, "");

  const waCus = extractChatContactFields({
    contactHandle: "421 901 234 567@c.us",
    externalChatId: "",
    provider: "whatsapp",
  });
  assert.equal(waCus.isGroup, false);
  assert.equal(waCus.phone, "+421901234567");
  assert.equal(waCus.email, "");

  const waLid = extractChatContactFields({
    contactHandle: "",
    externalChatId: "12345678901234@lid",
    provider: "whatsapp",
  });
  assert.equal(waLid.isGroup, false);
  assert.equal(waLid.email, "");

  const waGroup = extractChatContactFields({
    contactHandle: "",
    externalChatId: "120363042123456@g.us",
    provider: "whatsapp",
  });
  assert.equal(waGroup.isGroup, true);

  const broadcast = extractChatContactFields({
    contactHandle: "",
    externalChatId: "status@broadcast",
    provider: "whatsapp",
  });
  assert.equal(broadcast.isGroup, true);

  const tg = extractChatContactFields({
    contactHandle: "@ivan_petrov",
    externalChatId: "99887766",
    provider: "telegram",
  });
  assert.equal(tg.isGroup, false);
  assert.equal(tg.email, "");
  assert.equal(tg.handle, "@ivan_petrov");

  const email = extractChatContactFields({
    contactHandle: "Client@Example.COM",
    externalChatId: "thread-1",
    provider: "email",
  });
  assert.equal(email.isGroup, false);
  assert.equal(email.email, "client@example.com");
  assert.equal(email.phone, "");
});

test("matchesAddressKeywords handles diacritics, casing, and multiple comma-separated keywords", () => {
  assert.equal(matchesAddressKeywords("Košice, Slovakia", "kosice"), true);
  assert.equal(matchesAddressKeywords("Žilina 010 01", "bratislava, zilina"), true);
  assert.equal(matchesAddressKeywords("Bratislava", "kosice, presov"), false);
  assert.equal(matchesAddressKeywords("Bratislava", "  ,  "), true);
  assert.equal(matchesAddressKeywords("", "bratislava"), false);
  assert.equal(matchesAddressKeywords("Praha 1", "PRAHA; brno"), true);
});

test("extractContactKeysFromLogRow extracts normalized phone, email, and WA JID keys", () => {
  const keys = extractContactKeysFromLogRow(
    {
      Телефон: "+421 (901) 234-567",
      Почта: "User@Test.sk",
      Комментарий: "some note",
    },
    "Телефон",
  );
  assert.ok(keys.includes("phone:421901234567"));
  assert.ok(keys.includes("email:user@test.sk"));

  const jidKeys = extractContactKeysFromLogRow(
    { contact: "421901234567@s.whatsapp.net" },
    "contact",
  );
  assert.deepEqual(jidKeys, ["phone:421901234567"]);
});

test("deduplicateChatItems and deduplicateCrmItems keep first (freshest) entry per normalized key", () => {
  const chats = deduplicateChatItems([
    { conversationId: "c1", phone: "+421 901 234 567", email: "", handle: "" },
    { conversationId: "c2", phone: "421901234567", email: "", handle: "" },
    { conversationId: "c3", phone: "", email: "a@b.sk", handle: "" },
  ]);
  assert.deepEqual(
    chats.map((c) => c.conversationId),
    ["c1", "c3"],
  );

  const deals = deduplicateCrmItems([
    { dealId: "d-new", contactId: "k1", phone: "+421901000111", email: "lead@site.sk" },
    { dealId: "d-old-phone", contactId: "k2", phone: "421 901 000 111", email: "" },
    { dealId: "d-old-email", contactId: "k3", phone: "", email: "LEAD@SITE.SK" },
    { dealId: "d-unique", contactId: "k4", phone: "+421902222333", email: "" },
  ]);
  assert.deepEqual(
    deals.map((d) => d.dealId),
    ["d-new", "d-unique"],
  );
});

test("buildInternalImportPlan handles replace, append dedup, email-only, mixed, and maxRows cap", () => {
  // Replace mode with phone contacts
  const phonePlan = buildInternalImportPlan({
    mode: "replace",
    sourceType: "chats",
    contacts: [
      { name: "Anna", phone: "+421901111222", contextNote: "inbound" },
      { name: "Anna Dup", phone: "421 901 111 222", contextNote: "dup" },
    ],
    existingColumns: [],
    existingContactColumn: null,
    existingNameColumn: null,
    existingWebsiteColumn: null,
    existingSocialColumn: null,
    existingCount: 0,
  });
  assert.equal(phonePlan.contactColumn, "Телефон");
  assert.equal(phonePlan.websiteColumn, null);
  assert.equal(phonePlan.nameColumn, "Имя");
  assert.equal(phonePlan.rows.length, 1);
  assert.equal(phonePlan.skippedDuplicates, 1);

  // Email-only replace mode
  const emailPlan = buildInternalImportPlan({
    mode: "replace",
    sourceType: "crm",
    contacts: [{ name: "Marek", email: "MAREK@TEST.SK", contextNote: "deal" }],
    existingColumns: [],
    existingContactColumn: null,
    existingNameColumn: null,
    existingWebsiteColumn: null,
    existingSocialColumn: null,
    existingCount: 0,
  });
  assert.equal(emailPlan.contactColumn, "Email");
  assert.equal(emailPlan.rows[0]?.Email, "marek@test.sk");
  assert.equal(emailPlan.websiteColumn, null);

  // Mixed phone-only and email-only
  const mixedPlan = buildInternalImportPlan({
    mode: "replace",
    sourceType: "crm",
    contacts: [
      { name: "A", phone: "+421901111222" },
      { name: "B", email: "b@test.sk" },
    ],
    existingColumns: [],
    existingContactColumn: null,
    existingNameColumn: null,
    existingWebsiteColumn: null,
    existingSocialColumn: null,
    existingCount: 0,
  });
  assert.equal(mixedPlan.contactColumn, "Контакт");
  assert.equal(mixedPlan.rows[0]?.Контакт, "+421901111222");
  assert.equal(mixedPlan.rows[1]?.Контакт, "b@test.sk");

  // Append mode deduplicates against existing keys and enforces maxRows
  const appendPlan = buildInternalImportPlan({
    mode: "append",
    sourceType: "crm",
    contacts: [
      { name: "Existing", phone: "+421901111222" },
      { name: "New 1", phone: "+421902222333" },
      { name: "New 2", phone: "+421903333444" },
    ],
    existingColumns: ["Phone", "Name"],
    existingContactColumn: "Phone",
    existingNameColumn: "Name",
    existingWebsiteColumn: null,
    existingSocialColumn: null,
    existingCount: 4,
    existingKeys: new Set(["phone:421901111222"]),
    maxRows: 5,
  });
  assert.equal(appendPlan.contactColumn, "Phone");
  assert.equal(appendPlan.nameColumn, "Name");
  assert.equal(appendPlan.rows.length, 1);
  assert.equal(appendPlan.rows[0]?.Phone, "+421902222333");
  assert.equal(appendPlan.skippedDuplicates, 1);
  assert.equal(appendPlan.skippedLimit, 1);
});

test("buildAudienceCsv emits UTF-8 BOM, escapes quotes/commas/newlines, and guards formula injection", () => {
  const csv = buildAudienceCsv(
    ["Имя", "Телефон", "Заметка"],
    [
      ["Anna, \"A\"", "+421901111222", "line1\nline2"],
      ["=SUM(A1:A2)", "@evil", "-test"],
    ],
  );
  assert.equal(csv.startsWith("\uFEFF"), true);
  assert.equal(
    csv,
    [
      '\uFEFF"Имя","Телефон","Заметка"',
      '"Anna, ""A""","\'+421901111222","line1\nline2"',
      '"\'=SUM(A1:A2)","\'@evil","\'-test"',
    ].join("\r\n"),
  );
});
