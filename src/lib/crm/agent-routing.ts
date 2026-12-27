import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ensureDefaultPipelineCore,
  findExistingContactByIdentifiersCore,
  findOrCreateContactCore,
  ingestLeadToCrmCore,
  isMissingAgentIdColumnError,
  updateDealCore,
} from "@/lib/crm/core";
import {
  buildDealTitle,
  isCrmUuid,
  normalizeDealAnswersPayload,
  normalizeEmail,
  normalizeHandle,
  normalizePhone,
} from "@/lib/crm/normalize";
import {
  CRM_CHANNEL_PROVIDERS,
  type CrmChannelProvider,
  type CrmChannelRule,
} from "@/lib/crm/phase4-types";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import type { CrmDealAnswersPayload, CrmPipeline, CrmStage } from "@/lib/crm/types";

export const AGENT_CRM_MODES = [
  "off",
  "notify_manager",
  "first_message",
  "two_stage",
] as const;

export type AgentCrmMode = (typeof AGENT_CRM_MODES)[number];

export type AgentCrmConfig = {
  mode: AgentCrmMode;
  pipelineId: string | null;
  stageId: string | null;
  qualifiedStageId: string | null;
  dedupeOpenDeal: boolean;
};

export type AgentCrmConfigDb = {
  mode: AgentCrmMode;
  pipeline_id: string | null;
  stage_id: string | null;
  qualified_stage_id: string | null;
  dedupe_open_deal: boolean;
};

export const DEFAULT_AGENT_CRM_CONFIG: AgentCrmConfig = {
  mode: "notify_manager",
  pipelineId: null,
  stageId: null,
  qualifiedStageId: null,
  dedupeOpenDeal: true,
};

export const PROVIDER_DISPLAY_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  instagram: "Instagram",
  widget: "Web-виджет",
  web: "Web-виджет",
  messenger: "Messenger",
  viber: "Viber",
  email: "Email",
  sms: "SMS",
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s || null;
}

function uuidOrNull(value: unknown): string | null {
  const s = strOrNull(value);
  return s && isCrmUuid(s) ? s : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function isMissingAgentCrmConfigColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\bcrm_config\b/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}

export function hasExplicitAgentCrmConfig(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  const keys = [
    "mode",
    "pipeline_id",
    "pipelineId",
    "stage_id",
    "stageId",
    "qualified_stage_id",
    "qualifiedStageId",
    "dedupe_open_deal",
    "dedupeOpenDeal",
  ];
  return keys.some((key) => obj[key] !== undefined);
}

export function normalizeAgentCrmConfig(raw: unknown): AgentCrmConfig {
  const obj = asRecord(raw);
  const rawMode = str(obj.mode).toLowerCase();
  const mode: AgentCrmMode = AGENT_CRM_MODES.includes(rawMode as AgentCrmMode)
    ? (rawMode as AgentCrmMode)
    : DEFAULT_AGENT_CRM_CONFIG.mode;

  const pipelineId = uuidOrNull(obj.pipeline_id ?? obj.pipelineId);
  const stageId = uuidOrNull(obj.stage_id ?? obj.stageId);
  const qualifiedStageId = uuidOrNull(obj.qualified_stage_id ?? obj.qualifiedStageId);

  const rawDedupe =
    obj.dedupe_open_deal !== undefined ? obj.dedupe_open_deal : obj.dedupeOpenDeal;
  const dedupeOpenDeal = typeof rawDedupe === "boolean" ? rawDedupe : true;

  return {
    mode,
    pipelineId,
    stageId,
    qualifiedStageId,
    dedupeOpenDeal,
  };
}

export function serializeAgentCrmConfigForDb(config: AgentCrmConfig): AgentCrmConfigDb {
  const normalized = normalizeAgentCrmConfig(config);
  return {
    mode: normalized.mode,
    pipeline_id: normalized.pipelineId,
    stage_id: normalized.stageId,
    qualified_stage_id: normalized.qualifiedStageId,
    dedupe_open_deal: normalized.dedupeOpenDeal,
  };
}

