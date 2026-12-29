import "server-only";

import { readBotFlags, writeBotFlag } from "@/lib/bot-state";
import { isEvolutionInstance, sendConnectedWhatsApp } from "@/lib/evolution-api";
import { generateOutreachMessage } from "@/lib/outreach-generate";
import { normalizeExactTextVariants } from "@/lib/outreach/exact-text-variants";
import { scheduleOpenBatch } from "@/lib/outreach";
import { enqueueAt } from "@/lib/outreach-queue";
import {
  buildOutreachContactCandidates,
  matchesOutreachContact,
  reactivateConversationsForOutreach,
  type ConversationPauseSnapshot,
} from "@/lib/outreach-reactivation";
import { isWithinWorkWindow, normalizeSchedule, planSendDelays, zonedDayStart, type WorkSchedule } from "@/lib/outreach-schedule";
import { syncSingleOutreachContactToSheets } from "@/lib/outreach-sheets-sync";
import { OUTREACH_CHANNELS, readGoogleSheetsConfig } from "@/lib/outreach-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type ProcessResult = {
  status: "skipped" | "success" | "error";
  detail?: string;
  rescheduled?: boolean;
  followUpCampaignId?: string;
  silent?: boolean;
};

const MAX_TRACKED_VARIANT_CAMPAIGNS = 5000;
const lastVariantIndexByCampaign = new Map<string, number>();

function rememberLastVariantIndex(campaignId: string, index: number) {
  if (lastVariantIndexByCampaign.has(campaignId)) {
    lastVariantIndexByCampaign.delete(campaignId);
  } else if (lastVariantIndexByCampaign.size >= MAX_TRACKED_VARIANT_CAMPAIGNS) {
    const oldestKey = lastVariantIndexByCampaign.keys().next().value;
    if (oldestKey !== undefined) lastVariantIndexByCampaign.delete(oldestKey);
  }
  lastVariantIndexByCampaign.set(campaignId, index);
}

/**
 * Обрабатывает ОДНУ строку базы: парсинг сайта -> генерация -> отправка -> запись в outreach_logs.
 * Вызывается воркером очереди (/api/leads/worker). Ошибка строки не останавливает кампанию.
 * Входящие ответы клиентов идут обычным вебхуком канала в стандартную логику агента.
 */
export async function processOutreachLog(logId: string, generation?: number): Promise<ProcessResult> {
  const supabase = createSupabaseAdminClient();
  const markFailed = async (message: string): Promise<ProcessResult> => {
    // Только захваченная нами строка (processing) переводится в ошибку: чужие статусы не трогаем.
    await supabase
      .from("outreach_logs")
      .update({ strike_status: "error", strike_error: message })
      .eq("id", logId)
      .eq("strike_status", "queued")
      .eq("strike_error", "processing");
    return { status: "error", detail: message };
  };

  // Предохранитель: функция живёт максимум 120 с, поэтому на 100-й секунде фиксируем ошибку, а не оставляем «В очереди».
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<ProcessResult>((resolve) => {
    timer = setTimeout(() => void markFailed("Превышено время обработки (100 с): сайт или модель не ответили").then(resolve), 100_000);
  });
  try {
    const result = await Promise.race([runOutreachLog(logId, generation), deadline]);
    if (result.followUpCampaignId) {
      const followUp = await scheduleOpenBatch(result.followUpCampaignId);
      if (followUp.error) console.error(`[outreach-worker] не удалось поставить следующую пачку: ${followUp.error}`);
    }
    return result;
  } catch (error) {
    return markFailed(`Внутренняя ошибка: ${error instanceof Error ? error.message : "неизвестная"}`);
  } finally {
    clearTimeout(timer);
  }
}

