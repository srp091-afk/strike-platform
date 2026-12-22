import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { searchDealsForPickerCore } from "@/lib/crm/core";
import type { CrmTask, CrmTeamMember } from "@/lib/crm/phase3-types";
import {
  computeTaskBucketCounts,
  filterDealsForTaskPicker,
  formatAssigneeDisplayName,
  groupDayTasks,
  matchesTaskSearch,
  presetDueDateExtended,
  type CrmDealPickerItem,
} from "@/lib/crm/task-helpers";

function makeDeal(overrides: Partial<CrmDealPickerItem> & { id: string }): CrmDealPickerItem {
  return {
    title: "Deal",
    amount: 0,
    currency: "EUR",
    stageId: "stage-1",
    stageName: "Nový",
    stageColor: "#6366f1",
    contactId: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

function makeTask(overrides: Partial<CrmTask> & { id: string; dueAt: string }): CrmTask {
  return {
    userId: "u1",
    dealId: null,
    contactId: null,
    assigneeId: null,
    assigneeName: null,
    type: "call",
    title: "Task",
    description: null,
    completedAt: null,
    resultNote: null,
    createdBy: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    dealTitle: null,
    stageName: null,
    stageColor: null,
    dealAmount: null,
    dealCurrency: null,
    contactName: null,
    contactPhone: null,
    ...overrides,
  };
}

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. filterDealsForTaskPicker: title, contact, phone digits, email, prefix ranking, and limit
  {
    const deals: CrmDealPickerItem[] = Array.from({ length: 25 }, (_, i) =>
      makeDeal({
        id: `d-${i}`,
        title: `Project ${i}`,
        contactName: `Client ${i}`,
        updatedAt: new Date(2026, 11, 1, 10, i).toISOString(),
      }),
    );
    deals.push(
      makeDeal({
        id: "exact",
        title: "Alpha",
        contactName: "Martin Novák",
        contactPhone: "+421 905 123 456",
        contactEmail: "martin@example.sk",
        updatedAt: "2026-12-01T09:00:00.000Z",
      }),
      makeDeal({
        id: "contains",
        title: "Big Alpha Deal",
        contactName: "Anna",
        updatedAt: "2026-12-20T09:00:00.000Z",
      }),
    );

    const top20 = filterDealsForTaskPicker(deals, "", 20);
    assert.equal(top20.length, 20);
    assert.equal(top20[0]!.id, "contains");

    const alphaResults = filterDealsForTaskPicker(deals, "alpha", 20);
    assert.deepEqual(
      alphaResults.map((d) => d.id),
      ["exact", "contains"],
    );

    const byPhoneDigits = filterDealsForTaskPicker(deals, "905123", 20);
    assert.deepEqual(
      byPhoneDigits.map((d) => d.id),
      ["exact"],
    );

    const byEmail = filterDealsForTaskPicker(deals, "MARTIN@EXAMPLE.SK", 20);
    assert.deepEqual(
      byEmail.map((d) => d.id),
      ["exact"],
    );

    const byContact = filterDealsForTaskPicker(deals, "novák", 20);
    assert.deepEqual(
      byContact.map((d) => d.id),
      ["exact"],
    );

    const extendedDeals: CrmDealPickerItem[] = [
      makeDeal({
        id: "ronald",
        title: "Ronald Truong — Renovácia kúpeľní",
        contactName: "Ronald Truong",
        contactPhone: "+421 907 555 888",
        contactEmail: "ronald@ba.sk",
        contactAddress: "Bratislava, NR kraj",
      }),
      makeDeal({
        id: "kovac",
        title: "Rekonštrukcia bytu",
        contactName: "Ján Kováč",
        contactPhone: "+421 910 222 444",
        contactAddress: "Košice",
      }),
    ];

    assert.deepEqual(
      filterDealsForTaskPicker(extendedDeals, "rona", 20).map((d) => d.id),
      ["ronald"],
    );
    assert.deepEqual(
      filterDealsForTaskPicker(extendedDeals, "renovacia kupelni", 20).map((d) => d.id),
      ["ronald"],
    );
    assert.deepEqual(
      filterDealsForTaskPicker(extendedDeals, "kovac", 20).map((d) => d.id),
      ["kovac"],
    );
    assert.deepEqual(
      filterDealsForTaskPicker(extendedDeals, "bratislava", 20).map((d) => d.id),
      ["ronald"],
    );
    assert.deepEqual(
      filterDealsForTaskPicker(extendedDeals, "  ronald   nr kraj  ", 20).map((d) => d.id),
      ["ronald"],
    );

    pass("filterDealsForTaskPicker searches title/contact/phone digits/email/address, handles diacritics & cross-field tokens, ranks exact matches first, and caps limit");
  }

  // 2. matchesTaskSearch
  {
    const task = makeTask({
      id: "t1",
      title: "Перезвонить по смете",
      dealTitle: "Кухня под ключ",
      contactName: "Ján Kováč",
      contactPhone: "+421 911 222 333",
      assigneeName: "Сергей",
      dueAt: "2026-12-22T10:00:00.000Z",
    });

    assert.equal(matchesTaskSearch(task, ""), true);
    assert.equal(matchesTaskSearch(task, "смете"), true);
    assert.equal(matchesTaskSearch(task, "кухня"), true);
    assert.equal(matchesTaskSearch(task, "kováč"), true);
    assert.equal(matchesTaskSearch(task, "911222"), true);
    assert.equal(matchesTaskSearch(task, "несуществующий"), false);
    pass("matchesTaskSearch matches task title, deal title, contact name, and phone digits");
  }

  // 3. groupDayTasks (overdue block on today, dedup, morning/afternoon/evening sorting)
  {
    const now = new Date(2026, 11, 22, 13, 0, 0, 0);
    const todayIso = "2026-12-22";

    const tOverdueYesterday = makeTask({
      id: "ov-1",
      dueAt: new Date(2026, 11, 21, 15, 0, 0, 0).toISOString(),
    });
    const tOverdueToday = makeTask({
      id: "ov-2",
      dueAt: new Date(2026, 11, 22, 9, 0, 0, 0).toISOString(),
    });
    const tMorning = makeTask({
      id: "m-1",
      dueAt: new Date(2026, 11, 22, 10, 30, 0, 0).toISOString(),
      completedAt: new Date(2026, 11, 22, 10, 35, 0, 0).toISOString(),
    });
    const tAfternoon = makeTask({
      id: "a-1",
      dueAt: new Date(2026, 11, 22, 14, 0, 0, 0).toISOString(),
    });
    const tEvening = makeTask({
      id: "e-1",
      dueAt: new Date(2026, 11, 22, 19, 15, 0, 0).toISOString(),
    });

    const groupedToday = groupDayTasks(
      [tEvening, tOverdueToday, tMorning, tAfternoon],
      [tOverdueToday, tOverdueYesterday],
      todayIso,
      now.getTime(),
    );
    assert.deepEqual(
      groupedToday.overdue.map((t) => t.id),
      ["ov-1", "ov-2"],
    );
    // tOverdueToday must NOT be duplicated in morning
    assert.deepEqual(
      groupedToday.morning.map((t) => t.id),
      ["m-1"],
    );
    assert.deepEqual(
      groupedToday.afternoon.map((t) => t.id),
      ["a-1"],
    );
    assert.deepEqual(
      groupedToday.evening.map((t) => t.id),
      ["e-1"],
    );

    const groupedTomorrow = groupDayTasks(
      [tMorning],
      [tOverdueYesterday],
      "2026-12-23",
      now.getTime(),
    );
    assert.equal(groupedTomorrow.overdue.length, 0);
    assert.equal(groupedTomorrow.morning.length, 1);

    pass("groupDayTasks groups overdue on today without duplicates and sorts time slots");
  }

  // 4. computeTaskBucketCounts
  {
    const now = new Date(2026, 11, 22, 12, 0, 0, 0);
    const counts = computeTaskBucketCounts(
      [
        { dueAt: new Date(2026, 11, 22, 9, 0, 0, 0).toISOString(), completedAt: null }, // overdue + today + week
        { dueAt: new Date(2026, 11, 22, 16, 0, 0, 0).toISOString(), completedAt: null }, // today + week
        { dueAt: new Date(2026, 11, 23, 10, 0, 0, 0).toISOString(), completedAt: null }, // tomorrow + week
        { dueAt: new Date(2026, 11, 28, 10, 0, 0, 0).toISOString(), completedAt: null }, // week
        { dueAt: new Date(2027, 0, 15, 10, 0, 0, 0).toISOString(), completedAt: null }, // allOpen only
        { dueAt: new Date(2026, 11, 20, 10, 0, 0, 0).toISOString(), completedAt: now.toISOString() }, // completed
      ],
      now.getTime(),
    );
    assert.deepEqual(counts, {
      overdue: 1,
      today: 2,
      tomorrow: 1,
      week: 4,
      allOpen: 5,
      completed: 1,
    });
    pass("computeTaskBucketCounts computes overdue/today/tomorrow/week/allOpen/completed");
  }

  // 5. formatAssigneeDisplayName
  {
    const members: CrmTeamMember[] = [
      { userId: "u1", name: "Елена Соколова", email: "elena@test.com", role: "member" },
      { userId: "u2", name: "ubclub_br@proton.me", email: "ubclub_br@proton.me", role: "owner" },
    ];
    assert.deepEqual(formatAssigneeDisplayName("elena@test.com", members, "u1"), {
      displayName: "Елена Соколова",
      initials: "ЕС",
    });
    assert.deepEqual(formatAssigneeDisplayName("ubclub_br@proton.me", members, "u2"), {
      displayName: "ubclub_br",
      initials: "UB",
    });
    assert.deepEqual(formatAssigneeDisplayName(null, members, null), {
      displayName: null,
      initials: "?",
    });
    pass("formatAssigneeDisplayName prefers human name, cleans emails, and builds initials");
  }

  // 6. presetDueDateExtended
  {
    const morning = new Date(2026, 11, 22, 10, 0, 0, 0);
    const in2h = presetDueDateExtended("2h", morning);
    assert.equal(in2h.getHours(), 12);

    const today18 = presetDueDateExtended("today18", morning);
    assert.equal(today18.getDate(), 22);
    assert.equal(today18.getHours(), 18);

    const lateEvening = new Date(2026, 11, 22, 20, 0, 0, 0);
    const next18 = presetDueDateExtended("today18", lateEvening);
    assert.equal(next18.getDate(), 23);
    assert.equal(next18.getHours(), 18);

    const tomorrow10 = presetDueDateExtended("tomorrow10", morning);
    assert.equal(tomorrow10.getDate(), 23);
    assert.equal(tomorrow10.getHours(), 10);

    const in3d = presetDueDateExtended("3d", morning);
    assert.equal(in3d.getDate(), 25);
    assert.equal(in3d.getHours(), 10);

    pass("presetDueDateExtended computes 2h, today18 (rolling to tomorrow if past), tomorrow10, and 3d");
  }

  console.log(`\nALL ${passed} TASK HELPER TESTS PASSED`);
}

async function runAsyncPickerTests() {
  const USER_ID = "11111111-1111-4111-8111-111111111111";
  const STAGE_ID = "22222222-2222-4222-8222-222222222222";
  const CONTACT_1 = "33333333-3333-4333-8333-333333333333";
  const CONTACT_2 = "44444444-4444-4444-8444-444444444444";
  const DEAL_1 = "55555555-5555-4555-8555-555555555555";
  const DEAL_2 = "66666666-6666-4666-8666-666666666666";

  const db: Record<string, Array<Record<string, unknown>>> = {
    crm_stages: [{ id: STAGE_ID, user_id: USER_ID, name: "Nový", color: "#10b981" }],
    crm_contacts: [
      {
        id: CONTACT_1,
        user_id: USER_ID,
        name: "Ronald Truong",
        phone: "+421 907 111 222",
        email: "ronald@example.sk",
        address: "Bratislava",
      },
      {
        id: CONTACT_2,
        user_id: USER_ID,
        name: "Ján Kováč",
        phone: "+421 911 333 444",
        email: "jan@example.sk",
        address: "Košice",
      },
    ],
    crm_deals: [
      {
        id: DEAL_1,
        user_id: USER_ID,
        stage_id: STAGE_ID,
        contact_id: CONTACT_1,
        legacy_lead_id: "lead-1",
        title: "Ronald Truong — Renovácia kúpeľní",
        amount: 5000,
        currency: "EUR",
        created_at: "2026-12-20T10:00:00.000Z",
        updated_at: "2026-12-22T10:00:00.000Z",
      },
      {
        id: DEAL_2,
        user_id: USER_ID,
        stage_id: STAGE_ID,
        contact_id: CONTACT_2,
        legacy_lead_id: null,
        title: "Rekonštrukcia bytu",
        amount: 8000,
        currency: "EUR",
        created_at: "2026-12-19T10:00:00.000Z",
        updated_at: "2026-12-21T10:00:00.000Z",
      },
    ],
  };

  const mockSupabase = {
    from(table: string) {
      let selectedCols = "";
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitVal: number | null = null;

      const exec = async () => {
        if (table === "crm_deals" && selectedCols.includes("site_submission_id")) {
          return { data: null, error: { message: "column crm_deals.site_submission_id does not exist" } };
        }
        let rows = (db[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (orderCol) {
          const col = orderCol;
          rows = [...rows].sort((a, b) => {
            const cmp = String(a[col] ?? "").localeCompare(String(b[col] ?? ""));
            return orderAsc ? cmp : -cmp;
          });
        }
        if (limitVal !== null) rows = rows.slice(0, limitVal);
        return { data: rows, error: null };
      };

      const builder: Record<string, unknown> = {
        select(cols: string) {
          selectedCols = cols;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((r) => (val === null ? r[col] == null : r[col] === val));
          return builder;
        },
        or(expr: string) {
          const parts = expr.split(",");
          filters.push((r) =>
            parts.some((part) => {
              const ilikeMatch = part.match(/^([a-z_]+)\.ilike\.%(.*)%$/i);
              if (ilikeMatch) {
                const [, col, needle] = ilikeMatch;
                return String(r[col!] ?? "").toLowerCase().includes(needle!.toLowerCase());
              }
              const inMatch = part.match(/^([a-z_]+)\.in\.\((.*)\)$/i);
              if (inMatch) {
                const [, col, list] = inMatch;
                const ids = list!.split(",").filter(Boolean);
                return ids.includes(String(r[col!] ?? ""));
              }
              return false;
            }),
          );
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderCol = col;
          orderAsc = opts?.ascending !== false;
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        then(resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) {
          return exec().then(resolve, reject);
        },
      };

      return builder;
    },
  } as unknown as SupabaseClient;

  // Empty query returns latest deals using legacy_lead_id (not site_submission_id)
  const initial = await searchDealsForPickerCore(mockSupabase, USER_ID, { limit: 20 });
  assert.equal(initial.length, 2);
  assert.equal(initial[0]!.id, DEAL_1);
  assert.equal(initial[0]!.legacyLeadId, "lead-1");
  assert.equal(initial[0]!.contactAddress, "Bratislava");

  // Search "rona" finds Ronald Truong — Renovácia kúpeľní
  const rona = await searchDealsForPickerCore(mockSupabase, USER_ID, { q: "rona", limit: 20 });
  assert.deepEqual(
    rona.map((d) => d.id),
    [DEAL_1],
  );

  // Diacritic-free fallback search "kovac" finds Ján Kováč
  const kovac = await searchDealsForPickerCore(mockSupabase, USER_ID, { q: "kovac", limit: 20 });
  assert.deepEqual(
    kovac.map((d) => d.id),
    [DEAL_2],
  );

  console.log("PASS: searchDealsForPickerCore uses legacy_lead_id, includes address, matches 'rona', and falls back for diacritics");
}

runTests();
void runAsyncPickerTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
