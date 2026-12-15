import assert from "node:assert/strict";

import {
  buildActiveVoiceToolDefinitions,
  buildVoiceIntegrationsSystemRules,
  normalizeActionCardUrl,
  stripUrlsForVoiceSpeech,
  validateVoiceActionCard,
} from "@/lib/voice/action-cards";
import { NdjsonChatStreamParser } from "@/lib/voice/audio-engine";
import {
  buildPublicVoiceAnalytics,
  buildVoiceCrmCallNote,
  buildVoiceWebhookPayload,
  DEFAULT_VOICE_INTEGRATIONS_CONFIG,
  readVoiceIntegrationsConfig,
  type VoiceCallContext,
} from "@/lib/voice/integrations";
import { DEFAULT_VOICE_CONFIG } from "@/lib/voice/types";
import {
  executeVoiceToolCallWithHandlers,
  type VoiceToolAgentContext,
  type VoiceToolHandlers,
} from "@/lib/voice/voice-tools-runtime";
import { sanitizeTextForTts } from "@/lib/voice/widget-message";

function makeBaseAgent(overrides?: Partial<VoiceToolAgentContext>): VoiceToolAgentContext {
  return {
    id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    userId: "user-1",
    name: "Голосовой ассистент",
    telegramChatId: null,
    notifyEmailEnabled: false,
    notifyEmailAddress: null,
    config: DEFAULT_VOICE_CONFIG,
    gcalConnected: false,
    yclientsConnected: false,
    dikidiBookingUrl: null,
    paymentsConnected: false,
    ...overrides,
  };
}

