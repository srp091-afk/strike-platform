import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildCrmMetaEventId,
  buildMetaCapiRequestPayload,
  hasMinimumCrmMatchData,
  isValidMetaEventName,
  normalizeCrmMetaCapiConfig,
  normalizeDealCurrency,
  normalizeDealValue,
  resolveCrmStageMapping,
  toCrmMetaCapiClientSummary,
  type CrmMetaStageMapping,
} from "@/lib/meta/capi";

test("buildCrmMetaEventId is deterministic and unique per (dealId, stageId, eventName)", () => {
  const idA1 = buildCrmMetaEventId("deal-1", "stage-a", "QualifiedLead");
  const idA2 = buildCrmMetaEventId("deal-1", "stage-a", "QualifiedLead");
  const idB = buildCrmMetaEventId("deal-1", "stage-b", "QualifiedLead");
  const idC = buildCrmMetaEventId("deal-1", "stage-a", "Purchase");
  const idD = buildCrmMetaEventId("deal-2", "stage-a", "QualifiedLead");

  assert.equal(idA1, idA2);
  assert.equal(idA1, "crm_deal-1_stage-a_QualifiedLead");
  assert.notEqual(idA1, idB);
  assert.notEqual(idA1, idC);
  assert.notEqual(idA1, idD);
});

test("buildMetaCapiRequestPayload formats system_generated CRM Purchase events accurately", () => {
  const res = buildMetaCapiRequestPayload({
    eventName: "Purchase",
    eventId: "crm_d1_s1_Purchase",
    actionSource: "system_generated",
    eventTimeSec: 1735400000,
    contact: {
      email: "buyer@example.com",
      phone: "+421905123456",
      name: "Eva Novak",
      externalId: "deal-1",
    },
    attribution: {
      fbp: "fb.1.1735400000000.12345",
      fbc: "fb.1.1735400000000.IwAR2AbC",
      clientIp: "198.51.100.12",
      clientUserAgent: "Mozilla/5.0",
    },
    includeDealValue: true,
    dealValue: 1250.556,
    dealCurrency: "eur",
    defaultCurrency: "USD",
  });

  const event = res.payload.data[0]!;
  assert.equal(event.action_source, "system_generated");
  assert.equal("event_source_url" in event, false);
  assert.deepEqual(event.custom_data, {
    event_source: "crm",
    lead_event_source: "STRIKE CRM",
    value: 1250.56,
    currency: "EUR",
  });
  assert.equal(res.matchKeys.includes("em"), true);
  assert.equal(res.matchKeys.includes("ph"), true);
  assert.equal(res.matchKeys.includes("fbp"), true);
  assert.equal(res.matchKeys.includes("fbc"), true);
});

test("buildMetaCapiRequestPayload omits value/currency when amount is 0, empty, or disabled", () => {
  const zeroAmount = buildMetaCapiRequestPayload({
    eventName: "Purchase",
    eventId: "crm_d1_s1_Purchase",
    actionSource: "system_generated",
    includeDealValue: true,
    dealValue: 0,
    dealCurrency: "EUR",
  });
  assert.deepEqual(zeroAmount.payload.data[0]!.custom_data, {
    event_source: "crm",
    lead_event_source: "STRIKE CRM",
  });

  const emptyAmount = buildMetaCapiRequestPayload({
    eventName: "Purchase",
    eventId: "crm_d1_s1_Purchase",
    actionSource: "system_generated",
    includeDealValue: true,
    dealValue: null,
    dealCurrency: "EUR",
  });
  assert.deepEqual(emptyAmount.payload.data[0]!.custom_data, {
    event_source: "crm",
    lead_event_source: "STRIKE CRM",
  });

  const disabledValue = buildMetaCapiRequestPayload({
    eventName: "QualifiedLead",
    eventId: "crm_d1_s1_QualifiedLead",
    actionSource: "system_generated",
    includeDealValue: false,
    dealValue: 500,
    dealCurrency: "USD",
  });
  assert.deepEqual(disabledValue.payload.data[0]!.custom_data, {
    event_source: "crm",
    lead_event_source: "STRIKE CRM",
  });
});

