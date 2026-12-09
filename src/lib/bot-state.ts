import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { handoffPauseUntil, isBotPauseActive, type HandoffDuration } from "@/lib/agent-models";
import { detectBotLoop, readBotPauseReason, type BotPauseReason } from "@/lib/agents/anti-bot";
import { loadAgentAntiBot } from "@/lib/agents/anti-bot-server";

const MARKER_ON = "strike:bot:on";
const MARKER_OFF = "strike:bot:off";
const MARKER_BOT_DETECTED = "strike:bot:off:bot_detected";

export function isBotMarker(content: string) {
  return content === MARKER_ON || content === MARKER_OFF || content === MARKER_BOT_DETECTED;
}

const ID_CHUNK = 80;

/** .in() со всеми id уходит в URL и упирается в лимит заголовков Supabase. */
async function selectInChunks<T>(
  ids: string[],
  query: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const data: T[] = [];
  for (let index = 0; index < ids.length; index += ID_CHUNK) {
    const result = await query(ids.slice(index, index + ID_CHUNK));
    if (result.error) return { data: null, error: result.error };
    data.push(...(result.data ?? []));
  }
  return { data, error: null as { message: string } | null };
}

export async function readBotStates(
  supabase: SupabaseClient,
  conversationIds: string[],
): Promise<Map<string, { active: boolean; pausedReason: BotPauseReason | null }>> {
  const states = new Map<string, { active: boolean; pausedReason: BotPauseReason | null }>();
  if (conversationIds.length === 0) return states;

  const withReason = await selectInChunks<{
    id: string;
    bot_paused_until: string | null;
    bot_paused_reason: string | null;
  }>(conversationIds, (chunk) =>
    supabase.from("conversations").select("id, bot_paused_until, bot_paused_reason").in("id", chunk),
  );

  if (!withReason.error) {
    for (const row of withReason.data ?? []) {
      const active = !isBotPauseActive(row.bot_paused_until);
      states.set(row.id as string, {
        active,
        pausedReason: active ? null : readBotPauseReason(row.bot_paused_reason),
      });
    }
    return states;
  }

  if (!isMissingColumn(withReason.error.message, "bot_paused_reason") && !isMissingColumn(withReason.error.message, "bot_paused_until")) {
    throw new Error(withReason.error.message);
  }

  const flags = await readBotFlags(supabase, conversationIds);
  const pausedIds = conversationIds.filter((id) => flags.get(id) === false);
  const markerReasons = new Map<string, BotPauseReason | null>();

  if (pausedIds.length > 0) {
    const marks = await selectInChunks<{ conversation_id: string; content: string; created_at: string }>(
      pausedIds,
      (chunk) =>
        supabase
          .from("messages")
          .select("conversation_id, content, created_at")
          .in("conversation_id", chunk)
          .eq("role", "system")
          .in("content", [MARKER_ON, MARKER_OFF, MARKER_BOT_DETECTED])
          .order("created_at", { ascending: false }),
    );
    if (!marks.error) {
      for (const row of marks.data ?? []) {
        const id = row.conversation_id as string;
        if (markerReasons.has(id)) continue;
        markerReasons.set(id, row.content === MARKER_BOT_DETECTED ? "bot_detected" : null);
      }
    }
  }

  for (const id of conversationIds) {
    const active = flags.get(id) ?? true;
    states.set(id, {
      active,
      pausedReason: active ? null : (markerReasons.get(id) ?? null),
    });
  }
  return states;
}

export async function readBotFlags(supabase: SupabaseClient, conversationIds: string[]) {
  const flags = new Map<string, boolean>();
  if (conversationIds.length === 0) return flags;

  const paused = await selectInChunks<{ id: string; bot_paused_until: string | null }>(conversationIds, (chunk) =>
    supabase.from("conversations").select("id, bot_paused_until").in("id", chunk),
  );
  if (!paused.error) {
    for (const row of paused.data ?? []) {
      flags.set(row.id as string, !isBotPauseActive(row.bot_paused_until));
    }
    return flags;
  }

  if (!isMissingColumn(paused.error.message, "bot_paused_until")) {
    throw new Error(paused.error.message);
  }

  const column = await selectInChunks<{ id: string; is_bot_active: boolean | null }>(conversationIds, (chunk) =>
    supabase.from("conversations").select("id, is_bot_active").in("id", chunk),
  );
  if (!column.error) {
    for (const row of column.data ?? []) {
      flags.set(row.id as string, row.is_bot_active !== false);
    }
    return flags;
  }

  if (!isMissingColumn(column.error.message, "is_bot_active")) {
    throw new Error(column.error.message);
  }

  const marks = await selectInChunks<{ conversation_id: string; content: string; created_at: string }>(
    conversationIds,
    (chunk) =>
      supabase
        .from("messages")
        .select("conversation_id, content, created_at")
        .in("conversation_id", chunk)
        .eq("role", "system")
        .in("content", [MARKER_ON, MARKER_OFF, MARKER_BOT_DETECTED])
        .order("created_at", { ascending: false }),
  );

  if (marks.error) throw new Error(marks.error.message);

  for (const row of marks.data ?? []) {
    const id = row.conversation_id as string;
    if (flags.has(id)) continue;
    flags.set(id, row.content === MARKER_ON);
  }

  return flags;
}

