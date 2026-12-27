import "server-only";

import { revalidatePath } from "next/cache";

import {
  assertCanCreateAgent,
  readAccess,
  VOICE_REQUIRES_PRO_CODE,
  VOICE_REQUIRES_PRO_MESSAGE,
} from "@/lib/access";
import { getEffectiveUserId } from "@/lib/account-context";
import { readAmoDomain } from "@/lib/amocrm";
import { readBitrixWebhook } from "@/lib/bitrix24";
import {
  readPaymentReturnUrl,
  readPaymentSecret,
  readProdamusShopUrl,
  readStripeCurrency,
} from "@/lib/payments";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getDemoVoiceSecondsUsed, isDemoSlugAvailable } from "@/lib/voice/demo";
import { sanitizeDemoConfigForSave } from "@/lib/voice/demo-utils";
import {
  DEFAULT_VOICE_INTEGRATIONS_CONFIG,
  readVoiceIntegrationsConfig,
  validateOutboundWebhookUrlSyntax,
} from "@/lib/voice/integrations";
import { parseEmailRecipients } from "@/lib/voice/lead-integrations";
import { readGa4MeasurementId, readYmCounterId } from "@/lib/widget-analytics";
import {
  readDikidiBookingUrl,
  readYclientsCompanyId,
  readYclientsPlatform,
  readYclientsToken,
} from "@/lib/yclients";
import {
  DEFAULT_VOICE_CONFIG,
  DEFAULT_VOICE_SYSTEM_PROMPT,
  generateRandomDemoSlug,
  normalizeVoiceModel,
  readVoiceConfig,
  validateDemoSlug,
  voiceAgentCreateSchema,
  voiceAgentUpdateSchema,
  type VoiceAgentConfig,
  type VoiceAgentRecord,
  type VoiceDemoConfig,
} from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class VoiceAgentError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function isMissingVoiceMigration(message: string) {
  return /agent_type|voice_agent_configs|schema cache/i.test(message);
}

function isMissingLeadIntegrationsMigration(message: string) {
  return /telegram_enabled|telegram_template|email_recipients|email_subject|email_template|sheets_enabled|sheets_mode|sheets_sheet_name|sheets_webhook_url/i.test(
    message,
  );
}

function isMissingAmbienceMigration(message: string) {
  return /ambience_preset|ambience_volume|foley_typing_thinking|foley_typing_notes|foley_action_click|foley_call_connect/i.test(
    message,
  );
}

const VOICE_AGENT_BASE_SELECT =
  "id, agent_type, name, system_prompt, model, temperature, is_active, telegram_chat_id, notify_email_enabled, notify_email_address, created_at";

const VOICE_AGENT_FULL_SELECT = `${VOICE_AGENT_BASE_SELECT}, amo_domain, amo_access_token, amo_pipeline_id, amo_handoff_status_id, pipedrive_api_token, pipedrive_pipeline_id, pipedrive_handoff_stage_id, bitrix_webhook_url, bitrix_openline_id, bitrix_responsible_id, bitrix_handoff_status_id, ym_counter_id, ga4_measurement_id, ga4_enabled, webhook_url, webhook_secret, gcal_refresh_token, gcal_calendar_id, gcal_timezone, yclients_platform, yclients_company_id, yclients_partner_token, yclients_user_token, dikidi_booking_url, stripe_secret_key, stripe_webhook_secret, stripe_currency, yookassa_shop_id, yookassa_secret_key, prodamus_shop_url, prodamus_secret_key, payment_success_message, payment_return_url`;

function isMissingAgentIntegrationColumn(message: string) {
  return /amo_domain|amo_access_token|amo_pipeline_id|amo_handoff_status_id|pipedrive_api_token|pipedrive_pipeline_id|pipedrive_handoff_stage_id|bitrix_webhook_url|bitrix_openline_id|bitrix_responsible_id|bitrix_handoff_status_id|ym_counter_id|ga4_measurement_id|ga4_enabled|webhook_url|webhook_secret|gcal_|yclients_|dikidi_|stripe_|yookassa_|prodamus_|payment_|schema cache/i.test(
    message,
  );
}

function isMissingOptionalConfigColumn(message: string) {
  return (
    isMissingDemoMigration(message) ||
    isMissingLeadIntegrationsMigration(message) ||
    isMissingAmbienceMigration(message) ||
    /crm_pipeline_id|crm_stage_id|crm_dedupe_open_deal|integrations_config|thinking_fillers|backchanneling|silence_reengage|visual_mode|avatar_url|show_avatar_on_launcher|dialog_mode|allow_view_switch|bubble_style|sync_text_with_speech|launcher_style|launcher_animation|hook_enabled|hook_style|hook_text|hook_subtext|hook_delay_sec|hook_show_wave|hook_typing_intro/i.test(
      message,
    )
  );
}

function isMissingAvatarChatMigration(message: string) {
  return /visual_mode|avatar_url|show_avatar_on_launcher|dialog_mode|allow_view_switch/i.test(message);
}

function isMissingLauncherHooksMigration(message: string) {
  return /launcher_style|launcher_animation|hook_enabled|hook_text|hook_subtext|hook_delay_sec|hook_show_wave|hook_typing_intro/i.test(
    message,
  );
}

