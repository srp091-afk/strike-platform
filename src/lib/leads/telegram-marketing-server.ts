import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildBroadcastPreviewRow,
  buildTelegramReplyMarkup,
  classifyTelegramApiError,
  isMissingTelegramMarketingTableError,
  matchesTelegramAudienceFilter,
  mergeUniqueTags,
  normalizeTags,
  type TelegramAudienceFilter,
  type TelegramBotOption,
  type TelegramBroadcastButton,
  type TelegramBroadcastMediaType,
  type TelegramBroadcastRecord,
  type TelegramClassifiedError,
  type TelegramSubscriberRecord,
  type TelegramSubscriberSource,
} from "@/lib/leads/telegram-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";

const BOT_USERNAME_CACHE_TTL_MS = 10 * 60 * 1000;
const botUsernameCache = new Map<string, { username: string | null; expiresAt: number }>();

export type OwnedTelegramBot = {
  id: string;
  name: string;
  token: string;
  username: string | null;
  isActive: boolean;
};

type AgentBotRow = {
  id: string;
  name: string | null;
  tg_bot_token?: string | null;
  telegram_bot_token?: string | null;
  tg_bot_username?: string | null;
  tg_is_active?: boolean | null;
  telegram_type?: string | null;
};

function resolveBotToken(row: AgentBotRow): string | null {
  const tg = typeof row.tg_bot_token === "string" ? row.tg_bot_token.trim() : "";
  const alt = typeof row.telegram_bot_token === "string" ? row.telegram_bot_token.trim() : "";
  return tg || alt || null;
}

function isBotAgentRow(row: AgentBotRow): boolean {
  if ((row.telegram_type ?? "bot") === "userbot") return false;
  return Boolean(resolveBotToken(row));
}

async function fetchTelegramBotUsername(
  supabase: SupabaseClient,
  agentId: string,
  token: string,
): Promise<string | null> {
  const cached = botUsernameCache.get(agentId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.username;
  }

  let username: string | null = null;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const json = (await response.json().catch(() => null)) as {
      ok?: boolean;
      result?: { username?: string };
    } | null;
    if (response.ok && json?.ok && typeof json.result?.username === "string" && json.result.username.trim()) {
      username = json.result.username.trim().replace(/^@/, "");
      await supabase
        .from("agents")
        .update({ tg_bot_username: username })
        .eq("id", agentId);
    }
  } catch (error) {
    console.warn("[telegram-marketing] getMe failed:", error instanceof Error ? error.message : error);
  }

  botUsernameCache.set(agentId, { username, expiresAt: Date.now() + BOT_USERNAME_CACHE_TTL_MS });
  return username;
}

async function loadAgentBotRows(supabase: SupabaseClient, userId: string): Promise<AgentBotRow[]> {
  const fullSelect = "id, name, tg_bot_token, telegram_bot_token, tg_bot_username, tg_is_active, telegram_type";
  const basicSelect = "id, name, tg_bot_token, tg_bot_username, tg_is_active";

  let query = await supabase
    .from("agents")
    .select(fullSelect)
    .eq("user_id", userId)
    .is("system_role", null)
    .order("created_at", { ascending: false });

  if (query.error && isMissingSystemRoleColumnError(query.error.message)) {
    query = await supabase
      .from("agents")
      .select(fullSelect)
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
  }

  if (query.error && /telegram_bot_token|telegram_type/.test(query.error.message)) {
    query = (await supabase
      .from("agents")
      .select(basicSelect)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })) as unknown as typeof query;
  }

  if (query.error) throw new Error(query.error.message);
  return ((query.data ?? []) as AgentBotRow[]).filter(isBotAgentRow);
}