async function runOutreachLog(logId: string, generation?: number): Promise<ProcessResult> {
  const supabase = createSupabaseAdminClient();
  let logResult = await supabase
    .from("outreach_logs")
    .select("id, campaign_id, row_index, contact_data, strike_status, dispatch_after")
    .eq("id", logId)
    .maybeSingle();
  if (logResult.error && /dispatch_after/.test(logResult.error.message)) {
    logResult = await supabase
      .from("outreach_logs")
      .select("id, campaign_id, row_index, contact_data, strike_status")
      .eq("id", logId)
      .maybeSingle();
  }
  const log = logResult.data;
  if (!log || log.strike_status !== "queued") {
    return { status: "skipped", detail: "строка уже обработана или удалена", silent: true };
  }

  const generationRow = await supabase.from("outreach_campaigns").select("queue_generation").eq("id", log.campaign_id).maybeSingle();
  const campaignGeneration = generationRow.error ? 0 : Number(generationRow.data?.queue_generation ?? 0);
  const messageGeneration = typeof generation === "number" ? generation : 0;
  // Не захватываем строку: иначе устаревшая задача снимет пометку scheduled у нового плана.
  if (!generationRow.error && campaignGeneration !== messageGeneration) {
    return { status: "skipped", detail: "устаревший план очереди", silent: true };
  }

  const dueAt = "dispatch_after" in log && typeof log.dispatch_after === "string" ? Date.parse(log.dispatch_after) : Number.NaN;
  if (Number.isFinite(dueAt) && dueAt > Date.now() + 15 * 60 * 1000) {
    return { status: "skipped", detail: "задача от прошлого плана, срок ещё не наступил", silent: true };
  }

  // Атомарный захват строки: повторная доставка QStash или повторный запуск после паузы не отправят дубль.
  const claim = (marker: "scheduled" | null) => {
    const query = supabase.from("outreach_logs").update({ strike_error: "processing" }).eq("id", logId).eq("strike_status", "queued");
    return (marker ? query.eq("strike_error", marker) : query.is("strike_error", null)).select("id");
  };
  let { data: claimed } = await claim("scheduled");
  if (!claimed?.length) ({ data: claimed } = await claim(null));
  if (!claimed?.length) return { status: "skipped", detail: "строка уже в обработке", silent: true };
  const release = () =>
    supabase
      .from("outreach_logs")
      .update({ strike_error: null })
      .eq("id", logId)
      .eq("strike_status", "queued")
      .eq("strike_error", "processing");

  const scheduleSelect =
    "id, user_id, agent_id, channel_type, outreach_prompt, daily_limit, status, contact_column, website_column, name_column, social_column, message_type, fixed_message, fallback_message, language, webhook_url, min_delay_minutes, max_delay_minutes, delay_mode, fixed_delay_minutes, work_time_start, work_time_end, timezone, queue_generation";
  let campaignResult = await supabase.from("outreach_campaigns").select(scheduleSelect).eq("id", log.campaign_id).maybeSingle();
  if (campaignResult.error && /queue_generation/.test(campaignResult.error.message)) {
    campaignResult = await supabase
      .from("outreach_campaigns")
      .select(scheduleSelect.replace(", queue_generation", ""))
      .eq("id", log.campaign_id)
      .maybeSingle();
  }
  if (campaignResult.error && /work_time_start|work_time_end|timezone/.test(campaignResult.error.message)) {
    campaignResult = await supabase
      .from("outreach_campaigns")
      .select(
        "id, user_id, agent_id, channel_type, outreach_prompt, daily_limit, status, contact_column, website_column, name_column, social_column, message_type, fixed_message, fallback_message, language, webhook_url, min_delay_minutes, max_delay_minutes, delay_mode, fixed_delay_minutes",
      )
      .eq("id", log.campaign_id)
      .maybeSingle();
  }
  const campaign = campaignResult.data;
  if (!campaign || campaign.status !== "active") {
    await release();
    return { status: "skipped", detail: `кампания не активна (${campaign?.status ?? "не найдена"})` };
  }

  const [sheetsRow, forceActivateRow, variantsRow] = await Promise.all([
    supabase.from("outreach_campaigns").select("google_sheets_config").eq("id", log.campaign_id).maybeSingle(),
    supabase.from("outreach_campaigns").select("force_activate_agent").eq("id", log.campaign_id).maybeSingle(),
    supabase.from("outreach_campaigns").select("exact_text_variants").eq("id", log.campaign_id).maybeSingle(),
  ]);
  const sheetsConfig = sheetsRow.error ? null : readGoogleSheetsConfig(sheetsRow.data?.google_sheets_config);
  const forceActivateAgent = !forceActivateRow.error && forceActivateRow.data?.force_activate_agent === true;
  const exactTextVariants = normalizeExactTextVariants(
    variantsRow.error ? undefined : variantsRow.data?.exact_text_variants,
    String(campaign.fixed_message ?? ""),
  );

  const schedule = normalizeSchedule({
    workTimeStart: campaign.work_time_start,
    workTimeEnd: campaign.work_time_end,
    timezone: campaign.timezone,
  });

  const contact = Object.fromEntries(
    Object.entries((log.contact_data ?? {}) as Record<string, unknown>).map(([key, value]) => [key, String(value ?? "")]),
  );
  const contactPhone = campaign.contact_column ? (contact[campaign.contact_column] ?? "") : "";

  const fail = async (message: string): Promise<ProcessResult> => {
    await supabase.from("outreach_logs").update({ strike_status: "error", strike_error: message }).eq("id", logId);
    await notifyWebhook(campaign.webhook_url, { status: "error", error: message, contact: log.contact_data });
    await syncSingleOutreachContactToSheets({
      campaignId: String(campaign.id),
      userId: String(campaign.user_id),
      config: sheetsConfig,
      timezone: schedule.timezone,
      phone: contactPhone,
      status: "error",
      error: message,
    });
    return { status: "error", detail: message };
  };

  const now = new Date();
  const { count } = await supabase
    .from("outreach_logs")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id)
    .eq("strike_status", "success")
    .gte("strike_sent_time", zonedDayStart(now, schedule.timezone).toISOString());
  const limitReached = (count ?? 0) >= Number(campaign.daily_limit);
  // Сначала переводим текущий момент в пояс кампании, потом сравниваем с окном.
  const outside = !isWithinWorkWindow(now, schedule);
  if (limitReached || outside) {
    const deferred = await deferUntilWindow(logId, Number(log.row_index ?? 0), campaign, schedule, limitReached, count ?? 0);
    if (!deferred.ok) {
      await release();
      return { status: "skipped", detail: limitReached ? "daily_limit" : "outside_hours" };
    }
    return { status: "skipped", detail: limitReached ? "daily_limit" : "outside_hours", rescheduled: true };
  }

  const { data: agent } = await supabase
    .from("agents")
    .select("id, name, system_prompt, model, wa_instance_id, wa_api_token, wa_is_active")
    .eq("id", campaign.agent_id)
    .eq("user_id", campaign.user_id)
    .maybeSingle();
  if (!agent) return fail("Агент кампании не найден");

  const channel = campaign.channel_type as string;
  const channelLabel = OUTREACH_CHANNELS.find((item) => item.value === channel)?.label ?? channel;

  const previousVariantIndex = lastVariantIndexByCampaign.get(String(campaign.id)) ?? null;
  const generated = await generateOutreachMessage({
    outreachPrompt: String(campaign.outreach_prompt ?? ""),
    agentName: String(agent.name),
    agentPrompt: String(agent.system_prompt ?? ""),
    channelLabel,
    contact,
    messageType: campaign.message_type === "fixed" ? "fixed" : "ai",
    fixedMessage: String(campaign.fixed_message ?? ""),
    exactTextVariants,
    excludeVariantIndex: previousVariantIndex,
    fallbackMessage: String(campaign.fallback_message ?? ""),
    language: String(campaign.language ?? "Русский"),
    mapping: {
      contact: campaign.contact_column,
      website: campaign.website_column,
      name: campaign.name_column,
      social: campaign.social_column,
    },
    model: agent.model,
  });
  if (!generated.ok) return fail(generated.error);

  const target = campaign.contact_column ? (contact[campaign.contact_column] ?? "") : "";
  if (channel !== "whatsapp") return fail(`Отправка через ${channelLabel} пока не подключена к кампаниям`);
  const digits = target.replace(/\D/g, "");
  if (digits.length < 8) return fail("Некорректный номер телефона");
  if (!agent.wa_instance_id || !agent.wa_api_token) return fail("У агента не подключён WhatsApp");
  // Автоответ на входящие (active_channels) исходящую рассылку не блокирует. Нужна только живая сессия.
  if (isEvolutionInstance(String(agent.wa_instance_id)) && agent.wa_is_active !== true) {
    return fail("Сессия WhatsApp не подключена. Подключите номер в каналах агента.");
  }

  const instanceId = String(agent.wa_instance_id);
  const prepared = await prepareOutreachConversationAndPlaceholder(supabase, {
    userId: String(campaign.user_id),
    agentId: String(agent.id),
    instanceId,
    rawContact: target,
    text: generated.message,
  });

  let hookMessageId: string | null = null;
  try {
    hookMessageId = await sendConnectedWhatsApp(
      instanceId,
      String(agent.wa_api_token),
      `${digits}@c.us`,
      generated.message,
    );
  } catch (error) {
    if (prepared.placeholderMessageId) {
      await supabase.from("messages").delete().eq("id", prepared.placeholderMessageId);
    }
    return fail(`Ошибка отправки: ${error instanceof Error ? error.message : "неизвестная"}`);
  }
  if (typeof generated.selectedVariantIndex === "number") {
    rememberLastVariantIndex(String(campaign.id), generated.selectedVariantIndex);
  }
  await finalizeOutreachConversation(supabase, {
    campaignId: String(campaign.id),
    userId: String(campaign.user_id),
    agentId: String(agent.id),
    instanceId,
    rawContact: target,
    text: generated.message,
    messageId: hookMessageId,
    forceActivateAgent,
    prepared,
  });

  const sentAt = new Date().toISOString();
  await supabase
    .from("outreach_logs")
    .update({ strike_status: "success", strike_sent_time: sentAt, strike_message: generated.message, strike_error: null })
    .eq("id", logId);
  await notifyWebhook(campaign.webhook_url, { status: "success", sent_at: sentAt, message: generated.message, contact });
  await syncSingleOutreachContactToSheets({
    campaignId: String(campaign.id),
    userId: String(campaign.user_id),
    config: sheetsConfig,
    timezone: schedule.timezone,
    phone: target,
    status: "success",
    sentAt,
  });

  const [scheduledLeft, waiting, processing] = await Promise.all([
    countQueued(campaign.id, "scheduled"),
    countQueued(campaign.id, null),
    countQueued(campaign.id, "processing"),
  ]);
  if (scheduledLeft === 0 && waiting === 0 && processing === 0) {
    await supabase.from("outreach_campaigns").update({ status: "completed" }).eq("id", campaign.id);
  }
  return { status: "success", followUpCampaignId: scheduledLeft === 0 && waiting > 0 ? campaign.id : undefined };
}

