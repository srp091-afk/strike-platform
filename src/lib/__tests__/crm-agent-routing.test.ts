import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  DEFAULT_AGENT_CRM_CONFIG,
  handleAgentNotifyManagerCrmCore,
  handleChannelInboundCrmCore,
  hasExplicitAgentCrmConfig,
  normalizeAgentCrmConfig,
  resolveEffectiveAgentCrmRoute,
  serializeAgentCrmConfigForDb,
} from "@/lib/crm/agent-routing";
import { findExistingContactByIdentifiersCore, findOrCreateContactCore } from "@/lib/crm/core";
import type { CrmChannelRule } from "@/lib/crm/phase4-types";
import type { CrmPipeline } from "@/lib/crm/types";

type Row = Record<string, unknown>;

const USER_ID = "11111111-1111-4111-8111-111111111111";
const AGENT_1 = "22222222-2222-4222-8222-222222222222";
const AGENT_2 = "33333333-3333-4333-8333-333333333333";
const CONV_1 = "44444444-4444-4444-8444-444444444444";
const CONV_2 = "55555555-5555-4555-8555-555555555555";
const PIPE_DEFAULT = "66666666-6666-4666-8666-666666666666";
const PIPE_ALT = "77777777-7777-4777-8777-777777777777";
const STAGE_NEW = "88888888-8888-4888-8888-888888888881";
const STAGE_QUAL = "88888888-8888-4888-8888-888888888882";
const STAGE_WON = "88888888-8888-4888-8888-888888888883";
const STAGE_ALT_1 = "99999999-9999-4999-8999-999999999991";
const STAGE_ALT_2 = "99999999-9999-4999-8999-999999999992";
const DELETED_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makePipelines(): CrmPipeline[] {
  return [
    {
      id: PIPE_DEFAULT,
      userId: USER_ID,
      name: "Основные продажи",
      isDefault: true,
      position: 0,
      lostReasons: [],
      kind: "sales",
      handoffEnabled: false,
      handoffMode: "ask_if_multiple",
      handoffTargetPipelineId: null,
      handoffTargetStageId: null,
      handoffCopyFiles: true,
      defaultChecklist: [],
      createdAt: "",
      updatedAt: "",
      stages: [
        { id: STAGE_NEW, userId: USER_ID, pipelineId: PIPE_DEFAULT, name: "Новая", color: "#2563eb", stageType: "active", position: 0, createdAt: "" },
        { id: STAGE_QUAL, userId: USER_ID, pipelineId: PIPE_DEFAULT, name: "Квалифицирован", color: "#7c3aed", stageType: "active", position: 1, createdAt: "" },
        { id: STAGE_WON, userId: USER_ID, pipelineId: PIPE_DEFAULT, name: "Успешно", color: "#059669", stageType: "won", position: 2, createdAt: "" },
      ],
    },
    {
      id: PIPE_ALT,
      userId: USER_ID,
      name: "Партнёры",
      isDefault: false,
      position: 1,
      lostReasons: [],
      kind: "sales",
      handoffEnabled: false,
      handoffMode: "ask_if_multiple",
      handoffTargetPipelineId: null,
      handoffTargetStageId: null,
      handoffCopyFiles: true,
      defaultChecklist: [],
      createdAt: "",
      updatedAt: "",
      stages: [
        { id: STAGE_ALT_1, userId: USER_ID, pipelineId: PIPE_ALT, name: "Лид", color: "#2563eb", stageType: "active", position: 0, createdAt: "" },
        { id: STAGE_ALT_2, userId: USER_ID, pipelineId: PIPE_ALT, name: "Отобран", color: "#7c3aed", stageType: "active", position: 1, createdAt: "" },
      ],
    },
  ];
}

