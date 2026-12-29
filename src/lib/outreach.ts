import "server-only";

import { after } from "next/server";

import { effectiveActiveChannels, readActiveChannels, readTelegramType, telegramChannelLabel } from "@/lib/agent-models";
import { getEffectiveUserId } from "@/lib/account-context";
import { isEvolutionInstance } from "@/lib/evolution-api";
import {
  filterOutreachContacts,
  type OutreachContactStatusFilter,
} from "@/lib/outreach/contact-search";
import { normalizeExactTextVariants } from "@/lib/outreach/exact-text-variants";
import { cancelCampaignQueue, enqueueAt } from "@/lib/outreach-queue";
import { buildDuplicateCampaignPayload } from "@/lib/outreach-reactivation";
import { validateForceActivateCampaignEdit } from "@/lib/outreach-settings-dirty";
import { nextWindowStart, normalizeSchedule, planSendDelays, queueNeedsReplan, zonedDayStart } from "@/lib/outreach-schedule";
import {
  OUTREACH_MAX_ROWS,
  computeRemainingToday,
  readGoogleSheetsConfig,
  readOutreachChannel,
  readOutreachStatus,
  type OutreachAgentOption,
  type OutreachCampaign,
  type OutreachCampaignCard,
  type OutreachCounts,
  type OutreachLog,
  type OutreachLogStatus,
  type OutreachStatus,
} from "@/lib/outreach-types";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const CAMPAIGN_COLUMNS =
  "id, name, agent_id, channel_type, outreach_prompt, min_delay_minutes, max_delay_minutes, daily_limit, status, source_columns, contact_column, website_column, name_column, social_column, message_type, fixed_message, fallback_message, language, delay_mode, fixed_delay_minutes, webhook_url, created_at";

const SCHEDULE_COLUMNS = `${CAMPAIGN_COLUMNS}, work_time_start, work_time_end, timezone`;
const SCHEDULE_COLUMNS_WITH_FLAG = `${SCHEDULE_COLUMNS}, timezone_is_default`;
const SCHEDULE_COLUMNS_FULL = `${SCHEDULE_COLUMNS_WITH_FLAG}, queue_generation`;

function missingScheduleColumn(message: string) {
  return /work_time_start|work_time_end|timezone/.test(message);
}

export function mapCampaign(row: Record<string, unknown>): OutreachCampaign {
  return {
    id: String(row.id),
    name: typeof row.name === "string" && row.name.trim() ? row.name : "Без названия",
    agent_id: typeof row.agent_id === "string" ? row.agent_id : null,
    channel_type: readOutreachChannel(row.channel_type),
    outreach_prompt: typeof row.outreach_prompt === "string" ? row.outreach_prompt : "",
    min_delay_minutes: Number(row.min_delay_minutes ?? 3),
    max_delay_minutes: Number(row.max_delay_minutes ?? 8),
    daily_limit: Number(row.daily_limit ?? 50),
    status: readOutreachStatus(row.status),
    source_columns: Array.isArray(row.source_columns) ? row.source_columns.map(String) : [],
    contact_column: typeof row.contact_column === "string" ? row.contact_column : null,
    website_column: typeof row.website_column === "string" ? row.website_column : null,
    name_column: typeof row.name_column === "string" ? row.name_column : null,
    social_column: typeof row.social_column === "string" ? row.social_column : null,
    message_type: row.message_type === "fixed" ? "fixed" : "ai",
    fixed_message: typeof row.fixed_message === "string" ? row.fixed_message : "",
    exact_text_variants: normalizeExactTextVariants(
      row.exact_text_variants,
      typeof row.fixed_message === "string" ? row.fixed_message : "",
    ),
    fallback_message: typeof row.fallback_message === "string" ? row.fallback_message : "",
    language: typeof row.language === "string" && row.language.trim() ? row.language : "Русский",
    delay_mode: row.delay_mode === "fixed" ? "fixed" : "random",
    fixed_delay_minutes: Number(row.fixed_delay_minutes ?? 5),
    webhook_url: typeof row.webhook_url === "string" ? row.webhook_url : null,
    work_time_start: typeof row.work_time_start === "string" ? row.work_time_start : "00:00",
    work_time_end: typeof row.work_time_end === "string" ? row.work_time_end : "23:59",
    timezone: typeof row.timezone === "string" && row.timezone.trim() ? row.timezone : "UTC",
    timezone_is_default: typeof row.timezone_is_default === "boolean" ? row.timezone_is_default : null,
    queue_generation: typeof row.queue_generation === "number" ? row.queue_generation : 0,
    order_index: typeof row.order_index === "number" ? row.order_index : 0,
    google_sheets_config: readGoogleSheetsConfig(row.google_sheets_config),
    force_activate_agent: row.force_activate_agent === true,
    created_at: typeof row.created_at === "string" ? row.created_at : "",
  };
}

export function mapLog(row: Record<string, unknown>): OutreachLog {
  const data = row.contact_data && typeof row.contact_data === "object" && !Array.isArray(row.contact_data) ? row.contact_data : {};
  const status = row.strike_status === "success" || row.strike_status === "error" ? row.strike_status : "queued";
  return {
    id: String(row.id),
    row_index: Number(row.row_index ?? 0),
    contact_data: Object.fromEntries(Object.entries(data as Record<string, unknown>).map(([key, value]) => [key, String(value ?? "")])),
    strike_status: status as OutreachLogStatus,
    strike_sent_time: typeof row.strike_sent_time === "string" ? row.strike_sent_time : null,
    strike_message: typeof row.strike_message === "string" ? row.strike_message : null,
    strike_error:
      row.strike_error === "processing" || row.strike_error === "scheduled" || typeof row.strike_error !== "string"
        ? null
        : row.strike_error,
    is_processing: row.strike_error === "processing",
  };
}

