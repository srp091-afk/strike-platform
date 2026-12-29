import type { OutreachCounts } from "@/lib/outreach-types";

export type CampaignLogRawCounts = {
  total: number;
  sent: number;
  failed: number;
};

export type CampaignLogStats = CampaignLogRawCounts & {
  queued: number;
  progressPct: number;
};

export const DEFAULT_COUNT_LOGS_CONCURRENCY = 6;

function toNonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** Computes derived queued count and rounded completion percentage safely. */
export function computeCampaignLogStats(input: CampaignLogRawCounts): CampaignLogStats {
  const total = toNonNegativeInt(input.total);
  const sent = toNonNegativeInt(input.sent);
  const failed = toNonNegativeInt(input.failed);
  const queued = Math.max(0, total - sent - failed);
  const progressPct = total > 0 ? Math.min(100, Math.round(((sent + failed) / total) * 100)) : 0;
  return { total, sent, failed, queued, progressPct };
}

/**
 * Executes an async worker over `items` with a bounded number of concurrent promises,
 * preserving result ordering.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency) || 1));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      const current = nextIndex;
      if (current >= items.length) return;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

/**
 * Aggregates exact per-campaign counts using a dedicated per-campaign counter callback
 * instead of a single `.in(...)` row fetch (which PostgREST caps at 1,000 rows).
 * Deduplicates `campaignIds` and bounds concurrency for large campaign lists.
 */
export async function countLogsByCampaign(
  campaignIds: readonly string[],
  fetchSingleCampaignCounts: (campaignId: string) => Promise<CampaignLogRawCounts>,
  options?: { concurrency?: number },
): Promise<Map<string, OutreachCounts>> {
  const uniqueIds = [...new Set(campaignIds.filter((id) => typeof id === "string" && id.length > 0))];
  const counts = new Map<string, OutreachCounts>(
    uniqueIds.map((id) => [
      id,
      { total: 0, sent: 0, failed: 0, sent_today: 0, daily_limit: 0, remaining_today: null },
    ]),
  );
  if (uniqueIds.length === 0) return counts;

  const concurrency = options?.concurrency ?? DEFAULT_COUNT_LOGS_CONCURRENCY;
  const rows = await mapWithConcurrency(uniqueIds, concurrency, async (campaignId) => ({
    campaignId,
    raw: await fetchSingleCampaignCounts(campaignId),
  }));

  for (const { campaignId, raw } of rows) {
    const entry = counts.get(campaignId);
    if (!entry) continue;
    entry.total = toNonNegativeInt(raw.total);
    entry.sent = toNonNegativeInt(raw.sent);
    entry.failed = toNonNegativeInt(raw.failed);
  }
  return counts;
}
