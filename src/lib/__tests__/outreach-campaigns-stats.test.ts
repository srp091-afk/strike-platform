import assert from "node:assert/strict";
import { test } from "node:test";

import {
  computeCampaignLogStats,
  countLogsByCampaign,
  mapWithConcurrency,
  type CampaignLogRawCounts,
} from "@/lib/outreach/campaign-stats";

test("computeCampaignLogStats calculates queued and progressPct accurately", () => {
  assert.deepEqual(computeCampaignLogStats({ total: 0, sent: 0, failed: 0 }), {
    total: 0,
    sent: 0,
    failed: 0,
    queued: 0,
    progressPct: 0,
  });

  assert.deepEqual(computeCampaignLogStats({ total: 120, sent: 3, failed: 0 }), {
    total: 120,
    sent: 3,
    failed: 0,
    queued: 117,
    progressPct: 3,
  });

  assert.deepEqual(computeCampaignLogStats({ total: 100, sent: 40, failed: 10 }), {
    total: 100,
    sent: 40,
    failed: 10,
    queued: 50,
    progressPct: 50,
  });

  assert.deepEqual(computeCampaignLogStats({ total: 50, sent: 48, failed: 2 }), {
    total: 50,
    sent: 48,
    failed: 2,
    queued: 0,
    progressPct: 100,
  });

  // Guards against over-counted or negative values
  assert.deepEqual(computeCampaignLogStats({ total: 10, sent: 12, failed: -1 }), {
    total: 10,
    sent: 12,
    failed: 0,
    queued: 0,
    progressPct: 100,
  });
});

test("countLogsByCampaign preserves exact counts across 15+ campaigns totaling >3500 rows (no 1000-row truncation)", async () => {
  const fixture = new Map<string, CampaignLogRawCounts & { sentToday: number }>();
  for (let i = 1; i <= 14; i += 1) {
    fixture.set(`camp-${i}`, {
      total: 250,
      sent: 100 + i,
      failed: i % 5,
      sentToday: i % 3,
    });
  }
  // 15th campaign mirrors «НГ» — placed past the 3500-row mark where PostgREST 1000-row truncation zeroed it out
  fixture.set("camp-ng", {
    total: 120,
    sent: 3,
    failed: 0,
    sentToday: 3,
  });

  const grandTotal = [...fixture.values()].reduce((acc, row) => acc + row.total, 0);
  assert.ok(grandTotal > 3500, `Expected >3500 total contacts, got ${grandTotal}`);

  const campaignIds = [...fixture.keys()];
  const result = await countLogsByCampaign(campaignIds, async (id) => {
    const row = fixture.get(id)!;
    return { total: row.total, sent: row.sent, failed: row.failed };
  });

  assert.equal(result.size, fixture.size);
  for (const [id, expected] of fixture.entries()) {
    const actual = result.get(id);
    assert.ok(actual, `Missing count entry for ${id}`);
    assert.equal(actual.total, expected.total);
    assert.equal(actual.sent, expected.sent);
    assert.equal(actual.failed, expected.failed);

    if (expected.sentToday > 0) {
      assert.ok(actual.sent >= expected.sentToday, `${id}: sent must be >= sentToday`);
      assert.ok(actual.total >= actual.sent, `${id}: total must be >= sent`);
      assert.ok(!(actual.total === 0 && actual.sent === 0), `${id}: must never collapse to 0 / 0`);
    }
  }

  const ngStats = computeCampaignLogStats(result.get("camp-ng")!);
  assert.deepEqual(ngStats, {
    total: 120,
    sent: 3,
    failed: 0,
    queued: 117,
    progressPct: 3,
  });
});

test("countLogsByCampaign deduplicates campaign IDs and handles empty input", async () => {
  const empty = await countLogsByCampaign([], async () => {
    throw new Error("Should not be called");
  });
  assert.equal(empty.size, 0);

  const calls: string[] = [];
  const counts = await countLogsByCampaign(["a", "b", "a", "", "b"], async (id) => {
    calls.push(id);
    return { total: id === "a" ? 10 : 20, sent: 1, failed: 0 };
  });

  assert.deepEqual(calls.sort(), ["a", "b"]);
  assert.equal(counts.size, 2);
  assert.equal(counts.get("a")?.total, 10);
  assert.equal(counts.get("b")?.total, 20);
});

test("mapWithConcurrency respects concurrency limit and preserves result order", async () => {
  let active = 0;
  let maxActive = 0;
  const items = Array.from({ length: 14 }, (_, i) => i + 1);

  const results = await mapWithConcurrency(items, 4, async (item) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, (15 - item) % 5));
    active -= 1;
    return item * 10;
  });

  assert.ok(maxActive <= 4, `Expected max concurrency <= 4, got ${maxActive}`);
  assert.deepEqual(
    results,
    items.map((item) => item * 10),
  );
});