function makeNoopHandlers(overrides?: Partial<VoiceToolHandlers>): VoiceToolHandlers {
  return {
    captureLead: async () => ({ ok: true }),
    runCalendar: async () => JSON.stringify({ ok: true, slots: [] }),
    runYclients: async () => JSON.stringify({ ok: true }),
    runPayment: async () => JSON.stringify({ ok: false, error: "not configured" }),
    dispatchBookingCreated: async () => undefined,
    dispatchPaymentCreated: async () => undefined,
    ...overrides,
  };
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Active tool list selection based on connected integrations
  {
    const none = buildActiveVoiceToolDefinitions({
      leadCaptureEnabled: false,
      googleCalendarEnabled: false,
      yclientsEnabled: false,
      dikidiEnabled: false,
      paymentsEnabled: false,
    });
    assert.deepEqual(none.toolNames, []);
    assert.equal(none.chatTools.length, 0);
    assert.equal(none.responseTools.length, 0);

    const gcalOnly = buildActiveVoiceToolDefinitions({
      leadCaptureEnabled: true,
      googleCalendarEnabled: true,
      yclientsEnabled: false,
      dikidiEnabled: false,
      paymentsEnabled: false,
    });
    assert.deepEqual(gcalOnly.toolNames, ["notify_manager", "check_availability", "book_slot"]);
    assert.equal(gcalOnly.chatTools.length, 3);
    assert.equal(gcalOnly.responseTools.length, 3);

    const all = buildActiveVoiceToolDefinitions({
      leadCaptureEnabled: true,
      googleCalendarEnabled: true,
      yclientsEnabled: true,
      dikidiEnabled: true,
      paymentsEnabled: true,
    });
    assert.deepEqual(all.toolNames, [
      "notify_manager",
      "check_availability",
      "book_slot",
      "booking_get_services",
      "booking_get_staff",
      "booking_check_slots",
      "booking_create_record",
      "open_dikidi_booking",
      "create_payment_link",
    ]);

    const rules = buildVoiceIntegrationsSystemRules({
      leadCaptureEnabled: true,
      googleCalendarEnabled: true,
      yclientsEnabled: false,
      dikidiEnabled: true,
      paymentsEnabled: true,
      gcalDateLabel: "2026-12-15 12:00",
      paymentProviders: ["Stripe", "ЮKassa"],
    });
    assert.ok(rules.includes("не больше 3–4"));
    assert.ok(rules.includes("open_dikidi_booking"));
    assert.ok(rules.includes("create_payment_link"));
    assert.ok(rules.includes("Stripe, ЮKassa"));
    pass("Dynamic tool builder only activates configured integrations and sets oral prompt rules");
  }

  // 2. Pre-TTS URL sanitization
  {
    const spokenRaw =
      "Кнопка оплаты открыта на экране https://checkout.stripe.com/c/pay/cs_test_123?foo=bar — сумма пять тысяч рублей.";
    const stripped = stripUrlsForVoiceSpeech(spokenRaw);
    assert.equal(stripped.includes("https://"), false);
    assert.equal(stripped.includes("stripe.com"), false);
    assert.ok(stripped.includes("пять тысяч рублей"));

    const mdMixed =
      "Перейдите по кнопке [Оплатить курс](https://yookassa.ru/pay/999) или на www.dikidi.net/12345 прямо сейчас!";
    const mdStripped = sanitizeTextForTts(mdMixed);
    assert.equal(mdStripped.includes("https://"), false);
    assert.equal(mdStripped.includes("yookassa.ru"), false);
    assert.equal(mdStripped.includes("dikidi.net"), false);
    assert.ok(mdStripped.includes("Оплатить курс"));
    pass("Pre-TTS URL sanitization strips https://, www, and markdown URLs while keeping speech clean");
  }

  // 3. Action card validation, XSS/http rejection, and NDJSON stream parser
  {
    assert.equal(normalizeActionCardUrl("javascript:alert(1)"), undefined);
    assert.equal(normalizeActionCardUrl("data:text/html,<script>alert(1)</script>"), undefined);
    assert.equal(normalizeActionCardUrl("http://insecure.example.com/pay"), undefined);
    assert.equal(normalizeActionCardUrl("https://user:pass@example.com/pay"), undefined);
    assert.equal(
      normalizeActionCardUrl("https://checkout.stripe.com/c/pay/cs_test_abc"),
      "https://checkout.stripe.com/c/pay/cs_test_abc",
    );

    assert.equal(
      validateVoiceActionCard({
        type: "payment_link",
        provider: "stripe",
        title: "Консультация",
        url: "javascript:alert(1)",
      }),
      null,
    );
    assert.equal(
      validateVoiceActionCard({
        type: "booking_link",
        provider: "dikidi",
        title: "Запись",
      }),
      null,
    );
    assert.equal(
      validateVoiceActionCard({
        type: "booking_confirmed",
        provider: "google_calendar",
        title: "Встреча с менеджером",
        subtitle: "2026-12-20 · 14:00",
        url: "javascript:alert(1)",
      }),
      null,
    );

    const validConfirmed = validateVoiceActionCard({
      id: "ev-1",
      type: "booking_confirmed",
      provider: "yclients",
      title: "Запись подтверждена",
      subtitle: "2026-12-20 · 15:00 · Анна",
    });
    assert.equal(validConfirmed?.type, "booking_confirmed");
    assert.equal(validConfirmed?.provider, "yclients");

    const parser = new NdjsonChatStreamParser("ndjson");
    const ndjson =
      JSON.stringify({
        type: "action_card",
        card: {
          id: "pay-1",
          type: "payment_link",
          provider: "yookassa",
          title: "Подписка Pro",
          amountFormatted: "4 900 ₽",
          url: "https://yoomoney.ru/checkout/payments/v2/contract?orderId=123",
          ctaLabel: "Перейти к оплате",
        },
      }) +
      "\n" +
      JSON.stringify({
        type: "action_card",
        card: {
          type: "payment_link",
          provider: "stripe",
          title: "XSS",
          url: "javascript:alert(1)",
        },
      }) +
      "\n";

    const parsedEvents = [...parser.push(ndjson), ...parser.flush()];
    assert.equal(parsedEvents.length, 1);
    assert.equal(parsedEvents[0]?.type, "action_card");
    if (parsedEvents[0]?.type === "action_card") {
      assert.equal(parsedEvents[0].card.provider, "yookassa");
      assert.equal(parsedEvents[0].card.amountFormatted, "4 900 ₽");
    }
    pass("ActionCard validation and NDJSON parser block unsafe schemes and validate all card variants");
  }

  // 4. Timeout/error resilience and raw URL suppression in LLM tool output
  {
    const sessionCtx = {
      id: "sess-1",
      source: "widget" as const,
      originHost: "shop.example.ru",
      pageUrl: "https://shop.example.ru/",
    };

    // 4a. Timeout resilience on slow calendar API
    const timeoutRes = await executeVoiceToolCallWithHandlers(
      {
        name: "check_availability",
        argsRaw: JSON.stringify({ date: "2026-12-20" }),
        agent: makeBaseAgent({ gcalConnected: true }),
        session: sessionCtx,
        transcript: [],
      },
      makeNoopHandlers({
        timeoutMs: 25,
        runCalendar: () => new Promise((resolve) => setTimeout(() => resolve("{}"), 120)),
      }),
    );
    const parsedTimeout = JSON.parse(timeoutRes.toolOutput) as { ok?: boolean; fallback_instruction?: string };
    assert.equal(parsedTimeout.ok, false);
    assert.ok(parsedTimeout.fallback_instruction);

    // 4b. Thrown error resilience on payment gateway
    const errorRes = await executeVoiceToolCallWithHandlers(
      {
        name: "create_payment_link",
        argsRaw: JSON.stringify({ amount: 2500, description: "Пакет Старт" }),
        agent: makeBaseAgent({ paymentsConnected: true }),
        session: sessionCtx,
        transcript: [],
      },
      makeNoopHandlers({
        runPayment: async () => {
          throw new Error("Stripe 502 Bad Gateway");
        },
      }),
    );
    const parsedErr = JSON.parse(errorRes.toolOutput) as { ok?: boolean; error?: string; fallback_instruction?: string };
    assert.equal(parsedErr.ok, false);
    assert.ok(parsedErr.error?.includes("502"));
    assert.ok(parsedErr.fallback_instruction);

    // 4c. Successful payment emits actionCard, records session payment, and hides URL from LLM output
    let dispatchedPaymentCount = 0;
    const payRes = await executeVoiceToolCallWithHandlers(
      {
        name: "create_payment_link",
        argsRaw: JSON.stringify({ amount: 5000, description: "Интенсив", provider: "prodamus" }),
        agent: makeBaseAgent({ paymentsConnected: true }),
        session: sessionCtx,
        transcript: [],
      },
      makeNoopHandlers({
        runPayment: async () =>
          JSON.stringify({
            ok: true,
            payment_id: "pay-42",
            provider: "prodamus",
            payment_url: "https://shop.payform.ru/secret-link-999",
            amount: 5000,
            currency: "RUB",
            description: "Интенсив",
          }),
        dispatchPaymentCreated: async () => {
          dispatchedPaymentCount += 1;
        },
      }),
    );
    assert.equal(dispatchedPaymentCount, 1);
    assert.equal(payRes.actionCard?.type, "payment_link");
    assert.equal(payRes.actionCard?.provider, "prodamus");
    assert.equal(payRes.actionCard?.url, "https://shop.payform.ru/secret-link-999");
    assert.equal(payRes.toolOutput.includes("payform.ru"), false);
    assert.equal(payRes.toolOutput.includes("https://"), false);

    // 4d. Successful Google Calendar booking + DIKIDI link
    let dispatchedBookings = 0;
    const gcalRes = await executeVoiceToolCallWithHandlers(
      {
        name: "book_slot",
        argsRaw: JSON.stringify({
          start_time: "2026-12-20T14:00:00",
          end_time: "2026-12-20T14:30:00",
          client_name: "Иван",
          client_contact: "+79991112233",
        }),
        agent: makeBaseAgent({ gcalConnected: true }),
        session: sessionCtx,
        transcript: [],
      },
      makeNoopHandlers({
        runCalendar: async () =>
          JSON.stringify({
            ok: true,
            booked: {
              eventId: "gcal-ev-1",
              link: "https://calendar.google.com/event?eid=123",
              summary: "Встреча: Иван",
            },
          }),
        dispatchBookingCreated: async () => {
          dispatchedBookings += 1;
        },
      }),
    );
    assert.equal(dispatchedBookings, 1);
    assert.equal(gcalRes.actionCard?.type, "booking_confirmed");
    assert.equal(gcalRes.actionCard?.provider, "google_calendar");
    assert.equal(gcalRes.toolOutput.includes("calendar.google.com"), false);

    const dikidiRes = await executeVoiceToolCallWithHandlers(
      {
        name: "open_dikidi_booking",
        argsRaw: JSON.stringify({ service_name: "Стрижка" }),
        agent: makeBaseAgent({ dikidiBookingUrl: "https://dikidi.net/123456" }),
        session: sessionCtx,
        transcript: [],
      },
      makeNoopHandlers(),
    );
    assert.equal(dikidiRes.actionCard?.type, "booking_link");
    assert.equal(dikidiRes.actionCard?.provider, "dikidi");
    assert.equal(dikidiRes.actionCard?.url, "https://dikidi.net/123456");
    assert.equal(dikidiRes.toolOutput.includes("dikidi.net"), false);
    pass("Tool execution handles timeouts/errors safely and strips raw URLs from LLM output");
  }

  // 5. Secret filtering & CRM/webhook enrichment
  {
    const rowWithAllSecrets: Record<string, unknown> = {
      ym_counter_id: "55443322",
      ga4_measurement_id: "G-XYZ987654",
      ga4_enabled: true,
      gcal_refresh_token: "SECRET_GCAL_REFRESH",
      yclients_partner_token: "SECRET_YCLIENTS_PARTNER",
      yclients_user_token: "SECRET_YCLIENTS_USER",
      stripe_secret_key: "sk_live_SECRET",
      stripe_webhook_secret: "whsec_SECRET",
      yookassa_secret_key: "live_SECRET_YK",
      prodamus_secret_key: "SECRET_PRODAMUS_SIGN",
    };

    const intCfg = readVoiceIntegrationsConfig({
      gcal_slot_minutes: 45,
      gcal_buffer_minutes: 15,
      dikidi_instructions: "Уточнить мастера",
    });
    assert.equal(intCfg.gcal_slot_minutes, 45);
    assert.equal(intCfg.gcal_buffer_minutes, 15);
    assert.equal(intCfg.dikidi_instructions, "Уточнить мастера");
    assert.ok(intCfg.webhook_events.includes("voice.booking.created"));
    assert.ok(intCfg.webhook_events.includes("voice.payment.succeeded"));

    const legacyCfg = readVoiceIntegrationsConfig(null);
    assert.equal(legacyCfg.gcal_slot_minutes, DEFAULT_VOICE_INTEGRATIONS_CONFIG.gcal_slot_minutes);
    assert.equal(legacyCfg.gcal_buffer_minutes, DEFAULT_VOICE_INTEGRATIONS_CONFIG.gcal_buffer_minutes);

    const publicAnalytics = buildPublicVoiceAnalytics(rowWithAllSecrets, intCfg);
    const serialized = JSON.stringify(publicAnalytics);
    for (const secret of [
      "SECRET_GCAL_REFRESH",
      "SECRET_YCLIENTS_PARTNER",
      "SECRET_YCLIENTS_USER",
      "sk_live_SECRET",
      "whsec_SECRET",
      "live_SECRET_YK",
      "SECRET_PRODAMUS_SIGN",
    ]) {
      assert.equal(serialized.includes(secret), false, `Secret leaked: ${secret}`);
    }

    const callCtx: VoiceCallContext = {
      sessionId: "sess-99",
      agentId: "agent-99",
      agentName: "Агент оплаты и записи",
      source: "widget",
      originHost: "site.ru",
      pageUrl: "https://site.ru",
      language: "ru",
      durationSec: 95,
      status: "completed",
      startedAt: "2026-12-15T10:00:00.000Z",
      endedAt: "2026-12-15T10:01:35.000Z",
      lead: null,
      bookings: [
        {
          id: "bk-1",
          provider: "yclients",
          title: "Онлайн-запись YCLIENTS",
          dateTime: "2026-12-18 · 16:00",
          createdAt: "2026-12-15T10:01:00.000Z",
        },
      ],
      payments: [
        {
          id: "pm-1",
          provider: "stripe",
          amount: 120,
          currency: "USD",
          description: "Консультация",
          status: "paid",
          createdAt: "2026-12-15T10:01:10.000Z",
        },
      ],
      summary: "Клиент записался и оплатил консультацию.",
      transcript: [],
    };
    const note = buildVoiceCrmCallNote(callCtx);
    assert.ok(note.includes("Записи:"));
    assert.ok(note.includes("YCLIENTS"));
    assert.ok(note.includes("Платежи:"));
    assert.ok(note.includes("120.00 USD (оплачен)"));

    const endWebhook = buildVoiceWebhookPayload("voice.session.ended", callCtx);
    assert.equal(Array.isArray(endWebhook.bookings), true);
    assert.equal(Array.isArray(endWebhook.payments), true);
    pass("Secret filtering, legacy config defaults, and CRM/webhook booking+payment payloads pass");
  }

  console.log(`\nALL ${passed} VOICE BOOKING & PAYMENTS TESTS PASSED`);
}

void runTests();
