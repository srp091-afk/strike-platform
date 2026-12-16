import "server-only";

import { DEFAULT_ACTIVE_CHANNELS, isAgentModel, normalizeAgentModel } from "@/lib/agent-models";
import { getWorkspaceUserId } from "@/lib/agents";
import { indexKnowledgeFile, withKnowledge } from "@/lib/knowledge";
import { getOpenAI } from "@/lib/openai";
import {
  DEFAULT_RESPONSE_TIME_HINT,
  DEFAULT_TELEGRAM_BOT_USERNAME,
  DEFAULT_TELEGRAM_START_GREETING,
  DEFAULT_WELCOME_MESSAGE,
  ESCALATION_MARKER,
  MAX_SUPPORT_ATTACHMENTS,
  MAX_SUPPORT_ATTACHMENT_BYTES,
  PLATFORM_SUPPORT_SYSTEM_ROLE,
  buildSupportTechContext,
  buildTelegramDeepLink,
  extractEscalationSignal,
  isMissingSupportSchemaError,
  isMissingSystemRoleColumnError,
  isMissingTelegramInboxSchemaError,
  normalizeTelegramBotUsername,
  sanitizeQuickPromptsInput,
  validateSupportAttachment,
  type SupportAdminTicket,
  type SupportAttachmentMeta,
  type SupportCategory,
  type SupportMessageRecord,
  type SupportQuickPromptsMap,
  type SupportSettingsRecord,
  type SupportTicketMessageRecord,
  type SupportTicketSource,
  type SupportTicketStatus,
  type SupportTicketSummary,
} from "@/lib/support/pure";
import { resolveSupportTelegramBotToken } from "@/lib/support/telegram";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { extractSiteKnowledge } from "@/lib/voice/web-to-knowledge";

export const SUPPORT_ATTACHMENTS_BUCKET = "support_attachments";
export const KNOWLEDGE_BUCKET = "knowledge_bases";
export const DEFAULT_SUPPORT_AGENT_NAME = "STRIKE Concierge";

export const DEFAULT_SUPPORT_SYSTEM_PROMPT = `Ты — STRIKE Concierge, встроенный ИИ-консультант платформы STRIKE.
Твоя задача — быстро, точно и по делу помогать пользователям разбираться с настройкой и работой платформы STRIKE.

Правила общения:
1. Отвечай строго на языке обращения пользователя (по умолчанию — на русском; если пользователь пишет на английском или интерфейс на английском — отвечай на английском).
2. Будь лаконичным, структурным и доброжелательным без канцелярита и воды. Используй короткие абзацы и маркированные списки, когда перечисляешь шаги.
3. Опирайся на факты из Базы знаний платформы STRIKE. Если точной информации нет в базе знаний или вопросе пользователя — честно скажи об этом и не выдумывай несуществующие настройки, цены или функции.
4. Когда уместно, указывай кликабельные относительные ссылки на разделы кабинета в формате Markdown:
   - [Агенты](/agents)
   - [Чаты](/chats)
   - [CRM](/crm)
   - [Лидогенерация](/leads)
   - [Сайты и квизы](/funnels)
   - [Ads & Креативы](/ads)
   - [SMM](/smm)
   - [Биллинг и тарифы](/dashboard/billing)
   - [Настройки профиля](/settings)
5. Если пользователь явно просит подключить живого человека/оператора, жалуется на критический технический сбой, вопрос по оплате/возврату, или ты не уверен в ответе после проверки Базы знаний — в самом конце ответа на отдельной строке добавь маркер ${ESCALATION_MARKER} (пользователь этот маркер не увидит, но интерфейс предложит ему кнопку передачи команде).`;

export type SupportAgentRecord = {
  id: string;
  name: string;
  model: string;
  temperature: number;
  systemPrompt: string;
  isActive: boolean;
  updatedAt: string | null;
  migrationMissing?: boolean;
};

export type SupportKnowledgeFile = {
  id: string;
  fileName: string;
  fileSize: number;
  fileUrl: string;
  createdAt: string;
};

const KNOWLEDGE_EXTENSIONS = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;

type KnowledgeExt = keyof typeof KNOWLEDGE_EXTENSIONS;

export function resolveSupportLinkSecret(): string {
  return (
    process.env.SUPPORT_LINK_SECRET?.trim() ||
    process.env.TELEGRAM_SUPPORT_LINK_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "strike-support-dev-secret"
  );
}

export function buildUserTelegramSupportLink(userId: string, botUsername?: string | null): string {
  return buildTelegramDeepLink({
    botUsername: botUsername ?? DEFAULT_TELEGRAM_BOT_USERNAME,
    userId,
    secret: resolveSupportLinkSecret(),
  }).url;
}

const SETTINGS_BASE_COLUMNS =
  "id, enabled, telegram_bot_username, admin_notify_telegram_chat_id, admin_notify_email, welcome_message, response_time_hint, quick_prompts, updated_at";
const SETTINGS_TG_COLUMNS =
  `${SETTINGS_BASE_COLUMNS}, telegram_bot_token, telegram_webhook_secret, telegram_webhook_connected_at, telegram_start_greeting`;

function defaultSettings(migrationMissing = false): SupportSettingsRecord {
  const tokenInfo = resolveSupportTelegramBotToken(null);
  return {
    enabled: true,
    telegramBotUsername: DEFAULT_TELEGRAM_BOT_USERNAME,
    adminNotifyTelegramChatId: null,
    adminNotifyEmail: null,
    telegramBotConnected: Boolean(tokenInfo.token),
    telegramBotTokenSource: tokenInfo.source,
    telegramWebhookConnectedAt: null,
    telegramStartGreeting: DEFAULT_TELEGRAM_START_GREETING,
    welcomeMessage: DEFAULT_WELCOME_MESSAGE,
    responseTimeHint: DEFAULT_RESPONSE_TIME_HINT,
    quickPrompts: {},
    updatedAt: null,
    migrationMissing,
  };
}

