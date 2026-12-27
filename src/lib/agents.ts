import "server-only";

import { cache } from "react";

import {
  normalizeAgentModel,
  readActiveChannels,
  readAgentType,
  readFollowupInterval,
  readFollowupMaxCount,
  readHandoffDuration,
  readMessageLimit,
  readChannelDelays,
  readSplitMessages,
  readSplitPause,
  readTelegramType,
  readWidgetSettings,
  type AgentRecord,
  type AgentType,
  type VoiceAgentSummary,
} from "@/lib/agent-models";
import { getEffectiveUserId } from "@/lib/account-context";
import { readPublicAnalytics } from "@/lib/widget-analytics";
import type { ChatAgentOption } from "@/lib/chat-types";
import { readAntiBot } from "@/lib/agents/anti-bot";
import { readHumanize } from "@/lib/agents/humanize-text";
import { normalizeAgentCrmConfig } from "@/lib/crm/agent-routing";
import { readTextDemoConfig } from "@/lib/demo/text-demo-config";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const WORKSPACE_EMAIL = "owner@strike.local";

export async function getExistingWorkspaceUserId() {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(1);

  if (error) {
    throw new Error(error.message);
  }

  return (data?.[0]?.id as string | undefined) ?? null;
}

export const getWorkspaceUserId = cache(async () => {
  const existing = await getExistingWorkspaceUserId();
  if (existing) return existing;

  const supabase = createSupabaseAdminClient();

  const { data: listed, error: listError } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });

  if (listError) {
    throw new Error(listError.message);
  }

  const listedUser = listed.users.find((user) => user.email === WORKSPACE_EMAIL);
  const userId = listedUser?.id ?? (await createWorkspaceUser(supabase));

  const { error: profileError } = await supabase.from("profiles").upsert({
    id: userId,
    full_name: "STRIKE",
  });

  if (profileError) {
    throw new Error(profileError.message);
  }

  return userId;
});

async function createWorkspaceUser(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
) {
  const { data, error } = await supabase.auth.admin.createUser({
    email: WORKSPACE_EMAIL,
    email_confirm: true,
    user_metadata: { full_name: "STRIKE" },
  });

  if (error || !data.user) {
    throw new Error(error?.message ?? "Не удалось создать профиль");
  }

  return data.user.id;
}

/** Slim list for chat filters / nav previews — only text agents, no prompts or channel secrets. */
export async function listChatAgents(): Promise<ChatAgentOption[]> {
  const supabase = createSupabaseAdminClient();
  const userId = await getEffectiveUserId();
  let primary = await supabase
    .from("agents")
    .select("id, name, is_active, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_phone, created_at")
    .eq("user_id", userId)
    .eq("agent_type", "text")
    .is("system_role", null)
    .order("created_at", { ascending: false });

  if (primary.error && isMissingSystemRoleColumnError(primary.error.message)) {
    primary = await supabase
      .from("agents")
      .select("id, name, is_active, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_phone, created_at")
      .eq("user_id", userId)
      .eq("agent_type", "text")
      .order("created_at", { ascending: false });
  }

  const afterTypeFallback = primary.error?.message.includes("agent_type")
    ? await supabase
        .from("agents")
        .select("id, name, is_active, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_phone, created_at")
        .eq("user_id", userId)
        .is("system_role", null)
        .order("created_at", { ascending: false })
        .then(async (res) =>
          res.error && isMissingSystemRoleColumnError(res.error.message)
            ? supabase
                .from("agents")
                .select("id, name, is_active, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_phone, created_at")
                .eq("user_id", userId)
                .order("created_at", { ascending: false })
            : res,
        )
    : primary;

  // Миграция 20261022 (telegram_type / telegram_phone) ещё не применена.
  const listed =
    afterTypeFallback.error?.message.includes("telegram_type") || afterTypeFallback.error?.message.includes("telegram_phone")
      ? await supabase
          .from("agents")
          .select("id, name, is_active, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, created_at")
          .eq("user_id", userId)
          .is("system_role", null)
          .order("created_at", { ascending: false })
          .then(async (res) =>
            res.error && isMissingSystemRoleColumnError(res.error.message)
              ? supabase
                  .from("agents")
                  .select("id, name, is_active, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, created_at")
                  .eq("user_id", userId)
                  .order("created_at", { ascending: false })
              : res,
          )
      : afterTypeFallback;

  if (listed.error) {
    throw new Error(listed.error.message);
  }

  return (listed.data ?? []).map((row) => {
    const channels: ChatAgentOption["channels"] = [];
    if (row.wa_is_active === true) {
      channels.push({ provider: "whatsapp", label: row.wa_phone_number ? String(row.wa_phone_number) : "" });
    }
    if (row.tg_is_active === true) {
      const isUserbot = "telegram_type" in row && readTelegramType(row.telegram_type) === "userbot";
      const phone = isUserbot && "telegram_phone" in row && row.telegram_phone ? String(row.telegram_phone) : "";
      const username = row.tg_bot_username ? String(row.tg_bot_username) : "";
      channels.push({
        provider: "telegram",
        label: phone || (username && !username.startsWith("@") ? `@${username}` : username),
      });
    }
    return { id: String(row.id), name: String(row.name ?? "Агент"), channels };
  });
}

