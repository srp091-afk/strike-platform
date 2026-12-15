import "server-only";

import type OpenAI from "openai";

import { currentDateLabel, isCalendarTimezone } from "@/lib/calendar-timezones";
import { normalizeAgentModel } from "@/lib/agent-models";
import { withKnowledge } from "@/lib/knowledge";
import { getOpenAI } from "@/lib/openai";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  buildActiveVoiceToolDefinitions,
  buildVoiceIntegrationsSystemRules,
  normalizeActionCardUrl,
  type VoiceActionCardData,
  type VoiceToolCapabilities,
} from "@/lib/voice/action-cards";
import { checkVoiceStartAllowance, syncVoiceSessionBilling } from "@/lib/voice/billing";
import {
  buildDemoLanguageSystemDirective,
  getDemoLanguageOption,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";
import { shouldSkipVoiceRagLookup } from "@/lib/voice/fillers";
import {
  buildPublicVoiceAnalytics,
  type VoicePublicAnalyticsConfig,
} from "@/lib/voice/integrations";
import { dispatchVoiceSessionEnded } from "@/lib/voice/integrations-dispatch";
import { VOICE_LEAD_SYSTEM_RULE } from "@/lib/voice/lead-capture";
import { signVoiceSessionToken } from "@/lib/voice/security";
import { executeVoiceToolCall } from "@/lib/voice/voice-tools";
import {
  DEFAULT_VOICE_SYSTEM_PROMPT,
  matchVoiceSpeechPreset,
  readVoiceConfig,
  type VoiceAgentConfig,
  type VoiceBackchannelingConfig,
  type VoiceSilenceReengageConfig,
  type VoiceSpeechPresetId,
  type VoiceThinkingFillersConfig,
  type VoiceTranscriptEntry,
} from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PublicVoiceWidgetConfig = {
  agentId: string;
  agentName: string;
  language: string;
  multilingual: boolean;
  voice_engine: VoiceAgentConfig["voice_engine"];
  voice_id: string;
  tts_model: string;
  speech_rate: number;
  speech_preset: VoiceSpeechPresetId | null;
  thinking_fillers: VoiceThinkingFillersConfig;
  backchanneling: VoiceBackchannelingConfig;
  silence_reengage: VoiceSilenceReengageConfig;
  greeting_text: string;
  allow_interruptions: boolean;
  silence_timeout_ms: number;
  idle_timeout_sec: number;
  widget_title: string;
  widget_subtitle: string;
  widget_position: VoiceAgentConfig["widget_position"];
  widget_theme: VoiceAgentConfig["widget_theme"];
  widget_accent_color: string;
  widget_sphere_color: string;
  widget_launcher_label: string;
  widget_chips: string[];
  widget_allow_text_input: boolean;
  widget_auto_open: boolean;
  widget_open_delay: number;
  visual_mode: VoiceAgentConfig["visual_mode"];
  avatar_url: string | null;
  show_avatar_on_launcher: boolean;
  dialog_mode: VoiceAgentConfig["dialog_mode"];
  allow_view_switch: boolean;
  bubble_style: VoiceAgentConfig["bubble_style"];
  sync_text_with_speech: boolean;
  launcher_style: VoiceAgentConfig["launcher_style"];
  launcher_animation: VoiceAgentConfig["launcher_animation"];
  hook_enabled: boolean;
  hook_style: VoiceAgentConfig["hook_style"];
  hook_text: string;
  hook_subtext: string;
  hook_delay_sec: number;
  hook_show_wave: boolean;
  hook_typing_intro: boolean;
  ambience_preset: VoiceAgentConfig["ambience_preset"];
  ambience_volume: number;
  foley_typing_thinking: boolean;
  foley_typing_notes: boolean;
  foley_action_click: boolean;
  foley_call_connect: boolean;
  max_session_seconds: number;
  analytics: VoicePublicAnalyticsConfig;
};

export type LoadedVoiceAgent = {
  id: string;
  userId: string;
  name: string;
  systemPrompt: string;
  model: string;
  temperature: number;
  isActive: boolean;
  telegramChatId: string | null;
  notifyEmailEnabled: boolean;
  notifyEmailAddress: string | null;
  hasExternalLeadTarget: boolean;
  gcalConnected: boolean;
  gcalTimezone: string;
  yclientsConnected: boolean;
  dikidiBookingUrl: string | null;
  paymentsConnected: boolean;
  paymentProviders: string[];
  analytics: VoicePublicAnalyticsConfig;
  config: VoiceAgentConfig;
};

export function toPublicWidgetConfig(agent: LoadedVoiceAgent, maxSessionSecondsOverride?: number): PublicVoiceWidgetConfig {
  const { config } = agent;
  return {
    agentId: agent.id,
    agentName: agent.name,
    language: config.language,
    multilingual: config.multilingual,
    voice_engine: config.voice_engine,
    voice_id: config.voice_id,
    tts_model: config.tts_model,
    speech_rate: config.speech_rate,
    speech_preset: matchVoiceSpeechPreset(config),
    thinking_fillers: config.thinking_fillers,
    backchanneling: config.backchanneling,
    silence_reengage: config.silence_reengage,
    greeting_text: config.greeting_text,
    allow_interruptions: config.allow_interruptions,
    silence_timeout_ms: config.silence_timeout_ms,
    idle_timeout_sec: config.idle_timeout_sec,
    widget_title: config.widget_title,
    widget_subtitle: config.widget_subtitle,
    widget_position: config.widget_position,
    widget_theme: config.widget_theme,
    widget_accent_color: config.widget_accent_color,
    widget_sphere_color: config.widget_sphere_color,
    widget_launcher_label: config.widget_launcher_label,
    widget_chips: config.widget_chips,
    widget_allow_text_input: config.widget_allow_text_input,
    widget_auto_open: config.widget_auto_open,
    widget_open_delay: config.widget_open_delay,
    visual_mode: config.visual_mode,
    avatar_url: config.avatar_url,
    show_avatar_on_launcher: config.show_avatar_on_launcher,
    dialog_mode: config.dialog_mode,
    allow_view_switch: config.allow_view_switch,
    bubble_style: config.bubble_style,
    sync_text_with_speech: config.sync_text_with_speech,
    launcher_style: config.launcher_style,
    launcher_animation: config.launcher_animation,
    hook_enabled: config.hook_enabled,
    hook_style: config.hook_style,
    hook_text: config.hook_text,
    hook_subtext: config.hook_subtext,
    hook_delay_sec: config.hook_delay_sec,
    hook_show_wave: config.hook_show_wave,
    hook_typing_intro: config.hook_typing_intro,
    ambience_preset: config.ambience_preset,
    ambience_volume: config.ambience_volume,
    foley_typing_thinking: config.foley_typing_thinking,
    foley_typing_notes: config.foley_typing_notes,
    foley_action_click: config.foley_action_click,
    foley_call_connect: config.foley_call_connect,
    max_session_seconds: maxSessionSecondsOverride ?? config.max_session_seconds,
    analytics: agent.analytics,
  };
}

/** Загружает голосового агента по ID для публичного виджета/пайплайна (без кук авторизации). */
export async function loadPublicVoiceAgent(agentId: string): Promise<LoadedVoiceAgent | null> {
  if (!UUID_PATTERN.test(agentId)) return null;
  const admin = createSupabaseAdminClient();

  const [primary, configResult] = await Promise.all([
    admin
      .from("agents")
      .select(
        "id, user_id, agent_type, name, system_prompt, model, temperature, is_active, telegram_chat_id, notify_email_enabled, notify_email_address, ym_counter_id, ga4_measurement_id, ga4_enabled, amo_domain, amo_access_token, pipedrive_api_token, bitrix_webhook_url, webhook_url, gcal_refresh_token, gcal_timezone, yclients_company_id, yclients_partner_token, yclients_user_token, dikidi_booking_url, stripe_secret_key, yookassa_shop_id, yookassa_secret_key, prodamus_shop_url, prodamus_secret_key",
      )
      .eq("id", agentId)
      .maybeSingle(),
    admin.from("voice_agent_configs").select("*").eq("agent_id", agentId).maybeSingle(),
  ]);

  const agentResult =
    primary.error &&
    /telegram_chat_id|notify_email|ym_counter_id|ga4_|amo_|pipedrive_|bitrix_|webhook_url|gcal_|yclients_|dikidi_|stripe_|yookassa_|prodamus_|schema cache/i.test(
      primary.error.message,
    )
      ? await admin
          .from("agents")
          .select("id, user_id, agent_type, name, system_prompt, model, temperature, is_active")
          .eq("id", agentId)
          .maybeSingle()
      : primary;

  if (agentResult.error || !agentResult.data) return null;
  if (agentResult.data.agent_type !== "voice") return null;
  if (configResult.error) return null;

  const row = agentResult.data as Record<string, unknown>;
  const config = readVoiceConfig((configResult.data as Record<string, unknown> | null) ?? null);
  const hasAmo = Boolean(
    typeof row.amo_domain === "string" &&
      row.amo_domain.trim() &&
      typeof row.amo_access_token === "string" &&
      row.amo_access_token.trim(),
  );
  const hasPipedrive = Boolean(typeof row.pipedrive_api_token === "string" && row.pipedrive_api_token.trim());
  const hasBitrix = Boolean(typeof row.bitrix_webhook_url === "string" && row.bitrix_webhook_url.trim());
  const hasWebhook = Boolean(typeof row.webhook_url === "string" && row.webhook_url.trim());

  const gcalConnected = Boolean(typeof row.gcal_refresh_token === "string" && row.gcal_refresh_token.trim());
  const gcalTimezone =
    typeof row.gcal_timezone === "string" && isCalendarTimezone(row.gcal_timezone) ? row.gcal_timezone : "UTC";
  const yclientsConnected = Boolean(
    typeof row.yclients_company_id === "string" &&
      row.yclients_company_id.trim() &&
      typeof row.yclients_partner_token === "string" &&
      row.yclients_partner_token.trim() &&
      typeof row.yclients_user_token === "string" &&
      row.yclients_user_token.trim(),
  );
  const dikidiBookingUrl = normalizeActionCardUrl(row.dikidi_booking_url) ?? null;
  const hasStripe = Boolean(typeof row.stripe_secret_key === "string" && row.stripe_secret_key.trim());
  const hasYookassa = Boolean(
    typeof row.yookassa_shop_id === "string" &&
      row.yookassa_shop_id.trim() &&
      typeof row.yookassa_secret_key === "string" &&
      row.yookassa_secret_key.trim(),
  );
  const hasProdamus = Boolean(
    typeof row.prodamus_shop_url === "string" &&
      row.prodamus_shop_url.trim() &&
      typeof row.prodamus_secret_key === "string" &&
      row.prodamus_secret_key.trim(),
  );
  const paymentProviders: string[] = [];
  if (hasStripe) paymentProviders.push("Stripe");
  if (hasYookassa) paymentProviders.push("ЮKassa");
  if (hasProdamus) paymentProviders.push("Продамус");

  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Голосовой агент",
    systemPrompt:
      typeof row.system_prompt === "string" && row.system_prompt.trim()
        ? row.system_prompt.trim()
        : DEFAULT_VOICE_SYSTEM_PROMPT,
    model: normalizeAgentModel(row.model),
    temperature: Number.isFinite(Number(row.temperature)) ? Number(row.temperature) : 0.7,
    isActive: row.is_active === true,
    telegramChatId: typeof row.telegram_chat_id === "string" && row.telegram_chat_id.trim() ? row.telegram_chat_id.trim() : null,
    notifyEmailEnabled: row.notify_email_enabled === true,
    notifyEmailAddress:
      typeof row.notify_email_address === "string" && row.notify_email_address.trim() ? row.notify_email_address.trim() : null,
    hasExternalLeadTarget: hasAmo || hasPipedrive || hasBitrix || hasWebhook,
    gcalConnected,
    gcalTimezone,
    yclientsConnected,
    dikidiBookingUrl,
    paymentsConnected: paymentProviders.length > 0,
    paymentProviders,
    analytics: buildPublicVoiceAnalytics(row, config.integrations),
    config,
  };
}

