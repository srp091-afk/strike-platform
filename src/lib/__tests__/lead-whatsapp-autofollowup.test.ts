import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_LEAD_WHATSAPP_TIMEZONE,
  buildStepsSnapshot,
  countEnabledFollowUps,
  normalizeLeadWhatsAppConfig,
  normalizePhoneDigits,
  pickLeadWhatsAppExactVariant,
  shouldSkipLegacyWhatsAppAutomation,
} from "@/lib/lead-whatsapp/config";
import { buildSampleLeadFromQuizSchema } from "@/lib/lead-whatsapp/preview";
import {
  computeNextRunAt,
  evaluateFollowUpStopReason,
  isNoWhatsAppProviderError,
  renderLeadWhatsAppTemplate,
} from "@/lib/lead-whatsapp/scheduler";

function localHourMinute(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const map: Record<string, number> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? 0,
    month: map.month ?? 0,
    day: map.day ?? 0,
    hour: map.hour === 24 ? 0 : (map.hour ?? 0),
    minute: map.minute ?? 0,
  };
}

test("normalizeLeadWhatsAppConfig applies safe defaults and validates limits", () => {
  const empty = normalizeLeadWhatsAppConfig(undefined);
  assert.equal(empty.enabled, false);
  assert.equal(empty.agentId, null);
  assert.equal(empty.channelId, null);
  assert.equal(empty.dedupeWindowHours, 24);
  assert.equal(empty.firstMessage.delaySeconds, 45);
  assert.equal(empty.firstMessage.scheduleMode, "always");
  assert.equal(empty.firstMessage.workStartHour, 9);
  assert.equal(empty.firstMessage.workEndHour, 21);
  assert.equal(empty.firstMessage.timezone, DEFAULT_LEAD_WHATSAPP_TIMEZONE);
  assert.equal(empty.firstMessage.mode, "ai");
  assert.deepEqual(empty.firstMessage.exactVariants, []);
  assert.deepEqual(empty.followUps, []);

  const configured = normalizeLeadWhatsAppConfig({
    enabled: true,
    agentId: "not-a-uuid",
    channelId: "11111111-1111-4111-8111-111111111111",
    dedupeWindowHours: 0,
    firstMessage: {
      delaySeconds: 9999,
      scheduleMode: "working_hours",
      workStartHour: 10,
      workEndHour: 20,
      timezone: "Invalid/Zone",
      mode: "exact",
      exactVariants: ["V1", "  ", "V2", "V3", "V4", "V5", "V6", "V7"],
    },
    followUps: [
      { enabled: true, delayMinutes: 120, mode: "exact", exactVariants: ["FU1-A", "FU1-B", "FU1-C", "FU1-D", "FU1-E", "FU1-F"] },
      { enabled: true, delayMinutes: 1440, mode: "ai", aiPrompt: "Gentle reminder" },
      { enabled: true, delayMinutes: 2880, mode: "ai", aiPrompt: "Should be dropped" },
    ],
  });

  assert.equal(configured.agentId, null);
  assert.equal(configured.channelId, "11111111-1111-4111-8111-111111111111");
  assert.equal(configured.dedupeWindowHours, 0);
  assert.equal(configured.firstMessage.delaySeconds, 600);
  assert.equal(configured.firstMessage.timezone, DEFAULT_LEAD_WHATSAPP_TIMEZONE);
  assert.deepEqual(configured.firstMessage.exactVariants, ["V1", "V2", "V3", "V4", "V5"]);
  assert.equal(configured.followUps.length, 2);
  assert.equal(configured.followUps[0]!.exactVariants.length, 5);
  assert.equal(countEnabledFollowUps(configured), 2);
  assert.equal(buildStepsSnapshot(configured).length, 3);
});

test("normalizeLeadWhatsAppConfig cascades follow-up #2 off when follow-up #1 is disabled", () => {
  const cfg = normalizeLeadWhatsAppConfig({
    enabled: true,
    followUps: [
      { enabled: false, delayMinutes: 120, mode: "ai" },
      { enabled: true, delayMinutes: 1440, mode: "ai" },
    ],
  });
  assert.equal(cfg.followUps[0]!.enabled, false);
  assert.equal(cfg.followUps[1]!.enabled, false);
  assert.equal(countEnabledFollowUps(cfg), 0);
  assert.equal(buildStepsSnapshot(cfg).length, 1);
});