export function normalizeChannelProviderKey(raw: string | null | undefined): string {
  const lower = str(raw).toLowerCase();
  if (lower === "web") return "widget";
  return lower || "chat";
}

// ---------------------------------------------------------------------------
// Route priority resolution & safe pipeline/stage fallback
// ---------------------------------------------------------------------------

export type EffectiveRouteSource =
  | "channel_rule_specific"
  | "agent_config"
  | "channel_rule_general"
  | "default";

export type EffectiveAgentCrmRoute = {
  mode: AgentCrmMode;
  pipelineId: string;
  stageId: string;
  stageName: string;
  qualifiedStageId: string | null;
  qualifiedStageName: string | null;
  dedupeOpenDeal: boolean;
  source: EffectiveRouteSource;
  matchedRuleId: string | null;
};

function firstActiveStageOf(pipeline: CrmPipeline): CrmStage | null {
  const sorted = [...pipeline.stages].sort((a, b) => a.position - b.position);
  return sorted.find((s) => s.stageType === "active") ?? sorted[0] ?? null;
}

function resolveSafeTargets(input: {
  pipelineId: string | null;
  stageId: string | null;
  qualifiedStageId: string | null;
  pipelines: CrmPipeline[];
  defaultPipeline: CrmPipeline;
}): {
  pipeline: CrmPipeline;
  stage: CrmStage;
  qualifiedStage: CrmStage | null;
} | null {
  const pipeline =
    (input.pipelineId && isCrmUuid(input.pipelineId)
      ? input.pipelines.find((p) => p.id === input.pipelineId)
      : null) ?? input.defaultPipeline;

  const fallbackStage = firstActiveStageOf(pipeline);
  if (!fallbackStage) return null;

  const stage =
    (input.stageId && isCrmUuid(input.stageId)
      ? pipeline.stages.find((s) => s.id === input.stageId)
      : null) ?? fallbackStage;

  const qualifiedStage =
    input.qualifiedStageId && isCrmUuid(input.qualifiedStageId)
      ? (pipeline.stages.find((s) => s.id === input.qualifiedStageId) ?? null)
      : null;

  return { pipeline, stage, qualifiedStage };
}

