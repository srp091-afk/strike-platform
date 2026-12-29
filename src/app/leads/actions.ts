"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { requireModuleAccess } from "@/lib/access";
import { extractSpreadsheetId } from "@/lib/google-sheets";
import {
  cancelOutreachCampaignPlan,
  getCampaign,
  listAgentOptions,
  replanCampaignQueue,
} from "@/lib/outreach";
import {
  MAX_EXACT_TEXT_LENGTH,
  normalizeExactTextVariants,
} from "@/lib/outreach/exact-text-variants";
import { cancelCampaignQueue, outreachQueueConfigured } from "@/lib/outreach-queue";
import { isAutomaticTimeZone, readTimeZone, readWorkTime } from "@/lib/outreach-schedule";
import { getOpenAI } from "@/lib/openai";
import {
  DEFAULT_OUTREACH_LANGUAGE,
  OUTREACH_LANGUAGES,
  OUTREACH_MAX_ROWS,
  isWhatsAppOutreachChannel,
  readGoogleSheetsConfig,
  readOutreachChannel,
  type GoogleSheetsSyncConfig,
  type OutreachChannel,
  type OutreachDelayMode,
  type OutreachMessageType,
} from "@/lib/outreach-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type Result = { ok: true; message?: string } | { ok: false; error: string };

const fail = (error: string): Result => ({ ok: false, error });

async function leadsUser(): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  try {
    const access = await requireModuleAccess("leads");
    return { ok: true, userId: access.userId };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Нет доступа к модулю Лидогенерации." };
  }
}

const DEFAULT_NAME = "Новая кампания";