test("computeNextRunAt handles step 0 in always vs working_hours mode", () => {
  // 2026-06-15 00:30 UTC = 02:30 CEST (Europe/Bratislava, UTC+2)
  const nightUtc = new Date("2026-06-15T00:30:00.000Z");

  const alwaysRun = computeNextRunAt({
    stepIndex: 0,
    baseTime: nightUtc,
    delaySeconds: 45,
    scheduleMode: "always",
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Bratislava",
  });
  assert.equal(alwaysRun.getTime(), nightUtc.getTime() + 45_000);

  const workHoursMorning = computeNextRunAt({
    stepIndex: 0,
    baseTime: nightUtc,
    delaySeconds: 45,
    scheduleMode: "working_hours",
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Bratislava",
    rng: () => 0, // +60s jitter -> 09:01
  });
  assert.deepEqual(localHourMinute(workHoursMorning, "Europe/Bratislava"), {
    year: 2026,
    month: 6,
    day: 15,
    hour: 9,
    minute: 1,
  });

  // 2026-06-15 20:15 UTC = 22:15 CEST -> next day 09:03 CEST (rng=1 -> +180s)
  const lateEveningUtc = new Date("2026-06-15T20:15:00.000Z");
  const shiftedNextDay = computeNextRunAt({
    stepIndex: 0,
    baseTime: lateEveningUtc,
    delaySeconds: 60,
    scheduleMode: "working_hours",
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Bratislava",
    rng: () => 1,
  });
  assert.deepEqual(localHourMinute(shiftedNextDay, "Europe/Bratislava"), {
    year: 2026,
    month: 6,
    day: 16,
    hour: 9,
    minute: 3,
  });

  // Daytime 12:00 UTC = 14:00 CEST stays unchanged
  const dayUtc = new Date("2026-06-15T12:00:00.000Z");
  const dayRun = computeNextRunAt({
    stepIndex: 0,
    baseTime: dayUtc,
    delaySeconds: 30,
    scheduleMode: "working_hours",
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Bratislava",
  });
  assert.equal(dayRun.getTime(), dayUtc.getTime() + 30_000);
});

test("computeNextRunAt ALWAYS protects follow-ups (steps 1 and 2) from nighttime sends", () => {
  // 2026-06-14 22:30 UTC = 2026-06-15 00:30 CEST; +120m => 02:30 CEST -> shifted to 09:02 CEST
  const base = new Date("2026-06-14T22:30:00.000Z");
  const fu1 = computeNextRunAt({
    stepIndex: 1,
    baseTime: base,
    delayMinutes: 120,
    scheduleMode: "always", // must still enforce daytime protection!
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Bratislava",
    rng: () => 0.5, // +120s jitter -> 09:02
  });
  assert.deepEqual(localHourMinute(fu1, "Europe/Bratislava"), {
    year: 2026,
    month: 6,
    day: 15,
    hour: 9,
    minute: 2,
  });

  // Daytime follow-up: 10:00 UTC (12:00 CEST) + 120m = 14:00 CEST -> unchanged
  const dayBase = new Date("2026-06-15T10:00:00.000Z");
  const fuDay = computeNextRunAt({
    stepIndex: 2,
    baseTime: dayBase,
    delayMinutes: 120,
    scheduleMode: "always",
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Bratislava",
  });
  assert.equal(fuDay.getTime(), dayBase.getTime() + 120 * 60_000);

  // Europe/Moscow (UTC+3): 2026-06-15 21:30 UTC = 2026-06-16 00:30 MSK + 120m => 02:30 MSK -> 09:01 MSK
  const mskBase = new Date("2026-06-15T21:30:00.000Z");
  const fuMsk = computeNextRunAt({
    stepIndex: 1,
    baseTime: mskBase,
    delayMinutes: 120,
    workStartHour: 9,
    workEndHour: 21,
    timezone: "Europe/Moscow",
    rng: () => 0,
  });
  assert.deepEqual(localHourMinute(fuMsk, "Europe/Moscow"), {
    year: 2026,
    month: 6,
    day: 16,
    hour: 9,
    minute: 1,
  });
});