/** Сессия WhatsApp жива: Evolution — инстанс в open, Green API — сохранены ключи. Тумблер автоответа здесь не участвует. */
function whatsappOutboundReady(agent: { waInstanceId: string | null; waApiToken: string | null; waIsActive: boolean }) {
  const instance = agent.waInstanceId?.trim() ?? "";
  const token = agent.waApiToken?.trim() ?? "";
  if (!instance || !token) return false;
  if (isEvolutionInstance(instance)) return agent.waIsActive;
  return true;
}

export async function listAgentOptions(userIdInput?: string): Promise<OutreachAgentOption[]> {
  const userId = userIdInput ?? (await getEffectiveUserId());
  const supabase = createSupabaseAdminClient();
  const fullSelect =
    "id, name, active_channels, wa_instance_id, wa_api_token, wa_is_active, wa_phone_number, tg_bot_username, telegram_type, telegram_bot_token, telegram_phone, telegram_session, order_index, created_at";
  const withoutOrderSelect =
    "id, name, active_channels, wa_instance_id, wa_api_token, wa_is_active, wa_phone_number, tg_bot_username, telegram_type, telegram_bot_token, telegram_phone, telegram_session, created_at";
  const basicSelect =
    "id, name, active_channels, wa_instance_id, wa_api_token, wa_is_active, wa_phone_number, tg_bot_username, created_at";

  let query = await supabase
    .from("agents")
    .select(fullSelect)
    .eq("user_id", userId)
    .is("system_role", null)
    .order("order_index", { ascending: true })
    .order("created_at", { ascending: false });

  if (query.error && isMissingSystemRoleColumnError(query.error.message)) {
    query = await supabase
      .from("agents")
      .select(fullSelect)
      .eq("user_id", userId)
      .order("order_index", { ascending: true })
      .order("created_at", { ascending: false });
  }

  if (query.error?.message.includes("order_index")) {
    query = (await supabase
      .from("agents")
      .select(withoutOrderSelect)
      .eq("user_id", userId)
      .is("system_role", null)
      .order("created_at", { ascending: false })
      .then(async (res) =>
        res.error && isMissingSystemRoleColumnError(res.error.message)
          ? supabase.from("agents").select(withoutOrderSelect).eq("user_id", userId).order("created_at", { ascending: false })
          : res,
      )) as typeof query;
  }

  if (
    query.error &&
    /telegram_type|telegram_bot_token|telegram_phone|telegram_session/.test(query.error.message)
  ) {
    query = (await supabase
      .from("agents")
      .select(basicSelect)
      .eq("user_id", userId)
      .is("system_role", null)
      .order("created_at", { ascending: false })
      .then(async (res) =>
        res.error && isMissingSystemRoleColumnError(res.error.message)
          ? supabase.from("agents").select(basicSelect).eq("user_id", userId).order("created_at", { ascending: false })
          : res,
      )) as typeof query;
  }

  if (query.error) throw new Error(query.error.message);

  return (query.data ?? []).map((row) => {
    const record = row as Record<string, unknown>;
    const normalized = {
      active_channels: readActiveChannels(record.active_channels),
      waInstanceId: typeof record.wa_instance_id === "string" ? record.wa_instance_id : null,
      waApiToken: typeof record.wa_api_token === "string" ? record.wa_api_token : null,
      waPhoneNumber: typeof record.wa_phone_number === "string" ? record.wa_phone_number : null,
      waIsActive: Boolean(record.wa_is_active),
      telegram_type: "telegram_type" in record ? readTelegramType(record.telegram_type) : ("bot" as const),
      telegram_phone:
        "telegram_phone" in record && typeof record.telegram_phone === "string" ? record.telegram_phone : null,
      telegram_session:
        "telegram_session" in record && typeof record.telegram_session === "string" ? record.telegram_session : null,
      tgBotUsername: typeof record.tg_bot_username === "string" ? record.tg_bot_username : null,
      telegram_bot_token:
        "telegram_bot_token" in record && typeof record.telegram_bot_token === "string"
          ? record.telegram_bot_token
          : null,
    };

    const inboundFlags = effectiveActiveChannels(normalized);
    // Виджет сам не умеет начинать диалог, поэтому для рассылки он не предлагается.
    // WhatsApp для исходящих достаточно подключённой сессии: автоответ на входящие — отдельный тумблер.
    const channels = (["whatsapp", "telegram", "instagram"] as const).filter((channel) =>
      channel === "whatsapp" ? whatsappOutboundReady(normalized) : inboundFlags[channel],
    );
    const accounts: OutreachAgentOption["accounts"] = {};
    if (channels.includes("whatsapp") && normalized.waPhoneNumber?.trim()) {
      const phone = normalized.waPhoneNumber.trim();
      accounts.whatsapp = /^\d+$/.test(phone) ? `+${phone}` : phone;
    }
    const telegram = telegramChannelLabel(normalized);
    if (channels.includes("telegram") && telegram) accounts.telegram = telegram;
    const inbound = channels.filter((channel) => inboundFlags[channel]);
    return { id: String(record.id), name: String(record.name ?? ""), channels, accounts, inbound };
  });
}

