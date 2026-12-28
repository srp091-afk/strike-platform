/** Pure, browser-safe helpers for Email drip sequences (auto-funnels). */

import {
  normalizeEmailDesignConfig,
  validateEmailBroadcastContent,
  type EmailContactStatus,
  type EmailDesignConfig,
  type EmailTemplateMode,
} from "@/lib/leads/email-marketing";
import {
  DEFAULT_SEQUENCE_SEND_WINDOW,
  SEQUENCE_TIMEZONES,
  computeNextSendAt,
  isValidIanaTimeZone,
  normalizeSequenceSendWindow,
  type SequenceDelayUnit,
  type SequenceSendWindow,
} from "@/lib/leads/sequence-schedule";

export {
  DEFAULT_SEQUENCE_SEND_WINDOW,
  SEQUENCE_TIMEZONES,
  computeNextSendAt,
  isValidIanaTimeZone,
  normalizeSequenceSendWindow,
  type SequenceDelayUnit,
  type SequenceSendWindow,
};

export type EmailSequenceStatus = "draft" | "active" | "paused" | "archived";
export type EmailSequenceTriggerType =
  | "site_form"
  | "crm_stage_changed"
  | "tag_added"
  | "new_contact"
  | "manual";
export type EmailSequenceEnrollmentStatus = "active" | "completed" | "stopped" | "paused" | "failed";
export type EmailSequenceStopReason =
  | "unsubscribed"
  | "bounced"
  | "complained"
  | "crm_stage"
  | "manual"
  | "no_steps"
  | "sender_missing";

export type EmailSequenceTriggerConfig = {
  landingId?: string | null;
  pipelineId?: string | null;
  stageId?: string | null;
  tag?: string | null;
};

export type EmailSequenceStopConfig = {
  stopOnCrmWonLost: boolean;
  stopOnCrmStageIds: string[];
};

export type EmailSequenceStepRecord = {
  id: string;
  sequence_id: string;
  position: number;
  delay_value: number;
  delay_unit: SequenceDelayUnit;
  subject: string;
  preheader: string;
  template_mode: EmailTemplateMode;
  body_text: string;
  design_config: EmailDesignConfig;
  sent_count: number;
  delivered_count: number;
  opened_count: number;
  clicked_count: number;
  bounced_count: number;
  failed_count: number;
  waiting_count?: number;
  created_at?: string;
  updated_at?: string;
};

export type EmailSequenceRecord = {
  id: string;
  user_id: string;
  sender_id: string | null;
  name: string;
  status: EmailSequenceStatus;
  trigger_type: EmailSequenceTriggerType;
  trigger_config: EmailSequenceTriggerConfig;
  stop_config: EmailSequenceStopConfig;
  send_window: SequenceSendWindow;
  allow_reentry: boolean;
  enrolled_count: number;
  completed_count: number;
  stopped_count: number;
  active_count?: number;
  steps: EmailSequenceStepRecord[];
  created_at: string;
  updated_at: string;
};

export type EmailSequenceEnrollmentRecord = {
  id: string;
  user_id: string;
  sequence_id: string;
  contact_id: string;
  email_normalized: string;
  crm_deal_id: string | null;
  landing_id: string | null;
  context_variables: Record<string, unknown>;
  status: EmailSequenceEnrollmentStatus;
  stop_reason: string | null;
  current_step_position: number;
  next_send_at: string | null;
  last_sent_at: string | null;
  enrolled_at: string;
  completed_at: string | null;
  stopped_at: string | null;
  contact?: {
    email: string;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
  } | null;
};

export type EmailSequenceTriggerEvent =
  | { type: "site_form"; landingId: string }
  | { type: "crm_stage_changed"; pipelineId: string; stageId: string; stageType?: string | null }
  | { type: "tag_added"; tag: string }
  | { type: "new_contact" };

export type EmailSequenceSiteOption = {
  id: string;
  title: string;
  slug: string | null;
  kind: string;
};

export type EmailSequenceCrmPipelineOption = {
  id: string;
  name: string;
  stages: Array<{ id: string; name: string; stageType: string }>;
};