async function countQueued(campaignId: string, marker: "scheduled" | "processing" | null) {
  const query = createSupabaseAdminClient()
    .from("outreach_logs")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("strike_status", "queued");
  const { count, error } = await (marker ? query.eq("strike_error", marker) : query.is("strike_error", null));
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function deferUntilWindow(
  logId: string,
  rowIndex: number,
  campaign: {
    id: string;
    daily_limit: number;
    delay_mode: string | null;
    min_delay_minutes: number | null;
    max_delay_minutes: number | null;
    fixed_delay_minutes: number | null;
    queue_generation?: number | null;
  },
  schedule: WorkSchedule,
  limitReached: boolean,
  sentToday: number,
) {
  const supabase = createSupabaseAdminClient();
  const { count: ahead } = await supabase
    .from("outreach_logs")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id)
    .eq("strike_status", "queued")
    .lt("row_index", rowIndex);
  const delays = planSendDelays({
    count: Math.min(1000, (ahead ?? 0) + 1),
    sentToday: limitReached ? Number(campaign.daily_limit) : sentToday,
    dailyLimit: Number(campaign.daily_limit),
    delay: {
      mode: campaign.delay_mode === "fixed" ? "fixed" : "random",
      minMinutes: Number(campaign.min_delay_minutes ?? 3),
      maxMinutes: Number(campaign.max_delay_minutes ?? 8),
      fixedMinutes: Number(campaign.fixed_delay_minutes ?? 5),
    },
    schedule,
    random: () => 0,
  });
  const delaySeconds = Math.max(30, delays.length > 0 ? delays[delays.length - 1] : 24 * 60 * 60);
  const dueMs = Date.now() + delaySeconds * 1000;
  const due = new Date(dueMs).toISOString();
  const published = await enqueueAt([{ logId, delaySeconds, dueAt: due }], {
    campaignId: campaign.id,
    generation: Number(campaign.queue_generation ?? 0),
    dedupSuffix: `defer-${Math.floor(dueMs / 60_000)}`,
  });
  if (published.queued === 0) return { ok: false as const, error: published.error };
  let { error } = await supabase
    .from("outreach_logs")
    .update({ strike_error: "scheduled", dispatch_after: due })
    .eq("id", logId)
    .eq("strike_status", "queued")
    .eq("strike_error", "processing");
  if (error && /dispatch_after/.test(error.message)) {
    ({ error } = await supabase
      .from("outreach_logs")
      .update({ strike_error: "scheduled" })
      .eq("id", logId)
      .eq("strike_status", "queued")
      .eq("strike_error", "processing"));
  }
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const };
}

