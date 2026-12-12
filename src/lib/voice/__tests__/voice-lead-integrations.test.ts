import assert from "node:assert/strict";

import {
  buildVoiceSheetsAppsScript,
  DEFAULT_VOICE_EMAIL_SUBJECT,
  DEFAULT_VOICE_EMAIL_TEMPLATE,
  DEFAULT_VOICE_EXISTING_SHEET_NAME,
  DEFAULT_VOICE_NEW_SHEET_NAME,
  DEFAULT_VOICE_TELEGRAM_TEMPLATE,
  isVoiceTelegramEnabled,
  MAX_EMAIL_RECIPIENTS,
  normalizeGoogleAppsScriptUrl,
  normalizeVoiceSheetName,
  normalizeVoiceSheetsMode,
  parseEmailRecipients,
  renderVoiceLeadEmail,
  renderVoiceTelegramMessage,
  resolveVoiceEmailRecipients,
} from "@/lib/voice/lead-integrations";
import { readVoiceConfig, voiceConfigInputSchema } from "@/lib/voice/types";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Email recipient parsing up to 10 recipients + legacy single notify_email fallback
  {
    const eleven = Array.from({ length: 12 }, (_, idx) => `User${idx + 1}@example.com`).join(", ");
    const parsed = parseEmailRecipients(`${eleven}; duplicate@example.com, DUPLICATE@example.com, bad-email`);
    assert.equal(parsed.valid.length, MAX_EMAIL_RECIPIENTS);
    assert.equal(parsed.truncated, true);
    assert.deepEqual(parsed.invalid, ["bad-email"]);

    const newlineParsed = parseEmailRecipients("one@site.ru\ntwo@site.ru; three@site.ru");
    assert.deepEqual(newlineParsed.valid, ["one@site.ru", "two@site.ru", "three@site.ru"]);

    assert.equal(resolveVoiceEmailRecipients("", "legacy@company.ru"), "legacy@company.ru");
    assert.equal(
      resolveVoiceEmailRecipients("a@company.ru, b@company.ru", "legacy@company.ru"),
      "a@company.ru, b@company.ru",
    );
    pass("parseEmailRecipients enforces 10-address cap, dedup, and legacy fallback");
  }

  // 2. Google Apps Script URL validation (SSRF protection)
  {
    const valid = "https://script.google.com/macros/s/AKfycbxTest123456/exec";
    assert.equal(normalizeGoogleAppsScriptUrl(`  ${valid}  `), valid);
    assert.equal(normalizeGoogleAppsScriptUrl("http://script.google.com/macros/s/abc/exec"), null);
    assert.equal(normalizeGoogleAppsScriptUrl("https://evil.com/macros/s/abc/exec"), null);
    assert.equal(normalizeGoogleAppsScriptUrl("https://127.0.0.1/macros/s/abc/exec"), null);
    assert.equal(normalizeGoogleAppsScriptUrl("https://script.google.com/macros/s/abc/dev"), null);
    pass("normalizeGoogleAppsScriptUrl allows only HTTPS script.google.com .../exec URLs");
  }

  // 3. Google Apps Script generation for both new_sheet and existing_table modes
  {
    const newSheetScript = buildVoiceSheetsAppsScript({ mode: "new_sheet", sheetName: 'Лиды "STRIKE"' });
    assert.ok(newSheetScript.includes('var SHEET_NAME = "Лиды \\"STRIKE\\"";'));
    assert.ok(newSheetScript.includes("ss.insertSheet(SHEET_NAME)"));
    assert.ok(newSheetScript.includes("['Дата', 'Агент', 'Имя', 'Телефон', 'Email', 'Резюме диалога', 'Транскрипт', 'Источник']"));

    const existingScript = buildVoiceSheetsAppsScript({ mode: "existing_table", sheetName: "Лист1" });
    assert.ok(existingScript.includes('var SHEET_NAME = "Лист1";'));
    assert.ok(existingScript.includes("mapHeaderToValue"));
    assert.ok(existingScript.includes("data.summary"));
    assert.ok(existingScript.includes("data.transcript"));
    assert.equal(normalizeVoiceSheetsMode("existing_table"), "existing_table");
    assert.equal(normalizeVoiceSheetsMode("existing_sheet"), "existing_table");
    assert.equal(normalizeVoiceSheetsMode("unknown"), "new_sheet");
    assert.equal(normalizeVoiceSheetName("", "new_sheet"), DEFAULT_VOICE_NEW_SHEET_NAME);
    assert.equal(normalizeVoiceSheetName("", "existing_table"), DEFAULT_VOICE_EXISTING_SHEET_NAME);
    pass("buildVoiceSheetsAppsScript generates safe scripts for new_sheet and existing_table modes");
  }

  // 4. Telegram & Email template rendering with escaping, empty-var omission, and fallback
  {
    const lead = {
      agentId: "agent-42",
      agentName: "Ассистент Автосалона <Pro>",
      name: "Мария & Co",
      phone: "+7 999 000-11-22",
      email: "maria@example.com",
      summary: "Подбор кроссовера до 3 млн",
      transcript: "Клиент: Ищу кроссовер\nАгент: Подберу варианты",
      date: "12.12.2026, 08:20",
      source: "https://auto.example.com",
      test: true,
    };

    const tg = renderVoiceTelegramMessage("", lead);
    assert.ok(tg.includes("<i>Тестовое уведомление голосового агента STRIKE.</i>"));
    assert.ok(tg.includes("Ассистент Автосалона &lt;Pro&gt;"));
    assert.ok(tg.includes("Мария &amp; Co"));
    assert.ok(tg.includes("+7 999 000-11-22"));
    assert.ok(tg.includes("Подбор кроссовера до 3 млн"));

    const emptyTranscriptTg = renderVoiceTelegramMessage(DEFAULT_VOICE_TELEGRAM_TEMPLATE, {
      ...lead,
      transcript: "",
      test: false,
    });
    assert.equal(emptyTranscriptTg.includes("Транскрипт:"), false);

    const renderedEmail = renderVoiceLeadEmail({
      subject: DEFAULT_VOICE_EMAIL_SUBJECT,
      template: DEFAULT_VOICE_EMAIL_TEMPLATE,
      lead,
    });
    assert.equal(renderedEmail.subject, "[Тест] Новый лид — Ассистент Автосалона <Pro>");
    assert.equal(renderedEmail.replyTo, "maria@example.com");
    assert.ok(renderedEmail.html.includes("Ассистент Автосалона &lt;Pro&gt;"));
    assert.ok(renderedEmail.html.includes("Мария &amp; Co"));
    assert.ok(renderedEmail.html.includes("Открыть заявку в CRM"));
    pass("renderVoiceTelegramMessage and renderVoiceLeadEmail substitute, escape HTML, and omit empty vars");
  }

  // 5. VoiceAgentConfig backwards compatibility & Zod validation for lead integrations
  {
    const legacy = readVoiceConfig({});
    assert.equal(legacy.telegram_enabled, null);
    assert.equal(legacy.telegram_template, "");
    assert.equal(legacy.email_recipients, "");
    assert.equal(legacy.email_subject, "");
    assert.equal(legacy.email_template, "");
    assert.equal(legacy.sheets_enabled, false);
    assert.equal(legacy.sheets_mode, "new_sheet");
    assert.equal(legacy.sheets_sheet_name, DEFAULT_VOICE_NEW_SHEET_NAME);
    assert.equal(legacy.sheets_webhook_url, "");

    assert.equal(isVoiceTelegramEnabled(legacy, "-1001234567890"), true);
    assert.equal(isVoiceTelegramEnabled(legacy, ""), false);
    assert.equal(isVoiceTelegramEnabled({ ...legacy, notify_on_lead: false }, "-1001234567890"), false);
    assert.equal(isVoiceTelegramEnabled({ telegram_enabled: false, notify_on_lead: true }, "-1001234567890"), false);
    assert.equal(isVoiceTelegramEnabled({ telegram_enabled: true, notify_on_lead: false }, "-1001234567890"), true);

    assert.equal(
      voiceConfigInputSchema.safeParse({
        telegram_enabled: true,
        telegram_template: "Лид: {name}",
        email_recipients: "a@b.ru, c@d.ru",
        email_subject: "Лид {agent}",
        email_template: "{summary}",
        sheets_enabled: true,
        sheets_mode: "existing_table",
        sheets_sheet_name: "Лист1",
        sheets_webhook_url: "https://script.google.com/macros/s/123/exec",
      }).success,
      true,
    );
    assert.equal(voiceConfigInputSchema.safeParse({ sheets_mode: "invalid_mode" }).success, false);
    pass("readVoiceConfig and voiceConfigInputSchema preserve backwards compatibility for lead integrations");
  }

  console.log(`\nALL ${passed} VOICE LEAD INTEGRATION TESTS PASSED`);
}

runTests();