export async function writeBotFlag(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  active: boolean,
) {
  const until = active ? null : handoffPauseUntil("forever");
  const nowIso = new Date().toISOString();

  // Single round-trip when anti-bot migration columns are present.
  const fullUpdate = await supabase
    .from("conversations")
    .update({
      bot_paused_until: until,
      is_bot_active: active,
      bot_paused_reason: null,
      ...(active ? { bot_resumed_at: nowIso } : {}),
    })
    .eq("id", conversationId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (!fullUpdate.error) {
    if (!fullUpdate.data) return { ok: false as const, error: "Диалог не найден." };
    return { ok: true as const };
  }

  const missingAntiBotCols =
    isMissingColumn(fullUpdate.error.message, "bot_paused_reason") ||
    isMissingColumn(fullUpdate.error.message, "bot_resumed_at");

  if (!missingAntiBotCols && !isMissingColumn(fullUpdate.error.message, "bot_paused_until") && !isMissingColumn(fullUpdate.error.message, "is_bot_active")) {
    return { ok: false as const, error: fullUpdate.error.message };
  }

  // Fallback for databases without bot_paused_reason / bot_resumed_at.
  const update = await supabase
    .from("conversations")
    .update({ bot_paused_until: until, is_bot_active: active })
    .eq("id", conversationId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (!update.error) {
    if (!update.data) return { ok: false as const, error: "Диалог не найден." };
    if (active) {
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        role: "system",
        content: MARKER_ON,
        status: "sent",
      });
    }
    return { ok: true as const };
  }

  if (
    isMissingColumn(update.error.message, "bot_paused_until") ||
    isMissingColumn(update.error.message, "is_bot_active")
  ) {
    const onlyPause = await supabase
      .from("conversations")
      .update({ bot_paused_until: until })
      .eq("id", conversationId)
      .eq("user_id", userId)
      .select("id")
      .maybeSingle();

    if (!onlyPause.error) {
      if (!onlyPause.data) return { ok: false as const, error: "Диалог не найден." };
      if (active) {
        await supabase.from("messages").insert({
          conversation_id: conversationId,
          role: "system",
          content: MARKER_ON,
          status: "sent",
        });
      }
      return { ok: true as const };
    }

    if (!isMissingColumn(onlyPause.error.message, "bot_paused_until")) {
      return { ok: false as const, error: onlyPause.error.message };
    }
  } else {
    return { ok: false as const, error: update.error.message };
  }

  const legacy = await supabase
    .from("conversations")
    .update({ is_bot_active: active })
    .eq("id", conversationId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (!legacy.error) {
    if (!legacy.data) return { ok: false as const, error: "Диалог не найден." };
    if (active) {
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        role: "system",
        content: MARKER_ON,
        status: "sent",
      });
    }
    return { ok: true as const };
  }

  if (!isMissingColumn(legacy.error.message, "is_bot_active")) {
    return { ok: false as const, error: legacy.error.message };
  }

  const owned = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (owned.error) return { ok: false as const, error: owned.error.message };
  if (!owned.data) return { ok: false as const, error: "Диалог не найден." };

  const insert = await supabase.from("messages").insert({
    conversation_id: conversationId,
    role: "system",
    content: active ? MARKER_ON : MARKER_OFF,
    status: "sent",
  });

  if (insert.error) return { ok: false as const, error: insert.error.message };
  return { ok: true as const };
}