async function notifyWebhook(url: unknown, payload: Record<string, unknown>) {
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // Вебхук клиента не должен ломать рассылку.
  }
}

type PreparedOutreachSend = {
  integrationId: string | null;
  conversationId: string | null;
  canonicalChatId: string | null;
  candidates: string[];
  placeholderMessageId: string | null;
  nowIso: string;
};

/**
 * Фаза 1 (до отправки): находим интеграцию и существующий диалог по всем форматам JID/номера.
 * Для Evolution API заранее создаём строку сообщения-заглушку (external_message_id = null),
 * чтобы вебхук эха fromMe распознал исходящее сообщение рассылки через isOwnApiEcho
 * и не поставил ИИ-агента на паузу как «ответ оператора».
 */
async function prepareOutreachConversationAndPlaceholder(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  input: { userId: string; agentId: string; instanceId: string; rawContact: string; text: string },
): Promise<PreparedOutreachSend> {
  const nowIso = new Date().toISOString();
  const trimmed = input.instanceId.trim();
  const isEvolution = isEvolutionInstance(trimmed);
  const { canonicalChatId, candidates } = buildOutreachContactCandidates({
    channel: "whatsapp",
    rawContact: input.rawContact,
    isEvolution,
  });
  const empty: PreparedOutreachSend = {
    integrationId: null,
    conversationId: null,
    canonicalChatId,
    candidates,
    placeholderMessageId: null,
    nowIso,
  };
  if (!canonicalChatId || candidates.length === 0) return empty;

  try {
    const externalId = isEvolution ? trimmed.toLowerCase() : trimmed.replace(/\D/g, "");
    const { data: integration } = await supabase
      .from("integrations")
      .select("id")
      .eq("provider", "whatsapp")
      .eq("external_id", externalId)
      .limit(1)
      .maybeSingle();
    if (!integration?.id) return empty;

    const integrationId = String(integration.id);
    const { data: existingRows } = await supabase
      .from("conversations")
      .select("id, external_chat_id")
      .eq("integration_id", integrationId)
      .in("external_chat_id", candidates);
    const matched =
      (existingRows ?? []).find((row) => String(row.external_chat_id) === canonicalChatId) ??
      existingRows?.[0] ??
      null;
    let conversationId = matched?.id ? String(matched.id) : null;

    if (!conversationId && isEvolution) {
      const created = await supabase
        .from("conversations")
        .insert({
          user_id: input.userId,
          agent_id: input.agentId,
          integration_id: integrationId,
          external_chat_id: canonicalChatId,
          last_message_preview: input.text.slice(0, 140),
          last_message_at: nowIso,
        })
        .select("id")
        .single();
      if (created.error || !created.data) {
        const retry = await supabase
          .from("conversations")
          .select("id")
          .eq("integration_id", integrationId)
          .eq("external_chat_id", canonicalChatId)
          .maybeSingle();
        conversationId = retry.data?.id ? String(retry.data.id) : null;
      } else {
        conversationId = String(created.data.id);
      }
    }

    let placeholderMessageId: string | null = null;
    if (isEvolution && conversationId) {
      const placeholder = await supabase
        .from("messages")
        .insert({
          user_id: input.userId,
          conversation_id: conversationId,
          role: "assistant",
          content: input.text,
          status: "sent",
          external_message_id: null,
          created_at: nowIso,
        })
        .select("id")
        .maybeSingle();
      if (!placeholder.error && placeholder.data?.id) {
        placeholderMessageId = String(placeholder.data.id);
      }
    }

    return {
      integrationId,
      conversationId,
      canonicalChatId,
      candidates,
      placeholderMessageId,
      nowIso,
    };
  } catch (error) {
    console.error("[outreach] prepare hook history", error instanceof Error ? error.message : error);
    return empty;
  }
}