export function resolveEffectiveAgentCrmRoute(input: {
  provider: string;
  agentId?: string | null;
  rawAgentCrmConfig?: unknown;
  channelRules: CrmChannelRule[];
  pipelines: CrmPipeline[];
  defaultPipeline: CrmPipeline;
}): EffectiveAgentCrmRoute | null {
  const cleanProvider = normalizeChannelProviderKey(input.provider);
  const cleanAgentId = uuidOrNull(input.agentId);
  const activeRules = input.channelRules.filter((r) => r.isActive && r.createOnFirstMessage);
  const hasAgentCfg = hasExplicitAgentCrmConfig(input.rawAgentCrmConfig);
  const agentCfg = hasAgentCfg
    ? normalizeAgentCrmConfig(input.rawAgentCrmConfig)
    : DEFAULT_AGENT_CRM_CONFIG;

  // 1. Specific channel rule (agent_id matches)
  let specificRule: CrmChannelRule | null = null;
  if (cleanAgentId) {
    specificRule =
      activeRules.find((r) => r.agentId === cleanAgentId && r.provider === cleanProvider) ??
      activeRules.find((r) => r.agentId === cleanAgentId && r.provider === "all") ??
      null;
  }

  if (specificRule) {
    const targets = resolveSafeTargets({
      pipelineId: specificRule.pipelineId,
      stageId: specificRule.stageId,
      qualifiedStageId: agentCfg.qualifiedStageId,
      pipelines: input.pipelines,
      defaultPipeline: input.defaultPipeline,
    });
    if (!targets) return null;

    const preserveTwoStage =
      hasAgentCfg &&
      agentCfg.mode === "two_stage" &&
      Boolean(targets.qualifiedStage);

    return {
      mode: preserveTwoStage ? "two_stage" : "first_message",
      pipelineId: targets.pipeline.id,
      stageId: targets.stage.id,
      stageName: targets.stage.name,
      qualifiedStageId: preserveTwoStage ? (targets.qualifiedStage?.id ?? null) : null,
      qualifiedStageName: preserveTwoStage ? (targets.qualifiedStage?.name ?? null) : null,
      dedupeOpenDeal: specificRule.dedupeOpenDeal,
      source: "channel_rule_specific",
      matchedRuleId: specificRule.id,
    };
  }

  // 2. Explicit agent crm_config
  if (hasAgentCfg) {
    const targets = resolveSafeTargets({
      pipelineId: agentCfg.pipelineId,
      stageId: agentCfg.stageId,
      qualifiedStageId: agentCfg.qualifiedStageId,
      pipelines: input.pipelines,
      defaultPipeline: input.defaultPipeline,
    });
    if (!targets) return null;

    return {
      mode: agentCfg.mode,
      pipelineId: targets.pipeline.id,
      stageId: targets.stage.id,
      stageName: targets.stage.name,
      qualifiedStageId: targets.qualifiedStage?.id ?? null,
      qualifiedStageName: targets.qualifiedStage?.name ?? null,
      dedupeOpenDeal: agentCfg.dedupeOpenDeal,
      source: "agent_config",
      matchedRuleId: null,
    };
  }

  // 3. General channel rule (agent_id IS NULL)
  const generalRule =
    activeRules.find((r) => !r.agentId && r.provider === cleanProvider) ??
    activeRules.find((r) => !r.agentId && r.provider === "all") ??
    null;

  if (generalRule) {
    const targets = resolveSafeTargets({
      pipelineId: generalRule.pipelineId,
      stageId: generalRule.stageId,
      qualifiedStageId: null,
      pipelines: input.pipelines,
      defaultPipeline: input.defaultPipeline,
    });
    if (!targets) return null;

    return {
      mode: "first_message",
      pipelineId: targets.pipeline.id,
      stageId: targets.stage.id,
      stageName: targets.stage.name,
      qualifiedStageId: null,
      qualifiedStageName: null,
      dedupeOpenDeal: generalRule.dedupeOpenDeal,
      source: "channel_rule_general",
      matchedRuleId: generalRule.id,
    };
  }

  // 4. Default fallback
  const targets = resolveSafeTargets({
    pipelineId: null,
    stageId: null,
    qualifiedStageId: null,
    pipelines: input.pipelines,
    defaultPipeline: input.defaultPipeline,
  });
  if (!targets) return null;

  return {
    mode: "notify_manager",
    pipelineId: targets.pipeline.id,
    stageId: targets.stage.id,
    stageName: targets.stage.name,
    qualifiedStageId: null,
    qualifiedStageName: null,
    dedupeOpenDeal: true,
    source: "default",
    matchedRuleId: null,
  };
}

// ---------------------------------------------------------------------------
// Loaders (zero-downtime safe)
// ---------------------------------------------------------------------------

function mapChannelRuleRowRaw(row: Record<string, unknown>): CrmChannelRule {
  const rawProvider = str(row.provider) as CrmChannelProvider;
  return {
    id: str(row.id),
    userId: str(row.user_id),
    provider: CRM_CHANNEL_PROVIDERS.includes(rawProvider) ? rawProvider : "all",
    agentId: strOrNull(row.agent_id),
    pipelineId: str(row.pipeline_id),
    stageId: str(row.stage_id),
    createOnFirstMessage: row.create_on_first_message !== false,
    dedupeOpenDeal: row.dedupe_open_deal !== false,
    isActive: row.is_active !== false,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export async function loadAgentCrmConfigCore(
  supabase: SupabaseClient,
  agentId: string | null | undefined,
): Promise<unknown> {
  if (!agentId || !isCrmUuid(agentId)) return null;
  const res = await supabase
    .from("agents")
    .select("crm_config")
    .eq("id", agentId)
    .maybeSingle();

  if (res.error) {
    if (isMissingAgentCrmConfigColumnError(res.error.message)) return null;
    throw new Error(res.error.message);
  }
  const row = res.data as Record<string, unknown> | null;
  return row?.crm_config ?? null;
}

function isChannelRulesMissingError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_channel_rules/i.test(message) &&
    /(does not exist|schema cache|Could not find the table)/i.test(message)
  );
}

