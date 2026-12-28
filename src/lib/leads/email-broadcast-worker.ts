import "server-only";

import {
  evaluateSenderDailyQuota,
  isMissingEmailMarketingTableError,
  mapEmailBroadcastRow,
  normalizeEmail,
  type EmailBroadcastRecord,
} from "@/lib/leads/email-marketing";
import {
  getOwnedEmailSender,
  materializeEmailBroadcastRecipients,
  sendBroadcastEmailToRecipient,
} from "@/lib/leads/email-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const API_BATCH_SIZE = 10;
const SMTP_BATCH_SIZE = 5;
const API_PACING_MS = 160;
const SMTP_PACING_MS = 1100;
const STALE_CLAIM_MS = 5 * 60 * 1000;
const MIGRATION_BACKOFF_MS = 60 * 1000;
const DEFAULT_MAX_DURATION_MS = 25_000;

declare global {
  var __strikeEmailBroadcastTickRunning: boolean | undefined;
  var __strikeEmailBroadcastTickerStarted: boolean | undefined;
  var __strikeEmailBroadcastBackoffUntil: number | undefined;
}

export type EmailBroadcastTickSummary = {
  ok: boolean;
  skipped?: boolean;
  migrationPending?: boolean;
  promoted: number;
  processed: number;
  sent: number;
  suppressed: number;
  failed: number;
  deferredByQuota: number;
  completed: number;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function syncEmailBroadcastCounts(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  broadcastId: string,
) {
  const countBy = async (statuses?: string[]) => {
    let q = supabase
      .from("email_broadcast_recipients")
      .select("id", { count: "exact", head: true })
      .eq("broadcast_id", broadcastId);
    if (statuses && statuses.length === 1) q = q.eq("status", statuses[0]);
    else if (statuses && statuses.length > 1) q = q.in("status", statuses);
    const { count } = await q;
    return count ?? 0;
  };

  const [pending, sending, sent, failed, total] = await Promise.all([
    countBy(["pending"]),
    countBy(["sending"]),
    countBy(["sent", "delivered"]),
    countBy(["failed"]),
    countBy(),
  ]);

  const nowIso = new Date().toISOString();
  const done = pending === 0 && sending === 0;
  await supabase
    .from("email_broadcasts")
    .update({
      total_recipients: total,
      sent_count: sent,
      failed_count: failed,
      updated_at: nowIso,
      ...(done ? { status: "completed", completed_at: nowIso } : {}),
    })
    .eq("id", broadcastId);

  return { pending, sending, sent, failed, total };
}

export async function runEmailBroadcastTick(options?: {
  broadcastId?: string;
  maxDurationMs?: number;
}): Promise<EmailBroadcastTickSummary> {
  const summary: EmailBroadcastTickSummary = {
    ok: true,
    promoted: 0,
    processed: 0,
    sent: 0,
    suppressed: 0,
    failed: 0,
    deferredByQuota: 0,
    completed: 0,
  };

  if (globalThis.__strikeEmailBroadcastTickRunning) {
    return { ...summary, skipped: true };
  }
  if (!options?.broadcastId && (globalThis.__strikeEmailBroadcastBackoffUntil ?? 0) > Date.now()) {
    return { ...summary, skipped: true, migrationPending: true };
  }

  globalThis.__strikeEmailBroadcastTickRunning = true;
  const startedAt = Date.now();
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;

  try {
    const supabase = createSupabaseAdminClient();
    const now = new Date();
    const nowIso = now.toISOString();

    // 1. Promote due scheduled broadcasts
    let dueQuery = supabase
      .from("email_broadcasts")
      .select("*")
      .eq("status", "scheduled")
      .lte("scheduled_at", nowIso);
    if (options?.broadcastId) dueQuery = dueQuery.eq("id", options.broadcastId);

    const { data: dueRows, error: dueErr } = await dueQuery.limit(10);
    if (dueErr) {
      if (isMissingEmailMarketingTableError(dueErr)) {
        globalThis.__strikeEmailBroadcastBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(dueErr.message);
    }

    for (const rawDue of dueRows ?? []) {
      const bc = mapEmailBroadcastRow(rawDue as Record<string, unknown>);
      const { count: existingCount } = await supabase
        .from("email_broadcast_recipients")
        .select("id", { count: "exact", head: true })
        .eq("broadcast_id", bc.id);

      let total = existingCount ?? 0;
      if (total === 0) total = await materializeEmailBroadcastRecipients(supabase, bc);

      if (total === 0) {
        await supabase
          .from("email_broadcasts")
          .update({
            status: "completed",
            total_recipients: 0,
            started_at: bc.started_at ?? nowIso,
            completed_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", bc.id);
        summary.completed += 1;
      } else {
        await supabase
          .from("email_broadcasts")
          .update({
            status: "sending",
            total_recipients: total,
            started_at: bc.started_at ?? nowIso,
            updated_at: nowIso,
          })
          .eq("id", bc.id);
        summary.promoted += 1;
      }
    }

    // 2. Process active sending broadcasts
    let sendingQuery = supabase.from("email_broadcasts").select("*").eq("status", "sending");
    if (options?.broadcastId) sendingQuery = sendingQuery.eq("id", options.broadcastId);

    const { data: sendingRows, error: sendErr } = await sendingQuery.order("created_at", { ascending: true }).limit(10);
    if (sendErr) {
      if (isMissingEmailMarketingTableError(sendErr)) {
        globalThis.__strikeEmailBroadcastBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(sendErr.message);
    }

    const staleBeforeIso = new Date(Date.now() - STALE_CLAIM_MS).toISOString();

    for (const rawBc of sendingRows ?? []) {
      if (Date.now() - startedAt >= maxDurationMs) break;
      const bc: EmailBroadcastRecord = mapEmailBroadcastRow(rawBc as Record<string, unknown>);

      await supabase
        .from("email_broadcast_recipients")
        .update({ status: "pending", claimed_at: null })
        .eq("broadcast_id", bc.id)
        .eq("status", "sending")
        .lt("claimed_at", staleBeforeIso);

      if (!bc.sender_id) {
        await supabase
          .from("email_broadcasts")
          .update({
            status: "failed",
            last_error: "У рассылки не выбран отправитель.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", bc.id);
        continue;
      }

      const sender = await getOwnedEmailSender(bc.user_id, bc.sender_id);
      if (!sender || sender.status !== "active") {
        await supabase
          .from("email_broadcasts")
          .update({
            status: "paused",
            last_error: "Отправитель недоступен или не подтверждён.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", bc.id);
        continue;
      }

      let quota = evaluateSenderDailyQuota(sender, new Date());
      if (quota.rolledOver) {
        await supabase
          .from("email_senders")
          .update({ sent_today: 0, sent_today_date: quota.todayIsoDate })
          .eq("id", sender.id);
        sender.sent_today = 0;
        sender.sent_today_date = quota.todayIsoDate;
        quota = evaluateSenderDailyQuota(sender, new Date());
      }

      if (quota.remainingToday <= 0) {
        await supabase
          .from("email_broadcasts")
          .update({
            status: "scheduled",
            scheduled_at: quota.nextWindowIso,
            last_error: `Достигнут дневной лимит отправителя (${sender.daily_limit}/день). Остаток перенесён на завтра.`,
            updated_at: new Date().toISOString(),
          })
          .eq("id", bc.id);
        summary.deferredByQuota += 1;
        continue;
      }

      const batchLimit = Math.min(
        sender.kind === "smtp" ? SMTP_BATCH_SIZE : API_BATCH_SIZE,
        quota.remainingToday,
      );
      const pacingMs = sender.kind === "smtp" ? SMTP_PACING_MS : API_PACING_MS;

      while (Date.now() - startedAt < maxDurationMs) {
        const { data: liveStatus } = await supabase
          .from("email_broadcasts")
          .select("status")
          .eq("id", bc.id)
          .maybeSingle();
        if (!liveStatus || liveStatus.status !== "sending") break;

        quota = evaluateSenderDailyQuota(sender, new Date());
        if (quota.remainingToday <= 0) {
          await supabase
            .from("email_broadcasts")
            .update({
              status: "scheduled",
              scheduled_at: quota.nextWindowIso,
              last_error: `Достигнут дневной лимит отправителя (${sender.daily_limit}/день). Остаток перенесён на завтра.`,
              updated_at: new Date().toISOString(),
            })
            .eq("id", bc.id);
          summary.deferredByQuota += 1;
          break;
        }

        const take = Math.min(batchLimit, quota.remainingToday);
        const { data: pendingRows } = await supabase
          .from("email_broadcast_recipients")
          .select("id, contact_id, email_normalized")
          .eq("broadcast_id", bc.id)
          .eq("status", "pending")
          .limit(take);

        if (!pendingRows || pendingRows.length === 0) {
          const stats = await syncEmailBroadcastCounts(supabase, bc.id);
          if (stats.pending === 0 && stats.sending === 0) summary.completed += 1;
          break;
        }

        const candidateIds = pendingRows.map((r) => String(r.id));
        const { data: claimedRows } = await supabase
          .from("email_broadcast_recipients")
          .update({ status: "sending", claimed_at: new Date().toISOString() })
          .eq("broadcast_id", bc.id)
          .eq("status", "pending")
          .in("id", candidateIds)
          .select("id, contact_id, email_normalized");

        if (!claimedRows || claimedRows.length === 0) continue;

        const contactIds = claimedRows.map((r) => String(r.contact_id));
        const emails = claimedRows.map((r) => normalizeEmail(String(r.email_normalized)));

        const [{ data: contacts }, { data: suppressRows }] = await Promise.all([
          supabase
            .from("email_contacts")
            .select("id, email, first_name, last_name, company, status")
            .in("id", contactIds),
          supabase
            .from("email_suppressions")
            .select("email_normalized")
            .eq("user_id", bc.user_id)
            .in("email_normalized", emails),
        ]);

        const contactMap = new Map((contacts ?? []).map((c) => [String(c.id), c]));
        const suppressedSet = new Set(
          (suppressRows ?? []).map((s) => normalizeEmail(String(s.email_normalized))),
        );

        for (let i = 0; i < claimedRows.length; i += 1) {
          const rec = claimedRows[i];
          const recipientId = String(rec.id);
          const contactId = String(rec.contact_id);
          const normEmail = normalizeEmail(String(rec.email_normalized));
          const contact = contactMap.get(contactId);

          if (!contact || contact.status !== "active" || suppressedSet.has(normEmail)) {
            await supabase
              .from("email_broadcast_recipients")
              .update({
                status: "suppressed",
                error_message: "Адрес в списке отписок / чёрном списке.",
              })
              .eq("id", recipientId);
            summary.suppressed += 1;
            continue;
          }

          const sentRes = await sendBroadcastEmailToRecipient(
            sender,
            bc,
            {
              email: String(contact.email),
              first_name: contact.first_name,
              last_name: contact.last_name,
              company: contact.company,
            },
            recipientId,
          );
          summary.processed += 1;

          const ts = new Date().toISOString();
          if (sentRes.ok) {
            await Promise.all([
              supabase
                .from("email_broadcast_recipients")
                .update({
                  status: "sent",
                  provider_message_id: sentRes.messageId,
                  error_message: null,
                  sent_at: ts,
                })
                .eq("id", recipientId),
              supabase
                .from("email_contacts")
                .update({ last_emailed_at: ts, updated_at: ts })
                .eq("id", contactId),
              supabase
                .from("email_senders")
                .update({
                  sent_today: Number(sender.sent_today ?? 0) + 1,
                  sent_today_date: quota.todayIsoDate,
                  updated_at: ts,
                })
                .eq("id", sender.id),
            ]);
            sender.sent_today = Number(sender.sent_today ?? 0) + 1;
            summary.sent += 1;
          } else {
            await supabase
              .from("email_broadcast_recipients")
              .update({
                status: "failed",
                error_message: sentRes.error.slice(0, 500),
              })
              .eq("id", recipientId);
            summary.failed += 1;
          }

          if (i < claimedRows.length - 1) {
            await sleep(pacingMs);
          }
        }

        const stats = await syncEmailBroadcastCounts(supabase, bc.id);
        if (stats.pending === 0 && stats.sending === 0) {
          summary.completed += 1;
          break;
        }
      }
    }

    return summary;
  } catch (error) {
    console.error("[email-broadcast-worker]", error instanceof Error ? error.message : error);
    return { ...summary, ok: false };
  } finally {
    globalThis.__strikeEmailBroadcastTickRunning = false;
  }
}

export function startEmailBroadcastTicker(): void {
  if (globalThis.__strikeEmailBroadcastTickerStarted) return;
  globalThis.__strikeEmailBroadcastTickerStarted = true;

  const timer = setInterval(() => {
    void runEmailBroadcastTick();
  }, 10_000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("[email-broadcast-worker] ticker started (10s interval)");
}
