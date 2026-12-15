import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import {
  buildFallbackVoiceSummary,
  buildPublicVoiceAnalytics,
  buildVoiceCrmCallNote,
  buildVoiceCrmClient,
  buildVoiceWebhookPayload,
  DEFAULT_VOICE_ANALYTICS_GOALS,
  DEFAULT_VOICE_INTEGRATIONS_CONFIG,
  isValidAmoDomainSyntax,
  isValidBitrixWebhookSyntax,
  isVoiceWebhookEventEnabled,
  normalizeVoiceTab,
  readVoiceIntegrationsConfig,
  validateOutboundWebhookUrlSyntax,
  type VoiceCallContext,
} from "@/lib/voice/integrations";
import {
  assertSafeOutboundWebhookUrl,
  createSessionDeduplicator,
  runVoiceIntegrationsFanOut,
  sendVoiceWebhookRequest,
  signVoiceWebhookPayload,
} from "@/lib/voice/integrations-runtime";
import { readVoiceConfig, voiceAgentUpdateSchema } from "@/lib/voice/types";

function makeSampleCallContext(): VoiceCallContext {
  return {
    sessionId: "11111111-2222-4333-8444-555555555555",
    agentId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    agentName: "Голосовой консультант STRIKE",
    source: "widget",
    originHost: "client-site.ru",
    pageUrl: "https://client-site.ru/pricing",
    language: "ru",
    durationSec: 125,
    status: "completed",
    startedAt: "2026-12-15T10:00:00.000Z",
    endedAt: "2026-12-15T10:02:05.000Z",
    lead: {
      name: "Иван Петров",
      phone: "+7 999 111-22-33",
      email: "ivan@client-site.ru",
      messenger: "telegram",
      reason: "Расчёт тарифа для клиники",
      extractedData: {
        name: "Иван Петров",
        phone: "+7 999 111-22-33",
        company: "МедЦентр",
      },
    },
    summary: "Клиент запросил расчёт подключения голосового ассистента для клиники и оставил телефон.",
    transcript: [
      {
        role: "assistant",
        text: "Здравствуйте! Подскажите, какая у вас задача?",
        source: "voice",
        ts: "2026-12-15T10:00:02.000Z",
      },
      {
        role: "user",
        text: "Нужен голосовой бот для записи пациентов, телефон +7 999 111-22-33.",
        source: "voice",
        ts: "2026-12-15T10:00:25.000Z",
      },
    ],
  };
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Mapping voice session data to external CRM client, call note, and webhook payloads
  {
    const ctx = makeSampleCallContext();
    const crmClient = buildVoiceCrmClient(ctx);
    assert.equal(crmClient.channel, "voice");
    assert.equal(crmClient.chatId, ctx.sessionId);
    assert.equal(crmClient.clientName, "Иван Петров");
    assert.equal(crmClient.clientPhone, "+7 999 111-22-33");
    assert.equal(crmClient.clientEmail, "ivan@client-site.ru");
    assert.ok(crmClient.customTitle.includes("Голосовой виджет"));
    assert.ok(crmClient.customTitle.includes("Иван Петров"));

    const note = buildVoiceCrmCallNote(ctx);
    assert.ok(note.includes("2 мин 5 сек"));
    assert.ok(note.includes("Язык: ru"));
    assert.ok(note.includes("https://client-site.ru/pricing"));
    assert.ok(note.includes("Клиент запросил расчёт"));
    assert.ok(note.includes("Клиент: Нужен голосовой бот"));

    const startedPayload = buildVoiceWebhookPayload("voice.session.started", ctx);
    assert.equal(startedPayload.event, "voice.session.started");
    assert.equal(startedPayload.sessionId, ctx.sessionId);
    assert.equal(startedPayload.agentId, ctx.agentId);
    assert.equal(startedPayload.source, "widget");

    const leadPayload = buildVoiceWebhookPayload("voice.lead.captured", ctx);
    assert.equal(leadPayload.event, "voice.lead.captured");
    assert.equal(leadPayload.durationSec, 125);
    assert.ok(leadPayload.lead);
    assert.ok(Array.isArray(leadPayload.transcript));

    const endedPayload = buildVoiceWebhookPayload("voice.session.ended", ctx);
    assert.equal(endedPayload.event, "voice.session.ended");
    assert.equal(endedPayload.durationSec, 125);
    assert.equal(endedPayload.language, "ru");
    assert.equal(endedPayload.summary, ctx.summary);
    assert.equal((endedPayload.transcript as unknown[]).length, 2);

    const fallbackSummary = buildFallbackVoiceSummary({
      lead: null,
      transcript: ctx.transcript,
    });
    assert.ok(fallbackSummary.includes("Нужен голосовой бот"));
    pass("Voice call context maps cleanly to CRM client, call note, and webhook payloads");
  }

  // 2. HMAC signature and SSRF protection for outbound webhooks + CRM syntax checks
  {
    const body = JSON.stringify({ event: "voice.session.ended", durationSec: 42 });
    const secret = "super-secret-key";
    const sig = signVoiceWebhookPayload(body, secret);
    const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    assert.equal(sig, expected);

    assert.equal(validateOutboundWebhookUrlSyntax("https://hook.eu2.make.com/abc").ok, true);
    assert.equal(validateOutboundWebhookUrlSyntax("http://localhost:3000/hook").ok, false);
    assert.equal(validateOutboundWebhookUrlSyntax("http://127.0.0.1/hook").ok, false);
    assert.equal(validateOutboundWebhookUrlSyntax("http://169.254.169.254/latest").ok, false);
    assert.equal(validateOutboundWebhookUrlSyntax("https://192.168.1.10/hook").ok, false);
    assert.equal(validateOutboundWebhookUrlSyntax("ftp://hook.example.com/a").ok, false);

    const blockedDns = await assertSafeOutboundWebhookUrl("https://evil.example.com/hook", {
      lookupImpl: async () => [{ address: "10.0.0.5" }],
    });
    assert.equal(blockedDns.ok, false);

    const allowedDns = await assertSafeOutboundWebhookUrl("https://hook.make.com/test", {
      lookupImpl: async () => [{ address: "93.184.216.34" }],
    });
    assert.equal(allowedDns.ok, true);

    let receivedSignature = "";
    const okRes = await sendVoiceWebhookRequest({
      url: "https://hook.make.com/test",
      secret,
      payload: { event: "voice.session.ended", sessionId: "s-1" },
      lookupImpl: async () => [{ address: "93.184.216.34" }],
      fetchImpl: async (_url, init) => {
        const hdrs = init?.headers as Record<string, string>;
        receivedSignature = hdrs["X-Strike-Signature"] ?? "";
        return new Response("ok", { status: 200 });
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.ok(receivedSignature.startsWith("sha256="));

    const timeoutRes = await sendVoiceWebhookRequest({
      url: "https://hook.make.com/test",
      payload: { event: "voice.session.ended" },
      timeoutMs: 20,
      lookupImpl: async () => [{ address: "93.184.216.34" }],
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.status, 0);

    assert.equal(isValidAmoDomainSyntax("company.amocrm.ru"), true);
    assert.equal(isValidAmoDomainSyntax("company.kommo.com"), true);
    assert.equal(isValidAmoDomainSyntax("evil.example.com"), false);
    assert.equal(isValidBitrixWebhookSyntax("https://acme.bitrix24.ru/rest/1/abcd1234efgh/"), true);
    assert.equal(isValidBitrixWebhookSyntax("https://evil.com/rest/1/abcd1234efgh/"), false);
    pass("HMAC signature, SSRF validation, timeouts, and CRM URL/domain validators work");
  }

  // 3. Session deduplication and non-blocking fan-out fault isolation
  {
    const dedup = createSessionDeduplicator();
    let calls = 0;
    let persistedSynced = false;

    const [first, second] = await Promise.all([
      dedup.runOnce(
        "session-abc",
        async () => {
          await new Promise((r) => setTimeout(r, 15));
          calls += 1;
          return true;
        },
        {
          hasSynced: async () => persistedSynced,
          markSynced: async () => {
            persistedSynced = true;
          },
        },
      ),
      dedup.runOnce(
        "session-abc",
        async () => {
          calls += 1;
          return true;
        },
        {
          hasSynced: async () => persistedSynced,
          markSynced: async () => {
            persistedSynced = true;
          },
        },
      ),
    ]);
    assert.equal(calls, 1);
    assert.equal(first.executed || second.executed, true);
    assert.equal(persistedSynced, true);

    const third = await dedup.runOnce("session-abc", async () => {
      calls += 1;
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(third.skipped, true);

    const fanOutResults = await runVoiceIntegrationsFanOut([
      {
        name: "amocrm",
        run: async () => {
          throw new Error("amoCRM 503");
        },
      },
      {
        name: "pipedrive",
        timeoutMs: 15,
        run: async () => {
          await new Promise((r) => setTimeout(r, 80));
        },
      },
      {
        name: "bitrix24",
        run: async () => "ok",
      },
    ]);
    assert.equal(fanOutResults[0]?.ok, false);
    assert.equal(fanOutResults[1]?.ok, false);
    assert.equal(fanOutResults[2]?.ok, true);
    pass("Deduplicator prevents duplicate call syncing and fan-out isolates CRM errors/timeouts");
  }

  // 4. Secret filtering for public widget / demo analytics config
  {
    const fakeDbAgentRow: Record<string, unknown> = {
      id: "agent-1",
      ym_counter_id: "98765432",
      ga4_measurement_id: "g-ab12cd34ef",
      ga4_enabled: true,
      amo_domain: "acme.amocrm.ru",
      amo_access_token: "SECRET_AMO_TOKEN",
      pipedrive_api_token: "SECRET_PIPEDRIVE_TOKEN",
      bitrix_webhook_url: "https://acme.bitrix24.ru/rest/1/secret/",
      webhook_url: "https://hooks.example.com/secret",
      webhook_secret: "SECRET_HMAC_KEY",
      telegram_chat_id: "-100999888777",
    };

    const customIntegrations = readVoiceIntegrationsConfig({
      webhook_events: ["voice.session.ended"],
      analytics_goals: {
        lead_captured: "custom_voice_lead",
      },
    });
    const publicAnalytics = buildPublicVoiceAnalytics(fakeDbAgentRow, customIntegrations);
    assert.equal(publicAnalytics.ymCounterId, "98765432");
    assert.equal(publicAnalytics.ga4MeasurementId, "G-AB12CD34EF");
    assert.equal(publicAnalytics.ga4Enabled, true);
    assert.equal(publicAnalytics.goals.lead_captured, "custom_voice_lead");
    assert.equal(publicAnalytics.goals.call_ended, DEFAULT_VOICE_ANALYTICS_GOALS.call_ended);

    const serialized = JSON.stringify(publicAnalytics);
    assert.equal(serialized.includes("SECRET_AMO_TOKEN"), false);
    assert.equal(serialized.includes("SECRET_PIPEDRIVE_TOKEN"), false);
    assert.equal(serialized.includes("bitrix24.ru"), false);
    assert.equal(serialized.includes("SECRET_HMAC_KEY"), false);
    assert.equal(serialized.includes("hooks.example.com"), false);
    assert.equal(serialized.includes("-100999888777"), false);
    pass("buildPublicVoiceAnalytics exposes only safe analytics fields without secrets");
  }

  // 5. Backwards compatibility for legacy voice agents, tab normalization, and Zod schema
  {
    const legacyConfig = readVoiceConfig(null);
    assert.deepEqual(legacyConfig.integrations, DEFAULT_VOICE_INTEGRATIONS_CONFIG);
    assert.equal(isVoiceWebhookEventEnabled(legacyConfig.integrations, "voice.session.started"), true);
    assert.equal(isVoiceWebhookEventEnabled(legacyConfig.integrations, "voice.lead.captured"), true);
    assert.equal(isVoiceWebhookEventEnabled(legacyConfig.integrations, "voice.session.ended"), true);

    const emptyEvents = readVoiceIntegrationsConfig({ webhook_events: [] });
    assert.deepEqual(emptyEvents.webhook_events, []);
    assert.equal(isVoiceWebhookEventEnabled(emptyEvents, "voice.session.ended"), false);

    assert.equal(normalizeVoiceTab("limits"), "integrations");
    assert.equal(normalizeVoiceTab("integrations"), "integrations");
    assert.equal(normalizeVoiceTab("main"), "main");
    assert.equal(normalizeVoiceTab("unknown_tab"), "main");

    const parsedUpdate = voiceAgentUpdateSchema.safeParse({
      amo_domain: "acme.amocrm.ru",
      ym_counter_id: "12345678",
      ga4_measurement_id: "G-12345678",
      ga4_enabled: true,
      webhook_url: "https://hook.eu2.make.com/abc",
      config: {
        max_session_seconds: 600,
        daily_minutes_limit: 120,
        integrations: {
          webhook_events: ["voice.lead.captured", "voice.session.ended"],
          analytics_goals: {
            widget_opened: "open_voice",
            call_started: "start_voice",
            lead_captured: "lead_voice",
            call_ended: "end_voice",
          },
        },
      },
    });
    assert.equal(parsedUpdate.success, true);
    pass("Legacy voice configs, limits->integrations tab redirect, and Zod schema pass");
  }

  console.log(`\nALL ${passed} VOICE INTEGRATIONS TESTS PASSED`);
}

void runTests();
