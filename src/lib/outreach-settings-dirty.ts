import {
  MAX_EXACT_TEXT_LENGTH,
  getEditableExactTextVariants,
  normalizeExactTextVariants,
} from "@/lib/outreach/exact-text-variants";
import type {
  OutreachCampaign,
  OutreachChannel,
  OutreachDelayMode,
  OutreachMessageType,
  OutreachStatus,
} from "@/lib/outreach-types";

/**
 * Editable snapshot of Blocks 1–5 of an outreach campaign.
 * Intentionally excludes Block 6 (`google_sheets_config`), which has its own independent save button.
 */
export type OutreachSettingsSnapshot = {
  name: string;
  contact_column: string;
  website_column: string;
  name_column: string;
  social_column: string;
  agent_id: string;
  channel_type: OutreachChannel | null;
  force_activate_agent: boolean;
  message_type: OutreachMessageType;
  outreach_prompt: string;
  fixed_message: string;
  exact_text_variants: string[];
  fallback_message: string;
  language: string;
  delay_mode: OutreachDelayMode;
  min_delay_minutes: string;
  max_delay_minutes: string;
  fixed_delay_minutes: string;
  daily_limit: string;
  webhook_url: string;
  work_time_start: string;
  work_time_end: string;
  timezone: string;
};

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function getOutreachSettingsSnapshot(
  campaign: OutreachCampaign,
  effectiveTimeZone?: string,
): OutreachSettingsSnapshot {
  const editableVariants = getEditableExactTextVariants(
    campaign.exact_text_variants,
    campaign.fixed_message,
  );
  const normalizedVariants = normalizeExactTextVariants(
    campaign.exact_text_variants,
    campaign.fixed_message,
  );

  return {
    name: campaign.name,
    contact_column: campaign.contact_column ?? "",
    website_column: campaign.website_column ?? "",
    name_column: campaign.name_column ?? "",
    social_column: campaign.social_column ?? "",
    agent_id: campaign.agent_id ?? "",
    channel_type: campaign.channel_type,
    force_activate_agent: campaign.force_activate_agent === true,
    message_type: campaign.message_type,
    outreach_prompt: campaign.outreach_prompt,
    fixed_message: normalizedVariants[0] ?? campaign.fixed_message,
    exact_text_variants: editableVariants,
    fallback_message: campaign.fallback_message,
    language: campaign.language,
    delay_mode: campaign.delay_mode,
    min_delay_minutes: String(campaign.min_delay_minutes),
    max_delay_minutes: String(campaign.max_delay_minutes),
    fixed_delay_minutes: String(campaign.fixed_delay_minutes),
    daily_limit: String(campaign.daily_limit),
    webhook_url: campaign.webhook_url ?? "",
    work_time_start: campaign.work_time_start || "09:00",
    work_time_end: campaign.work_time_end || "18:00",
    timezone: effectiveTimeZone?.trim() || campaign.timezone || "UTC",
  };
}

export function isOutreachSettingsDirty(
  current: OutreachSettingsSnapshot,
  saved: OutreachSettingsSnapshot,
): boolean {
  return (
    current.name !== saved.name ||
    current.contact_column !== saved.contact_column ||
    current.website_column !== saved.website_column ||
    current.name_column !== saved.name_column ||
    current.social_column !== saved.social_column ||
    current.agent_id !== saved.agent_id ||
    current.channel_type !== saved.channel_type ||
    current.force_activate_agent !== saved.force_activate_agent ||
    current.message_type !== saved.message_type ||
    current.outreach_prompt !== saved.outreach_prompt ||
    current.fixed_message !== saved.fixed_message ||
    !stringArraysEqual(current.exact_text_variants, saved.exact_text_variants) ||
    current.fallback_message !== saved.fallback_message ||
    current.language !== saved.language ||
    current.delay_mode !== saved.delay_mode ||
    current.min_delay_minutes.trim() !== saved.min_delay_minutes.trim() ||
    current.max_delay_minutes.trim() !== saved.max_delay_minutes.trim() ||
    current.fixed_delay_minutes.trim() !== saved.fixed_delay_minutes.trim() ||
    current.daily_limit.trim() !== saved.daily_limit.trim() ||
    current.webhook_url.trim() !== saved.webhook_url.trim() ||
    current.work_time_start !== saved.work_time_start ||
    current.work_time_end !== saved.work_time_end ||
    current.timezone !== saved.timezone
  );
}