function buildFallbackConfigPayload(
  payload: Record<string, unknown>,
  config: VoiceAgentConfig,
  errorMessage: string,
): Record<string, unknown> {
  if (isMissingDemoMigration(errorMessage) && config.demo.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_agent_demo_links.sql, чтобы включать публичные демо-ссылки.",
      503,
    );
  }
  if (/thinking_fillers/i.test(errorMessage) && config.thinking_fillers.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_thinking_fillers.sql, чтобы сохранять настройки заполнения пауз.",
      503,
    );
  }
  if (/backchanneling/i.test(errorMessage) && config.backchanneling.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_backchanneling.sql, чтобы сохранять настройки поддакивания.",
      503,
    );
  }
  if (/silence_reengage/i.test(errorMessage) && config.silence_reengage.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_silence_reengage.sql, чтобы сохранять настройки напоминаний при тишине.",
      503,
    );
  }
  if (
    isMissingAvatarChatMigration(errorMessage) &&
    (config.visual_mode === "avatar" || config.dialog_mode === "hybrid" || Boolean(config.avatar_url))
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_avatar_and_chat.sql, чтобы сохранять аватар и режим «Голос + Чат».",
      503,
    );
  }
  if (/bubble_style/i.test(errorMessage) && config.bubble_style !== "soft") {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_bubble_style.sql, чтобы сохранять стиль сообщений.",
      503,
    );
  }
  if (/sync_text_with_speech/i.test(errorMessage) && config.sync_text_with_speech === false) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_sync_text.sql, чтобы сохранять настройку синхронного появления текста.",
      503,
    );
  }
  if (
    isMissingLauncherHooksMigration(errorMessage) &&
    (config.launcher_style !== "accent" ||
      config.launcher_animation !== "none" ||
      config.hook_enabled ||
      Boolean(config.hook_text.trim()) ||
      Boolean(config.hook_subtext.trim()))
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_launcher_hooks.sql, чтобы сохранять стили кнопки и визуальный хук.",
      503,
    );
  }
  if (/hook_style/i.test(errorMessage) && config.hook_style !== "classic") {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_hook_style.sql, чтобы сохранять стиль облачка хука.",
      503,
    );
  }
  if (
    isMissingLeadIntegrationsMigration(errorMessage) &&
    (Boolean(config.telegram_template.trim()) ||
      Boolean(config.email_subject.trim()) ||
      Boolean(config.email_template.trim()) ||
      config.sheets_enabled ||
      Boolean(config.sheets_webhook_url.trim()) ||
      parseEmailRecipients(config.email_recipients).valid.length > 1)
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_agent_lead_integrations.sql, чтобы сохранять шаблоны уведомлений, несколько Email и Google Таблицы.",
      503,
    );
  }

  if (
    isMissingAmbienceMigration(errorMessage) &&
    (config.ambience_preset !== "none" ||
      config.foley_typing_thinking ||
      config.foley_typing_notes ||
      config.foley_action_click ||
      config.foley_call_connect)
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_ambience_and_active_backchannel.sql, чтобы сохранять атмосферу помещения и звуки присутствия.",
      503,
    );
  }

  if (
    /integrations_config/i.test(errorMessage) &&
    JSON.stringify(config.integrations) !== JSON.stringify(DEFAULT_VOICE_INTEGRATIONS_CONFIG)
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261215_voice_agent_integrations.sql, чтобы сохранять события вебхука и цели аналитики.",
      503,
    );
  }

  const next = { ...payload };
  if (/crm_pipeline_id|crm_stage_id|crm_dedupe_open_deal/i.test(errorMessage)) {
    delete next.crm_pipeline_id;
    delete next.crm_stage_id;
    delete next.crm_dedupe_open_deal;
  }
  if (/integrations_config/i.test(errorMessage)) delete next.integrations_config;
  if (isMissingAmbienceMigration(errorMessage)) {
    delete next.ambience_preset;
    delete next.ambience_volume;
    delete next.foley_typing_thinking;
    delete next.foley_typing_notes;
    delete next.foley_action_click;
    delete next.foley_call_connect;
  }
  if (/thinking_fillers/i.test(errorMessage)) delete next.thinking_fillers;
  if (/backchanneling/i.test(errorMessage)) delete next.backchanneling;
  if (/silence_reengage/i.test(errorMessage)) delete next.silence_reengage;
  if (/bubble_style/i.test(errorMessage)) delete next.bubble_style;
  if (/sync_text_with_speech/i.test(errorMessage)) delete next.sync_text_with_speech;
  if (/hook_style/i.test(errorMessage)) delete next.hook_style;
  if (isMissingLeadIntegrationsMigration(errorMessage)) {
    delete next.telegram_enabled;
    delete next.telegram_template;
    delete next.email_recipients;
    delete next.email_subject;
    delete next.email_template;
    delete next.sheets_enabled;
    delete next.sheets_mode;
    delete next.sheets_sheet_name;
    delete next.sheets_webhook_url;
  }
  if (isMissingLauncherHooksMigration(errorMessage)) {
    delete next.launcher_style;
    delete next.launcher_animation;
    delete next.hook_enabled;
    delete next.hook_text;
    delete next.hook_subtext;
    delete next.hook_delay_sec;
    delete next.hook_show_wave;
    delete next.hook_typing_intro;
  }
  if (isMissingAvatarChatMigration(errorMessage)) {
    delete next.visual_mode;
    delete next.avatar_url;
    delete next.show_avatar_on_launcher;
    delete next.dialog_mode;
    delete next.allow_view_switch;
  }
  if (isMissingDemoMigration(errorMessage)) {
    delete next.demo_enabled;
    delete next.demo_slug;
    delete next.demo_config;
  }
  return next;
}

