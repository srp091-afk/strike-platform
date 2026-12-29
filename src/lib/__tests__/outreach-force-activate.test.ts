import assert from "node:assert/strict";
import { test } from "node:test";

import { handoffPauseUntil, isBotPauseActive } from "@/lib/agent-models";
import { detectBotLoop } from "@/lib/agents/anti-bot";
import {
  buildDuplicateCampaignPayload,
  buildOutreachContactCandidates,
  isConversationPausedForOutreach,
  matchesOutreachContact,
  reactivateConversationsForOutreach,
  resolveOutreachConversationReactivation,
  type ConversationPauseSnapshot,
} from "@/lib/outreach-reactivation";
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
    status: "active",
    source_columns: ["Телефон", "Имя"],
    contact_column: "Телефон",
    website_column: null,
    name_column: "Имя",
    social_column: null,
    message_type: "fixed",
    fixed_message: "Привет, {{Имя}}!",
    exact_text_variants: ["Привет, {{Имя}}!"],
    fallback_message: "",
    language: "Русский",
    delay_mode: "random",
    fixed_delay_minutes: 5,
    webhook_url: null,
    work_time_start: "09:00",
    work_time_end: "18:00",
    timezone: "Europe/Bratislava",
    timezone_is_default: false,
    queue_generation: 3,
    order_index: 1,
    google_sheets_config: {
      enabled: true,
      spreadsheet_url: "https://docs.google.com/spreadsheets/d/abc",
      spreadsheet_id: "abc",
      sheet_name: "Лист1",
      columns: { phone: "A", date: "B", status: "C", sender: null, comment: null },
      values: {
        date_format: "DD.MM.YY",
        status_sent: "Sent",
        status_error: "Error",
        sender_label: "WA",
        write_error_to_comment: true,
      },
      rules: {
        strict_sender_match: true,
        overwrite_existing_date: false,
        overwrite_existing_status: false,
      },
      last_sync_at: "2026-12-01T10:00:00.000Z",
      last_sync_error: "timeout",
    },
    force_activate_agent: false,
    created_at: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

test("force_activate_agent = false never reactivates paused or stopped conversations", () => {
  const now = Date.parse("2026-12-26T12:00:00.000Z");
  const states: ConversationPauseSnapshot[] = [
    { is_bot_active: false, bot_paused_until: handoffPauseUntil("forever", now), bot_paused_reason: null },
    { is_bot_active: true, bot_paused_until: handoffPauseUntil("24_hours", now), bot_paused_reason: null },
    { is_bot_active: false, bot_paused_until: null, bot_paused_reason: null },
    { is_bot_active: false, bot_paused_until: handoffPauseUntil("forever", now), bot_paused_reason: "bot_detected" },
  ];

  for (const conversation of states) {
    assert.equal(isConversationPausedForOutreach(conversation, now), true);
    const decision = resolveOutreachConversationReactivation({
      forceActivateAgent: false,
      conversation,
      now,
    });
    assert.equal(decision.shouldReactivate, false);
    assert.equal(decision.wasPaused, true);
    assert.equal(decision.patch, null);
  }
});

test("force_activate_agent = true reactivates paused/stopped conversations and skips active ones", () => {
  const now = Date.parse("2026-12-26T12:00:00.000Z");
  const expectedResumedAt = new Date(now).toISOString();

  const pausedByHandoff = resolveOutreachConversationReactivation({
    forceActivateAgent: true,
    conversation: {
      is_bot_active: false,
      bot_paused_until: handoffPauseUntil("forever", now),
      bot_paused_reason: null,
      bot_resumed_at: null,
    },
    now,
  });
  assert.equal(pausedByHandoff.shouldReactivate, true);
  assert.deepEqual(pausedByHandoff.patch, {
    is_bot_active: true,
    bot_paused_until: null,
    bot_paused_reason: null,
    bot_resumed_at: expectedResumedAt,
  });

  const pausedByAntiBot = resolveOutreachConversationReactivation({
    forceActivateAgent: true,
    conversation: {
      is_bot_active: false,
      bot_paused_until: handoffPauseUntil("forever", now),
      bot_paused_reason: "bot_detected",
      bot_resumed_at: "2026-12-20T00:00:00.000Z",
    },
    now,
  });
  assert.equal(pausedByAntiBot.shouldReactivate, true);
  assert.deepEqual(pausedByAntiBot.patch, {
    is_bot_active: true,
    bot_paused_until: null,
    bot_paused_reason: null,
    bot_resumed_at: expectedResumedAt,
  });

  const alreadyActive = resolveOutreachConversationReactivation({
    forceActivateAgent: true,
    conversation: {
      is_bot_active: true,
      bot_paused_until: null,
      bot_paused_reason: null,
      bot_resumed_at: null,
    },
    now,
  });
  assert.equal(alreadyActive.shouldReactivate, false);
  assert.equal(alreadyActive.wasPaused, false);
  assert.equal(alreadyActive.patch, null);
});