export async function countLogs(campaignIds: string[]): Promise<Map<string, OutreachCounts>> {
  const counts = new Map<string, OutreachCounts>(
    campaignIds.map((id) => [
      id,
      { total: 0, sent: 0, failed: 0, sent_today: 0, daily_limit: 0, remaining_today: null },
    ]),
  );
  if (campaignIds.length === 0) return counts;
  const supabase = createSupabaseAdminClient();

  if (campaignIds.length === 1) {
    const campaignId = campaignIds[0];
    const [totalRes, sentRes, failedRes] = await Promise.all([
      supabase.from("outreach_logs").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId),
      supabase
        .from("outreach_logs")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId)
        .eq("strike_status", "success"),
      supabase
        .from("outreach_logs")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId)
        .eq("strike_status", "error"),
    ]);
    if (totalRes.error) throw new Error(totalRes.error.message);
    if (sentRes.error) throw new Error(sentRes.error.message);
    if (failedRes.error) throw new Error(failedRes.error.message);
    const entry = counts.get(campaignId);
    if (entry) {
      entry.total = totalRes.count ?? 0;
      entry.sent = sentRes.count ?? 0;
      entry.failed = failedRes.count ?? 0;
    }
    return counts;
  }

  const { data, error } = await supabase
    .from("outreach_logs")
    .select("campaign_id, strike_status")
    .in("campaign_id", campaignIds)
    .range(0, 49_999);
  if (error) throw new Error(error.message);
  for (const row of data ?? []) {
    const entry = counts.get(String(row.campaign_id));
    if (!entry) continue;
    entry.total += 1;
    if (row.strike_status === "success") entry.sent += 1;
    if (row.strike_status === "error") entry.failed += 1;
  }
  return counts;
}

