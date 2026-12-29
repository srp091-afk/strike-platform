import { isBotPauseActive } from "@/lib/agent-models";
import { normalizeExactTextVariants } from "@/lib/outreach/exact-text-variants";
import type { OutreachCampaign, OutreachChannel } from "@/lib/outreach-types";

export type ConversationPauseSnapshot = {
  is_bot_active?: boolean | null;
  bot_paused_until?: string | null;
  bot_paused_reason?: string | null;
  bot_resumed_at?: string | null;
};

export type OutreachReactivationPatch = {
  is_bot_active: true;
  bot_paused_until: null;
  bot_paused_reason: null;
  bot_resumed_at: string;
};

export type OutreachReactivationDecision =
  | { shouldReactivate: false; wasPaused: boolean; patch: null }
  | { shouldReactivate: true; wasPaused: true; patch: OutreachReactivationPatch };

function toMillis(value: Date | string | number | undefined): number {
  if (value === undefined) return Date.now();
  if (typeof value === "number") return Number.isFinite(value) ? value : Date.now();
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : Date.now();
}

export function isConversationPausedForOutreach(
  snapshot: ConversationPauseSnapshot,
  now = Date.now(),
): boolean {
  return (
    snapshot.is_bot_active === false ||
    isBotPauseActive(snapshot.bot_paused_until, now) ||
    Boolean(snapshot.bot_paused_reason)
  );
}

/**
 * Pure decision helper: computes whether an existing conversation should be reactivated
 * when an outreach message is sent. Does not prevent future handoff / auto-pause rules.
 */
export function resolveOutreachConversationReactivation(input: {
  forceActivateAgent: boolean;
  conversation: ConversationPauseSnapshot | null;
  now?: Date | string | number;
}): OutreachReactivationDecision {
  if (!input.conversation) {
    return { shouldReactivate: false, wasPaused: false, patch: null };
  }
  const nowMs = toMillis(input.now);
  const wasPaused = isConversationPausedForOutreach(input.conversation, nowMs);
  if (!input.forceActivateAgent || !wasPaused) {
    return { shouldReactivate: false, wasPaused, patch: null };
  }
  return {
    shouldReactivate: true,
    wasPaused: true,
    patch: {
      is_bot_active: true,
      bot_paused_until: null,
      bot_paused_reason: null,
      bot_resumed_at: new Date(nowMs).toISOString(),
    },
  };
}

export function normalizeWhatsAppDigits(value: string): string {
  return value.replace(/@.*/, "").replace(/\D/g, "");
}

function isIgnoredGroupJid(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower.endsWith("@g.us") || lower.endsWith("@broadcast") || lower === "status@broadcast";
}