function isMissingDemoMigration(message: string) {
  return /demo_slug|demo_enabled|demo_config/i.test(message);
}

function isDuplicateDemoSlugError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "23505" || /demo_slug/i.test(error.message ?? "");
}

function toVoiceConfigDbPayload(config: VoiceAgentConfig): Record<string, unknown> {
  const { demo, integrations, ...rest } = config;
  const demoJson = {
    theme: demo.theme,
    accentColor: demo.accentColor,
    brandName: demo.brandName,
    logoUrl: demo.logoUrl,
    suggestedQuestions: demo.suggestedQuestions,
    expiresAt: demo.expiresAt,
    maxTotalMinutes: demo.maxTotalMinutes,
    maxSessionMinutes: demo.maxSessionMinutes,
    showPoweredBy: demo.showPoweredBy,
    usageResetAt: demo.usageResetAt,
  };
  return {
    ...rest,
    demo_enabled: demo.enabled,
    demo_slug: demo.slug || null,
    demo_config: demoJson,
    integrations_config: {
      ...integrations,
      crm_pipeline_id: config.crm_pipeline_id,
      crm_stage_id: config.crm_stage_id,
      crm_dedupe_open_deal: config.crm_dedupe_open_deal,
    },
  };
}

function readOptionalBigint(value: string | null | undefined, label: string): number | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (!/^\d{1,18}$/.test(trimmed)) {
    throw new VoiceAgentError(`${label} должен быть целым числом.`, 400);
  }
  return Number(trimmed);
}

function readOptionalCode(value: string | null | undefined, label: string): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) {
    throw new VoiceAgentError(`${label} содержит недопустимые символы.`, 400);
  }
  return trimmed;
}