/** Converts the snapshot into the payload for `saveCampaignSettings` (excluding Google Sheets config). */
export function toCampaignSettingsPayload(snapshot: OutreachSettingsSnapshot) {
  const cleanedVariants = normalizeExactTextVariants(snapshot.exact_text_variants).map((item) =>
    item.slice(0, MAX_EXACT_TEXT_LENGTH),
  );
  return {
    name: snapshot.name,
    agent_id: snapshot.agent_id || null,
    channel_type: snapshot.channel_type,
    outreach_prompt: snapshot.outreach_prompt,
    min_delay_minutes: Number(snapshot.min_delay_minutes),
    max_delay_minutes: Number(snapshot.max_delay_minutes),
    daily_limit: Number(snapshot.daily_limit),
    contact_column: snapshot.contact_column || null,
    website_column: snapshot.website_column || null,
    name_column: snapshot.name_column || null,
    social_column: snapshot.social_column || null,
    message_type: snapshot.message_type,
    fixed_message: cleanedVariants[0] ?? "",
    exact_text_variants: cleanedVariants,
    fallback_message: snapshot.fallback_message,
    language: snapshot.language,
    delay_mode: snapshot.delay_mode,
    fixed_delay_minutes: Number(snapshot.fixed_delay_minutes),
    webhook_url: snapshot.webhook_url || null,
    work_time_start: snapshot.work_time_start,
    work_time_end: snapshot.work_time_end,
    timezone: snapshot.timezone,
    force_activate_agent: snapshot.force_activate_agent,
  };
}

/** Applies a saved snapshot optimistically onto the campaign object so header title and badges update synchronously. */
export function applySavedSnapshotToCampaign(
  campaign: OutreachCampaign,
  snapshot: OutreachSettingsSnapshot,
): OutreachCampaign {
  const min = Math.max(0, Math.min(1440, Math.round(Number(snapshot.min_delay_minutes) || 0)));
  const max = Math.max(min, Math.min(1440, Math.round(Number(snapshot.max_delay_minutes) || 0)));
  const fixedDelay = Math.max(0, Math.min(1440, Math.round(Number(snapshot.fixed_delay_minutes) || 0)));
  const daily = Math.max(1, Math.min(5000, Math.round(Number(snapshot.daily_limit) || 1)));

  const cleanedVariants = normalizeExactTextVariants(snapshot.exact_text_variants).map((item) =>
    item.slice(0, MAX_EXACT_TEXT_LENGTH),
  );

  return {
    ...campaign,
    name: snapshot.name.trim().slice(0, 120) || "Новая кампания",
    contact_column: snapshot.contact_column || null,
    website_column: snapshot.website_column || null,
    name_column: snapshot.name_column || null,
    social_column: snapshot.social_column || null,
    agent_id: snapshot.agent_id || null,
    channel_type: snapshot.agent_id ? snapshot.channel_type : null,
    force_activate_agent: snapshot.force_activate_agent === true,
    message_type: snapshot.message_type,
    outreach_prompt: snapshot.outreach_prompt,
    fixed_message: cleanedVariants[0] ?? "",
    exact_text_variants: cleanedVariants,
    fallback_message: snapshot.fallback_message,
    language: snapshot.language,
    delay_mode: snapshot.delay_mode,
    min_delay_minutes: min,
    max_delay_minutes: max,
    fixed_delay_minutes: fixedDelay,
    daily_limit: daily,
    webhook_url: snapshot.webhook_url.trim() || null,
    work_time_start: snapshot.work_time_start,
    work_time_end: snapshot.work_time_end,
    timezone: snapshot.timezone,
    timezone_is_default: false,
  };
}

/** Shared server-side rule: `force_activate_agent` cannot be changed while a campaign is active. */
export function validateForceActivateCampaignEdit(
  status: OutreachStatus,
): { ok: true } | { ok: false; error: string; status: 409 } {
  if (status === "active") {
    return {
      ok: false,
      error: "Поставьте кампанию на паузу, чтобы изменить настройки.",
      status: 409,
    };
  }
  return { ok: true };
}
