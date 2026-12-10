import assert from "node:assert/strict";

import {
  classifyCampaignSection,
  groupAndSortCampaigns,
  isDailyLimitCampaign,
  reorderCampaignIdsWithinSection,
  type CampaignSortableItem,
} from "@/lib/outreach-campaigns-order";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Classification & grouping: active/running + daily_limit -> active (running first), paused/draft -> paused, completed/finished -> completed
  {
    const items: CampaignSortableItem[] = [
      { id: "c-done-1", status: "completed", sent_today: 0, daily_limit: 50 },
      { id: "c-limit-1", status: "active", sent_today: 50, daily_limit: 50 },
      { id: "c-paused-1", status: "paused", sent_today: 5, daily_limit: 50 },
      { id: "c-limit-explicit", status: "daily_limit", sent_today: 20, daily_limit: 20 },
      { id: "c-run-1", status: "active", sent_today: 10, daily_limit: 50 },
      { id: "c-draft-1", status: "draft", sent_today: 0, daily_limit: 50 },
      { id: "c-run-2", status: "running", sent_today: 0, daily_limit: 30 },
      { id: "c-done-2", status: "finished", sent_today: 0, daily_limit: 50 },
    ];

    assert.equal(classifyCampaignSection(items[1]), "active");
    assert.equal(classifyCampaignSection(items[3]), "active");
    assert.equal(classifyCampaignSection(items[5]), "paused");
    assert.equal(classifyCampaignSection(items[7]), "completed");
    assert.equal(isDailyLimitCampaign(items[1]), true);
    assert.equal(isDailyLimitCampaign(items[3]), true);
    assert.equal(isDailyLimitCampaign(items[4]), false);

    const grouped = groupAndSortCampaigns(items);
    assert.deepEqual(
      grouped.active.map((c) => c.id),
      ["c-run-1", "c-run-2", "c-limit-1", "c-limit-explicit"],
    );
    assert.deepEqual(
      grouped.paused.map((c) => c.id),
      ["c-paused-1", "c-draft-1"],
    );
    assert.deepEqual(
      grouped.completed.map((c) => c.id),
      ["c-done-1", "c-done-2"],
    );
    assert.deepEqual(grouped.counts, { all: 8, active: 4, paused: 2, completed: 2 });
    pass("groups active/running & daily_limit into active (running first), paused/draft into paused, completed/finished into completed");
  }

  // 2. Switching status moves campaign immediately across groups
  {
    const initial: CampaignSortableItem[] = [
      { id: "c1", status: "active", sent_today: 3, daily_limit: 50 },
      { id: "c2", status: "completed", sent_today: 0, daily_limit: 50 },
      { id: "c3", status: "paused", sent_today: 1, daily_limit: 50 },
    ];
    const before = groupAndSortCampaigns(initial);
    assert.deepEqual(
      before.ordered.map((c) => c.id),
      ["c1", "c3", "c2"],
    );

    const startedActive = groupAndSortCampaigns(
      initial.map((c) => (c.id === "c3" ? { ...c, status: "active" } : c)),
    );
    assert.deepEqual(
      startedActive.active.map((c) => c.id),
      ["c1", "c3"],
    );
    assert.equal(startedActive.paused.length, 0);
    assert.deepEqual(startedActive.counts, { all: 3, active: 2, paused: 0, completed: 1 });

    const startedRunning = groupAndSortCampaigns(
      initial.map((c) => (c.id === "c3" ? { ...c, status: "running" } : c)),
    );
    assert.deepEqual(
      startedRunning.active.map((c) => c.id),
      ["c1", "c3"],
    );

    const stopped = groupAndSortCampaigns(
      initial.map((c) => (c.id === "c1" ? { ...c, status: "completed" } : c)),
    );
    assert.equal(stopped.active.length, 0);
    assert.deepEqual(
      stopped.completed.map((c) => c.id),
      ["c1", "c2"],
    );
    pass("switching paused -> active/running lifts campaign into active and stop moves it to completed");
  }

  // 3. Relative order within each group and sub-tier is preserved
  {
    const items: CampaignSortableItem[] = [
      { id: "r1", status: "active", sent_today: 1, daily_limit: 10 },
      { id: "p1", status: "paused" },
      { id: "l1", status: "active", sent_today: 10, daily_limit: 10 },
      { id: "r2", status: "active", sent_today: 2, daily_limit: 10 },
      { id: "d1", status: "completed" },
      { id: "p2", status: "draft" },
      { id: "l2", status: "active", sent_today: 15, daily_limit: 10 },
      { id: "p3", status: "paused" },
      { id: "d2", status: "completed" },
    ];
    const grouped = groupAndSortCampaigns(items);
    assert.deepEqual(
      grouped.active.map((c) => c.id),
      ["r1", "r2", "l1", "l2"],
    );
    assert.deepEqual(
      grouped.paused.map((c) => c.id),
      ["p1", "p2", "p3"],
    );
    assert.deepEqual(
      grouped.completed.map((c) => c.id),
      ["d1", "d2"],
    );
    pass("preserves internal order within running, daily_limit, paused, and completed groups");
  }

  // 4. Reordering within a section respects section boundaries and running/daily_limit sub-tiers
  {
    const items: CampaignSortableItem[] = [
      { id: "r1", status: "active", sent_today: 1, daily_limit: 10 },
      { id: "r2", status: "active", sent_today: 2, daily_limit: 10 },
      { id: "l1", status: "active", sent_today: 10, daily_limit: 10 },
      { id: "p1", status: "paused" },
      { id: "p2", status: "paused" },
      { id: "p3", status: "draft" },
      { id: "d1", status: "completed" },
    ];
    const grouped = groupAndSortCampaigns(items);

    const movedPaused = reorderCampaignIdsWithinSection(grouped, "paused", "p3", "p1");
    assert.deepEqual(movedPaused, ["r1", "r2", "l1", "p3", "p1", "p2", "d1"]);

    const movedRunning = reorderCampaignIdsWithinSection(grouped, "active", "r2", "r1");
    assert.deepEqual(movedRunning, ["r2", "r1", "l1", "p1", "p2", "p3", "d1"]);

    assert.equal(reorderCampaignIdsWithinSection(grouped, "paused", "p1", "p1"), null);
    assert.equal(reorderCampaignIdsWithinSection(grouped, "paused", "p1", "d1"), null);
    assert.equal(reorderCampaignIdsWithinSection(grouped, "active", "r2", "l1"), null);
    pass("reorders items inside a section while ignoring invalid, cross-section, or no-op moves");
  }

  console.log(`\nALL ${passed} OUTREACH CAMPAIGNS ORDER TESTS PASSED`);
}

runTests();