function normalizeHandle(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

/**
 * Builds canonical chat ID and deduplicated lookup candidates for matching an existing
 * conversation in the target channel.
 */
export function buildOutreachContactCandidates(input: {
  channel: OutreachChannel | string;
  rawContact: string;
  isEvolution?: boolean;
}): { canonicalChatId: string | null; candidates: string[] } {
  const raw = input.rawContact.trim();
  if (!raw) return { canonicalChatId: null, candidates: [] };

  if (input.channel === "whatsapp") {
    const digits = normalizeWhatsAppDigits(raw);
    if (digits.length < 8) return { canonicalChatId: null, candidates: [] };
    const canonicalChatId = `${digits}@${input.isEvolution ? "s.whatsapp.net" : "c.us"}`;
    const candidates = [
      canonicalChatId,
      `${digits}@s.whatsapp.net`,
      `${digits}@c.us`,
      digits,
      `+${digits}`,
    ];
    return {
      canonicalChatId,
      candidates: [...new Set(candidates)],
    };
  }

  const normalized = normalizeHandle(raw);
  if (!normalized) return { canonicalChatId: null, candidates: [] };
  const candidates = [raw, raw.toLowerCase(), normalized, `@${normalized}`];
  return {
    canonicalChatId: raw,
    candidates: [...new Set(candidates)],
  };
}

export function matchesOutreachContact(
  conversation: { external_chat_id?: string | null; contact_handle?: string | null },
  target: { channel: OutreachChannel | string; rawContact: string },
): boolean {
  const external = typeof conversation.external_chat_id === "string" ? conversation.external_chat_id.trim() : "";
  const handle = typeof conversation.contact_handle === "string" ? conversation.contact_handle.trim() : "";
  if (external && isIgnoredGroupJid(external)) return false;
  if (handle && isIgnoredGroupJid(handle)) return false;

  if (target.channel === "whatsapp") {
    const targetDigits = normalizeWhatsAppDigits(target.rawContact);
    if (targetDigits.length < 8) return false;
    const externalDigits = external ? normalizeWhatsAppDigits(external) : "";
    const handleDigits = handle ? normalizeWhatsAppDigits(handle) : "";
    return externalDigits === targetDigits || handleDigits === targetDigits;
  }

  const targetHandle = normalizeHandle(target.rawContact);
  if (!targetHandle) return false;
  return (
    (external.length > 0 && normalizeHandle(external) === targetHandle) ||
    (handle.length > 0 && normalizeHandle(handle) === targetHandle)
  );
}

export async function reactivateConversationsForOutreach(input: {
  forceActivateAgent: boolean;
  conversations: Array<{ id: string } & ConversationPauseSnapshot>;
  activateConversation: (
    conversationId: string,
    patch: OutreachReactivationPatch,
  ) => Promise<{ ok: boolean; error?: string }>;
  now?: Date | string | number;
}): Promise<{ reactivatedIds: string[]; errors: Array<{ id: string; error: string }> }> {
  const reactivatedIds: string[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  if (!input.forceActivateAgent || input.conversations.length === 0) {
    return { reactivatedIds, errors };
  }

  const nowMs = toMillis(input.now);
  for (const conversation of input.conversations) {
    const decision = resolveOutreachConversationReactivation({
      forceActivateAgent: input.forceActivateAgent,
      conversation,
      now: nowMs,
    });
    if (!decision.shouldReactivate) continue;
    const result = await input.activateConversation(conversation.id, decision.patch);
    if (result.ok) {
      reactivatedIds.push(conversation.id);
    } else {
      errors.push({ id: conversation.id, error: result.error ?? "Failed to reactivate conversation." });
    }
  }

  return { reactivatedIds, errors };
}

/**
 * Builds the database insert payload for duplicating an outreach campaign.
 * Preserves campaign settings including `force_activate_agent` while resetting
 * audience columns, queue generation, sync timestamps, and status to `draft`.
 */
export function buildDuplicateCampaignPayload(input: {
  userId: string;
  name: string;
  source: OutreachCampaign;
}): Record<string, unknown> {
  const { userId, name, source } = input;
  const copiedSheetsConfig = source.google_sheets_config
    ? {
        ...source.google_sheets_config,
        last_sync_at: null,
        last_sync_error: null,
      }
    : null;

  const exactVariants = normalizeExactTextVariants(source.exact_text_variants, source.fixed_message);

  return {
    user_id: userId,
    name,
    agent_id: source.agent_id,
    channel_type: source.channel_type,
    outreach_prompt: source.outreach_prompt,
    message_type: source.message_type,
    fixed_message: exactVariants[0] ?? source.fixed_message,
    exact_text_variants: exactVariants,
    fallback_message: source.fallback_message,
    language: source.language,
    delay_mode: source.delay_mode,
    min_delay_minutes: source.min_delay_minutes,
    max_delay_minutes: source.max_delay_minutes,
    fixed_delay_minutes: source.fixed_delay_minutes,
    daily_limit: source.daily_limit,
    webhook_url: source.webhook_url,
    work_time_start: source.work_time_start || "09:00",
    work_time_end: source.work_time_end || "18:00",
    timezone: source.timezone || "UTC",
    timezone_is_default: source.timezone_is_default ?? false,
    google_sheets_config: copiedSheetsConfig,
    force_activate_agent: source.force_activate_agent === true,
    status: "draft",
    source_columns: [],
    contact_column: null,
    website_column: null,
    name_column: null,
    social_column: null,
    queue_generation: 0,
  };
}
