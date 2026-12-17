import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createDealCore, ensureDefaultPipelineCore, updateDealCore } from "@/lib/crm/core";
import {
  CrmTimelineError,
  createVoiceNoteCore,
  mergeAndFilterTimeline,
  parseAiSummaryOutput,
  sendDealChatReplyCore,
  validateCrmFileUpload,
  validateCrmVoiceUpload,
} from "@/lib/crm/timeline";
import {
  filterTimelineItems,
  getChatSummaryForFeed,
} from "@/lib/crm/timeline-filters";
import type { CrmActivityRecord } from "@/lib/crm/timeline-types";

type Row = Record<string, unknown>;

function createTimelineMockSupabase(initial?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    crm_pipelines: [...(initial?.crm_pipelines ?? [])],
    crm_stages: [...(initial?.crm_stages ?? [])],
    crm_contacts: [...(initial?.crm_contacts ?? [])],
    crm_deals: [...(initial?.crm_deals ?? [])],
    crm_activities: [...(initial?.crm_activities ?? [])],
    crm_attachments: [...(initial?.crm_attachments ?? [])],
    conversations: [...(initial?.conversations ?? [])],
    messages: [...(initial?.messages ?? [])],
    site_submissions: [...(initial?.site_submissions ?? [])],
  };

  let seq = 1;
  const nextUuid = () => {
    const hex = String(seq++).padStart(12, "0");
    return `00000000-0000-4000-8000-${hex}`;
  };

  const client = {
    storage: {
      from() {
        return {
          createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }),
          remove: async () => ({ data: [], error: null }),
        };
      },
    },
    from(table: string) {
      let mode: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row | Row[] | null = null;
      let selectCols = "*";
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ col: string; asc: boolean }> = [];
      let limitVal: number | null = null;
      let singleMode: "single" | "maybeSingle" | null = null;

      const applyFilters = (rows: Row[]) => rows.filter((row) => filters.every((fn) => fn(row)));

      const hydrateRow = (row: Row) => {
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
            inserted.push(hydrateRow(row));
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
            updated.push(hydrateRow(row));
          }
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: updated[0] ?? null, error: null };
          }
          return { data: updated, error: null };
        }

        if (mode === "delete") {
          const matched = new Set(applyFilters(tableRows));
          const removed = tableRows.filter((r) => matched.has(r)).map(hydrateRow);
          db[table] = tableRows.filter((r) => !matched.has(r));
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: removed[0] ?? null, error: null };
          }
          return { data: removed, error: null };
        }

        let rows = applyFilters(tableRows).map(hydrateRow);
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
        if (singleMode === "single" || singleMode === "maybeSingle") {
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null };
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
        single() {
          singleMode = "single";
          return execute();
        },
        maybeSingle() {
          singleMode = "maybeSingle";
          return execute();
        },
        then(onFulfilled: (val: unknown) => unknown, onRejected?: (err: unknown) => unknown) {
          return execute().then(onFulfilled, onRejected);
        },
      };

      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    db,
  };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "99999999-9999-4999-8999-999999999999";
