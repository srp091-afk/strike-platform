import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { computeCrmAnalytics } from "@/lib/crm/analytics";
import { listDealsCore } from "@/lib/crm/core";
import { countActivePopoverFilters, filterDeals } from "@/lib/crm/deal-filters";
import {
  DEFAULT_SITE_CRM_CONFIG,
  normalizeSiteCrmConfig,
  resolveSiteCrmTarget,
  routeSiteLeadToCrmCore,
  serializeSiteCrmConfig,
} from "@/lib/crm/site-routing";
import type { CrmDeal, CrmPipeline } from "@/lib/crm/types";

type Row = Record<string, unknown>;

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PIPE_DEFAULT_ID = "22222222-2222-4222-8222-222222222201";
const PIPE_SECOND_ID = "22222222-2222-4222-8222-222222222202";
const STAGE_DEF_NEW = "33333333-3333-4333-8333-333333333301";
const STAGE_DEF_WORK = "33333333-3333-4333-8333-333333333302";
const STAGE_DEF_WON = "33333333-3333-4333-8333-333333333303";
const STAGE_DEF_LOST = "33333333-3333-4333-8333-333333333304";
const STAGE_SEC_NEW = "33333333-3333-4333-8333-333333333311";
const STAGE_SEC_QUAL = "33333333-3333-4333-8333-333333333312";
const AGENT_A_ID = "44444444-4444-4444-8444-444444444401";
const AGENT_B_ID = "44444444-4444-4444-8444-444444444402";
const DELETED_UUID = "99999999-9999-4999-8999-999999999999";

function makePipelines(): CrmPipeline[] {
  const now = "2026-12-01T00:00:00.000Z";
  return [
    {
      id: PIPE_DEFAULT_ID,
      userId: USER_ID,
      name: "Основные продажи",
      isDefault: true,
      position: 0,
      lostReasons: ["Дорого"],
      kind: "sales",
      handoffEnabled: false,
      handoffMode: "ask_if_multiple",
      handoffTargetPipelineId: null,
      handoffTargetStageId: null,
      handoffCopyFiles: true,
      defaultChecklist: [],
      createdAt: now,
      updatedAt: now,
      stages: [
        { id: STAGE_DEF_NEW, userId: USER_ID, pipelineId: PIPE_DEFAULT_ID, name: "Новая", color: "#2563eb", stageType: "active", position: 0, createdAt: now },
        { id: STAGE_DEF_WORK, userId: USER_ID, pipelineId: PIPE_DEFAULT_ID, name: "В работе", color: "#d97706", stageType: "active", position: 1, createdAt: now },
        { id: STAGE_DEF_WON, userId: USER_ID, pipelineId: PIPE_DEFAULT_ID, name: "Успешно", color: "#059669", stageType: "won", position: 2, createdAt: now },
        { id: STAGE_DEF_LOST, userId: USER_ID, pipelineId: PIPE_DEFAULT_ID, name: "Отказ", color: "#71717a", stageType: "lost", position: 3, createdAt: now },
      ],
    },
    {
      id: PIPE_SECOND_ID,
      userId: USER_ID,
      name: "Партнёры",
      isDefault: false,
      position: 1,
      lostReasons: ["Неактуально"],
      kind: "sales",
      handoffEnabled: false,
      handoffMode: "ask_if_multiple",
      handoffTargetPipelineId: null,
      handoffTargetStageId: null,
      handoffCopyFiles: true,
      defaultChecklist: [],
      createdAt: now,
      updatedAt: now,
      stages: [
        { id: STAGE_SEC_NEW, userId: USER_ID, pipelineId: PIPE_SECOND_ID, name: "Заявка", color: "#2563eb", stageType: "active", position: 0, createdAt: now },
        { id: STAGE_SEC_QUAL, userId: USER_ID, pipelineId: PIPE_SECOND_ID, name: "Квалификация", color: "#7c3aed", stageType: "active", position: 1, createdAt: now },
      ],
    },
  ];
}

