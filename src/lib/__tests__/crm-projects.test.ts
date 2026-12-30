import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeStageHexColor } from "../crm/color";
import { computeStageStatsAndKpi, normalizeDefaultCurrency } from "../crm/normalize";
import {
  applyProjectDealDeltaToKpi,
  applySalesPaidDeltaToKpi,
  buildHandoffProjectData,
  canTransferDealBetweenPipelines,
  computeChecklistProgress,
  computePaymentSummary,
  computeProjectDeadlineState,
  computeProjectsBoardSummary,
  filterPipelinesByKind,
  formatMultiCurrencyAmounts,
  getLocalIsoDate,
  getProjectPipelinePreset,
  isFutureIsoDate,
  isProjectPipeline,
  normalizePaymentNote,
  resolveMaxAllowedPaidDate,
  resolveWinHandoffFlow,
  validatePaymentDate,
} from "../crm/projects";
import type { CrmDeal, CrmPipeline } from "../crm/types";

function makePipeline(overrides: Partial<CrmPipeline>): CrmPipeline {
  return {
    id: overrides.id ?? "11111111-1111-4111-8111-111111111111",
    userId: "u1",
    name: overrides.name ?? "Pipeline",
    isDefault: overrides.isDefault ?? false,
    position: overrides.position ?? 0,
    lostReasons: [],
    kind: overrides.kind ?? "sales",
    handoffEnabled: overrides.handoffEnabled ?? false,
    handoffMode: overrides.handoffMode ?? "ask_if_multiple",
    handoffTargetPipelineId: overrides.handoffTargetPipelineId ?? null,
    handoffTargetStageId: overrides.handoffTargetStageId ?? null,
    handoffCopyFiles: overrides.handoffCopyFiles ?? true,
    defaultChecklist: overrides.defaultChecklist ?? [],
    stages: overrides.stages ?? [],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function makeDeal(overrides: Partial<CrmDeal> = {}): CrmDeal {
  return {
    id: overrides.id ?? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    userId: overrides.userId ?? "u1",
    pipelineId: overrides.pipelineId ?? "11111111-1111-4111-8111-111111111111",
    stageId: overrides.stageId ?? "stage-won",
    contactId: overrides.contactId ?? "contact-1",
    legacyLeadId: overrides.legacyLeadId ?? "legacy-1",
    agentId: overrides.agentId ?? "agent-1",
    agentName: overrides.agentName ?? "Qualify Bot",
    title: overrides.title ?? "Kitchen renovation — Jozef",
    amount: overrides.amount ?? 10000,
    currency: overrides.currency ?? "EUR",
    position: 0,
    source: overrides.source ?? "quiz",
    sourceLabel: overrides.sourceLabel ?? "Quiz Bratislava",
    utm: overrides.utm ?? { utm_source: "meta" },
    answers: overrides.answers ?? {
      items: [{ questionId: "q1", questionTitle: "Area", answerText: "25 m2" }],
    },
    notes: overrides.notes ?? "Call after 18:00",
    tags: overrides.tags ?? ["vip", "kitchen"],
    lostReason: null,
    closedAt: "2026-12-20T12:00:00.000Z",
    nextTaskAt: null,
    conversationId: overrides.conversationId ?? "conv-1",
    ownerId: overrides.ownerId ?? "owner-1",
    ownerName: overrides.ownerName ?? "Sergey",
    customFields: overrides.customFields ?? { floor: 3 },
    paymentSummary: overrides.paymentSummary ?? null,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-20T12:00:00.000Z",
    contact: overrides.contact ?? null,
  };
}

describe("crm projects domain helpers", () => {
  it("filters pipelines strictly by sales vs projects kind", () => {
    const sales = makePipeline({ id: "p1", kind: "sales", isDefault: true });
    const proj = makePipeline({ id: "p2", kind: "projects" });
    const legacySales = { ...makePipeline({ id: "p3" }), kind: "sales" as const };

    assert.deepEqual(
      filterPipelinesByKind([sales, proj, legacySales], "sales").map((p) => p.id),
      ["p1", "p3"],
    );
    assert.deepEqual(
      filterPipelinesByKind([sales, proj, legacySales], "projects").map((p) => p.id),
      ["p2"],
    );
    assert.equal(isProjectPipeline(proj), true);
    assert.equal(isProjectPipeline(sales), false);
    assert.equal(isProjectPipeline(null), false);
  });

  it("computes payment summary for advance, milestone, remainder, and overdue installments", () => {
    const summary = computePaymentSummary(
      10000,
      [
        { amount: 3000, status: "paid", dueDate: "2026-12-01" },
        { amount: 2000, status: "planned", dueDate: "2026-12-10" }, // overdue
        { amount: 5000, status: "planned", dueDate: "2027-01-15" },
      ],
      "2026-12-30",
    );

    assert.equal(summary.contractAmount, 10000);
    assert.equal(summary.hasContractAmount, true);
    assert.equal(summary.plannedTotal, 10000);
    assert.equal(summary.paidTotal, 3000);
    assert.equal(summary.remainingAmount, 7000);
    assert.equal(summary.unallocatedAmount, 0);
    assert.equal(summary.paidPct, 30);
    assert.equal(summary.overduePaymentsCount, 1);
  });

  it("handles overpayment and zero contract amount without fake 100%", () => {
    const overpaid = computePaymentSummary(
      1000,
      [{ amount: 1200, status: "paid", dueDate: "2026-12-01" }],
      "2026-12-30",
    );
    assert.equal(overpaid.hasContractAmount, true);
    assert.equal(overpaid.remainingAmount, 0);
    assert.equal(overpaid.unallocatedAmount, 0);
    assert.equal(overpaid.paidPct, 100);
    assert.equal(overpaid.overduePaymentsCount, 0);

    const zeroContract = computePaymentSummary(0, [], "2026-12-30");
    assert.equal(zeroContract.contractAmount, 0);
    assert.equal(zeroContract.hasContractAmount, false);
    assert.equal(zeroContract.paidTotal, 0);
    assert.equal(zeroContract.remainingAmount, 0);
    assert.equal(zeroContract.paidPct, null);
    assert.equal(zeroContract.unallocatedAmount, 0);

    const zeroContractWithPaid = computePaymentSummary(
      0,
      [{ amount: 2500, status: "paid", dueDate: null }],
      "2026-12-30",
    );
    assert.equal(zeroContractWithPaid.hasContractAmount, false);
    assert.equal(zeroContractWithPaid.paidTotal, 2500);
    assert.equal(zeroContractWithPaid.paidPct, null);
    assert.equal(zeroContractWithPaid.remainingAmount, 0);
  });

  it("computes checklist progress for empty, partial, and complete checklists", () => {
    assert.deepEqual(computeChecklistProgress([]), { done: 0, total: 0, pct: 0 });
    assert.deepEqual(
      computeChecklistProgress([{ isDone: true }, { isDone: false }, { isDone: true }, { isDone: false }]),
      { done: 2, total: 4, pct: 50 },
    );
    assert.deepEqual(
      computeChecklistProgress([{ isDone: true }, { isDone: true }]),
      { done: 2, total: 2, pct: 100 },
    );
  });

  it("computes project deadline states and never marks completed projects overdue", () => {
    assert.deepEqual(computeProjectDeadlineState(null, false, "2026-12-30"), {
      state: "none",
      daysDelta: null,
    });
    assert.deepEqual(computeProjectDeadlineState("2027-01-10", false, "2026-12-30"), {
      state: "on_track",
      daysDelta: 11,
    });
    assert.deepEqual(computeProjectDeadlineState("2027-01-02", false, "2026-12-30"), {
      state: "due_soon",
      daysDelta: 3,
    });
    assert.deepEqual(computeProjectDeadlineState("2026-12-30", false, "2026-12-30"), {
      state: "due_soon",
      daysDelta: 0,
    });
    assert.deepEqual(computeProjectDeadlineState("2026-12-28", false, "2026-12-30"), {
      state: "overdue",
      daysDelta: -2,
    });
    assert.deepEqual(computeProjectDeadlineState("2026-12-20", true, "2026-12-30"), {
      state: "completed",
      daysDelta: -10,
    });
  });

  it("builds handoff project data without mutating the source deal", () => {
    const sourceDeal = makeDeal();
    const originalTagsRef = sourceDeal.tags;
    const originalUtmRef = sourceDeal.utm;
    const originalAnswersItemsRef = sourceDeal.answers.items;

    const projectData = buildHandoffProjectData({
      sourceDeal,
      targetPipelineId: "22222222-2222-4222-8222-222222222222",
      targetStageId: "stage-proj-1",
      todayIso: "2026-12-30",
    });

    assert.equal(projectData.pipeline_id, "22222222-2222-4222-8222-222222222222");
    assert.equal(projectData.stage_id, "stage-proj-1");
    assert.equal(projectData.source_deal_id, sourceDeal.id);
    assert.equal(projectData.legacy_lead_id, null);
    assert.equal(projectData.contact_id, sourceDeal.contactId);
    assert.equal(projectData.conversation_id, sourceDeal.conversationId);
    assert.equal(projectData.amount, 10000);
    assert.equal(projectData.currency, "EUR");
    assert.equal(projectData.owner_id, "owner-1");
    assert.equal(projectData.project_start_date, "2026-12-30");
    assert.equal(projectData.closed_at, null);

    // Ensure cloned nested objects do not mutate source deal
    (projectData.tags as string[]).push("project-tag");
    (projectData.utm as Record<string, string>).utm_campaign = "changed";
    assert.deepEqual(sourceDeal.tags, ["vip", "kitchen"]);
    assert.equal(sourceDeal.utm.utm_campaign, undefined);
    assert.equal(sourceDeal.tags, originalTagsRef);
    assert.equal(sourceDeal.utm, originalUtmRef);
    assert.equal(sourceDeal.answers.items, originalAnswersItemsRef);
  });

  it("exposes localized presets for ru, en, and sk", () => {
    for (const locale of ["ru", "en", "sk"] as const) {
      const preset = getProjectPipelinePreset("construction", locale);
      assert.ok(preset);
      assert.ok(preset.name.length > 0);
      assert.ok(preset.stages.some((s) => s.stageType === "active"));
      assert.ok(preset.stages.some((s) => s.stageType === "won"));
      assert.ok(preset.stages.some((s) => s.stageType === "lost"));
      assert.equal(preset.defaultChecklist.length, 6);
    }
  });

  it("normalizes and validates stage HEX colors", () => {
    assert.equal(normalizeStageHexColor("#2563eb"), "#2563EB");
    assert.equal(normalizeStageHexColor("2563EB"), "#2563EB");
    assert.equal(normalizeStageHexColor("  #f0a  "), "#FF00AA");
    assert.equal(normalizeStageHexColor("09c"), "#0099CC");
    assert.equal(normalizeStageHexColor(""), null);
    assert.equal(normalizeStageHexColor("#12345"), null);
    assert.equal(normalizeStageHexColor("zzzzzz"), null);
    assert.equal(normalizeStageHexColor("blue"), null);
    assert.equal(normalizeStageHexColor(null), null);
  });

  it("computes and updates project KPI summary live via delta helper", () => {
    const activeIds = new Set(["s-active-1", "s-active-2"]);
    const baseDeal = {
      id: "p1",
      stageId: "s-active-1",
      amount: 1000,
      closedAt: null,
      projectDueDate: "2026-12-20",
      paymentSummary: computePaymentSummary(1000, [], "2026-12-30"),
    } as unknown as CrmDeal;

    const deal2 = {
      id: "p2",
      stageId: "s-active-2",
      amount: 500,
      closedAt: null,
      projectDueDate: "2027-01-15",
      paymentSummary: computePaymentSummary(
        500,
        [{ amount: 200, status: "paid", dueDate: null }],
        "2026-12-30",
      ),
    } as unknown as CrmDeal;

    let kpi = computeProjectsBoardSummary([baseDeal, deal2], activeIds, "2026-12-30");
    assert.equal(kpi.activeCount, 2);
    assert.equal(kpi.contractAmount, 1500);
    assert.equal(kpi.paidAmount, 200);
    assert.equal(kpi.remainingAmount, 1300);
    assert.equal(kpi.overdueCount, 1);

    // Mark p1 fully paid -> paidAmount jumps to 1200, remaining drops to 300
    const p1Paid = {
      ...baseDeal,
      paymentSummary: computePaymentSummary(
        1000,
        [{ amount: 1000, status: "paid", dueDate: null }],
        "2026-12-30",
      ),
    } as unknown as CrmDeal;
    kpi = applyProjectDealDeltaToKpi(kpi, baseDeal, p1Paid, activeIds, "2026-12-30");
    assert.equal(kpi.activeCount, 2);
    assert.equal(kpi.contractAmount, 1500);
    assert.equal(kpi.paidAmount, 1200);
    assert.equal(kpi.remainingAmount, 300);
    assert.equal(kpi.overdueCount, 1);

    // Increase p2 contract amount 500 -> 800
    const p2Bigger = {
      ...deal2,
      amount: 800,
      paymentSummary: computePaymentSummary(
        800,
        [{ amount: 200, status: "paid", dueDate: null }],
        "2026-12-30",
      ),
    } as unknown as CrmDeal;
    kpi = applyProjectDealDeltaToKpi(kpi, deal2, p2Bigger, activeIds, "2026-12-30");
    assert.equal(kpi.activeCount, 2);
    assert.equal(kpi.contractAmount, 1800);
    assert.equal(kpi.paidAmount, 1200);
    assert.equal(kpi.remainingAmount, 600);
    assert.equal(kpi.overdueCount, 1);

    // Move overdue p1 to won stage -> activeCount drops to 1, overdueCount to 0
    const p1Won = { ...p1Paid, stageId: "s-won", closedAt: "2026-12-30T10:00:00Z" } as unknown as CrmDeal;
    kpi = applyProjectDealDeltaToKpi(kpi, p1Paid, p1Won, activeIds, "2026-12-30");
    assert.equal(kpi.activeCount, 1);
    assert.equal(kpi.contractAmount, 800);
    assert.equal(kpi.paidAmount, 200);
    assert.equal(kpi.remainingAmount, 600);
    assert.equal(kpi.overdueCount, 0);
  });

  it("groups and formats mixed currencies separately without blindly summing them", () => {
    const activeIds = new Set(["s-active"]);
    const eurDeal = {
      id: "e1",
      stageId: "s-active",
      amount: 4200,
      currency: "EUR",
      closedAt: null,
      projectDueDate: null,
      paymentSummary: computePaymentSummary(4200, [{ amount: 1200, status: "paid" }], "2026-12-30"),
    } as unknown as CrmDeal;
    const usdDeal = {
      id: "u1",
      stageId: "s-active",
      amount: 1500,
      currency: "USD",
      closedAt: null,
      projectDueDate: null,
      paymentSummary: computePaymentSummary(1500, [{ amount: 500, status: "paid" }], "2026-12-30"),
    } as unknown as CrmDeal;

    const kpi = computeProjectsBoardSummary([eurDeal, usdDeal], activeIds, "2026-12-30");
    assert.deepEqual(kpi.contractByCurrency, { EUR: 4200, USD: 1500 });
    assert.deepEqual(kpi.paidByCurrency, { EUR: 1200, USD: 500 });
    assert.deepEqual(kpi.remainingByCurrency, { EUR: 3000, USD: 1000 });

    const formatted = formatMultiCurrencyAmounts(kpi.contractByCurrency, kpi.contractAmount, "USD");
    assert.ok(formatted.includes("€"));
    assert.ok(formatted.includes("$"));
    assert.ok(formatted.includes(" · "));

    const switched = applyProjectDealDeltaToKpi(
      kpi,
      usdDeal,
      { ...usdDeal, currency: "EUR" },
      activeIds,
      "2026-12-30",
    );
    assert.deepEqual(switched.contractByCurrency, { EUR: 5700 });
    assert.deepEqual(switched.paidByCurrency, { EUR: 1700 });
  });

  it("normalizes default CRM currency and payment notes cleanly", () => {
    assert.equal(normalizeDefaultCurrency("eur"), "EUR");
    assert.equal(normalizeDefaultCurrency("czk"), "CZK");
    assert.equal(normalizeDefaultCurrency("pln"), "PLN");
    assert.equal(normalizeDefaultCurrency("uah"), "UAH");
    assert.equal(normalizeDefaultCurrency("gbp"), "GBP");
    assert.equal(normalizeDefaultCurrency("xyz"), "USD");
    assert.equal(normalizeDefaultCurrency(null, "EUR"), "EUR");

    assert.equal(normalizePaymentNote("  Оплачено картой  "), "Оплачено картой");
    assert.equal(normalizePaymentNote("   "), null);
    assert.equal(normalizePaymentNote(null), null);
    assert.equal(normalizePaymentNote("a".repeat(600))?.length, 500);
  });

  it("resolves win handoff flow across pipeline counts, modes, and automated transitions", () => {
    const salesAsk = makePipeline({
      id: "sales-1",
      kind: "sales",
      handoffEnabled: true,
      handoffMode: "ask_if_multiple",
    });
    const salesAuto = makePipeline({
      id: "sales-2",
      kind: "sales",
      handoffEnabled: true,
      handoffMode: "auto_default",
    });
    const salesOff = makePipeline({
      id: "sales-3",
      kind: "sales",
      handoffEnabled: false,
      handoffMode: "ask_if_multiple",
    });
    const proj1 = makePipeline({ id: "proj-1", kind: "projects" });
    const proj2 = makePipeline({ id: "proj-2", kind: "projects" });

    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesAsk,
        projectPipelines: [],
        alreadyHasLinkedProject: false,
      }),
      "none",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesAsk,
        projectPipelines: [proj1],
        alreadyHasLinkedProject: false,
      }),
      "auto",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesAsk,
        projectPipelines: [proj1, proj2],
        alreadyHasLinkedProject: false,
      }),
      "prompt",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesAuto,
        projectPipelines: [proj1, proj2],
        alreadyHasLinkedProject: false,
      }),
      "auto",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesAsk,
        projectPipelines: [proj1, proj2],
        alreadyHasLinkedProject: false,
        isAutomatedTransition: true,
      }),
      "auto",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesAsk,
        projectPipelines: [proj1, proj2],
        alreadyHasLinkedProject: true,
      }),
      "none",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: salesOff,
        projectPipelines: [proj1, proj2],
        alreadyHasLinkedProject: false,
      }),
      "none",
    );
    assert.equal(
      resolveWinHandoffFlow({
        sourcePipeline: proj1,
        projectPipelines: [proj1, proj2],
        alreadyHasLinkedProject: false,
      }),
      "none",
    );
  });

  it("allows pipeline transfers only within the same pipeline kind", () => {
    const sales1 = makePipeline({ id: "s1", kind: "sales" });
    const sales2 = makePipeline({ id: "s2", kind: "sales" });
    const proj1 = makePipeline({ id: "p1", kind: "projects" });
    const proj2 = makePipeline({ id: "p2", kind: "projects" });

    assert.deepEqual(canTransferDealBetweenPipelines(proj1, proj2), { allowed: true });
    assert.deepEqual(canTransferDealBetweenPipelines(sales1, sales2), { allowed: true });
    assert.deepEqual(canTransferDealBetweenPipelines(sales1, proj1), {
      allowed: false,
      reason: "kind_mismatch",
    });
    assert.deepEqual(canTransferDealBetweenPipelines(proj1, sales1), {
      allowed: false,
      reason: "kind_mismatch",
    });
    assert.deepEqual(canTransferDealBetweenPipelines(proj1, proj1), {
      allowed: false,
      reason: "same_pipeline",
    });
    assert.deepEqual(canTransferDealBetweenPipelines(null, proj1), {
      allowed: false,
      reason: "missing_pipeline",
    });
  });

  it("validates payment dates with timezone safety and rejects future paid_at", () => {
    const sample = new Date(2026, 11, 30, 0, 30, 0);
    assert.equal(getLocalIsoDate(sample), "2026-12-30");

    assert.equal(isFutureIsoDate("2026-12-31", "2026-12-30"), true);
    assert.equal(isFutureIsoDate("2026-12-30", "2026-12-30"), false);
    assert.equal(isFutureIsoDate("2026-12-29", "2026-12-30"), false);
    assert.equal(isFutureIsoDate(null, "2026-12-30"), false);

    // Server UTC is 2026-12-30 22:00Z, client in UTC+4 is already on 2026-12-31
    const serverNow = new Date("2026-12-30T22:00:00.000Z");
    assert.equal(resolveMaxAllowedPaidDate("2026-12-31", serverNow), "2026-12-31");
    assert.deepEqual(
      validatePaymentDate({
        status: "paid",
        paidAt: "2026-12-31",
        clientToday: "2026-12-31",
        now: serverNow,
      }),
      { ok: true },
    );

    // Tampered clientToday far in future is clamped to +1 day from server UTC
    assert.equal(resolveMaxAllowedPaidDate("2030-01-01", serverNow), "2026-12-31");
    assert.deepEqual(
      validatePaymentDate({
        status: "paid",
        paidAt: "2027-01-01",
        clientToday: "2030-01-01",
        now: serverNow,
      }),
      { ok: false, code: "PAID_DATE_IN_FUTURE", maxAllowedDate: "2026-12-31" },
    );

    // Missing clientToday uses UTC+14 upper bound
    assert.equal(resolveMaxAllowedPaidDate(undefined, serverNow), "2026-12-31");
    assert.deepEqual(
      validatePaymentDate({
        status: "paid",
        paidAt: "2027-01-02",
        now: serverNow,
      }),
      { ok: false, code: "PAID_DATE_IN_FUTURE", maxAllowedDate: "2026-12-31" },
    );

    // Future dates are always allowed for planned payments
    assert.deepEqual(
      validatePaymentDate({
        status: "planned",
        paidAt: "2027-06-01",
        clientToday: "2026-12-30",
        now: serverNow,
      }),
      { ok: true },
    );
  });

  it("computes and updates sales paidByCurrency across active and won stages excluding lost", () => {
    const stages = [
      { id: "s-new", userId: "u1", pipelineId: "p1", name: "New", color: "#2563eb", stageType: "active" as const, position: 0, createdAt: "" },
      { id: "s-work", userId: "u1", pipelineId: "p1", name: "Work", color: "#d97706", stageType: "active" as const, position: 1, createdAt: "" },
      { id: "s-won", userId: "u1", pipelineId: "p1", name: "Won", color: "#059669", stageType: "won" as const, position: 2, createdAt: "" },
      { id: "s-lost", userId: "u1", pipelineId: "p1", name: "Lost", color: "#71717a", stageType: "lost" as const, position: 3, createdAt: "" },
    ];
    const paidByDealId = new Map<string, number>([
      ["d1", 1200],
      ["d2", 800],
      ["d3", 1500],
      ["d4", 9999], // lost -> excluded
    ]);

    const { kpi } = computeStageStatsAndKpi(
      [
        { id: "d1", stage_id: "s-new", amount: 3000, currency: "EUR" },
        { id: "d2", stage_id: "s-work", amount: 2000, currency: "USD" },
        { id: "d3", stage_id: "s-won", amount: 1500, currency: "EUR" },
        { id: "d4", stage_id: "s-lost", amount: 9999, currency: "USD" },
      ],
      stages,
      paidByDealId,
    );

    assert.equal(kpi.paidAmount, 3500);
    assert.deepEqual(kpi.paidByCurrency, { EUR: 2700, USD: 800 });

    const lostStageIds = new Set(["s-lost"]);
    const d1Before = makeDeal({
      id: "d1",
      stageId: "s-new",
      currency: "EUR",
      paymentSummary: computePaymentSummary(3000, [{ amount: 1200, status: "paid" }], "2026-12-30"),
    });
    const d1AfterPay = makeDeal({
      id: "d1",
      stageId: "s-new",
      currency: "EUR",
      paymentSummary: computePaymentSummary(3000, [{ amount: 1700, status: "paid" }], "2026-12-30"),
    });
    const afterAdd = applySalesPaidDeltaToKpi(kpi, d1Before, d1AfterPay, lostStageIds, "USD");
    assert.deepEqual(afterAdd.paidByCurrency, { EUR: 3200, USD: 800 });
    assert.equal(afterAdd.paidAmount, 4000);

    // Move paid deal to lost -> subtracts from paidByCurrency
    const d1Lost = makeDeal({
      ...d1AfterPay,
      stageId: "s-lost",
    });
    const afterLost = applySalesPaidDeltaToKpi(afterAdd, d1AfterPay, d1Lost, lostStageIds, "USD");
    assert.deepEqual(afterLost.paidByCurrency, { EUR: 1500, USD: 800 });
    assert.equal(afterLost.paidAmount, 2300);

    // Switch currency EUR -> USD on an active paid deal
    const d1Usd = makeDeal({
      ...d1AfterPay,
      currency: "USD",
    });
    const afterCurrencySwitch = applySalesPaidDeltaToKpi(afterAdd, d1AfterPay, d1Usd, lostStageIds, "USD");
    assert.deepEqual(afterCurrencySwitch.paidByCurrency, { EUR: 1500, USD: 2500 });
    assert.equal(afterCurrencySwitch.paidAmount, 4000);

    // Delete paid deal
    const afterDelete = applySalesPaidDeltaToKpi(afterAdd, d1AfterPay, null, lostStageIds, "USD");
    assert.deepEqual(afterDelete.paidByCurrency, { EUR: 1500, USD: 800 });
  });
});
