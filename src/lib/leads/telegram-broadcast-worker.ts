import "server-only";

import {
  buildBroadcastPreviewRow,
  isMissingTelegramMarketingTableError,
  renderTelegramBroadcastText,
  type TelegramBroadcastRecord,
  type TelegramSubscriberTemplateData,
} from "@/lib/leads/telegram-marketing";
import {
  ensureTelegramConversationAndRecordBroadcast,
  getOwnedTelegramBot,
  materializeBroadcastRecipients,
  sendTelegramBotMessage,
} from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const BATCH_SIZE = 15;
const MESSAGE_PACING_MS = 60;
const STALE_CLAIM_MS = 5 * 60 * 1000;
const MIGRATION_BACKOFF_MS = 60 * 1000;
const DEFAULT_MAX_DURATION_MS = 25_000;

declare global {
  var __strikeTgBroadcastTickRunning: boolean | undefined;
  var __strikeTgBroadcastTickerStarted: boolean | undefined;
  var __strikeTgBroadcastBackoffUntil: number | undefined;
}

export type TelegramBroadcastTickSummary = {
  ok: boolean;
  skipped?: boolean;
  migrationPending?: boolean;
  promoted: number;
  processed: number;
  sent: number;
  blocked: number;
  failed: number;
  rateLimited: boolean;
  completed: number;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function syncBroadcastStats(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  broadcastId: string,
): Promise<{ pending: number; sending: number; sent: number; blocked: number; failed: number; total: number }> {
  const countByStatus = async (status?: string) => {
    let q = supabase
      .from("tg_broadcast_recipients")
      .select("id", { count: "exact", head: true })
      .eq("broadcast_id", broadcastId);
    if (status) q = q.eq("status", status);
    const { count } = await q;
    return count ?? 0;
  };

  const [pending, sending, sent, blocked, failed, total] = await Promise.all([
    countByStatus("pending"),
    countByStatus("sending"),
    countByStatus("sent"),
    countByStatus("blocked"),
    countByStatus("failed"),
    countByStatus(),
  ]);

  const nowIso = new Date().toISOString();
  const done = pending === 0 && sending === 0;
  await supabase
    .from("tg_broadcasts")
    .update({
      total_recipients: total,
      sent_count: sent,
      blocked_count: blocked,
      failed_count: failed,
      updated_at: nowIso,
      ...(done ? { status: "completed", completed_at: nowIso } : {}),
    })
    .eq("id", broadcastId);

  return { pending, sending, sent, blocked, failed, total };
}

export async function runTelegramBroadcastTick(options?: {
  broadcastId?: string;
  maxDurationMs?: number;
}): Promise<TelegramBroadcastTickSummary> {
  const summary: TelegramBroadcastTickSummary = {
    ok: true,
    promoted: 0,
    processed: 0,
    sent: 0,
    blocked: 0,
    failed: 0,
    rateLimited: false,
    completed: 0,
  };

  if (globalThis.__strikeTgBroadcastTickRunning) {
    return { ...summary, skipped: true };
  }
  if (!options?.broadcastId && (globalThis.__strikeTgBroadcastBackoffUntil ?? 0) > Date.now()) {
    return { ...summary, skipped: true, migrationPending: true };
  }

  globalThis.__strikeTgBroadcastTickRunning = true;
  const startedAt = Date.now();
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;

  try {
    const supabase = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    // 1. Promote due scheduled broadcasts
    let dueQuery = supabase
      .from("tg_broadcasts")
      .select("*")
      .eq("status", "scheduled")
      .lte("scheduled_at", nowIso);
    if (options?.broadcastId) dueQuery = dueQuery.eq("id", options.broadcastId);

    const { data: dueRows, error: dueError } = await dueQuery.limit(10);
    if (dueError) {
      if (isMissingTelegramMarketingTableError(dueError)) {
        globalThis.__strikeTgBroadcastBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(dueError.message);
    }

    for (const rawDue of dueRows ?? []) {
      const bc = buildBroadcastPreviewRow(rawDue as Record<string, unknown>);
      const { count: existingCount } = await supabase
        .from("tg_broadcast_recipients")
        .select("id", { count: "exact", head: true })
        .eq("broadcast_id", bc.id);

      let total = existingCount ?? 0;
      if (total === 0) {
        total = await materializeBroadcastRecipients(supabase, bc);
      }

      if (total === 0) {
        await supabase
          .from("tg_broadcasts")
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
          .from("tg_broadcasts")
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

    // 2. Load active sending broadcasts
    let sendingQuery = supabase.from("tg_broadcasts").select("*").eq("status", "sending");
    if (options?.broadcastId) sendingQuery = sendingQuery.eq("id", options.broadcastId);

    const { data: sendingRows, error: sendingError } = await sendingQuery.order("created_at", { ascending: true }).limit(10);
    if (sendingError) {
      if (isMissingTelegramMarketingTableError(sendingError)) {
        globalThis.__strikeTgBroadcastBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(sendingError.message);
    }

    const staleBeforeIso = new Date(Date.now() - STALE_CLAIM_MS).toISOString();

    for (const rawBc of sendingRows ?? []) {
      if (Date.now() - startedAt >= maxDurationMs) break;
      const bc: TelegramBroadcastRecord = buildBroadcastPreviewRow(rawBc as Record<string, unknown>);

      // Release stale claims (older than 5 min)
      await supabase
        .from("tg_broadcast_recipients")
        .update({ status: "pending", claimed_at: null })
        .eq("broadcast_id", bc.id)
        .eq("status", "sending")
        .lt("claimed_at", staleBeforeIso);

      const bot = await getOwnedTelegramBot(bc.user_id, bc.agent_id);
      if (!bot) {
        await supabase
          .from("tg_broadcasts")
          .update({
            status: "failed",
            last_error: "Telegram-бот агента не найден или отключён.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", bc.id);
        continue;
      }

      while (Date.now() - startedAt < maxDurationMs) {
        // Re-check live status so pause takes effect immediately
        const { data: liveStatus } = await supabase
          .from("tg_broadcasts")
          .select("status")
          .eq("id", bc.id)
          .maybeSingle();
        if (!liveStatus || liveStatus.status !== "sending") break;

        const { data: pendingRows, error: pendingError } = await supabase
          .from("tg_broadcast_recipients")
          .select("id, subscriber_id, chat_id")
          .eq("broadcast_id", bc.id)
          .eq("status", "pending")
          .limit(BATCH_SIZE);
        if (pendingError) throw new Error(pendingError.message);

        if (!pendingRows || pendingRows.length === 0) {
          const stats = await syncBroadcastStats(supabase, bc.id);
          if (stats.pending === 0 && stats.sending === 0) {
            summary.completed += 1;
          }
          break;
        }

        const candidateIds = pendingRows.map((row) => String(row.id));
        const claimIso = new Date().toISOString();
        const { data: claimedRows } = await supabase
          .from("tg_broadcast_recipients")
          .update({ status: "sending", claimed_at: claimIso })
          .eq("broadcast_id", bc.id)
          .eq("status", "pending")
          .in("id", candidateIds)
          .select("id, subscriber_id, chat_id");

        if (!claimedRows || claimedRows.length === 0) continue;

        // Fetch subscriber details for template variables
        const subscriberIds = claimedRows.map((r) => String(r.subscriber_id));
        const { data: subRows } = await supabase
          .from("tg_subscribers")
          .select("id, first_name, last_name, username")
          .in("id", subscriberIds);
        const subMap = new Map<string, TelegramSubscriberTemplateData>(
          (subRows ?? []).map((s) => [String(s.id), s as TelegramSubscriberTemplateData]),
        );

        let hitRateLimit = false;
        for (let i = 0; i < claimedRows.length; i += 1) {
          const recipient = claimedRows[i];
          const recipientId = String(recipient.id);
          const subscriberId = String(recipient.subscriber_id);
          const chatId = String(recipient.chat_id);

          if (hitRateLimit) {
            await supabase
              .from("tg_broadcast_recipients")
              .update({ status: "pending", claimed_at: null })
              .eq("id", recipientId);
            continue;
          }

          const subData = subMap.get(subscriberId) ?? {};
          const htmlText = renderTelegramBroadcastText(bc.message_text, subData, { html: true });
          const plainText = renderTelegramBroadcastText(bc.message_text, subData, { html: false });

          const sendResult = await sendTelegramBotMessage(bot.token, {
            chatId,
            htmlText,
            plainText,
            mediaType: bc.media_type,
            mediaUrl: bc.media_url,
            broadcastId: bc.id,
            buttons: bc.buttons,
          });

          summary.processed += 1;

          if (sendResult.ok) {
            const sentIso = new Date().toISOString();
            await supabase
              .from("tg_broadcast_recipients")
              .update({
                status: "sent",
                telegram_message_id: sendResult.messageId,
                error_message: null,
                sent_at: sentIso,
              })
              .eq("id", recipientId);
            summary.sent += 1;

            if (bc.inject_to_agent_context) {
              const contactName =
                [subData.first_name, subData.last_name].filter(Boolean).join(" ").trim() || null;
              await ensureTelegramConversationAndRecordBroadcast(supabase, {
                userId: bc.user_id,
                agentId: bc.agent_id,
                broadcastId: bc.id,
                subscriberId,
                chatId,
                contactName,
                plainText,
              });
            }
          } else if (sendResult.classified.kind === "blocked") {
            const blockedIso = new Date().toISOString();
            await supabase
              .from("tg_broadcast_recipients")
              .update({
                status: "blocked",
                error_message: sendResult.classified.message.slice(0, 500),
              })
              .eq("id", recipientId);
            await supabase
              .from("tg_subscribers")
              .update({
                status: "blocked",
                blocked_at: blockedIso,
                updated_at: blockedIso,
              })
              .eq("id", subscriberId);
            summary.blocked += 1;
          } else if (sendResult.classified.kind === "rate_limit") {
            await supabase
              .from("tg_broadcast_recipients")
              .update({
                status: "pending",
                claimed_at: null,
                error_message: sendResult.classified.message.slice(0, 500),
              })
              .eq("id", recipientId);
            await supabase
              .from("tg_broadcasts")
              .update({
                last_error: sendResult.classified.message.slice(0, 500),
                updated_at: new Date().toISOString(),
              })
              .eq("id", bc.id);
            summary.rateLimited = true;
            hitRateLimit = true;
            if (sendResult.classified.retryAfterSeconds && sendResult.classified.retryAfterSeconds <= 3) {
              await sleep(sendResult.classified.retryAfterSeconds * 1000);
            }
          } else {
            await supabase
              .from("tg_broadcast_recipients")
              .update({
                status: "failed",
                error_message: sendResult.classified.message.slice(0, 500),
              })
              .eq("id", recipientId);
            summary.failed += 1;
          }

          if (i < claimedRows.length - 1 && !hitRateLimit) {
            await sleep(MESSAGE_PACING_MS);
          }
        }

        const stats = await syncBroadcastStats(supabase, bc.id);
        if (stats.pending === 0 && stats.sending === 0) {
          summary.completed += 1;
          break;
        }
        if (hitRateLimit) break;
      }
    }

    return summary;
  } catch (error) {
    console.error("[telegram-broadcast-worker]", error instanceof Error ? error.message : error);
    return { ...summary, ok: false };
  } finally {
    globalThis.__strikeTgBroadcastTickRunning = false;
  }
}

export function startTelegramBroadcastTicker(): void {
  if (globalThis.__strikeTgBroadcastTickerStarted) return;
  globalThis.__strikeTgBroadcastTickerStarted = true;

  const timer = setInterval(() => {
    void runTelegramBroadcastTick();
  }, 10_000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("[telegram-broadcast-worker] ticker started (10s interval)");
}
