import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { listPipelinesWithStagesCore } from "@/lib/crm/core";
import {
  isMissingEmailMarketingTableError,
  isValidEmail,
  normalizeEmail,
} from "@/lib/leads/email-marketing";
import {
  canEnrollEmailContact,
  computeNextSendAt,
  isMissingEmailSequenceTableError,
  mapEmailSequenceRow,
  mapEmailSequenceStepRow,
  matchesEmailSequenceTrigger,
  shouldPreserveInactiveContactStatus,
  shouldStopEmailEnrollmentOnCrmStage,
  type EmailSequenceCrmPipelineOption,
  type EmailSequenceEnrollmentStatus,
  type EmailSequenceRecord,
  type EmailSequenceSiteOption,
  type EmailSequenceStepRecord,
  type EmailSequenceStopReason,
  type EmailSequenceTriggerEvent,
} from "@/lib/leads/email-sequences";
import { runEmailSequenceTick } from "@/lib/leads/email-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function loadEmailSequenceWithSteps(
  supabase: SupabaseClient,
  sequenceId: string,
  userId?: string,
): Promise<EmailSequenceRecord | null> {
  let query = supabase.from("email_sequences").select("*").eq("id", sequenceId);
  if (userId) query = query.eq("user_id", userId);
  const { data: seqRow, error } = await query.maybeSingle();
  if (error) {
    if (isMissingEmailSequenceTableError(error)) return null;
    throw new Error(error.message);
  }
  if (!seqRow) return null;

  const { data: stepRows, error: stepError } = await supabase
    .from("email_sequence_steps")
    .select("*")
    .eq("sequence_id", sequenceId)
    .order("position", { ascending: true });
  if (stepError) {
    if (isMissingEmailSequenceTableError(stepError)) return null;
    throw new Error(stepError.message);
  }

  return mapEmailSequenceRow(
    seqRow as Record<string, unknown>,
    (stepRows ?? []).map((r) => mapEmailSequenceStepRow(r as Record<string, unknown>)),
  );
}

export async function getOwnedEmailSequence(
  userId: string,
  sequenceId: string,
): Promise<EmailSequenceRecord | null> {
  const supabase = createSupabaseAdminClient();
  return loadEmailSequenceWithSteps(supabase, sequenceId, userId);
}

export async function listOwnedEmailSites(userId: string): Promise<EmailSequenceSiteOption[]> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("landings")
    .select("id, title, slug, site_type")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return [];
  return (data ?? []).map((row) => ({
    id: String(row.id),
    title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : "Без названия",
    slug: typeof row.slug === "string" ? row.slug : null,
    kind: typeof row.site_type === "string" ? row.site_type : "quiz",
  }));
}