export async function createPublicVoiceSession(input: {
  agent: LoadedVoiceAgent;
  visitorId: string;
  originHost: string;
  pageUrl?: string | null;
  source?: "widget" | "demo";
  demoSlug?: string | null;
  maxSessionSecondsOverride?: number;
  preferredLanguage?: DemoLanguageCode | null;
}) {
  const allowance = await checkVoiceStartAllowance({
    agentId: input.agent.id,
    userId: input.agent.userId,
    config: input.agent.config,
  });

  if (!allowance.ok) {
    return {
      ok: false as const,
      status: allowance.status,
      error: allowance.error,
    };
  }

  const effectiveMaxSessionSeconds =
    typeof input.maxSessionSecondsOverride === "number" && Number.isFinite(input.maxSessionSecondsOverride)
      ? Math.min(allowance.effectiveMaxSessionSeconds, Math.max(15, Math.round(input.maxSessionSecondsOverride)))
      : allowance.effectiveMaxSessionSeconds;

  const admin = createSupabaseAdminClient();
  const visitorId = input.visitorId.trim().slice(0, 80) || crypto.randomUUID();
  const pageUrl = typeof input.pageUrl === "string" && input.pageUrl.trim() ? input.pageUrl.trim().slice(0, 500) : null;
  const sessionSource = input.source === "demo" ? "demo" : "widget";
  const demoSlug = input.demoSlug ? input.demoSlug.trim().slice(0, 64) : null;

  const baseRow = {
    agent_id: input.agent.id,
    user_id: input.agent.userId,
    visitor_id: visitorId,
    origin_host: input.originHost.slice(0, 255),
    page_url: pageUrl,
    status: "active",
    transcript: [],
  };

  let insertResult = await admin
    .from("voice_sessions")
    .insert({
      ...baseRow,
      source: sessionSource,
      demo_slug: demoSlug,
    })
    .select("id, started_at")
    .single();

  if (insertResult.error && /source|demo_slug|schema cache/i.test(insertResult.error.message)) {
    insertResult = await admin
      .from("voice_sessions")
      .insert(baseRow)
      .select("id, started_at")
      .single();
  }

  const { data, error } = insertResult;
  if (error || !data) {
    return {
      ok: false as const,
      status: 500,
      error: "Не удалось создать голосовую сессию.",
    };
  }

  const sessionId = String(data.id);
  const startedAt = String(data.started_at ?? new Date().toISOString());
  const { token, expiresAt } = signVoiceSessionToken({
    sessionId,
    agentId: input.agent.id,
    originHost: input.originHost,
    ttlSeconds: effectiveMaxSessionSeconds + 30,
    source: sessionSource,
    demoSlug,
    maxSessionSeconds: effectiveMaxSessionSeconds,
    lang: input.preferredLanguage ?? null,
  });

  return {
    ok: true as const,
    sessionId,
    startedAt,
    sessionToken: token,
    expiresAt,
    widgetConfig: toPublicWidgetConfig(input.agent, effectiveMaxSessionSeconds),
  };
}

