import type { SupabaseClient } from "@supabase/supabase-js";

import { isBotPauseActive } from "@/lib/agent-models";
import { readBotPauseReason, type BotPauseReason } from "@/lib/agents/anti-bot";
import { parseStoredAttachments } from "@/lib/chat-media";
import type { ChatMessage, ChatProvider, ChatThread } from "@/lib/chat-types";
import { getDictionary, type AppLocale } from "@/lib/i18n";
import { integrationProviders } from "@/lib/integration-catalog";

const MARKER_ON = "strike:bot:on";
const MARKER_OFF = "strike:bot:off";
const MARKER_BOT_DETECTED = "strike:bot:off:bot_detected";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DEFAULT_CONVERSATIONS_LIMIT = 40;
export const MAX_CONVERSATIONS_LIMIT = 100;

export type ConversationsPageResult = {
  conversations: ChatThread[];
  hasMore: boolean;
  nextOffset: number | null;
};

export type ConversationsQueryOptions = {
  agentId?: string | null;
  limit?: number;
  offset?: number;
  query?: string | null;
  allowedIds?: readonly string[] | null;
  excludedIds?: readonly string[] | null;
};

export type ChatBotStatusTone = "active" | "paused" | "inactive";

export type ChatBotStatusView = {
  label: string;
  ariaLabel: string;
  tone: ChatBotStatusTone;
};

export function describeChatBotStatus(
  botActive: boolean,
  pausedReason?: BotPauseReason | null,
  locale: AppLocale = "ru",
): ChatBotStatusView {
  const chats = getDictionary(locale).chats;
  if (botActive) {
    return {
      label: chats.botActive,
      ariaLabel: chats.botActive,
      tone: "active",
    };
  }
  if (pausedReason === "bot_detected") {
    return {
      label: chats.botPaused,
      ariaLabel: chats.botPaused,
      tone: "paused",
    };
  }
  return {
    label: chats.botInactive,
    ariaLabel: chats.botInactive,
    tone: "inactive",
  };
}

export function isChatUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isValidIsoTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

export function isBotControlMarker(content: string): boolean {
  return content === MARKER_ON || content === MARKER_OFF || content === MARKER_BOT_DETECTED;
}

export function parseConversationsLimit(raw: string | number | null | undefined): number {
  const num = typeof raw === "number" ? raw : raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_CONVERSATIONS_LIMIT;
  return Math.min(MAX_CONVERSATIONS_LIMIT, Math.floor(num));
}

