import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applySavedSnapshotToCampaign,
  getOutreachSettingsSnapshot,
  isOutreachSettingsDirty,
  toCampaignSettingsPayload,
  validateForceActivateCampaignEdit,
  type OutreachSettingsSnapshot,
} from "@/lib/outreach-settings-dirty";
import type { OutreachCampaign } from "@/lib/outreach-types";

function makeCampaign(overrides: Partial<OutreachCampaign> = {}): OutreachCampaign {
  return {
    id: "camp-1",
    name: "Повторное касание",
    agent_id: "agent-1",
    channel_type: "whatsapp",
    outreach_prompt: "Сделай короткий оффер",
    min_delay_minutes: 3,
    max_delay_minutes: 8,
    daily_limit: 50,
    status: "paused",
    source_columns: ["Телефон", "Имя", "Сайт", "Соцсети"],
    contact_column: "Телефон",
    website_column: "Сайт",
    name_column: "Имя",
    social_column: "Соцсети",
    message_type: "ai",
    fixed_message: "Привет, {{Имя}}!",
    exact_text_variants: ["Привет, {{Имя}}!"],
    fallback_message: "Здравствуйте!",
    language: "Русский",
    delay_mode: "random",
    fixed_delay_minutes: 5,
    webhook_url: "https://hook.eu1.make.com/test",
    work_time_start: "09:00",
    work_time_end: "18:00",
    timezone: "Europe/Bratislava",
    timezone_is_default: false,
    queue_generation: 2,
    order_index: 0,
    google_sheets_config: {
      enabled: false,
      spreadsheet_url: "",
      spreadsheet_id: "",
      sheet_name: "",
      columns: { phone: "", date: null, status: null, sender: null, comment: null },
      values: {
        date_format: "DD.MM.YY",
        status_sent: "",
        status_error: "",
        sender_label: "",
        write_error_to_comment: true,
      },
      rules: {
        strict_sender_match: true,
        overwrite_existing_date: false,
        overwrite_existing_status: false,
      },
      last_sync_at: null,
      last_sync_error: null,
    },
    force_activate_agent: false,
    created_at: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

test("isOutreachSettingsDirty is false on initial snapshot", () => {
  const campaign = makeCampaign();
  const saved = getOutreachSettingsSnapshot(campaign, "Europe/Bratislava");
  const current = getOutreachSettingsSnapshot(campaign, "Europe/Bratislava");
  assert.equal(isOutreachSettingsDirty(current, saved), false);
});

test("toggling force_activate_agent flips isDirty to true and toggling back returns false", () => {
  const campaign = makeCampaign({ force_activate_agent: false });
  const saved = getOutreachSettingsSnapshot(campaign);

  const toggledOn: OutreachSettingsSnapshot = { ...saved, force_activate_agent: true };
  assert.equal(isOutreachSettingsDirty(toggledOn, saved), true);

  const toggledBack: OutreachSettingsSnapshot = { ...toggledOn, force_activate_agent: false };
  assert.equal(isOutreachSettingsDirty(toggledBack, saved), false);
});

test("changing any field across blocks 1-5 marks settings dirty", () => {
  const saved = getOutreachSettingsSnapshot(makeCampaign());

  const mutations: Array<Partial<OutreachSettingsSnapshot>> = [
    { name: "Новое название" },
    { contact_column: "Имя" },
    { website_column: "" },
    { name_column: "" },
    { social_column: "" },
    { agent_id: "agent-2" },
    { channel_type: "telegram" },
    { force_activate_agent: true },
    { message_type: "fixed" },
    { outreach_prompt: "Новый промпт" },
    { fixed_message: "Новый текст" },
    { exact_text_variants: ["Вариант 1", "Вариант 2"] },
    { fallback_message: "Новый fallback" },
    { language: "Английский" },
    { delay_mode: "fixed" },
    { min_delay_minutes: "4" },
    { max_delay_minutes: "10" },
    { fixed_delay_minutes: "7" },
    { daily_limit: "100" },
    { webhook_url: "https://hook.eu1.make.com/other" },
    { work_time_start: "10:00" },
    { work_time_end: "19:00" },
    { timezone: "Europe/Moscow" },
  ];

  for (const patch of mutations) {
    assert.equal(
      isOutreachSettingsDirty({ ...saved, ...patch }, saved),
      true,
      `Expected mutation ${JSON.stringify(patch)} to mark settings dirty`,
    );
  }
});

test("numeric and webhook whitespace differences do not produce false dirty state", () => {
  const saved = getOutreachSettingsSnapshot(makeCampaign());
  assert.equal(
    isOutreachSettingsDirty(
      {
        ...saved,
        min_delay_minutes: " 3 ",
        max_delay_minutes: "8 ",
        fixed_delay_minutes: " 5",
        daily_limit: " 50 ",
        webhook_url: " https://hook.eu1.make.com/test ",
      },
      saved,
    ),
    false,
  );
});

test("Google Sheets config (block 6) is excluded from snapshot, dirty check, and save payload", () => {
  const baseCampaign = makeCampaign();
  const changedSheetsCampaign = makeCampaign({
    google_sheets_config: {
      ...baseCampaign.google_sheets_config!,
      enabled: true,
      spreadsheet_url: "https://docs.google.com/spreadsheets/d/xyz",
      spreadsheet_id: "xyz",
      sheet_name: "Лиды",
    },
  });

  const baseSnapshot = getOutreachSettingsSnapshot(baseCampaign);
  const changedSnapshot = getOutreachSettingsSnapshot(changedSheetsCampaign);
  assert.equal(isOutreachSettingsDirty(changedSnapshot, baseSnapshot), false);

  const payload = toCampaignSettingsPayload(changedSnapshot);
  assert.equal("google_sheets_config" in payload, false);
  assert.equal(payload.force_activate_agent, false);
});

test("applySavedSnapshotToCampaign updates name and force_activate_agent synchronously", () => {
  const campaign = makeCampaign({ name: "Старое имя", force_activate_agent: false });
  const nextSnapshot: OutreachSettingsSnapshot = {
    ...getOutreachSettingsSnapshot(campaign),
    name: "  Обновлённая кампания  ",
    force_activate_agent: true,
    daily_limit: "75",
    exact_text_variants: ["  Первый вариант  ", "", "Второй\nвариант"],
  };
  const updated = applySavedSnapshotToCampaign(campaign, nextSnapshot);
  assert.equal(updated.name, "Обновлённая кампания");
  assert.equal(updated.force_activate_agent, true);
  assert.equal(updated.daily_limit, 75);
  assert.equal(updated.timezone_is_default, false);
  assert.deepEqual(updated.exact_text_variants, ["Первый вариант", "Второй\nвариант"]);
  assert.equal(updated.fixed_message, "Первый вариант");

  const payload = toCampaignSettingsPayload(nextSnapshot);
  assert.deepEqual(payload.exact_text_variants, ["Первый вариант", "Второй\nвариант"]);
  assert.equal(payload.fixed_message, "Первый вариант");
});

test("validateForceActivateCampaignEdit rejects active campaigns with 409 and allows editable statuses", () => {
  const activeResult = validateForceActivateCampaignEdit("active");
  assert.equal(activeResult.ok, false);
  if (!activeResult.ok) {
    assert.equal(activeResult.status, 409);
    assert.ok(activeResult.error.length > 0);
  }

  for (const status of ["draft", "paused", "completed"] as const) {
    assert.deepEqual(validateForceActivateCampaignEdit(status), { ok: true });
  }
});