function createRoutingMockSupabase(initial?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    agents: [...(initial?.agents ?? [])],
    crm_pipelines: [
      ...(initial?.crm_pipelines ?? [
        { id: PIPE_DEFAULT, user_id: USER_ID, name: "Основные продажи", is_default: true, position: 0 },
        { id: PIPE_ALT, user_id: USER_ID, name: "Партнёры", is_default: false, position: 1 },
      ]),
    ],
    crm_stages: [
      ...(initial?.crm_stages ?? [
        { id: STAGE_NEW, user_id: USER_ID, pipeline_id: PIPE_DEFAULT, name: "Новая", stage_type: "active", position: 0 },
        { id: STAGE_QUAL, user_id: USER_ID, pipeline_id: PIPE_DEFAULT, name: "Квалифицирован", stage_type: "active", position: 1 },
        { id: STAGE_WON, user_id: USER_ID, pipeline_id: PIPE_DEFAULT, name: "Успешно", stage_type: "won", position: 2 },
        { id: STAGE_ALT_1, user_id: USER_ID, pipeline_id: PIPE_ALT, name: "Лид", stage_type: "active", position: 0 },
        { id: STAGE_ALT_2, user_id: USER_ID, pipeline_id: PIPE_ALT, name: "Отобран", stage_type: "active", position: 1 },
      ]),
    ],
    crm_contacts: [...(initial?.crm_contacts ?? [])],
    crm_deals: [...(initial?.crm_deals ?? [])],
    crm_activities: [...(initial?.crm_activities ?? [])],
    crm_channel_rules: [...(initial?.crm_channel_rules ?? [])],
    crm_field_definitions: [...(initial?.crm_field_definitions ?? [])],
    crm_team_settings: [...(initial?.crm_team_settings ?? [])],
  };

  let seq = 1;
  const nextUuid = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  const client = {
    from(table: string) {
      let mode: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row | Row[] | null = null;
      let selectCols = "*";
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ col: string; asc: boolean }> = [];
      let limitVal: number | null = null;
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
        const tableRows = db[table] ?? (db[table] = []);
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
            tableRows.push(row);
            inserted.push(hydrate(row));
          }
          return { data: singleMode ? (inserted[0] ?? null) : inserted, error: null };
        }
        if (mode === "update") {
          const matched = applyFilters(tableRows);
          const updated: Row[] = [];
          for (const row of matched) {
            Object.assign(row, payload ?? {});
            updated.push(hydrate(row));
          }
          return { data: singleMode ? (updated[0] ?? null) : updated, error: null };
        }
        if (mode === "delete") {
          const matched = new Set(applyFilters(tableRows));
          const removed = tableRows.filter((r) => matched.has(r)).map(hydrate);
          db[table] = tableRows.filter((r) => !matched.has(r));
          return { data: singleMode ? (removed[0] ?? null) : removed, error: null };
        }

        let rows = applyFilters(tableRows).map(hydrate);
        for (const ord of [...orders].reverse()) {
          rows = [...rows].sort((a, b) => {
            const av = a[ord.col];
            const bv = b[ord.col];
            const cmp =
              typeof av === "number" && typeof bv === "number"
                ? av - bv
                : String(av ?? "").localeCompare(String(bv ?? ""));
            return ord.asc ? cmp : -cmp;
          });
        }
        if (limitVal !== null) rows = rows.slice(0, limitVal);
        return { data: singleMode ? (rows[0] ?? null) : rows, error: null };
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
        ilike(col: string, pattern: string) {
          const escaped = pattern
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            .replace(/\\\\%/g, "%")
            .replace(/\\\\_/g, "_")
            .replace(/%/g, ".*")
            .replace(/_/g, ".");
          const re = new RegExp(`^${escaped}$`, "i");
          filters.push((row) => typeof row[col] === "string" && re.test(row[col]));
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((row) => vals.includes(row[col]));
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((row) => (val === null ? row[col] == null : row[col] === val));
          return builder;
        },
        not(col: string, op: string, val: unknown) {
          if (op === "is" && val === null) {
            filters.push((row) => row[col] != null);
          }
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
        single() {
          singleMode = "single";
          return execute();
        },
        maybeSingle() {
          singleMode = "maybeSingle";
          return execute();
        },
        then(onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
          return execute().then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };

  return { supabase: client as unknown as SupabaseClient, db };
}