export function parseConversationsOffset(raw: string | number | null | undefined): number {
  const num = typeof raw === "number" ? raw : raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

export function escapeIlikeSearchTerm(value: string): string {
  const cleaned = value.replace(/[,()"]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.replace(/[\\%_*]/g, (char) => `\\${char}`);
}

export function buildConversationsSearchOr(rawQuery: string | null | undefined): string {
  const trimmed = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 120) : "";
  if (!trimmed) return "";

  const terms: string[] = [];
  const primary = escapeIlikeSearchTerm(trimmed);
  if (primary) terms.push(primary);

  const compact = escapeIlikeSearchTerm(trimmed.replace(/[+\s()\-]/g, ""));
  if (compact && !terms.includes(compact)) terms.push(compact);

  if (terms.length === 0) return "";

  const clauses: string[] = [];
  for (const term of terms) {
    clauses.push(
      `contact_name.ilike.%${term}%`,
      `contact_handle.ilike.%${term}%`,
      `external_chat_id.ilike.%${term}%`,
    );
  }
  return clauses.join(",");
}

export function mergeConversationPages(
  existing: ChatThread[],
  incoming: ChatThread[],
  mode: "poll" | "append",
  keepTailBeyondFirstPage = false,
): ChatThread[] {
  if (mode === "append") {
    if (incoming.length === 0) return existing;
    const seen = new Set(existing.map((thread) => thread.id));
    const extra = incoming.filter((thread) => !seen.has(thread.id));
    return extra.length > 0 ? [...existing, ...extra] : existing;
  }

  if (!keepTailBeyondFirstPage) {
    return incoming;
  }

  const incomingIds = new Set(incoming.map((thread) => thread.id));
  const tail = existing.filter((thread) => !incomingIds.has(thread.id));
  return [...incoming, ...tail];
}

export type BotStatesReader = (
  supabase: SupabaseClient,
  conversationIds: string[],
) => Promise<Map<string, { active: boolean; pausedReason: BotPauseReason | null }>>;

export type ConversationRow = {
  id: string;
  agent_id: string | null;
  contact_name: string | null;
  contact_handle: string | null;
  external_chat_id: string | null;
  last_message_preview: string | null;
  last_message_at: string | null;
  context_cleared_at?: string | null;
  bot_paused_until?: string | null;
  bot_paused_reason?: string | null;
  integrations: unknown;
};

export async function listConversationsPageCore(
  supabase: SupabaseClient,
  userId: string,
  options?: ConversationsQueryOptions,
  deps?: { readBotStates?: BotStatesReader },
): Promise<ConversationsPageResult> {
  if (!userId) return { conversations: [], hasMore: false, nextOffset: null };
  if (options?.allowedIds && options.allowedIds.length === 0) {
    return { conversations: [], hasMore: false, nextOffset: null };
  }

  const limit = parseConversationsLimit(options?.limit);
  const offset = parseConversationsOffset(options?.offset);
  const searchOr = buildConversationsSearchOr(options?.query);

  const { rows: rawRows, hasBotStateColumns } = await loadConversationRows(
    supabase,
    userId,
    options?.agentId,
    { limit, offset, searchOr, allowedIds: options?.allowedIds, excludedIds: options?.excludedIds },
  );

  const hasMore = rawRows.length > limit;
  const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const nextOffset = hasMore ? offset + limit : null;

  if (pageRows.length === 0) {
    return { conversations: [], hasMore: false, nextOffset: null };
  }

  const legacyStates =
    !hasBotStateColumns && deps?.readBotStates
      ? await deps.readBotStates(
          supabase,
          pageRows.map((row) => row.id as string),
        )
      : null;

  const speakers = await loadWidgetOperators(supabase, pageRows);

  const conversations = pageRows.map((row) => {
    const handle = displayHandle(stringValue(row.external_chat_id), stringValue(row.contact_handle));
    const name = stringValue(row.contact_name);
    const id = row.id as string;
    const provider = readProvider(row.integrations);
    const resolvedAgentId = typeof row.agent_id === "string" ? row.agent_id : null;

    let botActive = true;
    let pausedReason: BotPauseReason | null = null;
    if (hasBotStateColumns) {
      botActive = !isBotPauseActive(row.bot_paused_until);
      pausedReason = botActive ? null : readBotPauseReason(row.bot_paused_reason);
    } else if (legacyStates) {
      const state = legacyStates.get(id);
      botActive = state?.active ?? true;
      pausedReason = state?.pausedReason ?? null;
    }

    return {
      id,
      agentId: resolvedAgentId,
      title: name || handle || "Без имени",
      handle,
      provider,
      preview: stringValue(row.last_message_preview),
      lastMessageAt: typeof row.last_message_at === "string" ? row.last_message_at : null,
      botActive,
      pausedReason,
      operatorName: provider === "widget" && resolvedAgentId ? speakers.get(resolvedAgentId) ?? null : null,
    } satisfies ChatThread;
  });

  return { conversations, hasMore, nextOffset };
}

export async function listConversationsCore(
  supabase: SupabaseClient,
  userId: string,
  agentId?: string | null,
  deps?: { readBotStates?: BotStatesReader },
): Promise<ChatThread[]> {
  const result = await listConversationsPageCore(supabase, userId, { agentId }, deps);
  return result.conversations;
}

export async function listMessagesCore(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  options?: { after?: string | null },
): Promise<ChatMessage[]> {
  if (!isChatUuid(conversationId) || !userId) return [];
  const after = options?.after?.trim() || null;

  const runSelect = (cols: string, scopeByUserId: boolean) => {
    let query = supabase.from("messages").select(cols).eq("conversation_id", conversationId);
    if (scopeByUserId) query = query.eq("user_id", userId);
    return after
      ? query.gt("created_at", after).order("created_at", { ascending: true }).limit(200)
      : query.order("created_at", { ascending: false }).limit(200);
  };

  let withAttachments = true;
  let primary = await runSelect("id, role, content, attachments, created_at", true);

  if (primary.error && isMissingColumn(primary.error.message, "attachments")) {
    withAttachments = false;
    primary = await runSelect("id, role, content, created_at", true);
  }

  let data = primary.data;
  if (primary.error) {
    if (!isMissingColumn(primary.error.message, "user_id")) {
      throw new Error(primary.error.message);
    }

    const { data: conversation, error: conversationError } = await supabase
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("user_id", userId)
      .maybeSingle();

    if (conversationError) throw new Error(conversationError.message);
    if (!conversation) return [];

    let fallback = await runSelect(
      withAttachments ? "id, role, content, attachments, created_at" : "id, role, content, created_at",
      false,
    );
    if (fallback.error && withAttachments && isMissingColumn(fallback.error.message, "attachments")) {
      withAttachments = false;
      fallback = await runSelect("id, role, content, created_at", false);
    }
    if (fallback.error) throw new Error(fallback.error.message);
    data = fallback.data;
  }

  const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
  const ordered = after ? rows : [...rows].reverse();

  return ordered
    .map((row) => {
      const id = row.id as string;
      const attachments = withAttachments ? parseStoredAttachments(row.attachments, id) : [];
      const message: ChatMessage = {
        id,
        role: (row.role === "assistant" || row.role === "system" ? row.role : "user") as ChatMessage["role"],
        content: stringValue(row.content),
        createdAt: typeof row.created_at === "string" ? row.created_at : "",
      };
      if (attachments.length > 0) message.attachments = attachments;
      return message;
    })
    .filter(
      (message) =>
        (message.content || (message.attachments && message.attachments.length > 0)) &&
        !isBotControlMarker(message.content),
    );
}

export async function handleChatsGet(
  searchParams: URLSearchParams,
  deps: {
    getEffectiveUserId: () => Promise<string>;
    listConversationsPage?: (options: ConversationsQueryOptions, userId: string) => Promise<ConversationsPageResult>;
    listConversations?: (agentId: string | null, userId: string) => Promise<ChatThread[]>;
    listMessages: (
      conversationId: string,
      userId: string,
      options?: { after?: string | null },
    ) => Promise<ChatMessage[]>;
  },
) {
  const conversationId = searchParams.get("conversation") ?? "";
  const agentId = readAgentFilter(searchParams.get("agentId"));
  const includeFirstParam = searchParams.get("includeFirstMessages");
  const includeFirstMessages = includeFirstParam === "1" || includeFirstParam === "true";
  const messagesAfter = searchParams.get("messagesAfter")?.trim() || null;
  const limit = parseConversationsLimit(searchParams.get("limit"));
  const offset = parseConversationsOffset(searchParams.get("offset"));
  const query = searchParams.get("q")?.trim() || null;

  if (messagesAfter && !isValidIsoTimestamp(messagesAfter)) {
    return {
      status: 400 as const,
      body: { error: "Некорректный параметр messagesAfter." },
    };
  }

  const effectiveUserId = await deps.getEffectiveUserId();
  if (!effectiveUserId) {
    return {
      status: 200 as const,
      body: {
        conversations: [],
        hasMore: false,
        nextOffset: null,
        messages: [],
        activeConversationId: null,
        incremental: false,
      },
    };
  }

  const loadPage = async (): Promise<ConversationsPageResult> => {
    if (deps.listConversationsPage) {
      return deps.listConversationsPage({ agentId, limit, offset, query }, effectiveUserId);
    }
    if (deps.listConversations) {
      const conversations = await deps.listConversations(agentId, effectiveUserId);
      return { conversations, hasMore: false, nextOffset: null };
    }
    return { conversations: [], hasMore: false, nextOffset: null };
  };

  if (conversationId) {
    const [page, messages] = await Promise.all([
      loadPage(),
      deps.listMessages(conversationId, effectiveUserId, { after: messagesAfter }),
    ]);

    return {
      status: 200 as const,
      body: {
        conversations: page.conversations,
        hasMore: page.hasMore,
        nextOffset: page.nextOffset,
        messages,
        activeConversationId: conversationId,
        incremental: Boolean(messagesAfter),
      },
    };
  }

  const page = await loadPage();
  if (includeFirstMessages && offset === 0) {
    const firstId = page.conversations[0]?.id ?? null;
    const messages = firstId ? await deps.listMessages(firstId, effectiveUserId) : [];
    return {
      status: 200 as const,
      body: {
        conversations: page.conversations,
        hasMore: page.hasMore,
        nextOffset: page.nextOffset,
        messages,
        activeConversationId: firstId,
        incremental: false,
      },
    };
  }

  return {
    status: 200 as const,
    body: {
      conversations: page.conversations,
      hasMore: page.hasMore,
      nextOffset: page.nextOffset,
      messages: [],
      activeConversationId: null,
      incremental: false,
    },
  };
}

export async function handleChatMessagesGet(
  conversationId: string,
  searchParams: URLSearchParams,
  deps: {
    getEffectiveUserId: () => Promise<string>;
    listMessages: (
      conversationId: string,
      userId: string,
      options?: { after?: string | null },
    ) => Promise<ChatMessage[]>;
  },
) {
  if (!isChatUuid(conversationId)) {
    return {
      status: 400 as const,
      body: { error: "Диалог не найден." },
    };
  }

  const after = searchParams.get("after")?.trim() || null;
  if (after && !isValidIsoTimestamp(after)) {
    return {
      status: 400 as const,
      body: { error: "Некорректный параметр after." },
    };
  }

  const effectiveUserId = await deps.getEffectiveUserId();
  if (!effectiveUserId) {
    return {
      status: 401 as const,
      body: { error: "Требуется авторизация." },
    };
  }

  const messages = await deps.listMessages(conversationId, effectiveUserId, { after });
  return {
    status: 200 as const,
    body: {
      messages,
      incremental: Boolean(after),
    },
  };
}

function readAgentFilter(value: string | null) {
  if (!value || value === "all") return null;
  return value;
}

async function loadConversationRows(
  supabase: SupabaseClient,
  userId: string,
  agentId: string | null | undefined,
  paging: {
    limit: number;
    offset: number;
    searchOr: string;
    allowedIds?: readonly string[] | null;
    excludedIds?: readonly string[] | null;
  },
): Promise<{ rows: ConversationRow[]; hasBotStateColumns: boolean }> {
  const filter = await agentFilter(supabase, agentId);
  let withReset = true;
  let withBotState = true;
  let result = await conversationQuery(supabase, userId, filter, {
    withReset,
    withBotState,
    ...paging,
  });

  for (let attempt = 0; attempt < 2 && result.error; attempt += 1) {
    const message = result.error.message;
    const missingBotState =
      withBotState && (isMissingColumn(message, "bot_paused_reason") || isMissingColumn(message, "bot_paused_until"));
    const missingReset = withReset && (isMissingColumn(message, "context_cleared_at") || message.includes("context_cleared_at"));
    if (!missingBotState && !missingReset) break;

    if (missingBotState) withBotState = false;
    if (missingReset) withReset = false;
    result = await conversationQuery(supabase, userId, filter, {
      withReset,
      withBotState,
      ...paging,
    });
  }

  if (result.error) throw new Error(result.error.message);

  const rows = ((result.data ?? []) as unknown as ConversationRow[]).filter(
    (row) => !(row.context_cleared_at && !row.last_message_at),
  );
  return { rows, hasBotStateColumns: withBotState };
}

function conversationQuery(
  supabase: SupabaseClient,
  userId: string,
  filter: string,
  options: {
    withReset: boolean;
    withBotState: boolean;
    limit: number;
    offset: number;
    searchOr: string;
    allowedIds?: readonly string[] | null;
    excludedIds?: readonly string[] | null;
  },
) {
  const columns = [
    "id",
    "agent_id",
    "contact_name",
    "contact_handle",
    "external_chat_id",
    "last_message_preview",
    "last_message_at",
  ];
  if (options.withReset) columns.push("context_cleared_at");
  if (options.withBotState) columns.push("bot_paused_until", "bot_paused_reason");
  columns.push("integrations(provider)");

  let query = supabase.from("conversations").select(columns.join(", ")).eq("user_id", userId);
  if (options.allowedIds && options.allowedIds.length > 0) {
    query = query.in("id", [...options.allowedIds.slice(0, 500)]);
  } else if (options.excludedIds && options.excludedIds.length > 0) {
    const safeExcluded = options.excludedIds.filter((id) => isChatUuid(id)).slice(0, 500);
    if (safeExcluded.length > 0) {
      query = query.not("id", "in", `(${safeExcluded.join(",")})`);
    }
  }
  if (options.withReset) {
    query = query.or("context_cleared_at.is.null,last_message_at.not.is.null");
  }
  if (filter) {
    query = query.or(filter);
  }
  if (options.searchOr) {
    query = query.or(options.searchOr);
  }
  return query
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .range(options.offset, options.offset + options.limit);
}

async function agentFilter(supabase: SupabaseClient, agentId?: string | null) {
  if (!agentId || !isChatUuid(agentId)) return "";
  const { data: links, error: linkError } = await supabase.from("integrations").select("id").eq("agent_id", agentId);
  if (linkError) throw new Error(linkError.message);
  const integrationIds = (links ?? []).map((row) => row.id as string).filter((id) => isChatUuid(id));
  const clauses = [`agent_id.eq.${agentId}`];
  if (integrationIds.length > 0) clauses.push(`integration_id.in.(${integrationIds.join(",")})`);
  return clauses.join(",");
}

function readProvider(value: unknown): ChatProvider {
  const record = Array.isArray(value) ? value[0] : value;
  if (!record || typeof record !== "object") return "unknown";
  const provider = "provider" in record ? record.provider : null;
  if (typeof provider === "string" && integrationProviders.includes(provider as (typeof integrationProviders)[number])) {
    return provider as ChatProvider;
  }
  return "unknown";
}

function displayHandle(externalChatId: string, contactHandle: string) {
  const source = contactHandle || externalChatId;
  if (!source) return "";
  const local = source.replace(/@.*/, "");
  const digits = local.replace(/\D/g, "");
  const letters = local.replace(/[^a-z]/gi, "");
  if (letters.length === 0 && digits.length >= 7) return digits;
  return local;
}

/** Имя оператора виджета по агенту. Вызывается только если в выборке есть widget-диалоги. */
async function loadWidgetOperators(supabase: SupabaseClient, rows: ConversationRow[]) {
  const names = new Map<string, string>();
  const widgetAgentIds = [
    ...new Set(
      rows
        .filter((row) => readProvider(row.integrations) === "widget")
        .map((row) => row.agent_id)
        .filter((id): id is string => typeof id === "string" && isChatUuid(id)),
    ),
  ];
  if (widgetAgentIds.length === 0) return names;

  const { data, error } = await supabase
    .from("agents")
    .select("id, widget_operator_name, widget_agent_name")
    .in("id", widgetAgentIds);
  if (error) {
    if (error.message.includes("widget_")) return names;
    throw new Error(error.message);
  }

  for (const row of data ?? []) {
    const operator = stringValue(row.widget_operator_name) || stringValue(row.widget_agent_name);
    if (typeof row.id === "string" && operator) names.set(row.id, operator);
  }
  return names;
}

function stringValue(value: unknown) {
  if (typeof value !== "string") return "";
  return value.replaceAll("\\n", "\n").trim();
}

function isMissingColumn(message: string, column: string) {
  return message.includes(column) && (message.includes("does not exist") || message.includes("schema cache"));
}