function positiveLimit(value: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export async function pauseIfDialogueOverLimit(
  supabase: SupabaseClient,
  conversationId: string,
  limits: { agent: number; client: number; total: number },
) {
  const agentLimit = positiveLimit(limits.agent);
  const clientLimit = positiveLimit(limits.client);
  const totalLimit = positiveLimit(limits.total);
  if (agentLimit === 0 && clientLimit === 0 && totalLimit === 0) return false;

  const needAgent = agentLimit > 0 || (totalLimit > 0 && clientLimit > 0);
  const needClient = clientLimit > 0 || (totalLimit > 0 && agentLimit > 0);
  const [agentCount, clientCount, totalCount] = await Promise.all([
    needAgent ? countMessages(supabase, conversationId, "assistant") : Promise.resolve(0),
    needClient ? countMessages(supabase, conversationId, "user") : Promise.resolve(0),
    !needAgent && !needClient && totalLimit > 0
      ? countMessages(supabase, conversationId, null)
      : Promise.resolve(0),
  ]);
  const total = needAgent || needClient ? agentCount + clientCount : totalCount;

  const overLimit =
    (agentLimit > 0 && agentCount >= agentLimit) ||
    (clientLimit > 0 && clientCount >= clientLimit) ||
    (totalLimit > 0 && total >= totalLimit);
  if (!overLimit) return false;

  await pauseBotForHandoff(supabase, conversationId, "forever");
  return true;
}

async function countMessages(
  supabase: SupabaseClient,
  conversationId: string,
  role: "user" | "assistant" | null,
) {
  let query = supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId);
  query = role ? query.eq("role", role) : query.in("role", ["user", "assistant"]);
  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function pauseBotForHandoff(
  supabase: SupabaseClient,
  conversationId: string,
  duration: HandoffDuration,
  reason: BotPauseReason | null = null,
) {
  const until = handoffPauseUntil(duration);
  const withReason = await supabase
    .from("conversations")
    .update({ bot_paused_until: until, is_bot_active: false, bot_paused_reason: reason })
    .eq("id", conversationId);

  if (!withReason.error) return;
  if (!isMissingColumn(withReason.error.message, "bot_paused_reason") && !isMissingColumn(withReason.error.message, "is_bot_active")) {
    if (isMissingColumn(withReason.error.message, "bot_paused_until")) return;
    throw new Error(withReason.error.message);
  }

  const update = await supabase
    .from("conversations")
    .update({ bot_paused_until: until, is_bot_active: false })
    .eq("id", conversationId);

  if (!update.error) {
    if (reason === "bot_detected") {
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        role: "system",
        content: MARKER_BOT_DETECTED,
        status: "sent",
      });
    }
    return;
  }

  if (!isMissingColumn(update.error.message, "is_bot_active")) {
    if (isMissingColumn(update.error.message, "bot_paused_until")) return;
    throw new Error(update.error.message);
  }

  const retry = await supabase
    .from("conversations")
    .update({ bot_paused_until: until })
    .eq("id", conversationId);
  if (retry.error && !isMissingColumn(retry.error.message, "bot_paused_until")) {
    throw new Error(retry.error.message);
  }

  if (reason === "bot_detected") {
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "system",
      content: MARKER_BOT_DETECTED,
      status: "sent",
    });
  }
}

export async function pauseBotForAntiBot(supabase: SupabaseClient, conversationId: string) {
  await pauseBotForHandoff(supabase, conversationId, "forever", "bot_detected");
}

async function readConversationResumedAt(supabase: SupabaseClient, conversationId: string): Promise<string | null> {
  const res = await supabase
    .from("conversations")
    .select("bot_resumed_at")
    .eq("id", conversationId)
    .maybeSingle();

  if (!res.error) {
    return typeof res.data?.bot_resumed_at === "string" ? res.data.bot_resumed_at : null;
  }
  if (!isMissingColumn(res.error.message, "bot_resumed_at")) {
    throw new Error(res.error.message);
  }

  const mark = await supabase
    .from("messages")
    .select("created_at")
    .eq("conversation_id", conversationId)
    .eq("role", "system")
    .eq("content", MARKER_ON)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (mark.error) return null;
  return typeof mark.data?.created_at === "string" ? mark.data.created_at : null;
}

/**
 * Проверяет историю диалога перед ответом агента: если обнаружен цикл с чужим ботом,
 * автоматически выключает агента в этом диалоге (через тот же флаг, что и тумблер в /chats).
 */
export async function pauseIfBotLoopDetected(
  supabase: SupabaseClient,
  conversationId: string,
  agentId: string,
): Promise<boolean> {
  const settings = await loadAgentAntiBot(supabase, agentId);
  if (!settings.antiBotEnabled) return false;

  const [resumedAt, historyRes] = await Promise.all([
    readConversationResumedAt(supabase, conversationId),
    supabase
      .from("messages")
      .select("role, content, created_at")
      .eq("conversation_id", conversationId)
      .in("role", ["user", "assistant"])
      .order("created_at", { ascending: false })
      .limit(60),
  ]);

  if (historyRes.error) throw new Error(historyRes.error.message);
  const messages = [...(historyRes.data ?? [])].reverse().map((row) => ({
    role: String(row.role),
    content: String(row.content ?? ""),
    createdAt: String(row.created_at ?? ""),
  }));

  const detection = detectBotLoop({
    messages,
    settings,
    resumedAt,
  });

  if (!detection.triggered) return false;

  await pauseBotForAntiBot(supabase, conversationId);
  console.log(`Остановка (анти-бот): диалог ${conversationId} — ${detection.detail}`);
  return true;
}

function isMissingColumn(message: string, column: string) {
  return message.includes(column) && (message.includes("does not exist") || message.includes("schema cache"));
}