function createMockSupabase(initial?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    crm_pipelines: [
      { id: PIPE_DEFAULT_ID, user_id: USER_ID, name: "Основные продажи", is_default: true, position: 0, lost_reasons: ["Дорого"], created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" },
      { id: PIPE_SECOND_ID, user_id: USER_ID, name: "Партнёры", is_default: false, position: 1, lost_reasons: ["Неактуально"], created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" },
    ],
    crm_stages: [
      { id: STAGE_DEF_NEW, user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, name: "Новая", color: "#2563eb", stage_type: "active", position: 0, created_at: "2026-12-01T00:00:00.000Z" },
      { id: STAGE_DEF_WORK, user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, name: "В работе", color: "#d97706", stage_type: "active", position: 1, created_at: "2026-12-01T00:00:00.000Z" },
      { id: STAGE_DEF_WON, user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, name: "Успешно", color: "#059669", stage_type: "won", position: 2, created_at: "2026-12-01T00:00:00.000Z" },
      { id: STAGE_DEF_LOST, user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, name: "Отказ", color: "#71717a", stage_type: "lost", position: 3, created_at: "2026-12-01T00:00:00.000Z" },
      { id: STAGE_SEC_NEW, user_id: USER_ID, pipeline_id: PIPE_SECOND_ID, name: "Заявка", color: "#2563eb", stage_type: "active", position: 0, created_at: "2026-12-01T00:00:00.000Z" },
      { id: STAGE_SEC_QUAL, user_id: USER_ID, pipeline_id: PIPE_SECOND_ID, name: "Квалификация", color: "#7c3aed", stage_type: "active", position: 1, created_at: "2026-12-01T00:00:00.000Z" },
    ],
    crm_contacts: [],
    crm_deals: [],
    crm_activities: [],
    crm_field_definitions: [],
    crm_team_settings: [],
    agents: [
      { id: AGENT_A_ID, user_id: USER_ID, name: "STRIKE Qualifier (wa2)", agent_type: "text" },
      { id: AGENT_B_ID, user_id: USER_ID, name: "Voice Assistant", agent_type: "voice" },
    ],
    ...initial,
  };

  let seq = 1;
  const nextUuid = () => `55555555-5555-4555-8555-${String(seq++).padStart(12, "0")}`;
  const queryLog: Array<{ table: string; mode: string; cols: string }> = [];

  const client = {
    from(table: string) {
      let mode: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row | Row[] | null = null;
      let selectCols = "*";
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ col: string; asc: boolean }> = [];
      let limitVal: number | null = null;
      let rangeVal: [number, number] | null = null;
      let singleMode: "single" | "maybeSingle" | null = null;

      const applyFilters = (rows: Row[]) => rows.filter((row) => filters.every((fn) => fn(row)));
      const hydrate = (row: Row) => {
        const copy: Row = { ...row };
        if (table === "crm_deals" && selectCols.includes("contact:crm_contacts")) {
          const cid = typeof copy.contact_id === "string" ? copy.contact_id : null;
          copy.contact = cid ? db.crm_contacts.find((c) => c.id === cid) ?? null : null;
        }
        return copy;
      };

      const execute = async () => {
        queryLog.push({ table, mode, cols: selectCols });
        const rowsRef = db[table] ?? (db[table] = []);

        if (mode === "insert") {
          const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
          const inserted: Row[] = [];
          for (const item of items) {
            const row: Row = {
              id: typeof item.id === "string" ? item.id : nextUuid(),
              created_at: typeof item.created_at === "string" ? item.created_at : new Date().toISOString(),
              updated_at: typeof item.updated_at === "string" ? item.updated_at : new Date().toISOString(),
              ...item,
            };
            rowsRef.push(row);
            inserted.push(hydrate(row));
          }
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: inserted[0] ?? null, error: null };
          }
          return { data: inserted, error: null };
        }

        if (mode === "update") {
          const matched = applyFilters(rowsRef);
          for (const row of matched) {
            Object.assign(row, payload ?? {});
          }
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: matched[0] ? hydrate(matched[0]) : null, error: null };
          }
          return { data: matched.map(hydrate), error: null };
        }

        if (mode === "delete") {
          const matched = new Set(applyFilters(rowsRef));
          const removed = rowsRef.filter((r) => matched.has(r));
          db[table] = rowsRef.filter((r) => !matched.has(r));
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: removed[0] ?? null, error: null };
          }
          return { data: removed, error: null };
        }

        let res = applyFilters(rowsRef).map(hydrate);
        for (const ord of [...orders].reverse()) {
          res = [...res].sort((a, b) => {
            const av = a[ord.col];
            const bv = b[ord.col];
            const cmp = String(av ?? "").localeCompare(String(bv ?? ""));
            return ord.asc ? cmp : -cmp;
          });
        }
        if (rangeVal) res = res.slice(rangeVal[0], rangeVal[1] + 1);
        else if (limitVal !== null) res = res.slice(0, limitVal);
        if (singleMode === "single" || singleMode === "maybeSingle") {
          return { data: res[0] ?? null, error: null };
        }
        return { data: res, error: null };
      };

      const builder: Record<string, unknown> = {
        select(cols = "*") {
          selectCols = cols;
          return builder;
        },
        insert(data: Row | Row[]) {
          mode = "insert";
          payload = data;
          return builder;
        },
        update(data: Row) {
          mode = "update";
          payload = data;
          return builder;
        },
        delete() {
          mode = "delete";
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((row) => vals.includes(row[col]));
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((row) => (val === null ? row[col] === null || row[col] === undefined : row[col] === val));
          return builder;
        },
        ilike(col: string, pattern: string) {
          const re = new RegExp(`^${pattern.replace(/%/g, ".*")}$`, "i");
          filters.push((row) => typeof row[col] === "string" && re.test(row[col]));
          return builder;
        },
        lt(col: string, val: string) {
          filters.push((row) => typeof row[col] === "string" && row[col] < val);
          return builder;
        },
        gte(col: string, val: string) {
          filters.push((row) => typeof row[col] === "string" && row[col] >= val);
          return builder;
        },
        lte(col: string, val: string) {
          filters.push((row) => typeof row[col] === "string" && row[col] <= val);
          return builder;
        },
        not(col: string, op: string, val: unknown) {
          if (op === "is" && val === null) {
            filters.push((row) => row[col] !== null && row[col] !== undefined);
          }
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orders.push({ col, asc: opts?.ascending !== false });
          return builder;
        },
        limit(val: number) {
          limitVal = val;
          return builder;
        },
        range(from: number, to: number) {
          rangeVal = [from, to];
          return builder;
        },
        single() {
          singleMode = "single";
          return execute();
        },
        maybeSingle() {
          singleMode = "maybeSingle";
          return execute();
        },
        then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
          return execute().then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };

  return { supabase: client as unknown as SupabaseClient, db, queryLog };
}