test("evaluateFollowUpStopReason enforces strict priority order", () => {
  assert.equal(
    evaluateFollowUpStopReason({
      clientRepliedAfterEnrollment: true,
      managerSentMessageAfterEnrollment: true,
      dealIsClosed: true,
      automationDisabled: true,
    }),
    "stopped_replied",
  );
  assert.equal(
    evaluateFollowUpStopReason({
      clientRepliedAfterEnrollment: false,
      managerSentMessageAfterEnrollment: true,
      dealIsClosed: true,
      automationDisabled: true,
    }),
    "stopped_manager",
  );
  assert.equal(
    evaluateFollowUpStopReason({
      clientRepliedAfterEnrollment: false,
      managerSentMessageAfterEnrollment: false,
      dealIsClosed: true,
      automationDisabled: true,
    }),
    "stopped_deal_closed",
  );
  assert.equal(
    evaluateFollowUpStopReason({
      clientRepliedAfterEnrollment: false,
      managerSentMessageAfterEnrollment: false,
      dealIsClosed: false,
      automationDisabled: true,
    }),
    "stopped_manual",
  );
  assert.equal(
    evaluateFollowUpStopReason({
      clientRepliedAfterEnrollment: false,
      managerSentMessageAfterEnrollment: false,
      dealIsClosed: false,
      automationDisabled: false,
    }),
    null,
  );
});

test("renderLeadWhatsAppTemplate substitutes variables and polishes empty names", () => {
  const rendered = renderLeadWhatsAppTemplate(
    "Здравствуйте, {{Имя}}!\nСпасибо за заявку на сайте «{{Сайт}}».\nТелефон: {{Телефон}}, Email: {{Email}}\nВаши ответы:\n{{Ответы}}\nБюджет: {{Бюджет}}",
    {
      leadName: "Анна",
      phone: "+421 901 234 567",
      email: "anna@example.com",
      sourceTitle: "Солнечные панели",
      answers: [
        { question: "Тип объекта", answer: "Дом" },
        { question: "Бюджет", answer: "€15 000" },
      ],
    },
  );
  assert.equal(
    rendered,
    "Здравствуйте, Анна!\nСпасибо за заявку на сайте «Солнечные панели».\nТелефон: +421 901 234 567, Email: anna@example.com\nВаши ответы:\n- Тип объекта: Дом\n- Бюджет: €15 000\nБюджет: €15 000",
  );

  // Empty name: no "Здравствуйте, !" or "Привет !" or ", добрый день!"
  assert.equal(
    renderLeadWhatsAppTemplate("Здравствуйте, {{Имя}}! Получили заявку на {{Сайт}}.", {
      leadName: "",
      sourceTitle: "Квиз кухни",
    }),
    "Здравствуйте! Получили заявку на Квиз кухни.",
  );
  assert.equal(
    renderLeadWhatsAppTemplate("Привет {{Имя}}!", { leadName: "   ", sourceTitle: "Test" }),
    "Привет!",
  );
  assert.equal(
    renderLeadWhatsAppTemplate("{{Имя}}, добрый день! Как удобно связаться?", { leadName: null, sourceTitle: "Test" }),
    "Добрый день! Как удобно связаться?",
  );

  // Slovak aliases
  assert.equal(
    renderLeadWhatsAppTemplate("Dobrý deň, {{Meno}}! Web: {{Web}}.\n{{Odpovede}}", {
      leadName: "Peter",
      sourceTitle: "Solárne panely",
      answers: [{ question: "Strecha", answer: "Šikmá" }],
    }),
    "Dobrý deň, Peter! Web: Solárne panely.\n- Strecha: Šikmá",
  );
});

test("normalizePhoneDigits and isNoWhatsAppProviderError behave safely", () => {
  assert.equal(normalizePhoneDigits("+421 901 234 567"), "421901234567");
  assert.equal(normalizePhoneDigits("89991234567"), "79991234567");
  assert.equal(normalizePhoneDigits("abc"), null);
  assert.equal(isNoWhatsAppProviderError("Number is not registered on WhatsApp"), true);
  assert.equal(isNoWhatsAppProviderError('{"exists":false}'), true);
  assert.equal(isNoWhatsAppProviderError("Network timeout"), false);
});