async function loadBaseAgentRows(supabase: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  const withPositionPrimary = await supabase
    .from("agents")
    .select("id, name, system_prompt, model, temperature, is_active, active_channels, channel_delays, human_handoff_duration, limit_agent_messages, limit_client_messages, limit_total_messages, split_messages, split_pause_min_sec, split_pause_max_sec, followup_enabled, followup_interval_hours, followup_max_count, followup_template, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_bot_token, telegram_phone, telegram_api_id, telegram_api_hash, telegram_session, telegram_chat_id, widget_position, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator, created_at")
    .eq("user_id", userId)
    .is("system_role", null)
    .order("created_at", { ascending: false });

  const withPosition =
    withPositionPrimary.error && isMissingSystemRoleColumnError(withPositionPrimary.error.message)
      ? await supabase
          .from("agents")
          .select("id, name, system_prompt, model, temperature, is_active, active_channels, channel_delays, human_handoff_duration, limit_agent_messages, limit_client_messages, limit_total_messages, split_messages, split_pause_min_sec, split_pause_max_sec, followup_enabled, followup_interval_hours, followup_max_count, followup_template, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_bot_token, telegram_phone, telegram_api_id, telegram_api_hash, telegram_session, telegram_chat_id, widget_position, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator, created_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
      : withPositionPrimary;

  const withDelay = withPosition.error?.message.includes("widget_position")
    ? await supabase
        .from("agents")
        .select("id, name, system_prompt, model, temperature, is_active, active_channels, channel_delays, human_handoff_duration, limit_agent_messages, limit_client_messages, limit_total_messages, split_messages, split_pause_min_sec, split_pause_max_sec, followup_enabled, followup_interval_hours, followup_max_count, followup_template, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_bot_token, telegram_phone, telegram_api_id, telegram_api_hash, telegram_session, telegram_chat_id, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator, created_at")
        .eq("user_id", userId)
        .is("system_role", null)
        .order("created_at", { ascending: false })
        .then(async (res) =>
          res.error && isMissingSystemRoleColumnError(res.error.message)
            ? supabase
                .from("agents")
                .select("id, name, system_prompt, model, temperature, is_active, active_channels, channel_delays, human_handoff_duration, limit_agent_messages, limit_client_messages, limit_total_messages, split_messages, split_pause_min_sec, split_pause_max_sec, followup_enabled, followup_interval_hours, followup_max_count, followup_template, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, telegram_type, telegram_bot_token, telegram_phone, telegram_api_id, telegram_api_hash, telegram_session, telegram_chat_id, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator, created_at")
                .eq("user_id", userId)
                .order("created_at", { ascending: false })
            : res,
        )
    : withPosition;

  const rows =
    withDelay.error?.message.includes("telegram_chat_id") ||
    withDelay.error?.message.includes("telegram_type") ||
    withDelay.error?.message.includes("telegram_bot_token") ||
    withDelay.error?.message.includes("telegram_phone") ||
    withDelay.error?.message.includes("telegram_api_id") ||
    withDelay.error?.message.includes("telegram_api_hash") ||
    withDelay.error?.message.includes("telegram_session") ||
    withDelay.error?.message.includes("widget_") ||
    withDelay.error?.message.includes("followup_") ||
    withDelay.error?.message.includes("limit_agent_messages") ||
    withDelay.error?.message.includes("human_handoff_duration") ||
    withDelay.error?.message.includes("channel_delays") ||
    withDelay.error?.message.includes("split_messages") ||
    withDelay.error?.message.includes("split_pause_")
      ? await supabase
          .from("agents")
          .select("id, name, system_prompt, model, temperature, is_active, active_channels, split_messages, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, created_at")
          .eq("user_id", userId)
          .is("system_role", null)
          .order("created_at", { ascending: false })
          .then(async (res) =>
            res.error && isMissingSystemRoleColumnError(res.error.message)
              ? supabase
                  .from("agents")
                  .select("id, name, system_prompt, model, temperature, is_active, active_channels, split_messages, wa_phone_number, wa_is_active, tg_bot_username, tg_is_active, created_at")
                  .eq("user_id", userId)
                  .order("created_at", { ascending: false })
              : res,
          )
      : withDelay;

  const listed = rows.error?.message?.includes("split_messages")
    ? await supabase
        .from("agents")
        .select("id, name, system_prompt, model, temperature, is_active, active_channels, created_at")
        .eq("user_id", userId)
        .is("system_role", null)
        .order("created_at", { ascending: false })
        .then(async (res) =>
          res.error && isMissingSystemRoleColumnError(res.error.message)
            ? supabase
                .from("agents")
                .select("id, name, system_prompt, model, temperature, is_active, active_channels, created_at")
                .eq("user_id", userId)
                .order("created_at", { ascending: false })
            : res,
        )
    : rows;

  if (listed.error) {
    throw new Error(listed.error.message);
  }
  return listed;
}

export async function listAgents(): Promise<AgentRecord[]> {
  const supabase = createSupabaseAdminClient();
  const userId = await getEffectiveUserId();

  // Параллелим все независимые запросы к agents: вместо 19 последовательных RTT уходит 1 RTT.
  const [
    listed,
    typeRows,
    orderRows,
    igRows,
    emailRows,
    humanizeRows,
    antiBotRows,
    linkRows,
    calendarRows,
    webhookRows,
    amoRows,
    pipedriveRows,
    bitrixRows,
    analyticsRows,
    smsRows,
    viberRows,
    mailRows,
    messengerRows,
    paymentRows,
    bookingRows,
    demoRows,
    crmConfigRows,
  ] = await Promise.all([
    loadBaseAgentRows(supabase, userId),
    supabase.from("agents").select("id, agent_type").eq("user_id", userId),
    supabase.from("agents").select("id, order_index").eq("user_id", userId),
    supabase.from("agents").select("id, instagram_account_id, instagram_username, instagram_avatar_url").eq("user_id", userId),
    supabase.from("agents").select("id, notify_email_enabled, notify_email_address").eq("user_id", userId),
    supabase.from("agents").select("id, humanize").eq("user_id", userId),
    supabase.from("agents").select("id, anti_bot").eq("user_id", userId),
    supabase.from("agents").select("id, read_links_in_chat").eq("user_id", userId),
    supabase.from("agents").select("id, gcal_refresh_token, gcal_timezone").eq("user_id", userId),
    supabase.from("agents").select("id, webhook_url, webhook_secret").eq("user_id", userId),
    supabase.from("agents").select("id, amo_domain, amo_access_token, amo_pipeline_id, amo_handoff_status_id").eq("user_id", userId),
    supabase.from("agents").select("id, pipedrive_api_token, pipedrive_pipeline_id, pipedrive_handoff_stage_id").eq("user_id", userId),
    supabase.from("agents").select("id, bitrix_webhook_url, bitrix_openline_id, bitrix_responsible_id, bitrix_handoff_status_id").eq("user_id", userId),
    supabase.from("agents").select("id, ym_counter_id, ga4_measurement_id, ga4_enabled").eq("user_id", userId),
    supabase.from("agents").select("id, twilio_sms_enabled, twilio_account_sid, twilio_auth_token, twilio_sms_number").eq("user_id", userId),
    supabase.from("agents").select("id, viber_enabled, viber_auth_token, viber_bot_name").eq("user_id", userId),
    supabase.from("agents").select("id, email_enabled, email_address, email_password, email_imap_host, email_imap_port, email_smtp_host, email_smtp_port").eq("user_id", userId),
    supabase.from("agents").select("id, fb_messenger_enabled, fb_page_id, fb_page_name, fb_page_access_token").eq("user_id", userId),
    supabase.from("agents").select("id, stripe_secret_key, stripe_currency, yookassa_shop_id, yookassa_secret_key, prodamus_shop_url, prodamus_secret_key, payment_success_message, payment_return_url").eq("user_id", userId),
    supabase.from("agents").select("id, yclients_platform, yclients_company_id, yclients_partner_token, dikidi_booking_url").eq("user_id", userId),
    supabase.from("agents").select("id, demo_enabled, demo_slug, demo_config").eq("user_id", userId),
    supabase.from("agents").select("id, crm_config").eq("user_id", userId),
  ]);

  const crmConfigById = new Map<string, ReturnType<typeof normalizeAgentCrmConfig>>(
    crmConfigRows.error
      ? []
      : (crmConfigRows.data ?? []).map((row) => [String(row.id), normalizeAgentCrmConfig(row.crm_config)] as const),
  );

  const demoById = new Map<string, ReturnType<typeof readTextDemoConfig>>(
    demoRows.error
      ? []
      : (demoRows.data ?? []).map((row) => [String(row.id), readTextDemoConfig(row)] as const),
  );

  const agentTypes = new Map<string, AgentType>(
    typeRows.error ? [] : (typeRows.data ?? []).map((row) => [String(row.id), readAgentType(row.agent_type)] as const),
  );
  const voiceIds = [...agentTypes.entries()].filter(([, type]) => type === "voice").map(([id]) => id);
  const voiceConfigRows =
    voiceIds.length > 0
      ? await supabase
          .from("voice_agent_configs")
          .select("agent_id, voice_name, voice_engine, language, widget_enabled")
          .in("agent_id", voiceIds)
      : { data: [], error: null };
  const voiceSummaryById = new Map<string, VoiceAgentSummary>(
    voiceConfigRows.error
      ? []
      : (voiceConfigRows.data ?? []).map((row) => [
          String(row.agent_id),
          {
            voice_name: typeof row.voice_name === "string" && row.voice_name ? row.voice_name : "Rachel",
            voice_engine: typeof row.voice_engine === "string" && row.voice_engine ? row.voice_engine : "cascade_elevenlabs",
            language: typeof row.language === "string" && row.language ? row.language : "auto",
            widget_enabled: row.widget_enabled !== false,
          },
        ] as const),
  );

  const orders = new Map<string, number>(
    orderRows.error ? [] : (orderRows.data ?? []).map((row) => [String(row.id), Number(row.order_index ?? 0)] as const),
  );

  const humanizeById = new Map<string, unknown>(
    humanizeRows.error ? [] : (humanizeRows.data ?? []).map((row) => [String(row.id), row.humanize] as const),
  );
  const antiBotById = new Map<string, unknown>(
    antiBotRows.error ? [] : (antiBotRows.data ?? []).map((row) => [String(row.id), row.anti_bot] as const),
  );
  const readLinksById = new Map<string, boolean>(
    linkRows.error ? [] : (linkRows.data ?? []).map((row) => [String(row.id), row.read_links_in_chat === true] as const),
  );
  const emails = new Map<string, { enabled: boolean; address: string | null }>(
    emailRows.error
      ? []
      : (emailRows.data ?? []).map((row) => [
          String(row.id),
          {
            enabled: row.notify_email_enabled === true,
            address: row.notify_email_address ? String(row.notify_email_address) : null,
          },
        ] as const),
  );
  const sms = new Map<string, { enabled: boolean; connected: boolean; accountSid: string | null; phoneNumber: string | null }>(
    smsRows.error
      ? []
      : (smsRows.data ?? []).map((row) => {
          const accountSid = typeof row.twilio_account_sid === "string" && row.twilio_account_sid.trim() ? row.twilio_account_sid.trim() : null;
          const phoneNumber = typeof row.twilio_sms_number === "string" && row.twilio_sms_number.trim() ? row.twilio_sms_number.trim() : null;
          const connected = Boolean(accountSid && phoneNumber && typeof row.twilio_auth_token === "string" && row.twilio_auth_token.trim());
          return [String(row.id), { enabled: row.twilio_sms_enabled === true, connected, accountSid, phoneNumber }] as const;
        }),
  );
  const viber = new Map<string, { enabled: boolean; connected: boolean; botName: string | null }>(
    viberRows.error
      ? []
      : (viberRows.data ?? []).map((row) => {
          const connected = typeof row.viber_auth_token === "string" && row.viber_auth_token.trim().length >= 20;
          const botName = typeof row.viber_bot_name === "string" && row.viber_bot_name.trim() ? row.viber_bot_name.trim() : null;
          return [String(row.id), { enabled: row.viber_enabled === true, connected, botName }] as const;
        }),
  );
  const mail = new Map<
    string,
    { enabled: boolean; connected: boolean; address: string | null; imapHost: string | null; imapPort: number; smtpHost: string | null; smtpPort: number }
  >(
    mailRows.error
      ? []
      : (mailRows.data ?? []).map((row) => {
          const address = typeof row.email_address === "string" && row.email_address.trim() ? row.email_address.trim() : null;
          const imapHost = typeof row.email_imap_host === "string" && row.email_imap_host.trim() ? row.email_imap_host.trim() : null;
          const smtpHost = typeof row.email_smtp_host === "string" && row.email_smtp_host.trim() ? row.email_smtp_host.trim() : null;
          const connected = Boolean(address && imapHost && smtpHost && typeof row.email_password === "string" && row.email_password.trim());
          return [
            String(row.id),
            {
              enabled: row.email_enabled === true,
              connected,
              address,
              imapHost,
              imapPort: Number(row.email_imap_port) || 993,
              smtpHost,
              smtpPort: Number(row.email_smtp_port) || 465,
            },
          ] as const;
        }),
  );
  const messenger = new Map<string, { enabled: boolean; connected: boolean; pageId: string | null; pageName: string | null }>(
    messengerRows.error
      ? []
      : (messengerRows.data ?? []).map((row) => {
          const pageId = typeof row.fb_page_id === "string" && row.fb_page_id.trim() ? row.fb_page_id.trim() : null;
          const pageName = typeof row.fb_page_name === "string" && row.fb_page_name.trim() ? row.fb_page_name.trim() : null;
          const connected = Boolean(pageId && typeof row.fb_page_access_token === "string" && row.fb_page_access_token.trim());
          return [String(row.id), { enabled: row.fb_messenger_enabled === true, connected, pageId, pageName }] as const;
        }),
  );
  const analytics = new Map<string, { ymCounterId: string | null; ga4MeasurementId: string | null; ga4Enabled: boolean }>(
    analyticsRows.error
      ? []
      : (analyticsRows.data ?? []).map((row) => {
          const publicIds = readPublicAnalytics(row as Record<string, unknown>);
          return [String(row.id), { ymCounterId: publicIds.ym_counter_id, ga4MeasurementId: publicIds.ga4_measurement_id, ga4Enabled: publicIds.ga4_enabled }] as const;
        }),
  );
  const payments = new Map<string, { stripe: boolean; currency: string; yookassa: boolean; shopId: string | null; prodamus: boolean; shopUrl: string | null; successMessage: string | null; returnUrl: string | null }>(
    paymentRows.error
      ? []
      : (paymentRows.data ?? []).map((row) => {
          const shopId = typeof row.yookassa_shop_id === "string" && row.yookassa_shop_id.trim() ? row.yookassa_shop_id.trim() : "";
          const shopUrl = typeof row.prodamus_shop_url === "string" && row.prodamus_shop_url.trim() ? row.prodamus_shop_url.trim() : "";
          const currency = typeof row.stripe_currency === "string" && row.stripe_currency.trim() ? row.stripe_currency.trim().toLowerCase() : "usd";
          return [
            String(row.id),
            {
              stripe: typeof row.stripe_secret_key === "string" && row.stripe_secret_key.trim().length > 0,
              currency,
              yookassa: Boolean(shopId) && typeof row.yookassa_secret_key === "string" && row.yookassa_secret_key.trim().length > 0,
              shopId: shopId || null,
              prodamus: Boolean(shopUrl) && typeof row.prodamus_secret_key === "string" && row.prodamus_secret_key.trim().length > 0,
              shopUrl: shopUrl || null,
              successMessage: typeof row.payment_success_message === "string" && row.payment_success_message.trim() ? row.payment_success_message : null,
              returnUrl: typeof row.payment_return_url === "string" && row.payment_return_url.trim() ? row.payment_return_url.trim() : null,
            },
          ] as const;
        }),
  );
  const booking = new Map<string, { connected: boolean; platform: "yclients" | "altegio"; companyId: string | null; dikidiUrl: string | null }>(
    bookingRows.error
      ? []
      : (bookingRows.data ?? []).map((row) => {
          const companyId = typeof row.yclients_company_id === "string" && row.yclients_company_id.trim() ? row.yclients_company_id.trim() : "";
          const partner = typeof row.yclients_partner_token === "string" && row.yclients_partner_token.trim().length > 0;
          const dikidi = typeof row.dikidi_booking_url === "string" ? row.dikidi_booking_url.trim() : "";
          return [
            String(row.id),
            {
              connected: Boolean(companyId) && partner,
              platform: row.yclients_platform === "altegio" ? "altegio" : "yclients",
              companyId: companyId || null,
              dikidiUrl: dikidi || null,
            },
          ] as const;
        }),
  );
  const bitrix = new Map<string, { connected: boolean; openLineId: string | null; responsibleId: string | null; statusId: string | null }>(
    bitrixRows.error
      ? []
      : (bitrixRows.data ?? []).map((row) => [
          String(row.id),
          {
            connected: typeof row.bitrix_webhook_url === "string" && row.bitrix_webhook_url.trim().length > 0,
            openLineId: typeof row.bitrix_openline_id === "string" && row.bitrix_openline_id.trim() ? row.bitrix_openline_id.trim() : null,
            responsibleId: row.bitrix_responsible_id ? String(row.bitrix_responsible_id) : null,
            statusId: typeof row.bitrix_handoff_status_id === "string" && row.bitrix_handoff_status_id.trim() ? row.bitrix_handoff_status_id.trim() : null,
          },
        ] as const),
  );
  const pipedrive = new Map<string, { connected: boolean; pipelineId: string | null; stageId: string | null }>(
    pipedriveRows.error
      ? []
      : (pipedriveRows.data ?? []).map((row) => [
          String(row.id),
          {
            connected: typeof row.pipedrive_api_token === "string" && row.pipedrive_api_token.trim().length > 0,
            pipelineId: row.pipedrive_pipeline_id ? String(row.pipedrive_pipeline_id) : null,
            stageId: row.pipedrive_handoff_stage_id ? String(row.pipedrive_handoff_stage_id) : null,
          },
        ] as const),
  );
  const amo = new Map<string, { connected: boolean; domain: string | null; pipelineId: string | null; statusId: string | null }>(
    amoRows.error
      ? []
      : (amoRows.data ?? []).map((row) => [
          String(row.id),
          {
            connected: typeof row.amo_access_token === "string" && row.amo_access_token.trim().length > 0,
            domain: typeof row.amo_domain === "string" && row.amo_domain.trim() ? row.amo_domain.trim() : null,
            pipelineId: row.amo_pipeline_id ? String(row.amo_pipeline_id) : null,
            statusId: row.amo_handoff_status_id ? String(row.amo_handoff_status_id) : null,
          },
        ] as const),
  );
  const webhooks = new Map<string, { url: string | null; secret: string | null }>(
    webhookRows.error
      ? []
      : (webhookRows.data ?? []).map((row) => [
          String(row.id),
          {
            url: typeof row.webhook_url === "string" && row.webhook_url.trim() ? row.webhook_url.trim() : null,
            secret: typeof row.webhook_secret === "string" && row.webhook_secret.trim() ? row.webhook_secret.trim() : null,
          },
        ] as const),
  );
  const calendars = new Map<string, { connected: boolean; timezone: string }>(
    calendarRows.error
      ? []
      : (calendarRows.data ?? []).map((row) => [
          String(row.id),
          {
            connected: typeof row.gcal_refresh_token === "string" && row.gcal_refresh_token.length > 0,
            timezone: typeof row.gcal_timezone === "string" && row.gcal_timezone ? row.gcal_timezone : "UTC",
          },
        ] as const),
  );

  const instagram = new Map<string, { id: string | null; username: string | null; avatar: string | null }>(
    igRows.error
      ? []
      : (igRows.data ?? []).map((row) => [
          String(row.id),
          {
            id: row.instagram_account_id ? String(row.instagram_account_id) : null,
            username: row.instagram_username ? String(row.instagram_username) : null,
            avatar: row.instagram_avatar_url ? String(row.instagram_avatar_url) : null,
          },
        ] as const),
  );

  const records = (listed.data ?? []).map((row) => {
    const resolvedDemo = demoRows.error
      ? readTextDemoConfig({ active_channels: "active_channels" in row ? row.active_channels : undefined })
      : (demoById.get(String(row.id)) ??
          readTextDemoConfig({ active_channels: "active_channels" in row ? row.active_channels : undefined }));
    return {
    id: row.id as string,
    agent_type: agentTypes.get(String(row.id)) ?? "text",
    voiceSummary: voiceSummaryById.get(String(row.id)) ?? null,
    textDemo: {
      enabled: resolvedDemo.enabled,
      slug: resolvedDemo.slug,
      config: resolvedDemo,
    },
    order_index: orders.get(String(row.id)) ?? 0,
    name: row.name as string,
    system_prompt: row.system_prompt as string,
    model: normalizeAgentModel(row.model),
    temperature: Number(row.temperature),
    is_active: Boolean(row.is_active),
    created_at: row.created_at as string,
    active_channels: readActiveChannels("active_channels" in row ? row.active_channels : undefined),
    channel_delays: readChannelDelays("channel_delays" in row ? row.channel_delays : undefined),
    human_handoff_duration: readHandoffDuration(
      "human_handoff_duration" in row ? row.human_handoff_duration : "1_hour",
    ),
    limit_agent_messages: readMessageLimit("limit_agent_messages" in row ? row.limit_agent_messages : 0),
    limit_client_messages: readMessageLimit("limit_client_messages" in row ? row.limit_client_messages : 0),
    limit_total_messages: readMessageLimit("limit_total_messages" in row ? row.limit_total_messages : 0),
    split_messages: readSplitMessages("split_messages" in row ? row.split_messages : false),
    split_pause_min_sec: readSplitPause(
      "split_pause_min_sec" in row ? row.split_pause_min_sec : null,
      "split_pause_max_sec" in row ? row.split_pause_max_sec : null,
    ).min,
    split_pause_max_sec: readSplitPause(
      "split_pause_min_sec" in row ? row.split_pause_min_sec : null,
      "split_pause_max_sec" in row ? row.split_pause_max_sec : null,
    ).max,
    followup_enabled: "followup_enabled" in row ? row.followup_enabled === true : false,
    followup_interval_hours: readFollowupInterval("followup_interval_hours" in row ? row.followup_interval_hours : undefined),
    followup_max_count: readFollowupMaxCount("followup_max_count" in row ? row.followup_max_count : undefined),
    followup_template: "followup_template" in row && row.followup_template ? String(row.followup_template) : null,
    humanize: readHumanize(humanizeById.get(String(row.id)) ?? null),
    anti_bot: readAntiBot(antiBotById.get(String(row.id)) ?? null),
    read_links_in_chat: readLinksById.get(String(row.id)) ?? false,
    waInstanceId: "wa_instance_id" in row && row.wa_instance_id ? String(row.wa_instance_id) : null,
    waApiToken: "wa_api_token" in row && row.wa_api_token ? String(row.wa_api_token) : null,
    waPhoneNumber: "wa_phone_number" in row && row.wa_phone_number ? String(row.wa_phone_number) : null,
    waIsActive: "wa_is_active" in row ? row.wa_is_active === true : false,
    tgBotUsername: "tg_bot_username" in row && row.tg_bot_username ? String(row.tg_bot_username) : null,
    tgIsActive: "tg_is_active" in row ? row.tg_is_active === true : false,
    igAccountId: instagram.get(String(row.id))?.id ?? null,
    igUsername: instagram.get(String(row.id))?.username ?? null,
    igAvatarUrl: instagram.get(String(row.id))?.avatar ?? null,
    telegram_type: readTelegramType("telegram_type" in row ? row.telegram_type : undefined),
    telegram_bot_token: "telegram_bot_token" in row && row.telegram_bot_token ? String(row.telegram_bot_token) : null,
    telegram_phone: "telegram_phone" in row && row.telegram_phone ? String(row.telegram_phone) : null,
    telegram_api_id: "telegram_api_id" in row && row.telegram_api_id ? String(row.telegram_api_id) : null,
    telegram_api_hash: "telegram_api_hash" in row && row.telegram_api_hash ? String(row.telegram_api_hash) : null,
    telegram_session: "telegram_session" in row && row.telegram_session ? String(row.telegram_session) : null,
    telegram_chat_id: "telegram_chat_id" in row && row.telegram_chat_id ? String(row.telegram_chat_id) : null,
    notify_email_enabled: emails.get(String(row.id))?.enabled ?? false,
    notify_email_address: emails.get(String(row.id))?.address ?? null,
    crm_config: crmConfigById.get(String(row.id)) ?? normalizeAgentCrmConfig(null),
    gcalConnected: calendars.get(String(row.id))?.connected ?? false,
    gcalTimezone: calendars.get(String(row.id))?.timezone ?? "UTC",
    webhook_url: webhooks.get(String(row.id))?.url ?? null,
    webhook_secret: webhooks.get(String(row.id))?.secret ?? null,
    amoConnected: amo.get(String(row.id))?.connected ?? false,
    amo_domain: amo.get(String(row.id))?.domain ?? null,
    amo_pipeline_id: amo.get(String(row.id))?.pipelineId ?? null,
    amo_handoff_status_id: amo.get(String(row.id))?.statusId ?? null,
    pipedriveConnected: pipedrive.get(String(row.id))?.connected ?? false,
    pipedrive_pipeline_id: pipedrive.get(String(row.id))?.pipelineId ?? null,
    pipedrive_handoff_stage_id: pipedrive.get(String(row.id))?.stageId ?? null,
    bitrixConnected: bitrix.get(String(row.id))?.connected ?? false,
    bitrix_openline_id: bitrix.get(String(row.id))?.openLineId ?? null,
    bitrix_responsible_id: bitrix.get(String(row.id))?.responsibleId ?? null,
    bitrix_handoff_status_id: bitrix.get(String(row.id))?.statusId ?? null,
    yclientsConnected: booking.get(String(row.id))?.connected ?? false,
    yclients_platform: booking.get(String(row.id))?.platform ?? "yclients",
    yclients_company_id: booking.get(String(row.id))?.companyId ?? null,
    dikidi_booking_url: booking.get(String(row.id))?.dikidiUrl ?? null,
    stripeConnected: payments.get(String(row.id))?.stripe ?? false,
    stripe_currency: payments.get(String(row.id))?.currency ?? "usd",
    yookassaConnected: payments.get(String(row.id))?.yookassa ?? false,
    yookassa_shop_id: payments.get(String(row.id))?.shopId ?? null,
    prodamusConnected: payments.get(String(row.id))?.prodamus ?? false,
    prodamus_shop_url: payments.get(String(row.id))?.shopUrl ?? null,
    payment_success_message: payments.get(String(row.id))?.successMessage ?? null,
    payment_return_url: payments.get(String(row.id))?.returnUrl ?? null,
    ym_counter_id: analytics.get(String(row.id))?.ymCounterId ?? null,
    ga4_measurement_id: analytics.get(String(row.id))?.ga4MeasurementId ?? null,
    ga4_enabled: analytics.get(String(row.id))?.ga4Enabled ?? false,
    twilio_sms_enabled: sms.get(String(row.id))?.enabled ?? false,
    twilioSmsConnected: sms.get(String(row.id))?.connected ?? false,
    twilio_account_sid: sms.get(String(row.id))?.accountSid ?? null,
    twilio_sms_number: sms.get(String(row.id))?.phoneNumber ?? null,
    viber_enabled: viber.get(String(row.id))?.enabled ?? false,
    viberConnected: viber.get(String(row.id))?.connected ?? false,
    viber_bot_name: viber.get(String(row.id))?.botName ?? null,
    email_enabled: mail.get(String(row.id))?.enabled ?? false,
    emailConnected: mail.get(String(row.id))?.connected ?? false,
    email_address: mail.get(String(row.id))?.address ?? null,
    email_imap_host: mail.get(String(row.id))?.imapHost ?? null,
    email_imap_port: mail.get(String(row.id))?.imapPort ?? 993,
    email_smtp_host: mail.get(String(row.id))?.smtpHost ?? null,
    email_smtp_port: mail.get(String(row.id))?.smtpPort ?? 465,
    fb_messenger_enabled: messenger.get(String(row.id))?.enabled ?? false,
    fbMessengerConnected: messenger.get(String(row.id))?.connected ?? false,
    fb_page_id: messenger.get(String(row.id))?.pageId ?? null,
    fb_page_name: messenger.get(String(row.id))?.pageName ?? null,
    ...readWidgetSettings(row as Record<string, unknown>),
  };
  });

  return records.sort((a, b) => a.order_index - b.order_index || b.created_at.localeCompare(a.created_at));
}

export async function getDashboardCounts() {
  const supabase = createSupabaseAdminClient();
  const [agents, conversations, messages] = await Promise.all([
    supabase
      .from("agents")
      .select("id", { count: "exact", head: true })
      .is("system_role", null)
      .then(async (res) =>
        res.error && isMissingSystemRoleColumnError(res.error.message)
          ? supabase.from("agents").select("id", { count: "exact", head: true })
          : res,
      ),
    supabase.from("conversations").select("id", { count: "exact", head: true }),
    supabase.from("messages").select("id", { count: "exact", head: true }),
  ]);

  const error = agents.error?.message ?? conversations.error?.message ?? messages.error?.message ?? null;

  return {
    agents: agents.count ?? 0,
    chats: conversations.count ?? 0,
    messages: messages.count ?? 0,
    error,
  };
}