export async function listUserTelegramBots(userId: string): Promise<{
  bots: TelegramBotOption[];
  migrationPending: boolean;
}> {
  const supabase = createSupabaseAdminClient();
  const rows = await loadAgentBotRows(supabase, userId);

  const resolvedUsernames = new Map<string, string | null>();
  await Promise.all(
    rows.map(async (row) => {
      const saved = typeof row.tg_bot_username === "string" ? row.tg_bot_username.trim().replace(/^@/, "") : "";
      if (saved) {
        resolvedUsernames.set(String(row.id), saved);
        return;
      }
      const token = resolveBotToken(row);
      if (!token) {
        resolvedUsernames.set(String(row.id), null);
        return;
      }
      resolvedUsernames.set(String(row.id), await fetchTelegramBotUsername(supabase, String(row.id), token));
    }),
  );

  let migrationPending = false;
  const activeCounts = new Map<string, number>();
  const totalCounts = new Map<string, number>();

  if (rows.length > 0) {
    const agentIds = rows.map((row) => String(row.id));
    const { data, error } = await supabase
      .from("tg_subscribers")
      .select("agent_id, status")
      .eq("user_id", userId)
      .in("agent_id", agentIds)
      .range(0, 49_999);

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        migrationPending = true;
      } else {
        throw new Error(error.message);
      }
    } else {
      for (const item of data ?? []) {
        const id = String(item.agent_id);
        totalCounts.set(id, (totalCounts.get(id) ?? 0) + 1);
        if (item.status === "active") {
          activeCounts.set(id, (activeCounts.get(id) ?? 0) + 1);
        }
      }
    }
  }

  return {
    migrationPending,
    bots: rows.map((row) => {
      const id = String(row.id);
      return {
        id,
        name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Telegram Bot",
        username: resolvedUsernames.get(id) ?? null,
        isActive: row.tg_is_active === true,
        activeSubscribers: activeCounts.get(id) ?? 0,
        totalSubscribers: totalCounts.get(id) ?? 0,
      };
    }),
  };
}

export async function getOwnedTelegramBot(
  userId: string,
  agentId: string,
): Promise<OwnedTelegramBot | null> {
  const supabase = createSupabaseAdminClient();
  const rows = await loadAgentBotRows(supabase, userId);
  const row = rows.find((item) => String(item.id) === agentId);
  if (!row) return null;
  const token = resolveBotToken(row);
  if (!token) return null;
  let username = typeof row.tg_bot_username === "string" ? row.tg_bot_username.trim().replace(/^@/, "") : "";
  if (!username) {
    username = (await fetchTelegramBotUsername(supabase, String(row.id), token)) ?? "";
  }
  return {
    id: String(row.id),
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Telegram Bot",
    token,
    username: username || null,
    isActive: row.tg_is_active === true,
  };
}

async function findCrmContactIdByTelegramHandle(
  supabase: SupabaseClient,
  userId: string,
  username: string | null | undefined,
): Promise<string | null> {
  const clean = String(username ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!clean) return null;
  try {
    const { data, error } = await supabase
      .from("crm_contacts")
      .select("id")
      .eq("user_id", userId)
      .or(`telegram_handle.ilike.${clean},telegram_handle.ilike.@${clean}`)
      .limit(1)
      .maybeSingle();
    if (error || !data?.id) return null;
    return String(data.id);
  } catch {
    return null;
  }
}