test("after reactivation, agent works normally and can be paused again by handoff or anti-bot", () => {
  const reactivateAt = Date.parse("2026-12-26T12:00:00.000Z");
  const initialPaused: ConversationPauseSnapshot = {
    is_bot_active: false,
    bot_paused_until: handoffPauseUntil("forever", reactivateAt - 60_000),
    bot_paused_reason: "bot_detected",
    bot_resumed_at: null,
  };

  // 1. Reactivate on outreach send
  const reactivated = resolveOutreachConversationReactivation({
    forceActivateAgent: true,
    conversation: initialPaused,
    now: reactivateAt,
  });
  assert.equal(reactivated.shouldReactivate, true);
  assert.ok(reactivated.patch);

  const liveState: ConversationPauseSnapshot = { ...reactivated.patch };
  assert.equal(isBotPauseActive(liveState.bot_paused_until, reactivateAt + 1000), false);
  assert.equal(isConversationPausedForOutreach(liveState, reactivateAt + 1000), false);

  // 2. Old pre-reactivation bot loop messages do NOT re-trigger anti-bot immediately
  const antiBotSettings = {
    antiBotEnabled: true,
    antiBotMaxFastReplies: 2,
    antiBotWindowMinutes: 5,
    antiBotMaxReplySeconds: 15,
  };
  const preLoopCheck = detectBotLoop({
    settings: antiBotSettings,
    resumedAt: liveState.bot_resumed_at,
    now: reactivateAt + 10_000,
    messages: [
      { role: "assistant", content: "Здравствуйте, чем могу помочь вам сегодня?", createdAt: new Date(reactivateAt - 50_000) },
      { role: "user", content: "Автоответ: спасибо за обращение, мы скоро ответим", createdAt: new Date(reactivateAt - 45_000) },
      { role: "assistant", content: "Уточните, пожалуйста, какой вопрос вас интересует?", createdAt: new Date(reactivateAt - 40_000) },
      { role: "user", content: "Автоответ: спасибо за обращение, мы скоро ответим", createdAt: new Date(reactivateAt - 35_000) },
    ],
  });
  assert.equal(preLoopCheck.triggered, false);

  // 3. Normal handoff / manager notification after reply pauses the conversation again
  const handoffAgain: ConversationPauseSnapshot = {
    ...liveState,
    is_bot_active: false,
    bot_paused_until: handoffPauseUntil("forever", reactivateAt + 60_000),
    bot_paused_reason: null,
  };
  assert.equal(isBotPauseActive(handoffAgain.bot_paused_until, reactivateAt + 120_000), true);
  assert.equal(isConversationPausedForOutreach(handoffAgain, reactivateAt + 120_000), true);

  // 4. And a fresh post-reactivation bot loop also triggers anti-bot normally
  const postLoopCheck = detectBotLoop({
    settings: antiBotSettings,
    resumedAt: liveState.bot_resumed_at,
    now: reactivateAt + 60_000,
    messages: [
      { role: "assistant", content: "Здравствуйте! Актуально ли наше предложение сейчас?", createdAt: new Date(reactivateAt + 10_000) },
      { role: "user", content: "Автоответ: спасибо за обращение, мы скоро ответим", createdAt: new Date(reactivateAt + 15_000) },
      { role: "assistant", content: "Хорошо, напишите когда вам будет удобно пообщаться", createdAt: new Date(reactivateAt + 20_000) },
      { role: "user", content: "Автоответ: спасибо за обращение, мы скоро ответим", createdAt: new Date(reactivateAt + 25_000) },
    ],
  });
  assert.equal(postLoopCheck.triggered, true);
  assert.equal(postLoopCheck.reason, "bot_detected");
});