export async function listOwnedEmailSequencesWithStats(userId: string): Promise<{
  sequences: EmailSequenceRecord[];
  crmPipelines: EmailSequenceCrmPipelineOption[];
  sites: EmailSequenceSiteOption[];
  migrationPending: boolean;
}> {
  const supabase = createSupabaseAdminClient();

  const [crmPipelines, sites] = await Promise.all([
    listPipelinesWithStagesCore(supabase, userId)
      .then((pipes) =>
        pipes.map((p) => ({
          id: p.id,
          name: p.name,
          stages: p.stages.map((s) => ({ id: s.id, name: s.name, stageType: s.stageType })),
        })),
      )
      .catch(() => [] as EmailSequenceCrmPipelineOption[]),
    listOwnedEmailSites(userId),
  ]);

  const { data: seqRows, error } = await supabase
    .from("email_sequences")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingEmailSequenceTableError(error) || isMissingEmailMarketingTableError(error)) {
      return { sequences: [], crmPipelines, sites, migrationPending: true };
    }
    throw new Error(error.message);
  }

  const rows = (seqRows ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    return { sequences: [], crmPipelines, sites, migrationPending: false };
  }

  const seqIds = rows.map((r) => String(r.id));
  const [{ data: stepRows }, { data: activeEnrollments }] = await Promise.all([
    supabase
      .from("email_sequence_steps")
      .select("*")
      .in("sequence_id", seqIds)
      .order("position", { ascending: true }),
    supabase
      .from("email_sequence_enrollments")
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

  const stepsBySeq = new Map<string, EmailSequenceStepRecord[]>();
  for (const raw of stepRows ?? []) {
    const step = mapEmailSequenceStepRow(raw as Record<string, unknown>);
    step.waiting_count = waitingBySeqStep.get(`${step.sequence_id}:${step.position}`) ?? 0;
    const arr = stepsBySeq.get(step.sequence_id) ?? [];
    arr.push(step);
    stepsBySeq.set(step.sequence_id, arr);
  }

  return {
    migrationPending: false,
    crmPipelines,
    sites,
    sequences: rows.map((row) => {
      const seq = mapEmailSequenceRow(row, stepsBySeq.get(String(row.id)) ?? []);
      seq.active_count = activeBySeq.get(seq.id) ?? 0;
      return seq;
    }),
  };
}

export async function enrollContactInEmailSequence(
  supabase: SupabaseClient,
  input: {
    sequence: EmailSequenceRecord;
    contact: { id: string; email_normalized: string; status: string };
    crmDealId?: string | null;
    landingId?: string | null;
    contextVariables?: Record<string, unknown>;
  },
): Promise<{ enrolled: boolean; enrollmentId: string | null; immediate: boolean }> {
  try {
    if (input.contact.status !== "active") {
      return { enrolled: false, enrollmentId: null, immediate: false };
    }
    const firstStep = input.sequence.steps[0];
    if (!firstStep) {
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    const normEmail = normalizeEmail(input.contact.email_normalized);
    const [{ data: suppressed }, { data: existingRows, error: checkError }] = await Promise.all([
      supabase
        .from("email_suppressions")
        .select("id")
        .eq("user_id", input.sequence.user_id)
        .eq("email_normalized", normEmail)
        .maybeSingle(),
      supabase
        .from("email_sequence_enrollments")
        .select("status")
        .eq("sequence_id", input.sequence.id)
        .eq("contact_id", input.contact.id),
    ]);

    if (suppressed?.id) {
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    if (checkError) {
      if (isMissingEmailSequenceTableError(checkError)) {
        return { enrolled: false, enrollmentId: null, immediate: false };
      }
      console.warn("[email-sequences] check enrollment error:", checkError.message);
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    const existingStatuses = (existingRows ?? []).map((r) => String(r.status) as EmailSequenceEnrollmentStatus);
    if (!canEnrollEmailContact(input.sequence.allow_reentry, existingStatuses)) {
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
      .from("email_sequence_enrollments")
      .insert({
        user_id: input.sequence.user_id,
        sequence_id: input.sequence.id,
        contact_id: input.contact.id,
        email_normalized: normEmail,
        crm_deal_id: input.crmDealId ?? null,
        landing_id: input.landingId ?? null,
        context_variables: input.contextVariables ?? {},
        status: "active",
        current_step_position: firstStep.position,
        next_send_at: nextSendAt.toISOString(),
        enrolled_at: now.toISOString(),
      })
      .select("id")
      .single();

    if (insertError || !inserted) {
      console.warn("[email-sequences] enroll insert error:", insertError?.message);
      return { enrolled: false, enrollmentId: null, immediate: false };
    }

    const { data: fresh } = await supabase
      .from("email_sequences")
      .select("enrolled_count")
      .eq("id", input.sequence.id)
      .maybeSingle();
    if (fresh) {
      await supabase
        .from("email_sequences")
        .update({ enrolled_count: Number(fresh.enrolled_count ?? 0) + 1 })
        .eq("id", input.sequence.id);
    }

    return {
      enrolled: true,
      enrollmentId: String(inserted.id),
      immediate,
    };
  } catch (error) {
    if (!isMissingEmailSequenceTableError(error) && !isMissingEmailMarketingTableError(error)) {
      console.warn(
        "[email-sequences] enrollContactInEmailSequence failed:",
        error instanceof Error ? error.message : error,
      );
    }
    return { enrolled: false, enrollmentId: null, immediate: false };
  }
}

export async function stopActiveEmailEnrollmentsForEmail(
  supabase: SupabaseClient,
  input: {
    userId: string;
    emailNormalized: string;
    reason: EmailSequenceStopReason;
  },
): Promise<number> {
  try {
    const normEmail = normalizeEmail(input.emailNormalized);
    if (!normEmail) return 0;
    const nowIso = new Date().toISOString();

    const { data: stoppedRows, error } = await supabase
      .from("email_sequence_enrollments")
      .update({
        status: "stopped",
        stop_reason: input.reason,
        stopped_at: nowIso,
        next_send_at: null,
        claimed_at: null,
      })
      .eq("user_id", input.userId)
      .eq("email_normalized", normEmail)
      .eq("status", "active")
      .select("sequence_id");

    if (error) {
      if (!isMissingEmailSequenceTableError(error)) {
        console.warn("[email-sequences] stop enrollments error:", error.message);
      }
      return 0;
    }

    if (!stoppedRows || stoppedRows.length === 0) return 0;

    const deltaBySeq = new Map<string, number>();
    for (const row of stoppedRows) {
      const sid = String(row.sequence_id);
      deltaBySeq.set(sid, (deltaBySeq.get(sid) ?? 0) + 1);
    }

    await Promise.all(
      [...deltaBySeq.entries()].map(async ([seqId, delta]) => {
        const { data: seq } = await supabase
          .from("email_sequences")
          .select("stopped_count")
          .eq("id", seqId)
          .maybeSingle();
        if (seq) {
          await supabase
            .from("email_sequences")
            .update({ stopped_count: Number(seq.stopped_count ?? 0) + delta })
            .eq("id", seqId);
        }
      }),
    );

    return stoppedRows.length;
  } catch (error) {
    if (!isMissingEmailSequenceTableError(error)) {
      console.warn(
        "[email-sequences] stopActiveEmailEnrollmentsForEmail failed:",
        error instanceof Error ? error.message : error,
      );
    }
    return 0;
  }
}

export async function triggerEmailSequencesForEvent(
  supabase: SupabaseClient,
  input: {
    userId: string;
    contactId: string;
    event: EmailSequenceTriggerEvent;
    crmDealId?: string | null;
    landingId?: string | null;
    contextVariables?: Record<string, unknown>;
    extraSequenceIds?: string[];
  },
): Promise<{ enrolledIds: string[]; immediateIds: string[] }> {
  const enrolledIds: string[] = [];
  const immediateIds: string[] = [];

  try {
    const { data: seqRows, error } = await supabase
      .from("email_sequences")
      .select("*")
      .eq("user_id", input.userId)
      .eq("status", "active")
      .eq("trigger_type", input.event.type);

    if (error) {
      if (!isMissingEmailSequenceTableError(error)) {
        console.warn("[email-sequences] trigger query error:", error.message);
      }
      return { enrolledIds, immediateIds };
    }

    const matchedIds = new Set<string>();
    for (const row of seqRows ?? []) {
      const seq = mapEmailSequenceRow(row as Record<string, unknown>, []);
      if (matchesEmailSequenceTrigger(seq, input.event)) {
        matchedIds.add(seq.id);
      }
    }

    for (const extraId of input.extraSequenceIds ?? []) {
      if (extraId && extraId.trim()) matchedIds.add(extraId.trim());
    }

    if (matchedIds.size === 0) return { enrolledIds, immediateIds };

    const { data: contact } = await supabase
      .from("email_contacts")
      .select("id, email_normalized, status")
      .eq("id", input.contactId)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (!contact || contact.status !== "active") return { enrolledIds, immediateIds };

    for (const seqId of matchedIds) {
      const fullSeq = await loadEmailSequenceWithSteps(supabase, seqId, input.userId);
      if (!fullSeq || fullSeq.status !== "active" || fullSeq.steps.length === 0) continue;

      const res = await enrollContactInEmailSequence(supabase, {
        sequence: fullSeq,
        contact: {
          id: String(contact.id),
          email_normalized: String(contact.email_normalized),
          status: String(contact.status),
        },
        crmDealId: input.crmDealId ?? null,
        landingId: input.landingId ?? null,
        contextVariables: input.contextVariables,
      });
      if (res.enrolled && res.enrollmentId) {
        enrolledIds.push(res.enrollmentId);
        if (res.immediate) immediateIds.push(res.enrollmentId);
      }
    }

    return { enrolledIds, immediateIds };
  } catch (error) {
    if (!isMissingEmailSequenceTableError(error) && !isMissingEmailMarketingTableError(error)) {
      console.warn(
        "[email-sequences] triggerEmailSequencesForEvent failed:",
        error instanceof Error ? error.message : error,
      );
    }
    return { enrolledIds, immediateIds };
  }
}

function splitName(fullName?: string | null): { first_name: string | null; last_name: string | null } {
  const clean = String(fullName ?? "").trim();
  if (!clean) return { first_name: null, last_name: null };
  const parts = clean.split(/\s+/);
  return {
    first_name: parts[0] ? parts[0].slice(0, 120) : null,
    last_name: parts.length > 1 ? parts.slice(1).join(" ").slice(0, 120) : null,
  };
}

async function upsertEmailContactPreservingStatus(
  supabase: SupabaseClient,
  input: {
    userId: string;
    email: string;
    name?: string | null;
    source: "site_form" | "crm_sync";
    crmContactId?: string | null;
  },
): Promise<{ id: string; email_normalized: string; status: string } | null> {
  const norm = normalizeEmail(input.email);
  if (!isValidEmail(norm)) return null;
  const { first_name, last_name } = splitName(input.name);
  const nowIso = new Date().toISOString();

  const { data: existing, error: findErr } = await supabase
    .from("email_contacts")
    .select("id, email_normalized, status, first_name, last_name, crm_contact_id")
    .eq("user_id", input.userId)
    .eq("email_normalized", norm)
    .maybeSingle();

  if (findErr) {
    if (isMissingEmailMarketingTableError(findErr)) return null;
    throw new Error(findErr.message);
  }

  if (existing?.id) {
    const patch: Record<string, unknown> = { updated_at: nowIso };
    if (!existing.first_name && first_name) patch.first_name = first_name;
    if (!existing.last_name && last_name) patch.last_name = last_name;
    if (!existing.crm_contact_id && input.crmContactId) patch.crm_contact_id = input.crmContactId;
    if (Object.keys(patch).length > 1) {
      await supabase.from("email_contacts").update(patch).eq("id", existing.id);
    }
    // Never reactivate unsubscribed, bounced, or complained contacts
    if (shouldPreserveInactiveContactStatus(String(existing.status))) {
      return {
        id: String(existing.id),
        email_normalized: String(existing.email_normalized),
        status: String(existing.status),
      };
    }
    return {
      id: String(existing.id),
      email_normalized: String(existing.email_normalized),
      status: String(existing.status ?? "active"),
    };
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("email_contacts")
    .insert({
      user_id: input.userId,
      email: input.email.trim(),
      email_normalized: norm,
      first_name,
      last_name,
      status: "active",
      source: input.source,
      crm_contact_id: input.crmContactId ?? null,
      updated_at: nowIso,
    })
    .select("id, email_normalized, status")
    .single();

  if (insertErr) {
    if (isMissingEmailMarketingTableError(insertErr)) return null;
    // Handle concurrent insert race gracefully
    const { data: retry } = await supabase
      .from("email_contacts")
      .select("id, email_normalized, status")
      .eq("user_id", input.userId)
      .eq("email_normalized", norm)
      .maybeSingle();
    if (!retry?.id) return null;
    return {
      id: String(retry.id),
      email_normalized: String(retry.email_normalized),
      status: String(retry.status ?? "active"),
    };
  }

  return {
    id: String(inserted.id),
    email_normalized: String(inserted.email_normalized),
    status: String(inserted.status ?? "active"),
  };
}

export async function handleSiteFormSubmitForEmailSequences(input: {
  userId: string;
  landingId: string;
  siteTitle: string;
  email: string | null | undefined;
  name?: string | null;
  crmContactId?: string | null;
  crmDealId?: string | null;
  configuredSequenceId?: string | null;
}): Promise<void> {
  try {
    const rawEmail = String(input.email ?? "").trim();
    if (!isValidEmail(rawEmail)) return;

    const supabase = createSupabaseAdminClient();
    const contact = await upsertEmailContactPreservingStatus(supabase, {
      userId: input.userId,
      email: rawEmail,
      name: input.name,
      source: "site_form",
      crmContactId: input.crmContactId ?? null,
    });
    if (!contact || contact.status !== "active") return;

    const extraSequenceIds = input.configuredSequenceId ? [input.configuredSequenceId] : [];
    const res = await triggerEmailSequencesForEvent(supabase, {
      userId: input.userId,
      contactId: contact.id,
      event: { type: "site_form", landingId: input.landingId },
      crmDealId: input.crmDealId ?? null,
      landingId: input.landingId,
      contextVariables: { site_name: input.siteTitle },
      extraSequenceIds,
    });

    for (const enrollmentId of res.immediateIds) {
      await runEmailSequenceTick({ enrollmentId, maxDurationMs: 12_000 }).catch(() => {});
    }
  } catch (error) {
    if (!isMissingEmailSequenceTableError(error) && !isMissingEmailMarketingTableError(error)) {
      console.warn(
        "[email-sequences] site_form handler failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }
}

export async function handleCrmStageChangeForEmailSequences(input: {
  userId: string;
  dealId: string;
  pipelineId: string;
  stageId: string;
  contactId?: string | null;
}): Promise<void> {
  try {
    const supabase = createSupabaseAdminClient();

    const { data: stageRow } = await supabase
      .from("crm_stages")
      .select("stage_type")
      .eq("id", input.stageId)
      .maybeSingle();
    const stageType = typeof stageRow?.stage_type === "string" ? stageRow.stage_type : null;

    let resolvedContactId = input.contactId ?? null;
    if (!resolvedContactId) {
      const { data: deal } = await supabase
        .from("crm_deals")
        .select("contact_id")
        .eq("id", input.dealId)
        .eq("user_id", input.userId)
        .maybeSingle();
      resolvedContactId = typeof deal?.contact_id === "string" ? deal.contact_id : null;
    }

    let contactEmail: string | null = null;
    let contactName: string | null = null;
    if (resolvedContactId) {
      const { data: crmContact } = await supabase
        .from("crm_contacts")
        .select("name, email, email_normalized")
        .eq("id", resolvedContactId)
        .eq("user_id", input.userId)
        .maybeSingle();
      if (crmContact) {
        const candidate = String(crmContact.email_normalized ?? crmContact.email ?? "").trim();
        if (isValidEmail(candidate)) contactEmail = candidate;
        contactName = typeof crmContact.name === "string" ? crmContact.name : null;
      }
    }

    const normEmail = contactEmail ? normalizeEmail(contactEmail) : null;

    // 1. Stop active enrollments matching this deal or contact email
    const [{ data: byDeal, error: dealEnrErr }, { data: byEmail }] = await Promise.all([
      supabase
        .from("email_sequence_enrollments")
        .select("id, sequence_id")
        .eq("user_id", input.userId)
        .eq("status", "active")
        .eq("crm_deal_id", input.dealId),
      normEmail
        ? supabase
            .from("email_sequence_enrollments")
            .select("id, sequence_id")
            .eq("user_id", input.userId)
            .eq("status", "active")
            .eq("email_normalized", normEmail)
        : Promise.resolve({ data: [] as Array<{ id: string; sequence_id: string }> }),
    ]);

    if (dealEnrErr && isMissingEmailSequenceTableError(dealEnrErr)) return;

    const activeMap = new Map<string, string>();
    for (const r of [...(byDeal ?? []), ...(byEmail ?? [])]) {
      activeMap.set(String(r.id), String(r.sequence_id));
    }

    if (activeMap.size > 0) {
      const seqIds = [...new Set(activeMap.values())];
      const { data: seqs } = await supabase
        .from("email_sequences")
        .select("id, stop_config, stopped_count")
        .in("id", seqIds);

      const seqMap = new Map((seqs ?? []).map((s) => [String(s.id), s]));
      const nowIso = new Date().toISOString();
      const stoppedDeltaBySeq = new Map<string, number>();

      for (const [enrId, seqId] of activeMap.entries()) {
        const seqRow = seqMap.get(seqId);
        if (!seqRow) continue;
        const parsed = mapEmailSequenceRow(
          { ...seqRow, user_id: input.userId, name: "", status: "active", trigger_type: "manual" },
          [],
        );
        if (!shouldStopEmailEnrollmentOnCrmStage(parsed.stop_config, { stageId: input.stageId, stageType })) {
          continue;
        }
        await supabase
          .from("email_sequence_enrollments")
          .update({
            status: "stopped",
            stop_reason: "crm_stage",
            stopped_at: nowIso,
            next_send_at: null,
            claimed_at: null,
          })
          .eq("id", enrId)
          .eq("status", "active");
        stoppedDeltaBySeq.set(seqId, (stoppedDeltaBySeq.get(seqId) ?? 0) + 1);
      }

      for (const [seqId, delta] of stoppedDeltaBySeq.entries()) {
        const seqRow = seqMap.get(seqId);
        if (seqRow) {
          await supabase
            .from("email_sequences")
            .update({ stopped_count: Number(seqRow.stopped_count ?? 0) + delta })
            .eq("id", seqId);
        }
      }
    }

    // 2. Trigger matching crm_stage_changed sequences if contact has a valid email
    if (!contactEmail) return;

    const { data: triggerSeqs, error: trigErr } = await supabase
      .from("email_sequences")
      .select("*")
      .eq("user_id", input.userId)
      .eq("status", "active")
      .eq("trigger_type", "crm_stage_changed");

    if (trigErr || !triggerSeqs || triggerSeqs.length === 0) return;

    const matches = triggerSeqs
      .map((row) => mapEmailSequenceRow(row as Record<string, unknown>, []))
      .filter((seq) =>
        matchesEmailSequenceTrigger(seq, {
          type: "crm_stage_changed",
          pipelineId: input.pipelineId,
          stageId: input.stageId,
          stageType,
        }),
      );

    if (matches.length === 0) return;

    const emailContact = await upsertEmailContactPreservingStatus(supabase, {
      userId: input.userId,
      email: contactEmail,
      name: contactName,
      source: "crm_sync",
      crmContactId: resolvedContactId,
    });
    if (!emailContact || emailContact.status !== "active") return;

    const immediateIds: string[] = [];
    for (const seqMeta of matches) {
      const fullSeq = await loadEmailSequenceWithSteps(supabase, seqMeta.id, input.userId);
      if (!fullSeq || fullSeq.status !== "active" || fullSeq.steps.length === 0) continue;
      const res = await enrollContactInEmailSequence(supabase, {
        sequence: fullSeq,
        contact: emailContact,
        crmDealId: input.dealId,
      });
      if (res.enrolled && res.enrollmentId && res.immediate) {
        immediateIds.push(res.enrollmentId);
      }
    }

    for (const enrollmentId of immediateIds) {
      await runEmailSequenceTick({ enrollmentId, maxDurationMs: 12_000 }).catch(() => {});
    }
  } catch (error) {
    if (!isMissingEmailSequenceTableError(error) && !isMissingEmailMarketingTableError(error)) {
      console.warn(
        "[email-sequences] crm stage handler failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }
}