export async function upsertTelegramSubscriber(
  supabase: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    chatId: string;
    username?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    languageCode?: string | null;
    source: TelegramSubscriberSource;
    deepLinkCode?: string | null;
    tags?: readonly string[];
  },
): Promise<{ id: string | null; isNew: boolean; migrationPending?: boolean }> {
  try {
    const chatId = String(input.chatId ?? "").trim();
    if (!chatId) return { id: null, isNew: false };

    const { data: existing, error: lookupError } = await supabase
      .from("tg_subscribers")
      .select("id, tags, status, source, deep_link_code, crm_contact_id")
      .eq("user_id", input.userId)
      .eq("agent_id", input.agentId)
      .eq("chat_id", chatId)
      .maybeSingle();

    if (lookupError) {
      if (isMissingTelegramMarketingTableError(lookupError)) {
        return { id: null, isNew: false, migrationPending: true };
      }
      console.warn("[telegram-marketing] subscriber lookup error:", lookupError.message);
      return { id: null, isNew: false };
    }

    const nowIso = new Date().toISOString();
    const cleanUsername = input.username ? input.username.trim().replace(/^@/, "") || null : null;
    const incomingTags = normalizeTags(input.tags ?? []);

    if (existing?.id) {
      const existingTags = normalizeTags(existing.tags ?? []);
      const nextTags = incomingTags.length > 0 ? mergeUniqueTags(existingTags, incomingTags) : existingTags;
      let crmContactId = typeof existing.crm_contact_id === "string" ? existing.crm_contact_id : null;
      if (!crmContactId && cleanUsername) {
        crmContactId = await findCrmContactIdByTelegramHandle(supabase, input.userId, cleanUsername);
      }

      const patch: Record<string, unknown> = {
        last_interaction_at: nowIso,
        updated_at: nowIso,
        ...(cleanUsername ? { username: cleanUsername } : {}),
        ...(input.firstName ? { first_name: input.firstName.trim().slice(0, 120) } : {}),
        ...(input.lastName ? { last_name: input.lastName.trim().slice(0, 120) } : {}),
        ...(input.languageCode ? { language_code: input.languageCode.trim().slice(0, 16) } : {}),
        ...(existing.status === "blocked" ? { status: "active", blocked_at: null } : {}),
        ...(incomingTags.length > 0 ? { tags: nextTags } : {}),
        ...(input.deepLinkCode ? { deep_link_code: input.deepLinkCode, source: "deep_link" } : {}),
        ...(crmContactId && !existing.crm_contact_id ? { crm_contact_id: crmContactId } : {}),
      };

      const { error: updateError } = await supabase
        .from("tg_subscribers")
        .update(patch)
        .eq("id", existing.id);
      if (updateError && !isMissingTelegramMarketingTableError(updateError)) {
        console.warn("[telegram-marketing] subscriber update error:", updateError.message);
      }
      return { id: String(existing.id), isNew: false };
    }

    const crmContactId = cleanUsername
      ? await findCrmContactIdByTelegramHandle(supabase, input.userId, cleanUsername)
      : null;

    const { data: inserted, error: insertError } = await supabase
      .from("tg_subscribers")
      .upsert(
        {
          user_id: input.userId,
          agent_id: input.agentId,
          chat_id: chatId,
          username: cleanUsername,
          first_name: input.firstName ? input.firstName.trim().slice(0, 120) : null,
          last_name: input.lastName ? input.lastName.trim().slice(0, 120) : null,
          language_code: input.languageCode ? input.languageCode.trim().slice(0, 16) : null,
          status: "active",
          tags: incomingTags,
          source: input.source,
          deep_link_code: input.deepLinkCode ?? null,
          crm_contact_id: crmContactId,
          subscribed_at: nowIso,
          last_interaction_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: "user_id,agent_id,chat_id" },
      )
      .select("id")
      .maybeSingle();

    if (insertError) {
      if (isMissingTelegramMarketingTableError(insertError)) {
        return { id: null, isNew: false, migrationPending: true };
      }
      console.warn("[telegram-marketing] subscriber upsert error:", insertError.message);
      return { id: null, isNew: false };
    }
    return { id: inserted?.id ? String(inserted.id) : null, isNew: Boolean(inserted?.id) };
  } catch (error) {
    if (isMissingTelegramMarketingTableError(error)) {
      return { id: null, isNew: false, migrationPending: true };
    }
    console.warn("[telegram-marketing] subscriber upsert failed:", error instanceof Error ? error.message : error);
    return { id: null, isNew: false };
  }
}