async function run() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. normalizeSiteCrmConfig defaults & backward compat
  const SEQ_A_ID = "77777777-7777-4777-8777-777777777701";
  assert.deepEqual(normalizeSiteCrmConfig(null), DEFAULT_SITE_CRM_CONFIG);
  assert.deepEqual(normalizeSiteCrmConfig({}), {
    enabled: true,
    pipelineId: null,
    stageId: null,
    dedupeOpenDeal: false,
    emailSequenceId: null,
  });
  assert.deepEqual(
    normalizeSiteCrmConfig({
      enabled: false,
      pipeline_id: PIPE_SECOND_ID,
      stage_id: STAGE_SEC_QUAL,
      dedupe_open_deal: true,
      email_sequence_id: SEQ_A_ID,
    }),
    {
      enabled: false,
      pipelineId: PIPE_SECOND_ID,
      stageId: STAGE_SEC_QUAL,
      dedupeOpenDeal: true,
      emailSequenceId: SEQ_A_ID,
    },
  );
  // If pipelineId is missing or invalid, stageId is cleared; invalid email_sequence_id is cleared
  assert.deepEqual(
    normalizeSiteCrmConfig({
      enabled: true,
      pipelineId: "not-a-uuid",
      stageId: STAGE_SEC_QUAL,
      dedupeOpenDeal: "yes",
      email_sequence_id: "invalid-seq",
    }),
    {
      enabled: true,
      pipelineId: null,
      stageId: null,
      dedupeOpenDeal: false,
      emailSequenceId: null,
    },
  );
  assert.deepEqual(
    serializeSiteCrmConfig({
      enabled: true,
      pipelineId: PIPE_SECOND_ID,
      stageId: STAGE_SEC_QUAL,
      dedupeOpenDeal: true,
      emailSequenceId: SEQ_A_ID,
    }),
    {
      enabled: true,
      pipeline_id: PIPE_SECOND_ID,
      stage_id: STAGE_SEC_QUAL,
      dedupe_open_deal: true,
      email_sequence_id: SEQ_A_ID,
    },
  );
  pass("normalizeSiteCrmConfig & serializeSiteCrmConfig handle defaults, snake_case, and invalid values");

  // 2. resolveSiteCrmTarget with valid and deleted pipeline/stage
  const pipelines = makePipelines();
  const exact = resolveSiteCrmTarget(
    { enabled: true, pipelineId: PIPE_SECOND_ID, stageId: STAGE_SEC_QUAL, dedupeOpenDeal: false, emailSequenceId: null },
    pipelines,
  );
  assert.equal(exact.pipeline?.id, PIPE_SECOND_ID);
  assert.equal(exact.stage?.id, STAGE_SEC_QUAL);

  const deletedPipeline = resolveSiteCrmTarget(
    { enabled: true, pipelineId: DELETED_UUID, stageId: STAGE_SEC_QUAL, dedupeOpenDeal: false, emailSequenceId: null },
    pipelines,
  );
  assert.equal(deletedPipeline.pipeline?.id, PIPE_DEFAULT_ID);
  assert.equal(deletedPipeline.stage?.id, STAGE_DEF_NEW);

  const deletedStage = resolveSiteCrmTarget(
    { enabled: true, pipelineId: PIPE_SECOND_ID, stageId: DELETED_UUID, dedupeOpenDeal: false, emailSequenceId: null },
    pipelines,
  );
  assert.equal(deletedStage.pipeline?.id, PIPE_SECOND_ID);
  assert.equal(deletedStage.stage?.id, STAGE_SEC_NEW);

  const mismatchedStage = resolveSiteCrmTarget(
    { enabled: true, pipelineId: PIPE_SECOND_ID, stageId: STAGE_DEF_WORK, dedupeOpenDeal: false, emailSequenceId: null },
    pipelines,
  );
  assert.equal(mismatchedStage.pipeline?.id, PIPE_SECOND_ID);
  assert.equal(mismatchedStage.stage?.id, STAGE_SEC_NEW);
  pass("resolveSiteCrmTarget resolves exact target and safely falls back when deleted or mismatched");

  // 3. routeSiteLeadToCrmCore: enabled = false creates nothing
  {
    const { supabase, db } = createMockSupabase();
    const res = await routeSiteLeadToCrmCore(supabase, {
      siteCrmConfig: { enabled: false, pipelineId: PIPE_SECOND_ID, stageId: STAGE_SEC_QUAL },
      lead: {
        userId: USER_ID,
        source: "quiz",
        sourceLabel: "Квиз",
        name: "Анна",
        phone: "+421900111222",
      },
    });
    assert.equal(res.skipped, true);
    assert.equal(res.dealId, null);
    assert.equal(db.crm_deals.length, 0);
    pass("routeSiteLeadToCrmCore skips deal creation when enabled=false");
  }

  // 4. routeSiteLeadToCrmCore: dedupeOpenDeal = true updates open deal, creates new after closed
  {
    const { supabase, db } = createMockSupabase();
    const cfg = {
      enabled: true,
      pipelineId: PIPE_SECOND_ID,
      stageId: STAGE_SEC_QUAL,
      dedupeOpenDeal: true,
    };

    const first = await routeSiteLeadToCrmCore(supabase, {
      siteCrmConfig: cfg,
      lead: {
        userId: USER_ID,
        source: "quiz",
        sourceLabel: "Квиз 1",
        name: "Иван",
        phone: "+421900111333",
        notes: "Первая заявка",
      },
    });
    assert.equal(first.skipped, false);
    assert.equal(first.updated, false);
    assert.equal(first.pipelineId, PIPE_SECOND_ID);
    assert.equal(first.stageId, STAGE_SEC_QUAL);
    assert.equal(db.crm_deals.length, 1);

    const second = await routeSiteLeadToCrmCore(supabase, {
      siteCrmConfig: cfg,
      lead: {
        userId: USER_ID,
        source: "quiz",
        sourceLabel: "Квиз 2",
        name: "Иван",
        phone: "+421900111333",
        notes: "Повторная заявка",
      },
    });
    assert.equal(second.updated, true);
    assert.equal(second.dealId, first.dealId);
    assert.equal(db.crm_deals.length, 1);
    assert.ok(String(db.crm_deals[0]?.notes ?? "").includes("Первая заявка"));
    assert.ok(String(db.crm_deals[0]?.notes ?? "").includes("Повторная заявка"));
    assert.ok(db.crm_activities.length >= 2);

    // Close the existing deal -> next submission creates a brand new deal
    db.crm_deals[0]!.closed_at = "2026-12-05T10:00:00.000Z";
    const third = await routeSiteLeadToCrmCore(supabase, {
      siteCrmConfig: cfg,
      lead: {
        userId: USER_ID,
        source: "quiz",
        sourceLabel: "Квиз 3",
        name: "Иван",
        phone: "+421900111333",
        notes: "После закрытия",
      },
    });
    assert.equal(third.updated, false);
    assert.notEqual(third.dealId, first.dealId);
    assert.equal(db.crm_deals.length, 2);
    pass("routeSiteLeadToCrmCore dedupeOpenDeal=true updates open deal and creates new after close");
  }

  // 5. routeSiteLeadToCrmCore: dedupeOpenDeal = false creates a new deal each time
  {
    const { supabase, db } = createMockSupabase();
    const cfg = {
      enabled: true,
      pipelineId: PIPE_DEFAULT_ID,
      stageId: STAGE_DEF_WORK,
      dedupeOpenDeal: false,
    };

    const first = await routeSiteLeadToCrmCore(supabase, {
      siteCrmConfig: cfg,
      lead: { userId: USER_ID, source: "site", sourceLabel: "Лендинг", name: "Ольга", phone: "+421900222333" },
    });
    const second = await routeSiteLeadToCrmCore(supabase, {
      siteCrmConfig: cfg,
      lead: { userId: USER_ID, source: "site", sourceLabel: "Лендинг", name: "Ольга", phone: "+421900222333" },
    });
    assert.notEqual(first.dealId, second.dealId);
    assert.equal(db.crm_deals.length, 2);
    pass("routeSiteLeadToCrmCore dedupeOpenDeal=false creates a separate deal per submission");
  }

  // 6. listDealsCore agentId filter (UUID, "none", all) + single-batch agentName hydration
  {
    const { supabase, queryLog } = createMockSupabase({
      crm_deals: [
        { id: "66666666-6666-4666-8666-000000000001", user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, stage_id: STAGE_DEF_NEW, contact_id: null, agent_id: AGENT_A_ID, title: "Сделка A1", amount: 100, currency: "USD", source: "chat_agent", tags: [], created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-01T10:00:00.000Z" },
        { id: "66666666-6666-4666-8666-000000000002", user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, stage_id: STAGE_DEF_NEW, contact_id: null, agent_id: AGENT_A_ID, title: "Сделка A2", amount: 200, currency: "USD", source: "chat_agent", tags: [], created_at: "2026-12-01T11:00:00.000Z", updated_at: "2026-12-01T11:00:00.000Z" },
        { id: "66666666-6666-4666-8666-000000000003", user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, stage_id: STAGE_DEF_NEW, contact_id: null, agent_id: AGENT_B_ID, title: "Сделка B1", amount: 300, currency: "USD", source: "voice_agent", tags: [], created_at: "2026-12-01T12:00:00.000Z", updated_at: "2026-12-01T12:00:00.000Z" },
        { id: "66666666-6666-4666-8666-000000000004", user_id: USER_ID, pipeline_id: PIPE_DEFAULT_ID, stage_id: STAGE_DEF_NEW, contact_id: null, agent_id: null, title: "Ручная", amount: 50, currency: "USD", source: "manual", tags: [], created_at: "2026-12-01T13:00:00.000Z", updated_at: "2026-12-01T13:00:00.000Z" },
      ],
    });

    const allRes = await listDealsCore(supabase, USER_ID, { pipelineId: PIPE_DEFAULT_ID, view: "kanban", status: "open" });
    assert.equal(allRes.deals.length, 4);
    assert.equal(allRes.deals.find((d) => d.title === "Сделка A1")?.agentName, "STRIKE Qualifier (wa2)");
    assert.equal(allRes.deals.find((d) => d.title === "Сделка B1")?.agentName, "Voice Assistant");
    assert.equal(allRes.deals.find((d) => d.title === "Ручная")?.agentName, null);
    // Single batch query to agents table (no N+1)
    assert.equal(queryLog.filter((q) => q.table === "agents").length, 1);

    const onlyA = await listDealsCore(supabase, USER_ID, { pipelineId: PIPE_DEFAULT_ID, view: "kanban", status: "open", agentId: AGENT_A_ID });
    assert.equal(onlyA.deals.length, 2);
    assert.ok(onlyA.deals.every((d) => d.agentId === AGENT_A_ID));

    const onlyNone = await listDealsCore(supabase, USER_ID, { pipelineId: PIPE_DEFAULT_ID, view: "kanban", status: "open", agentId: "none" });
    assert.equal(onlyNone.deals.length, 1);
    assert.equal(onlyNone.deals[0]?.title, "Ручная");
    pass("listDealsCore filters by agentId (UUID, none, all) and hydrates agentName in one query");
  }

  // 7. filterDeals & countActivePopoverFilters include agentId
  {
    const baseDeal = (id: string, agentId: string | null): CrmDeal => ({
      id,
      userId: USER_ID,
      pipelineId: PIPE_DEFAULT_ID,
      stageId: STAGE_DEF_NEW,
      contactId: null,
      legacyLeadId: null,
      agentId,
      title: id,
      amount: 100,
      currency: "USD",
      position: 0,
      source: "chat_agent",
      sourceLabel: null,
      utm: {},
      answers: {},
      notes: null,
      tags: [],
      lostReason: null,
      closedAt: null,
      nextTaskAt: null,
      conversationId: null,
      ownerId: null,
      ownerName: null,
      customFields: {},
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
      contact: null,
    });
    const list = [baseDeal("d1", AGENT_A_ID), baseDeal("d2", null)];
    assert.equal(filterDeals(list, { agentId: AGENT_A_ID }).length, 1);
    assert.equal(filterDeals(list, { agentId: "none" }).length, 1);
    assert.equal(
      countActivePopoverFilters({
        stageIds: [],
        source: "",
        period: "all",
        customDateFrom: "",
        customDateTo: "",
        ownerFilter: "",
        agentFilter: AGENT_A_ID,
        tagFilter: "",
        addressFilter: "",
        amountMin: "",
        amountMax: "",
      }),
      1,
    );
    pass("filterDeals & countActivePopoverFilters support agentId");
  }

  // 8. computeCrmAnalytics byAgent aggregation
  {
    const analytics = computeCrmAnalytics({
      pipeline: pipelines[0]!,
      period: "30d",
      deals: [
        { id: "1", stageId: STAGE_DEF_NEW, amount: 100, source: "chat_agent", lostReason: null, ownerId: null, ownerName: null, agentId: AGENT_A_ID, agentName: "Agent A", createdAt: "2026-12-01T00:00:00.000Z", closedAt: null },
        { id: "2", stageId: STAGE_DEF_WON, amount: 500, source: "chat_agent", lostReason: null, ownerId: null, ownerName: null, agentId: AGENT_A_ID, agentName: "Agent A", createdAt: "2026-12-01T00:00:00.000Z", closedAt: "2026-12-03T00:00:00.000Z" },
        { id: "3", stageId: STAGE_DEF_LOST, amount: 200, source: "chat_agent", lostReason: "Дорого", ownerId: null, ownerName: null, agentId: AGENT_A_ID, agentName: "Agent A", createdAt: "2026-12-01T00:00:00.000Z", closedAt: "2026-12-02T00:00:00.000Z" },
        { id: "4", stageId: STAGE_DEF_WON, amount: 1000, source: "voice_agent", lostReason: null, ownerId: null, ownerName: null, agentId: AGENT_B_ID, agentName: "Agent B", createdAt: "2026-12-01T00:00:00.000Z", closedAt: "2026-12-02T00:00:00.000Z" },
        { id: "5", stageId: STAGE_DEF_WON, amount: 999, source: "manual", lostReason: null, ownerId: null, ownerName: null, agentId: null, agentName: null, createdAt: "2026-12-01T00:00:00.000Z", closedAt: "2026-12-02T00:00:00.000Z" },
      ],
    });
    assert.equal(analytics.byAgent.length, 2);
    assert.deepEqual(analytics.byAgent[0], {
      agentId: AGENT_A_ID,
      agentName: "Agent A",
      totalDeals: 3,
      openDeals: 1,
      wonDeals: 1,
      lostDeals: 1,
      conversionPct: 33.3,
      wonAmount: 500,
    });
    assert.deepEqual(analytics.byAgent[1], {
      agentId: AGENT_B_ID,
      agentName: "Agent B",
      totalDeals: 1,
      openDeals: 0,
      wonDeals: 1,
      lostDeals: 0,
      conversionPct: 100,
      wonAmount: 1000,
    });
    pass("computeCrmAnalytics computes accurate byAgent metrics and excludes agentless deals");
  }

  console.log(`\nAll ${passed} crm-site-routing tests passed.`);
}

void run().catch((error) => {
  console.error(error);
  process.exit(1);
});
