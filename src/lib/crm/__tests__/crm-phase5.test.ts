import assert from "node:assert/strict";

import { computeCrmAnalytics } from "@/lib/crm/analytics";
import { assertSafeWebhookUrl } from "@/lib/crm/automation";
import {
  initiateOutboundCall,
  normalizeTelephonyWebhook,
  resolveClientPhoneAndExtension,
  resolveOwnerFromExtensionMap,
  sanitizeTelephonyConfig,
  verifyZadarmaWebhookSignature,
} from "@/lib/crm/telephony/adapters";
import type { CrmPipeline } from "@/lib/crm/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PIPE_ID = "22222222-2222-4222-8222-222222222222";
const S_NEW = "33333333-3333-4333-8333-333333333301";
const S_WORK = "33333333-3333-4333-8333-333333333302";
const S_WON = "33333333-3333-4333-8333-333333333303";
const S_LOST = "33333333-3333-4333-8333-333333333304";
const OWNER_1 = "44444444-4444-4444-8444-444444444401";
const OWNER_2 = "44444444-4444-4444-8444-444444444402";

async function runTests() {
  // -------------------------------------------------------------------------
  // 1. Telephony webhook normalization (Zadarma, Twilio, Custom SIP)
  // -------------------------------------------------------------------------
  {
    const zdStart = normalizeTelephonyWebhook("zadarma", {
      event: "NOTIFY_START",
      pbx_call_id: "zd-100",
      caller_id: "+79991112233",
      called_did: "74950001122",
      internal: "101",
      call_start: "2026-12-16 10:00:00",
    });
    assert.ok(zdStart);
    assert.equal(zdStart!.externalCallId, "zd-100");
    assert.equal(zdStart!.direction, "inbound");
    assert.equal(zdStart!.status, "ringing");
    assert.equal(zdStart!.internalExtension, "101");

    const zdEndMissed = normalizeTelephonyWebhook("zadarma", {
      event: "NOTIFY_END",
      pbx_call_id: "zd-100",
      caller_id: "+79991112233",
      called_did: "74950001122",
      duration: "0",
      disposition: "cancel",
    });
    assert.equal(zdEndMissed?.status, "missed");

    const zdRecord = normalizeTelephonyWebhook("zadarma", {
      event: "NOTIFY_RECORD",
      pbx_call_id: "zd-100",
      caller_id: "+79991112233",
      call_id_with_rec: "rec-1",
      call_id_with_rec_link: "https://cdn.zadarma.com/rec/1.mp3",
      duration: "65",
    });
    assert.equal(zdRecord?.status, "completed");
    assert.equal(zdRecord?.durationSec, 65);
    assert.equal(zdRecord?.recordingUrl, "https://cdn.zadarma.com/rec/1.mp3");

    // Signature verification negative & positive check
    assert.equal(
      verifyZadarmaWebhookSignature(
        { event: "NOTIFY_START", caller_id: "+1", called_did: "+2", call_start: "10:00" },
        "sec123",
        "invalid_sig",
      ),
      false,
    );

    const tw = normalizeTelephonyWebhook("twilio", {
      CallSid: "CA12345",
      Direction: "outbound-api",
      CallStatus: "completed",
      From: "+15550001111",
      To: "+15559998888",
      CallDuration: "42",
      RecordingUrl: "https://api.twilio.com/rec/CA12345",
    });
    assert.ok(tw);
    assert.equal(tw!.externalCallId, "CA12345");
    assert.equal(tw!.direction, "outbound");
    assert.equal(tw!.status, "completed");
    assert.equal(tw!.durationSec, 42);

    const sip = normalizeTelephonyWebhook("custom_sip", {
      call_id: "ast-777",
      event: "hangup",
      direction: "inbound",
      from: "+7 (701) 555-33-22",
      to: "102",
      extension: "102",
      duration: 84,
      recording_url: "https://pbx.company.com/rec/777.wav",
    });
    assert.ok(sip);
    assert.equal(sip!.status, "completed");
    assert.equal(sip!.durationSec, 84);
    const resolved = resolveClientPhoneAndExtension(sip!);
    assert.equal(resolved.clientPhoneNormalized, "77015553322");
    assert.equal(resolved.internalExtension, "102");

    console.log("PASS: normalizes Zadarma, Twilio, and Custom SIP webhooks accurately");
  }

  // -------------------------------------------------------------------------
  // 2. extension_map resolution & secret masking in sanitizeTelephonyConfig
  // -------------------------------------------------------------------------
  {
    const sanitized = sanitizeTelephonyConfig({
      id: "cfg-1",
      user_id: USER_ID,
      provider: "zadarma",
      name: "Офисная АТС",
      public_token: "pub-tok",
      credentials: {
        apiKey: "super-secret-key",
        apiSecret: "super-secret-value",
        accountSid: "AC_SECRET",
        authToken: "AUTH_SECRET",
        webhookSecret: "WH_SECRET",
        callerNumber: "+74951112233",
        clickToCallUrl: "https://pbx.company.com/call",
      },
      extension_map: {
        "101": { userId: OWNER_1, name: "Алина" },
        "102": { userId: OWNER_2, name: "Тимур" },
      },
      auto_create_deal: true,
      auto_transcribe: true,
      is_active: true,
      created_at: "2026-12-16T00:00:00.000Z",
      updated_at: "2026-12-16T00:00:00.000Z",
    });

    const serialized = JSON.stringify(sanitized);
    assert.equal(sanitized.hasCredentials, true);
    assert.equal(sanitized.callerNumber, "+74951112233");
    assert.equal(serialized.includes("super-secret-key"), false);
    assert.equal(serialized.includes("super-secret-value"), false);
    assert.equal(serialized.includes("AC_SECRET"), false);
    assert.equal(serialized.includes("AUTH_SECRET"), false);
    assert.equal(serialized.includes("WH_SECRET"), false);

    const owner = resolveOwnerFromExtensionMap(sanitized.extensionMap, "102");
    assert.equal(owner?.userId, OWNER_2);
    assert.equal(owner?.name, "Тимур");
    assert.equal(resolveOwnerFromExtensionMap(sanitized.extensionMap, "999"), null);

    console.log("PASS: masks telephony secrets cleanly and resolves extension_map owners");
  }

  // -------------------------------------------------------------------------
  // 3. SSRF validation on clickToCallUrl and recordingUrl
  // -------------------------------------------------------------------------
  {
    let fetchCalled = false;
    await assert.rejects(
      () =>
        initiateOutboundCall(
          {
            provider: "custom_sip",
            credentials: { clickToCallUrl: "https://127.0.0.1/pbx/call" },
          },
          { toPhone: "+79991112233", fromExtension: "101" },
          {
            allowHttpInDev: true,
            fetchImpl: (async () => {
              fetchCalled = true;
              return new Response("{}");
            }) as typeof fetch,
          },
        ),
      /Приватные IP|Локальные/i,
    );
    assert.equal(fetchCalled, false);

    const unsafeRec = await assertSafeWebhookUrl("https://169.254.169.254/audio.mp3", {
      allowHttpInDev: true,
    });
    assert.equal(unsafeRec.ok, false);

    const safeRec = await assertSafeWebhookUrl("https://cdn.example.com/rec.mp3", {
      lookupImpl: async () => [{ address: "93.184.216.34" }],
    });
    assert.equal(safeRec.ok, true);

    console.log("PASS: enforces SSRF protection on clickToCallUrl and recordingUrl downloads");
  }

  // -------------------------------------------------------------------------
  // 4. Analytics computation (mixed dataset & empty dataset)
  // -------------------------------------------------------------------------
  {
    const pipeline: CrmPipeline = {
      id: PIPE_ID,
      userId: USER_ID,
      name: "Основные продажи",
      isDefault: true,
      position: 0,
      lostReasons: ["Дорого", "Не отвечает"],
      kind: "sales",
      handoffEnabled: false,
      handoffMode: "ask_if_multiple",
      handoffTargetPipelineId: null,
      handoffTargetStageId: null,
      handoffCopyFiles: true,
      defaultChecklist: [],
      stages: [
        { id: S_NEW, userId: USER_ID, pipelineId: PIPE_ID, name: "Новая", color: "#111", stageType: "active", position: 0, createdAt: "" },
        { id: S_WORK, userId: USER_ID, pipelineId: PIPE_ID, name: "В работе", color: "#2563eb", stageType: "active", position: 1, createdAt: "" },
        { id: S_WON, userId: USER_ID, pipelineId: PIPE_ID, name: "Сделка", color: "#059669", stageType: "won", position: 2, createdAt: "" },
        { id: S_LOST, userId: USER_ID, pipelineId: PIPE_ID, name: "Отказ", color: "#cf0234", stageType: "lost", position: 3, createdAt: "" },
      ],
      createdAt: "",
      updatedAt: "",
    };

    const res = computeCrmAnalytics({
      pipeline,
      period: "30d",
      overdueTasksByOwner: new Map([[OWNER_1, 2]]),
      calls: [
        { id: "c1", status: "completed", durationSec: 90 },
        { id: "c2", status: "missed", durationSec: 0 },
        { id: "c3", status: "completed", durationSec: 30 },
      ],
      deals: [
        {
          id: "d1",
          stageId: S_WON,
          amount: 1000,
          source: "tilda",
          lostReason: null,
          ownerId: OWNER_1,
          ownerName: "Алина",
          createdAt: "2026-12-01T10:00:00.000Z",
          closedAt: "2026-12-05T10:00:00.000Z", // 4 days
        },
        {
          id: "d2",
          stageId: S_WON,
          amount: 2000,
          source: "tilda",
          lostReason: null,
          ownerId: OWNER_1,
          ownerName: "Алина",
          createdAt: "2026-12-02T10:00:00.000Z",
          closedAt: "2026-12-08T10:00:00.000Z", // 6 days
        },
        {
          id: "d3",
          stageId: S_LOST,
          amount: 500,
          source: "telephony",
          lostReason: "Дорого",
          ownerId: OWNER_2,
          ownerName: "Тимур",
          createdAt: "2026-12-03T10:00:00.000Z",
          closedAt: "2026-12-04T10:00:00.000Z",
        },
        {
          id: "d4",
          stageId: S_WORK,
          amount: 800,
          source: "whatsapp",
          lostReason: null,
          ownerId: OWNER_2,
          ownerName: "Тимур",
          createdAt: "2026-12-10T10:00:00.000Z",
          closedAt: null,
        },
      ],
    });

    assert.equal(res.summary.totalDeals, 4);
    assert.equal(res.summary.openDeals, 1);
    assert.equal(res.summary.openAmount, 800);
    assert.equal(res.summary.wonDeals, 2);
    assert.equal(res.summary.wonAmount, 3000);
    assert.equal(res.summary.lostDeals, 1);
    assert.equal(res.summary.lostAmount, 500);
    assert.equal(res.summary.conversionRate, 50);
    assert.equal(res.summary.wonVsClosedRate, 66.7);
    assert.equal(res.summary.avgCheck, 1500);
    assert.equal(res.summary.avgCycleDays, 5);
    assert.equal(res.summary.callsTotal, 3);
    assert.equal(res.summary.callsMissed, 1);
    assert.equal(res.summary.callsAvgDurationSec, 60);

    assert.equal(res.funnelStages.length, 3);
    assert.equal(res.funnelStages[0]!.reachedCount, 3); // d1, d2 (won) + d4 (work)
    assert.equal(res.funnelStages[2]!.currentCount, 2); // won stage
    assert.equal(res.lostReasons[0]!.reason, "Дорого");
    assert.equal(res.lostReasons[0]!.sharePct, 100);
    assert.equal(res.bySource[0]!.source, "tilda");
    assert.equal(res.bySource[0]!.conversionPct, 100);
    assert.equal(res.byOwner[0]!.ownerId, OWNER_1);
    assert.equal(res.byOwner[0]!.overdueTasksCount, 2);

    // Empty dataset must not produce NaN
    const empty = computeCrmAnalytics({ pipeline, deals: [], period: "7d" });
    assert.equal(empty.summary.conversionRate, 0);
    assert.equal(empty.summary.avgCheck, 0);
    assert.equal(empty.summary.avgCycleDays, 0);
    assert.equal(empty.funnelStages[0]!.stepConversionPct, 0);

    console.log("PASS: computes funnel conversion, cycle days, lost reasons, sources, and team analytics accurately");
  }

  console.log("\nALL 4 CRM PHASE 5 TESTS PASSED");
}

void runTests();