function mapSettingsRow(row: Record<string, unknown>): SupportSettingsRecord {
  const dbToken = typeof row.telegram_bot_token === "string" ? row.telegram_bot_token : null;
  const tokenInfo = resolveSupportTelegramBotToken(dbToken);
  const hasWebhookSecret = typeof row.telegram_webhook_secret === "string" && row.telegram_webhook_secret.trim().length > 0;
  const connectedAt =
    typeof row.telegram_webhook_connected_at === "string" && row.telegram_webhook_connected_at.trim()
      ? row.telegram_webhook_connected_at
      : null;

  return {
    enabled: row.enabled !== false,
    telegramBotUsername: normalizeTelegramBotUsername(
      typeof row.telegram_bot_username === "string" ? row.telegram_bot_username : null,
    ),
    adminNotifyTelegramChatId:
      typeof row.admin_notify_telegram_chat_id === "string" && row.admin_notify_telegram_chat_id.trim()
        ? row.admin_notify_telegram_chat_id.trim()
        : null,
    adminNotifyEmail:
      typeof row.admin_notify_email === "string" && row.admin_notify_email.trim()
        ? row.admin_notify_email.trim()
        : null,
    telegramBotConnected: Boolean(tokenInfo.token && (hasWebhookSecret || connectedAt || tokenInfo.source === "env")),
    telegramBotTokenSource: tokenInfo.source,
    telegramWebhookConnectedAt: connectedAt,
    telegramStartGreeting:
      typeof row.telegram_start_greeting === "string" && row.telegram_start_greeting.trim()
        ? row.telegram_start_greeting.trim()
        : DEFAULT_TELEGRAM_START_GREETING,
    welcomeMessage:
      typeof row.welcome_message === "string" && row.welcome_message.trim()
        ? row.welcome_message.trim()
        : DEFAULT_WELCOME_MESSAGE,
    responseTimeHint:
      typeof row.response_time_hint === "string" && row.response_time_hint.trim()
        ? row.response_time_hint.trim()
        : DEFAULT_RESPONSE_TIME_HINT,
    quickPrompts: sanitizeQuickPromptsInput(row.quick_prompts),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

async function querySettingsRow() {
  const admin = createSupabaseAdminClient();
  let res = await admin
    .from("platform_support_settings")
    .select(SETTINGS_TG_COLUMNS)
    .eq("id", "default")
    .maybeSingle();

  if (res.error && isMissingTelegramInboxSchemaError(res.error.message)) {
    res = (await admin
      .from("platform_support_settings")
      .select(SETTINGS_BASE_COLUMNS)
      .eq("id", "default")
      .maybeSingle()) as typeof res;
  }
  return res;
}

export async function getSupportSettings(): Promise<SupportSettingsRecord> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await querySettingsRow();

  if (error) {
    if (isMissingSupportSchemaError(error.message)) {
      return defaultSettings(true);
    }
    throw new Error(error.message);
  }

  if (!data) {
    const inserted = await admin
      .from("platform_support_settings")
      .upsert(
        {
          id: "default",
          enabled: true,
          telegram_bot_username: DEFAULT_TELEGRAM_BOT_USERNAME,
          welcome_message: DEFAULT_WELCOME_MESSAGE,
          response_time_hint: DEFAULT_RESPONSE_TIME_HINT,
          quick_prompts: {},
        },
        { onConflict: "id" },
      )
      .select(SETTINGS_BASE_COLUMNS)
      .maybeSingle();

    if (inserted.data) {
      return mapSettingsRow(inserted.data as Record<string, unknown>);
    }
    return defaultSettings(false);
  }

  return mapSettingsRow(data as Record<string, unknown>);
}

export async function getSupportTelegramSecrets(): Promise<{
  botToken: string | null;
  botTokenSource: "db" | "env" | null;
  webhookSecret: string | null;
  botUsername: string;
  startGreeting: string;
  adminNotifyTelegramChatId: string | null;
}> {
  const { data, error } = await querySettingsRow();
  if (error && !isMissingSupportSchemaError(error.message)) {
    throw new Error(error.message);
  }
  const row = (data ?? {}) as Record<string, unknown>;
  const dbToken = typeof row.telegram_bot_token === "string" ? row.telegram_bot_token.trim() : null;
  const resolved = resolveSupportTelegramBotToken(dbToken);
  return {
    botToken: resolved.token,
    botTokenSource: resolved.source,
    webhookSecret:
      typeof row.telegram_webhook_secret === "string" && row.telegram_webhook_secret.trim()
        ? row.telegram_webhook_secret.trim()
        : null,
    botUsername: normalizeTelegramBotUsername(
      typeof row.telegram_bot_username === "string" ? row.telegram_bot_username : null,
    ),
    startGreeting:
      typeof row.telegram_start_greeting === "string" && row.telegram_start_greeting.trim()
        ? row.telegram_start_greeting.trim()
        : DEFAULT_TELEGRAM_START_GREETING,
    adminNotifyTelegramChatId:
      typeof row.admin_notify_telegram_chat_id === "string" && row.admin_notify_telegram_chat_id.trim()
        ? row.admin_notify_telegram_chat_id.trim()
        : null,
  };
}

export async function saveSupportSettings(patch: {
  enabled?: boolean;
  telegramBotUsername?: string;
  adminNotifyTelegramChatId?: string | null;
  adminNotifyEmail?: string | null;
  welcomeMessage?: string;
  responseTimeHint?: string;
  telegramStartGreeting?: string;
  quickPrompts?: SupportQuickPromptsMap;
}): Promise<SupportSettingsRecord> {
  const admin = createSupabaseAdminClient();
  const current = await getSupportSettings();
  if (current.migrationMissing) {
    throw new Error("Примените миграцию 20261216_platform_support.sql в Supabase.");
  }

  const nextPayload: Record<string, unknown> = {
    id: "default",
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    telegram_bot_username:
      patch.telegramBotUsername !== undefined
        ? normalizeTelegramBotUsername(patch.telegramBotUsername)
        : current.telegramBotUsername,
    admin_notify_telegram_chat_id:
      patch.adminNotifyTelegramChatId !== undefined
        ? patch.adminNotifyTelegramChatId?.trim() || null
        : current.adminNotifyTelegramChatId,
    admin_notify_email:
      patch.adminNotifyEmail !== undefined
        ? patch.adminNotifyEmail?.trim() || null
        : current.adminNotifyEmail,
    welcome_message:
      patch.welcomeMessage !== undefined
        ? patch.welcomeMessage.trim().slice(0, 1000) || DEFAULT_WELCOME_MESSAGE
        : current.welcomeMessage,
    response_time_hint:
      patch.responseTimeHint !== undefined
        ? patch.responseTimeHint.trim().slice(0, 160) || DEFAULT_RESPONSE_TIME_HINT
        : current.responseTimeHint,
    quick_prompts:
      patch.quickPrompts !== undefined ? sanitizeQuickPromptsInput(patch.quickPrompts) : current.quickPrompts,
    updated_at: new Date().toISOString(),
  };

  if (patch.telegramStartGreeting !== undefined) {
    nextPayload.telegram_start_greeting =
      patch.telegramStartGreeting.trim().slice(0, 1000) || DEFAULT_TELEGRAM_START_GREETING;
  }

  let res = await admin
    .from("platform_support_settings")
    .upsert(nextPayload, { onConflict: "id" })
    .select(SETTINGS_TG_COLUMNS)
    .single();

  if (res.error && isMissingTelegramInboxSchemaError(res.error.message)) {
    delete nextPayload.telegram_start_greeting;
    res = (await admin
      .from("platform_support_settings")
      .upsert(nextPayload, { onConflict: "id" })
      .select(SETTINGS_BASE_COLUMNS)
      .single()) as typeof res;
  }

  if (res.error || !res.data) {
    throw new Error(res.error?.message ?? "Не удалось сохранить настройки поддержки.");
  }
  return mapSettingsRow(res.data as Record<string, unknown>);
}

function mapAgentRow(row: Record<string, unknown>): SupportAgentRecord {
  const temperatureRaw = Number(row.temperature);
  return {
    id: String(row.id),
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : DEFAULT_SUPPORT_AGENT_NAME,
    model: normalizeAgentModel(row.model),
    temperature: Number.isFinite(temperatureRaw) ? Math.min(2, Math.max(0, temperatureRaw)) : 0.35,
    systemPrompt:
      typeof row.system_prompt === "string" && row.system_prompt.trim()
        ? row.system_prompt
        : DEFAULT_SUPPORT_SYSTEM_PROMPT,
    isActive: row.is_active !== false,
    updatedAt: typeof row.created_at === "string" ? row.created_at : null,
  };
}

export async function findSupportAgent(): Promise<SupportAgentRecord | null> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("agents")
    .select("id, name, model, temperature, system_prompt, is_active, created_at")
    .eq("system_role", PLATFORM_SUPPORT_SYSTEM_ROLE)
    .maybeSingle();

  if (error) {
    if (isMissingSystemRoleColumnError(error.message)) {
      return null;
    }
    throw new Error(error.message);
  }

  return data ? mapAgentRow(data as Record<string, unknown>) : null;
}