export async function loadActiveChannelRulesCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmChannelRule[]> {
  if (!isCrmUuid(userId)) return [];
  const res = await supabase
    .from("crm_channel_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (res.error) {
    if (isChannelRulesMissingError(res.error.message)) return [];
    throw new Error(res.error.message);
  }
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapChannelRuleRowRaw);
}

// ---------------------------------------------------------------------------
// Indexed deal lookup for routing / deduplication
// ---------------------------------------------------------------------------

type DealLookupRow = {
  id: string;
  contact_id: string | null;
  pipeline_id: string;
  stage_id: string;
  conversation_id: string | null;
  agent_id: string | null;
  closed_at: string | null;
  title: string;
  notes: string | null;
  answers: unknown;
};

async function selectDealRow(
  supabase: SupabaseClient,
  apply: (selectClause: string) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>,
): Promise<DealLookupRow | null> {
  const fullSelect =
    "id, contact_id, pipeline_id, stage_id, conversation_id, agent_id, closed_at, title, notes, answers";
  const legacySelect =
    "id, contact_id, pipeline_id, stage_id, conversation_id, closed_at, title, notes, answers";

  let res = await apply(fullSelect);
  if (res.error && isMissingAgentIdColumnError(res.error.message)) {
    res = await apply(legacySelect);
  }
  if (res.error) throw new Error(res.error.message);
  if (!res.data) return null;
  const r = res.data as Record<string, unknown>;
  return {
    id: str(r.id),
    contact_id: strOrNull(r.contact_id),
    pipeline_id: str(r.pipeline_id),
    stage_id: str(r.stage_id),
    conversation_id: strOrNull(r.conversation_id),
    agent_id: strOrNull(r.agent_id),
    closed_at: strOrNull(r.closed_at),
    title: str(r.title),
    notes: strOrNull(r.notes),
    answers: r.answers,
  };
}

