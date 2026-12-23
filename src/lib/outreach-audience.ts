import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getLockedSiteSubmissionIds } from "@/lib/billing/sites-entitlements";
import { resolveConversationScopeFilter } from "@/lib/chats-scope";
import { CrmMigrationRequiredError, listPipelinesWithStagesCore } from "@/lib/crm/core";
import { normalizeDateRangeBounds } from "@/lib/crm/deal-filters";
import { isCrmUuid } from "@/lib/crm/normalize";
import { countLogs } from "@/lib/outreach";
import {
  buildChatContextNote,
  buildCrmContextNote,
  deduplicateChatItems,
  deduplicateCrmItems,
  extractChatContactFields,
  extractContactDedupKeys,
  extractContactKeysFromLogRow,
  matchesAddressKeywords,
  matchesSearchQuery,
  normalizeTextPreview,
  type AudiencePastCampaignOption,
  type ChatAudienceAgentOption,
  type ChatAudienceFilterInput,
  type ChatAudienceItem,
  type ChatAudienceResponse,
  type CrmAudienceFilterInput,
  type CrmAudienceItem,
  type CrmAudiencePipelineOption,
  type CrmAudienceResponse,
} from "@/lib/outreach-audience-core";
import { readOutreachStatus } from "@/lib/outreach-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import type { CrmScope } from "@/lib/team-permissions";

const PAGE_SIZE = 1000;
const MAX_CONVERSATIONS_SCAN = 10_000;
const MAX_DEALS_SCAN = 10_000;
const MAX_LOGS_SCAN = 50_000;
const RPC_CHUNK_SIZE = 1000;
const LATERAL_CHUNK_SIZE = 80;
const LATERAL_CONCURRENCY = 6;

const BOT_CONTROL_MARKERS = new Set(["strike:bot:on", "strike:bot:off", "strike:bot:off:bot_detected"]);

type ScopeInput = {
  actorId: string;
  crmScope: CrmScope;
};