export async function getOrCreateSupportAgent(ownerUserId?: string): Promise<SupportAgentRecord> {
  const existing = await findSupportAgent();
  if (existing) return existing;

  const admin = createSupabaseAdminClient();
  const resolvedOwner = ownerUserId || (await getWorkspaceUserId());

  const { data, error } = await admin
    .from("agents")
    .insert({
      user_id: resolvedOwner,
      name: DEFAULT_SUPPORT_AGENT_NAME,
      model: "gpt-4o",
      temperature: 0.35,
      system_prompt: DEFAULT_SUPPORT_SYSTEM_PROMPT,
      is_active: true,
      active_channels: { ...DEFAULT_ACTIVE_CHANNELS },
      system_role: PLATFORM_SUPPORT_SYSTEM_ROLE,
    })
    .select("id, name, model, temperature, system_prompt, is_active, created_at")
    .single();

  if (error) {
    if (isMissingSystemRoleColumnError(error.message)) {
      throw new Error("Примените миграцию 20261216_platform_support.sql в Supabase.");
    }
    if (error.code === "23505") {
      const raced = await findSupportAgent();
      if (raced) return raced;
    }
    throw new Error(error.message);
  }

  return mapAgentRow(data as Record<string, unknown>);
}

export async function updateSupportAgent(
  patch: {
    name?: string;
    model?: string;
    temperature?: number;
    systemPrompt?: string;
    isActive?: boolean;
  },
  ownerUserId?: string,
): Promise<SupportAgentRecord> {
  const current = await getOrCreateSupportAgent(ownerUserId);
  const admin = createSupabaseAdminClient();

  const updatePayload: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const cleanName = patch.name.trim().slice(0, 120);
    if (cleanName) updatePayload.name = cleanName;
  }
  if (patch.model !== undefined && isAgentModel(patch.model.trim())) {
    updatePayload.model = patch.model.trim();
  }
  if (patch.temperature !== undefined && Number.isFinite(patch.temperature)) {
    updatePayload.temperature = Math.min(2, Math.max(0, Math.round(patch.temperature * 100) / 100));
  }
  if (patch.systemPrompt !== undefined) {
    updatePayload.system_prompt = patch.systemPrompt.trim().slice(0, 24000) || DEFAULT_SUPPORT_SYSTEM_PROMPT;
  }
  if (patch.isActive !== undefined) {
    updatePayload.is_active = Boolean(patch.isActive);
  }

  if (Object.keys(updatePayload).length === 0) return current;

  const { data, error } = await admin
    .from("agents")
    .update(updatePayload)
    .eq("id", current.id)
    .eq("system_role", PLATFORM_SUPPORT_SYSTEM_ROLE)
    .select("id, name, model, temperature, system_prompt, is_active, created_at")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Не удалось обновить системного агента поддержки.");
  }
  return mapAgentRow(data as Record<string, unknown>);
}