test("hasMinimumCrmMatchData requires at least one of em, ph, fbp, fbc", () => {
  assert.equal(hasMinimumCrmMatchData(["em"]), true);
  assert.equal(hasMinimumCrmMatchData(["ph"]), true);
  assert.equal(hasMinimumCrmMatchData(["fbp"]), true);
  assert.equal(hasMinimumCrmMatchData(["fbc"]), true);
  assert.equal(hasMinimumCrmMatchData([]), false);
  assert.equal(hasMinimumCrmMatchData(["external_id"]), false);
  assert.equal(hasMinimumCrmMatchData(["ip", "ua", "external_id"]), false);
});

test("resolveCrmStageMapping and isValidMetaEventName enforce rules cleanly", () => {
  const mappings: CrmMetaStageMapping[] = [
    {
      id: "r1",
      pipelineId: "p1",
      stageId: "s1",
      eventName: "QualifiedLead",
      includeDealValue: false,
      enabled: false,
    },
    {
      id: "r2",
      pipelineId: "p1",
      stageId: "s2",
      eventName: "Purchase",
      includeDealValue: true,
      enabled: true,
    },
  ];

  assert.equal(resolveCrmStageMapping(mappings, "p1", "s1"), null);
  assert.deepEqual(resolveCrmStageMapping(mappings, "p1", "s2"), mappings[1]);
  assert.equal(resolveCrmStageMapping(mappings, "p2", "s2"), null);

  assert.equal(isValidMetaEventName("QualifiedLead"), true);
  assert.equal(isValidMetaEventName("High_Value-Lead2"), true);
  assert.equal(isValidMetaEventName("1Invalid"), false);
  assert.equal(isValidMetaEventName("Has Space"), false);
  assert.equal(isValidMetaEventName("Bad$Name"), false);
  assert.equal(isValidMetaEventName(""), false);
});

test("normalizeDealCurrency and normalizeDealValue validate values safely", () => {
  assert.equal(normalizeDealCurrency("eur"), "EUR");
  assert.equal(normalizeDealCurrency("usd ", "EUR"), "USD");
  assert.equal(normalizeDealCurrency("INVALID", "CZK"), "CZK");
  assert.equal(normalizeDealCurrency(null, "PLN"), "PLN");

  assert.equal(normalizeDealValue(123.456), 123.46);
  assert.equal(normalizeDealValue("99,5"), 99.5);
  assert.equal(normalizeDealValue(0), null);
  assert.equal(normalizeDealValue(-10), null);
  assert.equal(normalizeDealValue("abc"), null);
});

test("toCrmMetaCapiClientSummary never exposes tokenEncrypted or raw token", () => {
  const stored = normalizeCrmMetaCapiConfig({
    enabled: true,
    pixel_id: "123456789012345",
    token_encrypted: "enc:v1:iv:tag:ciphertext",
    token_last4: "ABCD",
    test_event_code: "TEST777",
    default_currency: "czk",
    stage_mappings: [
      {
        id: "r1",
        pipelineId: "p1",
        stageId: "s1",
        eventName: "Purchase",
        enabled: true,
      },
    ],
  });

  const summary = toCrmMetaCapiClientSummary(stored);
  assert.deepEqual(summary, {
    enabled: true,
    pixelId: "123456789012345",
    hasToken: true,
    tokenLast4: "ABCD",
    testEventCode: "TEST777",
    defaultCurrency: "CZK",
    stageMappings: [
      {
        id: "r1",
        pipelineId: "p1",
        stageId: "s1",
        eventName: "Purchase",
        includeDealValue: true,
        enabled: true,
      },
    ],
  });

  const json = JSON.stringify(summary);
  assert.equal(json.includes("tokenEncrypted"), false);
  assert.equal(json.includes("token_encrypted"), false);
  assert.equal(json.includes("enc:v1:"), false);
});