async function campaignRows(load: (columns: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const full = await load(SCHEDULE_COLUMNS_FULL);
  if (!full.error) return full.data;
  if (!/queue_generation|timezone_is_default|work_time_start|work_time_end|timezone/.test(full.error.message)) throw new Error(full.error.message);
  const withFlag = await load(SCHEDULE_COLUMNS_WITH_FLAG);
  if (!withFlag.error) return withFlag.data;
  if (!/timezone_is_default|work_time_start|work_time_end|timezone/.test(withFlag.error.message)) throw new Error(withFlag.error.message);
  const schedule = await load(SCHEDULE_COLUMNS);
  if (!schedule.error) return schedule.data;
  if (!missingScheduleColumn(schedule.error.message)) throw new Error(schedule.error.message);
  const fallback = await load(CAMPAIGN_COLUMNS);
  if (fallback.error) throw new Error(fallback.error.message);
  return fallback.data;
}

export async function listCampaignCards(userId: string): Promise<OutreachCampaignCard[]> {
  const supabase = createSupabaseAdminClient();
  const data = await campaignRows((columns) =>
    supabase.from("outreach_campaigns").select(columns).eq("user_id", userId).order("created_at", { ascending: false }),
  );
  const campaigns = (Array.isArray(data) ? data : []).map((row) => mapCampaign(row as Record<string, unknown>));
  const [counts, sentToday, nameRows, orderRows, sheetsRows, forceActivateRows, variantsRows] = await Promise.all([
    countLogs(campaigns.map((c) => c.id)),
    countSentToday(campaigns),
    supabase
      .from("agents")
      .select("id, name")
      .eq("user_id", userId)
      .is("system_role", null)
      .then(async (res) =>
        res.error && isMissingSystemRoleColumnError(res.error.message)
          ? supabase.from("agents").select("id, name").eq("user_id", userId)
          : res,
      ),
    // Порядок карточек, конфиг Google Таблиц, флаг реактивации и варианты текста читаются отдельно: graceful fallback до прогона миграций.
    supabase.from("outreach_campaigns").select("id, order_index").eq("user_id", userId),
    supabase.from("outreach_campaigns").select("id, google_sheets_config").eq("user_id", userId),
    supabase.from("outreach_campaigns").select("id, force_activate_agent").eq("user_id", userId),
    supabase.from("outreach_campaigns").select("id, exact_text_variants").eq("user_id", userId),
  ]);
  if (nameRows.error) throw new Error(nameRows.error.message);
  const names = new Map((nameRows.data ?? []).map((agent) => [String(agent.id), String(agent.name ?? "")]));
  const orders = new Map<string, number>(
    orderRows.error ? [] : (orderRows.data ?? []).map((row) => [String(row.id), Number(row.order_index ?? 0)] as const),
  );
  const sheetsMap = new Map(
    sheetsRows.error
      ? []
      : (sheetsRows.data ?? []).map((row) => [String(row.id), readGoogleSheetsConfig(row.google_sheets_config)] as const),
  );
  const forceActivateMap = new Map(
    forceActivateRows.error
      ? []
      : (forceActivateRows.data ?? []).map((row) => [String(row.id), row.force_activate_agent === true] as const),
  );
  const variantsMap = new Map<string, unknown>(
    variantsRows.error
      ? []
      : (variantsRows.data ?? []).map((row) => [String(row.id), row.exact_text_variants] as const),
  );
  return campaigns
    .map((campaign) => {
      const sentTodayCount = sentToday.get(campaign.id) ?? 0;
      const remainingToday = computeRemainingToday(campaign.daily_limit, sentTodayCount);
      const base = counts.get(campaign.id) ?? {
        total: 0,
        sent: 0,
        failed: 0,
        sent_today: 0,
        daily_limit: campaign.daily_limit,
        remaining_today: remainingToday,
      };
      return {
        ...campaign,
        ...base,
        order_index: orders.get(campaign.id) ?? 0,
        google_sheets_config: sheetsMap.get(campaign.id) ?? campaign.google_sheets_config,
        force_activate_agent: forceActivateMap.get(campaign.id) ?? campaign.force_activate_agent,
        exact_text_variants: normalizeExactTextVariants(
          variantsMap.get(campaign.id),
          campaign.fixed_message,
        ),
        sent_today: sentTodayCount,
        daily_limit: campaign.daily_limit,
        remaining_today: remainingToday,
        agent_name: campaign.agent_id ? (names.get(campaign.agent_id) ?? null) : null,
      };
    })
    .sort((a, b) => a.order_index - b.order_index || b.created_at.localeCompare(a.created_at));
}

function oneRow(data: unknown) {
  return data && typeof data === "object" && !Array.isArray(data) ? mapCampaign(data as Record<string, unknown>) : null;
}

export async function getCampaign(userId: string, id: string): Promise<OutreachCampaign | null> {
  const supabase = createSupabaseAdminClient();
  const [data, sheetsRow, forceActivateRow, variantsRow] = await Promise.all([
    campaignRows((columns) =>
      supabase.from("outreach_campaigns").select(columns).eq("id", id).eq("user_id", userId).maybeSingle(),
    ),
    supabase.from("outreach_campaigns").select("google_sheets_config").eq("id", id).eq("user_id", userId).maybeSingle(),
    supabase.from("outreach_campaigns").select("force_activate_agent").eq("id", id).eq("user_id", userId).maybeSingle(),
    supabase.from("outreach_campaigns").select("exact_text_variants").eq("id", id).eq("user_id", userId).maybeSingle(),
  ]);
  const campaign = oneRow(data);
  if (!campaign) return null;
  if (!sheetsRow.error && sheetsRow.data) {
    campaign.google_sheets_config = readGoogleSheetsConfig(sheetsRow.data.google_sheets_config);
  }
  if (!forceActivateRow.error && forceActivateRow.data) {
    campaign.force_activate_agent = forceActivateRow.data.force_activate_agent === true;
  }
  if (!variantsRow.error && variantsRow.data) {
    campaign.exact_text_variants = normalizeExactTextVariants(
      variantsRow.data.exact_text_variants,
      campaign.fixed_message,
    );
  }
  return campaign;
}

/**
 * Обновляет флаг force_activate_agent (только для неактивных кампаний — при status === "active" возвращает 409).
 * Безопасно обрабатывает случай, когда миграция ещё не применена к БД.
 */
export async function updateCampaignForceActivateAgent(
  userId: string,
  id: string,
  enabled: boolean,
): Promise<{ ok: true; force_activate_agent: boolean } | { ok: false; error: string; status?: number }> {
  const campaign = await getCampaign(userId, id);
  if (!campaign) return { ok: false, error: "Кампания не найдена.", status: 404 };
  const allowed = validateForceActivateCampaignEdit(campaign.status);
  if (!allowed.ok) return allowed;

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase
    .from("outreach_campaigns")
    .update({
      force_activate_agent: enabled,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    if (/force_activate_agent/.test(error.message)) {
      if (!enabled) return { ok: true, force_activate_agent: false };
      return {
        ok: false,
        error: "Примените миграцию 20261236_outreach_force_activate_agent.sql, чтобы включить принудительную активацию агента.",
        status: 400,
      };
    }
    return { ok: false, error: error.message, status: 500 };
  }

  return { ok: true, force_activate_agent: enabled };
}

async function getCampaignById(id: string): Promise<OutreachCampaign | null> {
  const supabase = createSupabaseAdminClient();
  const data = await campaignRows((columns) => supabase.from("outreach_campaigns").select(columns).eq("id", id).maybeSingle());
  return oneRow(data);
}

export async function countSentToday(campaigns: Array<Pick<OutreachCampaign, "id" | "timezone">>) {
  const counts = new Map<string, number>(campaigns.map((campaign) => [campaign.id, 0]));
  const active = campaigns.filter((campaign) => campaign.id);
  if (active.length === 0) return counts;
  const supabase = createSupabaseAdminClient();
  await Promise.all(
    active.map(async (campaign) => {
      const since = zonedDayStart(new Date(), normalizeSchedule({ timezone: campaign.timezone }).timezone).toISOString();
      const { count, error } = await supabase
        .from("outreach_logs")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaign.id)
        .eq("strike_status", "success")
        .gte("strike_sent_time", since);
      if (error) throw new Error(error.message);
      counts.set(campaign.id, count ?? 0);
    }),
  );
  return counts;
}

const SCHEDULE_BATCH = 80;
const QUEUE_OVERDUE_MS = 15 * 60 * 1000;

function scheduleSlackMs(campaign: Pick<OutreachCampaign, "min_delay_minutes" | "max_delay_minutes" | "fixed_delay_minutes">) {
  const gap = Math.max(campaign.min_delay_minutes, campaign.max_delay_minutes, campaign.fixed_delay_minutes, 5);
  return (gap + 2) * 60 * 1000;
}

async function clearScheduledLocks(campaignId: string) {
  const supabase = createSupabaseAdminClient();
  const clear = { strike_error: null, dispatch_after: null };
  let result = await supabase
    .from("outreach_logs")
    .update(clear)
    .eq("campaign_id", campaignId)
    .eq("strike_status", "queued")
    .eq("strike_error", "scheduled");
  if (result.error && /dispatch_after/.test(result.error.message)) {
    result = await supabase
      .from("outreach_logs")
      .update({ strike_error: null })
      .eq("campaign_id", campaignId)
      .eq("strike_status", "queued")
      .eq("strike_error", "scheduled");
  }
  return result.error;
}

async function bumpQueueGeneration(campaignId: string): Promise<{ generation: number; won: boolean }> {
  const supabase = createSupabaseAdminClient();
  const current = await supabase.from("outreach_campaigns").select("queue_generation").eq("id", campaignId).maybeSingle();
  if (current.error) {
    if (/queue_generation/.test(current.error.message)) return { generation: 0, won: true };
    throw new Error(current.error.message);
  }
  const previous = Number(current.data?.queue_generation ?? 0);
  const next = previous + 1;
  const updated = await supabase
    .from("outreach_campaigns")
    .update({ queue_generation: next })
    .eq("id", campaignId)
    .eq("queue_generation", previous)
    .select("queue_generation");
  if (updated.error) {
    if (/queue_generation/.test(updated.error.message)) return { generation: 0, won: true };
    throw new Error(updated.error.message);
  }
  if (!updated.data?.length) return { generation: previous, won: false };
  return { generation: Number(updated.data[0].queue_generation), won: true };
}

/**
 * Инвалидирует активный план очереди при паузе/остановке/замене базы:
 * поднимает поколение, отменяет отложенные сообщения в QStash и снимает пометку scheduled.
 */
export async function cancelOutreachCampaignPlan(campaignId: string) {
  let bumped = await bumpQueueGeneration(campaignId);
  if (!bumped.won) bumped = await bumpQueueGeneration(campaignId);
  await cancelCampaignQueue(campaignId);
  await clearScheduledLocks(campaignId);
}

/**
 * Сбрасывает опубликованный план и ставит новый от текущего окна и пояса.
 * Старые задачи отменяются в QStash по метке кампании; если какая-то уже в пути,
 * воркер отбросит её по несовпадению queue_generation.
 */
export async function replanCampaignQueue(
  campaignId: string,
  options?: { force?: boolean },
): Promise<{ queued: number; error?: string; opensAt: string | null }> {
  const campaign = await getCampaignById(campaignId);
  if (!campaign || campaign.status !== "active") return { queued: 0, opensAt: null };
  let bumped = await bumpQueueGeneration(campaignId);
  if (!bumped.won && options?.force) bumped = await bumpQueueGeneration(campaignId);
  if (!bumped.won) return { queued: 0, opensAt: null };
  await cancelCampaignQueue(campaignId);
  const clearError = await clearScheduledLocks(campaignId);
  if (clearError) return { queued: 0, error: clearError.message, opensAt: null };
  return scheduleOpenBatch(campaignId, { generation: bumped.generation, skipHeal: true });
}

/**
 * Если ближайшая задача опаздывает или рассчитана на другое окно, план публикуется заново.
 * Неизвестный срок (старые строки без dispatch_after) сам по себе не сбрасывает живую очередь.
 */
export async function healCampaignQueue(campaign: OutreachCampaign): Promise<boolean> {
  if (campaign.status !== "active") return false;
  const supabase = createSupabaseAdminClient();
  const staleBefore = new Date(Date.now() - QUEUE_OVERDUE_MS).toISOString();
  await supabase
    .from("outreach_logs")
    .update({ strike_error: null, dispatch_after: null })
    .eq("campaign_id", campaign.id)
    .eq("strike_status", "queued")
    .eq("strike_error", "processing")
    .lt("dispatch_after", staleBefore);
  const { count: activeProcessing } = await supabase
    .from("outreach_logs")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id)
    .eq("strike_status", "queued")
    .eq("strike_error", "processing");
  if ((activeProcessing ?? 0) > 0) return false;
  const { data, error } = await supabase
    .from("outreach_logs")
    .select("dispatch_after")
    .eq("campaign_id", campaign.id)
    .eq("strike_status", "queued")
    .eq("strike_error", "scheduled");
  if (error) {
    if (/dispatch_after/.test(error.message)) return false;
    throw new Error(error.message);
  }
  if (!data?.length) return false;
  const known = data
    .map((row) => (typeof row.dispatch_after === "string" ? Date.parse(row.dispatch_after) : Number.NaN))
    .filter((time) => Number.isFinite(time));
  const sentToday = (await countSentToday([campaign])).get(campaign.id) ?? 0;
  const schedule = normalizeSchedule(campaign);
  const next = nextWindowStart(new Date(), schedule, sentToday >= campaign.daily_limit);
  const decision = queueNeedsReplan({
    now: Date.now(),
    earliestDispatchAt: known.length > 0 ? Math.min(...known) : null,
    nextSlot: next.getTime(),
    slackMs: scheduleSlackMs(campaign),
    overdueMs: QUEUE_OVERDUE_MS,
  });
  if (decision !== "late" && decision !== "overdue") return false;
  const result = await replanCampaignQueue(campaign.id);
  if (result.error) console.error(`[outreach] не удалось пересчитать очередь ${campaign.id}: ${result.error}`);
  return !result.error;
}