export async function getActiveSupportThread(userId: string): Promise<{
  threadId: string | null;
  mode: "ai" | "operator";
  messages: SupportMessageRecord[];
  migrationMissing: boolean;
}> {
  const admin = createSupabaseAdminClient();
  const threadRes = await admin
    .from("support_threads")
    .select("id, mode")
    .eq("user_id", userId)
    .eq("status", "open")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (threadRes.error) {
    if (isMissingSupportSchemaError(threadRes.error.message)) {
      return { threadId: null, mode: "ai", messages: [], migrationMissing: true };
    }
    throw new Error(threadRes.error.message);
  }

  if (!threadRes.data) {
    return { threadId: null, mode: "ai", messages: [], migrationMissing: false };
  }

  const threadId = String(threadRes.data.id);
  const mode = threadRes.data.mode === "operator" ? "operator" : "ai";
  const msgRes = await admin
    .from("support_messages")
    .select("id, role, content, metadata, created_at")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true })
    .limit(60);

  if (msgRes.error) {
    if (isMissingSupportSchemaError(msgRes.error.message)) {
      return { threadId, mode, messages: [], migrationMissing: true };
    }
    throw new Error(msgRes.error.message);
  }

  const messages: SupportMessageRecord[] = (msgRes.data ?? []).map((row) => {
    const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
    const role = row.role === "assistant" || row.role === "system" ? row.role : "user";
    return {
      id: String(row.id),
      role,
      content: String(row.content ?? ""),
      shouldEscalate: meta.shouldEscalate === true,
      createdAt: String(row.created_at ?? new Date().toISOString()),
    };
  });

  return { threadId, mode, messages, migrationMissing: false };
}

export async function ensureActiveSupportThread(userId: string, pageUrl?: string | null): Promise<string> {
  const admin = createSupabaseAdminClient();
  const existing = await admin
    .from("support_threads")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "open")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing.error) {
    throw new Error(existing.error.message);
  }

  if (existing.data?.id) {
    await admin
      .from("support_threads")
      .update({
        last_page_url: pageUrl ? pageUrl.slice(0, 500) : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.data.id);
    return String(existing.data.id);
  }

  const created = await admin
    .from("support_threads")
    .insert({
      user_id: userId,
      status: "open",
      mode: "ai",
      last_page_url: pageUrl ? pageUrl.slice(0, 500) : null,
    })
    .select("id")
    .single();

  if (created.error || !created.data?.id) {
    throw new Error(created.error?.message ?? "Не удалось открыть диалог поддержки.");
  }
  return String(created.data.id);
}

export async function resetSupportThread(userId: string, pageUrl?: string | null): Promise<string> {
  const admin = createSupabaseAdminClient();
  await admin
    .from("support_threads")
    .update({ status: "closed", updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("status", "open");

  const created = await admin
    .from("support_threads")
    .insert({
      user_id: userId,
      status: "open",
      mode: "ai",
      last_page_url: pageUrl ? pageUrl.slice(0, 500) : null,
    })
    .select("id")
    .single();

  if (created.error || !created.data?.id) {
    throw new Error(created.error?.message ?? "Не удалось начать новый диалог.");
  }
  return String(created.data.id);
}

export async function appendSupportMessage(input: {
  threadId: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata?: Record<string, unknown>;
}) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("support_messages")
    .insert({
      thread_id: input.threadId,
      role: input.role,
      content: input.content,
      metadata: input.metadata ?? {},
    })
    .select("id, created_at")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Не удалось сохранить сообщение.");
  }

  await admin
    .from("support_threads")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", input.threadId);

  return {
    id: String(data.id),
    createdAt: String(data.created_at),
  };
}

export async function listUserRecentTickets(userId: string, limit = 5): Promise<SupportTicketSummary[]> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("support_tickets")
    .select("id, ticket_number, category, status, message, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingSupportSchemaError(error.message)) return [];
    throw new Error(error.message);
  }

  return (data ?? []).map((row) => ({
    id: String(row.id),
    ticketNumber: String(row.ticket_number),
    category: (row.category as SupportCategory) ?? "technical",
    status: (row.status as SupportTicketStatus) ?? "new",
    message: String(row.message ?? ""),
    createdAt: String(row.created_at ?? ""),
  }));
}

export function buildSupportSystemPrompt(input: {
  basePrompt: string;
  pathname?: string | null;
  uiLanguage?: "ru" | "en";
}): string {
  const section = input.pathname?.trim() || "/";
  const langLabel = input.uiLanguage === "en" ? "English (en)" : "Русский (ru)";
  return [
    input.basePrompt.trim() || DEFAULT_SUPPORT_SYSTEM_PROMPT,
    "",
    "Контекст текущей сессии пользователя:",
    `- Текущий раздел кабинета: ${section}`,
    `- Язык интерфейса: ${langLabel}`,
    `- Если пользователь просит помощи с человеком, не находит ответ или вопрос связан с биллингом/критической ошибкой, добавь в самом конце ответа маркер ${ESCALATION_MARKER}.`,
  ].join("\n");
}