export async function syncSubscribersFromConversations(
  userId: string,
  agentId: string,
): Promise<{ synced: number; totalActive: number; migrationPending: boolean }> {
  const supabase = createSupabaseAdminClient();
  const { data: conversations, error: convError } = await supabase
    .from("conversations")
    .select("external_chat_id, contact_name, created_at, last_message_at, integrations!inner(provider)")
    .eq("user_id", userId)
    .eq("agent_id", agentId)
    .eq("integrations.provider", "telegram")
    .range(0, 9_999);

  if (convError) throw new Error(convError.message);

  const candidates = new Map<
    string,
    {
      chat_id: string;
      first_name: string | null;
      last_name: string | null;
      subscribed_at: string;
      last_interaction_at: string;
    }
  >();

  for (const row of conversations ?? []) {
    const chatId = String(row.external_chat_id ?? "").trim();
    if (!/^-?[0-9]+$/.test(chatId)) continue;
    const rawName = typeof row.contact_name === "string" ? row.contact_name.trim() : "";
    const parts = rawName ? rawName.split(/\s+/) : [];
    const firstName = parts[0] ? parts[0].slice(0, 120) : null;
    const lastName = parts.length > 1 ? parts.slice(1).join(" ").slice(0, 120) : null;
    const nowIso = new Date().toISOString();
    const subscribedAt = typeof row.created_at === "string" ? row.created_at : nowIso;
    const lastAt = typeof row.last_message_at === "string" ? row.last_message_at : subscribedAt;

    const existing = candidates.get(chatId);
    if (!existing || lastAt > existing.last_interaction_at) {
      candidates.set(chatId, {
        chat_id: chatId,
        first_name: firstName,
        last_name: lastName,
        subscribed_at: subscribedAt,
        last_interaction_at: lastAt,
      });
    }
  }

  let synced = 0;
  const rows = [...candidates.values()].map((item) => ({
    user_id: userId,
    agent_id: agentId,
    chat_id: item.chat_id,
    first_name: item.first_name,
    last_name: item.last_name,
    status: "active",
    source: "backfill",
    subscribed_at: item.subscribed_at,
    last_interaction_at: item.last_interaction_at,
  }));

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { data, error } = await supabase
      .from("tg_subscribers")
      .upsert(chunk, { onConflict: "user_id,agent_id,chat_id", ignoreDuplicates: true })
      .select("id");
    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return { synced: 0, totalActive: 0, migrationPending: true };
      }
      throw new Error(error.message);
    }
    synced += (data ?? []).length;
  }

  const { count } = await supabase
    .from("tg_subscribers")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("agent_id", agentId)
    .eq("status", "active");

  return {
    synced,
    totalActive: count ?? 0,
    migrationPending: false,
  };
}

export async function queryAudienceSubscribers(
  userId: string,
  agentId: string,
  filter: TelegramAudienceFilter,
): Promise<TelegramSubscriberRecord[]> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("tg_subscribers")
    .select("*")
    .eq("user_id", userId)
    .eq("agent_id", agentId)
    .eq("status", "active")
    .order("last_interaction_at", { ascending: false })
    .range(0, 49_999);

  if (error) {
    if (isMissingTelegramMarketingTableError(error)) return [];
    throw new Error(error.message);
  }

  return ((data ?? []) as TelegramSubscriberRecord[]).filter((row) =>
    matchesTelegramAudienceFilter(row, filter),
  );
}

export async function sendTelegramBotMessage(
  token: string,
  payload: {
    chatId: string;
    htmlText: string;
    plainText: string;
    mediaType: TelegramBroadcastMediaType;
    mediaUrl?: string | null;
    broadcastId?: string;
    buttons?: readonly TelegramBroadcastButton[];
    customReplyMarkup?: { inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> };
  },
): Promise<{ ok: true; messageId: number | null } | { ok: false; classified: TelegramClassifiedError }> {
  const replyMarkup =
    payload.customReplyMarkup ??
    (payload.broadcastId && payload.buttons && payload.buttons.length > 0
      ? buildTelegramReplyMarkup(payload.broadcastId, payload.buttons)
      : undefined);

  const isMedia = payload.mediaType === "photo" || payload.mediaType === "document";
  const endpoint =
    payload.mediaType === "photo"
      ? "sendPhoto"
      : payload.mediaType === "document"
        ? "sendDocument"
        : "sendMessage";

  const makeBody = (useHtml: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      chat_id: payload.chatId,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    if (isMedia) {
      if (payload.mediaType === "photo") body.photo = payload.mediaUrl;
      else body.document = payload.mediaUrl;
      const caption = useHtml ? payload.htmlText : payload.plainText;
      if (caption) {
        body.caption = caption;
        if (useHtml) body.parse_mode = "HTML";
      }
    } else {
      body.text = useHtml ? payload.htmlText : payload.plainText;
      if (useHtml) body.parse_mode = "HTML";
    }
    return body;
  };

  try {
    let response = await fetch(`https://api.telegram.org/bot${token}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(makeBody(true)),
      signal: AbortSignal.timeout(20_000),
    });
    let json = (await response.json().catch(() => null)) as {
      ok?: boolean;
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
      result?: { message_id?: number };
    } | null;

    if (
      (!response.ok || !json?.ok) &&
      response.status === 400 &&
      /can't parse entities/i.test(json?.description ?? "")
    ) {
      response = await fetch(`https://api.telegram.org/bot${token}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makeBody(false)),
        signal: AbortSignal.timeout(20_000),
      });
      json = (await response.json().catch(() => null)) as typeof json;
    }

    if (response.ok && json?.ok) {
      const msgId = typeof json.result?.message_id === "number" ? json.result.message_id : null;
      return { ok: true, messageId: msgId };
    }

    return {
      ok: false,
      classified: classifyTelegramApiError(response.status, json),
    };
  } catch (error) {
    return {
      ok: false,
      classified: {
        kind: "failed",
        message: error instanceof Error ? error.message : "Network error",
      },
    };
  }
}