test("buildSampleLeadFromQuizSchema builds realistic samples per language from quiz steps", () => {
  const baseSteps = [
    {
      id: "s1",
      order: 0,
      title: "Typ strechy?",
      subtitle: "",
      required: true,
      type: "single_choice" as const,
      options: [
        { id: "o1", label: "Šikmá strecha", description: "", imageUrl: "", nextStepId: null, priceImpact: 0 },
        { id: "o2", label: "Plochá strecha", description: "", imageUrl: "", nextStepId: null, priceImpact: 0 },
      ],
      sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 20 },
      placeholder: "",
      expertTip: "",
      helper: { enabled: false, mode: "inherit" as const, text: "", customVideoUrl: null, customVideoPosterUrl: null, aiAvatar: { avatarId: null, script: "", voiceStyle: "calm" as const, status: "idle" as const, videoUrl: null } },
    },
    {
      id: "s2",
      order: 1,
      title: "Spotreba elektriny",
      subtitle: "",
      required: true,
      type: "range_slider" as const,
      options: [],
      sliderConfig: { min: 100, max: 1000, step: 50, unit: "kWh", defaultValue: 450 },
      placeholder: "",
      expertTip: "",
      helper: { enabled: false, mode: "inherit" as const, text: "", customVideoUrl: null, customVideoPosterUrl: null, aiAvatar: { avatarId: null, script: "", voiceStyle: "calm" as const, status: "idle" as const, videoUrl: null } },
    },
    {
      id: "s3",
      order: 2,
      title: "Doplnky",
      subtitle: "",
      required: false,
      type: "multi_choice" as const,
      options: [
        { id: "m1", label: "Batéria", description: "", imageUrl: "", nextStepId: null, priceImpact: 0 },
        { id: "m2", label: "Wallbox", description: "", imageUrl: "", nextStepId: null, priceImpact: 0 },
        { id: "m3", label: "Servis", description: "", imageUrl: "", nextStepId: null, priceImpact: 0 },
      ],
      sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 20 },
      placeholder: "",
      expertTip: "",
      helper: { enabled: false, mode: "inherit" as const, text: "", customVideoUrl: null, customVideoPosterUrl: null, aiAvatar: { avatarId: null, script: "", voiceStyle: "calm" as const, status: "idle" as const, videoUrl: null } },
    },
    {
      id: "s4",
      order: 3,
      title: "Poznámka",
      subtitle: "",
      required: false,
      type: "text_input" as const,
      options: [],
      sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 20 },
      placeholder: "",
      expertTip: "",
      helper: { enabled: false, mode: "inherit" as const, text: "", customVideoUrl: null, customVideoPosterUrl: null, aiAvatar: { avatarId: null, script: "", voiceStyle: "calm" as const, status: "idle" as const, videoUrl: null } },
    },
  ];

  const skSample = buildSampleLeadFromQuizSchema({
    schema: { language: "sk", steps: baseSteps },
    siteTitle: "Solárne panely",
  });
  assert.equal(skSample.source, "quiz_schema");
  assert.equal(skSample.leadName, "Jozef");
  assert.equal(skSample.answers[0]?.answer, "Šikmá strecha");
  assert.equal(skSample.answers[1]?.answer, "450 kWh");
  assert.equal(skSample.answers[2]?.answer, "Batéria, Wallbox");
  assert.equal(skSample.answers[3]?.answer, "Detaily rád preberiem v chate");

  const ruSample = buildSampleLeadFromQuizSchema({
    schema: { language: "ru", steps: baseSteps },
    siteTitle: "Солнечные панели",
  });
  assert.equal(ruSample.leadName, "Алексей");

  const enSample = buildSampleLeadFromQuizSchema({
    schema: { language: "en", steps: baseSteps },
    siteTitle: "Solar Panels",
  });
  assert.equal(enSample.leadName, "Alex");
});

