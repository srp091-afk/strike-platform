import "server-only";

import { renderTelegramBroadcastText, type TelegramSubscriberTemplateData } from "@/lib/leads/telegram-marketing";
import {
  ensureTelegramConversationAndRecordBroadcast,
  getOwnedTelegramBot,
  sendTelegramBotMessage,
} from "@/lib/leads/telegram-marketing-server";
import {
  buildTelegramSequenceReplyMarkup,
  computeNextSendAt,
  isMissingTelegramSequenceTableError,
  mapSequenceRow,
  mapSequenceStepRow,
  type TelegramSequenceRecord,
  type TelegramSequenceStepRecord,
} from "@/lib/leads/telegram-sequences";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const BATCH_SIZE = 20;
const MESSAGE_PACING_MS = 60;
const STALE_CLAIM_MS = 5 * 60 * 1000;
const MIGRATION_BACKOFF_MS = 60 * 1000;
const DEFAULT_MAX_DURATION_MS = 25_000;

declare global {
  var __strikeTgSequenceTickRunning: boolean | undefined;
  var __strikeTgSequenceTickerStarted: boolean | undefined;
  var __strikeTgSequenceBackoffUntil: number | undefined;
}

export type TelegramSequenceTickSummary = {
  ok: boolean;
  skipped?: boolean;
  migrationPending?: boolean;
  processed: number;
  sent: number;
  completed: number;
  stopped: number;
  rateLimited: boolean;
  failed: number;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runTelegramSequenceTick(options?: {
  enrollmentId?: string;
  maxDurationMs?: number;
}): Promise<TelegramSequenceTickSummary> {
  const summary: TelegramSequenceTickSummary = {
    ok: true,
    processed: 0,
    sent: 0,
    completed: 0,
    stopped: 0,
    rateLimited: false,
    failed: 0,
  };

  if (globalThis.__strikeTgSequenceTickRunning) {
    return { ...summary, skipped: true };
  }
  if (!options?.enrollmentId && (globalThis.__strikeTgSequenceBackoffUntil ?? 0) > Date.now()) {
    return { ...summary, skipped: true, migrationPending: true };
  }

  globalThis.__strikeTgSequenceTickRunning = true;
  const startedAt = Date.now();
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;

  try {
    const supabase = createSupabaseAdminClient();
    const now = new Date();
    const nowIso = now.toISOString();
    const staleBeforeIso = new Date(Date.now() - STALE_CLAIM_MS).toISOString();

    // Release stale claims older than 5 min
    const { error: staleErr } = await supabase
      .from("tg_sequence_enrollments")
      .update({ claimed_at: null })
      .eq("status", "active")
      .lt("claimed_at", staleBeforeIso);
    if (staleErr) {
      if (isMissingTelegramSequenceTableError(staleErr)) {
        globalThis.__strikeTgSequenceBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(staleErr.message);
    }

    // Fetch due active enrollments
    let dueQuery = supabase
      .from("tg_sequence_enrollments")
      .select("id, user_id, sequence_id, subscriber_id, agent_id, chat_id, current_step_position")
      .eq("status", "active")
      .lte("next_send_at", nowIso)
      .is("claimed_at", null)
      .order("next_send_at", { ascending: true })
      .limit(BATCH_SIZE);
    if (options?.enrollmentId) {
      dueQuery = dueQuery.eq("id", options.enrollmentId);
    }

    const { data: dueRows, error: dueError } = await dueQuery;
    if (dueError) {
      if (isMissingTelegramSequenceTableError(dueError)) {
        globalThis.__strikeTgSequenceBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(dueError.message);
    }
    if (!dueRows || dueRows.length === 0) return summary;

    const claimIso = new Date().toISOString();
    const candidateIds = dueRows.map((r) => String(r.id));
    const { data: claimedRows } = await supabase
      .from("tg_sequence_enrollments")
      .update({ claimed_at: claimIso })
      .eq("status", "active")
      .is("claimed_at", null)
      .in("id", candidateIds)
      .select("id, user_id, sequence_id, subscriber_id, agent_id, chat_id, current_step_position");

    if (!claimedRows || claimedRows.length === 0) return summary;

    // Cache sequences, steps, and bots per tick
    const seqIds = [...new Set(claimedRows.map((r) => String(r.sequence_id)))];
    const subIds = [...new Set(claimedRows.map((r) => String(r.subscriber_id)))];

    const [{ data: seqRows }, { data: stepRows }, { data: subRows }] = await Promise.all([
      supabase.from("tg_sequences").select("*").in("id", seqIds),
      supabase.from("tg_sequence_steps").select("*").in("sequence_id", seqIds).order("position", { ascending: true }),
      supabase.from("tg_subscribers").select("id, status, first_name, last_name, username").in("id", subIds),
    ]);

    const stepsBySeq = new Map<string, TelegramSequenceStepRecord[]>();
    for (const raw of stepRows ?? []) {
      const mapped = mapSequenceStepRow(raw as Record<string, unknown>);
      const arr = stepsBySeq.get(mapped.sequence_id) ?? [];
      arr.push(mapped);
      stepsBySeq.set(mapped.sequence_id, arr);
    }

    const seqMap = new Map<string, TelegramSequenceRecord>();
    for (const raw of seqRows ?? []) {
      const mapped = mapSequenceRow(
        raw as Record<string, unknown>,
        stepsBySeq.get(String(raw.id)) ?? [],
      );
      seqMap.set(mapped.id, mapped);
    }

    const subMap = new Map<
      string,
      TelegramSubscriberTemplateData & { status: string }
    >(
      (subRows ?? []).map((s) => [
        String(s.id),
        {
          status: String(s.status ?? "active"),
          first_name: typeof s.first_name === "string" ? s.first_name : null,
          last_name: typeof s.last_name === "string" ? s.last_name : null,
          username: typeof s.username === "string" ? s.username : null,
        },
      ]),
    );

    const botCache = new Map<string, Awaited<ReturnType<typeof getOwnedTelegramBot>>>();

    const releaseClaim = async (enrollmentId: string) => {
      await supabase
        .from("tg_sequence_enrollments")
        .update({ claimed_at: null })
        .eq("id", enrollmentId);
    };

    const stopEnrollment = async (
      enrollmentId: string,
      sequence: TelegramSequenceRecord,
      reason: "blocked" | "no_steps",
    ) => {
      const ts = new Date().toISOString();
      await supabase
        .from("tg_sequence_enrollments")
        .update({
          status: "stopped",
          stop_reason: reason,
          stopped_at: ts,
          next_send_at: null,
          claimed_at: null,
        })
        .eq("id", enrollmentId);
      sequence.stopped_count += 1;
      await supabase
        .from("tg_sequences")
        .update({ stopped_count: sequence.stopped_count })
        .eq("id", sequence.id);
      summary.stopped += 1;
    };

    for (let i = 0; i < claimedRows.length; i += 1) {
      if (Date.now() - startedAt >= maxDurationMs) {
        await releaseClaim(String(claimedRows[i].id));
        continue;
      }

      const enr = claimedRows[i];
      const enrollmentId = String(enr.id);
      const sequenceId = String(enr.sequence_id);
      const subscriberId = String(enr.subscriber_id);
      const chatId = String(enr.chat_id);
      const currentPos = Number(enr.current_step_position ?? 0);

      const sequence = seqMap.get(sequenceId);
      if (!sequence || sequence.status !== "active") {
        await releaseClaim(enrollmentId);
        continue;
      }

      const subscriber = subMap.get(subscriberId);
      if (!subscriber || subscriber.status !== "active") {
        await stopEnrollment(enrollmentId, sequence, "blocked");
        continue;
      }

      const step = sequence.steps.find((s) => s.position === currentPos);
      if (!step) {
        // No step at current position — mark completed if past last step, else stopped
        const ts = new Date().toISOString();
        if (sequence.steps.length === 0) {
          await stopEnrollment(enrollmentId, sequence, "no_steps");
        } else {
          await supabase
            .from("tg_sequence_enrollments")
            .update({
              status: "completed",
              completed_at: ts,
              next_send_at: null,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
          sequence.completed_count += 1;
          await supabase
            .from("tg_sequences")
            .update({ completed_count: sequence.completed_count })
            .eq("id", sequence.id);
          summary.completed += 1;
        }
        continue;
      }

      // Idempotency guard: never send the exact same (enrollment_id, step_id) twice.
      const { data: existingLog } = await supabase
        .from("tg_sequence_step_logs")
        .select("id, status")
        .eq("enrollment_id", enrollmentId)
        .eq("step_id", step.id)
        .maybeSingle();

      if (existingLog?.id) {
        // Already logged — advance enrollment cleanly without re-sending.
        const nextStep = sequence.steps.find((s) => s.position > currentPos);
        if (nextStep) {
          const nextAt = computeNextSendAt(new Date(), nextStep.delay_value, nextStep.delay_unit, sequence.send_window);
          await supabase
            .from("tg_sequence_enrollments")
            .update({
              current_step_position: nextStep.position,
              next_send_at: nextAt.toISOString(),
              claimed_at: null,
            })
            .eq("id", enrollmentId);
        } else {
          await supabase
            .from("tg_sequence_enrollments")
            .update({
              status: "completed",
              completed_at: new Date().toISOString(),
              next_send_at: null,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
        }
        continue;
      }

      const botKey = `${sequence.user_id}:${sequence.agent_id}`;
      let bot = botCache.get(botKey);
      if (bot === undefined) {
        bot = await getOwnedTelegramBot(sequence.user_id, sequence.agent_id);
        botCache.set(botKey, bot);
      }
      if (!bot) {
        await releaseClaim(enrollmentId);
        continue;
      }

      // Pre-create step log ID so callback_data embeds a stable UUID <= 64 bytes.
      const stepLogId = crypto.randomUUID();
      const customReplyMarkup = buildTelegramSequenceReplyMarkup(stepLogId, step.buttons);
      const htmlText = renderTelegramBroadcastText(step.message_text, subscriber, { html: true });
      const plainText = renderTelegramBroadcastText(step.message_text, subscriber, { html: false });

      const sendResult = await sendTelegramBotMessage(bot.token, {
        chatId,
        htmlText,
        plainText,
        mediaType: step.media_type,
        mediaUrl: step.media_url,
        customReplyMarkup,
      });

      summary.processed += 1;

      if (sendResult.ok) {
        const sentIso = new Date().toISOString();
        await supabase.from("tg_sequence_step_logs").insert({
          id: stepLogId,
          enrollment_id: enrollmentId,
          sequence_id: sequence.id,
          step_id: step.id,
          subscriber_id: subscriberId,
          status: "sent",
          telegram_message_id: sendResult.messageId,
          sent_at: sentIso,
        });

        step.sent_count += 1;
        await supabase
          .from("tg_sequence_steps")
          .update({ sent_count: step.sent_count, updated_at: sentIso })
          .eq("id", step.id);

        if (sequence.inject_to_agent_context) {
          const contactName =
            [subscriber.first_name, subscriber.last_name].filter(Boolean).join(" ").trim() || null;
          await ensureTelegramConversationAndRecordBroadcast(supabase, {
            userId: sequence.user_id,
            agentId: sequence.agent_id,
            broadcastId: sequence.id,
            subscriberId,
            chatId,
            contactName,
            plainText,
            externalMessageId: `tgseq:${stepLogId}`,
          });
        }

        const nextStep = sequence.steps.find((s) => s.position > currentPos);
        if (nextStep) {
          const nextAt = computeNextSendAt(
            new Date(),
            nextStep.delay_value,
            nextStep.delay_unit,
            sequence.send_window,
          );
          await supabase
            .from("tg_sequence_enrollments")
            .update({
              current_step_position: nextStep.position,
              next_send_at: nextAt.toISOString(),
              last_sent_at: sentIso,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
        } else {
          await supabase
            .from("tg_sequence_enrollments")
            .update({
              status: "completed",
              last_sent_at: sentIso,
              completed_at: sentIso,
              next_send_at: null,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
          sequence.completed_count += 1;
          await supabase
            .from("tg_sequences")
            .update({ completed_count: sequence.completed_count })
            .eq("id", sequence.id);
          summary.completed += 1;
        }
        summary.sent += 1;
      } else if (sendResult.classified.kind === "blocked") {
        const blockedIso = new Date().toISOString();
        await supabase.from("tg_sequence_step_logs").insert({
          id: stepLogId,
          enrollment_id: enrollmentId,
          sequence_id: sequence.id,
          step_id: step.id,
          subscriber_id: subscriberId,
          status: "blocked",
          error_message: sendResult.classified.message.slice(0, 500),
          sent_at: blockedIso,
        });
        await supabase
          .from("tg_subscribers")
          .update({ status: "blocked", blocked_at: blockedIso, updated_at: blockedIso })
          .eq("id", subscriberId);
        await stopEnrollment(enrollmentId, sequence, "blocked");
      } else if (sendResult.classified.kind === "rate_limit") {
        const retrySec = sendResult.classified.retryAfterSeconds ?? 15;
        await supabase
          .from("tg_sequence_enrollments")
          .update({
            claimed_at: null,
            next_send_at: new Date(Date.now() + retrySec * 1000).toISOString(),
          })
          .eq("id", enrollmentId);
        summary.rateLimited = true;
      } else {
        const failIso = new Date().toISOString();
        await supabase.from("tg_sequence_step_logs").insert({
          id: stepLogId,
          enrollment_id: enrollmentId,
          sequence_id: sequence.id,
          step_id: step.id,
          subscriber_id: subscriberId,
          status: "failed",
          error_message: sendResult.classified.message.slice(0, 500),
          sent_at: failIso,
        });
        step.failed_count += 1;
        await supabase
          .from("tg_sequence_steps")
          .update({ failed_count: step.failed_count, updated_at: failIso })
          .eq("id", step.id);
        await supabase
          .from("tg_sequence_enrollments")
          .update({
            status: "failed",
            next_send_at: null,
            claimed_at: null,
          })
          .eq("id", enrollmentId);
        summary.failed += 1;
      }

      if (i < claimedRows.length - 1) {
        await sleep(MESSAGE_PACING_MS);
      }
    }

    return summary;
  } catch (error) {
    console.error("[telegram-sequence-worker]", error instanceof Error ? error.message : error);
    return { ...summary, ok: false };
  } finally {
    globalThis.__strikeTgSequenceTickRunning = false;
  }
}

export function startTelegramSequenceTicker(): void {
  if (globalThis.__strikeTgSequenceTickerStarted) return;
  globalThis.__strikeTgSequenceTickerStarted = true;

  const timer = setInterval(() => {
    void runTelegramSequenceTick();
  }, 10_000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("[telegram-sequence-worker] ticker started (10s interval)");
}