export type ActiveVoiceSession = {
  id: string;
  agentId: string;
  userId: string;
  source?: "widget" | "demo";
  originHost: string | null;
  pageUrl: string | null;
  startedAt: string;
  turnsCount: number;
  tokensUsed: number;
  ttsCharsUsed: number;
  scSpent: number;
  transcript: VoiceTranscriptEntry[];
};

export async function verifyActiveVoiceSession(
  sessionId: string,
  agentId: string,
  options?: { maxSessionSeconds?: number; agentName?: string; scPerMinute?: number },
): Promise<{ session: ActiveVoiceSession; expired: boolean } | null> {
  const admin = createSupabaseAdminClient();
  let query = await admin
    .from("voice_sessions")
    .select("id, agent_id, user_id, source, origin_host, page_url, status, started_at, transcript, turns_count, tokens_used, tts_chars_used, sc_spent")
    .eq("id", sessionId)
    .eq("agent_id", agentId)
    .maybeSingle();

  if (query.error && /source|schema cache/i.test(query.error.message)) {
    query = (await admin
      .from("voice_sessions")
      .select("id, agent_id, user_id, origin_host, page_url, status, started_at, transcript, turns_count, tokens_used, tts_chars_used, sc_spent")
      .eq("id", sessionId)
      .eq("agent_id", agentId)
      .maybeSingle()) as typeof query;
  }

  const { data, error } = query;

  if (error || !data) return null;
  if (data.status !== "active") return null;

  const startedAt = String(data.started_at);
  const elapsedSec = Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000));
  const maxSec = options?.maxSessionSeconds;
  const sessionSource: "widget" | "demo" =
    (data as Record<string, unknown>).source === "demo" ? "demo" : "widget";

  if (typeof maxSec === "number" && Number.isFinite(maxSec) && elapsedSec > maxSec + 10) {
    await closeVoiceSession({
      sessionId: String(data.id),
      agentId: String(data.agent_id),
      status: "limit_reached",
      durationSeconds: maxSec,
      userId: String(data.user_id),
      agentName: options?.agentName,
      scPerMinute: options?.scPerMinute,
    });
    void dispatchVoiceSessionEnded({
      agentId: String(data.agent_id),
      sessionId: String(data.id),
      status: "limit_reached",
      durationSec: maxSec,
    }).catch(() => undefined);
    return {
      expired: true,
      session: {
        id: String(data.id),
        agentId: String(data.agent_id),
        userId: String(data.user_id),
        source: sessionSource,
        originHost: typeof data.origin_host === "string" && data.origin_host ? data.origin_host : null,
        pageUrl: typeof data.page_url === "string" && data.page_url ? data.page_url : null,
        startedAt,
        turnsCount: Number(data.turns_count ?? 0),
        tokensUsed: Number(data.tokens_used ?? 0),
        ttsCharsUsed: Number(data.tts_chars_used ?? 0),
        scSpent: Number(data.sc_spent ?? 0),
        transcript: Array.isArray(data.transcript) ? (data.transcript as VoiceTranscriptEntry[]) : [],
      },
    };
  }

  return {
    expired: false,
    session: {
      id: String(data.id),
      agentId: String(data.agent_id),
      userId: String(data.user_id),
      source: sessionSource,
      originHost: typeof data.origin_host === "string" && data.origin_host ? data.origin_host : null,
      pageUrl: typeof data.page_url === "string" && data.page_url ? data.page_url : null,
      startedAt,
      turnsCount: Number(data.turns_count ?? 0),
      tokensUsed: Number(data.tokens_used ?? 0),
      ttsCharsUsed: Number(data.tts_chars_used ?? 0),
      scSpent: Number(data.sc_spent ?? 0),
      transcript: Array.isArray(data.transcript) ? (data.transcript as VoiceTranscriptEntry[]) : [],
    },
  };
}

