import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  IN_FILTER_SAFE_MAX,
  listDealsWithPaymentsCore,
  mapDealRowLean,
  stripLeanDealForTransport,
} from "@/lib/crm/core";
import { hydrateDealsProjectMetaCore } from "@/lib/crm/projects-server";

type Row = Record<string, unknown>;

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`PASS: ${name}`);
}

const USER_ID = "10000000-0000-4000-8000-000000000001";
const PIPE_ID = "20000000-0000-4000-8000-000000000001";
const STAGE_NEW = "30000000-0000-4000-8000-000000000001";
const STAGE_WORK = "30000000-0000-4000-8000-000000000002";
const STAGE_WON = "30000000-0000-4000-8000-000000000003";
const STAGE_LOST = "30000000-0000-4000-8000-000000000004";
const AGENT_ID = "40000000-0000-4000-8000-000000000001";

function dealUuid(n: number): string {
  return `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function contactUuid(n: number): string {
  return `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function createTrackingMockSupabase(db: Record<string, Row[]>) {
  const maxInBatchByTable: Record<string, number> = {};
  const queryCountsByTable: Record<string, number> = {};

  const client = {
    from(table: string) {
      queryCountsByTable[table] = (queryCountsByTable[table] ?? 0) + 1;
      let selectCols = "*";
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ col: string; asc: boolean }> = [];
      let limitVal: number | null = null;
      let rangeVal: [number, number] | null = null;

      const exec = async () => {
        let rows = (db[table] ?? []).filter((r) => filters.every((fn) => fn(r)));
        if (orders.length > 0) {
          rows = [...rows].sort((a, b) => {
            for (const o of orders) {
              const av = a[o.col];
              const bv = b[o.col];
              if (av === bv) continue;
              if (av == null) return 1;
              if (bv == null) return -1;
              if (typeof av === "number" && typeof bv === "number") {
                return o.asc ? av - bv : bv - av;
              }
              return o.asc
                ? String(av).localeCompare(String(bv))
                : String(bv).localeCompare(String(av));
            }
            return 0;
          });
        }
        if (rangeVal) {
          rows = rows.slice(rangeVal[0], rangeVal[1] + 1);
        } else if (limitVal !== null) {
          rows = rows.slice(0, limitVal);
        }

        const hydrated = rows.map((row) => {
          const copy: Row = { ...row };
          if (table === "crm_deals" && selectCols.includes("contact:crm_contacts")) {
            const cid = typeof copy.contact_id === "string" ? copy.contact_id : null;
            copy.contact = cid ? db.crm_contacts?.find((c) => c.id === cid) ?? null : null;
          }
          return copy;
        });
        return { data: hydrated, error: null };
      };

      const builder = {
        select(cols: string) {
          selectCols = cols;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        neq(col: string, val: unknown) {
          filters.push((r) => r[col] !== val);
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((r) => (val === null ? r[col] == null : r[col] === val));
          return builder;
        },
        not(col: string, op: string, val: unknown) {
          if (op === "is" && val === null) {
            filters.push((r) => r[col] != null);
          }
          return builder;
        },
        in(col: string, values: unknown[]) {
          maxInBatchByTable[table] = Math.max(maxInBatchByTable[table] ?? 0, values.length);
          const set = new Set(values);
          filters.push((r) => set.has(r[col]));
          return builder;
        },
        contains(col: string, values: unknown[]) {
          filters.push((r) => Array.isArray(r[col]) && values.every((v) => (r[col] as unknown[]).includes(v)));
          return builder;
        },
        gte(col: string, val: unknown) {
          filters.push((r) => r[col] != null && String(r[col]) >= String(val));
          return builder;
        },
        lte(col: string, val: unknown) {
          filters.push((r) => r[col] != null && String(r[col]) <= String(val));
          return builder;
        },
        lt(col: string, val: unknown) {
          filters.push((r) => r[col] != null && String(r[col]) < String(val));
          return builder;
        },
        or() {
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orders.push({ col, asc: opts?.ascending !== false });
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        range(from: number, to: number) {
          rangeVal = [from, to];
          return builder;
        },
        maybeSingle() {
          return exec().then((r) => ({ data: r.data[0] ?? null, error: r.error }));
        },
        then<TResult1 = Awaited<ReturnType<typeof exec>>, TResult2 = never>(
          onfulfilled?: ((value: Awaited<ReturnType<typeof exec>>) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return exec().then(onfulfilled, onrejected);
        },
      };
      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    maxInBatchByTable,
    queryCountsByTable,
  };
}

async function runTests() {
  // 1. Lean mapper + transport stripper drops heavy fields while preserving card/list contract
  {
    const leanDeal = mapDealRowLean(
      {
        id: dealUuid(1),
        pipeline_id: PIPE_ID,
        stage_id: STAGE_NEW,
        contact_id: contactUuid(1),
        agent_id: AGENT_ID,
        title: "Test Deal",
        amount: 1200,
        currency: "EUR",
        position: 0,
        source: "quiz",
        source_label: "Landing A",
        tags: ["vip"],
        answers: { items: [{ questionTitle: "Huge", answerText: "x".repeat(5000) }] },
        notes: "Very long note",
        utm: { utm_source: "meta" },
        custom_fields: { foo: "bar" },
        owner_id: null,
        owner_name: "Alex",
        next_task_at: "2026-12-31T12:00:00.000Z",
        created_at: "2026-12-30T10:00:00.000Z",
        updated_at: "2026-12-30T11:00:00.000Z",
        contact: {
          id: contactUuid(1),
          name: "Maria",
          phone: "+421900111222",
          email: null,
          company: "ACME",
          address: "Bratislava",
          telegram_handle: "maria_tg",
          custom_fields: { secret: "omit" },
        },
      },
      USER_ID,
    );

    assert.equal(leanDeal.userId, USER_ID);
    assert.deepEqual(leanDeal.answers, {});
    assert.deepEqual(leanDeal.utm, {});
    assert.equal(leanDeal.notes, null);
    assert.deepEqual(leanDeal.customFields, {});

    leanDeal.agentName = "AI Elena";
    leanDeal.paymentSummary = {
      contractAmount: 1200,
      hasContractAmount: true,
      plannedTotal: 1200,
      paidTotal: 400,
      remainingAmount: 800,
      paidPct: 33,
      overduePaymentsCount: 0,
      unallocatedAmount: 0,
    };

    const transport = stripLeanDealForTransport(leanDeal);
    assert.equal("answers" in transport, false);
    assert.equal("utm" in transport, false);
    assert.equal("notes" in transport, false);
    assert.equal("customFields" in transport, false);
    assert.equal("userId" in transport, false);
    assert.equal("ownerId" in transport, false);
    assert.equal(transport.title, "Test Deal");
    assert.equal(transport.amount, 1200);
    assert.equal(transport.currency, "EUR");
    assert.equal(transport.agentName, "AI Elena");
    assert.deepEqual(transport.paymentSummary, leanDeal.paymentSummary);
    const contact = transport.contact as Record<string, unknown>;
    assert.equal(contact.name, "Maria");
    assert.equal(contact.phone, "+421900111222");
    assert.equal("email" in contact, false);
    assert.equal("telegramHandle" in contact, false);
    assert.equal("customFields" in contact, false);
    pass("strips heavy fields while preserving card/list/payment/agent fields");
  }

  // 2. 160-deal pipeline exercises user-scoped meta path (no >100 .in() URLs) & keeps exact KPI/paidByCurrency/stageStats
  {
    const nowIso = "2026-12-30T10:00:00.000Z";
    const deals: Row[] = [];
    const contacts: Row[] = [];
    const payments: Row[] = [];
    const checklists: Row[] = [];

    for (let i = 1; i <= 150; i += 1) {
      const stageId = i <= 100 ? STAGE_NEW : STAGE_WORK;
      const currency = i % 2 === 0 ? "EUR" : "USD";
      contacts.push({
        id: contactUuid(i),
        user_id: USER_ID,
        name: `Client ${i}`,
        phone: `+421900${String(i).padStart(6, "0")}`,
        email: `c${i}@example.test`,
        company: null,
        address: null,
      });
      deals.push({
        id: dealUuid(i),
        user_id: USER_ID,
        pipeline_id: PIPE_ID,
        stage_id: stageId,
        contact_id: contactUuid(i),
        title: `Deal ${i}`,
        amount: 100,
        currency,
        position: i,
        source: "site",
        tags: [],
        answers: { items: [{ questionTitle: "Q", answerText: "heavy ".repeat(40) }] },
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    // Add 1 won deal (EUR 500) and 1 lost deal (USD 999 with a paid payment that MUST be excluded from KPI)
    deals.push({
      id: dealUuid(151),
      user_id: USER_ID,
      pipeline_id: PIPE_ID,
      stage_id: STAGE_WON,
      contact_id: null,
      title: "Won Deal",
      amount: 500,
      currency: "EUR",
      position: 151,
      source: "manual",
      tags: [],
      created_at: nowIso,
      updated_at: nowIso,
    });
    deals.push({
      id: dealUuid(152),
      user_id: USER_ID,
      pipeline_id: PIPE_ID,
      stage_id: STAGE_LOST,
      contact_id: null,
      title: "Lost Deal",
      amount: 999,
      currency: "USD",
      position: 152,
      source: "manual",
      tags: [],
      created_at: nowIso,
      updated_at: nowIso,
    });

    // Intermediate payments on active deals + won deal + lost deal
    payments.push(
      { deal_id: dealUuid(1), user_id: USER_ID, amount: 40, status: "paid", due_date: null }, // USD active
      { deal_id: dealUuid(2), user_id: USER_ID, amount: 60, status: "paid", due_date: null }, // EUR active
      { deal_id: dealUuid(2), user_id: USER_ID, amount: 25, status: "planned", due_date: null }, // planned - excluded
      { deal_id: dealUuid(151), user_id: USER_ID, amount: 500, status: "paid", due_date: null }, // EUR won
      { deal_id: dealUuid(152), user_id: USER_ID, amount: 999, status: "paid", due_date: null }, // USD lost - excluded!
    );
    checklists.push({ deal_id: dealUuid(1), user_id: USER_ID, is_done: true });

    const { supabase, maxInBatchByTable, queryCountsByTable } = createTrackingMockSupabase({
      crm_pipelines: [
        {
          id: PIPE_ID,
          user_id: USER_ID,
          name: "Sales",
          is_default: true,
          position: 0,
          kind: "sales",
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      crm_stages: [
        { id: STAGE_NEW, user_id: USER_ID, pipeline_id: PIPE_ID, name: "New", color: "#2563eb", stage_type: "active", position: 0, created_at: nowIso },
        { id: STAGE_WORK, user_id: USER_ID, pipeline_id: PIPE_ID, name: "Work", color: "#d97706", stage_type: "active", position: 1, created_at: nowIso },
        { id: STAGE_WON, user_id: USER_ID, pipeline_id: PIPE_ID, name: "Won", color: "#059669", stage_type: "won", position: 2, created_at: nowIso },
        { id: STAGE_LOST, user_id: USER_ID, pipeline_id: PIPE_ID, name: "Lost", color: "#737373", stage_type: "lost", position: 3, created_at: nowIso },
      ],
      crm_contacts: contacts,
      crm_deals: deals,
      crm_deal_payments: payments,
      crm_deal_checklist_items: checklists,
    });

    const { result, preloadedPayments } = await listDealsWithPaymentsCore(supabase, USER_ID, {
      pipelineId: PIPE_ID,
      view: "kanban",
      status: "open",
      limit: 1000,
    });

    assert.equal(result.deals.length, 150);
    assert.equal(result.stageStats[STAGE_NEW]?.count, 100);
    assert.equal(result.stageStats[STAGE_WORK]?.count, 50);
    assert.equal(result.stageStats[STAGE_WON]?.count, 1);
    assert.equal(result.stageStats[STAGE_LOST]?.count, 1);
    assert.equal(result.kpi.totalActiveCount, 150);
    assert.equal(result.kpi.totalActiveAmount, 15000);
    assert.deepEqual(result.kpi.activeAmountsByCurrency, { USD: 7500, EUR: 7500 });
    assert.deepEqual(result.kpi.wonAmountsByCurrency, { EUR: 500 });
    assert.equal(result.kpi.paidAmount, 600);
    assert.deepEqual(result.kpi.paidByCurrency, { USD: 40, EUR: 560 });

    const hydrated = await hydrateDealsProjectMetaCore(
      supabase,
      USER_ID,
      result.deals,
      [result.pipeline],
      { preloadedPayments },
    );

    const deal1 = hydrated.find((d) => d.id === dealUuid(1));
    const deal2 = hydrated.find((d) => d.id === dealUuid(2));
    assert.equal(deal1?.paymentSummary?.paidTotal, 40);
    assert.equal(deal1?.checklistProgress?.done, 1);
    assert.equal(deal1?.checklistProgress?.total, 1);
    assert.equal(deal2?.paymentSummary?.paidTotal, 60);
    assert.equal(deal2?.paymentSummary?.plannedTotal, 85);

    // Confirm crm_deal_payments was fetched ONCE (no duplicate query) and never used >100 .in() UUIDs
    assert.equal(queryCountsByTable.crm_deal_payments, 1);
    for (const [tbl, maxLen] of Object.entries(maxInBatchByTable)) {
      assert.ok(maxLen <= IN_FILTER_SAFE_MAX, `${tbl} used .in(${maxLen}) > ${IN_FILTER_SAFE_MAX}`);
    }
    pass("handles 150+ deals with single user-scoped payments query and exact KPI/paidByCurrency/stageStats");
  }

  console.log(`\nALL ${passed} CRM KANBAN PERF TESTS PASSED`);
}

void runTests();