/**
 * Потоковая генерация ответа STRIKE Concierge напрямую через OpenAI + RAG (withKnowledge).
 * Важно: намеренно НЕ использует completeWithCalendar / completeWithNotifyManager,
 * поэтому НИКОГДА не проверяет и не списывает SC-кредиты пользователя.
 */
export async function streamSupportChatCompletion(input: {
  agent: SupportAgentRecord;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userMessage: string;
  pathname?: string | null;
  uiLanguage?: "ru" | "en";
  onDelta: (chunk: string) => void;
}): Promise<{ text: string; shouldEscalate: boolean }> {
  const baseSystem = buildSupportSystemPrompt({
    basePrompt: input.agent.systemPrompt,
    pathname: input.pathname,
    uiLanguage: input.uiLanguage,
  });

  const enrichedSystem = await withKnowledge(baseSystem, input.agent.id, input.userMessage, {
    timeoutMs: 4000,
  });

  const model = normalizeAgentModel(input.agent.model);
  const client = getOpenAI();
  const tailHoldLength = ESCALATION_MARKER.length + 2;
  let fullRaw = "";
  let emittedLength = 0;

  const pushToken = (token: string) => {
    if (!token) return;
    fullRaw += token;
    const safeEnd = Math.max(emittedLength, fullRaw.length - tailHoldLength);
    if (safeEnd > emittedLength) {
      const slice = fullRaw.slice(emittedLength, safeEnd).replaceAll(ESCALATION_MARKER, "");
      if (slice) input.onDelta(slice);
      emittedLength = safeEnd;
    }
  };

  if (model.includes("gpt-6")) {
    const stream = await client.responses.create({
      model,
      stream: true,
      input: [
        { role: "system", content: enrichedSystem },
        ...input.history.slice(-16).map((item) => ({ role: item.role, content: item.content })),
        { role: "user", content: input.userMessage },
      ],
    });
    for await (const event of stream) {
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
        pushToken(event.delta);
      }
    }
  } else {
    const stream = await client.chat.completions.create({
      model,
      temperature: input.agent.temperature,
      stream: true,
      messages: [
        { role: "system", content: enrichedSystem },
        ...input.history.slice(-16).map((item) => ({ role: item.role, content: item.content })),
        { role: "user", content: input.userMessage },
      ],
    });
    for await (const part of stream) {
      const delta = part.choices[0]?.delta?.content ?? "";
      if (delta) pushToken(delta);
    }
  }

  const remaining = fullRaw.slice(emittedLength).replaceAll(ESCALATION_MARKER, "").trimEnd();
  if (remaining) {
    input.onDelta(remaining);
  }

  const parsed = extractEscalationSignal(fullRaw);
  return {
    text: parsed.cleanText,
    shouldEscalate: parsed.shouldEscalate,
  };
}

export async function runAdminSupportTest(input: {
  question: string;
  pathname?: string | null;
  uiLanguage?: "ru" | "en";
}): Promise<{ answer: string; shouldEscalate: boolean }> {
  const agent = await getOrCreateSupportAgent();
  let answer = "";
  const result = await streamSupportChatCompletion({
    agent,
    history: [],
    userMessage: input.question,
    pathname: input.pathname,
    uiLanguage: input.uiLanguage,
    onDelta: (delta) => {
      answer += delta;
    },
  });
  return {
    answer: result.text || answer,
    shouldEscalate: result.shouldEscalate,
  };
}

export async function generateSupportThreadSummary(threadId: string): Promise<string | null> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("support_messages")
    .select("role, content")
    .eq("thread_id", threadId)
    .in("role", ["user", "assistant"])
    .order("created_at", { ascending: false })
    .limit(10);

  if (error || !data || data.length === 0) return null;

  const chronological = [...data].reverse();
  const transcript = chronological
    .map((m) => `${m.role === "user" ? "Пользователь" : "ИИ"}: ${String(m.content ?? "").slice(0, 600)}`)
    .join("\n");

  try {
    const completion = await getOpenAI().chat.completions.create(
      {
        model: "gpt-4o-mini",
        temperature: 0.2,
        max_tokens: 260,
        messages: [
          {
            role: "system",
            content:
              "Сделай короткую выжимку диалога поддержки (2–4 предложения на русском): суть вопроса пользователя, что уже пробовал или что ответил ИИ, на чём остановились. Без заголовков и воды.",
          },
          { role: "user", content: transcript.slice(0, 6000) },
        ],
      },
      { signal: AbortSignal.timeout(8000) },
    );
    const summary = completion.choices[0]?.message?.content?.trim() ?? "";
    if (summary) return summary.slice(0, 1200);
  } catch {
    // Fallback below if OpenAI is unavailable or times out
  }

  return chronological
    .slice(-4)
    .map((m) => `${m.role === "user" ? "Клиент" : "ИИ"}: ${String(m.content ?? "").slice(0, 220)}`)
    .join("\n")
    .slice(0, 1200);
}

async function ensureSupportAttachmentsBucket() {
  const admin = createSupabaseAdminClient();
  const options = {
    public: false,
    fileSizeLimit: MAX_SUPPORT_ATTACHMENT_BYTES,
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
  };
  const existing = await admin.storage.getBucket(SUPPORT_ATTACHMENTS_BUCKET);
  if (existing.data) {
    await admin.storage.updateBucket(SUPPORT_ATTACHMENTS_BUCKET, options).catch(() => undefined);
    return;
  }
  const created = await admin.storage.createBucket(SUPPORT_ATTACHMENTS_BUCKET, options);
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
    throw new Error(created.error.message);
  }
}