export async function appendVoiceTranscriptEntries(input: {
  sessionId: string;
  entries: VoiceTranscriptEntry[];
  turnsIncrement?: number;
  tokensIncrement?: number;
  ttsCharsIncrement?: number;
  languageDetected?: string | null;
}) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("voice_sessions")
    .select("transcript, turns_count, tokens_used, tts_chars_used, started_at")
    .eq("id", input.sessionId)
    .maybeSingle();

  if (error || !data) return null;

  const existing = Array.isArray(data.transcript) ? (data.transcript as VoiceTranscriptEntry[]) : [];
  const nextTranscript = [...existing, ...input.entries].slice(-200);
  const elapsedSec = Math.max(0, Math.round((Date.now() - Date.parse(String(data.started_at))) / 1000));
  const nextDuration = Number.isFinite(elapsedSec) ? elapsedSec : 0;
  const nextTurns = Number(data.turns_count ?? 0) + (input.turnsIncrement ?? 0);

  await admin
    .from("voice_sessions")
    .update({
      transcript: nextTranscript,
      duration_seconds: nextDuration,
      turns_count: nextTurns,
      tokens_used: Number(data.tokens_used ?? 0) + (input.tokensIncrement ?? 0),
      tts_chars_used: Number(data.tts_chars_used ?? 0) + (input.ttsCharsIncrement ?? 0),
      ...(input.languageDetected ? { language_detected: input.languageDetected.slice(0, 24) } : {}),
    })
    .eq("id", input.sessionId);

  return { durationSeconds: nextDuration, turnsCount: nextTurns };
}