/** «Новая кампания», «Новая кампания (1)», «Новая кампания (2)»…: первое свободное имя среди кампаний пользователя. */
async function nextDraftName(userId: string) {
  const { data } = await createSupabaseAdminClient()
    .from("outreach_campaigns")
    .select("name")
    .eq("user_id", userId)
    .ilike("name", `${DEFAULT_NAME}%`);
  const taken = new Set((data ?? []).map((row) => String(row.name).trim().toLowerCase()));
  if (!taken.has(DEFAULT_NAME.toLowerCase())) return DEFAULT_NAME;
  for (let index = 1; index < 10_000; index += 1) {
    const candidate = `${DEFAULT_NAME} (${index})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${DEFAULT_NAME} (${Date.now()})`;
}

/** «+ Новая кампания»: создаёт черновик в БД и переводит на рабочую область кампании. */
export async function createCampaignDraft(timezoneInput?: string, options?: { forceActivateAgent?: boolean }) {
  const { userId } = await requireModuleAccess("leads");
  const supabase = createSupabaseAdminClient();
  const name = await nextDraftName(userId);
  const provided = typeof timezoneInput === "string" && timezoneInput.trim() && readTimeZone(timezoneInput) === timezoneInput.trim();
  const timezone = provided ? timezoneInput.trim() : "UTC";
  const wantForceActivate = options?.forceActivateAgent === true;
  const baseInsert: Record<string, unknown> = {
    user_id: userId,
    name,
    status: "draft",
    work_time_start: "09:00",
    work_time_end: "18:00",
    timezone,
    timezone_is_default: !provided,
    ...(wantForceActivate ? { force_activate_agent: true } : {}),
  };
  let result = await supabase.from("outreach_campaigns").insert(baseInsert).select("id").single();
  if (result.error && /force_activate_agent/.test(result.error.message)) {
    const rest = { ...baseInsert };
    delete rest.force_activate_agent;
    result = await supabase.from("outreach_campaigns").insert(rest).select("id").single();
  }
  if (result.error && /timezone_is_default/.test(result.error.message)) {
    result = await supabase
      .from("outreach_campaigns")
      .insert({ user_id: userId, name, status: "draft", work_time_start: "09:00", work_time_end: "18:00", timezone })
      .select("id")
      .single();
  }
  if (result.error && /work_time_start|timezone/.test(result.error.message)) {
    result = await supabase.from("outreach_campaigns").insert({ user_id: userId, name, status: "draft" }).select("id").single();
  }
  const { data, error } = result;
  if (error || !data) {
    throw new Error(error?.message.includes("outreach_campaigns") ? "Примените миграцию 20261104_outreach.sql." : (error?.message ?? "Не удалось создать кампанию."));
  }
  revalidatePath("/leads/whatsapp");
  redirect(`/leads/${data.id}`);
}

/** Заменяет автоматический UTC на пояс браузера. Явный выбор пользователя не трогает. */
export async function adoptCampaignTimeZone(id: string, timezoneInput: string): Promise<Result & { changed?: boolean }> {
  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const zone = readTimeZone(timezoneInput);
  if (!timezoneInput?.trim() || zone !== timezoneInput.trim()) return fail("Неизвестный часовой пояс.");
  const campaign = await getCampaign(userId, id);
  if (!campaign) return fail("Кампания не найдена.");
  if (campaign.timezone_is_default === false || !isAutomaticTimeZone(campaign.timezone) || campaign.timezone === zone) {
    return { ok: true, changed: false };
  }

  const supabase = createSupabaseAdminClient();
  const stamp = new Date().toISOString();
  const confirmed = await supabase
    .from("outreach_campaigns")
    .update({ timezone: zone, timezone_is_default: false, updated_at: stamp })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("timezone_is_default", true)
    .select("id");
  if (!confirmed.error) {
    if ((confirmed.data ?? []).length === 0) return { ok: true, changed: false };
    if (campaign.status === "active") await replanCampaignQueue(id, { force: true });
    revalidatePath("/leads/whatsapp");
    return { ok: true, changed: true };
  }
  if (!/timezone_is_default/.test(confirmed.error.message)) return fail(confirmed.error.message);

  const retry = await supabase
    .from("outreach_campaigns")
    .update({ timezone: zone, updated_at: stamp })
    .eq("id", id)
    .eq("user_id", userId)
    .in("timezone", ["UTC", "Etc/UTC", "Etc/GMT", "Etc/GMT0", "Etc/GMT+0", "Etc/GMT-0"])
    .select("id");
  if (retry.error) return fail(retry.error.message);
  if ((retry.data ?? []).length === 0) return { ok: true, changed: false };
  if (campaign.status === "active") await replanCampaignQueue(id, { force: true });
  revalidatePath("/leads/whatsapp");
  return { ok: true, changed: true };
}

export type CampaignSettingsInput = {
  name: string;
  agent_id: string | null;
  channel_type: OutreachChannel | null;
  outreach_prompt: string;
  min_delay_minutes: number;
  max_delay_minutes: number;
  daily_limit: number;
  contact_column: string | null;
  website_column: string | null;
  name_column: string | null;
  social_column: string | null;
  message_type: OutreachMessageType;
  fixed_message: string;
  exact_text_variants?: string[];
  fallback_message: string;
  language: string;
  delay_mode: OutreachDelayMode;
  fixed_delay_minutes: number;
  webhook_url: string | null;
  work_time_start: string;
  work_time_end: string;
  timezone: string;
  google_sheets_config?: GoogleSheetsSyncConfig | null;
  force_activate_agent?: boolean;
};

function validateGoogleSheetsConfig(
  raw: GoogleSheetsSyncConfig | null | undefined,
  existing: GoogleSheetsSyncConfig | null,
): { ok: true; config: GoogleSheetsSyncConfig | null } | { ok: false; error: string } {
  const parsed = readGoogleSheetsConfig(raw);
  if (!parsed) return { ok: true, config: null };
  const extractedId =
    extractSpreadsheetId(parsed.spreadsheet_url) ??
    extractSpreadsheetId(parsed.spreadsheet_id) ??
    "";
  const next: GoogleSheetsSyncConfig = {
    ...parsed,
    spreadsheet_id: extractedId,
    last_sync_at: existing?.last_sync_at ?? parsed.last_sync_at ?? null,
    last_sync_error: null,
  };
  if (next.enabled) {
    if (!next.spreadsheet_id) {
      return { ok: false, error: "Укажите ссылку на Google Таблицу и загрузите листы." };
    }
    if (!next.sheet_name) {
      return { ok: false, error: "Выберите лист Google Таблицы." };
    }
    if (!next.columns.phone) {
      return { ok: false, error: "Укажите колонку с телефоном в Google Таблице." };
    }
  }
  return { ok: true, config: next };
}

export async function saveCampaignSettings(id: string, input: CampaignSettingsInput): Promise<Result> {
  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const campaign = await getCampaign(userId, id);
  if (!campaign) return fail("Кампания не найдена.");
  if (campaign.status === "active") return fail("Поставьте кампанию на паузу, чтобы изменить настройки.");

  let nextSheetsConfig: GoogleSheetsSyncConfig | null | undefined;
  if (input.google_sheets_config !== undefined) {
    const validatedSheets = validateGoogleSheetsConfig(input.google_sheets_config, campaign.google_sheets_config);
    if (!validatedSheets.ok) return fail(validatedSheets.error);
    nextSheetsConfig = validatedSheets.config;
  }

  const name = input.name.trim().slice(0, 120) || DEFAULT_NAME;
  const min = Math.max(0, Math.min(1440, Math.round(Number(input.min_delay_minutes) || 0)));
  const max = Math.max(min, Math.min(1440, Math.round(Number(input.max_delay_minutes) || 0)));
  const fixedDelay = Math.max(0, Math.min(1440, Math.round(Number(input.fixed_delay_minutes) || 0)));
  const delayMode: OutreachDelayMode = input.delay_mode === "fixed" ? "fixed" : "random";
  const messageType: OutreachMessageType = input.message_type === "fixed" ? "fixed" : "ai";
  const daily = Math.max(1, Math.min(5000, Math.round(Number(input.daily_limit) || 1)));
  const workStart = readWorkTime(input.work_time_start, "");
  const workEnd = readWorkTime(input.work_time_end, "");
  if (!workStart || !workEnd) return fail("Укажите время начала и окончания.");
  if (workStart === workEnd) return fail("Время начала и окончания не должны совпадать.");
  const timezone = readTimeZone(input.timezone);
  if (input.timezone.trim() && timezone !== input.timezone.trim()) return fail("Неизвестный часовой пояс.");

  const rawChannel = typeof input.channel_type === "string" ? input.channel_type.trim() : "";
  if (rawChannel && !isWhatsAppOutreachChannel(rawChannel)) {
    return fail("В WhatsApp-рассылках доступен только канал WhatsApp.");
  }
  const channel = readOutreachChannel(input.channel_type);
  if (input.agent_id) {
    const agent = (await listAgentOptions()).find((item) => item.id === input.agent_id);
    if (!agent) return fail("Агент не найден.");
    if (channel && !agent.channels.includes(channel)) {
      return fail("У выбранного агента не подключён канал WhatsApp.");
    }
  }

  const webhook = input.webhook_url?.trim() || null;
  if (webhook && !/^https:\/\/\S+$/i.test(webhook)) return fail("Вебхук должен начинаться с https://");

  const columns = campaign.source_columns;
  const contactColumn = input.contact_column && columns.includes(input.contact_column) ? input.contact_column : null;
  const websiteColumn = input.website_column && columns.includes(input.website_column) ? input.website_column : null;
  const nameColumn = input.name_column && columns.includes(input.name_column) ? input.name_column : null;
  const socialColumn = input.social_column && columns.includes(input.social_column) ? input.social_column : null;

  const rawVariants = Array.isArray(input.exact_text_variants) ? input.exact_text_variants : undefined;
  const normalizedVariants = normalizeExactTextVariants(
    rawVariants,
    rawVariants === undefined ? input.fixed_message : undefined,
  ).map((variant) => variant.slice(0, MAX_EXACT_TEXT_LENGTH));
  if (messageType === "fixed" && normalizedVariants.length === 0) {
    return fail("Заполните хотя бы один вариант текста сообщения.");
  }
  const primaryFixedMessage = normalizedVariants[0] ?? "";

  const payload: Record<string, unknown> = {
    name,
    agent_id: input.agent_id || null,
    channel_type: input.agent_id ? channel : null,
    outreach_prompt: input.outreach_prompt.slice(0, 6000),
    min_delay_minutes: min,
    max_delay_minutes: max,
    daily_limit: daily,
    contact_column: contactColumn,
    website_column: websiteColumn,
    name_column: nameColumn,
    social_column: socialColumn,
    message_type: messageType,
    fixed_message: primaryFixedMessage,
    exact_text_variants: normalizedVariants,
    fallback_message: String(input.fallback_message ?? "").slice(0, 4000),
    language: (OUTREACH_LANGUAGES as readonly string[]).includes(input.language) ? input.language : DEFAULT_OUTREACH_LANGUAGE,
    delay_mode: delayMode,
    fixed_delay_minutes: fixedDelay,
    webhook_url: webhook,
    work_time_start: workStart,
    work_time_end: workEnd,
    timezone,
    ...(nextSheetsConfig !== undefined ? { google_sheets_config: nextSheetsConfig } : {}),
    ...(input.force_activate_agent !== undefined ? { force_activate_agent: input.force_activate_agent === true } : {}),
    updated_at: new Date().toISOString(),
  };
  const supabase = createSupabaseAdminClient();
  let effectivePayload = { ...payload };
  let { error } = await supabase
    .from("outreach_campaigns")
    .update({ ...effectivePayload, timezone_is_default: false })
    .eq("id", id)
    .eq("user_id", userId);
  if (error && /exact_text_variants/.test(error.message)) {
    const withoutVariants = { ...effectivePayload };
    delete withoutVariants.exact_text_variants;
    effectivePayload = withoutVariants;
    ({ error } = await supabase
      .from("outreach_campaigns")
      .update({ ...effectivePayload, timezone_is_default: false })
      .eq("id", id)
      .eq("user_id", userId));
  }
  if (error && /force_activate_agent/.test(error.message)) {
    const withoutForce = { ...effectivePayload };
    delete withoutForce.force_activate_agent;
    effectivePayload = withoutForce;
    ({ error } = await supabase
      .from("outreach_campaigns")
      .update({ ...effectivePayload, timezone_is_default: false })
      .eq("id", id)
      .eq("user_id", userId));
  }
  if (error && /google_sheets_config/.test(error.message)) {
    if (nextSheetsConfig?.enabled) {
      return fail("Примените миграцию 20261203_outreach_google_sheets.sql, чтобы сохранять настройки Google Таблицы.");
    }
    const withoutSheets = { ...effectivePayload };
    delete withoutSheets.google_sheets_config;
    effectivePayload = withoutSheets;
    ({ error } = await supabase
      .from("outreach_campaigns")
      .update({ ...effectivePayload, timezone_is_default: false })
      .eq("id", id)
      .eq("user_id", userId));
  }
  if (error && /timezone_is_default/.test(error.message)) {
    ({ error } = await supabase.from("outreach_campaigns").update(effectivePayload).eq("id", id).eq("user_id", userId));
  }
  if (error) {
    if (/outreach_work_window/.test(error.message)) return fail("Примените миграцию 20261201_outreach_overnight_window.sql.");
    return fail(/work_time_start|timezone/.test(error.message) ? "Примените миграцию 20261111_outreach_work_schedule.sql." : error.message);
  }

  revalidatePath("/leads/whatsapp");
  revalidatePath(`/leads/${id}`);
  return { ok: true };
}

/** Сохраняет только настройки синхронизации Google Таблиц — работает даже при активной кампании. */
export async function saveCampaignGoogleSheets(
  id: string,
  input: GoogleSheetsSyncConfig | null,
): Promise<Result> {
  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const campaign = await getCampaign(userId, id);
  if (!campaign) return fail("Кампания не найдена.");

  const validated = validateGoogleSheetsConfig(input, campaign.google_sheets_config);
  if (!validated.ok) return fail(validated.error);

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase
    .from("outreach_campaigns")
    .update({
      google_sheets_config: validated.config,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    if (/google_sheets_config/.test(error.message)) {
      return fail("Примените миграцию 20261203_outreach_google_sheets.sql, чтобы сохранять настройки Google Таблицы.");
    }
    return fail(error.message);
  }

  revalidatePath("/leads/whatsapp");
  revalidatePath(`/leads/${id}`);
  return { ok: true, message: "Настройки Google Таблицы сохранены" };
}

export type ImportChunk = {
  columns: string[];
  rows: Array<Record<string, string>>;
  /** Первый кусок заменяет базу целиком, остальные дописываются. */
  replace: boolean;
  startIndex: number;
  contact_column: string;
  website_column: string | null;
  name_column?: string | null;
  social_column?: string | null;
};

export async function importContacts(id: string, chunk: ImportChunk): Promise<Result> {
  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const campaign = await getCampaign(userId, id);
  if (!campaign) return fail("Кампания не найдена.");
  if (campaign.status === "active") return fail("Остановите кампанию перед заменой базы.");

  const columns = chunk.columns.map((column) => String(column).slice(0, 80));
  if (columns.length === 0 || columns.length > 60) return fail("Файл должен содержать от 1 до 60 колонок.");
  if (!columns.includes(chunk.contact_column)) return fail("Укажите колонку с номером или email.");
  if (chunk.website_column && !columns.includes(chunk.website_column)) return fail("Колонка сайта не найдена в файле.");
  if (chunk.name_column && !columns.includes(chunk.name_column)) return fail("Колонка имени не найдена в файле.");
  if (chunk.social_column && !columns.includes(chunk.social_column)) return fail("Колонка соцсетей не найдена в файле.");
  if (chunk.startIndex + chunk.rows.length > OUTREACH_MAX_ROWS) return fail(`Максимум ${OUTREACH_MAX_ROWS} строк в одной базе.`);

  const supabase = createSupabaseAdminClient();
  if (chunk.replace) {
    await cancelOutreachCampaignPlan(id);
    const { error } = await supabase.from("outreach_logs").delete().eq("campaign_id", id);
    if (error) return fail(error.message);
    const { error: updateError } = await supabase
      .from("outreach_campaigns")
      .update({
        source_columns: columns,
        contact_column: chunk.contact_column,
        website_column: chunk.website_column,
        name_column: chunk.name_column ?? null,
        social_column: chunk.social_column ?? null,
        status: "draft",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", userId);
    if (updateError) return fail(updateError.message);
  }

  const records = chunk.rows.map((row, offset) => ({
    campaign_id: id,
    row_index: chunk.startIndex + offset,
    contact_data: Object.fromEntries(columns.map((column) => [column, String(row[column] ?? "").slice(0, 2000)])),
    strike_status: "queued",
  }));
  if (records.length > 0) {
    const { error } = await supabase.from("outreach_logs").insert(records);
    if (error) return fail(error.message);
  }
  revalidatePath("/leads/whatsapp");
  return { ok: true };
}

export async function controlCampaign(id: string, action: "start" | "pause" | "stop"): Promise<Result> {
  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const campaign = await getCampaign(userId, id);
  if (!campaign) return fail("Кампания не найдена.");
  const supabase = createSupabaseAdminClient();

  if (action === "pause") {
    await supabase.from("outreach_campaigns").update({ status: "paused" }).eq("id", id).eq("user_id", userId);
    await cancelOutreachCampaignPlan(id);
    return { ok: true, message: "Кампания на паузе" };
  }
  if (action === "stop") {
    await supabase.from("outreach_campaigns").update({ status: "completed" }).eq("id", id).eq("user_id", userId);
    await cancelOutreachCampaignPlan(id);
    return { ok: true, message: "Кампания остановлена" };
  }

  if (!campaign.agent_id || !campaign.channel_type) return fail("Выберите агента и канал во вкладке «Настройки».");
  if (!isWhatsAppOutreachChannel(campaign.channel_type)) {
    return fail("В WhatsApp-рассылках доступен только канал WhatsApp. Выберите канал WhatsApp во вкладке «Настройки».");
  }
  if (campaign.message_type === "fixed") {
    if (normalizeExactTextVariants(campaign.exact_text_variants, campaign.fixed_message).length === 0) {
      return fail("Заполните текст сообщения во вкладке «Настройки».");
    }
  } else if (!campaign.outreach_prompt.trim()) {
    return fail("Заполните инструкцию для первого сообщения.");
  }
  if (!campaign.contact_column) return fail("Загрузите базу и укажите колонку с номером.");
  const agent = (await listAgentOptions()).find((item) => item.id === campaign.agent_id);
  if (!agent?.channels.includes(campaign.channel_type)) return fail("У выбранного агента не подключён канал WhatsApp.");
  if (!outreachQueueConfigured()) {
    return fail("Очередь фоновых задач не настроена: добавьте QSTASH_TOKEN, OUTREACH_WORKER_SECRET и OUTREACH_WORKER_URL.");
  }

  // Зависшая обработка не должна блокировать новый план. Свежую отправку (срок ещё не прошёл на 10 минут) не трогаем.
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const releaseProcessing = (filter: "null" | "stale") => {
    const query = supabase
      .from("outreach_logs")
      .update({ strike_error: null, dispatch_after: null })
      .eq("campaign_id", id)
      .eq("strike_status", "queued")
      .eq("strike_error", "processing");
    return filter === "null" ? query.is("dispatch_after", null) : query.lt("dispatch_after", staleBefore);
  };
  await releaseProcessing("stale");
  await releaseProcessing("null");

  const countWaiting = (marker: "scheduled" | null) => {
    const query = supabase.from("outreach_logs").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("strike_status", "queued");
    return marker ? query.eq("strike_error", marker) : query.is("strike_error", null);
  };
  const [unscheduled, alreadyScheduled] = await Promise.all([countWaiting(null), countWaiting("scheduled")]);
  if (unscheduled.error) return fail(unscheduled.error.message);
  if (alreadyScheduled.error) return fail(alreadyScheduled.error.message);
  if (!(unscheduled.count || alreadyScheduled.count)) return fail("В базе нет строк в очереди.");

  // Статус ставится ДО публикации в очередь: первое сообщение уходит без задержки,
  // и воркер иначе успевает увидеть ещё не активную кампанию и пропустить строку навсегда.
  const wasActive = campaign.status === "active";
  const { error: statusError } = await supabase.from("outreach_campaigns").update({ status: "active" }).eq("id", id).eq("user_id", userId);
  if (statusError) return fail(statusError.message);

  const result = await replanCampaignQueue(id, { force: true });
  if (result.error && result.queued === 0) {
    if (!wasActive) await supabase.from("outreach_campaigns").update({ status: campaign.status }).eq("id", id).eq("user_id", userId);
    return fail(result.error);
  }
  revalidatePath("/leads/whatsapp");
  if (result.opensAt) return { ok: true, message: "Кампания запущена. Отправка начнётся в рабочем окне." };
  if (result.queued > 0) return { ok: true, message: `Кампания запущена: в очереди ${result.queued} сообщений` };
  return { ok: true, message: "Кампания запущена" };
}

export async function deleteCampaign(id: string): Promise<Result> {
  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const { data, error } = await createSupabaseAdminClient()
    .from("outreach_campaigns")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .select("id");
  if (error) return fail(error.message);
  if ((data?.length ?? 0) > 0) await cancelCampaignQueue(id);
  revalidatePath("/leads/whatsapp");
  return { ok: true };
}

/** Сохраняет порядок карточек кампаний после drag-and-drop: позиция = индекс в переданном списке. */
export async function reorderCampaigns(ids: string[]): Promise<{ ok: boolean; error?: string }> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((id) => typeof id !== "string" || !id)) {
    return { ok: false, error: "Некорректный порядок кампаний." };
  }

  const auth = await leadsUser();
  if (!auth.ok) return auth;
  const { userId } = auth;
  const supabase = createSupabaseAdminClient();
  const results = await Promise.all(
    ids.map((id, index) => supabase.from("outreach_campaigns").update({ order_index: index }).eq("id", id).eq("user_id", userId)),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    const missing = failed.error.message.includes("order_index");
    return {
      ok: false,
      error: missing ? "Примените миграцию 20261203_outreach_order.sql, чтобы порядок сохранялся." : failed.error.message,
    };
  }

  revalidatePath("/leads/whatsapp");
  return { ok: true };
}

/** Предлагает инструкцию для первого холодного сообщения по системному промпту выбранного агента. */
const bad = (error: string) => ({ ok: false as const, error });

export async function generateOutreachInstruction(agentId: string): Promise<{ ok: true; instruction: string } | { ok: false; error: string }> {
  try {
    const { userId } = await requireModuleAccess("leads");
    if (!agentId) return bad("Сначала выберите агента.");
    const { data: agent } = await createSupabaseAdminClient()
      .from("agents")
      .select("system_prompt")
      .eq("id", agentId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!agent) return bad("Агент не найден.");
    const systemPrompt = String(agent.system_prompt ?? "").trim().slice(0, 6000);
    if (!systemPrompt) return bad("У агента пустая системная инструкция: не на что опираться.");

    const completion = await getOpenAI().chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.9,
      messages: [
        {
          role: "system",
          content: "Ты помогаешь настроить кампании лидогенерации для AI-агентов. Отвечай только текстом инструкции, без кавычек, заголовков и пояснений.",
        },
        {
          role: "user",
          content: `Проанализируй базовую инструкцию этого AI-агента: ${systemPrompt}\n\nНапиши короткую инструкцию (1-2 предложения) для генерации самого первого исходящего сообщения, чтобы оно соответствовало стилю агента и плавно переводило диалог в его воронку.`,
        },
      ],
    });
    const instruction = completion.choices[0]?.message?.content?.trim().replace(/^["«]|["»]$/g, "") ?? "";
    if (!instruction) return bad("Модель вернула пустой ответ. Попробуйте ещё раз.");
    return { ok: true, instruction };
  } catch (error) {
    return bad(error instanceof Error ? error.message : "Не удалось сгенерировать инструкцию.");
  }
}
