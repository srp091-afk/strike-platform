import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { listPipelinesWithStagesCore } from "@/lib/crm/core";
import {
  canEnrollSubscriber,
  computeNextSendAt,
  isMissingTelegramSequenceTableError,
  mapSequenceRow,
  mapSequenceStepRow,
  matchesSequenceTrigger,
  shouldStopEnrollmentOnCrmStage,
  type TelegramSequenceCrmPipelineOption,
  type TelegramSequenceEnrollmentStatus,
  type TelegramSequenceRecord,
  type TelegramSequenceStepRecord,
  type TelegramSequenceTriggerEvent,
} from "@/lib/leads/telegram-sequences";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

async function loadSequenceWithSteps(
  supabase: SupabaseClient,
  sequenceId: string,
  userId?: string,
): Promise<TelegramSequenceRecord | null> {
  let query = supabase.from("tg_sequences").select("*").eq("id", sequenceId);
  if (userId) query = query.eq("user_id", userId);
  const { data: seqRow, error } = await query.maybeSingle();
  if (error) {
    if (isMissingTelegramSequenceTableError(error)) return null;
    throw new Error(error.message);
  }
  if (!seqRow) return null;

  const { data: stepRows, error: stepError } = await supabase
    .from("tg_sequence_steps")
    .select("*")
    .eq("sequence_id", sequenceId)
    .order("position", { ascending: true });
  if (stepError) {
    if (isMissingTelegramSequenceTableError(stepError)) return null;
    throw new Error(stepError.message);
  }

  return mapSequenceRow(
    seqRow as Record<string, unknown>,
    (stepRows ?? []).map((r) => mapSequenceStepRow(r as Record<string, unknown>)),
  );
}

export async function getOwnedSequence(
  userId: string,
  sequenceId: string,
): Promise<TelegramSequenceRecord | null> {
  const supabase = createSupabaseAdminClient();
  return loadSequenceWithSteps(supabase, sequenceId, userId);
}

export async function listOwnedSequencesWithStats(
  userId: string,
  agentId: string,
): Promise<{
  sequences: TelegramSequenceRecord[];
  crmPipelines: TelegramSequenceCrmPipelineOption[];
  migrationPending: boolean;
}> {
  const supabase = createSupabaseAdminClient();

  let crmPipelines: TelegramSequenceCrmPipelineOption[] = [];
  try {
    const pipes = await listPipelinesWithStagesCore(supabase, userId);
    crmPipelines = pipes.map((p) => ({
      id: p.id,
      name: p.name,
      stages: p.stages.map((s) => ({ id: s.id, name: s.name, stageType: s.stageType })),
    }));
  } catch {
    crmPipelines = [];
  }

  const { data: seqRows, error } = await supabase
    .from("tg_sequences")
    .select("*")
    .eq("user_id", userId)
    .eq("agent_id", agentId)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingTelegramSequenceTableError(error)) {
      return { sequences: [], crmPipelines, migrationPending: true };
    }
    throw new Error(error.message);
  }

  const rows = (seqRows ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    return { sequences: [], crmPipelines, migrationPending: false };
  }

  const seqIds = rows.map((r) => String(r.id));
  const [{ data: stepRows }, { data: activeEnrollments }] = await Promise.all([
    supabase
      .from("tg_sequence_steps")
      .select("*")
      .in("sequence_id", seqIds)
      .order("position", { ascending: true }),
    supabase
      .from("tg_sequence_enrollments")
      .select("sequence_id, current_step_position")
      .eq("user_id", userId)
      .eq("status", "active")
      .in("sequence_id", seqIds)
      .range(0, 49_999),
  ]);

  const waitingBySeqStep = new Map<string, number>();
  const activeBySeq = new Map<string, number>();
  for (const enr of activeEnrollments ?? []) {
    const sid = String(enr.sequence_id);
    const pos = Number(enr.current_step_position ?? 0);
    activeBySeq.set(sid, (activeBySeq.get(sid) ?? 0) + 1);
    const key = `${sid}:${pos}`;
    waitingBySeqStep.set(key, (waitingBySeqStep.get(key) ?? 0) + 1);
  }

  const stepsBySeq = new Map<string, TelegramSequenceStepRecord[]>();
  for (const raw of stepRows ?? []) {
    const step = mapSequenceStepRow(raw as Record<string, unknown>);
    step.waiting_count = waitingBySeqStep.get(`${step.sequence_id}:${step.position}`) ?? 0;
    const arr = stepsBySeq.get(step.sequence_id) ?? [];
    arr.push(step);
    stepsBySeq.set(step.sequence_id, arr);
  }

  return {
    migrationPending: false,
    crmPipelines,
    sequences: rows.map((row) => {
      const seq = mapSequenceRow(row, stepsBySeq.get(String(row.id)) ?? []);
      seq.active_count = activeBySeq.get(seq.id) ?? 0;
      return seq;
    }),
  };
}