function buildAgentIntegrationsPatch(input: {
  amo_domain?: string | null;
  amo_access_token?: string | null;
  amo_pipeline_id?: string | null;
  amo_handoff_status_id?: string | null;
  pipedrive_api_token?: string | null;
  pipedrive_pipeline_id?: string | null;
  pipedrive_handoff_stage_id?: string | null;
  bitrix_webhook_url?: string | null;
  bitrix_openline_id?: string | null;
  bitrix_responsible_id?: string | null;
  bitrix_handoff_status_id?: string | null;
  ym_counter_id?: string | null;
  ga4_measurement_id?: string | null;
  ga4_enabled?: boolean;
  webhook_url?: string | null;
  webhook_secret?: string | null;
  yclients_platform?: string | null;
  yclients_company_id?: string | null;
  yclients_partner_token?: string | null;
  yclients_user_token?: string | null;
  dikidi_booking_url?: string | null;
  stripe_currency?: string | null;
  stripe_secret_key?: string | null;
  stripe_webhook_secret?: string | null;
  yookassa_shop_id?: string | null;
  yookassa_secret_key?: string | null;
  prodamus_shop_url?: string | null;
  prodamus_secret_key?: string | null;
  payment_success_message?: string | null;
  payment_return_url?: string | null;
}): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  if (input.amo_domain !== undefined) {
    const domain = readAmoDomain(input.amo_domain ?? "");
    if (domain === null) {
      throw new VoiceAgentError("Домен amoCRM должен быть вида company.amocrm.ru или company.kommo.com.", 400);
    }
    patch.amo_domain = domain || null;
  }
  if (typeof input.amo_access_token === "string" && input.amo_access_token.trim()) {
    patch.amo_access_token = input.amo_access_token.trim().slice(0, 4000);
  }
  const amoPipeline = readOptionalBigint(input.amo_pipeline_id, "ID воронки amoCRM");
  if (amoPipeline !== undefined) patch.amo_pipeline_id = amoPipeline;
  const amoStatus = readOptionalBigint(input.amo_handoff_status_id, "ID этапа amoCRM");
  if (amoStatus !== undefined) patch.amo_handoff_status_id = amoStatus;

  if (typeof input.pipedrive_api_token === "string" && input.pipedrive_api_token.trim()) {
    patch.pipedrive_api_token = input.pipedrive_api_token.trim().slice(0, 4000);
  }
  const pipedrivePipeline = readOptionalBigint(input.pipedrive_pipeline_id, "ID воронки Pipedrive");
  if (pipedrivePipeline !== undefined) patch.pipedrive_pipeline_id = pipedrivePipeline;
  const pipedriveStage = readOptionalBigint(input.pipedrive_handoff_stage_id, "ID этапа Pipedrive");
  if (pipedriveStage !== undefined) patch.pipedrive_handoff_stage_id = pipedriveStage;

  if (typeof input.bitrix_webhook_url === "string" && input.bitrix_webhook_url.trim()) {
    const bitrix = readBitrixWebhook(input.bitrix_webhook_url);
    if (bitrix === null) {
      throw new VoiceAgentError("Входящий вебхук Битрикс24 должен быть вида https://company.bitrix24.ru/rest/1/код/.", 400);
    }
    if (bitrix) patch.bitrix_webhook_url = bitrix;
  }
  const bitrixOpenLine = readOptionalCode(input.bitrix_openline_id, "ID Открытой Линии Битрикс24");
  if (bitrixOpenLine !== undefined) patch.bitrix_openline_id = bitrixOpenLine;
  const bitrixResponsible = readOptionalBigint(input.bitrix_responsible_id, "ID ответственного Битрикс24");
  if (bitrixResponsible !== undefined) patch.bitrix_responsible_id = bitrixResponsible;
  const bitrixStatus = readOptionalCode(input.bitrix_handoff_status_id, "ID стадии лида Битрикс24");
  if (bitrixStatus !== undefined) patch.bitrix_handoff_status_id = bitrixStatus;

  if (input.ym_counter_id !== undefined) {
    const counter = readYmCounterId(input.ym_counter_id ?? "");
    if (counter === null) {
      throw new VoiceAgentError("ID счётчика Яндекс.Метрики должен содержать только цифры.", 400);
    }
    patch.ym_counter_id = counter || null;
  }
  if (input.ga4_measurement_id !== undefined) {
    const measurement = readGa4MeasurementId(input.ga4_measurement_id ?? "");
    if (measurement === null) {
      throw new VoiceAgentError("Measurement ID GA4 должен быть вида G-XXXXXXXXXX.", 400);
    }
    patch.ga4_measurement_id = measurement || null;
  }
  if (input.ga4_enabled !== undefined) {
    patch.ga4_enabled = input.ga4_enabled === true;
  }

  if (input.webhook_url !== undefined) {
    const rawWebhook = (input.webhook_url ?? "").trim().slice(0, 2000);
    if (rawWebhook) {
      const checked = validateOutboundWebhookUrlSyntax(rawWebhook);
      if (!checked.ok) {
        throw new VoiceAgentError(checked.error, 400);
      }
      patch.webhook_url = checked.url.toString();
    } else {
      patch.webhook_url = null;
    }
  }
  if (input.webhook_secret !== undefined) {
    const secret = (input.webhook_secret ?? "").trim().slice(0, 200);
    patch.webhook_secret = secret || null;
  }

  if (input.yclients_platform !== undefined) {
    const platform = readYclientsPlatform(input.yclients_platform ?? "");
    if (!platform) throw new VoiceAgentError("Платформа записи должна быть YCLIENTS или Altegio.", 400);
    patch.yclients_platform = platform;
  }
  if (input.yclients_company_id !== undefined) {
    const companyId = readYclientsCompanyId(input.yclients_company_id ?? "");
    if (companyId === null) throw new VoiceAgentError("ID филиала YCLIENTS должен содержать только цифры.", 400);
    patch.yclients_company_id = companyId || null;
  }
  if (typeof input.yclients_partner_token === "string" && input.yclients_partner_token.trim()) {
    const token = readYclientsToken(input.yclients_partner_token);
    if (token === null) throw new VoiceAgentError("Partner Token YCLIENTS некорректен (8–500 символов без пробелов).", 400);
    if (token) patch.yclients_partner_token = token;
  }
  if (typeof input.yclients_user_token === "string" && input.yclients_user_token.trim()) {
    const token = readYclientsToken(input.yclients_user_token);
    if (token === null) throw new VoiceAgentError("User Token YCLIENTS некорректен (8–500 символов без пробелов).", 400);
    if (token) patch.yclients_user_token = token;
  }

  if (input.dikidi_booking_url !== undefined) {
    const dikidi = readDikidiBookingUrl(input.dikidi_booking_url ?? "");
    if (dikidi === null) {
      throw new VoiceAgentError("Ссылка DIKIDI должна начинаться с https:// и вести на dikidi.net / dikidi.ru / dikidi.app.", 400);
    }
    patch.dikidi_booking_url = dikidi || null;
  }

  if (input.stripe_currency !== undefined) {
    const currency = readStripeCurrency(input.stripe_currency ?? "");
    if (currency === null) throw new VoiceAgentError("Валюта Stripe должна быть USD, EUR, GBP или GEL.", 400);
    patch.stripe_currency = currency;
  }
  if (typeof input.stripe_secret_key === "string" && input.stripe_secret_key.trim()) {
    const key = readPaymentSecret(input.stripe_secret_key);
    if (key === null) throw new VoiceAgentError("Некорректный Secret Key Stripe.", 400);
    if (key) patch.stripe_secret_key = key;
  }
  if (typeof input.stripe_webhook_secret === "string" && input.stripe_webhook_secret.trim()) {
    const whsec = readPaymentSecret(input.stripe_webhook_secret);
    if (whsec === null) throw new VoiceAgentError("Некорректный Webhook Secret Stripe.", 400);
    if (whsec) patch.stripe_webhook_secret = whsec;
  }

  if (input.yookassa_shop_id !== undefined) {
    const trimmed = (input.yookassa_shop_id ?? "").trim();
    if (trimmed && !/^\d{1,20}$/.test(trimmed)) {
      throw new VoiceAgentError("Shop ID ЮKassa должен содержать только цифры.", 400);
    }
    patch.yookassa_shop_id = trimmed || null;
  }
  if (typeof input.yookassa_secret_key === "string" && input.yookassa_secret_key.trim()) {
    const key = readPaymentSecret(input.yookassa_secret_key);
    if (key === null) throw new VoiceAgentError("Некорректный секретный ключ ЮKassa.", 400);
    if (key) patch.yookassa_secret_key = key;
  }

  if (input.prodamus_shop_url !== undefined) {
    const url = readProdamusShopUrl(input.prodamus_shop_url ?? "");
    if (url === null) {
      throw new VoiceAgentError("URL платёжной страницы Продамус должен быть вида https://....payform.ru.", 400);
    }
    patch.prodamus_shop_url = url || null;
  }
  if (typeof input.prodamus_secret_key === "string" && input.prodamus_secret_key.trim()) {
    const key = readPaymentSecret(input.prodamus_secret_key);
    if (key === null) throw new VoiceAgentError("Некорректный секретный ключ Продамус.", 400);
    if (key) patch.prodamus_secret_key = key;
  }

  if (input.payment_success_message !== undefined) {
    const msg = (input.payment_success_message ?? "").trim().slice(0, 2000);
    patch.payment_success_message = msg || null;
  }
  if (input.payment_return_url !== undefined) {
    const returnUrl = readPaymentReturnUrl(input.payment_return_url ?? "");
    if (returnUrl === null) {
      throw new VoiceAgentError("URL возврата после оплаты должен начинаться с https://.", 400);
    }
    patch.payment_return_url = returnUrl || null;
  }

  return patch;
}