export const DEFAULT_EMAIL_STOP_CONFIG: EmailSequenceStopConfig = {
  stopOnCrmWonLost: true,
  stopOnCrmStageIds: [],
};

export function isMissingEmailSequenceTableError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "";
  const message =
    typeof error === "string"
      ? error
      : typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";
  if (code === "42P01" || code === "PGRST205") {
    return /email_sequence/i.test(message) || code === "PGRST205";
  }
  return /email_sequence/i.test(message) && /(does not exist|schema cache|could not find)/i.test(message);
}

export function normalizeEmailSequenceTriggerConfig(raw: unknown): EmailSequenceTriggerConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: EmailSequenceTriggerConfig = {};
  if (typeof obj.landingId === "string" && obj.landingId.trim()) {
    out.landingId = obj.landingId.trim();
  }
  if (typeof obj.pipelineId === "string" && obj.pipelineId.trim()) {
    out.pipelineId = obj.pipelineId.trim();
  }
  if (typeof obj.stageId === "string" && obj.stageId.trim()) {
    out.stageId = obj.stageId.trim();
  }
  if (typeof obj.tag === "string" && obj.tag.trim()) {
    out.tag = obj.tag.trim().slice(0, 48);
  }
  return out;
}

export function normalizeEmailSequenceStopConfig(raw: unknown): EmailSequenceStopConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_EMAIL_STOP_CONFIG, stopOnCrmStageIds: [] };
  }
  const obj = raw as Record<string, unknown>;
  const stageIds = Array.isArray(obj.stopOnCrmStageIds)
    ? [
        ...new Set(
          obj.stopOnCrmStageIds
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .map((v) => v.trim()),
        ),
      ]
    : [];
  return {
    stopOnCrmWonLost: obj.stopOnCrmWonLost !== false,
    stopOnCrmStageIds: stageIds,
  };
}

export function mapEmailSequenceStepRow(row: Record<string, unknown>): EmailSequenceStepRecord {
  const delayUnit: SequenceDelayUnit =
    row.delay_unit === "minutes" || row.delay_unit === "hours" ? row.delay_unit : "days";
  const templateMode: EmailTemplateMode = row.template_mode === "branded" ? "branded" : "minimal";
  return {
    id: String(row.id),
    sequence_id: String(row.sequence_id),
    position: Math.max(0, Number(row.position ?? 0)),
    delay_value: Math.max(0, Math.floor(Number(row.delay_value ?? 0) || 0)),
    delay_unit: delayUnit,
    subject: typeof row.subject === "string" ? row.subject : "",
    preheader: typeof row.preheader === "string" ? row.preheader : "",
    template_mode: templateMode,
    body_text: typeof row.body_text === "string" ? row.body_text : "",
    design_config: normalizeEmailDesignConfig(row.design_config),
    sent_count: Number(row.sent_count ?? 0),
    delivered_count: Number(row.delivered_count ?? 0),
    opened_count: Number(row.opened_count ?? 0),
    clicked_count: Number(row.clicked_count ?? 0),
    bounced_count: Number(row.bounced_count ?? 0),
    failed_count: Number(row.failed_count ?? 0),
    created_at: typeof row.created_at === "string" ? row.created_at : undefined,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : undefined,
  };
}