async function runTests() {
  // 1. Normalization & backward compatibility
  {
    assert.deepEqual(normalizeAgentCrmConfig(null), DEFAULT_AGENT_CRM_CONFIG);
    assert.deepEqual(normalizeAgentCrmConfig({}), DEFAULT_AGENT_CRM_CONFIG);
    assert.equal(hasExplicitAgentCrmConfig({}), false);
    assert.equal(hasExplicitAgentCrmConfig({ mode: "off" }), true);

    const invalid = normalizeAgentCrmConfig({
      mode: "bogus",
      pipeline_id: "not-a-uuid",
      stage_id: 123,
      dedupe_open_deal: "yes",
    });
    assert.deepEqual(invalid, DEFAULT_AGENT_CRM_CONFIG);

    const camel = normalizeAgentCrmConfig({
      mode: "two_stage",
      pipelineId: PIPE_ALT,
      stageId: STAGE_ALT_1,
      qualifiedStageId: STAGE_ALT_2,
      dedupeOpenDeal: false,
    });
    assert.deepEqual(serializeAgentCrmConfigForDb(camel), {
      mode: "two_stage",
      pipeline_id: PIPE_ALT,
      stage_id: STAGE_ALT_1,
      qualified_stage_id: STAGE_ALT_2,
      dedupe_open_deal: false,
    });
    console.log("PASS: normalizeAgentCrmConfig & defaults");
  }

  // 2. Routing priority: specific rule > agent config > general rule > default
  {
    const pipelines = makePipelines();
    const defaultPipeline = pipelines[0]!;
    const baseRule: Omit<CrmChannelRule, "id" | "provider" | "agentId" | "pipelineId" | "stageId"> = {
      userId: USER_ID,
      createOnFirstMessage: true,
      dedupeOpenDeal: true,
      isActive: true,
      createdAt: "",
      updatedAt: "",
    };
    const rules: CrmChannelRule[] = [
      { ...baseRule, id: "gen-all", provider: "all", agentId: null, pipelineId: PIPE_ALT, stageId: STAGE_ALT_1 },
      { ...baseRule, id: "spec-wa", provider: "whatsapp", agentId: AGENT_1, pipelineId: PIPE_ALT, stageId: STAGE_ALT_2 },
    ];

    const r1 = resolveEffectiveAgentCrmRoute({
      provider: "whatsapp",
      agentId: AGENT_1,
      rawAgentCrmConfig: { mode: "off", pipeline_id: PIPE_DEFAULT, stage_id: STAGE_NEW },
      channelRules: rules,
      pipelines,
      defaultPipeline,
    });
    assert.equal(r1?.source, "channel_rule_specific");
    assert.equal(r1?.pipelineId, PIPE_ALT);
    assert.equal(r1?.stageId, STAGE_ALT_2);

    const r2 = resolveEffectiveAgentCrmRoute({
      provider: "telegram",
      agentId: AGENT_1,
      rawAgentCrmConfig: { mode: "off" },
      channelRules: rules,
      pipelines,
      defaultPipeline,
    });
    assert.equal(r2?.source, "agent_config");
    assert.equal(r2?.mode, "off");

    const r3 = resolveEffectiveAgentCrmRoute({
      provider: "telegram",
      agentId: AGENT_2,
      rawAgentCrmConfig: {},
      channelRules: rules,
      pipelines,
      defaultPipeline,
    });
    assert.equal(r3?.source, "channel_rule_general");
    assert.equal(r3?.mode, "first_message");

    const r4 = resolveEffectiveAgentCrmRoute({
      provider: "telegram",
      agentId: AGENT_2,
      rawAgentCrmConfig: {},
      channelRules: [],
      pipelines,
      defaultPipeline,
    });
    assert.equal(r4?.source, "default");
    assert.equal(r4?.mode, "notify_manager");
    assert.equal(r4?.pipelineId, PIPE_DEFAULT);
    assert.equal(r4?.stageId, STAGE_NEW);
    console.log("PASS: routing priority resolution");
  }

  // 3. Fallback when configured pipeline/stage was deleted
  {
    const pipelines = makePipelines();
    const route = resolveEffectiveAgentCrmRoute({
      provider: "whatsapp",
      agentId: AGENT_1,
      rawAgentCrmConfig: {
        mode: "two_stage",
        pipeline_id: DELETED_UUID,
        stage_id: DELETED_UUID,
        qualified_stage_id: DELETED_UUID,
      },
      channelRules: [],
      pipelines,
      defaultPipeline: pipelines[0]!,
    });
    assert.equal(route?.pipelineId, PIPE_DEFAULT);
    assert.equal(route?.stageId, STAGE_NEW);
    assert.equal(route?.qualifiedStageId, null);
    console.log("PASS: safe fallback on deleted pipeline/stage");
  }

  // 4. Mode: off
  {
    const { supabase, db } = createRoutingMockSupabase({
      agents: [{ id: AGENT_1, crm_config: { mode: "off" } }],
    });
    const inbound = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_1,
      conversationId: CONV_1,
      contactName: "Иван",
      contactPhone: "+79990001122",
      messagePreview: "Привет",
    });
    assert.equal(inbound.created, false);
    const notify = await handleAgentNotifyManagerCrmCore(supabase, {
      userId: USER_ID,
      agentId: AGENT_1,
      agentName: "Агент 1",
      provider: "whatsapp",
      conversationId: CONV_1,
      name: "Иван",
      phone: "+79990001122",
      eventReason: "Лид",
      extractedData: { budget: "1000" },
    });
    assert.equal(notify.skipped, true);
    assert.equal(db.crm_deals.length, 0);
    console.log("PASS: mode=off creates nothing");
  }

  // 5. Mode: notify_manager
  {
    const { supabase, db } = createRoutingMockSupabase({
      agents: [{ id: AGENT_1, crm_config: { mode: "notify_manager", pipeline_id: PIPE_ALT, stage_id: STAGE_ALT_1 } }],
    });
    const inbound = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_1,
      conversationId: CONV_1,
      contactName: "Ольга",
      contactPhone: "+79991112233",
      messagePreview: "Здравствуйте",
    });
    assert.equal(inbound.created, false);
    assert.equal(db.crm_deals.length, 0);

    const notify = await handleAgentNotifyManagerCrmCore(supabase, {
      userId: USER_ID,
      agentId: AGENT_1,
      agentName: "Агент WA",
      provider: "whatsapp",
      conversationId: CONV_1,
      name: "Ольга",
      phone: "+79991112233",
      eventReason: "Оставила контакт",
      extractedData: { city: "Москва" },
    });
    assert.equal(notify.created, true);
    assert.equal(notify.pipelineId, PIPE_ALT);
    assert.equal(notify.stageId, STAGE_ALT_1);
    assert.equal(db.crm_deals.length, 1);
    assert.equal(db.crm_deals[0]?.agent_id, AGENT_1);
    console.log("PASS: mode=notify_manager creates only on handoff and saves agent_id");
  }

  // 6. Mode: first_message with dedupeOpenDeal=false (strictly 1 deal per conversation)
  {
    const { supabase, db } = createRoutingMockSupabase({
      agents: [{ id: AGENT_1, crm_config: { mode: "first_message", dedupe_open_deal: false } }],
    });
    const m1 = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "telegram",
      agentId: AGENT_1,
      conversationId: CONV_1,
      contactName: "Анна",
      contactHandle: "@Anna_User",
      messagePreview: "Первое сообщение",
    });
    const m2 = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "telegram",
      agentId: AGENT_1,
      conversationId: CONV_1,
      contactName: "Анна",
      contactHandle: "@Anna_User",
      messagePreview: "Второе сообщение",
    });
    assert.equal(m1.created, true);
    assert.equal(m2.created, false);
    assert.equal(m2.dealId, m1.dealId);
    assert.equal(db.crm_deals.length, 1);

    // Subsequent notify_manager enriches without creating a duplicate deal
    const notify = await handleAgentNotifyManagerCrmCore(supabase, {
      userId: USER_ID,
      agentId: AGENT_1,
      agentName: "TG Bot",
      provider: "telegram",
      conversationId: CONV_1,
      name: "Анна",
      phone: "+79005556677",
      telegramHandle: "@Anna_User",
      eventReason: "Квалифицирована",
      extractedData: { service: "Аудит" },
    });
    assert.equal(notify.created, false);
    assert.equal(notify.updated, true);
    assert.equal(notify.dealId, m1.dealId);
    assert.equal(db.crm_deals.length, 1);
    assert.equal(db.crm_contacts.length, 1);
    assert.equal(db.crm_contacts[0]?.phone, "+79005556677");
    console.log("PASS: mode=first_message dedupes same conversation even with dedupeOpenDeal=false and enriches on notify_manager");
  }

  // 7. Mode: two_stage (1st message -> stageId, notify_manager -> enrich + move to qualifiedStageId)
  {
    const { supabase, db } = createRoutingMockSupabase({
      agents: [
        {
          id: AGENT_1,
          crm_config: {
            mode: "two_stage",
            pipeline_id: PIPE_DEFAULT,
            stage_id: STAGE_NEW,
            qualified_stage_id: STAGE_QUAL,
            dedupe_open_deal: true,
          },
        },
      ],
    });
    const m1 = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "instagram",
      agentId: AGENT_1,
      conversationId: CONV_1,
      contactName: "Максим",
      contactHandle: "@Max_IG",
      messagePreview: "Сколько стоит?",
    });
    assert.equal(m1.created, true);
    assert.equal(db.crm_deals[0]?.stage_id, STAGE_NEW);

    const qualified = await handleAgentNotifyManagerCrmCore(supabase, {
      userId: USER_ID,
      agentId: AGENT_1,
      agentName: "IG Qualifier",
      provider: "instagram",
      conversationId: CONV_1,
      name: "Максим",
      phone: "+421900111222",
      instagramHandle: "max_ig",
      eventReason: "Готов к созвону",
      extractedData: { budget: "€3000" },
    });
    assert.equal(qualified.created, false);
    assert.equal(qualified.updated, true);
    assert.equal(qualified.stageChanged, true);
    assert.equal(qualified.previousStageId, STAGE_NEW);
    assert.equal(qualified.stageId, STAGE_QUAL);
    assert.equal(db.crm_deals.length, 1);
    assert.equal(db.crm_deals[0]?.stage_id, STAGE_QUAL);
    assert.ok(
      db.crm_activities.some((a) => a.type === "stage_change"),
      "Expected stage_change activity in timeline",
    );
    assert.ok(
      db.crm_activities.some((a) => a.type === "automation_notice"),
      "Expected automation_notice activity in timeline",
    );
    console.log("PASS: mode=two_stage creates at stageId then enriches & moves to qualifiedStageId");
  }

  // 8. Closed deal (won/lost) allows creating a fresh deal on repeat contact
  {
    const { supabase, db } = createRoutingMockSupabase({
      agents: [{ id: AGENT_1, crm_config: { mode: "two_stage", stage_id: STAGE_NEW, qualified_stage_id: STAGE_QUAL, dedupe_open_deal: true } }],
    });
    const first = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_1,
      conversationId: CONV_1,
      contactName: "Пётр",
      contactPhone: "+79997778899",
      messagePreview: "Первый заказ",
    });
    assert.equal(first.created, true);
    db.crm_deals[0]!.stage_id = STAGE_WON;
    db.crm_deals[0]!.closed_at = new Date().toISOString();

    const second = await handleChannelInboundCrmCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_1,
      conversationId: CONV_2,
      contactName: "Пётр",
      contactPhone: "+79997778899",
      messagePreview: "Повторный заказ",
    });
    assert.equal(second.created, true);
    assert.notEqual(second.dealId, first.dealId);
    assert.equal(db.crm_deals.length, 2);
    console.log("PASS: closed deal allows creating a new deal for returning contact");
  }

  // 9. Indexed Telegram/Instagram handle matching (@User === user)
  {
    const { supabase, db } = createRoutingMockSupabase();
    const tg1 = await findOrCreateContactCore(supabase, USER_ID, {
      name: "TG Client",
      telegramHandle: "@Cool_User",
    });
    const tg2 = await findExistingContactByIdentifiersCore(supabase, USER_ID, {
      telegramHandle: "cool_user",
    });
    assert.equal(tg2.contact?.id, tg1.contact?.id);

    const ig1 = await findOrCreateContactCore(supabase, USER_ID, {
      name: "IG Client",
      instagramHandle: "Brand.Shop",
    });
    const ig2 = await findExistingContactByIdentifiersCore(supabase, USER_ID, {
      instagramHandle: "@brand.shop",
    });
    assert.equal(ig2.contact?.id, ig1.contact?.id);
    assert.equal(db.crm_contacts.length, 2);
    console.log("PASS: indexed handle lookup matches Telegram & Instagram handles case-insensitively");
  }

  // 10. Static check: Messenger operator echo passes skipCrmAutoCreate: true
  {
    const messengerSrc = readFileSync("src/lib/messenger-inbound.ts", "utf8");
    const pauseIdx = messengerSrc.indexOf("async function pauseForOperator");
    assert.ok(pauseIdx >= 0);
    const pauseBlock = messengerSrc.slice(pauseIdx, pauseIdx + 800);
    assert.ok(pauseBlock.includes("skipCrmAutoCreate: true"));
    console.log("PASS: Messenger operator echo sets skipCrmAutoCreate: true");
  }

  console.log("ALL crm-agent-routing tests passed!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