export async function ensureTelegramConversationAndRecordBroadcast(
  supabase: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    broadcastId: string;
    subscriberId: string;
    chatId: string;
    contactName: string | null;
    plainText: string;
    externalMessageId?: string;
  },
): Promise<void> {
  try {
    const externalIntegrationId = `tg:${input.agentId}`;
    let integrationId: string | null = null;

    const { data: existingInt } = await supabase
      .from("integrations")
      .select("id")
      .eq("provider", "telegram")
      .eq("external_id", externalIntegrationId)
      .limit(1)
      .maybeSingle();

    if (existingInt?.id) {
      integrationId = String(existingInt.id);
    } else {
      const { data: createdInt } = await supabase
        .from("integrations")
        .insert({
          user_id: input.userId,
          agent_id: input.agentId,
          provider: "telegram",
          name: "Telegram",
          status: "connected",
          external_id: externalIntegrationId,
        })
        .select("id")
        .maybeSingle();
      integrationId = createdInt?.id ? String(createdInt.id) : null;
    }

    if (!integrationId) return;

    let conversationId: string | null = null;
    const { data: existingConv } = await supabase
      .from("conversations")
      .select("id")
      .eq("integration_id", integrationId)
      .eq("external_chat_id", input.chatId)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const preview = (input.plainText || "[Telegram рассылка]").slice(0, 140);

    if (existingConv?.id) {
      conversationId = String(existingConv.id);
      await supabase
        .from("conversations")
        .update({
          last_message_preview: preview,
          last_message_at: nowIso,
          agent_id: input.agentId,
        })
        .eq("id", conversationId);
    } else {
      const { data: createdConv } = await supabase
        .from("conversations")
        .insert({
          user_id: input.userId,
          agent_id: input.agentId,
          integration_id: integrationId,
          external_chat_id: input.chatId,
          contact_name: input.contactName,
          last_message_preview: preview,
          last_message_at: nowIso,
        })
        .select("id")
        .maybeSingle();
      conversationId = createdConv?.id ? String(createdConv.id) : null;
    }

    if (!conversationId) return;

    const extMsgId = input.externalMessageId ?? `tgbc:${input.broadcastId}:${input.subscriberId}`;
    const { data: dup } = await supabase
      .from("messages")
      .select("id")
      .eq("external_message_id", extMsgId)
      .limit(1);
    if (dup && dup.length > 0) return;

    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: input.plainText || "[Telegram рассылка]",
      status: "sent",
      external_message_id: extMsgId,
    });
  } catch (error) {
    console.warn("[telegram-marketing] failed to inject broadcast context:", error instanceof Error ? error.message : error);
  }
}

export async function getOwnedBroadcast(
  userId: string,
  broadcastId: string,
): Promise<TelegramBroadcastRecord | null> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("tg_broadcasts")
    .select("*")
    .eq("id", broadcastId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isMissingTelegramMarketingTableError(error)) return null;
    throw new Error(error.message);
  }
  return data ? buildBroadcastPreviewRow(data as Record<string, unknown>) : null;
}

export async function materializeBroadcastRecipients(
  supabase: SupabaseClient,
  broadcast: TelegramBroadcastRecord,
): Promise<number> {
  const subscribers = await queryAudienceSubscribers(
    broadcast.user_id,
    broadcast.agent_id,
    broadcast.audience_filter,
  );
  if (subscribers.length === 0) return 0;

  const records = subscribers.map((sub) => ({
    broadcast_id: broadcast.id,
    subscriber_id: sub.id,
    chat_id: sub.chat_id,
    status: "pending",
  }));

  for (let i = 0; i < records.length; i += 200) {
    const chunk = records.slice(i, i + 200);
    const { error } = await supabase
      .from("tg_broadcast_recipients")
      .upsert(chunk, { onConflict: "broadcast_id,subscriber_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }

  return subscribers.length;
}
