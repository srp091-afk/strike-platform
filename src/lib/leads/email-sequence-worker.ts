import "server-only";

import { randomUUID } from "node:crypto";

import { buildOneClickUnsubscribeApiUrl, buildUnsubscribeUrl } from "@/lib/leads/email-delivery";
import {
  evaluateSenderDailyQuota,
  isMissingEmailMarketingTableError,
  normalizeEmail,
  renderEmailMessage,
} from "@/lib/leads/email-marketing";
import {
  getOwnedEmailSender,
  sendEmailViaSender,
  type EmailSenderFullRow,
} from "@/lib/leads/email-marketing-server";
import { createUnsubscribeToken } from "@/lib/leads/email-security";
import {
  computeNextSendAt,
  isMissingEmailSequenceTableError,
  mapEmailSequenceRow,
  mapEmailSequenceStepRow,
  type EmailSequenceRecord,
  type EmailSequenceStepRecord,
  type EmailSequenceStopReason,
} from "@/lib/leads/email-sequences";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const BATCH_SIZE = 20;
const API_PACING_MS = 160;
const SMTP_PACING_MS = 1100;
const STALE_CLAIM_MS = 5 * 60 * 1000;
const MIGRATION_BACKOFF_MS = 60 * 1000;
const DEFAULT_MAX_DURATION_MS = 25_000;

declare global {
  var __strikeEmailSequenceTickRunning: boolean | undefined;
  var __strikeEmailSequenceTickerStarted: boolean | undefined;
  var __strikeEmailSequenceBackoffUntil: number | undefined;
}

