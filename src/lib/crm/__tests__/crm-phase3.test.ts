import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CrmPhase3Error,
  completeTaskCore,
  computeTaskTrafficLight,
  createTaskCore,
  deleteTaskCore,
  groupDuplicateContacts,
  mergeContactsCore,
  pickNextRoundRobinMember,
  updateTaskCore,
  validateAndCoerceCustomFields,
} from "@/lib/crm/phase3";
import type { CrmFieldDefinition, CrmRoundRobinMember } from "@/lib/crm/phase3-types";
import type { CrmContactWithStats } from "@/lib/crm/types";

type Row = Record<string, unknown>;

function createPhase3MockSupabase(initial?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    crm_pipelines: [...(initial?.crm_pipelines ?? [])],
    crm_stages: [...(initial?.crm_stages ?? [])],
    crm_contacts: [...(initial?.crm_contacts ?? [])],
    crm_deals: [...(initial?.crm_deals ?? [])],
    crm_tasks: [...(initial?.crm_tasks ?? [])],
    crm_activities: [...(initial?.crm_activities ?? [])],
    crm_field_definitions: [...(initial?.crm_field_definitions ?? [])],
    crm_team_settings: [...(initial?.crm_team_settings ?? [])],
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
              created_at: typeof item.created_at === "string" ? item.created_at : new Date().toISOString(),
              updated_at: typeof item.updated_at === "string" ? item.updated_at : new Date().toISOString(),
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
        if (limitVal !== null) rows = rows.slice(0, limitVal);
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
        in(col: string, vals: unknown[]) {
          filters.push((row) => vals.includes(row[col]));
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((row) => (val === null ? row[col] === null || row[col] === undefined : row[col] === val));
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
const DEAL_ID = "22222222-2222-4222-8222-222222222222";
const CONTACT_1 = "33333333-3333-4333-8333-333333333333";
const CONTACT_2 = "44444444-4444-4444-8444-444444444444";
const CONTACT_3 = "55555555-5555-4555-8555-555555555555";
const MEMBER_1 = "66666666-6666-4666-8666-666666666666";
const MEMBER_2 = "77777777-7777-4777-8777-777777777777";
const MEMBER_3 = "88888888-8888-4888-8888-888888888888";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. next_task_at sync across create, reschedule, complete (with nextTask + task_done), and delete
  {
    const { supabase, db } = createPhase3MockSupabase({
      crm_deals: [
        {
          id: DEAL_ID,
          user_id: USER_ID,
          stage_id: "s1",
          contact_id: CONTACT_1,
          title: "Сделка с задачами",
          amount: 2000,
          currency: "USD",
          next_task_at: null,
        },
      ],
      crm_contacts: [{ id: CONTACT_1, user_id: USER_ID, name: "Иван", phone: "+79990001122" }],
    });

    const tLate = await createTaskCore(supabase, USER_ID, {
      dealId: DEAL_ID,
      type: "proposal",
      title: "Отправить КП",
      dueAt: "2026-12-20T12:00:00.000Z",
      authorName: "Сергей",
    });
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-20T12:00:00.000Z");

    const tEarly = await createTaskCore(supabase, USER_ID, {
      dealId: DEAL_ID,
      type: "call",
      title: "Уточнить требования",
      dueAt: "2026-12-18T09:00:00.000Z",
    });
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-18T09:00:00.000Z");

    // Reschedule early task later than tLate -> next_task_at moves to tLate
    await updateTaskCore(supabase, USER_ID, tEarly.id, {
      dueAt: "2026-12-25T10:00:00.000Z",
    });
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-20T12:00:00.000Z");

    // Complete tLate and schedule immediate follow-up at 2026-12-22
    const completed = await completeTaskCore(supabase, USER_ID, tLate.id, {
      resultNote: "Клиент согласовал бюджет",
      authorId: USER_ID,
      authorName: "Сергей",
      nextTask: {
        type: "follow_up",
        title: "Проверить оплату",
        dueAt: "2026-12-22T15:00:00.000Z",
      },
    });
    assert.ok(completed.task.completedAt);
    assert.ok(completed.nextTask);
    assert.equal(completed.nextTaskAt, "2026-12-22T15:00:00.000Z");
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-22T15:00:00.000Z");
    assert.ok(db.crm_activities.some((a) => a.type === "task_done" && String(a.body).includes("Клиент согласовал бюджет")));

    // Delete both remaining open tasks -> next_task_at becomes null
    await deleteTaskCore(supabase, USER_ID, completed.nextTask!.id);
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-25T10:00:00.000Z");
    await deleteTaskCore(supabase, USER_ID, tEarly.id);
    assert.equal(db.crm_deals[0]!.next_task_at, null);
    pass("syncs deal next_task_at on create, reschedule, complete (+nextTask & task_done), and delete");
  }

  // 2. Contact duplicate grouping and mergeContactsCore
  {
    const mkContact = (
      id: string,
      overrides: Partial<CrmContactWithStats>,
    ): CrmContactWithStats => ({
      id,
      userId: USER_ID,
      name: "Клиент",
      phone: null,
      phoneNormalized: null,
      email: null,
      emailNormalized: null,
      company: null,
      address: null,
      telegramHandle: null,
      instagramHandle: null,
      tags: [],
      customFields: {},
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
      dealsCount: 0,
      totalAmount: 0,
      ...overrides,
    });

    const groups = groupDuplicateContacts([
      mkContact(CONTACT_1, { phoneNormalized: "79991112233", dealsCount: 2 }),
      mkContact(CONTACT_2, { phoneNormalized: "79991112233", emailNormalized: "a@b.c" }),
      mkContact(CONTACT_3, { phoneNormalized: "79990009988" }),
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.contacts[0]!.id, CONTACT_1);
    assert.equal(groups[0]!.contacts[1]!.id, CONTACT_2);

    const { supabase, db } = createPhase3MockSupabase({
      crm_contacts: [
        {
          id: CONTACT_1,
          user_id: USER_ID,
          name: "Анна",
          phone: "+7 999 111-22-33",
          phone_normalized: "79991112233",
          email: null,
          email_normalized: null,
          company: null,
          telegram_handle: null,
          instagram_handle: null,
          tags: ["VIP"],
          custom_fields: { city: "Москва" },
          created_at: "2026-12-01T10:00:00.000Z",
        },
        {
          id: CONTACT_2,
          user_id: USER_ID,
          name: "Анна С.",
          phone: "79991112233",
          phone_normalized: "79991112233",
          email: "anna@acme.ru",
          email_normalized: "anna@acme.ru",
          company: "Acme",
          telegram_handle: "anna_acme",
          instagram_handle: null,
          tags: ["Квиз", "VIP"],
          custom_fields: { city: "Питер", niche: "SaaS" },
          created_at: "2026-12-02T10:00:00.000Z",
        },
      ],
      crm_deals: [
        { id: DEAL_ID, user_id: USER_ID, contact_id: CONTACT_2, amount: 5000 },
      ],
      crm_tasks: [
        { id: "t1", user_id: USER_ID, contact_id: CONTACT_2, title: "Звонок" },
      ],
      crm_activities: [
        { id: "a1", user_id: USER_ID, contact_id: CONTACT_2, type: "note_text", body: "Привет" },
      ],
    });

    await assert.rejects(
      () =>
        mergeContactsCore(supabase, USER_ID, {
          primaryContactId: CONTACT_1,
          duplicateContactIds: [CONTACT_1],
        }),
      (err: unknown) => err instanceof CrmPhase3Error,
    );

    const merged = await mergeContactsCore(supabase, USER_ID, {
      primaryContactId: CONTACT_1,
      duplicateContactIds: [CONTACT_2],
    });

    assert.equal(merged.movedDeals, 1);
    assert.equal(merged.movedTasks, 1);
    assert.equal(merged.movedActivities, 1);
    assert.equal(merged.deletedCount, 1);
    assert.equal(db.crm_contacts.length, 1);
    assert.equal(merged.primaryContact.emailNormalized, "anna@acme.ru");
    assert.equal(merged.primaryContact.company, "Acme");
    assert.deepEqual(merged.primaryContact.tags.sort(), ["VIP", "Квиз"].sort());
    // Primary contact custom_fields take priority over duplicate
    assert.equal(merged.primaryContact.customFields.city, "Москва");
    assert.equal(merged.primaryContact.customFields.niche, "SaaS");
    assert.equal(db.crm_deals[0]!.contact_id, CONTACT_1);
    assert.equal(db.crm_tasks[0]!.contact_id, CONTACT_1);
    assert.equal(db.crm_activities[0]!.contact_id, CONTACT_1);
    pass("groups duplicate contacts and merges fields, tags, custom_fields, and linked entities safely");
  }

  // 3. Round-Robin algorithm
  {
    const members: CrmRoundRobinMember[] = [
      { userId: MEMBER_1, name: "Аня", email: "a@x.ru", active: true },
      { userId: MEMBER_2, name: "Боря", email: "b@x.ru", active: false },
      { userId: MEMBER_3, name: "Вика", email: "v@x.ru", active: true },
    ];

    const step0 = pickNextRoundRobinMember(members, 0);
    assert.equal(step0.member?.userId, MEMBER_1);
    assert.equal(step0.nextCursor, 1);

    const step1 = pickNextRoundRobinMember(members, step0.nextCursor);
    assert.equal(step1.member?.userId, MEMBER_3);
    assert.equal(step1.nextCursor, 0);

    const empty = pickNextRoundRobinMember(
      members.map((m) => ({ ...m, active: false })),
      0,
    );
    assert.equal(empty.member, null);
    assert.equal(empty.nextCursor, 0);
    pass("rotates active Round-Robin members, skips inactive ones, and handles empty queue safely");
  }

  // 4. Custom fields validation & coercion (text, number, select, date, checkbox)
  {
    const defs: CrmFieldDefinition[] = [
      { id: "1", userId: USER_ID, entityType: "deal", fieldKey: "city", label: "Город", fieldType: "text", options: [], position: 0, isRequired: false, createdAt: "" },
      { id: "2", userId: USER_ID, entityType: "deal", fieldKey: "seats", label: "Мест", fieldType: "number", options: [], position: 1, isRequired: false, createdAt: "" },
      { id: "3", userId: USER_ID, entityType: "deal", fieldKey: "plan", label: "Тариф", fieldType: "select", options: ["Start", "Pro"], position: 2, isRequired: false, createdAt: "" },
      { id: "4", userId: USER_ID, entityType: "deal", fieldKey: "launch_at", label: "Запуск", fieldType: "date", options: [], position: 3, isRequired: false, createdAt: "" },
      { id: "5", userId: USER_ID, entityType: "deal", fieldKey: "nda", label: "NDA", fieldType: "checkbox", options: [], position: 4, isRequired: false, createdAt: "" },
    ];

    const coerced = validateAndCoerceCustomFields(
      {
        city: "  Алматы ",
        seats: "15",
        plan: "Pro",
        launch_at: "2026-12-30T10:00:00.000Z",
        nda: "1",
        unknown_key: "ignored",
      },
      defs,
    );

    assert.deepEqual(coerced, {
      city: "Алматы",
      seats: 15,
      plan: "Pro",
      launch_at: "2026-12-30",
      nda: true,
    });

    assert.throws(
      () => validateAndCoerceCustomFields({ seats: "abc" }, defs),
      (err: unknown) => err instanceof CrmPhase3Error,
    );
    assert.throws(
      () => validateAndCoerceCustomFields({ plan: "Enterprise" }, defs),
      (err: unknown) => err instanceof CrmPhase3Error,
    );
    pass("validates and coerces text, number, select, date, and checkbox custom fields");
  }

  // 5. Task traffic light status
  {
    const nowMs = Date.parse("2026-12-16T12:00:00.000Z");
    assert.equal(computeTaskTrafficLight(null, nowMs), "no_task");
    assert.equal(computeTaskTrafficLight("2026-12-16T11:59:00.000Z", nowMs), "overdue");
    assert.equal(computeTaskTrafficLight("2026-12-16T13:00:00.000Z", nowMs), "scheduled");
    pass("computes task traffic light (overdue, no_task, scheduled) accurately");
  }

  // 6. Re-linking a task between deals & unlinking syncs next_task_at on both deals
  {
    const DEAL_2 = "99999999-9999-4999-8999-999999999999";
    const { supabase, db } = createPhase3MockSupabase({
      crm_deals: [
        {
          id: DEAL_ID,
          user_id: USER_ID,
          stage_id: "s1",
          contact_id: CONTACT_1,
          title: "Сделка А",
          amount: 1000,
          currency: "EUR",
          next_task_at: null,
        },
        {
          id: DEAL_2,
          user_id: USER_ID,
          stage_id: "s1",
          contact_id: CONTACT_2,
          title: "Сделка Б",
          amount: 2000,
          currency: "EUR",
          next_task_at: null,
        },
      ],
      crm_contacts: [
        { id: CONTACT_1, user_id: USER_ID, name: "Иван", phone: "+421900111222" },
        { id: CONTACT_2, user_id: USER_ID, name: "Анна", phone: "+421900333444" },
      ],
    });

    const task = await createTaskCore(supabase, USER_ID, {
      dealId: DEAL_ID,
      type: "call",
      title: "Позвонить",
      dueAt: "2026-12-24T10:00:00.000Z",
    });
    assert.equal(db.crm_deals[0]!.next_task_at, "2026-12-24T10:00:00.000Z");
    assert.equal(db.crm_deals[1]!.next_task_at, null);

    // Re-link from DEAL_ID -> DEAL_2
    const relinked = await updateTaskCore(supabase, USER_ID, task.id, { dealId: DEAL_2 });
    assert.equal(relinked?.dealId, DEAL_2);
    assert.equal(relinked?.contactId, CONTACT_2);
    assert.equal(db.crm_deals[0]!.next_task_at, null);
    assert.equal(db.crm_deals[1]!.next_task_at, "2026-12-24T10:00:00.000Z");

    // Unlink to null
    const unlinked = await updateTaskCore(supabase, USER_ID, task.id, { dealId: null });
    assert.equal(unlinked?.dealId, null);
    assert.equal(unlinked?.contactId, null);
    assert.equal(db.crm_deals[1]!.next_task_at, null);

    pass("re-links and unlinks task deal_id/contact_id while syncing next_task_at on both deals");
  }

  console.log(`\nALL ${passed} CRM PHASE 3 TESTS PASSED`);
}

void runTests();
