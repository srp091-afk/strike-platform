import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  computeDueAtFromOffsetHours,
  deliverWebhookCore,
  renderTriggerTemplate,
  runStageTriggersCore,
  signWebhookPayload,
  validateWebhookTargetUrl,
} from "@/lib/crm/automation";
import {
  extractMappedLead,
  generateApiKey,
  hashApiKey,
  isOriginAllowed,
  isTildaTestPing,
  matchChannelRule,
  maybeCreateDealFromChannelMessageCore,
  parseInboundRequestBody,
  verifyApiKeyCore,
} from "@/lib/crm/phase4";
import type { CrmChannelRule, CrmOutgoingWebhook } from "@/lib/crm/phase4-types";

type Row = Record<string, unknown>;

function createPhase4MockSupabase(initial?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    crm_pipelines: [...(initial?.crm_pipelines ?? [])],
    crm_stages: [...(initial?.crm_stages ?? [])],
    crm_contacts: [...(initial?.crm_contacts ?? [])],
    crm_deals: [...(initial?.crm_deals ?? [])],
    crm_tasks: [...(initial?.crm_tasks ?? [])],
    crm_activities: [...(initial?.crm_activities ?? [])],
    crm_field_definitions: [...(initial?.crm_field_definitions ?? [])],
    crm_team_settings: [...(initial?.crm_team_settings ?? [])],
    crm_inbound_sources: [...(initial?.crm_inbound_sources ?? [])],
    crm_channel_rules: [...(initial?.crm_channel_rules ?? [])],
    crm_api_keys: [...(initial?.crm_api_keys ?? [])],
    crm_outgoing_webhooks: [...(initial?.crm_outgoing_webhooks ?? [])],
    crm_webhook_deliveries: [...(initial?.crm_webhook_deliveries ?? [])],
    crm_stage_triggers: [...(initial?.crm_stage_triggers ?? [])],
  };

  let seq = 1;
  const nextUuid = () => {
    const hex = String(seq++).padStart(12, "0");
    return `00000000-0000-4000-8000-${hex}`;
  };

  const client = {
    from(table: string) {
      let mode: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row | Row[] | null = null;
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ col: string; asc: boolean }> = [];
      let limitVal: number | null = null;
      let rangeSlice: [number, number] | null = null;
      let singleMode: "single" | "maybeSingle" | null = null;

      const applyFilters = (rows: Row[]) => rows.filter((row) => filters.every((fn) => fn(row)));

      const execute = async () => {
        const tableRows = db[table] ?? (db[table] = []);

        if (mode === "insert") {
          const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
          const inserted: Row[] = [];
          for (const item of items) {
            const row: Row = {
              id: typeof item.id === "string" ? item.id : nextUuid(),
              created_at:
                typeof item.created_at === "string" ? item.created_at : new Date().toISOString(),
              updated_at:
                typeof item.updated_at === "string" ? item.updated_at : new Date().toISOString(),
              ...item,
            };
            tableRows.push(row);
            inserted.push({ ...row });
          }
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: inserted[0] ?? null, error: null };
          }
          return { data: inserted, error: null };
        }

        if (mode === "update") {
          const matched = applyFilters(tableRows);
          const updated: Row[] = [];
          for (const row of matched) {
            Object.assign(row, payload ?? {});
            updated.push({ ...row });
          }
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: updated[0] ?? null, error: null };
          }
          return { data: updated, error: null };
        }

        if (mode === "delete") {
          const matched = new Set(applyFilters(tableRows));
          const removed = tableRows.filter((r) => matched.has(r)).map((r) => ({ ...r }));
          db[table] = tableRows.filter((r) => !matched.has(r));
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: removed[0] ?? null, error: null };
          }
          return { data: removed, error: null };
        }

        let rows = applyFilters(tableRows).map((r) => ({ ...r }));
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
        if (rangeSlice) {
          rows = rows.slice(rangeSlice[0], rangeSlice[1] + 1);
        } else if (limitVal !== null) {
          rows = rows.slice(0, limitVal);
        }
        if (singleMode === "single" || singleMode === "maybeSingle") {
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null };
      };

      const builder: Record<string, unknown> = {
        select() {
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
        range(from: number, to: number) {
          rangeSlice = [from, to];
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
        then(
          onFulfilled?: (v: unknown) => unknown,
          onRejected?: (e: unknown) => unknown,
        ) {
          return execute().then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };

  return { db, supabase: client as unknown as SupabaseClient };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PIPE_ID = "22222222-2222-4222-8222-222222222222";
const STAGE_NEW_ID = "33333333-3333-4333-8333-333333333333";
const STAGE_KP_ID = "44444444-4444-4444-8444-444444444444";
const AGENT_ID = "55555555-5555-4555-8555-555555555555";
const CONV_1 = "66666666-6666-4666-8666-666666666666";
const CONV_2 = "77777777-7777-4777-8777-777777777777";
const DEAL_ID = "88888888-8888-4888-8888-888888888888";

async function runTests() {
  // -------------------------------------------------------------------------
  // 1. Inbound payload parsing (JSON, Tilda form-urlencoded, Webflow nested) & mapping
  // -------------------------------------------------------------------------
  {
    assert.equal(isTildaTestPing({ test: "test" }), true);
    assert.equal(isTildaTestPing({ test: "test", Phone: "+79991112233" }), false);

    const tildaBody =
      "Name=%D0%98%D0%B2%D0%B0%D0%BD&Phone=%2B79991112233&Email=ivan%40acme.ru&utm_source=yandex&password=secret123";
    const parsedTilda = parseInboundRequestBody(tildaBody, "application/x-www-form-urlencoded");
    assert.equal(parsedTilda.Name, "Иван");
    assert.equal(parsedTilda.Phone, "+79991112233");
    assert.equal("password" in parsedTilda, false, "sensitive password field must be stripped");

    const webflowJson = JSON.stringify({
      name: "Form Submission",
      payload: {
        data: {
          "Client Name": "Мария",
          "Work Email": "maria@studio.io",
          City: "Алматы",
          Price: "2500",
        },
      },
    });
    const parsedWebflow = parseInboundRequestBody(webflowJson, "application/json");
    assert.equal(parsedWebflow["Client Name"], "Мария");
    assert.equal(parsedWebflow.City, "Алматы");

    const mapped = extractMappedLead(parsedWebflow, {
      name: "Client Name",
      email: "Work Email",
      amount: "Price",
      customFields: { city: "City" },
    });
    assert.equal(mapped.name, "Мария");
    assert.equal(mapped.email, "maria@studio.io");
    assert.equal(mapped.amount, 2500);
    assert.equal(mapped.customFields.city, "Алматы");

    assert.equal(isOriginAllowed("https://app.example.com", ["example.com", "app.example.com"]), true);
    assert.equal(isOriginAllowed("https://evil.com", ["app.example.com"]), false);

    console.log("PASS: parses JSON/Tilda/Webflow payloads, strips sensitive keys, applies field mapping & CORS check");
  }

  // -------------------------------------------------------------------------
  // 2. REST API key generation, SHA-256 verification & revocation check
  // -------------------------------------------------------------------------
  {
    const { rawKey, keyPrefix, keyHash } = generateApiKey();
    assert.ok(rawKey.startsWith("stk_live_"));
    assert.equal(keyPrefix, rawKey.slice(0, 17));
    assert.equal(hashApiKey(rawKey), keyHash);

    const activeRow = {
      id: "k-1",
      user_id: USER_ID,
      name: "CRM Sync",
      key_prefix: keyPrefix,
      key_hash: keyHash,
      default_pipeline_id: PIPE_ID,
      default_stage_id: STAGE_NEW_ID,
      is_active: true,
    };
    const { rawKey: revokedRaw, keyPrefix: revokedPrefix, keyHash: revokedHash } = generateApiKey();
    const { supabase } = createPhase4MockSupabase({
      crm_api_keys: [
        activeRow,
        {
          id: "k-2",
          user_id: USER_ID,
          name: "Old Key",
          key_prefix: revokedPrefix,
          key_hash: revokedHash,
          is_active: false,
        },
      ],
    });

    const verified = await verifyApiKeyCore(supabase, rawKey);
    assert.ok(verified);
    assert.equal(verified!.userId, USER_ID);
    assert.equal(verified!.defaultPipelineId, PIPE_ID);

    assert.equal(await verifyApiKeyCore(supabase, revokedRaw), null);
    assert.equal(await verifyApiKeyCore(supabase, "stk_live_invalid_0000"), null);

    console.log("PASS: generates prefixed API keys, verifies SHA-256 hash, and rejects inactive/invalid keys");
  }

  // -------------------------------------------------------------------------
  // 3. SSRF webhook URL validator & HMAC X-Strike-Signature
  // -------------------------------------------------------------------------
  {
    assert.equal(validateWebhookTargetUrl("https://hooks.make.com/abc", { allowHttpInDev: false }).ok, true);
    assert.equal(validateWebhookTargetUrl("http://hooks.make.com/abc", { allowHttpInDev: false }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://127.0.0.1/hook", { allowHttpInDev: true }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://localhost/hook", { allowHttpInDev: true }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://10.0.0.5/hook", { allowHttpInDev: true }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://192.168.1.10/hook", { allowHttpInDev: true }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://169.254.169.254/latest", { allowHttpInDev: true }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://[::1]/hook", { allowHttpInDev: true }).ok, false);
    assert.equal(validateWebhookTargetUrl("https://service.internal/hook", { allowHttpInDev: true }).ok, false);

    const { supabase, db } = createPhase4MockSupabase();
    const hook: CrmOutgoingWebhook = {
      id: "99999999-9999-4999-8999-999999999999",
      userId: USER_ID,
      name: "Make",
      targetUrl: "https://hooks.example.com/crm",
      secret: "whsec_test_secret",
      events: ["deal.created"],
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    let capturedHeaderSig = "";
    let capturedBody = "";
    const delivery = await deliverWebhookCore(
      supabase,
      hook,
      "deal.created",
      { dealId: DEAL_ID },
      {
        lookupImpl: async () => [{ address: "93.184.216.34" }],
        fetchImpl: (async (_url, init) => {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          capturedHeaderSig = headers["X-Strike-Signature"] ?? "";
          capturedBody = String(init?.body ?? "");
          return new Response("ok", { status: 200 });
        }) as typeof fetch,
      },
    );

    assert.equal(delivery.ok, true);
    assert.equal(delivery.statusCode, 200);
    assert.equal(capturedHeaderSig, signWebhookPayload(capturedBody, hook.secret));
    assert.equal(db.crm_webhook_deliveries.length, 1);

    // DNS pointing to private IP must be blocked before fetch
    let fetchCalled = false;
    const blockedDelivery = await deliverWebhookCore(
      supabase,
      { ...hook, targetUrl: "https://evil-dns.example.com/hook" },
      "deal.created",
      { dealId: DEAL_ID },
      {
        lookupImpl: async () => [{ address: "10.20.30.40" }],
        fetchImpl: (async () => {
          fetchCalled = true;
          return new Response("ok", { status: 200 });
        }) as typeof fetch,
      },
    );
    assert.equal(fetchCalled, false);
    assert.equal(blockedDelivery.ok, false);
    assert.ok(blockedDelivery.errorMessage?.includes("приватный"));

    console.log("PASS: blocks SSRF IPs/hostnames (static & DNS) and signs webhook payloads with HMAC-SHA256");
  }

  // -------------------------------------------------------------------------
  // 4. Channel rule priority & open deal deduplication
  // -------------------------------------------------------------------------
  {
    const baseRule = {
      userId: USER_ID,
      pipelineId: PIPE_ID,
      stageId: STAGE_NEW_ID,
      createOnFirstMessage: true,
      dedupeOpenDeal: true,
      isActive: true,
      createdAt: "",
      updatedAt: "",
    };
    const rules: CrmChannelRule[] = [
      { ...baseRule, id: "r-all", provider: "all", agentId: null },
      { ...baseRule, id: "r-wa-gen", provider: "whatsapp", agentId: null },
      { ...baseRule, id: "r-wa-agent", provider: "whatsapp", agentId: AGENT_ID },
    ];

    assert.equal(matchChannelRule(rules, "whatsapp", AGENT_ID)?.id, "r-wa-agent");
    assert.equal(matchChannelRule(rules, "whatsapp", "other-agent")?.id, "r-wa-gen");
    assert.equal(matchChannelRule(rules, "telegram", AGENT_ID)?.id, "r-all");

    const { supabase, db } = createPhase4MockSupabase({
      crm_pipelines: [
        { id: PIPE_ID, user_id: USER_ID, name: "Продажи", is_default: true, position: 0 },
      ],
      crm_stages: [
        {
          id: STAGE_NEW_ID,
          user_id: USER_ID,
          pipeline_id: PIPE_ID,
          name: "Новая",
          stage_type: "active",
          position: 0,
        },
      ],
      crm_channel_rules: [
        {
          id: "r-wa",
          user_id: USER_ID,
          provider: "whatsapp",
          agent_id: AGENT_ID,
          pipeline_id: PIPE_ID,
          stage_id: STAGE_NEW_ID,
          create_on_first_message: true,
          dedupe_open_deal: true,
          is_active: true,
        },
      ],
    });

    const first = await maybeCreateDealFromChannelMessageCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_ID,
      conversationId: CONV_1,
      contactName: "Дамир",
      contactPhone: "+77015554433",
      messagePreview: "Здравствуйте!",
    });
    assert.equal(first.created, true);
    assert.ok(first.dealId);
    assert.equal(db.crm_deals.length, 1);

    // Same conversation_id must dedupe
    const second = await maybeCreateDealFromChannelMessageCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_ID,
      conversationId: CONV_1,
      contactName: "Дамир",
      contactPhone: "+77015554433",
      messagePreview: "Второе сообщение",
    });
    assert.equal(second.created, false);
    assert.equal(second.dealId, first.dealId);
    assert.equal(db.crm_deals.length, 1);

    // Different conversation_id but same phone in same pipeline must also dedupe
    const third = await maybeCreateDealFromChannelMessageCore(supabase, {
      userId: USER_ID,
      provider: "whatsapp",
      agentId: AGENT_ID,
      conversationId: CONV_2,
      contactName: "Дамир",
      contactPhone: "+77015554433",
      messagePreview: "Написал с другого чата",
    });
    assert.equal(third.created, false);
    assert.equal(db.crm_deals.length, 1);

    console.log("PASS: matches channel rules by specificity and deduplicates open deals by conversation & contact");
  }

  // -------------------------------------------------------------------------
  // 5. Stage triggers (template rendering, dueAt offset, create_task, notify, recursion guard)
  // -------------------------------------------------------------------------
  {
    const rendered = renderTriggerTemplate(
      "Дожать {{deal_title}} ({{contact_name}}) на этапе {{stage_name}}",
      { dealTitle: "CRM Внедрение", contactName: "Алия", stageName: "КП" },
    );
    assert.equal(rendered, "Дожать CRM Внедрение (Алия) на этапе КП");

    const baseNow = new Date("2026-12-20T10:00:00.000Z");
    assert.equal(
      computeDueAtFromOffsetHours(24, baseNow),
      "2026-12-21T10:00:00.000Z",
    );

    const { supabase, db } = createPhase4MockSupabase({
      crm_stages: [
        {
          id: STAGE_KP_ID,
          user_id: USER_ID,
          pipeline_id: PIPE_ID,
          name: "Предложение / КП",
          stage_type: "active",
          position: 1,
        },
      ],
      crm_deals: [
        {
          id: DEAL_ID,
          user_id: USER_ID,
          pipeline_id: PIPE_ID,
          stage_id: STAGE_KP_ID,
          title: "Годовой контракт",
          next_task_at: null,
        },
      ],
      crm_stage_triggers: [
        {
          id: "t-1",
          user_id: USER_ID,
          pipeline_id: PIPE_ID,
          stage_id: STAGE_KP_ID,
          action_type: "create_task",
          config: {
            taskType: "follow_up",
            titleTemplate: "Проверить КП: {{deal_title}} — {{contact_name}}",
            dueOffsetHours: 12,
          },
          is_active: true,
        },
        {
          id: "t-2",
          user_id: USER_ID,
          pipeline_id: PIPE_ID,
          stage_id: STAGE_KP_ID,
          action_type: "notify",
          config: {
            titleTemplate: "КП отправлено по {{deal_title}}",
          },
          is_active: true,
        },
      ],
    });

    const skipped = await runStageTriggersCore(supabase, {
      userId: USER_ID,
      dealId: DEAL_ID,
      pipelineId: PIPE_ID,
      stageId: STAGE_KP_ID,
      depth: 1,
    });
    assert.equal(skipped.executed, 0, "recursion guard skips depth > 0");

    const res = await runStageTriggersCore(
      supabase,
      {
        userId: USER_ID,
        dealId: DEAL_ID,
        pipelineId: PIPE_ID,
        stageId: STAGE_KP_ID,
        dealTitle: "Годовой контракт",
        contactName: "Олег",
        ownerId: USER_ID,
        ownerName: "Менеджер",
      },
      { now: baseNow },
    );

    assert.equal(res.executed, 2);
    assert.equal(db.crm_tasks.length, 1);
    assert.equal(db.crm_tasks[0]!.title, "Проверить КП: Годовой контракт — Олег");
    assert.equal(db.crm_tasks[0]!.due_at, "2026-12-20T22:00:00.000Z");
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-20T22:00:00.000Z");
    assert.ok(
      db.crm_activities.some(
        (a) => a.type === "automation_notice" && a.body === "КП отправлено по Годовой контракт",
      ),
    );

    console.log("PASS: executes stage triggers with template interpolation, due offset, notify activity, and recursion guard");
  }

  console.log("\nALL 5 CRM PHASE 4 TESTS PASSED");
}

void runTests();