/**
 * Ставит в очередь ещё не запланированные строки: не больше суточного лимита в сутки
 * и только внутри окна работы. Повторный вызов ничего не дублирует, пока прошлые
 * строки висят в очереди со служебной пометкой scheduled и их срок ещё впереди.
 */
export async function scheduleOpenBatch(
  campaignId: string,
  options?: { generation?: number; skipHeal?: boolean },
): Promise<{ queued: number; error?: string; opensAt: string | null }> {
  const campaign = await getCampaignById(campaignId);
  if (!campaign || campaign.status !== "active") return { queued: 0, opensAt: null };
  if (!options?.skipHeal) {
    const healed = await healCampaignQueue(campaign);
    if (healed) return { queued: 0, opensAt: null };
  }
  const supabase = createSupabaseAdminClient();
  const { count: scheduled, error: scheduledError } = await supabase
    .from("outreach_logs")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("strike_status", "queued")
    .eq("strike_error", "scheduled");
  if (scheduledError) return { queued: 0, error: scheduledError.message, opensAt: null };
  if ((scheduled ?? 0) > 0) return { queued: 0, opensAt: null };

  const { data: waiting, error } = await supabase
    .from("outreach_logs")
    .select("id, row_index")
    .eq("campaign_id", campaignId)
    .eq("strike_status", "queued")
    .is("strike_error", null)
    .order("row_index", { ascending: true })
    .limit(SCHEDULE_BATCH);
  if (error) return { queued: 0, error: error.message, opensAt: null };
  if (!waiting?.length) return { queued: 0, opensAt: null };

  const sentToday = (await countSentToday([campaign])).get(campaignId) ?? 0;
  const schedule = normalizeSchedule({
    workTimeStart: campaign.work_time_start,
    workTimeEnd: campaign.work_time_end,
    timezone: campaign.timezone,
  });
  const delays = planSendDelays({
    count: waiting.length,
    sentToday,
    dailyLimit: campaign.daily_limit,
    delay: {
      mode: campaign.delay_mode,
      minMinutes: campaign.min_delay_minutes,
      maxMinutes: campaign.max_delay_minutes,
      fixedMinutes: campaign.fixed_delay_minutes,
    },
    schedule,
  });
  if (delays.length === 0) return { queued: 0, error: "В режиме работы нет окна для отправки.", opensAt: null };

  const chosen = waiting.slice(0, delays.length);
  const generation = options?.generation ?? campaign.queue_generation;
  const candidates = chosen.map((row, index) => ({
    logId: String(row.id),
    delaySeconds: delays[index] ?? 0,
    due: new Date(Date.now() + (delays[index] ?? 0) * 1000).toISOString(),
  }));
  const marked = await Promise.all(
    candidates.map(async (item) => {
      let result = await supabase
        .from("outreach_logs")
        .update({ strike_error: "scheduled", dispatch_after: item.due })
        .eq("id", item.logId)
        .eq("strike_status", "queued")
        .is("strike_error", null)
        .select("id");
      if (result.error && /dispatch_after/.test(result.error.message)) {
        result = await supabase
          .from("outreach_logs")
          .update({ strike_error: "scheduled" })
          .eq("id", item.logId)
          .eq("strike_status", "queued")
          .is("strike_error", null)
          .select("id");
      }
      if (result.error) return { item, error: result.error.message };
      return { item, error: null, taken: (result.data ?? []).length > 0 };
    }),
  );
  const markError = marked.find((entry) => entry.error)?.error;
  if (markError) return { queued: 0, error: markError, opensAt: null };
  const items = marked.filter((entry) => "taken" in entry && entry.taken).map((entry) => entry.item);
  if (items.length === 0) return { queued: 0, opensAt: null };

  const result = await enqueueAt(
    items.map((item) => ({ logId: item.logId, delaySeconds: item.delaySeconds, dueAt: item.due })),
    { campaignId, generation },
  );
  if (result.queued < items.length) {
    const unpublished = items.slice(result.queued).map((item) => item.logId);
    let rollback = await supabase
      .from("outreach_logs")
      .update({ strike_error: null, dispatch_after: null })
      .in("id", unpublished)
      .eq("strike_error", "scheduled");
    if (rollback.error && /dispatch_after/.test(rollback.error.message)) {
      rollback = await supabase.from("outreach_logs").update({ strike_error: null }).in("id", unpublished).eq("strike_error", "scheduled");
    }
  }
  const firstDelay = items[0]?.delaySeconds ?? 0;
  return {
    queued: result.queued,
    error: result.error,
    opensAt: firstDelay > 15 ? new Date(Date.now() + firstDelay * 1000).toISOString() : null,
  };
}