export function mapEmailSequenceRow(
  row: Record<string, unknown>,
  steps: EmailSequenceStepRecord[] = [],
): EmailSequenceRecord {
  const status: EmailSequenceStatus =
    row.status === "active" || row.status === "paused" || row.status === "archived"
      ? row.status
      : "draft";
  const triggerType: EmailSequenceTriggerType =
    row.trigger_type === "crm_stage_changed" ||
    row.trigger_type === "tag_added" ||
    row.trigger_type === "new_contact" ||
    row.trigger_type === "manual"
      ? row.trigger_type
      : "site_form";
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    sender_id: typeof row.sender_id === "string" && row.sender_id.trim() ? row.sender_id : null,
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Новая цепочка",
    status,
    trigger_type: triggerType,
    trigger_config: normalizeEmailSequenceTriggerConfig(row.trigger_config),
    stop_config: normalizeEmailSequenceStopConfig(row.stop_config),
    send_window: normalizeSequenceSendWindow(row.send_window),
    allow_reentry: row.allow_reentry === true,
    enrolled_count: Number(row.enrolled_count ?? 0),
    completed_count: Number(row.completed_count ?? 0),
    stopped_count: Number(row.stopped_count ?? 0),
    steps: [...steps].sort((a, b) => a.position - b.position),
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

export function validateEmailSequenceSteps(
  steps: ReadonlyArray<{
    delay_value?: number;
    subject: string;
    body_text: string;
    template_mode: EmailTemplateMode;
    design_config?: EmailDesignConfig;
  }>,
  options?: { requireNonEmpty?: boolean },
): { ok: true } | { ok: false; error: string } {
  if (steps.length === 0) {
    if (options?.requireNonEmpty !== false) {
      return { ok: false, error: "Добавьте хотя бы один шаг в цепочку." };
    }
    return { ok: true };
  }
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (step.delay_value !== undefined && (!Number.isFinite(step.delay_value) || step.delay_value < 0)) {
      return { ok: false, error: `Шаг ${i + 1}: задержка не может быть отрицательной.` };
    }
    if (options?.requireNonEmpty === false && !step.subject.trim() && !step.body_text.trim()) {
      continue;
    }
    const check = validateEmailBroadcastContent({
      subject: step.subject,
      body_text: step.body_text,
      template_mode: step.template_mode,
      design_config: step.design_config,
    });
    if (!check.ok) {
      return { ok: false, error: `Шаг ${i + 1}: ${check.error}` };
    }
  }
  return { ok: true };
}

export function matchesEmailSequenceTrigger(
  sequence: Pick<EmailSequenceRecord, "status" | "trigger_type" | "trigger_config">,
  event: EmailSequenceTriggerEvent,
): boolean {
  if (sequence.status !== "active") return false;
  if (sequence.trigger_type !== event.type) return false;

  if (event.type === "site_form") {
    const configured = (sequence.trigger_config.landingId ?? "").trim();
    if (!configured) return true; // Any site/quiz of this workspace
    return configured === event.landingId.trim();
  }

  if (event.type === "crm_stage_changed") {
    const cfgPipeline = (sequence.trigger_config.pipelineId ?? "").trim();
    const cfgStage = (sequence.trigger_config.stageId ?? "").trim();
    if (!cfgStage) return false;
    if (cfgPipeline && cfgPipeline !== event.pipelineId) return false;
    return cfgStage === event.stageId;
  }

  if (event.type === "tag_added") {
    const configured = (sequence.trigger_config.tag ?? "").trim().toLowerCase();
    if (!configured) return false;
    return configured === event.tag.trim().toLowerCase();
  }

  if (event.type === "new_contact") {
    return true;
  }

  return false;
}

export function shouldStopEmailEnrollmentOnCrmStage(
  stopConfig: EmailSequenceStopConfig,
  event: { stageId: string; stageType?: string | null },
): boolean {
  if (stopConfig.stopOnCrmWonLost && (event.stageType === "won" || event.stageType === "lost")) {
    return true;
  }
  if (stopConfig.stopOnCrmStageIds.length > 0 && stopConfig.stopOnCrmStageIds.includes(event.stageId)) {
    return true;
  }
  return false;
}

export function canEnrollEmailContact(
  allowReentry: boolean,
  existingStatuses: readonly EmailSequenceEnrollmentStatus[],
): boolean {
  if (existingStatuses.length === 0) return true;
  if (!allowReentry) return false;
  return !existingStatuses.includes("active");
}

/** Prevents site form re-submission from reactivating unsubscribed, bounced, or complained contacts. */
export function shouldPreserveInactiveContactStatus(
  status: EmailContactStatus | string | null | undefined,
): boolean {
  return status === "unsubscribed" || status === "bounced" || status === "complained";
}