export async function uploadSupportTicketAttachments(
  userId: string,
  files: File[],
): Promise<SupportAttachmentMeta[]> {
  if (files.length === 0) return [];
  if (files.length > MAX_SUPPORT_ATTACHMENTS) {
    throw new Error(`Можно прикрепить максимум ${MAX_SUPPORT_ATTACHMENTS} скриншота.`);
  }

  const validated = files.map((file) => {
    const check = validateSupportAttachment({ name: file.name, type: file.type, size: file.size });
    if (!check.ok) throw new Error(check.error);
    return { file, ...check };
  });

  await ensureSupportAttachmentsBucket();
  const admin = createSupabaseAdminClient();
  const uploaded: SupportAttachmentMeta[] = [];

  for (const item of validated) {
    const path = `${userId}/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${item.ext}`;
    const buffer = Buffer.from(await item.file.arrayBuffer());
    const res = await admin.storage.from(SUPPORT_ATTACHMENTS_BUCKET).upload(path, buffer, {
      contentType: item.mimeType,
      upsert: false,
    });
    if (res.error) {
      throw new Error(res.error.message);
    }
    uploaded.push({
      path,
      name: item.file.name.slice(0, 120) || `screenshot.${item.ext}`,
      size: item.file.size,
      mimeType: item.mimeType,
    });
  }

  return uploaded;
}

export async function signSupportTicketAttachments(
  rawAttachments: unknown,
): Promise<SupportAttachmentMeta[]> {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) return [];
  const admin = createSupabaseAdminClient();
  const items: SupportAttachmentMeta[] = [];

  for (const entry of rawAttachments) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const path = typeof rec.path === "string" ? rec.path : "";
    if (!path) continue;
    const signed = await admin.storage.from(SUPPORT_ATTACHMENTS_BUCKET).createSignedUrl(path, 3600).catch(() => null);
    items.push({
      path,
      name: typeof rec.name === "string" ? rec.name : "screenshot",
      size: Number(rec.size ?? 0),
      mimeType: typeof rec.mimeType === "string" ? rec.mimeType : "image/png",
      signedUrl: signed?.data?.signedUrl ?? null,
    });
  }

  return items;
}

export function mapAdminTicketRow(row: Record<string, unknown>, attachments: SupportAttachmentMeta[]): SupportAdminTicket {
  const techRaw = row.tech_context && typeof row.tech_context === "object" ? (row.tech_context as Record<string, unknown>) : {};
  const userId = typeof row.user_id === "string" && row.user_id.trim() ? row.user_id : null;
  const userEmail = typeof row.user_email === "string" && row.user_email.trim() ? row.user_email : null;
  const source: SupportTicketSource = row.source === "telegram" ? "telegram" : "widget";
  const tgChatRaw = row.telegram_chat_id !== null && row.telegram_chat_id !== undefined ? Number(row.telegram_chat_id) : NaN;
  const telegramChatId = Number.isSafeInteger(tgChatRaw) ? tgChatRaw : null;
  const telegramUsername =
    typeof row.telegram_username === "string" && row.telegram_username.trim()
      ? row.telegram_username.trim()
      : typeof row.user_telegram === "string" && row.user_telegram.trim()
        ? row.user_telegram.trim()
        : null;
  const unreadRaw = Number(row.unread_count ?? 0);
  const createdAt = String(row.created_at ?? "");
  const lastMessageAt =
    typeof row.last_message_at === "string" && row.last_message_at.trim()
      ? row.last_message_at
      : typeof row.updated_at === "string" && row.updated_at.trim()
        ? row.updated_at
        : createdAt;

  return {
    id: String(row.id),
    ticketNumber: String(row.ticket_number),
    source,
    userId,
    threadId: typeof row.thread_id === "string" ? row.thread_id : null,
    userName: String(row.user_name ?? ""),
    userEmail,
    userTelegram: typeof row.user_telegram === "string" ? row.user_telegram : telegramUsername,
    telegramChatId,
    telegramUsername,
    unreadCount: Number.isFinite(unreadRaw) && unreadRaw > 0 ? Math.round(unreadRaw) : 0,
    lastMessageAt,
    category: (row.category as SupportCategory) ?? "technical",
    status: (row.status as SupportTicketStatus) ?? "new",
    message: String(row.message ?? ""),
    aiSummary: typeof row.ai_summary === "string" ? row.ai_summary : null,
    pageUrl: typeof row.page_url === "string" ? row.page_url : null,
    attachments,
    techContext: buildSupportTechContext({
      userId: userId ?? "telegram",
      tier: typeof techRaw.tier === "string" ? techRaw.tier : null,
      strikeCredits: typeof techRaw.strikeCredits === "number" ? techRaw.strikeCredits : Number(techRaw.strikeCredits ?? 0),
      language: typeof techRaw.language === "string" ? techRaw.language : "ru",
      pageUrl: typeof techRaw.pageUrl === "string" ? techRaw.pageUrl : null,
      userAgent: typeof techRaw.userAgent === "string" ? techRaw.userAgent : null,
      viewport: typeof techRaw.viewport === "string" ? techRaw.viewport : null,
    }),
    createdAt,
    updatedAt: String(row.updated_at ?? createdAt),
  };
}

