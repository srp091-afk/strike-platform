import "server-only";

import { isMissingLeadWhatsAppTableError } from "@/lib/lead-whatsapp/config";
import {
  processLeadWhatsAppEnrollment,
  type LeadWhatsAppEnrollmentRow,
} from "@/lib/lead-whatsapp/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const BATCH_SIZE = 15;
const STALE_LOCK_MS = 5 * 60 * 1000;
const MIGRATION_BACKOFF_MS = 60 * 1000;
const DEFAULT_MAX_DURATION_MS = 25_000;

declare global {
  var __strikeLeadWhatsAppTickRunning: boolean | undefined;
  var __strikeLeadWhatsAppTickerStarted: boolean | undefined;
  var __strikeLeadWhatsAppBackoffUntil: number | undefined;
}

export type LeadWhatsAppTickSummary = {
  ok: boolean;
  skipped?: boolean;
  migrationPending?: boolean;
  processed: number;
  sent: number;
  completed: number;
  stopped: number;
  noWhatsapp: number;
  failed: number;
};

export async function runLeadWhatsAppTick(options?: {
  enrollmentId?: string;
  maxDurationMs?: number;
}): Promise<LeadWhatsAppTickSummary> {
  const summary: LeadWhatsAppTickSummary = {
    ok: true,
    processed: 0,
    sent: 0,
    completed: 0,
    stopped: 0,
    noWhatsapp: 0,
    failed: 0,
  };

  if (globalThis.__strikeLeadWhatsAppTickRunning) {
    return { ...summary, skipped: true };
  }
  if (!options?.enrollmentId && (globalThis.__strikeLeadWhatsAppBackoffUntil ?? 0) > Date.now()) {
    return { ...summary, skipped: true, migrationPending: true };
  }

  globalThis.__strikeLeadWhatsAppTickRunning = true;
  const startedAt = Date.now();
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;

  try {
    const supabase = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const staleBeforeIso = new Date(Date.now() - STALE_LOCK_MS).toISOString();

    // Release stale `processing` locks older than 5 minutes
    const { error: staleErr } = await supabase
      .from("lead_whatsapp_enrollments")
      .update({ status: "scheduled", locked_at: null, updated_at: nowIso })
      .eq("status", "processing")
      .lt("locked_at", staleBeforeIso);

    if (staleErr) {
      if (isMissingLeadWhatsAppTableError(staleErr)) {
        globalThis.__strikeLeadWhatsAppBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(staleErr.message);
    }

    let dueQuery = supabase
      .from("lead_whatsapp_enrollments")
      .select("id")
      .eq("status", "scheduled")
      .lte("next_run_at", nowIso)
      .order("next_run_at", { ascending: true })
      .limit(BATCH_SIZE);

    if (options?.enrollmentId) {
      dueQuery = dueQuery.eq("id", options.enrollmentId);
    }

    const { data: dueRows, error: dueErr } = await dueQuery;
    if (dueErr) {
      if (isMissingLeadWhatsAppTableError(dueErr)) {
        globalThis.__strikeLeadWhatsAppBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(dueErr.message);
    }
    if (!dueRows || dueRows.length === 0) return summary;

    for (const row of dueRows) {
      if (Date.now() - startedAt >= maxDurationMs) break;

      const claimIso = new Date().toISOString();
      const { data: claimed, error: claimErr } = await supabase
        .from("lead_whatsapp_enrollments")
        .update({ status: "processing", locked_at: claimIso, updated_at: claimIso })
        .eq("id", String(row.id))
        .eq("status", "scheduled")
        .select("*")
        .maybeSingle();

      if (claimErr) {
        if (isMissingLeadWhatsAppTableError(claimErr)) {
          globalThis.__strikeLeadWhatsAppBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
          return { ...summary, migrationPending: true };
        }
        continue;
      }
      if (!claimed) continue;

      summary.processed += 1;
      const outcome = await processLeadWhatsAppEnrollment(
        supabase,
        claimed as unknown as LeadWhatsAppEnrollmentRow,
      );
      if (outcome === "sent") summary.sent += 1;
      else if (outcome === "completed") {
        summary.sent += 1;
        summary.completed += 1;
      } else if (outcome === "stopped") summary.stopped += 1;
      else if (outcome === "failed_no_whatsapp") summary.noWhatsapp += 1;
      else summary.failed += 1;
    }

    return summary;
  } catch (error) {
    console.error("[lead-whatsapp-sequence-worker]", error instanceof Error ? error.message : error);
    return { ...summary, ok: false };
  } finally {
    globalThis.__strikeLeadWhatsAppTickRunning = false;
  }
}

export function startLeadWhatsAppTicker(): void {
  if (globalThis.__strikeLeadWhatsAppTickerStarted) return;
  globalThis.__strikeLeadWhatsAppTickerStarted = true;

  const timer = setInterval(() => {
    void runLeadWhatsAppTick();
  }, 10_000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("[lead-whatsapp-sequence-worker] ticker started (10s interval)");
}