type FirstMessageRecord = {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

function isMissingColumn(message: string, column: string): boolean {
  return message.includes(column) && (message.includes("does not exist") || message.includes("schema cache"));
}

function isMissingRpcError(message: string, code?: string): boolean {
  if (code === "42883" || code === "PGRST202") return true;
  return /get_conversations_first_messages/i.test(message) && /(could not find|does not exist|schema cache)/i.test(message);
}

async function fetchAllPages<T>(
  maxRows: number,
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const results: T[] = [];
  for (let offset = 0; offset < maxRows; offset += PAGE_SIZE) {
    const end = Math.min(offset + PAGE_SIZE - 1, maxRows - 1);
    const { data, error } = await fetchPage(offset, end);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    results.push(...batch);
    if (batch.length < end - offset + 1) break;
  }
  return results;
}

export async function fetchExistingCampaignLogKeys(
  supabase: SupabaseClient,
  campaignId: string,
  contactColumn: string | null,
): Promise<{ keys: Set<string>; count: number; maxRowIndex: number }> {
  const rows = await fetchAllPages<{ row_index: number | null; contact_data: unknown }>(MAX_LOGS_SCAN, (from, to) =>
    supabase
      .from("outreach_logs")
      .select("row_index, contact_data")
      .eq("campaign_id", campaignId)
      .order("row_index", { ascending: true })
      .range(from, to),
  );

  const keys = new Set<string>();
  let maxRowIndex = -1;
  for (const row of rows) {
    const idx = typeof row.row_index === "number" && Number.isFinite(row.row_index) ? row.row_index : -1;
    if (idx > maxRowIndex) maxRowIndex = idx;
    if (row.contact_data && typeof row.contact_data === "object" && !Array.isArray(row.contact_data)) {
      const normalized = Object.fromEntries(
        Object.entries(row.contact_data as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
      );
      for (const key of extractContactKeysFromLogRow(normalized, contactColumn)) {
        keys.add(key);
      }
    }
  }
  return { keys, count: rows.length, maxRowIndex };
}

export async function loadPastCampaignExclusions(
  supabase: SupabaseClient,
  userId: string,
  options: {
    currentCampaignId?: string | null;
    excludeAllPastCampaigns?: boolean | null;
    excludeCampaignIds?: string[] | null;
  },
): Promise<{ pastCampaigns: AudiencePastCampaignOption[]; excludedKeys: Set<string> }> {
  const { data: campaignRows, error } = await supabase
    .from("outreach_campaigns")
    .select("id, name, status, contact_column, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);

  const currentId = options.currentCampaignId?.trim() || null;
  const allCampaigns = (campaignRows ?? []).filter((row) => String(row.id) !== currentId);
  const campaignIds = allCampaigns.map((row) => String(row.id));
  const countsMap = await countLogs(campaignIds);
  const contactColById = new Map<string, string | null>(
    allCampaigns.map((row) => [
      String(row.id),
      typeof row.contact_column === "string" ? row.contact_column : null,
    ]),
  );

  const pastCampaigns: AudiencePastCampaignOption[] = allCampaigns.map((row) => {
    const id = String(row.id);
    return {
      id,
      name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Без названия",
      status: readOutreachStatus(row.status),
      total: countsMap.get(id)?.total ?? 0,
      createdAt: typeof row.created_at === "string" ? row.created_at : "",
    };
  });

  const allowedIds = new Set(campaignIds);
  const requestedIds = Array.isArray(options.excludeCampaignIds)
    ? options.excludeCampaignIds.filter((id): id is string => typeof id === "string" && allowedIds.has(id))
    : [];
  const targetCampaignIds = options.excludeAllPastCampaigns ? campaignIds : [...new Set(requestedIds)];

  const excludedKeys = new Set<string>();
  if (targetCampaignIds.length === 0) {
    return { pastCampaigns, excludedKeys };
  }

  for (let i = 0; i < targetCampaignIds.length; i += LATERAL_CHUNK_SIZE) {
    const idChunk = targetCampaignIds.slice(i, i + LATERAL_CHUNK_SIZE);
    const logRows = await fetchAllPages<{ campaign_id: string; contact_data: unknown }>(MAX_LOGS_SCAN, (from, to) =>
      supabase
        .from("outreach_logs")
        .select("campaign_id, contact_data")
        .in("campaign_id", idChunk)
        .range(from, to),
    );
    for (const row of logRows) {
      if (!row.contact_data || typeof row.contact_data !== "object" || Array.isArray(row.contact_data)) continue;
      const normalized = Object.fromEntries(
        Object.entries(row.contact_data as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
      );
      const col = contactColById.get(String(row.campaign_id)) ?? null;
      for (const key of extractContactKeysFromLogRow(normalized, col)) {
        excludedKeys.add(key);
      }
    }
  }

  return { pastCampaigns, excludedKeys };
}

async function loadFirstMessagesBulk(
  supabase: SupabaseClient,
  userId: string,
  conversationIds: readonly string[],
): Promise<Map<string, FirstMessageRecord>> {
  const result = new Map<string, FirstMessageRecord>();
  const validIds = [...new Set(conversationIds.filter((id) => isCrmUuid(id)))];
  if (validIds.length === 0) return result;

  let rpcAvailable = true;
  for (let i = 0; i < validIds.length; i += RPC_CHUNK_SIZE) {
    const chunk = validIds.slice(i, i + RPC_CHUNK_SIZE);
    const rpcRes = await supabase.rpc("get_conversations_first_messages", {
      p_user_id: userId,
      p_conversation_ids: chunk,
    });
    if (rpcRes.error) {
      if (isMissingRpcError(rpcRes.error.message, rpcRes.error.code)) {
        rpcAvailable = false;
        break;
      }
      throw new Error(rpcRes.error.message);
    }
    for (const row of (rpcRes.data ?? []) as Array<Record<string, unknown>>) {
      const convId = typeof row.conversation_id === "string" ? row.conversation_id : "";
      if (!convId) continue;
      const role = row.first_role === "assistant" ? "assistant" : "user";
      result.set(convId, {
        role,
        content: typeof row.first_content === "string" ? row.first_content : "",
        createdAt: typeof row.first_created_at === "string" ? row.first_created_at : "",
      });
    }
  }

  if (rpcAvailable) return result;

  // Fallback without RPC: batched PostgREST embedded lateral limit (zero N+1 per chat).
  const chunks: string[][] = [];
  for (let i = 0; i < validIds.length; i += LATERAL_CHUNK_SIZE) {
    chunks.push(validIds.slice(i, i + LATERAL_CHUNK_SIZE));
  }

  for (let i = 0; i < chunks.length; i += LATERAL_CONCURRENCY) {
    const batch = chunks.slice(i, i + LATERAL_CONCURRENCY);
    await Promise.all(
      batch.map(async (chunk) => {
        const { data, error } = await supabase
          .from("conversations")
          .select("id, messages(role, content, created_at)")
          .eq("user_id", userId)
          .in("id", chunk)
          .in("messages.role", ["user", "assistant"])
          .order("created_at", { referencedTable: "messages", ascending: true })
          .limit(1, { referencedTable: "messages" });
        if (error) throw new Error(error.message);
        for (const row of (data ?? []) as Array<Record<string, unknown>>) {
          const convId = typeof row.id === "string" ? row.id : "";
          const msgs = Array.isArray(row.messages) ? (row.messages as Array<Record<string, unknown>>) : [];
          const first = msgs.find((m) => {
            const content = typeof m.content === "string" ? m.content : "";
            return !BOT_CONTROL_MARKERS.has(content);
          });
          if (!convId || !first) continue;
          result.set(convId, {
            role: first.role === "assistant" ? "assistant" : "user",
            content: typeof first.content === "string" ? first.content : "",
            createdAt: typeof first.created_at === "string" ? first.created_at : "",
          });
        }
      }),
    );
  }

  return result;
}

function readProviderFromJoin(value: unknown): string {
  const record = Array.isArray(value) ? value[0] : value;
  if (!record || typeof record !== "object") return "unknown";
  const provider = "provider" in record ? (record as Record<string, unknown>).provider : null;
  return typeof provider === "string" && provider.trim() ? provider.trim().toLowerCase() : "unknown";
}

async function loadAgentOptionsMap(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ agents: ChatAudienceAgentOption[]; agentNameById: Map<string, string> }> {
  let query = await supabase
    .from("agents")
    .select("id, name")
    .eq("user_id", userId)
    .is("system_role", null)
    .order("name", { ascending: true });
  if (query.error && isMissingSystemRoleColumnError(query.error.message)) {
    query = await supabase.from("agents").select("id, name").eq("user_id", userId).order("name", { ascending: true });
  }
  if (query.error) throw new Error(query.error.message);

  const agents: ChatAudienceAgentOption[] = [];
  const agentNameById = new Map<string, string>();
  for (const row of query.data ?? []) {
    const id = String(row.id);
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Агент";
    agents.push({ id, name });
    agentNameById.set(id, name);
  }
  return { agents, agentNameById };
}

type RawConversationRow = {
  id: string;
  agent_id: string | null;
  contact_name: string | null;
  contact_handle: string | null;
  external_chat_id: string | null;
  last_message_preview: string | null;
  last_message_at: string | null;
  context_cleared_at?: string | null;
  created_at: string | null;
  integrations: unknown;
};

export async function queryChatAudience(
  userId: string,
  input: ChatAudienceFilterInput,
  scope?: ScopeInput,
): Promise<ChatAudienceResponse> {
  const supabase = createSupabaseAdminClient();
  const [{ agents, agentNameById }, exclusions, scopeFilter] = await Promise.all([
    loadAgentOptionsMap(supabase, userId),
    loadPastCampaignExclusions(supabase, userId, {
      currentCampaignId: input.currentCampaignId,
      excludeAllPastCampaigns: input.excludeAllPastCampaigns,
      excludeCampaignIds: input.excludeCampaignIds,
    }),
    scope && scope.crmScope !== "all"
      ? resolveConversationScopeFilter(supabase, {
          userId,
          actorId: scope.actorId,
          crmScope: scope.crmScope,
        })
      : Promise.resolve({ empty: false, allowedIds: null as string[] | null, excludedIds: null as string[] | null }),
  ]);

  if (scopeFilter.empty) {
    return {
      items: [],
      total: 0,
      excludedCount: 0,
      agents,
      channels: [],
      pastCampaigns: exclusions.pastCampaigns,
    };
  }

  let hasContextClearedAt = true;
  const loadConvs = () =>
    fetchAllPages<RawConversationRow>(MAX_CONVERSATIONS_SCAN, (from, to) => {
      const cols = [
        "id",
        "agent_id",
        "contact_name",
        "contact_handle",
        "external_chat_id",
        "last_message_preview",
        "last_message_at",
        ...(hasContextClearedAt ? ["context_cleared_at"] : []),
        "created_at",
        "integrations(provider)",
      ].join(", ");

      let query = supabase
        .from("conversations")
        .select(cols)
        .eq("user_id", userId)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .range(from, to);

      if (scopeFilter.allowedIds && scopeFilter.allowedIds.length > 0) {
        query = query.in("id", scopeFilter.allowedIds.slice(0, 500));
      } else if (scopeFilter.excludedIds && scopeFilter.excludedIds.length > 0) {
        const safeExcluded = scopeFilter.excludedIds.filter((id) => isCrmUuid(id)).slice(0, 500);
        if (safeExcluded.length > 0) {
          query = query.not("id", "in", `(${safeExcluded.join(",")})`);
        }
      }
      return query as unknown as PromiseLike<{ data: RawConversationRow[] | null; error: { message: string } | null }>;
    });

  let rawRows: RawConversationRow[];
  try {
    rawRows = await loadConvs();
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (isMissingColumn(msg, "context_cleared_at")) {
      hasContextClearedAt = false;
      rawRows = await loadConvs();
    } else {
      throw error;
    }
  }

  const channelSet = new Set<string>();
  const agentFilter = input.agentId && input.agentId !== "all" ? input.agentId.trim() : null;
  const channelFilter =
    input.channel && input.channel !== "all" ? input.channel.trim().toLowerCase() : null;
  const initiatorFilter =
    input.initiator === "inbound" || input.initiator === "outbound" ? input.initiator : "all";
  const dateField = input.dateField === "lastMessageAt" ? "lastMessageAt" : "firstMessageAt";
  const { fromIso, toIso } = normalizeDateRangeBounds(input.dateFrom, input.dateTo);
  const fromMs = fromIso ? Date.parse(fromIso) : null;
  const toMs = toIso ? Date.parse(toIso) : null;
  const inactiveDays =
    typeof input.inactiveDays === "number" && Number.isFinite(input.inactiveDays) && input.inactiveDays > 0
      ? Math.floor(input.inactiveDays)
      : null;
  const inactiveCutoffMs = inactiveDays !== null ? Date.now() - inactiveDays * 24 * 60 * 60 * 1000 : null;

  type Candidate = {
    row: RawConversationRow;
    provider: string;
    contact: { phone: string; email: string; handle: string };
  };

  const candidates: Candidate[] = [];
  for (const row of rawRows) {
    if (row.context_cleared_at && !row.last_message_at) continue;
    const provider = readProviderFromJoin(row.integrations);
    const contact = extractChatContactFields({
      contactHandle: row.contact_handle,
      externalChatId: row.external_chat_id,
      provider,
    });
    if (contact.isGroup) continue;
    if (provider && provider !== "unknown") channelSet.add(provider);

    if (agentFilter && row.agent_id !== agentFilter) continue;
    if (channelFilter && provider !== channelFilter) continue;
    if (inactiveCutoffMs !== null) {
      const lastMs = row.last_message_at ? Date.parse(row.last_message_at) : Number.NaN;
      if (!Number.isFinite(lastMs) || lastMs > inactiveCutoffMs) continue;
    }
    if (!contact.phone && !contact.email && !contact.handle) continue;

    candidates.push({ row, provider, contact });
  }

  const firstMessages = await loadFirstMessagesBulk(
    supabase,
    userId,
    candidates.map((c) => c.row.id),
  );

  const builtItems: ChatAudienceItem[] = [];
  for (const candidate of candidates) {
    const { row, provider, contact } = candidate;
    const first = firstMessages.get(row.id) ?? null;
    const initiator: "inbound" | "outbound" = first?.role === "assistant" ? "outbound" : "inbound";
    if (initiatorFilter !== "all" && initiator !== initiatorFilter) continue;

    const firstMessageAt = first?.createdAt || row.created_at || row.last_message_at || null;
    const lastMessageAt = row.last_message_at || first?.createdAt || null;

    if (fromMs !== null || toMs !== null) {
      const targetIso = dateField === "lastMessageAt" ? lastMessageAt : firstMessageAt;
      const targetMs = targetIso ? Date.parse(targetIso) : Number.NaN;
      if (!Number.isFinite(targetMs)) continue;
      if (fromMs !== null && targetMs < fromMs) continue;
      if (toMs !== null && targetMs > toMs) continue;
    }

    const firstMessagePreview = normalizeTextPreview(first?.content, 120);
    const lastMessagePreview = normalizeTextPreview(row.last_message_preview || first?.content, 120);
    const name = (row.contact_name ?? "").trim() || contact.phone || contact.handle || contact.email || "";
    const agentName = row.agent_id ? (agentNameById.get(row.agent_id) ?? "") : "";

    if (
      !matchesSearchQuery(
        [name, contact.phone, contact.email, contact.handle, firstMessagePreview, lastMessagePreview, agentName],
        input.search,
      )
    ) {
      continue;
    }

    const dedupKeys = extractContactDedupKeys(contact);
    const key = dedupKeys[0] ?? `conv:${row.id}`;
    builtItems.push({
      key,
      conversationId: row.id,
      name,
      phone: contact.phone,
      email: contact.email,
      handle: contact.handle,
      channel: provider,
      agentId: row.agent_id,
      agentName,
      initiator,
      firstMessageAt,
      lastMessageAt,
      firstMessagePreview,
      lastMessagePreview,
      contextNote: buildChatContextNote({
        channel: provider,
        agentName,
        initiator,
        firstMessagePreview,
        lastMessagePreview,
      }),
    });
  }

  const deduped = deduplicateChatItems(builtItems);
  let excludedCount = 0;
  const finalItems: ChatAudienceItem[] = [];

  for (const item of deduped) {
    const keys = extractContactDedupKeys(item);
    if (exclusions.excludedKeys.size > 0 && keys.some((k) => exclusions.excludedKeys.has(k))) {
      excludedCount += 1;
      continue;
    }
    finalItems.push(item);
  }

  return {
    items: finalItems,
    total: finalItems.length,
    excludedCount,
    agents,
    channels: [...channelSet].sort(),
    pastCampaigns: exclusions.pastCampaigns,
  };
}

type RawCrmDealRow = {
  id: string;
  pipeline_id: string;
  stage_id: string;
  contact_id: string | null;
  legacy_lead_id: string | null;
  owner_id: string | null;
  title: string | null;
  source: string | null;
  source_label: string | null;
  notes: string | null;
  created_at: string;
  contact: unknown;
};

export async function queryCrmAudience(
  userId: string,
  input: CrmAudienceFilterInput,
  scope?: ScopeInput,
): Promise<CrmAudienceResponse> {
  const supabase = createSupabaseAdminClient();

  let pipelinesRaw;
  try {
    pipelinesRaw = await listPipelinesWithStagesCore(supabase, userId);
  } catch (error) {
    if (error instanceof CrmMigrationRequiredError) {
      const exclusions = await loadPastCampaignExclusions(supabase, userId, {
        currentCampaignId: input.currentCampaignId,
        excludeAllPastCampaigns: false,
        excludeCampaignIds: [],
      });
      return {
        items: [],
        total: 0,
        excludedCount: 0,
        pipelines: [],
        sources: [],
        pastCampaigns: exclusions.pastCampaigns,
      };
    }
    throw error;
  }

  const [exclusions, lockedIds] = await Promise.all([
    loadPastCampaignExclusions(supabase, userId, {
      currentCampaignId: input.currentCampaignId,
      excludeAllPastCampaigns: input.excludeAllPastCampaigns,
      excludeCampaignIds: input.excludeCampaignIds,
    }),
    getLockedSiteSubmissionIds(supabase, userId),
  ]);

  const pipelines: CrmAudiencePipelineOption[] = pipelinesRaw.map((p) => ({
    id: p.id,
    name: p.name,
    isDefault: p.isDefault,
    stages: p.stages.map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      stageType: s.stageType,
      position: s.position,
    })),
  }));

  const stageById = new Map<string, { name: string; color: string; stageType: "active" | "won" | "lost" }>();
  for (const p of pipelines) {
    for (const s of p.stages) {
      stageById.set(s.id, { name: s.name, color: s.color, stageType: s.stageType });
    }
  }

  let includeAddress = true;
  const loadDeals = () =>
    fetchAllPages<RawCrmDealRow>(MAX_DEALS_SCAN, (from, to) => {
      const contactCols = includeAddress ? "id, name, phone, email, address" : "id, name, phone, email";
      let query = supabase
        .from("crm_deals")
        .select(
          `id, pipeline_id, stage_id, contact_id, legacy_lead_id, owner_id, title, source, source_label, notes, created_at, contact:crm_contacts(${contactCols})`,
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .range(from, to);

      if (scope?.crmScope === "own_only") {
        query = query.eq("owner_id", scope.actorId);
      } else if (scope?.crmScope === "own_and_unassigned") {
        query = query.or(`owner_id.eq.${scope.actorId},owner_id.is.null`);
      }

      return query as unknown as PromiseLike<{ data: RawCrmDealRow[] | null; error: { message: string } | null }>;
    });

  let rawDeals: RawCrmDealRow[];
  try {
    rawDeals = await loadDeals();
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (isMissingColumn(msg, "address")) {
      includeAddress = false;
      rawDeals = await loadDeals();
    } else {
      throw error;
    }
  }

  const pipelineFilter = input.pipelineId && input.pipelineId !== "all" ? input.pipelineId.trim() : null;
  const stageFilterSet =
    Array.isArray(input.stageIds) && input.stageIds.length > 0
      ? new Set(input.stageIds.filter((id) => typeof id === "string" && id.trim()))
      : null;
  const statusFilter =
    input.status === "open" || input.status === "won" || input.status === "lost" ? input.status : "all";
  const sourceFilter = input.source && input.source !== "all" ? input.source.trim().toLowerCase() : null;
  const requireChannel =
    input.requireChannel === "email" || input.requireChannel === "any" ? input.requireChannel : "phone";
  const { fromIso, toIso } = normalizeDateRangeBounds(input.dateFrom, input.dateTo);
  const fromMs = fromIso ? Date.parse(fromIso) : null;
  const toMs = toIso ? Date.parse(toIso) : null;

  const sourceSet = new Set<string>();
  const builtItems: CrmAudienceItem[] = [];

  for (const row of rawDeals) {
    if (row.legacy_lead_id && lockedIds.has(row.legacy_lead_id)) continue;
    const source = (row.source ?? "").trim();
    if (source) sourceSet.add(source);

    if (pipelineFilter && row.pipeline_id !== pipelineFilter) continue;
    if (stageFilterSet && !stageFilterSet.has(row.stage_id)) continue;

    const stageMeta = stageById.get(row.stage_id) ?? {
      name: "",
      color: "#71717a",
      stageType: "active" as const,
    };
    if (statusFilter !== "all") {
      if (statusFilter === "open" && stageMeta.stageType !== "active") continue;
      if (statusFilter === "won" && stageMeta.stageType !== "won") continue;
      if (statusFilter === "lost" && stageMeta.stageType !== "lost") continue;
    }

    if (sourceFilter && source.toLowerCase() !== sourceFilter) continue;

    if (fromMs !== null || toMs !== null) {
      const createdMs = Date.parse(row.created_at);
      if (!Number.isFinite(createdMs)) continue;
      if (fromMs !== null && createdMs < fromMs) continue;
      if (toMs !== null && createdMs > toMs) continue;
    }

    const contactObj = (Array.isArray(row.contact) ? row.contact[0] : row.contact) as Record<string, unknown> | null;
    const name = typeof contactObj?.name === "string" ? contactObj.name.trim() : "";
    const phone = typeof contactObj?.phone === "string" ? contactObj.phone.trim() : "";
    const email = typeof contactObj?.email === "string" ? contactObj.email.trim().toLowerCase() : "";
    const address = typeof contactObj?.address === "string" ? contactObj.address.trim() : "";

    if (requireChannel === "phone" && !phone) continue;
    if (requireChannel === "email" && !email) continue;
    if (requireChannel === "any" && !phone && !email) continue;

    if (!matchesAddressKeywords(address, input.addressQuery)) continue;

    const dealTitle = typeof row.title === "string" ? row.title.trim() : "";
    const sourceLabel = typeof row.source_label === "string" ? row.source_label.trim() : "";
    const notes = typeof row.notes === "string" ? row.notes.trim() : "";

    if (
      !matchesSearchQuery([name, phone, email, dealTitle, address, source, sourceLabel, notes], input.search)
    ) {
      continue;
    }

    const dedupKeys = extractContactDedupKeys({ phone, email });
    const key = dedupKeys[0] ?? (row.contact_id ? `contact:${row.contact_id}` : `deal:${row.id}`);
    builtItems.push({
      key,
      dealId: row.id,
      dealTitle,
      contactId: row.contact_id,
      name: name || phone || email || dealTitle,
      phone,
      email,
      address,
      pipelineId: row.pipeline_id,
      stageId: row.stage_id,
      stageName: stageMeta.name,
      stageColor: stageMeta.color,
      stageType: stageMeta.stageType,
      source,
      sourceLabel,
      createdAt: row.created_at,
      contextNote: buildCrmContextNote({
        dealTitle,
        stageName: stageMeta.name,
        source,
        sourceLabel,
        address,
        notes,
      }),
    });
  }

  const deduped = deduplicateCrmItems(builtItems);
  let excludedCount = 0;
  const finalItems: CrmAudienceItem[] = [];

  for (const item of deduped) {
    const keys = extractContactDedupKeys(item);
    if (exclusions.excludedKeys.size > 0 && keys.some((k) => exclusions.excludedKeys.has(k))) {
      excludedCount += 1;
      continue;
    }
    finalItems.push(item);
  }

  return {
    items: finalItems,
    total: finalItems.length,
    excludedCount,
    pipelines,
    sources: [...sourceSet].sort(),
    pastCampaigns: exclusions.pastCampaigns,
  };
}