export async function enrollSubscriberInSequence(
  supabase: SupabaseClient,
  input: {
    sequence: TelegramSequenceRecord;
    subscriber: { id: string; chat_id: string; status: string };
    crmDealId?: string | null;
  },
): Promise<{ enrolled: boolean; enrollmentId: string | null; immediate: boolean }> {
  try {
    if (input.subscriber.status !== "active") {
      return { enrolled: false, enrollmentId: null, immediate: false };
    }
    const firstStep = input.sequence.steps[0];
    if (!firstStep) {
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    const { data: existingRows, error: checkError } = await supabase
      .from("tg_sequence_enrollments")
      .select("status")
      .eq("sequence_id", input.sequence.id)
      .eq("subscriber_id", input.subscriber.id);
    if (checkError) {
      if (isMissingTelegramSequenceTableError(checkError)) {
        return { enrolled: false, enrollmentId: null, immediate: false };
      }
      console.warn("[tg-sequences] check enrollment error:", checkError.message);
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    const existingStatuses = (existingRows ?? []).map((r) => String(r.status) as TelegramSequenceEnrollmentStatus);
    if (!canEnrollSubscriber(input.sequence.allow_reentry, existingStatuses)) {
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    const now = new Date();
    const nextSendAt = computeNextSendAt(
      now,
      firstStep.delay_value,
      firstStep.delay_unit,
      input.sequence.send_window,
    );
    const immediate = firstStep.delay_value === 0 && nextSendAt.getTime() <= now.getTime() + 5_000;

    const { data: inserted, error: insertError } = await supabase
      .from("tg_sequence_enrollments")
      .insert({
        user_id: input.sequence.user_id,
        sequence_id: input.sequence.id,
        subscriber_id: input.subscriber.id,
        agent_id: input.sequence.agent_id,
        chat_id: input.subscriber.chat_id,
        crm_deal_id: input.crmDealId ?? null,
        status: "active",
        current_step_position: firstStep.position,
        next_send_at: nextSendAt.toISOString(),
        enrolled_at: now.toISOString(),
      })
      .select("id")
      .single();

    if (insertError || !inserted) {
      console.warn("[tg-sequences] enroll insert error:", insertError?.message);
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    // Best-effort increment of enrolled_count
    const { data: fresh } = await supabase
      .from("tg_sequences")
      .select("enrolled_count")
      .eq("id", input.sequence.id)
      .maybeSingle();
    if (fresh) {
      await supabase
        .from("tg_sequences")
        .update({ enrolled_count: Number(fresh.enrolled_count ?? 0) + 1 })
        .eq("id", input.sequence.id);
    }

    return {
      enrolled: true,
      enrollmentId: String(inserted.id),
      immediate,
    };
  } catch (error) {
    if (!isMissingTelegramSequenceTableError(error)) {
      console.warn("[tg-sequences] enrollSubscriberInSequence failed:", error instanceof Error ? error.message : error);
    }
    return { enrolled: false, enrollmentId: null, immediate: false };
  }
}

export async function triggerTelegramSequencesForEvent(
  supabase: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    subscriberId: string;
    event: TelegramSequenceTriggerEvent;
    crmDealId?: string | null;
  },
): Promise<{ enrolledIds: string[]; immediateIds: string[] }> {
  const enrolledIds: string[] = [];
  const immediateIds: string[] = [];

  try {
    const { data: seqRows, error } = await supabase
      .from("tg_sequences")
      .select("*")
      .eq("user_id", input.userId)
      .eq("agent_id", input.agentId)
      .eq("status", "active")
      .eq("trigger_type", input.event.type);

    if (error) {
      if (!isMissingTelegramSequenceTableError(error)) {
        console.warn("[tg-sequences] trigger query error:", error.message);
      }
      return { enrolledIds, immediateIds };
    }
    if (!seqRows || seqRows.length === 0) return { enrolledIds, immediateIds };

    const matchingSeqs = seqRows
      .map((row) => mapSequenceRow(row as Record<string, unknown>, []))
      .filter((seq) => matchesSequenceTrigger(seq, input.event));

    if (matchingSeqs.length === 0) return { enrolledIds, immediateIds };

    const { data: sub } = await supabase
      .from("tg_subscribers")
      .select("id, chat_id, status")
      .eq("id", input.subscriberId)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (!sub || sub.status !== "active") return { enrolledIds, immediateIds };

    for (const seqMeta of matchingSeqs) {
      const fullSeq = await loadSequenceWithSteps(supabase, seqMeta.id, input.userId);
      if (!fullSeq || fullSeq.status !== "active" || fullSeq.steps.length === 0) continue;

      const res = await enrollSubscriberInSequence(supabase, {
        sequence: fullSeq,
        subscriber: {
          id: String(sub.id),
          chat_id: String(sub.chat_id),
          status: String(sub.status),
        },
        crmDealId: input.crmDealId ?? null,
      });
      if (res.enrolled && res.enrollmentId) {
        enrolledIds.push(res.enrollmentId);
        if (res.immediate) immediateIds.push(res.enrollmentId);
      }
    }
  } catch (error) {
    if (!isMissingTelegramSequenceTableError(error)) {
      console.warn("[tg-sequences] triggerTelegramSequencesForEvent:", error instanceof Error ? error.message : error);
    }
  }

  return { enrolledIds, immediateIds };
}

export async function stopActiveEnrollmentsForReply(
  supabase: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    subscriberId: string;
  },
): Promise<number> {
  try {
    const { data: activeRows, error } = await supabase
      .from("tg_sequence_enrollments")
      .select("id, sequence_id")
      .eq("user_id", input.userId)
      .eq("agent_id", input.agentId)
      .eq("subscriber_id", input.subscriberId)
      .eq("status", "active");

    if (error) {
      if (!isMissingTelegramSequenceTableError(error)) {
        console.warn("[tg-sequences] stopActiveEnrollmentsForReply lookup:", error.message);
      }
      return 0;
    }
    if (!activeRows || activeRows.length === 0) return 0;

    const seqIds = [...new Set(activeRows.map((r) => String(r.sequence_id)))];
    const { data: seqRows } = await supabase
      .from("tg_sequences")
      .select("id, stop_config, stopped_count")
      .in("id", seqIds);

    const stopSeqMap = new Map<string, { stopOnReply: boolean; stoppedCount: number }>();
    for (const s of seqRows ?? []) {
      const seq = mapSequenceRow(
        {
          ...s,
          user_id: input.userId,
          agent_id: input.agentId,
          name: "",
          status: "active",
          trigger_type: "manual",
        },
        [],
      );
      stopSeqMap.set(String(s.id), {
        stopOnReply: seq.stop_config.stopOnReply,
        stoppedCount: Number(s.stopped_count ?? 0),
      });
    }

    const nowIso = new Date().toISOString();
    let stopped = 0;
    const incrementBySeq = new Map<string, number>();

    for (const enr of activeRows) {
      const seqId = String(enr.sequence_id);
      const info = stopSeqMap.get(seqId);
      if (!info?.stopOnReply) continue;

      const { data: updated } = await supabase
        .from("tg_sequence_enrollments")
        .update({
          status: "stopped",
          stop_reason: "replied",
          stopped_at: nowIso,
          next_send_at: null,
          claimed_at: null,
        })
        .eq("id", enr.id)
        .eq("status", "active")
        .select("id");

      if (updated && updated.length > 0) {
        stopped += 1;
        incrementBySeq.set(seqId, (incrementBySeq.get(seqId) ?? 0) + 1);
      }
    }

    for (const [seqId, inc] of incrementBySeq.entries()) {
      const prev = stopSeqMap.get(seqId)?.stoppedCount ?? 0;
      await supabase
        .from("tg_sequences")
        .update({ stopped_count: prev + inc })
        .eq("id", seqId);
    }

    return stopped;
  } catch (error) {
    if (!isMissingTelegramSequenceTableError(error)) {
      console.warn("[tg-sequences] stopActiveEnrollmentsForReply:", error instanceof Error ? error.message : error);
    }
    return 0;
  }
}

export async function handleCrmStageChangeForTelegramSequences(input: {
  userId: string;
  dealId: string;
  pipelineId: string;
  stageId: string;
  stageType?: string | null;
  contactId?: string | null;
}): Promise<void> {
  try {
    const supabase = createSupabaseAdminClient();

    // Quick probe so accounts without the migration bail out silently.
    const { data: probe, error: probeError } = await supabase
      .from("tg_sequences")
      .select("id")
      .eq("user_id", input.userId)
      .limit(1);
    if (probeError) return;
    if (!probe || probe.length === 0) return;

    // Resolve linked Telegram subscribers from contactId, telegram_handle, or deal conversation.
    const subscriberMap = new Map<string, { id: string; agent_id: string; chat_id: string; status: string }>();

    if (input.contactId) {
      const { data: byContact } = await supabase
        .from("tg_subscribers")
        .select("id, agent_id, chat_id, status")
        .eq("user_id", input.userId)
        .eq("crm_contact_id", input.contactId);
      for (const s of byContact ?? []) {
        subscriberMap.set(String(s.id), {
          id: String(s.id),
          agent_id: String(s.agent_id),
          chat_id: String(s.chat_id),
          status: String(s.status),
        });
      }

      const { data: contactRow } = await supabase
        .from("crm_contacts")
        .select("telegram_handle")
        .eq("id", input.contactId)
        .eq("user_id", input.userId)
        .maybeSingle();
      const handle =
        typeof contactRow?.telegram_handle === "string"
          ? contactRow.telegram_handle.trim().replace(/^@/, "")
          : "";
      if (handle) {
        const { data: byHandle } = await supabase
          .from("tg_subscribers")
          .select("id, agent_id, chat_id, status")
          .eq("user_id", input.userId)
          .ilike("username", handle);
        for (const s of byHandle ?? []) {
          subscriberMap.set(String(s.id), {
            id: String(s.id),
            agent_id: String(s.agent_id),
            chat_id: String(s.chat_id),
            status: String(s.status),
          });
        }
      }
    }

    const { data: dealRow } = await supabase
      .from("crm_deals")
      .select("conversation_id")
      .eq("id", input.dealId)
      .eq("user_id", input.userId)
      .maybeSingle();
    const convId = typeof dealRow?.conversation_id === "string" ? dealRow.conversation_id : null;
    if (convId) {
      const { data: convRow } = await supabase
        .from("conversations")
        .select("agent_id, external_chat_id")
        .eq("id", convId)
        .eq("user_id", input.userId)
        .maybeSingle();
      const chatId = typeof convRow?.external_chat_id === "string" ? convRow.external_chat_id.trim() : "";
      if (chatId) {
        const { data: byChat } = await supabase
          .from("tg_subscribers")
          .select("id, agent_id, chat_id, status")
          .eq("user_id", input.userId)
          .eq("chat_id", chatId);
        for (const s of byChat ?? []) {
          subscriberMap.set(String(s.id), {
            id: String(s.id),
            agent_id: String(s.agent_id),
            chat_id: String(s.chat_id),
            status: String(s.status),
          });
        }
      }
    }

    let resolvedStageType = input.stageType ?? null;
    if (!resolvedStageType) {
      const { data: stRow } = await supabase
        .from("crm_stages")
        .select("stage_type")
        .eq("id", input.stageId)
        .eq("user_id", input.userId)
        .maybeSingle();
      resolvedStageType = typeof stRow?.stage_type === "string" ? stRow.stage_type : null;
    }

    // 1. Stop active enrollments linked to this deal or any resolved subscriber
    const subIds = [...subscriberMap.keys()];
    const activeEnrollmentsMap = new Map<string, { id: string; sequence_id: string }>();

    const { data: byDeal } = await supabase
      .from("tg_sequence_enrollments")
      .select("id, sequence_id")
      .eq("user_id", input.userId)
      .eq("crm_deal_id", input.dealId)
      .eq("status", "active");
    for (const r of byDeal ?? []) {
      activeEnrollmentsMap.set(String(r.id), { id: String(r.id), sequence_id: String(r.sequence_id) });
    }

    if (subIds.length > 0) {
      const { data: bySub } = await supabase
        .from("tg_sequence_enrollments")
        .select("id, sequence_id")
        .eq("user_id", input.userId)
        .in("subscriber_id", subIds)
        .eq("status", "active");
      for (const r of bySub ?? []) {
        activeEnrollmentsMap.set(String(r.id), { id: String(r.id), sequence_id: String(r.sequence_id) });
      }
    }

    if (activeEnrollmentsMap.size > 0) {
      const seqIds = [...new Set([...activeEnrollmentsMap.values()].map((e) => e.sequence_id))];
      const { data: seqRows } = await supabase
        .from("tg_sequences")
        .select("id, stop_config, stopped_count")
        .in("id", seqIds);

      const nowIso = new Date().toISOString();
      const seqInfo = new Map<string, { shouldStop: boolean; stoppedCount: number }>();
      for (const s of seqRows ?? []) {
        const mapped = mapSequenceRow(
          { ...s, user_id: input.userId, agent_id: "", name: "", status: "active", trigger_type: "manual" },
          [],
        );
        seqInfo.set(String(s.id), {
          shouldStop: shouldStopEnrollmentOnCrmStage(mapped.stop_config, {
            stageId: input.stageId,
            stageType: resolvedStageType,
          }),
          stoppedCount: Number(s.stopped_count ?? 0),
        });
      }

      const incMap = new Map<string, number>();
      for (const enr of activeEnrollmentsMap.values()) {
        if (!seqInfo.get(enr.sequence_id)?.shouldStop) continue;
        const { data: updated } = await supabase
          .from("tg_sequence_enrollments")
          .update({
            status: "stopped",
            stop_reason: "crm_stage",
            stopped_at: nowIso,
            next_send_at: null,
            claimed_at: null,
          })
          .eq("id", enr.id)
          .eq("status", "active")
          .select("id");
        if (updated && updated.length > 0) {
          incMap.set(enr.sequence_id, (incMap.get(enr.sequence_id) ?? 0) + 1);
        }
      }
      for (const [seqId, inc] of incMap.entries()) {
        await supabase
          .from("tg_sequences")
          .update({ stopped_count: (seqInfo.get(seqId)?.stoppedCount ?? 0) + inc })
          .eq("id", seqId);
      }
    }

    // 2. Enroll resolved active subscribers into matching crm_stage_changed sequences
    const immediateIds: string[] = [];
    for (const sub of subscriberMap.values()) {
      if (sub.status !== "active") continue;
      const res = await triggerTelegramSequencesForEvent(supabase, {
        userId: input.userId,
        agentId: sub.agent_id,
        subscriberId: sub.id,
        crmDealId: input.dealId,
        event: {
          type: "crm_stage_changed",
          pipelineId: input.pipelineId,
          stageId: input.stageId,
          stageType: resolvedStageType,
        },
      });
      immediateIds.push(...res.immediateIds);
    }

    if (immediateIds.length > 0) {
      const { runTelegramSequenceTick } = await import("@/lib/leads/telegram-sequence-worker");
      for (const enrollmentId of immediateIds) {
        void runTelegramSequenceTick({ enrollmentId });
      }
    }
  } catch (error) {
    if (!isMissingTelegramSequenceTableError(error)) {
      console.warn("[tg-sequences] handleCrmStageChange:", error instanceof Error ? error.message : error);
    }
  }
}