/** Случайная строка базы кампании (для тестовой генерации). */
export async function getRandomLog(campaignId: string): Promise<OutreachLog | null> {
  const supabase = createSupabaseAdminClient();
  const { count, error } = await supabase
    .from("outreach_logs")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId);
  if (error) throw new Error(error.message);
  if (!count) return null;
  const offset = Math.floor(Math.random() * count);
  const { data, error: rowError } = await supabase
    .from("outreach_logs")
    .select("id, row_index, contact_data, strike_status, strike_sent_time, strike_message, strike_error")
    .eq("campaign_id", campaignId)
    .order("row_index", { ascending: true })
    .range(offset, offset);
  if (rowError) throw new Error(rowError.message);
  return data?.[0] ? mapLog(data[0] as Record<string, unknown>) : null;
}

export async function listLogs(campaignId: string, limit = 500): Promise<OutreachLog[]> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("outreach_logs")
    .select("id, row_index, contact_data, strike_status, strike_sent_time, strike_message, strike_error")
    .eq("campaign_id", campaignId)
    .order("row_index", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => mapLog(row as Record<string, unknown>));
}

/** Loads all campaign logs in 1000-row pages (bypassing PostgREST's default 1000-row cap). */
export async function listAllLogs(campaignId: string, maxRows = OUTREACH_MAX_ROWS): Promise<OutreachLog[]> {
  const supabase = createSupabaseAdminClient();
  const pageSize = 1000;
  const collected: OutreachLog[] = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const end = Math.min(offset + pageSize - 1, maxRows - 1);
    const { data, error } = await supabase
      .from("outreach_logs")
      .select("id, row_index, contact_data, strike_status, strike_sent_time, strike_message, strike_error")
      .eq("campaign_id", campaignId)
      .order("row_index", { ascending: true })
      .range(offset, end);
    if (error) throw new Error(error.message);
    const rows = (data ?? []).map((row) => mapLog(row as Record<string, unknown>));
    collected.push(...rows);
    if (rows.length < end - offset + 1) break;
  }
  return collected;
}

async function nextDispatchAt(campaignId: string) {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("outreach_logs")
    .select("dispatch_after")
    .eq("campaign_id", campaignId)
    .eq("strike_status", "queued")
    .eq("strike_error", "scheduled")
    .not("dispatch_after", "is", null)
    .order("dispatch_after", { ascending: true })
    .limit(1);
  if (error) return null;
  const value = data?.[0]?.dispatch_after;
  return typeof value === "string" ? value : null;
}

const HEAL_THROTTLE_MS = 45_000;
const lastHealTriggeredAt = new Map<string, number>();