const DEAL_ID = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "33333333-3333-4333-8333-333333333333";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Chronological merging, deduplication of voice calls, ai_summary extraction, and filtering
  {
    const activities: CrmActivityRecord[] = [
      {
        id: "act-created",
        userId: USER_ID,
        dealId: DEAL_ID,
        contactId: null,
        type: "deal_created",
        body: "Сделка создана",
        metadata: {},
        authorId: null,
        authorName: null,
        createdAt: "2026-12-16T09:00:00.000Z",
        attachments: [],
      },
      {
        id: "act-note",
        userId: USER_ID,
        dealId: DEAL_ID,
        contactId: null,
        type: "note_text",
        body: "Клиент просит КП к пятнице",
        metadata: {},
        authorId: USER_ID,
        authorName: "Сергей",
        createdAt: "2026-12-16T09:15:00.000Z",
        attachments: [],
      },
      {
        id: "act-file",
        userId: USER_ID,
        dealId: DEAL_ID,
        contactId: null,
        type: "file",
        body: "kp.pdf",
        metadata: {},
        authorId: USER_ID,
        authorName: "Сергей",
        createdAt: "2026-12-16T09:20:00.000Z",
        attachments: [],
      },
      {
        id: "act-call",
        userId: USER_ID,
        dealId: DEAL_ID,
        contactId: null,
        type: "call",
        body: "Звонок",
        metadata: { voiceSessionId: "vs-1", durationSec: 45 },
        authorId: null,
        authorName: "Агент Анна",
        createdAt: "2026-12-16T09:05:00.000Z",
        attachments: [],
      },
      {
        id: "act-ai",
        userId: USER_ID,
        dealId: DEAL_ID,
        contactId: null,
        type: "ai_summary",
        body: "Позвонить",
        metadata: {
          sections: {
            need: "Автоматизация продаж",
            objections: "Нет",
            agreements: "КП в пятницу",
            nextStep: "Отправить расчёт",
          },
        },
        authorId: USER_ID,
        authorName: "AI",
        createdAt: "2026-12-16T09:30:00.000Z",
        attachments: [],
      },
    ];

    const mergedAll = mergeAndFilterTimeline({
      activities,
      chatMessages: [
        {
          id: "msg-1",
          conversationId: CONV_ID,
          provider: "whatsapp",
          role: "user",
          body: "Здравствуйте, сколько стоит?",
          createdAt: "2026-12-16T09:10:00.000Z",
        },
      ],
      voiceCalls: [
        // Duplicate of act-call (vs-1) -> enriches recordingUrl without creating duplicate item
        {
          sessionId: "vs-1",
          durationSec: 45,
          recordingUrl: "/api/voice/sessions/vs-1/recording",
          transcript: [{ role: "user", text: "Алло" }],
          createdAt: "2026-12-16T09:05:00.000Z",
          agentName: "Агент Анна",
        },
      ],
      filter: "all",
      limit: 60,
    });

    assert.equal(mergedAll.items.length, 5);
    assert.deepEqual(
      mergedAll.items.map((i) => i.id),
      ["act-created", "act-call", "chat:msg-1", "act-note", "act-file"],
    );
    const callItem = mergedAll.items[1]!;
    assert.equal(callItem.kind, "call");
    if (callItem.kind === "call") {
      assert.equal(callItem.recordingUrl, "/api/voice/sessions/vs-1/recording");
      assert.equal(callItem.transcript.length, 1);
    }
    assert.equal(mergedAll.latestAiSummary?.sections.need, "Автоматизация продаж");
    assert.deepEqual(mergedAll.countsByFilter, {
      all: 5,
      feed: 4,
      chats: 1,
      calls: 1,
      notes: 1,
      files: 1,
      events: 1,
      system: 1,
    });

    // Feed tab excludes chat messages, keeps calls/notes/files/events
    const feedOnly = filterTimelineItems(mergedAll.items, "feed");
    assert.deepEqual(
      feedOnly.map((i) => i.id),
      ["act-created", "act-call", "act-note", "act-file"],
    );

    const chatsOnly = filterTimelineItems(mergedAll.items, "chats");
    assert.deepEqual(
      chatsOnly.map((i) => i.id),
      ["chat:msg-1"],
    );

    const callsOnly = filterTimelineItems(mergedAll.items, "calls");
    assert.deepEqual(
      callsOnly.map((i) => i.id),
      ["act-call"],
    );

    const eventsOnly = filterTimelineItems(mergedAll.items, "events");
    assert.deepEqual(
      eventsOnly.map((i) => i.id),
      ["act-created"],
    );

    const chatSummary = getChatSummaryForFeed(mergedAll.items);
    assert.ok(chatSummary);
    assert.equal(chatSummary.count, 1);
    assert.equal(chatSummary.provider, "whatsapp");
    assert.equal(chatSummary.conversationId, CONV_ID);
    assert.equal(chatSummary.lastMessageBody, "Здравствуйте, сколько стоит?");
    assert.equal(getChatSummaryForFeed(feedOnly), null);

    const notesOnly = mergeAndFilterTimeline({
      activities,
      chatMessages: [],
      voiceCalls: [],
      filter: "notes",
      limit: 60,
    });
    assert.equal(notesOnly.items.length, 1);
    assert.equal(notesOnly.items[0]!.id, "act-note");
    pass("merges activities, chat messages, and voice calls chronologically and filters accurately");
  }

  // 2. Auto-logging of deal_created and stage_change
  {
    const { supabase, db } = createTimelineMockSupabase();
    const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, USER_ID, {
      skipLegacySync: true,
    });
    const stage1 = defaultPipeline.stages[0]!;
    const lostStage = defaultPipeline.stages.find((s) => s.stageType === "lost")!;

    const deal = await createDealCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      stageId: stage1.id,
      title: "Сделка автолога",
      amount: 1500,
    });

    assert.equal(deal.currency, "USD");
    assert.equal(db.crm_activities.length, 1);
    assert.equal(db.crm_activities[0]!.type, "deal_created");
    assert.equal(db.crm_activities[0]!.deal_id, deal.id);

    await updateDealCore(supabase, USER_ID, deal.id, {
      stageId: lostStage.id,
      lostReason: "Дорого",
    });

    assert.equal(db.crm_activities.length, 2);
    const stageEvent = db.crm_activities[1]!;
    assert.equal(stageEvent.type, "stage_change");
    assert.ok(String(stageEvent.body).includes(stage1.name));
    assert.ok(String(stageEvent.body).includes(lostStage.name));
    const meta = stageEvent.metadata as Record<string, unknown>;
    assert.equal(meta.fromStageName, stage1.name);
    assert.equal(meta.toStageName, lostStage.name);
    assert.equal(meta.lostReason, "Дорого");
    pass("auto-logs deal_created and stage_change with stage names and lostReason");
  }

  // 3. File & voice upload validation + STT failure fallback preserves audio
  {
    const okPdf = validateCrmFileUpload({
      name: "Proposal.pdf",
      size: 1024,
      mimeType: "application/pdf",
    });
    assert.equal(okPdf.ok, true);

    const tooBig = validateCrmFileUpload({
      name: "huge.pdf",
      size: 25 * 1024 * 1024,
      mimeType: "application/pdf",
    });
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) assert.equal(tooBig.status, 413);

    const blockedMime = validateCrmFileUpload({
      name: "virus.exe",
      size: 512,
      mimeType: "application/x-msdownload",
    });
    assert.equal(blockedMime.ok, false);
    if (!blockedMime.ok) assert.equal(blockedMime.status, 415);

    const voiceOk = validateCrmVoiceUpload({
      size: 4096,
      mimeType: "audio/webm;codecs=opus",
    });
    assert.equal(voiceOk.ok, true);
    if (voiceOk.ok) {
      assert.equal(voiceOk.mimeType, "audio/webm");
      assert.equal(voiceOk.ext, "webm");
    }

    const { supabase, db } = createTimelineMockSupabase({
      crm_deals: [
        {
          id: DEAL_ID,
          user_id: USER_ID,
          stage_id: "s1",
          contact_id: null,
          title: "Сделка голос",
          amount: 0,
          currency: "USD",
        },
      ],
    });

    let uploadedPath = "";
    const voiceItem = await createVoiceNoteCore(
      supabase,
      USER_ID,
      DEAL_ID,
      {
        bytes: Buffer.from("fake-audio-bytes"),
        mimeType: "audio/webm;codecs=opus",
        durationSec: 14,
        author: { id: USER_ID, name: "Сергей" },
      },
      {
        uploadStorage: async (path) => {
          uploadedPath = path;
        },
        signUrl: async (path) => `https://signed/${path}`,
        transcribe: async () => {
          throw new Error("OpenAI Whisper timeout");
        },
      },
    );

    assert.ok(uploadedPath.startsWith(`${USER_ID}/${DEAL_ID}/`));
    assert.equal(voiceItem.kind, "activity");
    if (voiceItem.kind === "activity") {
      assert.equal(voiceItem.activityType, "note_voice");
      assert.equal(voiceItem.body, "");
      assert.equal(voiceItem.metadata.transcriptionFailed, true);
      assert.equal(voiceItem.attachments.length, 1);
      assert.equal(voiceItem.attachments[0]!.transcript, null);
      assert.ok(voiceItem.attachments[0]!.signedUrl?.includes("https://signed/"));
    }
    assert.equal(db.crm_attachments.length, 1);
    pass("validates file/voice uploads and preserves audio when STT transcription fails");
  }

  // 4. AI summary JSON parsing & malformed fallback
  {
    const parsedFenced = parseAiSummaryOutput(
      '```json\n{"need":"Нужен бот","objections":"Дорого","agreements":"Созвон завтра","nextStep":"Отправить КП"}\n```',
    );
    assert.deepEqual(parsedFenced, {
      need: "Нужен бот",
      objections: "Дорого",
      agreements: "Созвон завтра",
      nextStep: "Отправить КП",
    });

    const fallback = parseAiSummaryOutput("Просто текстовый ответ без JSON");
    assert.equal(fallback.need, "Просто текстовый ответ без JSON");
    assert.ok(fallback.nextStep.length > 0);
    pass("parses fenced AI summary JSON and handles malformed output gracefully");
  }

  // 5. Ownership checks when replying to client chat from Deal Card
  {
    const { supabase } = createTimelineMockSupabase({
      crm_deals: [
        {
          id: DEAL_ID,
          user_id: USER_ID,
          stage_id: "s1",
          contact_id: null,
          conversation_id: CONV_ID,
          title: "Сделка чат",
          amount: 0,
          currency: "USD",
        },
      ],
      conversations: [
        {
          id: CONV_ID,
          user_id: OTHER_USER,
          integrations: { provider: "whatsapp" },
        },
      ],
    });

    // Foreign user trying to reply to USER_ID's deal -> 404
    await assert.rejects(
      () =>
        sendDealChatReplyCore(supabase, OTHER_USER, DEAL_ID, "Привет", {
          sendOperatorReply: async () => ({ ok: true, messageId: "m1" }),
        }),
      (err: unknown) => err instanceof CrmTimelineError && err.status === 404,
    );

    // Owner trying to reply when linked conversation belongs to another user -> 404
    await assert.rejects(
      () =>
        sendDealChatReplyCore(supabase, USER_ID, DEAL_ID, "Привет", {
          sendOperatorReply: async () => ({ ok: true, messageId: "m1" }),
        }),
      (err: unknown) => err instanceof CrmTimelineError && err.status === 404,
    );

    // Fix conversation owner -> reply succeeds
    const { supabase: ownedSupabase } = createTimelineMockSupabase({
      crm_deals: [
        {
          id: DEAL_ID,
          user_id: USER_ID,
          stage_id: "s1",
          contact_id: null,
          conversation_id: CONV_ID,
          title: "Сделка чат",
          amount: 0,
          currency: "USD",
        },
      ],
      conversations: [
        {
          id: CONV_ID,
          user_id: USER_ID,
          integrations: { provider: "telegram" },
        },
      ],
    });

    const replyItem = await sendDealChatReplyCore(ownedSupabase, USER_ID, DEAL_ID, "Добрый день!", {
      sendOperatorReply: async (convId, text) => {
        assert.equal(convId, CONV_ID);
        assert.equal(text, "Добрый день!");
        return { ok: true, messageId: "msg-99" };
      },
    });
    assert.equal(replyItem.kind, "chat_message");
    if (replyItem.kind === "chat_message") {
      assert.equal(replyItem.provider, "telegram");
      assert.equal(replyItem.body, "Добрый день!");
    }
    pass("enforces deal and conversation ownership when sending chat reply from Deal Card");
  }

  console.log(`\nALL ${passed} CRM TIMELINE TESTS PASSED`);
}

void runTests();
