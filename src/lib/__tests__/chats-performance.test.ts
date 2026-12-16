import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ChatMessage, ChatThread } from "@/lib/chat-types";
import {
  handleChatMessagesGet,
  handleChatsGet,
  listConversationsCore,
  listMessagesCore,
} from "@/lib/chats-core";

type QueryCall = {
  table: string;
  selectCols: string | null;
  filters: Array<{ op: string; args: unknown[] }>;
  order: { col: string; opts?: Record<string, unknown> } | null;
  limitVal: number | null;
  singleMode: "maybeSingle" | null;
};

type QueryResult = { data: unknown; error: { message: string } | null };

function createMockSupabase(resolver: (call: QueryCall) => QueryResult | Promise<QueryResult>) {
  const calls: QueryCall[] = [];

  const client = {
    from(table: string) {
      const call: QueryCall = {
        table,
        selectCols: null,
        filters: [],
        order: null,
        limitVal: null,
        singleMode: null,
      };

      const execute = async () => {
        calls.push({
          ...call,
          filters: [...call.filters],
        });
        return resolver(call);
      };

      const builder: Record<string, unknown> = {
        select(cols: string) {
          call.selectCols = cols;
          return builder;
        },
        eq(col: string, val: unknown) {
          call.filters.push({ op: "eq", args: [col, val] });
          return builder;
        },
        gt(col: string, val: unknown) {
          call.filters.push({ op: "gt", args: [col, val] });
          return builder;
        },
        in(col: string, vals: unknown[]) {
          call.filters.push({ op: "in", args: [col, vals] });
          return builder;
        },
        or(expr: string) {
          call.filters.push({ op: "or", args: [expr] });
          return builder;
        },
        order(col: string, opts?: Record<string, unknown>) {
          call.order = { col, opts };
          return builder;
        },
        limit(val: number) {
          call.limitVal = val;
          return builder;
        },
        maybeSingle() {
          call.singleMode = "maybeSingle";
          return execute();
        },
        then(onFulfilled: (val: QueryResult) => unknown, onRejected?: (err: unknown) => unknown) {
          return execute().then(onFulfilled, onRejected);
        },
      };

      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    calls,
  };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CONV_1 = "22222222-2222-4222-8222-222222222222";
const CONV_2 = "33333333-3333-4333-8333-333333333333";
const AGENT_WA = "44444444-4444-4444-8444-444444444444";
const AGENT_WIDGET = "55555555-5555-4555-8555-555555555555";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. listConversationsCore reads bot_paused_until/reason in single query, filters cleared chats in SQL, skips readBotStates and agents when no widget chats exist
  {
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    const { supabase, calls } = createMockSupabase((call) => {
      if (call.table === "conversations") {
        return {
          data: [
            {
              id: CONV_1,
              agent_id: AGENT_WA,
              contact_name: "Анна",
              contact_handle: "79991112233",
              external_chat_id: "79991112233@c.us",
              last_message_preview: "Привет",
              last_message_at: "2026-12-16T10:00:00.000Z",
              context_cleared_at: null,
              bot_paused_until: futureIso,
              bot_paused_reason: "bot_detected",
              integrations: { provider: "whatsapp" },
            },
            {
              id: CONV_2,
              agent_id: AGENT_WA,
              contact_name: "Иван",
              contact_handle: "@ivan",
              external_chat_id: "12345",
              last_message_preview: "Ок",
              last_message_at: "2026-12-16T09:00:00.000Z",
              context_cleared_at: null,
              bot_paused_until: pastIso,
              bot_paused_reason: "bot_detected",
              integrations: { provider: "telegram" },
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected query to table ${call.table}`);
    });

    let readBotStatesCalls = 0;
    const threads = await listConversationsCore(supabase, USER_ID, null, {
      readBotStates: async () => {
        readBotStatesCalls += 1;
        return new Map();
      },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.table, "conversations");
    assert.ok(calls[0]!.selectCols?.includes("bot_paused_until"));
    assert.ok(calls[0]!.selectCols?.includes("bot_paused_reason"));
    assert.ok(calls[0]!.filters.some((f) => f.op === "or" && f.args[0] === "context_cleared_at.is.null,last_message_at.not.is.null"));
    assert.deepEqual(calls[0]!.order, { col: "last_message_at", opts: { ascending: false, nullsFirst: false } });
    assert.equal(readBotStatesCalls, 0);

    assert.equal(threads.length, 2);
    assert.equal(threads[0]!.botActive, false);
    assert.equal(threads[0]!.pausedReason, "bot_detected");
    assert.equal(threads[1]!.botActive, true);
    assert.equal(threads[1]!.pausedReason, null);
    assert.equal(threads[0]!.operatorName, null);
    pass("listConversationsCore reads bot state inline without readBotStates or agents query for non-widget channels");
  }

  // 2. listConversationsCore queries agents ONLY for widget conversations
  {
    const { supabase, calls } = createMockSupabase((call) => {
      if (call.table === "conversations") {
        return {
          data: [
            {
              id: CONV_1,
              agent_id: AGENT_WA,
              contact_name: "WA Client",
              contact_handle: "79990001122",
              external_chat_id: "79990001122@c.us",
              last_message_preview: "hi",
              last_message_at: "2026-12-16T10:00:00.000Z",
              context_cleared_at: null,
              bot_paused_until: null,
              bot_paused_reason: null,
              integrations: { provider: "whatsapp" },
            },
            {
              id: CONV_2,
              agent_id: AGENT_WIDGET,
              contact_name: "Site Visitor",
              contact_handle: "",
              external_chat_id: "visitor-1",
              last_message_preview: "hello",
              last_message_at: "2026-12-16T09:50:00.000Z",
              context_cleared_at: null,
              bot_paused_until: null,
              bot_paused_reason: null,
              integrations: { provider: "widget" },
            },
          ],
          error: null,
        };
      }
      if (call.table === "agents") {
        return {
          data: [{ id: AGENT_WIDGET, widget_operator_name: "Елена", widget_agent_name: "Bot" }],
          error: null,
        };
      }
      throw new Error(`Unexpected table ${call.table}`);
    });

    const threads = await listConversationsCore(supabase, USER_ID, null);
    assert.equal(calls.length, 2);
    const agentCall = calls[1]!;
    assert.equal(agentCall.table, "agents");
    assert.deepEqual(agentCall.filters, [{ op: "in", args: ["id", [AGENT_WIDGET]] }]);
    assert.equal(threads[0]!.operatorName, null);
    assert.equal(threads[1]!.operatorName, "Елена");
    pass("listConversationsCore fetches widget operators only for widget agent IDs");
  }

  // 3. listConversationsCore falls back to readBotStates only when bot_paused_* columns are missing
  {
    let convQueryCount = 0;
    const { supabase } = createMockSupabase((call) => {
      if (call.table === "conversations") {
        convQueryCount += 1;
        if (convQueryCount === 1) {
          return {
            data: null,
            error: { message: "column conversations.bot_paused_reason does not exist" },
          };
        }
        return {
          data: [
            {
              id: CONV_1,
              agent_id: AGENT_WA,
              contact_name: "Legacy",
              contact_handle: "79990001122",
              external_chat_id: "79990001122@c.us",
              last_message_preview: "hi",
              last_message_at: "2026-12-16T10:00:00.000Z",
              context_cleared_at: null,
              integrations: { provider: "whatsapp" },
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });

    let readBotStatesCalls = 0;
    const threads = await listConversationsCore(supabase, USER_ID, null, {
      readBotStates: async () => {
        readBotStatesCalls += 1;
        return new Map([[CONV_1, { active: false, pausedReason: "bot_detected" }]]);
      },
    });

    assert.equal(convQueryCount, 2);
    assert.equal(readBotStatesCalls, 1);
    assert.equal(threads[0]!.botActive, false);
    assert.equal(threads[0]!.pausedReason, "bot_detected");
    pass("listConversationsCore falls back to readBotStates only on missing anti-bot columns");
  }

  // 4. listMessagesCore: single query with user_id, reverses full history, supports incremental `after`
  {
    const { supabase, calls } = createMockSupabase((call) => {
      assert.equal(call.table, "messages");
      const hasAfter = call.filters.some((f) => f.op === "gt" && f.args[0] === "created_at");
      if (hasAfter) {
        return {
          data: [
            { id: "m3", role: "user", content: "Новое 1", created_at: "2026-12-16T10:02:00.000Z" },
            { id: "m4", role: "system", content: "strike:bot:on", created_at: "2026-12-16T10:02:05.000Z" },
            { id: "m5", role: "assistant", content: "Новое 2", created_at: "2026-12-16T10:03:00.000Z" },
          ],
          error: null,
        };
      }
      // Descending order from DB
      return {
        data: [
          { id: "m2", role: "assistant", content: "Ответ\\nстрока 2", created_at: "2026-12-16T10:01:00.000Z" },
          { id: "m-marker", role: "system", content: "strike:bot:off", created_at: "2026-12-16T10:00:30.000Z" },
          { id: "m1", role: "user", content: "Привет", created_at: "2026-12-16T10:00:00.000Z" },
        ],
        error: null,
      };
    });

    const full = await listMessagesCore(supabase, CONV_1, USER_ID);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]!.filters, [
      { op: "eq", args: ["conversation_id", CONV_1] },
      { op: "eq", args: ["user_id", USER_ID] },
    ]);
    assert.deepEqual(calls[0]!.order, { col: "created_at", opts: { ascending: false } });
    assert.deepEqual(
      full.map((m) => m.id),
      ["m1", "m2"],
    );
    assert.equal(full[1]!.content, "Ответ\nстрока 2");

    const delta = await listMessagesCore(supabase, CONV_1, USER_ID, {
      after: "2026-12-16T10:01:00.000Z",
    });
    assert.equal(calls.length, 2);
    assert.ok(calls[1]!.filters.some((f) => f.op === "gt" && f.args[0] === "created_at" && f.args[1] === "2026-12-16T10:01:00.000Z"));
    assert.deepEqual(calls[1]!.order, { col: "created_at", opts: { ascending: true } });
    assert.deepEqual(
      delta.map((m) => m.id),
      ["m3", "m5"],
    );
    pass("listMessagesCore queries messages directly by user_id, filters bot markers, and supports incremental `after`");
  }

  // 5. handleChatsGet calls getEffectiveUserId once and handles includeFirstMessages=1 & messagesAfter
  {
    let authCalls = 0;
    const passedUserIds: string[] = [];
    const passedAfter: Array<string | null | undefined> = [];

    const mockThreads: ChatThread[] = [
      {
        id: CONV_1,
        agentId: AGENT_WA,
        title: "Клиент 1",
        handle: "79991112233",
        provider: "whatsapp",
        preview: "Привет",
        lastMessageAt: "2026-12-16T10:00:00.000Z",
        botActive: true,
        pausedReason: null,
        operatorName: null,
      },
    ];
    const mockMessages: ChatMessage[] = [
      { id: "m1", role: "user", content: "Привет", createdAt: "2026-12-16T10:00:00.000Z" },
    ];

    const firstLoad = await handleChatsGet(
      new URLSearchParams("agentId=all&includeFirstMessages=1"),
      {
        getEffectiveUserId: async () => {
          authCalls += 1;
          return USER_ID;
        },
        listConversations: async (_agentId, uid) => {
          passedUserIds.push(uid);
          return mockThreads;
        },
        listMessages: async (convId, uid, options) => {
          assert.equal(convId, CONV_1);
          passedUserIds.push(uid);
          passedAfter.push(options?.after);
          return mockMessages;
        },
      },
    );

    assert.equal(authCalls, 1);
    assert.deepEqual(passedUserIds, [USER_ID, USER_ID]);
    assert.equal(firstLoad.status, 200);
    assert.deepEqual(firstLoad.body, {
      conversations: mockThreads,
      messages: mockMessages,
      activeConversationId: CONV_1,
      incremental: false,
    });

    authCalls = 0;
    const deltaPoll = await handleChatsGet(
      new URLSearchParams(`agentId=all&conversation=${CONV_1}&messagesAfter=2026-12-16T10:00:00.000Z`),
      {
        getEffectiveUserId: async () => {
          authCalls += 1;
          return USER_ID;
        },
        listConversations: async () => mockThreads,
        listMessages: async (_convId, _uid, options) => {
          passedAfter.push(options?.after);
          return [];
        },
      },
    );
    assert.equal(authCalls, 1);
    assert.equal(deltaPoll.status, 200);
    assert.equal(passedAfter[1], "2026-12-16T10:00:00.000Z");
    assert.deepEqual(deltaPoll.body, {
      conversations: mockThreads,
      messages: [],
      activeConversationId: CONV_1,
      incremental: true,
    });

    const badAfter = await handleChatsGet(
      new URLSearchParams(`conversation=${CONV_1}&messagesAfter=not-a-date`),
      {
        getEffectiveUserId: async () => USER_ID,
        listConversations: async () => [],
        listMessages: async () => [],
      },
    );
    assert.equal(badAfter.status, 400);
    pass("handleChatsGet resolves effectiveUserId once and supports includeFirstMessages & messagesAfter");
  }

  // 6. handleChatMessagesGet validates UUID/after, resolves auth once, enforces ownership via user_id
  {
    const invalidId = await handleChatMessagesGet("bad-id", new URLSearchParams(), {
      getEffectiveUserId: async () => USER_ID,
      listMessages: async () => [],
    });
    assert.equal(invalidId.status, 400);

    const invalidAfter = await handleChatMessagesGet(CONV_1, new URLSearchParams("after=nope"), {
      getEffectiveUserId: async () => USER_ID,
      listMessages: async () => [],
    });
    assert.equal(invalidAfter.status, 400);

    let authCalls = 0;
    const res = await handleChatMessagesGet(
      CONV_1,
      new URLSearchParams("after=2026-12-16T10:00:00.000Z"),
      {
        getEffectiveUserId: async () => {
          authCalls += 1;
          return USER_ID;
        },
        listMessages: async (convId, uid, opts) => {
          assert.equal(convId, CONV_1);
          assert.equal(uid, USER_ID);
          assert.equal(opts?.after, "2026-12-16T10:00:00.000Z");
          return [{ id: "m2", role: "assistant", content: "Ответ", createdAt: "2026-12-16T10:01:00.000Z" }];
        },
      },
    );
    assert.equal(authCalls, 1);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      messages: [{ id: "m2", role: "assistant", content: "Ответ", createdAt: "2026-12-16T10:01:00.000Z" }],
      incremental: true,
    });

    // Ownership isolation when messages belong to another user
    const { supabase } = createMockSupabase((call) => {
      const uidFilter = call.filters.find((f) => f.op === "eq" && f.args[0] === "user_id");
      assert.equal(uidFilter?.args[1], USER_ID);
      return { data: [], error: null };
    });
    const foreign = await listMessagesCore(supabase, CONV_1, USER_ID);
    assert.deepEqual(foreign, []);
    pass("handleChatMessagesGet validates inputs, calls auth once, and enforces user_id ownership");
  }

  console.log(`\nALL ${passed} CHATS PERFORMANCE TESTS PASSED`);
}

void runTests();