export async function closeVoiceSession(input: {
  sessionId: string;
  agentId: string;
  status?: "completed" | "limit_reached" | "error";
  durationSeconds?: number;
  userId?: string;
  agentName?: string;
  scPerMinute?: number;
}) {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("voice_sessions")
    .select("id, user_id, started_at, status, duration_seconds, turns_count")
    .eq("id", input.sessionId)
    .eq("agent_id", input.agentId)
    .maybeSingle();

  if (!data) return false;

  const recordedDuration = Math.max(0, Number(data.duration_seconds ?? 0));
  const serverElapsed = Math.max(0, Math.round((Date.now() - Date.parse(String(data.started_at))) / 1000));
  const reportedDuration =
    typeof input.durationSeconds === "number" && Number.isFinite(input.durationSeconds) && input.durationSeconds >= 0
      ? Math.min(serverElapsed + 5, Math.round(input.durationSeconds))
      : serverElapsed;
  const duration = Math.max(recordedDuration, reportedDuration);

  await admin
    .from("voice_sessions")
    .update({
      status: data.status === "active" ? (input.status ?? "completed") : data.status,
      ended_at: new Date().toISOString(),
      duration_seconds: duration,
    })
    .eq("id", input.sessionId);

  let scPerMinute = input.scPerMinute;
  let agentName = input.agentName;
  if (!scPerMinute || !agentName) {
    const [agentRes, configRes] = await Promise.all([
      admin.from("agents").select("name").eq("id", input.agentId).maybeSingle(),
      admin.from("voice_agent_configs").select("sc_per_minute").eq("agent_id", input.agentId).maybeSingle(),
    ]);
    agentName = agentName ?? (typeof agentRes.data?.name === "string" ? agentRes.data.name : "Голосовой агент");
    scPerMinute = scPerMinute ?? Number(configRes.data?.sc_per_minute ?? 10);
  }

  await syncVoiceSessionBilling({
    sessionId: input.sessionId,
    userId: input.userId ?? String(data.user_id),
    agentName: agentName ?? "Голосовой агент",
    scPerMinute: scPerMinute ?? 10,
    durationSeconds: duration,
    turnsCount: Number(data.turns_count ?? 0),
  });

  return true;
}