export async function findOpenDealForRouteCore(
  supabase: SupabaseClient,
  input: {
    userId: string;
    pipelineId: string;
    conversationId?: string | null;
    contactId?: string | null;
    dedupeOpenDeal: boolean;
    checkConversationAlways?: boolean;
    matchClosedConversation?: boolean;
  },
): Promise<DealLookupRow | null> {
  const convId = uuidOrNull(input.conversationId);
  const contactId = uuidOrNull(input.contactId);

  // 1. By conversation_id in target pipeline (open first, or any if matchClosedConversation)
  if (convId && (input.dedupeOpenDeal || input.checkConversationAlways)) {
    const byOpenConv = await selectDealRow(supabase, (cols) =>
      supabase
        .from("crm_deals")
        .select(cols)
        .eq("user_id", input.userId)
        .eq("pipeline_id", input.pipelineId)
        .eq("conversation_id", convId)
        .is("closed_at", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    if (byOpenConv) return byOpenConv;

    if (input.matchClosedConversation && !input.dedupeOpenDeal) {
      const byAnyConv = await selectDealRow(supabase, (cols) =>
        supabase
          .from("crm_deals")
          .select(cols)
          .eq("user_id", input.userId)
          .eq("pipeline_id", input.pipelineId)
          .eq("conversation_id", convId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
      if (byAnyConv) return byAnyConv;
    }
  }

  // 2. By contact_id in target pipeline (only open deals, only when dedupeOpenDeal === true)
  if (contactId && input.dedupeOpenDeal) {
    const byContact = await selectDealRow(supabase, (cols) =>
      supabase
        .from("crm_deals")
        .select(cols)
        .eq("user_id", input.userId)
        .eq("pipeline_id", input.pipelineId)
        .eq("contact_id", contactId)
        .is("closed_at", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    if (byContact) return byContact;
  }

  return null;
}

async function backfillDealLinks(
  supabase: SupabaseClient,
  userId: string,
  deal: DealLookupRow,
  patch: { conversationId?: string | null; agentId?: string | null; contactId?: string | null },
) {
  const update: Record<string, unknown> = {};
  if (!deal.conversation_id && patch.conversationId && isCrmUuid(patch.conversationId)) {
    update.conversation_id = patch.conversationId;
  }
  if (!deal.agent_id && patch.agentId && isCrmUuid(patch.agentId)) {
    update.agent_id = patch.agentId;
  }
  if (!deal.contact_id && patch.contactId && isCrmUuid(patch.contactId)) {
    update.contact_id = patch.contactId;
  }
  if (Object.keys(update).length === 0) return;

  const res = await supabase
    .from("crm_deals")
    .update(update)
    .eq("id", deal.id)
    .eq("user_id", userId);
  if (res.error && isMissingAgentIdColumnError(res.error.message)) {
    delete update.agent_id;
    if (Object.keys(update).length > 0) {
      await supabase.from("crm_deals").update(update).eq("id", deal.id).eq("user_id", userId);
    }
  }
}

function mergeDealAnswers(
  existingRaw: unknown,
  incoming: {
    eventReason?: string | null;
    extractedData?: Record<string, string>;
    messenger?: string | null;
  },
): CrmDealAnswersPayload {
  const existing = normalizeDealAnswersPayload(existingRaw);
  const next: CrmDealAnswersPayload = { ...existing };
  if (incoming.messenger) next.messenger = incoming.messenger;
  if (incoming.eventReason) next.eventReason = incoming.eventReason;
  if (incoming.extractedData && Object.keys(incoming.extractedData).length > 0) {
    next.extractedData = {
      ...(existing.extractedData ?? {}),
      ...incoming.extractedData,
    };
  }
  return next;
}

function appendDealNotes(existingNotes: string | null, incomingNotes: string | null): string | null {
  const incoming = strOrNull(incomingNotes);
  const existing = strOrNull(existingNotes);
  if (!incoming) return existing;
  if (!existing) return incoming.slice(0, 8000);
  if (existing.includes(incoming)) return existing;
  return `${existing}\n\n---\n${incoming}`.slice(0, 8000);
}

// ---------------------------------------------------------------------------
// Inbound channel message handler (replaces full-scan in phase4.ts)
// ---------------------------------------------------------------------------

export type ChannelInboundCrmInput = {
  userId: string;
  provider: string;
  agentId?: string | null;
  conversationId: string;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  contactHandle?: string | null;
  messagePreview?: string | null;
  /** Optional overrides for unit tests */
  rawAgentCrmConfig?: unknown;
  channelRules?: CrmChannelRule[];
};

export async function handleChannelInboundCrmCore(
  supabase: SupabaseClient,
  input: ChannelInboundCrmInput,
): Promise<{
  created: boolean;
  dealId: string | null;
  contactId: string | null;
  pipelineId: string | null;
  stageId: string | null;
  mode?: AgentCrmMode;
}> {
  if (!isCrmUuid(input.userId) || !isCrmUuid(input.conversationId)) {
    return { created: false, dealId: null, contactId: null, pipelineId: null, stageId: null };
  }

  const [rawAgentCfg, rules, ensured] = await Promise.all([
    input.rawAgentCrmConfig !== undefined
      ? Promise.resolve(input.rawAgentCrmConfig)
      : loadAgentCrmConfigCore(supabase, input.agentId),
    input.channelRules !== undefined
      ? Promise.resolve(input.channelRules)
      : loadActiveChannelRulesCore(supabase, input.userId),
    ensureDefaultPipelineCore(supabase, input.userId, { skipLegacySync: true }),
  ]);

  const route = resolveEffectiveAgentCrmRoute({
    provider: input.provider,
    agentId: input.agentId,
    rawAgentCrmConfig: rawAgentCfg,
    channelRules: rules,
    pipelines: ensured.pipelines,
    defaultPipeline: ensured.defaultPipeline,
  });

  if (!route || route.mode === "off" || route.mode === "notify_manager") {
    return {
      created: false,
      dealId: null,
      contactId: null,
      pipelineId: null,
      stageId: null,
      mode: route?.mode ?? "notify_manager",
    };
  }

  const providerKey = normalizeChannelProviderKey(input.provider);
  const telegramHandle =
    providerKey === "telegram" ? normalizeHandle(input.contactHandle) : null;
  const instagramHandle =
    providerKey === "instagram" ? normalizeHandle(input.contactHandle) : null;

  const existingContact = await findExistingContactByIdentifiersCore(supabase, input.userId, {
    phone: normalizePhone(input.contactPhone) ? input.contactPhone : null,
    email: normalizeEmail(input.contactEmail) ? input.contactEmail : null,
    telegramHandle,
    instagramHandle,
  });

  // Always check conversation_id so first_message / two_stage creates AT MOST ONE deal per dialog,
  // even when dedupeOpenDeal === false.
  const existingDeal = await findOpenDealForRouteCore(supabase, {
    userId: input.userId,
    pipelineId: route.pipelineId,
    conversationId: input.conversationId,
    contactId: existingContact?.contact?.id ?? null,
    dedupeOpenDeal: route.dedupeOpenDeal,
    checkConversationAlways: true,
    matchClosedConversation: true,
  });

  if (existingDeal) {
    await backfillDealLinks(supabase, input.userId, existingDeal, {
      conversationId: input.conversationId,
      agentId: input.agentId ?? null,
      contactId: existingContact?.contact?.id ?? null,
    });
    return {
      created: false,
      dealId: existingDeal.id,
      contactId: existingDeal.contact_id ?? existingContact?.contact?.id ?? null,
      pipelineId: existingDeal.pipeline_id,
      stageId: existingDeal.stage_id,
      mode: route.mode,
    };
  }

  const label = PROVIDER_DISPLAY_LABEL[providerKey] ?? providerKey;
  const created = await ingestLeadToCrmCore(supabase, {
    userId: input.userId,
    pipelineId: route.pipelineId,
    stageId: route.stageId,
    agentId: input.agentId ?? null,
    source: "chat_agent",
    sourceLabel: label,
    name: strOrNull(input.contactName),
    phone: strOrNull(input.contactPhone),
    email: strOrNull(input.contactEmail),
    telegramHandle,
    instagramHandle,
    notes: strOrNull(input.messagePreview)?.slice(0, 500) ?? null,
    conversationId: input.conversationId,
    dedupeOpenDeal: false,
  });

  return {
    created: Boolean(created.dealId && !created.updated && !created.deduplicated),
    dealId: created.dealId,
    contactId: created.contactId,
    pipelineId: created.pipelineId ?? route.pipelineId,
    stageId: created.stageId ?? route.stageId,
    mode: route.mode,
  };
}

// ---------------------------------------------------------------------------
// notify_manager CRM routing handler (supports all 4 modes incl. two_stage)
// ---------------------------------------------------------------------------

export type AgentNotifyManagerCrmInput = {
  userId: string;
  agentId?: string | null;
  agentName: string;
  provider: string;
  conversationId: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  messenger?: string | null;
  telegramHandle?: string | null;
  instagramHandle?: string | null;
  eventReason: string;
  extractedData: Record<string, string>;
  notes?: string | null;
  /** Optional overrides for unit tests */
  rawAgentCrmConfig?: unknown;
  channelRules?: CrmChannelRule[];
};

export type AgentNotifyManagerCrmResult = {
  skipped: boolean;
  created: boolean;
  updated: boolean;
  stageChanged: boolean;
  previousStageId?: string | null;
  dealId: string | null;
  contactId: string | null;
  pipelineId: string | null;
  stageId: string | null;
  stageName?: string | null;
  dealTitle: string;
  mode: AgentCrmMode;
};

export async function handleAgentNotifyManagerCrmCore(
  supabase: SupabaseClient,
  input: AgentNotifyManagerCrmInput,
): Promise<AgentNotifyManagerCrmResult> {
  const sourceLabel = `ИИ-агент: ${input.agentName || "Агент"}`.slice(0, 160);
  const dealTitle = buildDealTitle({
    name: input.name,
    phone: input.phone,
    email: input.email,
    sourceLabel,
  });

  if (!isCrmUuid(input.userId)) {
    return {
      skipped: true,
      created: false,
      updated: false,
      stageChanged: false,
      dealId: null,
      contactId: null,
      pipelineId: null,
      stageId: null,
      dealTitle,
      mode: "off",
    };
  }

  const [rawAgentCfg, rules, ensured] = await Promise.all([
    input.rawAgentCrmConfig !== undefined
      ? Promise.resolve(input.rawAgentCrmConfig)
      : loadAgentCrmConfigCore(supabase, input.agentId),
    input.channelRules !== undefined
      ? Promise.resolve(input.channelRules)
      : loadActiveChannelRulesCore(supabase, input.userId),
    ensureDefaultPipelineCore(supabase, input.userId, { skipLegacySync: true }),
  ]);

  const route = resolveEffectiveAgentCrmRoute({
    provider: input.provider,
    agentId: input.agentId,
    rawAgentCrmConfig: rawAgentCfg,
    channelRules: rules,
    pipelines: ensured.pipelines,
    defaultPipeline: ensured.defaultPipeline,
  });

  if (!route || route.mode === "off") {
    return {
      skipped: true,
      created: false,
      updated: false,
      stageChanged: false,
      dealId: null,
      contactId: null,
      pipelineId: null,
      stageId: null,
      dealTitle,
      mode: "off",
    };
  }

  const { contact } = await findOrCreateContactCore(supabase, input.userId, {
    name: input.name,
    phone: input.phone,
    email: input.email,
    telegramHandle: input.telegramHandle,
    instagramHandle: input.instagramHandle,
  });

  const existingDeal = await findOpenDealForRouteCore(supabase, {
    userId: input.userId,
    pipelineId: route.pipelineId,
    conversationId: input.conversationId,
    contactId: contact?.id ?? null,
    dedupeOpenDeal: route.dedupeOpenDeal,
    checkConversationAlways: route.mode === "first_message" || route.mode === "two_stage",
    matchClosedConversation: false,
  });

  const providerKey = normalizeChannelProviderKey(input.provider);
  const messengerLabel =
    strOrNull(input.messenger) ?? PROVIDER_DISPLAY_LABEL[providerKey] ?? input.provider;
  const detailLines = Object.entries(input.extractedData).map(([k, v]) => `${k}: ${v}`);
  const summaryNote =
    strOrNull(input.notes) ??
    [`Причина: ${input.eventReason}`, `Канал: ${messengerLabel}`, ...detailLines]
      .filter(Boolean)
      .join("\n")
      .slice(0, 4000);

  if (existingDeal) {
    const mergedAnswers = mergeDealAnswers(existingDeal.answers, {
      eventReason: input.eventReason,
      extractedData: input.extractedData,
      messenger: messengerLabel,
    });
    const mergedNotes = appendDealNotes(existingDeal.notes, summaryNote);
    const patch: Record<string, unknown> = {
      answers: mergedAnswers,
      notes: mergedNotes,
      updated_at: new Date().toISOString(),
    };
    if (!existingDeal.contact_id && contact?.id) patch.contact_id = contact.id;
    if (!existingDeal.conversation_id && isCrmUuid(input.conversationId)) {
      patch.conversation_id = input.conversationId;
    }
    if (!existingDeal.agent_id && input.agentId && isCrmUuid(input.agentId)) {
      patch.agent_id = input.agentId;
    }

    const upd = await supabase
      .from("crm_deals")
      .update(patch)
      .eq("id", existingDeal.id)
      .eq("user_id", input.userId);
    if (upd.error && isMissingAgentIdColumnError(upd.error.message)) {
      delete patch.agent_id;
      await supabase
        .from("crm_deals")
        .update(patch)
        .eq("id", existingDeal.id)
        .eq("user_id", input.userId);
    }

    await recordDealActivityCore(supabase, {
      userId: input.userId,
      dealId: existingDeal.id,
      contactId: contact?.id ?? existingDeal.contact_id,
      type: "automation_notice",
      body: `Квалификация ИИ (${input.agentName}): ${input.eventReason}${detailLines.length ? `\n${detailLines.join("\n")}` : ""}`.slice(
        0,
        2000,
      ),
      metadata: {
        source: "chat_agent",
        agentId: input.agentId ?? null,
        eventReason: input.eventReason,
        extractedData: input.extractedData,
      },
      authorName: sourceLabel,
    });

    if (
      route.mode === "two_stage" &&
      route.qualifiedStageId &&
      existingDeal.stage_id !== route.qualifiedStageId
    ) {
      await updateDealCore(supabase, input.userId, existingDeal.id, {
        stageId: route.qualifiedStageId,
      });
      return {
        skipped: false,
        created: false,
        updated: true,
        stageChanged: true,
        previousStageId: existingDeal.stage_id,
        dealId: existingDeal.id,
        contactId: contact?.id ?? existingDeal.contact_id,
        pipelineId: route.pipelineId,
        stageId: route.qualifiedStageId,
        stageName: route.qualifiedStageName,
        dealTitle: existingDeal.title || dealTitle,
        mode: route.mode,
      };
    }

    return {
      skipped: false,
      created: false,
      updated: true,
      stageChanged: false,
      dealId: existingDeal.id,
      contactId: contact?.id ?? existingDeal.contact_id,
      pipelineId: route.pipelineId,
      stageId: existingDeal.stage_id,
      dealTitle: existingDeal.title || dealTitle,
      mode: route.mode,
    };
  }

  const createStageId =
    route.mode === "two_stage"
      ? (route.qualifiedStageId ?? route.stageId)
      : route.stageId;

  const created = await ingestLeadToCrmCore(supabase, {
    userId: input.userId,
    pipelineId: route.pipelineId,
    stageId: createStageId,
    agentId: input.agentId ?? null,
    source: "chat_agent",
    sourceLabel,
    name: input.name,
    phone: input.phone,
    email: input.email,
    messenger: messengerLabel,
    telegramHandle: input.telegramHandle,
    instagramHandle: input.instagramHandle,
    conversationId: input.conversationId,
    answers: {
      eventReason: input.eventReason,
      extractedData: input.extractedData,
      messenger: messengerLabel,
    },
    notes: summaryNote,
    dedupeOpenDeal: false,
  });

  return {
    skipped: false,
    created: Boolean(created.dealId && !created.updated && !created.deduplicated),
    updated: Boolean(created.updated),
    stageChanged: false,
    dealId: created.dealId,
    contactId: created.contactId ?? contact?.id ?? null,
    pipelineId: created.pipelineId ?? route.pipelineId,
    stageId: created.stageId ?? createStageId,
    stageName:
      route.mode === "two_stage" && route.qualifiedStageName
        ? route.qualifiedStageName
        : route.stageName,
    dealTitle,
    mode: route.mode,
  };
}