test("buildOutreachContactCandidates and matchesOutreachContact handle WhatsApp formats and ignore groups", () => {
  const evo = buildOutreachContactCandidates({
    channel: "whatsapp",
    rawContact: "+421 (905) 123-456",
    isEvolution: true,
  });
  assert.equal(evo.canonicalChatId, "421905123456@s.whatsapp.net");
  assert.ok(evo.candidates.includes("421905123456@s.whatsapp.net"));
  assert.ok(evo.candidates.includes("421905123456@c.us"));
  assert.ok(evo.candidates.includes("421905123456"));
  assert.ok(evo.candidates.includes("+421905123456"));

  const green = buildOutreachContactCandidates({
    channel: "whatsapp",
    rawContact: "421905123456@s.whatsapp.net",
    isEvolution: false,
  });
  assert.equal(green.canonicalChatId, "421905123456@c.us");

  assert.equal(
    matchesOutreachContact(
      { external_chat_id: "421905123456@s.whatsapp.net", contact_handle: null },
      { channel: "whatsapp", rawContact: "+421 905 123 456" },
    ),
    true,
  );
  assert.equal(
    matchesOutreachContact(
      { external_chat_id: "421905123456@c.us", contact_handle: null },
      { channel: "whatsapp", rawContact: "421905123456" },
    ),
    true,
  );
  assert.equal(
    matchesOutreachContact(
      { external_chat_id: "120363000000000000@g.us", contact_handle: "421905123456" },
      { channel: "whatsapp", rawContact: "421905123456" },
    ),
    false,
  );
  assert.equal(
    matchesOutreachContact(
      { external_chat_id: "status@broadcast", contact_handle: "421905123456" },
      { channel: "whatsapp", rawContact: "421905123456" },
    ),
    false,
  );
});

test("reactivateConversationsForOutreach updates only paused conversations when enabled", async () => {
  const now = Date.parse("2026-12-26T12:00:00.000Z");
  const disabledActivated: string[] = [];

  const disabledResult = await reactivateConversationsForOutreach({
    forceActivateAgent: false,
    conversations: [
      { id: "c-paused", is_bot_active: false, bot_paused_until: handoffPauseUntil("forever", now) },
    ],
    activateConversation: async (id) => {
      disabledActivated.push(id);
      return { ok: true };
    },
    now,
  });
  assert.deepEqual(disabledResult.reactivatedIds, []);
  assert.deepEqual(disabledActivated, []);

  const enabledActivated: string[] = [];
  const enabledResult = await reactivateConversationsForOutreach({
    forceActivateAgent: true,
    conversations: [
      { id: "c-active", is_bot_active: true, bot_paused_until: null, bot_paused_reason: null },
      { id: "c-paused", is_bot_active: false, bot_paused_until: handoffPauseUntil("forever", now) },
      { id: "c-antibot", is_bot_active: false, bot_paused_until: handoffPauseUntil("forever", now), bot_paused_reason: "bot_detected" },
    ],
    activateConversation: async (id) => {
      enabledActivated.push(id);
      return { ok: true };
    },
    now,
  });
  assert.deepEqual(enabledResult.reactivatedIds, ["c-paused", "c-antibot"]);
  assert.deepEqual(enabledResult.errors, []);
  assert.deepEqual(enabledActivated, ["c-paused", "c-antibot"]);
});

test("buildDuplicateCampaignPayload carries force_activate_agent and resets runtime fields", () => {
  const enabledCopy = buildDuplicateCampaignPayload({
    userId: "user-1",
    name: "Повторное касание (Копия)",
    source: makeCampaign({
      force_activate_agent: true,
      exact_text_variants: ["Привет, {{Имя}}!", "Добрый день, {{Имя}}!"],
    }),
  });
  assert.equal(enabledCopy.force_activate_agent, true);
  assert.deepEqual(enabledCopy.exact_text_variants, ["Привет, {{Имя}}!", "Добрый день, {{Имя}}!"]);
  assert.equal(enabledCopy.fixed_message, "Привет, {{Имя}}!");
  assert.equal(enabledCopy.status, "draft");
  assert.equal(enabledCopy.queue_generation, 0);
  assert.deepEqual(enabledCopy.source_columns, []);
  assert.equal(enabledCopy.contact_column, null);
  assert.equal((enabledCopy.google_sheets_config as { last_sync_at: string | null }).last_sync_at, null);
  assert.equal((enabledCopy.google_sheets_config as { last_sync_error: string | null }).last_sync_error, null);

  const disabledCopy = buildDuplicateCampaignPayload({
    userId: "user-1",
    name: "Повторное касание (Копия 2)",
    source: makeCampaign({ force_activate_agent: false, exact_text_variants: [] }),
  });
  assert.equal(disabledCopy.force_activate_agent, false);
  assert.deepEqual(disabledCopy.exact_text_variants, ["Привет, {{Имя}}!"]);
});