export type EmailSequenceTickSummary = {
  ok: boolean;
  skipped?: boolean;
  migrationPending?: boolean;
  processed: number;
  sent: number;
  completed: number;
  stopped: number;
  deferredByQuota: number;
  failed: number;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runEmailSequenceTick(options?: {
  enrollmentId?: string;
  maxDurationMs?: number;
}): Promise<EmailSequenceTickSummary> {
  const summary: EmailSequenceTickSummary = {
    ok: true,
    processed: 0,
    sent: 0,
    completed: 0,
    stopped: 0,
    deferredByQuota: 0,
    failed: 0,
  };

  if (globalThis.__strikeEmailSequenceTickRunning) {
    return { ...summary, skipped: true };
  }
  if (!options?.enrollmentId && (globalThis.__strikeEmailSequenceBackoffUntil ?? 0) > Date.now()) {
    return { ...summary, skipped: true, migrationPending: true };
  }

  globalThis.__strikeEmailSequenceTickRunning = true;
  const startedAt = Date.now();
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;

  try {
    const supabase = createSupabaseAdminClient();
    const now = new Date();
    const nowIso = now.toISOString();
    const staleBeforeIso = new Date(Date.now() - STALE_CLAIM_MS).toISOString();

    const { error: staleErr } = await supabase
      .from("email_sequence_enrollments")
      .update({ claimed_at: null })
      .eq("status", "active")
      .lt("claimed_at", staleBeforeIso);

    if (staleErr) {
      if (isMissingEmailSequenceTableError(staleErr) || isMissingEmailMarketingTableError(staleErr)) {
        globalThis.__strikeEmailSequenceBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(staleErr.message);
    }

    let dueQuery = supabase
      .from("email_sequence_enrollments")
      .select("id, user_id, sequence_id, contact_id, email_normalized, current_step_position, context_variables")
      .eq("status", "active")
      .lte("next_send_at", nowIso)
      .is("claimed_at", null)
      .order("next_send_at", { ascending: true })
      .limit(BATCH_SIZE);
    if (options?.enrollmentId) {
      dueQuery = dueQuery.eq("id", options.enrollmentId);
    }

    const { data: dueRows, error: dueErr } = await dueQuery;
    if (dueErr) {
      if (isMissingEmailSequenceTableError(dueErr) || isMissingEmailMarketingTableError(dueErr)) {
        globalThis.__strikeEmailSequenceBackoffUntil = Date.now() + MIGRATION_BACKOFF_MS;
        return { ...summary, migrationPending: true };
      }
      throw new Error(dueErr.message);
    }
    if (!dueRows || dueRows.length === 0) return summary;

    const claimIso = new Date().toISOString();
    const candidateIds = dueRows.map((r) => String(r.id));
    const { data: claimedRows } = await supabase
      .from("email_sequence_enrollments")
      .update({ claimed_at: claimIso })
      .eq("status", "active")
      .is("claimed_at", null)
      .in("id", candidateIds)
      .select("id, user_id, sequence_id, contact_id, email_normalized, current_step_position, context_variables");

    if (!claimedRows || claimedRows.length === 0) return summary;

    const seqIds = [...new Set(claimedRows.map((r) => String(r.sequence_id)))];
    const contactIds = [...new Set(claimedRows.map((r) => String(r.contact_id)))];
    const emails = [...new Set(claimedRows.map((r) => normalizeEmail(String(r.email_normalized))))];
    const userIds = [...new Set(claimedRows.map((r) => String(r.user_id)))];

    const [{ data: seqRows }, { data: stepRows }, { data: contactRows }, { data: suppressRows }] =
      await Promise.all([
        supabase.from("email_sequences").select("*").in("id", seqIds),
        supabase
          .from("email_sequence_steps")
          .select("*")
          .in("sequence_id", seqIds)
          .order("position", { ascending: true }),
        supabase
          .from("email_contacts")
          .select("id, email, email_normalized, first_name, last_name, company, status")
          .in("id", contactIds),
        supabase
          .from("email_suppressions")
          .select("user_id, email_normalized")
          .in("user_id", userIds)
          .in("email_normalized", emails),
      ]);

    const stepsBySeq = new Map<string, EmailSequenceStepRecord[]>();
    for (const raw of stepRows ?? []) {
      const mapped = mapEmailSequenceStepRow(raw as Record<string, unknown>);
      const arr = stepsBySeq.get(mapped.sequence_id) ?? [];
      arr.push(mapped);
      stepsBySeq.set(mapped.sequence_id, arr);
    }

    const seqMap = new Map<string, EmailSequenceRecord>();
    for (const raw of seqRows ?? []) {
      const mapped = mapEmailSequenceRow(
        raw as Record<string, unknown>,
        stepsBySeq.get(String(raw.id)) ?? [],
      );
      seqMap.set(mapped.id, mapped);
    }

    const contactMap = new Map(
      (contactRows ?? []).map((c) => [String(c.id), c]),
    );
    const suppressedSet = new Set(
      (suppressRows ?? []).map((s) => `${s.user_id}:${normalizeEmail(String(s.email_normalized))}`),
    );
    const senderCache = new Map<string, EmailSenderFullRow | null>();

    const releaseClaim = async (enrollmentId: string) => {
      await supabase
        .from("email_sequence_enrollments")
        .update({ claimed_at: null })
        .eq("id", enrollmentId);
    };

    const stopEnrollment = async (
      enrollmentId: string,
      sequence: EmailSequenceRecord,
      reason: EmailSequenceStopReason,
    ) => {
      const ts = new Date().toISOString();
      await supabase
        .from("email_sequence_enrollments")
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
        .from("email_sequences")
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
      const contactId = String(enr.contact_id);
      const userId = String(enr.user_id);
      const normEmail = normalizeEmail(String(enr.email_normalized));
      const currentPos = Number(enr.current_step_position ?? 0);
      const ctxVars =
        enr.context_variables && typeof enr.context_variables === "object" && !Array.isArray(enr.context_variables)
          ? (enr.context_variables as Record<string, unknown>)
          : {};

      const sequence = seqMap.get(sequenceId);
      if (!sequence || sequence.status !== "active") {
        await releaseClaim(enrollmentId);
        continue;
      }

      const contact = contactMap.get(contactId);
      const isSuppressed = suppressedSet.has(`${userId}:${normEmail}`);
      if (!contact || contact.status !== "active" || isSuppressed) {
        const stopReason: EmailSequenceStopReason =
          contact?.status === "bounced"
            ? "bounced"
            : contact?.status === "complained"
              ? "complained"
              : "unsubscribed";
        await stopEnrollment(enrollmentId, sequence, stopReason);
        continue;
      }

      const step = sequence.steps.find((s) => s.position === currentPos);
      if (!step) {
        if (sequence.steps.length === 0) {
          await stopEnrollment(enrollmentId, sequence, "no_steps");
        } else {
          const ts = new Date().toISOString();
          await supabase
            .from("email_sequence_enrollments")
            .update({
              status: "completed",
              completed_at: ts,
              next_send_at: null,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
          sequence.completed_count += 1;
          await supabase
            .from("email_sequences")
            .update({ completed_count: sequence.completed_count })
            .eq("id", sequence.id);
          summary.completed += 1;
        }
        continue;
      }

      // Idempotency check: never send the same (enrollment_id, step_id) twice
      const { data: existingLog } = await supabase
        .from("email_sequence_step_logs")
        .select("id")
        .eq("enrollment_id", enrollmentId)
        .eq("step_id", step.id)
        .maybeSingle();

      if (existingLog?.id) {
        const nextStep = sequence.steps.find((s) => s.position > currentPos);
        if (nextStep) {
          const nextAt = computeNextSendAt(new Date(), nextStep.delay_value, nextStep.delay_unit, sequence.send_window);
          await supabase
            .from("email_sequence_enrollments")
            .update({
              current_step_position: nextStep.position,
              next_send_at: nextAt.toISOString(),
              claimed_at: null,
            })
            .eq("id", enrollmentId);
        } else {
          await supabase
            .from("email_sequence_enrollments")
            .update({
              status: "completed",
              completed_at: new Date().toISOString(),
              next_send_at: null,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
          sequence.completed_count += 1;
          await supabase
            .from("email_sequences")
            .update({ completed_count: sequence.completed_count })
            .eq("id", sequence.id);
          summary.completed += 1;
        }
        continue;
      }

      if (!sequence.sender_id) {
        await stopEnrollment(enrollmentId, sequence, "sender_missing");
        continue;
      }

      const senderKey = `${userId}:${sequence.sender_id}`;
      let sender = senderCache.get(senderKey);
      if (sender === undefined) {
        sender = await getOwnedEmailSender(userId, sequence.sender_id);
        senderCache.set(senderKey, sender);
      }
      if (!sender || sender.status !== "active") {
        await stopEnrollment(enrollmentId, sequence, "sender_missing");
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
          .from("email_sequence_enrollments")
          .update({
            next_send_at: quota.nextWindowIso,
            claimed_at: null,
          })
          .eq("id", enrollmentId);
        summary.deferredByQuota += 1;
        continue;
      }

      const stepLogId = randomUUID();
      const unsubToken = createUnsubscribeToken({
        userId,
        email: String(contact.email),
        sequenceId: sequence.id,
        sequenceStepLogId: stepLogId,
      });
      const unsubPageUrl = buildUnsubscribeUrl(unsubToken);
      const oneClickApiUrl = buildOneClickUnsubscribeApiUrl(unsubToken);

      const siteName = typeof ctxVars.site_name === "string" ? ctxVars.site_name : "";
      const rendered = renderEmailMessage({
        templateMode: step.template_mode,
        subject: step.subject,
        preheader: step.preheader,
        bodyText: step.body_text,
        designConfig: step.design_config,
        contact: {
          email: String(contact.email),
          first_name: typeof contact.first_name === "string" ? contact.first_name : null,
          last_name: typeof contact.last_name === "string" ? contact.last_name : null,
          company: typeof contact.company === "string" ? contact.company : null,
          site_name: siteName,
        },
        unsubscribeUrl: unsubPageUrl,
      });

      const sendRes = await sendEmailViaSender(sender, {
        to: String(contact.email),
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        unsubscribeUrl: oneClickApiUrl,
        tags: [
          { name: "sequence_id", value: sequence.id },
          { name: "step_id", value: step.id },
          { name: "enrollment_id", value: enrollmentId },
          { name: "step_log_id", value: stepLogId },
        ],
      });
      summary.processed += 1;

      const ts = new Date().toISOString();
      if (sendRes.ok) {
        sender.sent_today = Number(sender.sent_today ?? 0) + 1;
        step.sent_count += 1;

        await Promise.all([
          supabase.from("email_sequence_step_logs").insert({
            id: stepLogId,
            enrollment_id: enrollmentId,
            sequence_id: sequence.id,
            step_id: step.id,
            contact_id: contactId,
            email_normalized: normEmail,
            status: "sent",
            provider_message_id: sendRes.messageId,
            sent_at: ts,
          }),
          supabase
            .from("email_sequence_steps")
            .update({ sent_count: step.sent_count, updated_at: ts })
            .eq("id", step.id),
          supabase
            .from("email_contacts")
            .update({ last_emailed_at: ts, updated_at: ts })
            .eq("id", contactId),
          supabase
            .from("email_senders")
            .update({
              sent_today: sender.sent_today,
              sent_today_date: quota.todayIsoDate,
              updated_at: ts,
            })
            .eq("id", sender.id),
        ]);

        const nextStep = sequence.steps.find((s) => s.position > currentPos);
        if (nextStep) {
          const nextAt = computeNextSendAt(new Date(), nextStep.delay_value, nextStep.delay_unit, sequence.send_window);
          await supabase
            .from("email_sequence_enrollments")
            .update({
              current_step_position: nextStep.position,
              next_send_at: nextAt.toISOString(),
              last_sent_at: ts,
              claimed_at: null,
            })
            .eq("id", enrollmentId);
        } else {
          sequence.completed_count += 1;
          await Promise.all([
            supabase
              .from("email_sequence_enrollments")
              .update({
                status: "completed",
                last_sent_at: ts,
                completed_at: ts,
                next_send_at: null,
                claimed_at: null,
              })
              .eq("id", enrollmentId),
            supabase
              .from("email_sequences")
              .update({ completed_count: sequence.completed_count })
              .eq("id", sequence.id),
          ]);
          summary.completed += 1;
        }
        summary.sent += 1;
      } else {
        step.failed_count += 1;
        await Promise.all([
          supabase.from("email_sequence_step_logs").insert({
            id: stepLogId,
            enrollment_id: enrollmentId,
            sequence_id: sequence.id,
            step_id: step.id,
            contact_id: contactId,
            email_normalized: normEmail,
            status: "failed",
            error_message: sendRes.error.slice(0, 500),
            sent_at: ts,
          }),
          supabase
            .from("email_sequence_steps")
            .update({ failed_count: step.failed_count, updated_at: ts })
            .eq("id", step.id),
          supabase
            .from("email_sequence_enrollments")
            .update({
              status: "failed",
              next_send_at: null,
              claimed_at: null,
            })
            .eq("id", enrollmentId),
        ]);
        summary.failed += 1;
      }

      if (i < claimedRows.length - 1) {
        await sleep(sender.kind === "smtp" ? SMTP_PACING_MS : API_PACING_MS);
      }
    }

    return summary;
  } catch (error) {
    console.error("[email-sequence-worker]", error instanceof Error ? error.message : error);
    return { ...summary, ok: false };
  } finally {
    globalThis.__strikeEmailSequenceTickRunning = false;
  }
}

export function startEmailSequenceTicker(): void {
  if (globalThis.__strikeEmailSequenceTickerStarted) return;
  globalThis.__strikeEmailSequenceTickerStarted = true;

  const timer = setInterval(() => {
    void runEmailSequenceTick();
  }, 10_000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("[email-sequence-worker] ticker started (10s interval)");
}