test("shouldSkipLegacyWhatsAppAutomation prevents duplicate sends when new automation is enabled", () => {
  assert.equal(shouldSkipLegacyWhatsAppAutomation({ enabled: true }), true);
  assert.equal(shouldSkipLegacyWhatsAppAutomation({ enabled: false }), false);
  assert.equal(shouldSkipLegacyWhatsAppAutomation(null), false);
  assert.equal(shouldSkipLegacyWhatsAppAutomation(undefined), false);
});

test("preserveDraftVariants keeps empty exact-text slots up to 5 during editing while buildStepsSnapshot drops them", () => {
  const draft = normalizeLeadWhatsAppConfig(
    {
      enabled: true,
      firstMessage: {
        mode: "exact",
        aiPrompt: "Keep trailing space ",
        exactVariants: ["Привет!", "", "   ", "Добрый день", "Здравствуйте", "Лишний 6-й"],
      },
      followUps: [
        {
          enabled: true,
          delayMinutes: 120,
          mode: "exact",
          exactVariants: ["FU1-1", ""],
        },
        {
          enabled: true,
          delayMinutes: 1440,
          mode: "exact",
          exactVariants: ["", "FU2-1", ""],
        },
      ],
    },
    { preserveDraftVariants: true },
  );

  // Draft editing preserves empty slots and trailing whitespace, capped at 5
  assert.deepEqual(draft.firstMessage.exactVariants, [
    "Привет!",
    "",
    "   ",
    "Добрый день",
    "Здравствуйте",
  ]);
  assert.equal(draft.firstMessage.aiPrompt, "Keep trailing space ");
  assert.deepEqual(draft.followUps[0]!.exactVariants, ["FU1-1", ""]);
  assert.deepEqual(draft.followUps[1]!.exactVariants, ["", "FU2-1", ""]);

  // Adding a second empty slot starting from [""] works and does not collapse
  const twoEmptySlots = normalizeLeadWhatsAppConfig(
    {
      enabled: true,
      firstMessage: { mode: "exact", exactVariants: ["", ""] },
    },
    { preserveDraftVariants: true },
  );
  assert.deepEqual(twoEmptySlots.firstMessage.exactVariants, ["", ""]);

  // Strict snapshot strips empty/whitespace slots while preserving all filled variants
  const snapshot = buildStepsSnapshot(draft);
  assert.equal(snapshot.length, 3);
  assert.deepEqual(snapshot[0]!.exactVariants, ["Привет!", "Добрый день", "Здравствуйте"]);
  assert.deepEqual(snapshot[1]!.exactVariants, ["FU1-1"]);
  assert.deepEqual(snapshot[2]!.exactVariants, ["FU2-1"]);
});

test("pickLeadWhatsAppExactVariant rotates across all non-empty variants and never picks empty slots", () => {
  const variantsWithGaps = ["", "Вариант A", "   ", "Вариант B", "Вариант C"];
  const pickedTexts = new Set<string>();
  const rngValues = [0, 0.25, 0.49, 0.5, 0.75, 0.99];
  for (const r of rngValues) {
    const picked = pickLeadWhatsAppExactVariant(variantsWithGaps, { rng: () => r });
    assert.ok(picked, "Expected a variant to be selected");
    assert.ok(picked.text.trim().length > 0, "Empty slot must never be selected");
    pickedTexts.add(picked.text);
  }
  assert.deepEqual(pickedTexts, new Set(["Вариант A", "Вариант B", "Вариант C"]));

  // Only empty/whitespace slots -> returns null safely
  assert.equal(pickLeadWhatsAppExactVariant(["", "   "]), null);
  assert.equal(pickLeadWhatsAppExactVariant([]), null);

  // 5 non-empty variants: every slot reachable with uniform RNG sweep
  const five = ["V1", "V2", "V3", "V4", "V5"];
  const seenFive = new Set<string>();
  for (const r of [0.05, 0.25, 0.45, 0.65, 0.85]) {
    const picked = pickLeadWhatsAppExactVariant(five, { rng: () => r });
    assert.ok(picked);
    seenFive.add(picked.text);
  }
  assert.deepEqual(seenFive, new Set(five));
});