function triggerBackgroundHeal(campaign: OutreachCampaign) {
  if (campaign.status !== "active") return;
  const now = Date.now();
  const previous = lastHealTriggeredAt.get(campaign.id) ?? 0;
  if (now - previous < HEAL_THROTTLE_MS) return;
  lastHealTriggeredAt.set(campaign.id, now);

  const run = () =>
    healCampaignQueue(campaign).catch((error) => {
      console.error(
        `[outreach] фоновый пересчёт очереди ${campaign.id}:`,
        error instanceof Error ? error.message : error,
      );
    });

  try {
    after(run);
  } catch {
    void run();
  }
}

/** Состояние для страницы кампании и поллинга мониторинга. */
export async function loadCampaignState(
  userId: string,
  id: string,
  options?: { logsLimit?: number; query?: string; statusFilter?: OutreachContactStatusFilter },
) {
  const campaign = await getCampaign(userId, id);
  if (!campaign) return null;
  if (campaign.status === "active") triggerBackgroundHeal(campaign);
  const logsLimit = options?.logsLimit ?? 500;
  const query = options?.query?.trim() ?? "";
  const statusFilter: OutreachContactStatusFilter = options?.statusFilter ?? "all";
  const hasFilter = query.length > 0 || statusFilter !== "all";

  const [rawLogs, counts, sentToday, nextDispatch] = await Promise.all([
    hasFilter ? listAllLogs(id) : listLogs(id, logsLimit),
    countLogs([id]),
    countSentToday([campaign]),
    nextDispatchAt(id),
  ]);
  const sentTodayCount = sentToday.get(id) ?? 0;
  const remainingToday = computeRemainingToday(campaign.daily_limit, sentTodayCount);
  const base = counts.get(id) ?? {
    total: 0,
    sent: 0,
    failed: 0,
    sent_today: 0,
    daily_limit: campaign.daily_limit,
    remaining_today: remainingToday,
  };
  const filteredLogs = hasFilter ? filterOutreachContacts(rawLogs, query, statusFilter) : rawLogs;
  const matchedCount = hasFilter ? filteredLogs.length : base.total;
  const logs = hasFilter ? filteredLogs.slice(0, logsLimit) : filteredLogs;
  return {
    campaign,
    logs,
    matchedCount,
    logsComplete: hasFilter ? filteredLogs.length <= logsLimit : logs.length >= base.total,
    nextDispatchAt: nextDispatch,
    counts: {
      ...base,
      sent_today: sentTodayCount,
      daily_limit: campaign.daily_limit,
      remaining_today: remainingToday,
    },
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeleteQueuedContactResult =
  | {
      ok: true;
      deletedId: string;
      campaignStatus: OutreachStatus;
      counts: OutreachCounts;
      nextDispatchAt: string | null;
    }
  | {
      ok: false;
      status: 404 | 409;
      code: "campaign_not_found" | "contact_not_found" | "contact_already_processed";
      error: string;
      currentStatus?: string;
    };

/**
 * Atomically deletes a single contact from `outreach_logs` strictly while it is unprocessed in queue
 * (`strike_status = 'queued'` AND not actively claimed by the worker via `strike_error = 'processing'`).
 * Recomputes KPI counts and keeps active campaign queue/status consistent if the last queued contact was removed.
 */
export async function deleteQueuedOutreachContact(
  userId: string,
  campaignId: string,
  contactId: string,
): Promise<DeleteQueuedContactResult> {
  const campaign = await getCampaign(userId, campaignId);
  if (!campaign) {
    return { ok: false, status: 404, code: "campaign_not_found", error: "Кампания не найдена." };
  }
  if (!UUID_RE.test(contactId)) {
    return { ok: false, status: 404, code: "contact_not_found", error: "Контакт не найден." };
  }

  const supabase = createSupabaseAdminClient();
  const { data: deleted, error: deleteError } = await supabase
    .from("outreach_logs")
    .delete()
    .eq("id", contactId)
    .eq("campaign_id", campaignId)
    .eq("strike_status", "queued")
    .or("strike_error.is.null,strike_error.neq.processing")
    .select("id");
  if (deleteError) throw new Error(deleteError.message);

  if (!deleted || deleted.length === 0) {
    const { data: existing, error: existingError } = await supabase
      .from("outreach_logs")
      .select("id, strike_status, strike_error")
      .eq("id", contactId)
      .eq("campaign_id", campaignId)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (!existing) {
      return { ok: false, status: 404, code: "contact_not_found", error: "Контакт не найден." };
    }
    return {
      ok: false,
      status: 409,
      code: "contact_already_processed",
      error: "Контакт уже обработан или отправляется — удалить нельзя.",
      currentStatus:
        existing.strike_error === "processing" ? "processing" : String(existing.strike_status ?? ""),
    };
  }

  const [countsMap, sentTodayMap] = await Promise.all([
    countLogs([campaignId]),
    countSentToday([campaign]),
  ]);
  const sentTodayCount = sentTodayMap.get(campaignId) ?? 0;
  const remainingToday = computeRemainingToday(campaign.daily_limit, sentTodayCount);
  const base = countsMap.get(campaignId) ?? {
    total: 0,
    sent: 0,
    failed: 0,
    sent_today: 0,
    daily_limit: campaign.daily_limit,
    remaining_today: remainingToday,
  };

  let nextCampaignStatus: OutreachStatus = campaign.status;
  if (campaign.status === "active") {
    const countQueuedMarker = async (marker: "scheduled" | "processing" | null) => {
      const q = supabase
        .from("outreach_logs")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId)
        .eq("strike_status", "queued");
      const { count, error } = await (marker ? q.eq("strike_error", marker) : q.is("strike_error", null));
      if (error) throw new Error(error.message);
      return count ?? 0;
    };
    const [scheduledLeft, waitingLeft, processingLeft] = await Promise.all([
      countQueuedMarker("scheduled"),
      countQueuedMarker(null),
      countQueuedMarker("processing"),
    ]);
    if (scheduledLeft === 0 && waitingLeft === 0 && processingLeft === 0) {
      nextCampaignStatus = base.sent + base.failed > 0 ? "completed" : "draft";
      await supabase
        .from("outreach_campaigns")
        .update({ status: nextCampaignStatus, updated_at: new Date().toISOString() })
        .eq("id", campaignId)
        .eq("user_id", userId);
      await cancelOutreachCampaignPlan(campaignId);
    } else if (scheduledLeft === 0 && processingLeft === 0 && waitingLeft > 0) {
      await scheduleOpenBatch(campaignId);
    }
  }

  const nextDispatch = await nextDispatchAt(campaignId);
  return {
    ok: true,
    deletedId: contactId,
    campaignStatus: nextCampaignStatus,
    counts: {
      ...base,
      sent_today: sentTodayCount,
      daily_limit: campaign.daily_limit,
      remaining_today: remainingToday,
    },
    nextDispatchAt: nextDispatch,
  };
}

const COPY_SUFFIX_RE = /\s*\(Копия(?:\s+(\d+))?\)$/i;

function nextCopyName(sourceName: string, existingNames: string[]): string {
  const trimmed = sourceName.trim() || "Кампания";
  const match = COPY_SUFFIX_RE.exec(trimmed);
  const rawBase = trimmed.replace(COPY_SUFFIX_RE, "").trim();
  const base = rawBase.slice(0, 105) || "Кампания";
  const taken = new Set(existingNames.map((item) => item.trim().toLowerCase()));

  if (!match) {
    const first = `${base} (Копия)`.slice(0, 120);
    if (!taken.has(first.toLowerCase())) return first;
  }

  const parsedNum = match?.[1] ? Number(match[1]) : 1;
  const start = match ? Math.max(2, parsedNum + 1) : 2;
  for (let index = start; index < 10_000; index += 1) {
    const candidate = `${base} (Копия ${index})`.slice(0, 120);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base.slice(0, 95)} (Копия ${Date.now()})`;
}

/** Дублирует кампанию со всеми настройками, но с пустой базой контактов и начальным статусом draft. */
export async function duplicateCampaignRecord(userId: string, sourceId: string): Promise<OutreachCampaignCard | null> {
  const source = await getCampaign(userId, sourceId);
  if (!source) return null;

  const supabase = createSupabaseAdminClient();
  const { data: existingRows, error: listError } = await supabase
    .from("outreach_campaigns")
    .select("id, name, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (listError) throw new Error(listError.message);

  const name = nextCopyName(
    source.name,
    (existingRows ?? []).map((row) => String(row.name ?? "")),
  );

  const fullPayload = buildDuplicateCampaignPayload({ userId, name, source });

  let payload = { ...fullPayload };
  let inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  if (inserted.error && /exact_text_variants/.test(inserted.error.message)) {
    const rest = { ...payload };
    delete rest.exact_text_variants;
    payload = rest;
    inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  }
  if (inserted.error && /force_activate_agent/.test(inserted.error.message)) {
    const rest = { ...payload };
    delete rest.force_activate_agent;
    payload = rest;
    inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  }
  if (inserted.error && /google_sheets_config/.test(inserted.error.message)) {
    const rest = { ...payload };
    delete rest.google_sheets_config;
    payload = rest;
    inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  }
  if (inserted.error && /queue_generation/.test(inserted.error.message)) {
    const rest = { ...payload };
    delete rest.queue_generation;
    payload = rest;
    inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  }
  if (inserted.error && /timezone_is_default/.test(inserted.error.message)) {
    const rest = { ...payload };
    delete rest.timezone_is_default;
    payload = rest;
    inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  }
  if (inserted.error && /work_time_start|work_time_end|timezone/.test(inserted.error.message)) {
    const rest = { ...payload };
    delete rest.work_time_start;
    delete rest.work_time_end;
    delete rest.timezone;
    payload = rest;
    inserted = await supabase.from("outreach_campaigns").insert(payload).select("*").single();
  }
  if (inserted.error || !inserted.data) {
    throw new Error(inserted.error?.message ?? "Не удалось дублировать кампанию.");
  }

  const created = mapCampaign(inserted.data as Record<string, unknown>);

  // Если колонка order_index уже применена — ставим копию в начало списка. Иначе список сам отсортируется по created_at desc.
  const orderQuery = await supabase
    .from("outreach_campaigns")
    .select("id, order_index, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (!orderQuery.error && Array.isArray(orderQuery.data)) {
    const others = orderQuery.data
      .filter((row) => String(row.id) !== created.id)
      .sort(
        (a, b) =>
          Number(a.order_index ?? 0) - Number(b.order_index ?? 0) ||
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
      );
    const reorderedIds = [created.id, ...others.map((row) => String(row.id))];
    await Promise.all(
      reorderedIds.map((rowId, index) =>
        supabase.from("outreach_campaigns").update({ order_index: index }).eq("id", rowId).eq("user_id", userId),
      ),
    );
  }

  let agentName: string | null = null;
  if (created.agent_id) {
    const { data: agentRow } = await supabase
      .from("agents")
      .select("name")
      .eq("id", created.agent_id)
      .eq("user_id", userId)
      .maybeSingle();
    agentName = agentRow?.name ? String(agentRow.name) : null;
  }

  return {
    ...created,
    order_index: 0,
    total: 0,
    sent: 0,
    failed: 0,
    sent_today: 0,
    daily_limit: created.daily_limit,
    remaining_today: computeRemainingToday(created.daily_limit, 0),
    agent_name: agentName,
  };
}
