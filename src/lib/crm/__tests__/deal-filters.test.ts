import assert from "node:assert/strict";

import {
  buildPaginationSlots,
  countActivePopoverFilters,
  filterDeals,
  normalizeDateRangeBounds,
  normalizeDealSort,
  paginateItems,
  sortDeals,
} from "@/lib/crm/deal-filters";
import type { CrmDeal, CrmStageType } from "@/lib/crm/types";

function makeDeal(overrides: Partial<CrmDeal> & { id: string }): CrmDeal {
  const { id, ...rest } = overrides;
  return {
    id,
    userId: "u1",
    pipelineId: "p1",
    stageId: "s1",
    contactId: "c1",
    legacyLeadId: null,
    title: `Deal ${id}`,
    amount: 0,
    currency: "EUR",
    position: 0,
    source: "import",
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
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    contact: {
      id: "c1",
      userId: "u1",
      name: "Client",
      phone: "+421900111222",
      phoneNormalized: "421900111222",
      email: "client@example.com",
      emailNormalized: "client@example.com",
      company: null,
      address: null,
      telegramHandle: null,
      instagramHandle: null,
      tags: [],
      customFields: {},
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-10T10:00:00.000Z",
    },
    ...rest,
  };
}

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const stagePositionById = new Map<string, number>([
    ["s1", 0],
    ["s2", 1],
    ["s3", 2],
    ["swon", 3],
  ]);
  const stageTypeById = new Map<string, CrmStageType>([
    ["s1", "active"],
    ["s2", "active"],
    ["s3", "active"],
    ["swon", "won"],
  ]);

  const sampleDeals: CrmDeal[] = [
    makeDeal({
      id: "d1",
      title: "Bravo project",
      stageId: "s2",
      amount: 1500,
      source: "quiz",
      ownerId: "mgr1",
      tags: ["VIP", "Urgent"],
      createdAt: "2026-12-15T09:00:00.000Z",
      updatedAt: "2026-12-21T10:00:00.000Z",
      nextTaskAt: "2026-12-23T09:00:00.000Z",
      contact: {
        ...makeDeal({ id: "d1" }).contact!,
        name: "Ján Novák",
        address: "BA, Staré Mesto",
      },
    }),
    makeDeal({
      id: "d2",
      title: "Alpha deal",
      stageId: "s1",
      amount: 5000,
      source: "import",
      ownerId: null,
      tags: ["Cold"],
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-22T08:00:00.000Z",
      nextTaskAt: "2026-12-20T09:00:00.000Z", // overdue
      contact: {
        ...makeDeal({ id: "d2" }).contact!,
        name: "Mária Kováčová",
        address: "NR kraj, Nitra",
      },
    }),
    makeDeal({
      id: "d3",
      title: "Charlie order",
      stageId: "s3",
      amount: 300,
      source: "import",
      ownerId: "mgr2",
      tags: [],
      createdAt: "2026-12-20T15:00:00.000Z",
      updatedAt: "2026-12-20T16:00:00.000Z",
      nextTaskAt: null,
      contact: {
        ...makeDeal({ id: "d3" }).contact!,
        name: "Peter Horváth",
        address: "KE kraj, Košice",
      },
    }),
    makeDeal({
      id: "d4",
      title: "Delta won",
      stageId: "swon",
      amount: 9000,
      source: "site",
      ownerId: "mgr1",
      tags: ["VIP"],
      createdAt: "2026-11-25T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
      nextTaskAt: null,
      contact: {
        ...makeDeal({ id: "d4" }).contact!,
        name: "Eva Malá",
        address: "BA, Petržalka",
      },
    }),
  ];

  // 1. All sorting modes (non-mutating)
  {
    const originalIds = sampleDeals.map((d) => d.id);
    assert.deepEqual(
      sortDeals(sampleDeals, "created_desc").map((d) => d.id),
      ["d3", "d1", "d2", "d4"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "created_asc").map((d) => d.id),
      ["d4", "d2", "d1", "d3"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "updated_desc").map((d) => d.id),
      ["d2", "d1", "d3", "d4"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "amount_desc").map((d) => d.id),
      ["d4", "d2", "d1", "d3"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "amount_asc").map((d) => d.id),
      ["d3", "d1", "d2", "d4"],
    );
    // task_due_asc: overdue d2, upcoming d1, then no-task d3/d4 sorted created_desc
    assert.deepEqual(
      sortDeals(sampleDeals, "task_due_asc").map((d) => d.id),
      ["d2", "d1", "d3", "d4"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "title_asc", { locale: "en" }).map((d) => d.id),
      ["d2", "d1", "d3", "d4"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "title_desc", { locale: "en" }).map((d) => d.id),
      ["d4", "d3", "d1", "d2"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "stage_asc", { stagePositionById }).map((d) => d.id),
      ["d2", "d1", "d3", "d4"],
    );
    assert.deepEqual(
      sortDeals(sampleDeals, "stage_desc", { stagePositionById }).map((d) => d.id),
      ["d4", "d3", "d1", "d2"],
    );
    assert.equal(normalizeDealSort("invalid"), "created_desc");
    assert.equal(normalizeDealSort("amount_desc"), "amount_desc");
    assert.deepEqual(sampleDeals.map((d) => d.id), originalIds);
    pass("sorts deals accurately across all modes without mutating input");
  }

  // 2. Date range bounds & combined filtering
  {
    const bounds = normalizeDateRangeBounds("2026-12-01", "2026-12-15");
    assert.equal(bounds.fromIso, "2026-12-01T00:00:00.000Z");
    assert.equal(bounds.toIso, "2026-12-15T23:59:59.999Z");

    assert.deepEqual(
      filterDeals(sampleDeals, { dateFrom: "2026-12-01", dateTo: "2026-12-15" }).map((d) => d.id),
      ["d1", "d2"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { amountMin: 1000, amountMax: 6000 }).map((d) => d.id),
      ["d1", "d2"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { address: "NR kraj" }).map((d) => d.id),
      ["d2"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { q: "petržalka" }).map((d) => d.id),
      ["d4"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { source: "import", stageIds: ["s1", "s2"] }).map((d) => d.id),
      ["d2"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { ownerId: "unassigned" }).map((d) => d.id),
      ["d2"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { tag: "vip", status: "open" }, { stageTypeById }).map((d) => d.id),
      ["d1"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { taskStatus: "overdue" }, { nowMs }).map((d) => d.id),
      ["d2"],
    );
    assert.deepEqual(
      filterDeals(sampleDeals, { taskStatus: "no_task" }, { nowMs }).map((d) => d.id),
      ["d3", "d4"],
    );
    pass("filters deals by custom date range, amount range, address, search, source, stageIds, owner, tag, and task status");
  }

  // 3. Pagination & slots & active filter count
  {
    const many = Array.from({ length: 804 }, (_, i) => i + 1);
    const p1 = paginateItems(many, 1, 50);
    assert.equal(p1.total, 804);
    assert.equal(p1.totalPages, 17);
    assert.equal(p1.start, 1);
    assert.equal(p1.end, 50);
    assert.equal(p1.items.length, 50);

    const last = paginateItems(many, 99, 50);
    assert.equal(last.page, 17);
    assert.equal(last.start, 801);
    assert.equal(last.end, 804);
    assert.deepEqual(last.items, [801, 802, 803, 804]);

    const empty = paginateItems([], 3, 25);
    assert.equal(empty.page, 1);
    assert.equal(empty.start, 0);
    assert.equal(empty.end, 0);
    assert.equal(empty.totalPages, 1);

    assert.deepEqual(buildPaginationSlots(1, 5), [1, 2, 3, 4, 5]);
    assert.deepEqual(buildPaginationSlots(1, 17), [1, 2, 3, 4, "ellipsis", 17]);
    assert.deepEqual(buildPaginationSlots(8, 17), [1, "ellipsis", 7, 8, 9, "ellipsis", 17]);
    assert.deepEqual(buildPaginationSlots(17, 17), [1, "ellipsis", 14, 15, 16, 17]);

    assert.equal(
      countActivePopoverFilters({
        stageIds: ["s1"],
        source: "import",
        period: "custom",
        customDateFrom: "2026-12-01",
        customDateTo: "",
        ownerFilter: "unassigned",
        tagFilter: "",
        addressFilter: "BA",
        amountMin: "100",
        amountMax: "",
      }),
      6,
    );
    assert.equal(
      countActivePopoverFilters({
        stageIds: [],
        source: "",
        period: "all",
        customDateFrom: "",
        customDateTo: "",
        ownerFilter: "",
        tagFilter: "",
        addressFilter: "",
        amountMin: "",
        amountMax: "",
      }),
      0,
    );
    pass("computes pagination slices, clamping, slots, and active popover filter counts accurately");
  }

  console.log(`\nALL ${passed} DEAL FILTERS TESTS PASSED`);
}

runTests();
