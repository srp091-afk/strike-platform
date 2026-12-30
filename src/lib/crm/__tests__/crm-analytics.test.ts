import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { computeCrmAnalytics } from "@/lib/crm/analytics";
import type { CrmPipeline } from "@/lib/crm/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PIPE_ID = "22222222-2222-4222-8222-222222222222";
const S_NEW = "33333333-3333-4333-8333-333333333301";
const S_WORK = "33333333-3333-4333-8333-333333333302";
const S_WON = "33333333-3333-4333-8333-333333333303";
const S_LOST = "33333333-3333-4333-8333-333333333304";
const OWNER_1 = "44444444-4444-4444-8444-444444444401";
const AGENT_1 = "55555555-5555-4555-8555-555555555501";

const PIPELINE: CrmPipeline = {
  id: PIPE_ID,
  userId: USER_ID,
  name: "Sales",
  isDefault: true,
  position: 0,
  lostReasons: ["Expensive"],
  kind: "sales",
  handoffEnabled: false,
  handoffMode: "ask_if_multiple",
  handoffTargetPipelineId: null,
  handoffTargetStageId: null,
  handoffCopyFiles: true,
  defaultChecklist: [],
  stages: [
    { id: S_NEW, userId: USER_ID, pipelineId: PIPE_ID, name: "New", color: "#2563eb", stageType: "active", position: 0, createdAt: "" },
    { id: S_WORK, userId: USER_ID, pipelineId: PIPE_ID, name: "In progress", color: "#d97706", stageType: "active", position: 1, createdAt: "" },
    { id: S_WON, userId: USER_ID, pipelineId: PIPE_ID, name: "Won", color: "#059669", stageType: "won", position: 2, createdAt: "" },
    { id: S_LOST, userId: USER_ID, pipelineId: PIPE_ID, name: "Lost", color: "#cf0234", stageType: "lost", position: 3, createdAt: "" },
  ],
  createdAt: "",
  updatedAt: "",
};

describe("crm analytics multi-currency and intermediate payments", () => {
  it("groups EUR and USD amounts separately without blind FX mixing and counts paid deposits across active and won stages", () => {
    const paidByDealId = new Map<string, number>([
      ["d-open-eur", 600], // intermediate stage deposit
      ["d-won-eur", 4200],
      ["d-won-usd", 1500],
      ["d-lost-usd", 900], // excluded from paid totals
    ]);

    const res = computeCrmAnalytics({
      pipeline: PIPELINE,
      period: "30d",
      paidByDealId,
      deals: [
        {
          id: "d-won-eur",
          stageId: S_WON,
          amount: 4200,
          currency: "EUR",
          source: "quiz",
          lostReason: null,
          ownerId: OWNER_1,
          ownerName: "Elena",
          agentId: AGENT_1,
          agentName: "Qualifier",
          createdAt: "2026-12-01T10:00:00.000Z",
          closedAt: "2026-12-03T10:00:00.000Z",
        },
        {
          id: "d-won-usd",
          stageId: S_WON,
          amount: 1500,
          currency: "USD",
          source: "quiz",
          lostReason: null,
          ownerId: OWNER_1,
          ownerName: "Elena",
          agentId: AGENT_1,
          agentName: "Qualifier",
          createdAt: "2026-12-02T10:00:00.000Z",
          closedAt: "2026-12-04T10:00:00.000Z",
        },
        {
          id: "d-open-eur",
          stageId: S_WORK,
          amount: 2000,
          currency: "EUR",
          source: "site",
          lostReason: null,
          ownerId: OWNER_1,
          ownerName: "Elena",
          agentId: AGENT_1,
          agentName: "Qualifier",
          createdAt: "2026-12-05T10:00:00.000Z",
          closedAt: null,
        },
        {
          id: "d-lost-usd",
          stageId: S_LOST,
          amount: 900,
          currency: "USD",
          source: "site",
          lostReason: "Expensive",
          ownerId: OWNER_1,
          ownerName: "Elena",
          agentId: null,
          agentName: null,
          createdAt: "2026-12-06T10:00:00.000Z",
          closedAt: "2026-12-07T10:00:00.000Z",
        },
      ],
    });

    assert.deepEqual(res.summary.wonByCurrency, { EUR: 4200, USD: 1500 });
    assert.deepEqual(res.summary.avgCheckByCurrency, { EUR: 4200, USD: 1500 });
    assert.deepEqual(res.summary.openByCurrency, { EUR: 2000 });
    assert.deepEqual(res.summary.lostByCurrency, { USD: 900 });
    assert.deepEqual(res.summary.paidByCurrency, { EUR: 4800, USD: 1500 });
    assert.equal(res.summary.paidAmount, 6300);
    assert.equal(res.summary.paidDealsCount, 3);

    const wonStage = res.funnelStages.find((s) => s.stageId === S_WON);
    const workStage = res.funnelStages.find((s) => s.stageId === S_WORK);
    assert.deepEqual(wonStage?.currentByCurrency, { EUR: 4200, USD: 1500 });
    assert.deepEqual(workStage?.currentByCurrency, { EUR: 2000 });

    assert.deepEqual(res.lostReasons[0]?.byCurrency, { USD: 900 });
    assert.deepEqual(res.bySource.find((s) => s.source === "quiz")?.wonByCurrency, {
      EUR: 4200,
      USD: 1500,
    });
    assert.deepEqual(res.byOwner[0]?.wonByCurrency, { EUR: 4200, USD: 1500 });
    assert.deepEqual(res.byAgent[0]?.wonByCurrency, { EUR: 4200, USD: 1500 });
  });
});