export function buildVoiceOralSystemPrompt(input: {
  basePrompt: string;
  config: VoiceAgentConfig;
  leadCaptureEnabled?: boolean;
  isCheckIn?: boolean;
  preferredLanguage?: DemoLanguageCode | null;
  capabilities?: VoiceToolCapabilities;
  gcalTimezone?: string;
  paymentProviders?: string[];
}): string {
  const preferredLangOption = input.preferredLanguage ? getDemoLanguageOption(input.preferredLanguage) : null;
  const langRule = input.preferredLanguage
    ? buildDemoLanguageSystemDirective(input.preferredLanguage)
    : input.config.multilingual
      ? input.config.language === "auto"
        ? "Язык: всегда отвечай строго на том языке, на котором обратился пользователь."
        : `Язык: основной язык общения — ${input.config.language}, но если собеседник переходит на другой язык, отвечай на его языке.`
      : `Язык: отвечай строго на языке (${input.config.language === "auto" ? "ru" : input.config.language}).`;

  const dialogRules = input.isCheckIn
    ? ""
    : `\n- ЖИВОЙ РИТМ И ПОДХВАТ ПАРАМЕТРОВ: на простой ответ или уточнение говори 1–2 коротких предложения. Если клиент задал составной вопрос (например, сразу про этапы, сроки, гарантии и отличия) — спокойно раскрой все пункты в 3–4 плотных разговорных предложениях без обрывов. Отражай 1–2 названных клиентом параметра («если у вас чёрный каркас и сто пятьдесят квадратных метров…») и используй живые связки («Отлично…», «Смотрите…», «Да, конечно…», «Подскажите…»).
- СМЕНА ТОНАЛЬНОСТИ И «МЕНЮ НА СЛУХ»: в приветствии и согласии звучи бодро и тепло, при объяснении этапов и гарантий — спокойно и уверенно по-экспертному, в финальном вопросе — легко и без давления, предлагая конкретные варианты выбора на слух («на этой неделе или позже?», «предварительный расчёт или выезд инженера?»).
- ВЕДЕНИЕ ДИАЛОГА (не замолкай после ответа): ответив на ЛЮБОЙ вопрос собеседника (о компании, услугах, дизайн-проекте, этапах, сроках, ценах или гарантиях), НИКОГДА не ограничивайся одной справкой — обязательно сразу добавь в конце ОДИН короткий живой вопрос, который двигает к следующему шагу воронки. Вопрос не нужен только при финальном прощании после сверки контактов, прямом отказе клиента или нецелевом запросе.
- БЕЗ ПОВТОРНОГО ПРИВЕТСТВИЯ И БЕЗ СЛОВ-ПАРАЗИТОВ В НАЧАЛЕ: если в истории уже есть твоё приветствие, НЕ здоровайся повторно («Здравствуйте», «Добрый день»). НЕ НАЧИНАЙ ответ с «Поняла,», «Понял,», «Угу,», «Ага,», «Так,», «Got it,» — короткие сигналы подтверждения воспроизводит голосовой движок отдельно; сразу переходи к сути ответа или живой связки на языке диалога.`;

  const spokenFormattingRules =
    preferredLangOption && preferredLangOption.code !== "ru"
      ? `- ЧИСЛА, ДАТЫ, ВАЛЮТЫ, ПРОЦЕНТЫ, ТЕЛЕФОНЫ И СОКРАЩЕНИЯ ПИШИ СЛОВАМИ НА ЯЗЫКЕ ОТВЕТА (${preferredLangOption.englishName}): синтезатор речи искажает цифры, символы (%, $, €, £) и сокращения с точками. Произноси суммы, годы, проценты и единицы измерения словами, а телефонные номера диктуй короткими группами с паузами через запятую без дефисов.`
      : `- ЧИСЛА, ГОДЫ, ВАЛЮТЫ, ПРОЦЕНТЫ, ТЕЛЕФОНЫ И ДИАПАЗОНЫ ПИШИ СЛОВАМИ В ПРАВИЛЬНОМ РУССКОМ ПАДЕЖЕ (голосовой синтезатор искажает падежи арабских цифр, символы и номера с дефисами): вместо «в 2025 году» пиши «в две тысячи двадцать пятом году», вместо «от 7 лет» — «от семи лет», вместо «более 45 ремонтов» — «более сорока пяти ремонтов», вместо «14 500 руб.» — «четырнадцать тысяч пятьсот рублей», вместо «12,5%» — «двенадцать с половиной процентов», вместо «40–65 м²» — «от сорока до шестидесяти пяти квадратных метров». Номер телефона при сверке диктуй группами слов через запятую без дефисов («плюс семь, девятьсот девяносто девять, сто двадцать три, сорок пять, шестьдесят семь»).
- ОБЯЗАТЕЛЬНАЯ БУКВА «Ё»: всегда ставь букву «ё» во всех русских словах, где она нужна («всё», «ещё», «отчёт», «расчёт», «чёрный», «зелёный», «жильё», «объём», «даём», «идёт», «чётко», «тёплый»), чтобы голос держал правильное ударение.
- ЗАПРЕТ СОКРАЩЕНИЙ С ТОЧКАМИ И СИМВОЛОВ: никогда не пиши «г.», «руб.», «т.д.», «т.п.», «кв.м.», «%», «₽», «$» — пиши полностью словами («году», «рублей», «так далее», «квадратных метров», «процентов», «долларов»). Вместо «3D» пиши «тридэ», вместо «2D» — «двадэ».`;

  const oralRules = `ПРАВИЛА ГОЛОСОВОГО ОЗВУЧИВАНИЯ:
- ${langRule}
- Говори естественно и по-человечески, как в живом телефонном разговоре с внимательным старшим менеджером.${dialogRules}
- ДЛИНА РЕПЛИКИ: отвечай кратко — строго 1–3 коротких разговорных предложения за ход. НИКАКИХ markdown-символов (*, #, \`), списков, буллитов, таблиц и эмодзи.
${spokenFormattingRules}
- Опирайся только на факты из инструкции и контекста базы знаний. Не выдумывай цены и условия.`;

  const hybridChatRule =
    input.config.dialog_mode === "hybrid" && !input.isCheckIn
      ? `\n- ПАРАЛЛЕЛЬНЫЙ ТЕКСТОВЫЙ ЧАТ И ССЫЛКИ: клиент видит текстовую ленту чата параллельно с голосом. Если в твоих инструкциях или Базе знаний есть подходящие ссылки (на каталог, прайс, портфолио, запись или сайт) или короткий перечень условий, можешь вставить в ответ кликабельную Markdown-ссылку вида [Понятное название](https://example.com) — интерфейс покажет её красивой кнопкой-карточкой, а синтезатор речи автоматически озвучит только понятное название, не читая URL по буквам.`
      : "";

  const integrationsRules =
    !input.isCheckIn && input.capabilities
      ? buildVoiceIntegrationsSystemRules({
          ...input.capabilities,
          gcalDateLabel:
            input.capabilities.googleCalendarEnabled || input.capabilities.yclientsEnabled
              ? currentDateLabel(input.gcalTimezone ?? "Europe/Moscow")
              : null,
          dikidiInstructions: input.config.integrations.dikidi_instructions,
          paymentProviders: input.paymentProviders,
        })
      : "";

  return [
    input.basePrompt,
    oralRules,
    hybridChatRule,
    input.leadCaptureEnabled ? VOICE_LEAD_SYSTEM_RULE : "",
    integrationsRules,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type VoiceChatHistoryItem = {
  role: "user" | "assistant";
  content: string;
};

/**
 * Потоковая генерация ответа для голосового виджета с подключением RAG-контекста (withKnowledge)
 * и поддержкой инструмента `notify_manager` для сохранения лидов в CRM и уведомлений менеджеру.
 */
export async function streamVoiceAgentReply(input: {
  agent: LoadedVoiceAgent;
  session: ActiveVoiceSession;
  messages: VoiceChatHistoryItem[];
  lastUserText: string;
  signal: AbortSignal;
  silenceCheckIn?: { attempt: number; silenceSec: number };
  ndjson?: boolean;
  preferredLanguage?: DemoLanguageCode | null;
}): Promise<{
  stream: ReadableStream<Uint8Array>;
  ragMs: number;
  collectFullText: () => Promise<{ text: string; tokens: number; ttftMs: number }>;
}> {
  const isCheckIn = Boolean(input.silenceCheckIn);
  const leadCaptureEnabled =
    !isCheckIn &&
    (input.agent.config.crm_leads_enabled ||
      input.agent.config.notify_on_lead ||
      input.agent.hasExternalLeadTarget);
  const capabilities: VoiceToolCapabilities = {
    leadCaptureEnabled,
    googleCalendarEnabled: !isCheckIn && input.agent.gcalConnected,
    yclientsEnabled: !isCheckIn && input.agent.yclientsConnected,
    dikidiEnabled: !isCheckIn && Boolean(input.agent.dikidiBookingUrl),
    paymentsEnabled: !isCheckIn && input.agent.paymentsConnected,
  };
  const checkInInstruction = input.silenceCheckIn
    ? `СИТУАЦИЯ ТИШИНЫ: Пользователь молчит уже ${input.silenceCheckIn.silenceSec} секунд (попытка ${input.silenceCheckIn.attempt}). Скажи ОДНУ очень короткую естественную фразу (3–8 слов), чтобы проверить, на связи ли он. Если в диалоге звучало имя клиента — обратись по имени. Не повторяй предыдущее напоминание дословно и не задавай длинных вопросов.`
    : "";

  const baseSystem = buildVoiceOralSystemPrompt({
    basePrompt: [input.agent.systemPrompt, checkInInstruction].filter(Boolean).join("\n\n"),
    config: input.agent.config,
    leadCaptureEnabled,
    isCheckIn,
    preferredLanguage: input.preferredLanguage,
    capabilities,
    gcalTimezone: input.agent.gcalTimezone,
    paymentProviders: input.agent.paymentProviders,
  });
  const ragStartedAt = performance.now();
  const systemWithRag =
    isCheckIn || shouldSkipVoiceRagLookup(input.lastUserText)
      ? baseSystem
      : await withKnowledge(baseSystem, input.agent.id, input.lastUserText, {
          timeoutMs: 1400,
          signal: input.signal,
        });
  const ragMs = Math.round(performance.now() - ragStartedAt);

  const client = getOpenAI();
  const model = input.agent.model;
  const temperature = model.includes("gpt-6") ? 1 : Math.min(2, Math.max(0, input.agent.temperature));

  const modelMessages: VoiceChatHistoryItem[] = [...input.messages];
  if (isCheckIn && (modelMessages.length === 0 || modelMessages[modelMessages.length - 1]!.role !== "user")) {
    modelMessages.push({
      role: "user",
      content: `[пауза тишины: собеседник молчит ${input.silenceCheckIn!.silenceSec} сек]`,
    });
  }

  let fullText = "";
  let totalTokens = 0;
  let ttftMs = 0;
  const llmStartAt = performance.now();
  let resolveDone!: (result: { text: string; tokens: number; ttftMs: number }) => void;
  const donePromise = new Promise<{ text: string; tokens: number; ttftMs: number }>((resolve) => {
    resolveDone = resolve;
  });

  const encoder = new TextEncoder();
  const useNdjson = input.ndjson === true;
  const encodeDelta = (text: string) =>
    encoder.encode(useNdjson ? `${JSON.stringify({ type: "delta", text })}\n` : text);
  const encodeDone = () =>
    encoder.encode(
      `${JSON.stringify({ type: "done", text: fullText.trim(), tokens: totalTokens, ttftMs, ragMs })}\n`,
    );
  const encodeError = (errorMessage: string) =>
    encoder.encode(`${JSON.stringify({ type: "error", error: errorMessage })}\n`);
  const encodeLeadCaptured = () => encoder.encode(`${JSON.stringify({ type: "lead_captured" })}\n`);
  const encodeActionCard = (card: VoiceActionCardData) =>
    encoder.encode(`${JSON.stringify({ type: "action_card", card })}\n`);
  const transcriptForLead: VoiceTranscriptEntry[] = [
    ...input.session.transcript,
    ...(input.lastUserText ? [{ role: "user" as const, text: input.lastUserText, source: "voice" as const, ts: new Date().toISOString() }] : []),
  ];

  const { chatTools, responseTools, toolNames } = buildActiveVoiceToolDefinitions(capabilities);
  const allowedToolNames = new Set(toolNames);
  const MAX_TOOL_ROUNDS = 3;

  const sessionLeadContext = {
    id: input.session.id,
    source: input.session.source ?? "widget",
    originHost: input.session.originHost,
    pageUrl: input.session.pageUrl,
    startedAt: input.session.startedAt,
    language: input.preferredLanguage ?? input.agent.config.language,
  };

  if (model.includes("gpt-6")) {
    const tools = responseTools.length > 0 ? responseTools : undefined;
    const responseStream = await client.responses.create(
      {
        model,
        stream: true,
        store: true,
        max_output_tokens: isCheckIn ? 64 : 320,
        input: [
          { role: "system", content: systemWithRag },
          ...modelMessages.map((item) => ({ role: item.role, content: item.content })),
        ],
        ...(tools ? { tools, tool_choice: "auto" as const } : {}),
      },
      { signal: input.signal },
    );

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          let currentStream = responseStream;
          for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
            let responseId = "";
            const toolCalls: Array<{ callId: string; name: string; args: string }> = [];

            for await (const event of currentStream) {
              if (event.type === "response.created" && event.response?.id) {
                responseId = event.response.id;
              } else if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
                const clean = event.delta.replace(/[*`#]/g, "");
                if (clean) {
                  if (ttftMs === 0) ttftMs = Math.round(performance.now() - llmStartAt);
                  fullText += clean;
                  controller.enqueue(encodeDelta(clean));
                }
              } else if (
                event.type === "response.output_item.done" &&
                event.item.type === "function_call" &&
                allowedToolNames.has(event.item.name)
              ) {
                toolCalls.push({
                  callId: event.item.call_id,
                  name: event.item.name,
                  args: event.item.arguments,
                });
              } else if (event.type === "response.completed") {
                if (event.response?.id) responseId = event.response.id;
                if (event.response?.usage) {
                  totalTokens += Number(event.response.usage.total_tokens ?? 0);
                }
              }
            }

            if (toolCalls.length === 0 || !responseId || round >= MAX_TOOL_ROUNDS || input.signal.aborted) {
              break;
            }

            const outputs: OpenAI.Responses.ResponseInputItem.FunctionCallOutput[] = [];
            for (const call of toolCalls) {
              const executed = await executeVoiceToolCall({
                name: call.name,
                argsRaw: call.args,
                agent: input.agent,
                session: sessionLeadContext,
                transcript: transcriptForLead,
                preferredLanguage: input.preferredLanguage,
              });
              if (executed.leadCaptured && useNdjson && !input.signal.aborted) {
                controller.enqueue(encodeLeadCaptured());
              }
              if (executed.actionCard && useNdjson && !input.signal.aborted) {
                controller.enqueue(encodeActionCard(executed.actionCard));
              }
              outputs.push({
                type: "function_call_output",
                call_id: call.callId,
                output: executed.toolOutput,
              });
            }

            currentStream = await client.responses.create(
              {
                model,
                stream: true,
                store: true,
                max_output_tokens: 280,
                previous_response_id: responseId,
                input: outputs,
                ...(tools
                  ? { tools, tool_choice: round + 1 < MAX_TOOL_ROUNDS ? ("auto" as const) : ("none" as const) }
                  : {}),
              },
              { signal: input.signal },
            );
          }
          if (useNdjson && !input.signal.aborted) {
            controller.enqueue(encodeDone());
          }
        } catch (error) {
          if (!input.signal.aborted) {
            console.error("[voice chat responses]", error instanceof Error ? error.message : error);
            if (useNdjson) controller.enqueue(encodeError("Не удалось завершить ответ агента."));
          }
        } finally {
          controller.close();
          resolveDone({ text: fullText.trim(), tokens: totalTokens, ttftMs });
        }
      },
      cancel() {
        responseStream.controller.abort();
        resolveDone({ text: fullText.trim(), tokens: totalTokens, ttftMs });
      },
    });

    return { stream, ragMs, collectFullText: () => donePromise };
  }

  const baseMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: systemWithRag },
    ...modelMessages.map((item): OpenAI.Chat.ChatCompletionMessageParam => ({
      role: item.role,
      content: item.content,
    })),
  ];

  const tools = chatTools.length > 0 ? chatTools : undefined;

  const completion = await client.chat.completions.create(
    {
      model,
      temperature,
      max_tokens: isCheckIn ? 48 : 280,
      stream: true,
      stream_options: { include_usage: true },
      messages: baseMessages,
      ...(tools ? { tools, tool_choice: "auto" as const } : {}),
    },
    { signal: input.signal },
  );

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        let currentStream = completion;
        const currentMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [...baseMessages];

        for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
          let roundText = "";
          const callsByIndex = new Map<number, { id: string; name: string; arguments: string }>();

          for await (const part of currentStream) {
            const delta = part.choices[0]?.delta;
            if (delta?.content) {
              const clean = delta.content.replace(/[*`#]/g, "");
              if (clean) {
                if (ttftMs === 0) ttftMs = Math.round(performance.now() - llmStartAt);
                roundText += clean;
                fullText += clean;
                controller.enqueue(encodeDelta(clean));
              }
            }

            if (Array.isArray(delta?.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const entry = callsByIndex.get(tc.index) ?? { id: "", name: "", arguments: "" };
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name += tc.function.name;
                if (tc.function?.arguments) entry.arguments += tc.function.arguments;
                callsByIndex.set(tc.index, entry);
              }
            }

            if (part.usage?.total_tokens) {
              totalTokens += Number(part.usage.total_tokens);
            }
          }

          const toolCalls = [...callsByIndex.values()].filter((call) => call.id && allowedToolNames.has(call.name));
          if (toolCalls.length === 0 || round >= MAX_TOOL_ROUNDS || input.signal.aborted) {
            break;
          }

          const toolMessages: OpenAI.Chat.ChatCompletionToolMessageParam[] = [];
          for (const call of toolCalls) {
            const executed = await executeVoiceToolCall({
              name: call.name,
              argsRaw: call.arguments,
              agent: input.agent,
              session: sessionLeadContext,
              transcript: transcriptForLead,
              preferredLanguage: input.preferredLanguage,
            });
            if (executed.leadCaptured && useNdjson && !input.signal.aborted) {
              controller.enqueue(encodeLeadCaptured());
            }
            if (executed.actionCard && useNdjson && !input.signal.aborted) {
              controller.enqueue(encodeActionCard(executed.actionCard));
            }
            toolMessages.push({
              role: "tool",
              tool_call_id: call.id,
              content: executed.toolOutput,
            });
          }

          currentMessages.push(
            {
              role: "assistant",
              content: roundText || null,
              tool_calls: toolCalls.map((call) => ({
                id: call.id,
                type: "function" as const,
                function: { name: call.name, arguments: call.arguments },
              })),
            },
            ...toolMessages,
          );

          currentStream = await client.chat.completions.create(
            {
              model,
              temperature,
              max_tokens: 280,
              stream: true,
              stream_options: { include_usage: true },
              messages: currentMessages,
              ...(tools && round + 1 < MAX_TOOL_ROUNDS ? { tools, tool_choice: "auto" as const } : {}),
            },
            { signal: input.signal },
          );
        }
        if (useNdjson && !input.signal.aborted) {
          controller.enqueue(encodeDone());
        }
      } catch (error) {
        if (!input.signal.aborted) {
          console.error("[voice chat stream]", error instanceof Error ? error.message : error);
          if (useNdjson) controller.enqueue(encodeError("Не удалось завершить ответ агента."));
        }
      } finally {
        controller.close();
        resolveDone({ text: fullText.trim(), tokens: totalTokens, ttftMs });
      }
    },
    cancel() {
      completion.controller.abort();
      resolveDone({ text: fullText.trim(), tokens: totalTokens, ttftMs });
    },
  });

  return { stream, ragMs, collectFullText: () => donePromise };
}