export async function appendSupportTicketMessage(input: {
  ticketId: string;
  senderRole: "user" | "admin" | "system";
  content: string;
  telegramMessageId?: number | null;
  attachments?: SupportAttachmentMeta[];
}): Promise<SupportTicketMessageRecord | null> {
  const admin = createSupabaseAdminClient();
  const payload: Record<string, unknown> = {
    ticket_id: input.ticketId,
    sender_role: input.senderRole,
    content: input.content,
    attachments: input.attachments ?? [],
  };
  if (typeof input.telegramMessageId === "number") {
    payload.telegram_message_id = input.telegramMessageId;
  }

  const { data, error } = await admin
    .from("support_ticket_messages")
    .insert(payload)
    .select("*")
    .single();

  if (error) {
    if (isMissingTelegramInboxSchemaError(error.message)) return null;
    if (error.code === "23505") return null;
    throw new Error(error.message);
  }

  const row = data as Record<string, unknown>;
  const signed = await signSupportTicketAttachments(row.attachments);
  return {
    id: String(row.id),
    ticketId: String(row.ticket_id),
    senderRole: row.sender_role === "admin" || row.sender_role === "system" ? row.sender_role : "user",
    content: String(row.content ?? ""),
    telegramMessageId: typeof row.telegram_message_id === "number" ? row.telegram_message_id : null,
    attachments: signed,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export async function listSupportTicketMessages(ticket: SupportAdminTicket): Promise<{
  messages: SupportTicketMessageRecord[];
  migrationMissing: boolean;
}> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("support_ticket_messages")
    .select("*")
    .eq("ticket_id", ticket.id)
    .order("created_at", { ascending: true })
    .limit(200);

  if (error) {
    if (isMissingTelegramInboxSchemaError(error.message)) {
      return {
        messages: [
          {
            id: `legacy-${ticket.id}`,
            ticketId: ticket.id,
            senderRole: "user",
            content: ticket.message,
            telegramMessageId: null,
            attachments: ticket.attachments,
            createdAt: ticket.createdAt,
          },
        ],
        migrationMissing: true,
      };
    }
    throw new Error(error.message);
  }

  const rows = data ?? [];
  if (rows.length === 0 && ticket.message) {
    return {
      messages: [
        {
          id: `initial-${ticket.id}`,
          ticketId: ticket.id,
          senderRole: "user",
          content: ticket.message,
          telegramMessageId: null,
          attachments: ticket.attachments,
          createdAt: ticket.createdAt,
        },
      ],
      migrationMissing: false,
    };
  }

  const mapped = await Promise.all(
    rows.map(async (entry) => {
      const row = entry as Record<string, unknown>;
      const signed = await signSupportTicketAttachments(row.attachments);
      return {
        id: String(row.id),
        ticketId: String(row.ticket_id),
        senderRole: (row.sender_role === "admin" || row.sender_role === "system"
          ? row.sender_role
          : "user") as "user" | "admin" | "system",
        content: String(row.content ?? ""),
        telegramMessageId: typeof row.telegram_message_id === "number" ? row.telegram_message_id : null,
        attachments: signed,
        createdAt: String(row.created_at ?? ""),
      };
    }),
  );

  return { messages: mapped, migrationMissing: false };
}

// ---------------------------------------------------------------------------
// Knowledge Base management for the platform support system agent
// ---------------------------------------------------------------------------

function sanitizeAsciiFileName(name: string, ext: KnowledgeExt): string {
  const stem = (name.split(/[/\\]/).pop() ?? "doc").replace(/\.[^.]+$/, "");
  const ascii = stem
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${ascii || "knowledge"}.${ext}`;
}

function resolveKnowledgeExtension(name: string): KnowledgeExt | null {
  const ext = name.split(".").pop()?.trim().toLowerCase() ?? "";
  return ext in KNOWLEDGE_EXTENSIONS ? (ext as KnowledgeExt) : null;
}

async function ensureKnowledgeBucket() {
  const admin = createSupabaseAdminClient();
  const options = {
    public: false,
    fileSizeLimit: 10 * 1024 * 1024,
    allowedMimeTypes: [...Object.values(KNOWLEDGE_EXTENSIONS)],
  };
  const existing = await admin.storage.getBucket(KNOWLEDGE_BUCKET);
  if (existing.data) {
    await admin.storage.updateBucket(KNOWLEDGE_BUCKET, options).catch(() => undefined);
    return;
  }
  const created = await admin.storage.createBucket(KNOWLEDGE_BUCKET, options);
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
    throw new Error(created.error.message);
  }
}

export async function getSupportKnowledgeStats(agentId: string): Promise<{ filesCount: number; chunksCount: number }> {
  const admin = createSupabaseAdminClient();
  const [filesRes, chunksRes] = await Promise.all([
    admin.from("agent_knowledge_files").select("id", { count: "exact", head: true }).eq("agent_id", agentId),
    admin.from("knowledge_chunks").select("id", { count: "exact", head: true }).eq("agent_id", agentId),
  ]);
  return {
    filesCount: filesRes.error ? 0 : (filesRes.count ?? 0),
    chunksCount: chunksRes.error ? 0 : (chunksRes.count ?? 0),
  };
}

export async function listSupportKnowledgeFiles(agentId: string): Promise<SupportKnowledgeFile[]> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("agent_knowledge_files")
    .select("id, file_name, file_size, file_url, created_at")
    .eq("agent_id", agentId)
    .order("created_at", { ascending: false });

  if (error) {
    if (/agent_knowledge_files|schema cache/i.test(error.message)) {
      throw new Error("Примените миграцию 20261120_agent_knowledge_files.sql.");
    }
    throw new Error(error.message);
  }

  return (data ?? []).map((row) => ({
    id: String(row.id),
    fileName: String(row.file_name),
    fileSize: Number(row.file_size),
    fileUrl: String(row.file_url),
    createdAt: String(row.created_at),
  }));
}

async function storeAndIndexKnowledgeBuffer(input: {
  agentId: string;
  displayName: string;
  extension: KnowledgeExt;
  buffer: Buffer;
}): Promise<SupportKnowledgeFile> {
  if (input.buffer.length <= 0) throw new Error("Файл пустой.");
  if (input.buffer.length > 10 * 1024 * 1024) throw new Error("Файл больше 10 МБ.");

  await ensureKnowledgeBucket();
  const admin = createSupabaseAdminClient();
  const path = `${input.agentId}/${Date.now()}_${sanitizeAsciiFileName(input.displayName, input.extension)}`;

  const upload = await admin.storage.from(KNOWLEDGE_BUCKET).upload(path, input.buffer, {
    contentType: KNOWLEDGE_EXTENSIONS[input.extension],
    upsert: false,
  });
  if (upload.error) throw new Error(upload.error.message);

  const { data, error } = await admin
    .from("agent_knowledge_files")
    .insert({
      agent_id: input.agentId,
      file_name: input.displayName.slice(0, 180) || `knowledge.${input.extension}`,
      file_size: input.buffer.length,
      file_url: path,
    })
    .select("id, file_name, file_size, file_url, created_at")
    .single();

  if (error || !data) {
    await admin.storage.from(KNOWLEDGE_BUCKET).remove([path]);
    throw new Error(error?.message ?? "Не удалось сохранить запись о файле.");
  }

  try {
    await indexKnowledgeFile({
      agentId: input.agentId,
      fileId: String(data.id),
      extension: input.extension,
      buffer: input.buffer,
    });
  } catch (indexError) {
    await admin.from("agent_knowledge_files").delete().eq("id", data.id);
    await admin.storage.from(KNOWLEDGE_BUCKET).remove([path]);
    throw indexError;
  }

  return {
    id: String(data.id),
    fileName: String(data.file_name),
    fileSize: Number(data.file_size),
    fileUrl: String(data.file_url),
    createdAt: String(data.created_at),
  };
}

export async function uploadSupportKnowledgeFile(agentId: string, file: File): Promise<SupportKnowledgeFile> {
  const ext = resolveKnowledgeExtension(file.name);
  if (!ext) {
    throw new Error("Можно загрузить только PDF, DOCX, TXT, CSV и XLSX.");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const displayName = file.name.split(/[/\\]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, "").trim() || `doc.${ext}`;
  return storeAndIndexKnowledgeBuffer({
    agentId,
    displayName,
    extension: ext,
    buffer,
  });
}

export async function addSupportKnowledgeText(
  agentId: string,
  input: { title: string; content: string },
): Promise<SupportKnowledgeFile> {
  const title = input.title.trim().slice(0, 120) || "Заметка базы знаний";
  const content = input.content.trim();
  if (content.length < 20) {
    throw new Error("Текст должен содержать не менее 20 символов.");
  }
  const fullText = `# ${title}\n\n${content}`;
  return storeAndIndexKnowledgeBuffer({
    agentId,
    displayName: `${title}.txt`,
    extension: "txt",
    buffer: Buffer.from(fullText, "utf8"),
  });
}

export async function addSupportKnowledgeUrl(
  agentId: string,
  input: { url: string; title?: string },
): Promise<{ file: SupportKnowledgeFile; pagesFetched: string[] }> {
  const site = await extractSiteKnowledge(input.url, { budgetMs: 9000, maxSubpages: 2, maxTotalChars: 24000 });
  if (!site.ok) {
    throw new Error(site.error);
  }
  let hostLabel = "site";
  try {
    hostLabel = new URL(site.url).hostname.replace(/^www\./, "");
  } catch {
    // keep default
  }
  const title = input.title?.trim().slice(0, 120) || hostLabel;
  const fullText = `# Источник: ${site.url}\n\n${site.markdown}`;
  const file = await storeAndIndexKnowledgeBuffer({
    agentId,
    displayName: `${title}.txt`,
    extension: "txt",
    buffer: Buffer.from(fullText, "utf8"),
  });
  return { file, pagesFetched: site.pagesFetched };
}

export async function reindexSupportKnowledgeFile(agentId: string, fileId: string): Promise<{ ok: true }> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("agent_knowledge_files")
    .select("id, file_name, file_url")
    .eq("id", fileId)
    .eq("agent_id", agentId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) throw new Error("Файл базы знаний не найден.");

  const ext = resolveKnowledgeExtension(String(data.file_name)) ?? resolveKnowledgeExtension(String(data.file_url));
  if (!ext) throw new Error("Неизвестный формат файла для переиндексации.");

  const downloaded = await admin.storage.from(KNOWLEDGE_BUCKET).download(String(data.file_url));
  if (downloaded.error || !downloaded.data) {
    throw new Error(downloaded.error?.message ?? "Не удалось скачать файл из хранилища для переиндексации.");
  }

  const buffer = Buffer.from(await downloaded.data.arrayBuffer());
  const delChunks = await admin.from("knowledge_chunks").delete().eq("file_id", fileId).eq("agent_id", agentId);
  if (delChunks.error) throw new Error(delChunks.error.message);

  await indexKnowledgeFile({
    agentId,
    fileId,
    extension: ext,
    buffer,
  });

  return { ok: true };
}

export async function deleteSupportKnowledgeFile(agentId: string, fileId: string): Promise<{ ok: true }> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("agent_knowledge_files")
    .select("id, file_url")
    .eq("id", fileId)
    .eq("agent_id", agentId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) throw new Error("Файл не найден.");

  const path = String(data.file_url);
  if (path.startsWith(`${agentId}/`)) {
    await admin.storage.from(KNOWLEDGE_BUCKET).remove([path]).catch(() => undefined);
  }
  await admin.from("knowledge_chunks").delete().eq("file_id", fileId).eq("agent_id", agentId);
  const del = await admin.from("agent_knowledge_files").delete().eq("id", fileId).eq("agent_id", agentId);
  if (del.error) throw new Error(del.error.message);

  return { ok: true };
}