function idString(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return value.trim();
  return null;
}

function codeString(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value.trim())) return value.trim();
  return null;
}

async function resolveDemoSlugForSave(
  demo: VoiceDemoConfig,
  excludeAgentId?: string | null,
): Promise<VoiceDemoConfig> {
  if (demo.slug) {
    const checked = validateDemoSlug(demo.slug);
    if (!checked.ok) {
      throw new VoiceAgentError(checked.error, 400);
    }
    const available = await isDemoSlugAvailable(checked.slug, excludeAgentId);
    if (!available) {
      throw new VoiceAgentError("Эта демо-ссылка уже занята другим агентом. Выберите другое имя.", 409);
    }
    return { ...demo, slug: checked.slug };
  }

  if (!demo.enabled) {
    return demo;
  }

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = generateRandomDemoSlug(9);
    const available = await isDemoSlugAvailable(candidate, excludeAgentId);
    if (available) {
      return { ...demo, slug: candidate };
    }
  }
  throw new VoiceAgentError("Не удалось подобрать уникальную демо-ссылку. Попробуйте ещё раз.", 500);
}

function mapVoiceAgentRow(
  agentRow: Record<string, unknown>,
  configRow: Record<string, unknown> | null,
  demoUsedSeconds = 0,
): VoiceAgentRecord {
  return {
    id: String(agentRow.id),
    agent_type: "voice",
    name: typeof agentRow.name === "string" && agentRow.name ? agentRow.name : "Голосовой агент",
    system_prompt: typeof agentRow.system_prompt === "string" ? agentRow.system_prompt : "",
    model: normalizeVoiceModel(agentRow.model),
    temperature: Number.isFinite(Number(agentRow.temperature)) ? Number(agentRow.temperature) : 0.7,
    is_active: agentRow.is_active !== false,
    telegram_chat_id: typeof agentRow.telegram_chat_id === "string" && agentRow.telegram_chat_id ? agentRow.telegram_chat_id : null,
    notify_email_enabled: agentRow.notify_email_enabled === true,
    notify_email_address:
      typeof agentRow.notify_email_address === "string" && agentRow.notify_email_address ? agentRow.notify_email_address : null,
    amo_domain: typeof agentRow.amo_domain === "string" && agentRow.amo_domain ? agentRow.amo_domain : null,
    amo_connected: Boolean(typeof agentRow.amo_access_token === "string" && agentRow.amo_access_token.trim()),
    amo_pipeline_id: idString(agentRow.amo_pipeline_id),
    amo_handoff_status_id: idString(agentRow.amo_handoff_status_id),
    pipedrive_connected: Boolean(typeof agentRow.pipedrive_api_token === "string" && agentRow.pipedrive_api_token.trim()),
    pipedrive_pipeline_id: idString(agentRow.pipedrive_pipeline_id),
    pipedrive_handoff_stage_id: idString(agentRow.pipedrive_handoff_stage_id),
    bitrix_connected: Boolean(typeof agentRow.bitrix_webhook_url === "string" && agentRow.bitrix_webhook_url.trim()),
    bitrix_openline_id: codeString(agentRow.bitrix_openline_id),
    bitrix_responsible_id: idString(agentRow.bitrix_responsible_id),
    bitrix_handoff_status_id: codeString(agentRow.bitrix_handoff_status_id),
    ym_counter_id: typeof agentRow.ym_counter_id === "string" && agentRow.ym_counter_id ? agentRow.ym_counter_id : null,
    ga4_measurement_id:
      typeof agentRow.ga4_measurement_id === "string" && agentRow.ga4_measurement_id ? agentRow.ga4_measurement_id : null,
    ga4_enabled: agentRow.ga4_enabled === true,
    webhook_url: typeof agentRow.webhook_url === "string" && agentRow.webhook_url ? agentRow.webhook_url : null,
    webhook_secret: typeof agentRow.webhook_secret === "string" && agentRow.webhook_secret ? agentRow.webhook_secret : null,
    gcal_connected: Boolean(typeof agentRow.gcal_refresh_token === "string" && agentRow.gcal_refresh_token.trim()),
    gcal_calendar_id:
      typeof agentRow.gcal_calendar_id === "string" && agentRow.gcal_calendar_id.trim()
        ? agentRow.gcal_calendar_id.trim()
        : "primary",
    gcal_timezone:
      typeof agentRow.gcal_timezone === "string" && agentRow.gcal_timezone.trim() ? agentRow.gcal_timezone.trim() : "UTC",
    yclients_connected: Boolean(
      typeof agentRow.yclients_company_id === "string" &&
        agentRow.yclients_company_id.trim() &&
        typeof agentRow.yclients_partner_token === "string" &&
        agentRow.yclients_partner_token.trim() &&
        typeof agentRow.yclients_user_token === "string" &&
        agentRow.yclients_user_token.trim(),
    ),
    yclients_platform: agentRow.yclients_platform === "altegio" ? "altegio" : "yclients",
    yclients_company_id:
      typeof agentRow.yclients_company_id === "string" && agentRow.yclients_company_id.trim()
        ? agentRow.yclients_company_id.trim()
        : null,
    dikidi_booking_url:
      typeof agentRow.dikidi_booking_url === "string" && agentRow.dikidi_booking_url.trim()
        ? agentRow.dikidi_booking_url.trim()
        : null,
    stripe_connected: Boolean(typeof agentRow.stripe_secret_key === "string" && agentRow.stripe_secret_key.trim()),
    stripe_webhook_connected: Boolean(
      typeof agentRow.stripe_webhook_secret === "string" && agentRow.stripe_webhook_secret.trim(),
    ),
    stripe_currency:
      typeof agentRow.stripe_currency === "string" && agentRow.stripe_currency.trim()
        ? agentRow.stripe_currency.trim().toLowerCase()
        : "usd",
    yookassa_connected: Boolean(
      typeof agentRow.yookassa_shop_id === "string" &&
        agentRow.yookassa_shop_id.trim() &&
        typeof agentRow.yookassa_secret_key === "string" &&
        agentRow.yookassa_secret_key.trim(),
    ),
    yookassa_shop_id:
      typeof agentRow.yookassa_shop_id === "string" && agentRow.yookassa_shop_id.trim()
        ? agentRow.yookassa_shop_id.trim()
        : null,
    prodamus_connected: Boolean(
      typeof agentRow.prodamus_shop_url === "string" &&
        agentRow.prodamus_shop_url.trim() &&
        typeof agentRow.prodamus_secret_key === "string" &&
        agentRow.prodamus_secret_key.trim(),
    ),
    prodamus_shop_url:
      typeof agentRow.prodamus_shop_url === "string" && agentRow.prodamus_shop_url.trim()
        ? agentRow.prodamus_shop_url.trim()
        : null,
    payment_success_message:
      typeof agentRow.payment_success_message === "string" && agentRow.payment_success_message.trim()
        ? agentRow.payment_success_message.trim()
        : null,
    payment_return_url:
      typeof agentRow.payment_return_url === "string" && agentRow.payment_return_url.trim()
        ? agentRow.payment_return_url.trim()
        : null,
    created_at: typeof agentRow.created_at === "string" ? agentRow.created_at : new Date().toISOString(),
    config: readVoiceConfig(configRow),
    demo_used_seconds: demoUsedSeconds,
  };
}