/**
 * Фаза 2 (после успешной отправки): обновляем превью/историю и, если включён force_activate_agent,
 * принудительно снимаем паузу у всех найденных диалогов этого контакта с выбранным агентом в WhatsApp.
 * Ошибка записи рассылку не ломает.
 */
async function finalizeOutreachConversation(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  input: {
    campaignId: string;
    userId: string;
    agentId: string;
    instanceId: string;
    rawContact: string;
    text: string;
    messageId: string | null;
    forceActivateAgent: boolean;
    prepared: PreparedOutreachSend;
  },
) {
  try {
    const { integrationId, canonicalChatId, placeholderMessageId, nowIso } = input.prepared;
    let conversationId = input.prepared.conversationId;
    const preview = input.text.slice(0, 140);

    if (integrationId && canonicalChatId) {
      if (!conversationId) {
        const { data: existingRows } = await supabase
          .from("conversations")
          .select("id, external_chat_id")
          .eq("integration_id", integrationId)
          .in("external_chat_id", input.prepared.candidates);
        const matched =
          (existingRows ?? []).find((row) => String(row.external_chat_id) === canonicalChatId) ??
          existingRows?.[0] ??
          null;
        conversationId = matched?.id ? String(matched.id) : null;
      }

      if (conversationId) {
        await supabase
          .from("conversations")
          .update({ agent_id: input.agentId, last_message_preview: preview, last_message_at: nowIso })
          .eq("id", conversationId);
      } else {
        const created = await supabase
          .from("conversations")
          .insert({
            user_id: input.userId,
            agent_id: input.agentId,
            integration_id: integrationId,
            external_chat_id: canonicalChatId,
            last_message_preview: preview,
            last_message_at: nowIso,
          })
          .select("id")
          .single();
        if (created.error || !created.data) throw new Error(created.error?.message ?? "conversation insert");
        conversationId = String(created.data.id);
      }

      if (placeholderMessageId) {
        if (input.messageId) {
          const updated = await supabase
            .from("messages")
            .update({ external_message_id: input.messageId })
            .eq("id", placeholderMessageId);
          if (updated.error && updated.error.code !== "23505") {
            console.error("[outreach] update hook message id", updated.error.message);
          }
        }
      } else {
        const inserted = await supabase.from("messages").insert({
          user_id: input.userId,
          conversation_id: conversationId,
          role: "assistant",
          content: input.text,
          status: "sent",
          external_message_id: input.messageId,
          created_at: nowIso,
        });
        if (inserted.error && inserted.error.code !== "23505") throw new Error(inserted.error.message);
      }
    }

    if (!input.forceActivateAgent) return;

    const targetIds = new Set<string>();
    if (conversationId) targetIds.add(conversationId);

    const { data: waIntegrations } = await supabase
      .from("integrations")
      .select("id")
      .eq("user_id", input.userId)
      .eq("provider", "whatsapp");
    const waIntegrationIds = (waIntegrations ?? []).map((row) => String(row.id));

    if (waIntegrationIds.length > 0) {
      const { data: agentConvs } = await supabase
        .from("conversations")
        .select("id, external_chat_id, contact_handle")
        .eq("user_id", input.userId)
        .eq("agent_id", input.agentId)
        .in("integration_id", waIntegrationIds);

      for (const row of agentConvs ?? []) {
        if (
          matchesOutreachContact(
            {
              external_chat_id: typeof row.external_chat_id === "string" ? row.external_chat_id : null,
              contact_handle: typeof row.contact_handle === "string" ? row.contact_handle : null,
            },
            { channel: "whatsapp", rawContact: input.rawContact },
          )
        ) {
          targetIds.add(String(row.id));
        }
      }
    }

    if (targetIds.size === 0) return;
    const ids = [...targetIds];
    const snapshots = await loadConversationPauseSnapshots(supabase, ids);

    const result = await reactivateConversationsForOutreach({
      forceActivateAgent: true,
      conversations: snapshots,
      activateConversation: async (convId) => writeBotFlag(supabase, convId, input.userId, true),
    });

    if (result.reactivatedIds.length > 0) {
      console.log(
        `[outreach] reactivated paused agent ${input.agentId} in conversation(s) ${result.reactivatedIds.join(", ")} (campaign ${input.campaignId})`,
      );
    }
    if (result.errors.length > 0) {
      console.error(
        `[outreach] failed to reactivate conversation(s) for campaign ${input.campaignId}:`,
        result.errors.map((item) => `${item.id}: ${item.error}`).join("; "),
      );
    }
  } catch (error) {
    console.error("[outreach] hook history", error instanceof Error ? error.message : error);
  }
}

async function loadConversationPauseSnapshots(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  conversationIds: string[],
): Promise<Array<{ id: string } & ConversationPauseSnapshot>> {
  const full = await supabase
    .from("conversations")
    .select("id, is_bot_active, bot_paused_until, bot_paused_reason, bot_resumed_at")
    .in("id", conversationIds);
  if (!full.error) {
    return (full.data ?? []).map((row) => ({
      id: String(row.id),
      is_bot_active: typeof row.is_bot_active === "boolean" ? row.is_bot_active : null,
      bot_paused_until: typeof row.bot_paused_until === "string" ? row.bot_paused_until : null,
      bot_paused_reason: typeof row.bot_paused_reason === "string" ? row.bot_paused_reason : null,
      bot_resumed_at: typeof row.bot_resumed_at === "string" ? row.bot_resumed_at : null,
    }));
  }

  const flags = await readBotFlags(supabase, conversationIds);
  return conversationIds.map((id) => ({
    id,
    is_bot_active: flags.get(id) ?? true,
    bot_paused_until: null,
    bot_paused_reason: null,
    bot_resumed_at: null,
  }));
}