/** Читает голосового агента с проверкой прав владельца. */
export async function getVoiceAgentById(agentId: string): Promise<VoiceAgentRecord | null> {
  if (!UUID_PATTERN.test(agentId)) return null;
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();

  let agentResult = await admin
    .from("agents")
    .select(VOICE_AGENT_FULL_SELECT)
    .eq("id", agentId)
    .eq("user_id", userId)
    .is("system_role", null)
    .maybeSingle();

  if (agentResult.error && isMissingSystemRoleColumnError(agentResult.error.message)) {
    agentResult = await admin
      .from("agents")
      .select(VOICE_AGENT_FULL_SELECT)
      .eq("id", agentId)
      .eq("user_id", userId)
      .maybeSingle();
  }

  if (agentResult.error && isMissingAgentIntegrationColumn(agentResult.error.message)) {
    agentResult = (await admin
      .from("agents")
      .select(VOICE_AGENT_BASE_SELECT)
      .eq("id", agentId)
      .eq("user_id", userId)
      .is("system_role", null)
      .maybeSingle()
      .then(async (res) =>
        res.error && isMissingSystemRoleColumnError(res.error.message)
          ? admin.from("agents").select(VOICE_AGENT_BASE_SELECT).eq("id", agentId).eq("user_id", userId).maybeSingle()
          : res,
      )) as typeof agentResult;
  }

  if (agentResult.error) {
    if (isMissingVoiceMigration(agentResult.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(agentResult.error.message, 500);
  }

  if (!agentResult.data || agentResult.data.agent_type !== "voice") {
    return null;
  }

  const configResult = await admin.from("voice_agent_configs").select("*").eq("agent_id", agentId).maybeSingle();
  if (configResult.error) {
    if (isMissingVoiceMigration(configResult.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(configResult.error.message, 500);
  }

  const mapped = mapVoiceAgentRow(
    agentResult.data as Record<string, unknown>,
    (configResult.data as Record<string, unknown> | null) ?? null,
  );
  const demoUsedSeconds = mapped.config.demo.slug
    ? await getDemoVoiceSecondsUsed(agentId, mapped.config.demo)
    : 0;
  return { ...mapped, demo_used_seconds: demoUsedSeconds };
}

/** Создаёт нового голосового агента в agents + voice_agent_configs. */
export async function createVoiceAgent(rawInput: unknown): Promise<VoiceAgentRecord> {
  const parsed = voiceAgentCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new VoiceAgentError(parsed.error.issues[0]?.message ?? "Проверьте параметры голосового агента.", 400);
  }

  const userId = await getEffectiveUserId();
  const access = await readAccess(userId);
  if (!access.limits.allowVoiceAgents) {
    throw new VoiceAgentError(VOICE_REQUIRES_PRO_MESSAGE, 403, VOICE_REQUIRES_PRO_CODE);
  }
  await assertCanCreateAgent(userId);

  const input = parsed.data;
  const admin = createSupabaseAdminClient();
  const rawMerged = readVoiceConfig({
    ...DEFAULT_VOICE_CONFIG,
    ...(input.config ?? {}),
    sc_per_minute: DEFAULT_VOICE_CONFIG.sc_per_minute,
  });
  const resolvedDemo = await resolveDemoSlugForSave(rawMerged.demo);
  const mergedConfig: VoiceAgentConfig = {
    ...rawMerged,
    demo: sanitizeDemoConfigForSave(null, resolvedDemo),
  };

  const integrationPatch = buildAgentIntegrationsPatch(input);
  const insertRow: Record<string, unknown> = {
    user_id: userId,
    agent_type: "voice",
    name: input.name.trim(),
    system_prompt: input.system_prompt ?? DEFAULT_VOICE_SYSTEM_PROMPT,
    model: normalizeVoiceModel(input.model),
    temperature: input.temperature ?? 0.7,
    is_active: input.is_active ?? true,
    active_channels: { whatsapp: false, telegram: false, instagram: false, widget: false },
    ...(input.telegram_chat_id !== undefined ? { telegram_chat_id: input.telegram_chat_id || null } : {}),
    ...(input.notify_email_enabled !== undefined ? { notify_email_enabled: input.notify_email_enabled } : {}),
    ...(input.notify_email_address !== undefined ? { notify_email_address: input.notify_email_address || null } : {}),
    ...integrationPatch,
  };

  let insertAgent = await admin
    .from("agents")
    .insert(insertRow)
    .select(VOICE_AGENT_FULL_SELECT)
    .single();

  if (insertAgent.error && isMissingAgentIntegrationColumn(insertAgent.error.message)) {
    const stripped = { ...insertRow };
    for (const key of Object.keys(integrationPatch)) delete stripped[key];
    insertAgent = (await admin
      .from("agents")
      .insert(stripped)
      .select(VOICE_AGENT_BASE_SELECT)
      .single()) as typeof insertAgent;
  }

  if (insertAgent.error || !insertAgent.data) {
    if (insertAgent.error && isMissingVoiceMigration(insertAgent.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(insertAgent.error?.message ?? "Не удалось создать голосового агента.", 500);
  }

  const agentId = String(insertAgent.data.id);
  let insertPayload = toVoiceConfigDbPayload(mergedConfig);
  let insertConfig = await admin
    .from("voice_agent_configs")
    .insert({ agent_id: agentId, ...insertPayload })
    .select("*")
    .single();

  for (let pass = 0; pass < 12 && insertConfig.error && isMissingOptionalConfigColumn(insertConfig.error.message); pass += 1) {
    try {
      insertPayload = buildFallbackConfigPayload(insertPayload, mergedConfig, insertConfig.error.message);
    } catch (error) {
      await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
      throw error;
    }
    insertConfig = await admin
      .from("voice_agent_configs")
      .insert({ agent_id: agentId, ...insertPayload })
      .select("*")
      .single();
  }

  if (insertConfig.error && isDuplicateDemoSlugError(insertConfig.error)) {
    await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
    throw new VoiceAgentError("Эта демо-ссылка уже занята другим агентом. Выберите другое имя.", 409);
  }

  if (insertConfig.error || !insertConfig.data) {
    // Откатываем строку агента, если не удалось создать конфигурацию.
    await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
    if (insertConfig.error && isMissingVoiceMigration(insertConfig.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(insertConfig.error?.message ?? "Не удалось сохранить конфигурацию голосового агента.", 500);
  }

  revalidatePath("/agents");
  revalidatePath("/dashboard");
  if (mergedConfig.demo.slug) {
    revalidatePath(`/demo/${mergedConfig.demo.slug}`);
  }

  return mapVoiceAgentRow(
    insertAgent.data as Record<string, unknown>,
    insertConfig.data as Record<string, unknown>,
    0,
  );
}

/** Обновляет параметры голосового агента и его конфигурацию в voice_agent_configs. */
export async function updateVoiceAgent(agentId: string, rawInput: unknown): Promise<VoiceAgentRecord> {
  if (!UUID_PATTERN.test(agentId)) {
    throw new VoiceAgentError("Некорректный ID агента.", 400);
  }

  const parsed = voiceAgentUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new VoiceAgentError(parsed.error.issues[0]?.message ?? "Проверьте параметры голосового агента.", 400);
  }

  const existing = await getVoiceAgentById(agentId);
  if (!existing) {
    throw new VoiceAgentError("Голосовой агент не найден.", 404);
  }

  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();
  const input = parsed.data;

  const integrationPatch = buildAgentIntegrationsPatch(input);
  const agentPatch: Record<string, unknown> = { ...integrationPatch };
  if (input.name !== undefined) agentPatch.name = input.name.trim();
  if (input.system_prompt !== undefined) agentPatch.system_prompt = input.system_prompt;
  if (input.model !== undefined) agentPatch.model = normalizeVoiceModel(input.model);
  if (input.temperature !== undefined) agentPatch.temperature = input.temperature;
  if (input.is_active !== undefined) agentPatch.is_active = input.is_active;
  if (input.telegram_chat_id !== undefined) agentPatch.telegram_chat_id = input.telegram_chat_id || null;
  if (input.notify_email_enabled !== undefined) agentPatch.notify_email_enabled = input.notify_email_enabled;
  if (input.notify_email_address !== undefined) agentPatch.notify_email_address = input.notify_email_address || null;

  let agentRow: Record<string, unknown> | null = null;
  if (Object.keys(agentPatch).length > 0) {
    const updated = await admin
      .from("agents")
      .update(agentPatch)
      .eq("id", agentId)
      .eq("user_id", userId)
      .eq("agent_type", "voice")
      .select(VOICE_AGENT_FULL_SELECT)
      .maybeSingle();

    if (updated.error && isMissingAgentIntegrationColumn(updated.error.message)) {
      const hasNonEmptyIntegration = Object.values(integrationPatch).some(
        (v) => v !== null && v !== undefined && v !== false && v !== "",
      );
      if (hasNonEmptyIntegration) {
        throw new VoiceAgentError(
          "В таблице agents отсутствуют колонки интеграций. Примените миграции CRM, аналитики и webhook.",
          503,
        );
      }
      const stripped = { ...agentPatch };
      for (const key of Object.keys(integrationPatch)) delete stripped[key];
      if (Object.keys(stripped).length > 0) {
        const fallbackUpdated = await admin
          .from("agents")
          .update(stripped)
          .eq("id", agentId)
          .eq("user_id", userId)
          .eq("agent_type", "voice")
          .select(VOICE_AGENT_BASE_SELECT)
          .maybeSingle();
        if (fallbackUpdated.error) {
          throw new VoiceAgentError(fallbackUpdated.error.message, 500);
        }
        if (!fallbackUpdated.data) {
          throw new VoiceAgentError("Голосовой агент не найден.", 404);
        }
        agentRow = fallbackUpdated.data as Record<string, unknown>;
      }
    } else {
      if (updated.error) {
        throw new VoiceAgentError(updated.error.message, 500);
      }
      if (!updated.data) {
        throw new VoiceAgentError("Голосовой агент не найден.", 404);
      }
      agentRow = updated.data as Record<string, unknown>;
    }
  }

  const rawNextConfig = readVoiceConfig({
    ...existing.config,
    ...(input.config ?? {}),
    demo: input.config?.demo ? { ...existing.config.demo, ...input.config.demo } : existing.config.demo,
    integrations: input.config?.integrations
      ? readVoiceIntegrationsConfig({
          ...existing.config.integrations,
          ...input.config.integrations,
          analytics_goals: {
            ...existing.config.integrations.analytics_goals,
            ...(input.config.integrations.analytics_goals ?? {}),
          },
        })
      : existing.config.integrations,
    sc_per_minute: existing.config.sc_per_minute,
  });
  const resolvedDemo = await resolveDemoSlugForSave(rawNextConfig.demo, agentId);
  const nextConfig: VoiceAgentConfig = {
    ...rawNextConfig,
    demo: sanitizeDemoConfigForSave(existing.config.demo, resolvedDemo),
  };

  let upsertPayload = toVoiceConfigDbPayload(nextConfig);
  let upsertedConfig = await admin
    .from("voice_agent_configs")
    .upsert({ agent_id: agentId, ...upsertPayload }, { onConflict: "agent_id" })
    .select("*")
    .single();

  for (let pass = 0; pass < 12 && upsertedConfig.error && isMissingOptionalConfigColumn(upsertedConfig.error.message); pass += 1) {
    upsertPayload = buildFallbackConfigPayload(upsertPayload, nextConfig, upsertedConfig.error.message);
    upsertedConfig = await admin
      .from("voice_agent_configs")
      .upsert({ agent_id: agentId, ...upsertPayload }, { onConflict: "agent_id" })
      .select("*")
      .single();
  }

  if (upsertedConfig.error && isDuplicateDemoSlugError(upsertedConfig.error)) {
    throw new VoiceAgentError("Эта демо-ссылка уже занята другим агентом. Выберите другое имя.", 409);
  }

  if (upsertedConfig.error || !upsertedConfig.data) {
    throw new VoiceAgentError(upsertedConfig.error?.message ?? "Не удалось обновить конфигурацию.", 500);
  }

  revalidatePath("/agents");
  revalidatePath(`/agents/${agentId}`);
  if (existing.config.demo.slug) {
    revalidatePath(`/demo/${existing.config.demo.slug}`);
  }
  if (nextConfig.demo.slug && nextConfig.demo.slug !== existing.config.demo.slug) {
    revalidatePath(`/demo/${nextConfig.demo.slug}`);
  }

  const demoUsedSeconds = nextConfig.demo.slug
    ? await getDemoVoiceSecondsUsed(agentId, nextConfig.demo)
    : 0;

  if (!agentRow) {
    const reloaded = await getVoiceAgentById(agentId);
    if (!reloaded) throw new VoiceAgentError("Голосовой агент не найден.", 404);
    return reloaded;
  }

  return mapVoiceAgentRow(agentRow, upsertedConfig.data as Record<string, unknown>, demoUsedSeconds);
}

/** Удаляет голосового агента (каскадно удалятся voice_agent_configs, voice_sessions и файлы БЗ). */
export async function deleteVoiceAgent(agentId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(agentId)) {
    throw new VoiceAgentError("Некорректный ID агента.", 400);
  }
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();

  const { data, error } = await admin
    .from("agents")
    .delete()
    .eq("id", agentId)
    .eq("user_id", userId)
    .eq("agent_type", "voice")
    .select("id")
    .maybeSingle();

  if (error) {
    if (isMissingVoiceMigration(error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(error.message, 500);
  }

  revalidatePath("/agents");
  revalidatePath("/dashboard");
  return Boolean(data);
}
