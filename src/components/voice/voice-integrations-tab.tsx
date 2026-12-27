"use client";

import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Database,
  FileSpreadsheet,
  Loader2,
  Mail,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  AmoCrmIcon,
  BitrixIcon,
  DikidiIcon,
  GoogleAnalyticsIcon,
  GoogleCalendarIcon,
  PipedriveIcon,
  ProdamusIcon,
  StripeIcon,
  YandexMetrikaIcon,
  YclientsIcon,
  YookassaIcon,
} from "@/components/integration-accordion-card";
import {
  SettingsAccordionRow,
  SettingsIcon,
  SettingsSection,
  SettingsStatusPill,
  settingsInputClass,
  settingsLabelClass,
} from "@/components/sites/settings-accordion";
import { IconSwitch } from "@/components/sites/studio-controls";
import { toast } from "@/components/ui/toaster";
import { activeAccountHeader } from "@/lib/active-account";
import { CALENDAR_TIMEZONES } from "@/lib/calendar-timezones";
import type { CrmPipeline } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";
import { copyText } from "@/lib/sites/public-url";
import {
  DEFAULT_VOICE_ANALYTICS_GOALS,
  VOICE_WEBHOOK_EVENTS,
  type VoiceAnalyticsGoalKey,
  type VoiceIntegrationsConfig,
  type VoiceWebhookEvent,
} from "@/lib/voice/integrations";
import {
  buildVoiceSheetsAppsScript,
  DEFAULT_VOICE_EMAIL_SUBJECT,
  DEFAULT_VOICE_EMAIL_TEMPLATE,
  DEFAULT_VOICE_EXISTING_SHEET_NAME,
  DEFAULT_VOICE_NEW_SHEET_NAME,
  DEFAULT_VOICE_TELEGRAM_TEMPLATE,
  isVoiceTelegramEnabled,
  MAX_EMAIL_RECIPIENTS,
  normalizeVoiceSheetsMode,
  parseEmailRecipients,
  resolveVoiceEmailRecipients,
  VOICE_LEAD_TEMPLATE_VARS,
  type VoiceSheetsMode,
} from "@/lib/voice/lead-integrations";
import type { VoiceAgentConfig } from "@/lib/voice/types";

export type VoiceIntegrationFields = {
  amo_domain: string;
  amo_access_token: string;
  amo_pipeline_id: string;
  amo_handoff_status_id: string;
  pipedrive_api_token: string;
  pipedrive_pipeline_id: string;
  pipedrive_handoff_stage_id: string;
  bitrix_webhook_url: string;
  bitrix_openline_id: string;
  bitrix_responsible_id: string;
  bitrix_handoff_status_id: string;
  ym_counter_id: string;
  ga4_measurement_id: string;
  ga4_enabled: boolean;
  webhook_url: string;
  webhook_secret: string;
  gcal_calendar_id: string;
  gcal_timezone: string;
  yclients_platform: "yclients" | "altegio";
  yclients_company_id: string;
  yclients_partner_token: string;
  yclients_user_token: string;
  dikidi_booking_url: string;
  stripe_currency: string;
  stripe_secret_key: string;
  stripe_webhook_secret: string;
  yookassa_shop_id: string;
  yookassa_secret_key: string;
  prodamus_shop_url: string;
  prodamus_secret_key: string;
  payment_success_message: string;
  payment_return_url: string;
};

export type VoiceIntegrationProviderKey =
  | "amo"
  | "pipedrive"
  | "bitrix"
  | "gcal"
  | "yclients"
  | "stripe"
  | "yookassa"
  | "prodamus";

export type VoiceCrmConnectionState = {
  amoConnected: boolean;
  pipedriveConnected: boolean;
  bitrixConnected: boolean;
  gcalConnected: boolean;
  yclientsConnected: boolean;
  stripeConnected: boolean;
  stripeWebhookConnected: boolean;
  yookassaConnected: boolean;
  prodamusConnected: boolean;
};

const VOICE_GOAL_ITEMS: ReadonlyArray<{
  key: VoiceAnalyticsGoalKey;
  label: string;
  hint: string;
}> = [
  {
    key: "widget_opened",
    label: "Открытие виджета",
    hint: "Срабатывает при первом открытии голосового виджета в сессии",
  },
  {
    key: "call_started",
    label: "Старт голосового разговора",
    hint: "Срабатывает при запуске голосовой сессии (виджет и /demo)",
  },
  {
    key: "lead_captured",
    label: "Захват заявки (лида)",
    hint: "Срабатывает при фиксации контакта клиента через notify_manager",
  },
  {
    key: "call_ended",
    label: "Завершение разговора",
    hint: "Срабатывает при окончании звонка (передаёт duration_sec в параметрах)",
  },
];

const VOICE_WEBHOOK_EVENT_LABELS: Record<VoiceWebhookEvent, { title: string; hint: string }> = {
  "voice.session.started": {
    title: "Старт сессии (voice.session.started)",
    hint: "Отправляется при начале разговора с sessionId, source, originHost, language",
  },
  "voice.lead.captured": {
    title: "Захват лида (voice.lead.captured)",
    hint: "Отправляется сразу после сбора контакта с полями lead, summary и текущим transcript",
  },
  "voice.booking.created": {
    title: "Создание записи (voice.booking.created)",
    hint: "Отправляется после записи в Google Calendar или YCLIENTS с услугой, временем и контактом",
  },
  "voice.payment.created": {
    title: "Выставление счёта (voice.payment.created)",
    hint: "Отправляется при создании платёжной ссылки Stripe, ЮKassa или Продамус",
  },
  "voice.payment.succeeded": {
    title: "Подтверждение оплаты (voice.payment.succeeded)",
    hint: "Отправляется при получении webhook об успешной оплате по голосовой ссылке",
  },
  "voice.session.ended": {
    title: "Завершение звонка (voice.session.ended)",
    hint: "Включает durationSec, language, source, lead, bookings, payments, AI-резюме (summary) и transcript",
  },
};

const actionBtnClass =
  "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3.5 text-xs font-medium text-neutral-800 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60";

function authHeaders(json = true) {
  const headers = new Headers(json ? { "Content-Type": "application/json" } : undefined);
  const accountId = activeAccountHeader();
  if (accountId) headers.set("x-account-id", accountId);
  return headers;
}

function withCurrentOption(items: { id: string; name: string }[], id: string, fallbackLabel: string) {
  if (!id || items.some((item) => item.id === id)) return items;
  return [...items, { id, name: fallbackLabel }];
}

export function VoiceIntegrationsTab({
  agentId,
  agentName,
  config,
  telegramChatId,
  notifyEmailEnabled,
  notifyEmailAddress,
  fields,
  crmStatus,
  onConfigChange,
  onNotifyChange,
  onFieldsChange,
  onCrmDisconnected,
}: {
  agentId: string | null;
  agentName: string;
  config: VoiceAgentConfig;
  telegramChatId: string;
  notifyEmailEnabled: boolean;
  notifyEmailAddress: string;
  fields: VoiceIntegrationFields;
  crmStatus: VoiceCrmConnectionState;
  onConfigChange: (patch: Partial<VoiceAgentConfig>) => void;
  onNotifyChange: (patch: {
    telegram_chat_id?: string;
    notify_email_enabled?: boolean;
    notify_email_address?: string;
  }) => void;
  onFieldsChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onCrmDisconnected: (provider: VoiceIntegrationProviderKey) => void;
}) {
  // Группа 1: Заявки и уведомления
  const { t } = useI18n();
  const [openCrm, setOpenCrm] = useState(false);
  const [crmPipelines, setCrmPipelines] = useState<CrmPipeline[]>([]);
  const [crmPipelinesLoading, setCrmPipelinesLoading] = useState(false);
  const crmPipelinesLoadedRef = useRef(false);

  useEffect(() => {
    if ((!openCrm && !config.crm_leads_enabled) || crmPipelinesLoadedRef.current) return;
    crmPipelinesLoadedRef.current = true;
    setCrmPipelinesLoading(true);
    void fetch("/api/crm/pipelines", { credentials: "same-origin", headers: authHeaders(false) })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json().catch(() => null)) as { pipelines?: CrmPipeline[] } | null;
      })
      .then((data) => {
        if (Array.isArray(data?.pipelines)) setCrmPipelines(data.pipelines);
      })
      .catch(() => {})
      .finally(() => setCrmPipelinesLoading(false));
  }, [openCrm, config.crm_leads_enabled]);

  const defaultCrmPipeline = crmPipelines.find((p) => p.isDefault) ?? crmPipelines[0] ?? null;
  const selectedCrmPipeline =
    (config.crm_pipeline_id ? crmPipelines.find((p) => p.id === config.crm_pipeline_id) : null) ??
    defaultCrmPipeline;
  const selectedCrmStages = (selectedCrmPipeline?.stages ?? [])
    .filter((s) => s.stageType === "active")
    .sort((a, b) => a.position - b.position);
  const crmStageOptions =
    selectedCrmStages.length > 0
      ? selectedCrmStages
      : [...(selectedCrmPipeline?.stages ?? [])].sort((a, b) => a.position - b.position);

  const [openTelegram, setOpenTelegram] = useState(false);
  const [openSheets, setOpenSheets] = useState(false);
  const [openEmail, setOpenEmail] = useState(false);

  // Группа 2: Внешние CRM
  const [openAmo, setOpenAmo] = useState(false);
  const [openPipedrive, setOpenPipedrive] = useState(false);
  const [openBitrix, setOpenBitrix] = useState(false);

  // Группа 3: Календари и запись
  const [openGcal, setOpenGcal] = useState(false);
  const [openYclients, setOpenYclients] = useState(false);
  const [openDikidi, setOpenDikidi] = useState(false);

  // Группа 4: Платёжные шлюзы (E-commerce)
  const [openStripe, setOpenStripe] = useState(false);
  const [openYookassa, setOpenYookassa] = useState(false);
  const [openProdamus, setOpenProdamus] = useState(false);
  const [openAfterPay, setOpenAfterPay] = useState(false);

  // Группа 5: Аналитика и реклама
  const [openMetrika, setOpenMetrika] = useState(false);
  const [openGa4, setOpenGa4] = useState(false);

  // Группа 6: Автоматизация и API
  const [openWebhook, setOpenWebhook] = useState(false);

  const telegramEnabled = isVoiceTelegramEnabled(config, telegramChatId);
  const emailRecipientsValue = resolveVoiceEmailRecipients(config.email_recipients, notifyEmailAddress);
  const emailParsed = parseEmailRecipients(emailRecipientsValue);
  const emailStatusLabel = notifyEmailEnabled
    ? emailParsed.valid.length > 0
      ? `Включено (${emailParsed.valid.length})`
      : "Включено"
    : "Выключено";

  const sheetMode = normalizeVoiceSheetsMode(config.sheets_mode);
  const defaultSheetForMode =
    sheetMode === "existing_table" ? DEFAULT_VOICE_EXISTING_SHEET_NAME : DEFAULT_VOICE_NEW_SHEET_NAME;
  const sheetNameValue = config.sheets_sheet_name || defaultSheetForMode;
  const appsScript = buildVoiceSheetsAppsScript({ mode: sheetMode, sheetName: sheetNameValue });

  const integrationsConfig: VoiceIntegrationsConfig = config.integrations;

  function patchIntegrations(patch: Partial<VoiceIntegrationsConfig>) {
    onConfigChange({
      integrations: {
        ...integrationsConfig,
        ...patch,
      },
    });
  }

  function patchGoal(key: VoiceAnalyticsGoalKey, value: string) {
    patchIntegrations({
      analytics_goals: {
        ...integrationsConfig.analytics_goals,
        [key]: value.slice(0, 64),
      },
    });
  }

  function resetGoals() {
    patchIntegrations({
      analytics_goals: { ...DEFAULT_VOICE_ANALYTICS_GOALS },
    });
  }

  function toggleWebhookEvent(event: VoiceWebhookEvent) {
    const exists = integrationsConfig.webhook_events.includes(event);
    const next = exists
      ? integrationsConfig.webhook_events.filter((item) => item !== event)
      : [...integrationsConfig.webhook_events, event];
    patchIntegrations({ webhook_events: next });
  }

  function selectSheetMode(nextMode: VoiceSheetsMode) {
    const currentName = (config.sheets_sheet_name ?? "").trim();
    const isDefault =
      !currentName ||
      currentName === DEFAULT_VOICE_NEW_SHEET_NAME ||
      currentName === DEFAULT_VOICE_EXISTING_SHEET_NAME;
    const nextName = isDefault
      ? nextMode === "existing_table"
        ? DEFAULT_VOICE_EXISTING_SHEET_NAME
        : DEFAULT_VOICE_NEW_SHEET_NAME
      : config.sheets_sheet_name;
    onConfigChange({
      sheets_mode: nextMode,
      sheets_sheet_name: nextName,
    });
  }

  const metrikaConnected = /^\d{1,20}$/.test(fields.ym_counter_id.trim());
  const ga4Connected = fields.ga4_enabled || /^G-[A-Z0-9]{6,12}$/i.test(fields.ga4_measurement_id.trim());
  const webhookConnected = Boolean(fields.webhook_url.trim());

  return (
    <div className="studio-ink grid gap-6">
      {/* 1. ЗАЯВКИ И УВЕДОМЛЕНИЯ */}
      <SettingsSection title="Заявки и уведомления">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-amber-50 text-amber-600">
              <Database className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="CRM"
          description="Сохранение заявок голосового агента в CRM STRIKE с контактами и транскриптом"
          open={openCrm}
          onToggleOpen={() => setOpenCrm((value) => !value)}
          badge={<SettingsStatusPill label={config.crm_leads_enabled ? "Включено" : "Выключено"} active={config.crm_leads_enabled} />}
          switchControl={{
            checked: config.crm_leads_enabled,
            label: "Сохранять лиды в CRM",
            accent: "strike",
            onChange: (crm_leads_enabled) => onConfigChange({ crm_leads_enabled }),
          }}
        >
          <div className="grid gap-3">
            {config.crm_leads_enabled ? (
              crmPipelinesLoading ? (
                <p className="text-xs text-neutral-500">{t("crm.agentRouting.loadingPipelines")}</p>
              ) : (
                <div className="grid gap-3 rounded-xl border border-neutral-200/80 bg-white p-3.5 sm:grid-cols-2">
                  <label className="grid gap-1">
                    <span className={settingsLabelClass}>{t("crm.agentRouting.pipelineLabel")}</span>
                    <select
                      value={config.crm_pipeline_id ?? ""}
                      onChange={(event) => {
                        const nextPipeId = event.target.value || null;
                        const nextPipe =
                          (nextPipeId ? crmPipelines.find((p) => p.id === nextPipeId) : null) ??
                          defaultCrmPipeline;
                        const nextStages = (nextPipe?.stages ?? []).filter((s) => s.stageType === "active");
                        const keepStage =
                          config.crm_stage_id && nextStages.some((s) => s.id === config.crm_stage_id);
                        onConfigChange({
                          crm_pipeline_id: nextPipeId,
                          crm_stage_id: keepStage ? config.crm_stage_id : null,
                        });
                      }}
                      className={settingsInputClass}
                    >
                      <option value="">{t("crm.agentRouting.pipelineDefault")}</option>
                      {crmPipelines.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="grid gap-1">
                    <span className={settingsLabelClass}>{t("crm.agentRouting.stageLabel")}</span>
                    <select
                      value={config.crm_stage_id ?? ""}
                      onChange={(event) =>
                        onConfigChange({ crm_stage_id: event.target.value || null })
                      }
                      className={settingsInputClass}
                    >
                      <option value="">{t("crm.agentRouting.stageDefault")}</option>
                      {crmStageOptions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-start justify-between gap-3 border-t border-neutral-100 pt-3 sm:col-span-2">
                    <div className="grid gap-0.5">
                      <span className="text-xs font-medium text-neutral-900">
                        {t("crm.agentRouting.dedupeLabel")}
                      </span>
                      <span className="text-[11.5px] leading-4 text-neutral-500">
                        {t("crm.agentRouting.dedupeHint")}
                      </span>
                    </div>
                    <IconSwitch
                      checked={config.crm_dedupe_open_deal}
                      label={t("crm.agentRouting.dedupeLabel")}
                      accent="strike"
                      onChange={(crm_dedupe_open_deal) => onConfigChange({ crm_dedupe_open_deal })}
                    />
                  </div>
                </div>
              )
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5">
              <p className="text-xs text-neutral-600">
                <span>Все лиды голосового агента автоматически сохраняются в раздел CRM</span>
              </p>
              <Link
                href="/crm"
                className="inline-flex shrink-0 items-center text-xs font-medium text-[#cf0234] hover:underline"
              >
                <span>Открыть CRM →</span>
              </Link>
            </div>
          </div>
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-sky-50 text-sky-600">
              <Send className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Уведомления в Telegram"
          description="Мгновенная отправка заявок в группу через @StrikeNotifyBot"
          open={openTelegram}
          onToggleOpen={() => setOpenTelegram((value) => !value)}
          badge={<SettingsStatusPill label={telegramEnabled ? "Включено" : "Выключено"} active={telegramEnabled} />}
          switchControl={{
            checked: telegramEnabled,
            label: "Уведомления в Telegram",
            accent: "strike",
            onChange: (enabled) => {
              onConfigChange({ telegram_enabled: enabled });
              if (enabled && !telegramChatId.trim()) setOpenTelegram(true);
            },
          }}
        >
          <div className="space-y-3.5">
            <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
              <li>
                <span>
                  1. Создайте группу в Telegram и добавьте в неё бота{" "}
                  <b className="font-medium text-neutral-800">@StrikeNotifyBot</b>. Сделайте его администратором или разрешите отправку сообщений.
                </span>
              </li>
              <li>
                <span>
                  2. Узнайте ID группы: перешлите любое сообщение из этой группы боту{" "}
                  <b className="font-medium text-neutral-800">@getmyid_bot</b> и скопируйте число вместе с минусом, например -1001234567890.
                </span>
              </li>
            </ol>
            <label className="block">
              <span className={settingsLabelClass}>Chat ID группы</span>
              <input
                className={settingsInputClass}
                value={telegramChatId}
                maxLength={64}
                placeholder="-1001234567890"
                onChange={(event) => onNotifyChange({ telegram_chat_id: event.target.value })}
              />
            </label>
            <TemplateField
              value={config.telegram_template || DEFAULT_VOICE_TELEGRAM_TEMPLATE}
              onChange={(template) =>
                onConfigChange({
                  telegram_template: template === DEFAULT_VOICE_TELEGRAM_TEMPLATE ? "" : template,
                })
              }
              onReset={() => onConfigChange({ telegram_template: "" })}
            />
            <TestButton
              agentId={agentId}
              kind="telegram"
              payload={{
                agentName,
                chatId: telegramChatId,
                template: config.telegram_template || DEFAULT_VOICE_TELEGRAM_TEMPLATE,
              }}
              idle="Отправить тестовое уведомление"
              done="Отправлено в Telegram"
            />
          </div>
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-emerald-50 text-emerald-600">
              <FileSpreadsheet className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Google Таблицы"
          description="Автоматическая выгрузка каждой заявки новой строкой"
          open={openSheets}
          onToggleOpen={() => setOpenSheets((value) => !value)}
          badge={<SettingsStatusPill label={config.sheets_enabled ? "Включено" : "Выключено"} active={config.sheets_enabled} />}
          switchControl={{
            checked: config.sheets_enabled,
            label: "Выгрузка в Google Таблицы",
            accent: "strike",
            onChange: (sheets_enabled) => {
              onConfigChange({ sheets_enabled });
              if (sheets_enabled && !config.sheets_webhook_url.trim()) setOpenSheets(true);
            },
          }}
        >
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <span className={settingsLabelClass}>Режим подключения</span>
              <div
                className="grid grid-cols-1 gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/80 p-1 sm:grid-cols-2"
                role="radiogroup"
                aria-label="Режим подключения Google Таблицы"
              >
                {([
                  { id: "new_sheet", label: "Новый / отдельный лист" },
                  { id: "existing_table", label: "Действующая таблица (по заголовкам)" },
                ] as const).map((option) => {
                  const active = sheetMode === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => selectSheetMode(option.id)}
                      className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-center text-xs leading-4 transition ${
                        active
                          ? "bg-white font-medium text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                          : "text-neutral-600 hover:text-neutral-900"
                      }`}
                    >
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block">
              <span className={settingsLabelClass}>
                {sheetMode === "existing_table" ? "Название существующего листа" : "Название листа"}
              </span>
              <input
                className={settingsInputClass}
                value={sheetNameValue}
                placeholder={defaultSheetForMode}
                onChange={(event) =>
                  onConfigChange({
                    sheets_mode: sheetMode,
                    sheets_sheet_name: event.target.value.slice(0, 100),
                  })
                }
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>
                  {sheetMode === "existing_table"
                    ? "Укажите точное имя вкладки снизу таблицы — поля заявки автоматически сопоставятся с заголовками 1-й строки, а остальные колонки останутся нетронутыми."
                    : "Скрипт найдёт этот лист или создаст новый и добавит шапку, не затрагивая остальные листы таблицы."}
                </span>
              </p>
            </label>

            <div className="flex items-start gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2.5 text-xs leading-4 text-emerald-900">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
              <span>
                Строки и данные в таблице <b className="font-medium">никогда не удаляются</b> — скрипт только дописывает новые заявки в конец листа.
              </span>
            </div>

            <CollapsibleGuide label="Как подключить за 1 минуту">
              <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
                <li><span>1. Откройте нужную Google Таблицу и в верхнем меню нажмите Расширения → Apps Script.</span></li>
                <li>
                  <span>
                    2. Если в редакторе пустой шаблон <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-800">function myFunction() {"{}"}</code> — замените его на скрипт ниже и нажмите Сохранить (Ctrl+S). Если там уже есть другой рабочий код — <b className="font-medium text-neutral-800">не удаляйте его</b> (используйте отдельную таблицу или попросите разработчика объединить обработчик <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-800">doPost</code>).
                  </span>
                </li>
                <li><span>3. Нажмите Начать развёртывание → Новое развёртывание, выберите тип Веб-приложение, в поле «У кого есть доступ» укажите Все, нажмите Развернуть и разрешите доступ.</span></li>
                <li><span>4. Скопируйте полученный URL веб-приложения (https://script.google.com/macros/s/.../exec) и вставьте в поле ниже.</span></li>
              </ol>
            </CollapsibleGuide>

            <ScriptCopy script={appsScript} mode={sheetMode} />

            <label className="block">
              <span className={settingsLabelClass}>URL веб-приложения Google Apps Script</span>
              <input
                className={settingsInputClass}
                value={config.sheets_webhook_url}
                placeholder="https://script.google.com/macros/s/.../exec"
                onChange={(event) => onConfigChange({ sheets_webhook_url: event.target.value.slice(0, 600) })}
              />
            </label>

            <TestButton
              agentId={agentId}
              kind="sheets"
              payload={{
                agentName,
                webhookUrl: config.sheets_webhook_url,
              }}
              idle="Отправить тестовую строку"
              done="Тестовая строка добавлена"
            />
          </div>
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-rose-50 text-rose-600">
              <Mail className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Уведомления на Email"
          description="Каждая новая заявка сразу приходит на указанные почтовые ящики"
          open={openEmail}
          onToggleOpen={() => setOpenEmail((value) => !value)}
          badge={<SettingsStatusPill label={emailStatusLabel} active={notifyEmailEnabled} />}
          switchControl={{
            checked: notifyEmailEnabled,
            label: "Уведомления на Email",
            accent: "strike",
            onChange: (checked) => {
              onNotifyChange({ notify_email_enabled: checked });
              if (checked && !emailRecipientsValue.trim()) setOpenEmail(true);
            },
          }}
        >
          <div className="space-y-3.5">
            <label className="block">
              <span className={settingsLabelClass}>Почта получателей</span>
              <input
                className={settingsInputClass}
                value={emailRecipientsValue}
                placeholder="sales@company.com, manager@company.com"
                onChange={(event) => {
                  const nextRecipients = event.target.value.slice(0, 1000);
                  const nextParsed = parseEmailRecipients(nextRecipients);
                  onConfigChange({ email_recipients: nextRecipients });
                  onNotifyChange({ notify_email_address: nextParsed.valid[0] ?? nextRecipients.trim().slice(0, 320) });
                }}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>Можно указать несколько адресов через запятую или с новой строки (до {MAX_EMAIL_RECIPIENTS} получателей).</span>
              </p>
              {emailParsed.invalid.length > 0 ? (
                <p className="mt-1 text-xs leading-4 text-[#b91c1c]">
                  <span>Проверьте формат адреса: {emailParsed.invalid.slice(0, 3).join(", ")}</span>
                </p>
              ) : null}
              {emailParsed.truncated ? (
                <p className="mt-1 text-xs leading-4 text-amber-700">
                  <span>Будут использованы первые {MAX_EMAIL_RECIPIENTS} уникальных адресов.</span>
                </p>
              ) : null}
            </label>

            <label className="block">
              <span className={settingsLabelClass}>Тема письма</span>
              <input
                className={settingsInputClass}
                value={config.email_subject || DEFAULT_VOICE_EMAIL_SUBJECT}
                placeholder={DEFAULT_VOICE_EMAIL_SUBJECT}
                onChange={(event) => {
                  const val = event.target.value.slice(0, 200);
                  onConfigChange({ email_subject: val === DEFAULT_VOICE_EMAIL_SUBJECT ? "" : val });
                }}
              />
            </label>

            <TemplateField
              summaryLabel="Шаблон письма"
              maxLength={4000}
              value={config.email_template || DEFAULT_VOICE_EMAIL_TEMPLATE}
              onChange={(template) =>
                onConfigChange({
                  email_template: template === DEFAULT_VOICE_EMAIL_TEMPLATE ? "" : template,
                })
              }
              onReset={() => onConfigChange({ email_template: "" })}
            />

            <TestButton
              agentId={agentId}
              kind="email"
              payload={{
                agentName,
                recipients: emailRecipientsValue,
                subject: config.email_subject || DEFAULT_VOICE_EMAIL_SUBJECT,
                template: config.email_template || DEFAULT_VOICE_EMAIL_TEMPLATE,
              }}
              idle="Отправить тестовое письмо"
              done="Тестовое письмо отправлено"
            />
          </div>
        </SettingsAccordionRow>
      </SettingsSection>

      {/* 2. CRM-СИСТЕМЫ */}
      <SettingsSection title="CRM-системы">
        <VoiceAmoCrmRow
          agentId={agentId}
          open={openAmo}
          onToggleOpen={() => setOpenAmo((v) => !v)}
          connected={crmStatus.amoConnected}
          domain={fields.amo_domain}
          token={fields.amo_access_token}
          pipelineId={fields.amo_pipeline_id}
          statusId={fields.amo_handoff_status_id}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("amo")}
        />

        <VoicePipedriveRow
          agentId={agentId}
          open={openPipedrive}
          onToggleOpen={() => setOpenPipedrive((v) => !v)}
          connected={crmStatus.pipedriveConnected}
          token={fields.pipedrive_api_token}
          pipelineId={fields.pipedrive_pipeline_id}
          stageId={fields.pipedrive_handoff_stage_id}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("pipedrive")}
        />

        <VoiceBitrixRow
          agentId={agentId}
          open={openBitrix}
          onToggleOpen={() => setOpenBitrix((v) => !v)}
          connected={crmStatus.bitrixConnected}
          webhook={fields.bitrix_webhook_url}
          openLineId={fields.bitrix_openline_id}
          responsibleId={fields.bitrix_responsible_id}
          statusId={fields.bitrix_handoff_status_id}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("bitrix")}
        />
      </SettingsSection>

      {/* 3. КАЛЕНДАРИ И ЗАПИСЬ */}
      <SettingsSection title="Календари и запись">
        <VoiceGoogleCalendarRow
          agentId={agentId}
          open={openGcal}
          onToggleOpen={() => setOpenGcal((v) => !v)}
          connected={crmStatus.gcalConnected}
          calendarId={fields.gcal_calendar_id}
          timezone={fields.gcal_timezone}
          slotMinutes={integrationsConfig.gcal_slot_minutes}
          bufferMinutes={integrationsConfig.gcal_buffer_minutes}
          onFieldsChange={onFieldsChange}
          onIntegrationsChange={patchIntegrations}
          onDisconnected={() => onCrmDisconnected("gcal")}
        />

        <VoiceYclientsRow
          agentId={agentId}
          open={openYclients}
          onToggleOpen={() => setOpenYclients((v) => !v)}
          connected={crmStatus.yclientsConnected}
          platform={fields.yclients_platform}
          companyId={fields.yclients_company_id}
          partnerToken={fields.yclients_partner_token}
          userToken={fields.yclients_user_token}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("yclients")}
        />

        <SettingsAccordionRow
          icon={<DikidiIcon />}
          title="DIKIDI"
          description="Онлайн-запись голосом: агент выведет кнопку DIKIDI на экране виджета без озвучки URL"
          open={openDikidi}
          onToggleOpen={() => setOpenDikidi((v) => !v)}
          badge={
            <SettingsStatusPill
              label={fields.dikidi_booking_url.trim() ? "Подключено" : "Не подключено"}
              active={Boolean(fields.dikidi_booking_url.trim())}
            />
          }
        >
          <div className="space-y-3.5">
            <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
              <span>
                У DIKIDI нет публичного API внешней записи: голосовой ассистент проконсультирует клиента по услугам и ценам и выведет кликабельную кнопку записи прямо в виджете, не зачитывая ссылку вслух.
              </span>
            </p>

            <label className="block">
              <span className={settingsLabelClass}>Прямая ссылка на онлайн-запись DIKIDI</span>
              <input
                className={settingsInputClass}
                value={fields.dikidi_booking_url}
                onChange={(event) => onFieldsChange({ dikidi_booking_url: event.target.value.slice(0, 2000) })}
                placeholder="https://dikidi.net/..."
                autoComplete="off"
                spellCheck={false}
              />
            </label>

            <label className="block">
              <span className={settingsLabelClass}>Правило направления на запись (опционально)</span>
              <textarea
                rows={2}
                className={`${settingsInputClass} h-auto py-2.5 leading-5`}
                value={integrationsConfig.dikidi_instructions}
                onChange={(event) => patchIntegrations({ dikidi_instructions: event.target.value.slice(0, 400) })}
                placeholder="Например: сначала уточнить услугу и желаемый день недели, затем вывести кнопку записи"
              />
            </label>

            {fields.dikidi_booking_url.trim() ? (
              <button
                type="button"
                className={actionBtnClass}
                onClick={() => onFieldsChange({ dikidi_booking_url: "" })}
              >
                <span>Очистить ссылку</span>
              </button>
            ) : null}
          </div>
        </SettingsAccordionRow>
      </SettingsSection>

      {/* 4. ПЛАТЁЖНЫЕ ШЛЮЗЫ (E-COMMERCE) */}
      <SettingsSection title="Платёжные шлюзы (e-commerce)">
        <VoiceStripeRow
          agentId={agentId}
          open={openStripe}
          onToggleOpen={() => setOpenStripe((v) => !v)}
          connected={crmStatus.stripeConnected}
          webhookConnected={crmStatus.stripeWebhookConnected}
          currency={fields.stripe_currency}
          secret={fields.stripe_secret_key}
          webhookSecret={fields.stripe_webhook_secret}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("stripe")}
        />

        <VoiceYookassaRow
          agentId={agentId}
          open={openYookassa}
          onToggleOpen={() => setOpenYookassa((v) => !v)}
          connected={crmStatus.yookassaConnected}
          shopId={fields.yookassa_shop_id}
          secret={fields.yookassa_secret_key}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("yookassa")}
        />

        <VoiceProdamusRow
          agentId={agentId}
          open={openProdamus}
          onToggleOpen={() => setOpenProdamus((v) => !v)}
          connected={crmStatus.prodamusConnected}
          shopUrl={fields.prodamus_shop_url}
          secret={fields.prodamus_secret_key}
          onChange={onFieldsChange}
          onDisconnected={() => onCrmDisconnected("prodamus")}
        />

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-neutral-100 text-neutral-700">
              <MessageSquare className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="После оплаты"
          description="Сообщение и страница возврата клиента после завершения платежа"
          open={openAfterPay}
          onToggleOpen={() => setOpenAfterPay((v) => !v)}
          badge={
            <SettingsStatusPill
              label={
                fields.payment_success_message.trim() || fields.payment_return_url.trim()
                  ? "Настроено"
                  : "По умолчанию"
              }
              active={Boolean(fields.payment_success_message.trim() || fields.payment_return_url.trim())}
            />
          }
        >
          <div className="space-y-3.5">
            <label className="block">
              <span className={settingsLabelClass}>Сообщение после успешной оплаты</span>
              <textarea
                rows={3}
                className={`${settingsInputClass} h-auto py-2.5 leading-5`}
                value={fields.payment_success_message}
                onChange={(event) => onFieldsChange({ payment_success_message: event.target.value.slice(0, 2000) })}
                placeholder="Оплата прошла успешно! Спасибо за заказ."
              />
            </label>

            <label className="block">
              <span className={settingsLabelClass}>URL возврата после оплаты</span>
              <input
                className={settingsInputClass}
                value={fields.payment_return_url}
                onChange={(event) => onFieldsChange({ payment_return_url: event.target.value.slice(0, 2000) })}
                placeholder="https://vash-site.com/thank-you"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          </div>
        </SettingsAccordionRow>
      </SettingsSection>

      {/* 5. АНАЛИТИКА И РЕКЛАМА */}
      <SettingsSection title="Аналитика и реклама">
        <SettingsAccordionRow
          icon={<YandexMetrikaIcon />}
          title="Яндекс.Метрика"
          description="Автоматическая передача целей голосового виджета и демо в Метрику для Яндекс.Директа"
          open={openMetrika}
          onToggleOpen={() => setOpenMetrika((value) => !value)}
          badge={<SettingsStatusPill label={metrikaConnected ? "Подключено" : "Не подключено"} active={metrikaConnected} />}
        >
          <div className="space-y-4">
            <label className="block">
              <span className={settingsLabelClass}>ID счётчика Яндекс.Метрики</span>
              <input
                className={settingsInputClass}
                value={fields.ym_counter_id}
                onChange={(event) => onFieldsChange({ ym_counter_id: event.target.value.slice(0, 32) })}
                placeholder="98765432"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
              />
            </label>

            <AnalyticsGoalsEditor
              goals={integrationsConfig.analytics_goals}
              onChangeGoal={patchGoal}
              onReset={resetGoals}
            />

            <CollapsibleGuide label="Как настроить цель за 2 минуты">
              <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
                <li><span>1. Скопируйте номер счётчика в шапке Яндекс.Метрики и вставьте в поле выше.</span></li>
                <li><span>2. В Метрике откройте Цели → Добавить цель → JavaScript-событие.</span></li>
                <li>
                  <span>
                    3. В поле «Идентификатор цели» вставьте нужное событие (например,{" "}
                    <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-800">
                      {integrationsConfig.analytics_goals.lead_captured}
                    </code>
                    ) и сохраните.
                  </span>
                </li>
              </ol>
            </CollapsibleGuide>
          </div>
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={<GoogleAnalyticsIcon />}
          title="Google Analytics 4 (GA4)"
          description="Отправка событий звонков и заявок в GA4 и Google Tag Manager для Google Ads"
          open={openGa4}
          onToggleOpen={() => setOpenGa4((value) => !value)}
          badge={<SettingsStatusPill label={ga4Connected ? "Подключено" : "Не подключено"} active={ga4Connected} />}
          switchControl={{
            checked: fields.ga4_enabled,
            label: "Отправлять события в GA4 / GTM",
            accent: "strike",
            onChange: (ga4_enabled) => onFieldsChange({ ga4_enabled }),
          }}
        >
          <div className="space-y-4">
            <label className="block">
              <span className={settingsLabelClass}>Measurement ID (опционально)</span>
              <input
                className={settingsInputClass}
                value={fields.ga4_measurement_id}
                onChange={(event) => onFieldsChange({ ga4_measurement_id: event.target.value.slice(0, 32) })}
                placeholder="G-XXXXXXXXXX"
                autoComplete="off"
                spellCheck={false}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>Если на сайте установлен один счётчик GA4, поле можно оставить пустым.</span>
              </p>
            </label>

            <AnalyticsGoalsEditor
              goals={integrationsConfig.analytics_goals}
              onChangeGoal={patchGoal}
              onReset={resetGoals}
            />

            <CollapsibleGuide label="Как настроить за 2 минуты">
              <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
                <li><span>1. Убедитесь, что на сайте установлен стандартный код GA4 (gtag.js) или Google Tag Manager.</span></li>
                <li><span>2. Включите отправку переключателем выше и сохраните голосового агента.</span></li>
                <li>
                  <span>
                    3. В GA4 откройте Администратор → События и отметьте события (например,{" "}
                    <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-800">
                      {integrationsConfig.analytics_goals.lead_captured}
                    </code>{" "}
                    и{" "}
                    <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-800">
                      {integrationsConfig.analytics_goals.call_ended}
                    </code>
                    ) как Ключевые события (Key Events). Событие завершения звонка дополнительно передаёт параметр{" "}
                    <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-800">
                      duration_sec
                    </code>.
                  </span>
                </li>
              </ol>
            </CollapsibleGuide>
          </div>
        </SettingsAccordionRow>
      </SettingsSection>

      {/* 4. АВТОМАТИЗАЦИЯ И API */}
      <SettingsSection title="Автоматизация и API">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-neutral-100 text-neutral-700">
              <Webhook className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Исходящий Webhook (CRM / Make / n8n)"
          description="POST-запрос с HMAC-подписью на старт сессии, захват лида и завершение звонка с транскриптом"
          open={openWebhook}
          onToggleOpen={() => setOpenWebhook((value) => !value)}
          badge={<SettingsStatusPill label={webhookConnected ? "Подключено" : "Не подключено"} active={webhookConnected} />}
        >
          <VoiceWebhookPanel
            agentId={agentId}
            url={fields.webhook_url}
            secret={fields.webhook_secret}
            events={integrationsConfig.webhook_events}
            onFieldsChange={onFieldsChange}
            onToggleEvent={toggleWebhookEvent}
          />
        </SettingsAccordionRow>
      </SettingsSection>
    </div>
  );
}

function VoiceAmoCrmRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  domain,
  token,
  pipelineId,
  statusId,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  domain: string;
  token: string;
  pipelineId: string;
  statusId: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualTokenOpen, setManualTokenOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [accountName, setAccountName] = useState("");
  const [error, setError] = useState("");
  const [pipelines, setPipelines] = useState<{ id: string; name: string; statuses: { id: string; name: string }[] }[]>([]);

  const tokenOpen = manualTokenOpen && manualTokenOpen.connected === connected ? manualTokenOpen.open : !connected;

  const pipeline = pipelines.find((item) => item.id === pipelineId);
  const statuses = pipeline?.statuses ?? [];

  async function checkConnection() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/amocrm/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ amo_domain: domain.trim(), amo_access_token: token.trim() }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        accountName?: string;
        pipelines?: { id: string; name: string; statuses: { id: string; name: string }[] }[];
      } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к amoCRM.");
        return;
      }
      setAccountName(data.accountName || "");
      setPipelines(data.pipelines ?? []);
      toast.success(data.accountName ? `Аккаунт: ${data.accountName}` : "amoCRM отвечает.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/amocrm`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(false),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить amoCRM.");
        return;
      }
      setManualTokenOpen(null);
      setAccountName("");
      onDisconnected();
      toast.success("amoCRM отключён");
    } finally {
      setPending(null);
    }
  }

  function choosePipeline(value: string) {
    const next = pipelines.find((item) => item.id === value);
    const keepStatus = next?.statuses.some((status) => status.id === statusId) ?? false;
    onChange({ amo_pipeline_id: value, amo_handoff_status_id: keepStatus ? statusId : "" });
  }

  return (
    <SettingsAccordionRow
      icon={<AmoCrmIcon />}
      title="amoCRM / Kommo"
      description="Контакт, сделка, AI-резюме звонка, транскрипт и длительность в карточке"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            После захвата лида или завершения разговора STRIKE создаст или обновит контакт и сделку, приложит заметку с AI-резюме, полным транскриптом, длительностью, языком и источником звонка.
          </span>
        </p>

        <label className="block">
          <span className={settingsLabelClass}>Домен аккаунта</span>
          <input
            className={settingsInputClass}
            value={domain}
            onChange={(event) => onChange({ amo_domain: event.target.value })}
            placeholder="mycompany.amocrm.ru или mycompany.kommo.com"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {tokenOpen ? (
          <label className="block">
            <span className={settingsLabelClass}>Долгосрочный токен (Long-lived token)</span>
            <input
              type="password"
              className={settingsInputClass}
              value={token}
              onChange={(event) => onChange({ amo_access_token: event.target.value })}
              placeholder={connected ? "Новый токен" : "Токен из amoCRM / Kommo"}
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || !domain.trim() || pending !== null || (!token.trim() && !connected)}
            onClick={() => void checkConnection()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить и загрузить воронки"}</span>
          </button>
          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualTokenOpen({ connected, open: !tokenOpen })}
              >
                <span>Обновить токен</span>
              </button>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending === "off"}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {accountName ? <p className="text-xs font-medium text-emerald-700"><span>Аккаунт: {accountName}</span></p> : null}
        {error ? <p className="text-xs font-medium text-[#b91c1c]"><span>{error}</span></p> : null}

        {pipelines.length > 0 || pipelineId || statusId ? (
          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className="block">
              <span className={settingsLabelClass}>Воронка для новых сделок</span>
              <select
                className={settingsInputClass}
                value={pipelineId}
                onChange={(event) => choosePipeline(event.target.value)}
              >
                <option value="">Основная воронка</option>
                {(pipelines.length > 0 ? pipelines : pipelineId ? [{ id: pipelineId, name: `Воронка ${pipelineId}`, statuses: [] }] : []).map(
                  (item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="block">
              <span className={settingsLabelClass}>Этап при захвате лида</span>
              <select
                className={settingsInputClass}
                value={statusId}
                onChange={(event) => onChange({ amo_handoff_status_id: event.target.value })}
                disabled={Boolean(pipelineId) && pipelines.length > 0 && statuses.length === 0}
              >
                <option value="">По умолчанию</option>
                {(statuses.length > 0 ? statuses : statusId ? [{ id: statusId, name: `Этап ${statusId}` }] : []).map(
                  (item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>
        ) : null}

        {!agentId ? (
          <p className="text-xs text-neutral-500"><span>Сначала сохраните голосового агента, чтобы проверить подключение.</span></p>
        ) : null}
      </div>
    </SettingsAccordionRow>
  );
}

function VoicePipedriveRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  token,
  pipelineId,
  stageId,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  token: string;
  pipelineId: string;
  stageId: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualTokenOpen, setManualTokenOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [accountName, setAccountName] = useState("");
  const [error, setError] = useState("");
  const [pipelines, setPipelines] = useState<{ id: string; name: string; stages: { id: string; name: string }[] }[]>([]);

  const tokenOpen = manualTokenOpen && manualTokenOpen.connected === connected ? manualTokenOpen.open : !connected;

  const pipeline = pipelines.find((item) => item.id === pipelineId);
  const stages = pipeline?.stages ?? (pipelineId ? [] : pipelines.flatMap((item) => item.stages));

  async function checkConnection() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/pipedrive/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ pipedrive_api_token: token.trim() }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        accountName?: string;
        pipelines?: { id: string; name: string; stages: { id: string; name: string }[] }[];
      } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к Pipedrive.");
        return;
      }
      setAccountName(data.accountName || "");
      setPipelines(data.pipelines ?? []);
      toast.success(data.accountName ? `Аккаунт: ${data.accountName}` : "Pipedrive отвечает.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/pipedrive`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(false),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить Pipedrive.");
        return;
      }
      setManualTokenOpen(null);
      setAccountName("");
      onDisconnected();
      toast.success("Pipedrive отключён");
    } finally {
      setPending(null);
    }
  }

  function choosePipeline(value: string) {
    const next = pipelines.find((item) => item.id === value);
    const keepStage = next?.stages.some((stage) => stage.id === stageId) ?? !value;
    onChange({ pipedrive_pipeline_id: value, pipedrive_handoff_stage_id: keepStage ? stageId : "" });
  }

  return (
    <SettingsAccordionRow
      icon={<PipedriveIcon />}
      title="Pipedrive CRM"
      description="Персона, сделка, заметка с AI-резюме звонка, транскриптом и длительностью"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            При захвате контакта или завершении диалога создаётся персона и сделка в Pipedrive, а в заметку записываются AI-резюме звонка, полный транскрипт и длительность.
          </span>
        </p>

        {tokenOpen ? (
          <label className="block">
            <span className={settingsLabelClass}>API Token</span>
            <input
              type="password"
              className={settingsInputClass}
              value={token}
              onChange={(event) => onChange({ pipedrive_api_token: event.target.value })}
              placeholder={connected ? "Новый токен" : "API-токен Pipedrive"}
              autoComplete="new-password"
              spellCheck={false}
            />
            <p className="mt-1.5 text-xs text-neutral-400">
              <span>Найти в Pipedrive: Профиль → Личные настройки → API</span>
            </p>
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || pending !== null || (!token.trim() && !connected)}
            onClick={() => void checkConnection()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить и загрузить воронки"}</span>
          </button>
          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualTokenOpen({ connected, open: !tokenOpen })}
              >
                <span>Обновить токен</span>
              </button>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending === "off"}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {accountName ? <p className="text-xs font-medium text-emerald-700"><span>Аккаунт: {accountName}</span></p> : null}
        {error ? <p className="text-xs font-medium text-[#b91c1c]"><span>{error}</span></p> : null}

        {pipelines.length > 0 || pipelineId || stageId ? (
          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className="block">
              <span className={settingsLabelClass}>Воронка для новых сделок</span>
              <select
                className={settingsInputClass}
                value={pipelineId}
                onChange={(event) => choosePipeline(event.target.value)}
              >
                <option value="">Основная воронка</option>
                {(pipelines.length > 0 ? pipelines : pipelineId ? [{ id: pipelineId, name: `Воронка ${pipelineId}`, stages: [] }] : []).map(
                  (item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="block">
              <span className={settingsLabelClass}>Этап при захвате лида</span>
              <select
                className={settingsInputClass}
                value={stageId}
                onChange={(event) => onChange({ pipedrive_handoff_stage_id: event.target.value })}
                disabled={Boolean(pipelineId) && pipelines.length > 0 && stages.length === 0}
              >
                <option value="">По умолчанию</option>
                {(stages.length > 0 ? stages : stageId ? [{ id: stageId, name: `Этап ${stageId}` }] : []).map(
                  (item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>
        ) : null}

        {!agentId ? (
          <p className="text-xs text-neutral-500"><span>Сначала сохраните голосового агента, чтобы проверить подключение.</span></p>
        ) : null}
      </div>
    </SettingsAccordionRow>
  );
}

function VoiceBitrixRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  webhook,
  openLineId,
  responsibleId,
  statusId,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  webhook: string;
  openLineId: string;
  responsibleId: string;
  statusId: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualWebhookOpen, setManualWebhookOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [portalName, setPortalName] = useState("");
  const [error, setError] = useState("");
  const [openLines, setOpenLines] = useState<{ id: string; name: string }[]>([]);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const [statuses, setStatuses] = useState<{ id: string; name: string }[]>([]);

  const webhookOpen =
    manualWebhookOpen && manualWebhookOpen.connected === connected ? manualWebhookOpen.open : !connected;

  const showLists =
    openLines.length > 0 ||
    users.length > 0 ||
    statuses.length > 0 ||
    Boolean(openLineId || responsibleId || statusId);

  async function checkConnection() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/bitrix24/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ bitrix_webhook_url: webhook.trim(), agentType: "voice" }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        portalName?: string;
        openLines?: { id: string; name: string }[];
        users?: { id: string; name: string }[];
        statuses?: { id: string; name: string }[];
      } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к Битрикс24.");
        return;
      }
      setPortalName(data.portalName || "");
      setOpenLines(data.openLines ?? []);
      setUsers(data.users ?? []);
      setStatuses(data.statuses ?? []);
      toast.success(data.portalName ? `Портал: ${data.portalName}` : "Битрикс24 отвечает.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/bitrix24`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(false),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить Битрикс24.");
        return;
      }
      setManualWebhookOpen(null);
      setPortalName("");
      onDisconnected();
      toast.success("Битрикс24 отключён");
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsAccordionRow
      icon={<BitrixIcon />}
      title="Битрикс24 (CRM)"
      description="Создание и обновление лида, комментарий с резюме звонка и транскриптом"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            После голосового звонка или захвата контакта STRIKE создаёт или обновляет лид в Битрикс24, назначает ответственного и добавляет в таймлайн резюме, транскрипт, длительность и источник.
          </span>
        </p>

        {webhookOpen ? (
          <label className="block">
            <span className={settingsLabelClass}>Входящий вебхук Битрикс24</span>
            <input
              type="password"
              className={settingsInputClass}
              value={webhook}
              onChange={(event) => onChange({ bitrix_webhook_url: event.target.value })}
              placeholder="https://company.bitrix24.ru/rest/1/xxxxxxxx/"
              autoComplete="new-password"
              spellCheck={false}
            />
            <p className="mt-1.5 text-xs text-neutral-400">
              <span>Разработчикам → Другое → Входящий вебхук (права: crm, user)</span>
            </p>
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || pending !== null || (!webhook.trim() && !connected)}
            onClick={() => void checkConnection()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить и загрузить настройки"}</span>
          </button>
          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualWebhookOpen({ connected, open: !webhookOpen })}
              >
                <span>Обновить</span>
              </button>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending === "off"}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {portalName ? <p className="text-xs font-medium text-emerald-700"><span>Портал: {portalName}</span></p> : null}
        {error ? <p className="text-xs font-medium text-[#b91c1c]"><span>{error}</span></p> : null}

        {showLists ? (
          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className="block">
              <span className={settingsLabelClass}>Ответственный сотрудник</span>
              <select
                className={settingsInputClass}
                value={responsibleId}
                onChange={(event) => onChange({ bitrix_responsible_id: event.target.value })}
              >
                <option value="">Не назначать</option>
                {withCurrentOption(users, responsibleId, `Сотрудник ${responsibleId}`).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={settingsLabelClass}>Стадия лида при захвате контакта</span>
              <select
                className={settingsInputClass}
                value={statusId}
                onChange={(event) => onChange({ bitrix_handoff_status_id: event.target.value })}
              >
                <option value="">По умолчанию</option>
                {withCurrentOption(statuses, statusId, statusId).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            {openLines.length > 0 || openLineId ? (
              <label className="block sm:col-span-2">
                <span className={settingsLabelClass}>Открытая Линия (опционально)</span>
                <select
                  className={settingsInputClass}
                  value={openLineId}
                  onChange={(event) => onChange({ bitrix_openline_id: event.target.value })}
                >
                  <option value="">Не выбрана</option>
                  {withCurrentOption(openLines, openLineId, `Линия ${openLineId}`).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        ) : null}

        {!agentId ? (
          <p className="text-xs text-neutral-500"><span>Сначала сохраните голосового агента, чтобы проверить подключение.</span></p>
        ) : null}
      </div>
    </SettingsAccordionRow>
  );
}

function AnalyticsGoalsEditor({
  goals,
  onChangeGoal,
  onReset,
}: {
  goals: Record<VoiceAnalyticsGoalKey, string>;
  onChangeGoal: (key: VoiceAnalyticsGoalKey, value: string) => void;
  onReset: () => void;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  return (
    <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          Названия целей / событий
        </span>
        <button
          type="button"
          onClick={onReset}
          className="cursor-pointer text-xs font-medium text-neutral-500 transition-colors hover:text-neutral-900"
        >
          <span>Сбросить по умолчанию</span>
        </button>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {VOICE_GOAL_ITEMS.map((item) => {
          const value = goals[item.key] || DEFAULT_VOICE_ANALYTICS_GOALS[item.key];
          return (
            <div key={item.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-700">{item.label}</span>
                <button
                  type="button"
                  onClick={() => {
                    void copyText(value).then((ok) => {
                      if (!ok) return;
                      setCopiedKey(item.key);
                      window.setTimeout(() => setCopiedKey(null), 1400);
                    });
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900"
                >
                  {copiedKey === item.key ? (
                    <Check className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedKey === item.key ? "Скопировано" : "Копировать"}</span>
                </button>
              </div>
              <input
                className="h-9 w-full rounded-lg border border-neutral-200 bg-neutral-50/70 px-2.5 font-mono text-xs text-neutral-900 outline-none transition focus:border-neutral-400 focus:bg-white"
                value={goals[item.key]}
                placeholder={DEFAULT_VOICE_ANALYTICS_GOALS[item.key]}
                maxLength={64}
                spellCheck={false}
                onChange={(event) => onChangeGoal(item.key, event.target.value)}
              />
              <p className="text-[11px] leading-4 text-neutral-400">{item.hint}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function VoiceWebhookPanel({
  agentId,
  url,
  secret,
  events,
  onFieldsChange,
  onToggleEvent,
}: {
  agentId: string | null;
  url: string;
  secret: string;
  events: VoiceWebhookEvent[];
  onFieldsChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onToggleEvent: (event: VoiceWebhookEvent) => void;
}) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; status: number; message?: string; error?: string } | null>(null);

  function generateSecret() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    onFieldsChange({
      webhook_secret: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
    });
  }

  async function sendTest() {
    if (!agentId) {
      setResult({ ok: false, status: 0, error: "Сначала сохраните голосового агента, чтобы отправить тест." });
      return;
    }
    setPending(true);
    setResult(null);
    try {
      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/integrations/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({
          kind: "webhook",
          webhookUrl: url.trim(),
          webhookSecret: secret.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        status?: number;
        message?: string;
        error?: string;
      } | null;
      setResult({
        ok: Boolean(data?.ok) && response.ok,
        status: typeof data?.status === "number" ? data.status : response.status,
        message: data?.message,
        error: data?.error,
      });
    } catch (error) {
      setResult({
        ok: false,
        status: 0,
        error: error instanceof Error ? error.message : "Сеть недоступна",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
        <span>
          Автоматический POST-запрос с данными голосового звонка (контакт, AI-резюме, полный транскрипт, длительность и язык) для Make, n8n или собственной CRM.
        </span>
      </p>

      <label className="block">
        <span className={settingsLabelClass}>Webhook URL</span>
        <input
          className={settingsInputClass}
          value={url}
          onChange={(event) => onFieldsChange({ webhook_url: event.target.value.slice(0, 2000) })}
          placeholder="https://hook.eu2.make.com/..."
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      <div>
        <span className={settingsLabelClass}>Секретный ключ</span>
        <div className="flex items-center gap-2">
          <input
            className={settingsInputClass}
            value={secret}
            onChange={(event) => onFieldsChange({ webhook_secret: event.target.value.slice(0, 200) })}
            placeholder="Необязательно, для заголовка X-Strike-Signature"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" onClick={generateSecret} className={actionBtnClass}>
            <Sparkles className="h-3.5 w-3.5 text-neutral-500" />
            <span>Сгенерировать</span>
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-snug text-neutral-400">
          <span>
            Если ключ задан, STRIKE подписывает тело запроса HMAC-SHA256 и передаёт подпись в заголовке{" "}
            <code className="rounded bg-neutral-200/70 px-1 py-0.5 text-[11px] text-neutral-700">X-Strike-Signature</code>.
          </span>
        </p>
      </div>

      <div className="space-y-2 rounded-xl border border-neutral-200 bg-white p-3.5">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          События голосовой сессии
        </span>
        <div className="divide-y divide-neutral-100">
          {VOICE_WEBHOOK_EVENTS.map((eventKey) => {
            const meta = VOICE_WEBHOOK_EVENT_LABELS[eventKey];
            const enabled = events.includes(eventKey);
            return (
              <div key={eventKey} className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-neutral-800"><span>{meta.title}</span></p>
                  <p className="text-[11px] leading-4 text-neutral-500"><span>{meta.hint}</span></p>
                </div>
                <IconSwitch
                  checked={enabled}
                  label={meta.title}
                  accent="strike"
                  onChange={() => onToggleEvent(eventKey)}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!url.trim() || pending}
          className={actionBtnClass}
          onClick={() => void sendTest()}
        >
          {pending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" />
          ) : (
            <Send className="h-3.5 w-3.5 text-neutral-500" />
          )}
          <span>{pending ? "Отправляем..." : "Отправить тест"}</span>
        </button>

        {result?.ok ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{result.message || `${result.status} OK — Доставлено`}</span>
          </span>
        ) : result ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>
              {result.status ? `${result.status} — ` : ""}
              {result.error || "Ошибка доставки"}
            </span>
          </span>
        ) : null}
      </div>

      {!agentId ? (
        <p className="text-xs text-neutral-500"><span>Сначала сохраните голосового агента, чтобы отправить тест.</span></p>
      ) : null}
    </div>
  );
}

function CollapsibleGuide({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-neutral-200 bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-neutral-700 transition-colors hover:text-neutral-900"
      >
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
        <span>{label}</span>
      </button>
      {open ? <div className="border-t border-neutral-100 px-3 pb-3 pt-2.5">{children}</div> : null}
    </div>
  );
}

function TemplateField({
  value,
  onChange,
  onReset,
  summaryLabel = "Шаблон уведомления",
  maxLength = 2000,
}: {
  value: string;
  onChange: (value: string) => void;
  onReset: () => void;
  summaryLabel?: string;
  maxLength?: number;
}) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  function insert(token: string) {
    const area = field.current;
    if (!area) {
      onChange(`${value}${token}`.slice(0, maxLength));
      return;
    }
    const start = area.selectionStart ?? value.length;
    const end = area.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`.slice(0, maxLength);
    onChange(next);
    window.requestAnimationFrame(() => {
      area.focus();
      const cursor = start + token.length;
      area.setSelectionRange(cursor, cursor);
    });
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-neutral-700 transition-colors hover:text-neutral-900"
      >
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
        <span>{summaryLabel}</span>
      </button>
      {open ? (
        <div className="space-y-2 border-t border-neutral-100 px-3 pb-3 pt-2.5">
          <div className="flex flex-wrap gap-1">
            {VOICE_LEAD_TEMPLATE_VARS.map((token) => (
              <button
                key={token}
                type="button"
                className="cursor-pointer rounded-full border border-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                onClick={() => insert(token)}
              >
                <span>{token}</span>
              </button>
            ))}
          </div>
          <textarea
            ref={field}
            className="h-40 w-full resize-none rounded-lg border border-neutral-200 px-2.5 py-2 text-xs leading-5 text-neutral-800 outline-none transition focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
            value={value}
            onChange={(event) => onChange(event.target.value.slice(0, maxLength))}
          />
          <button
            type="button"
            className="cursor-pointer text-xs font-medium text-neutral-500 transition-colors hover:text-neutral-800"
            onClick={onReset}
          >
            <span>Сбросить по умолчанию</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ScriptCopy({ script, mode }: { script: string; mode: VoiceSheetsMode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-3 py-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
          {mode === "existing_table" ? "Google Apps Script · По заголовкам" : "Google Apps Script · Отдельный лист"}
        </span>
        <button
          type="button"
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
          onClick={() => {
            void copyText(script).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? "Скопировано" : "Скопировать скрипт"}</span>
        </button>
      </div>
      <pre className="max-h-48 overflow-auto px-3 py-2.5 text-[11px] leading-5 text-neutral-600">
        <code>{script}</code>
      </pre>
    </div>
  );
}

function TestButton({
  agentId,
  kind,
  payload,
  idle,
  done,
}: {
  agentId: string | null;
  kind: "telegram" | "sheets" | "email";
  payload: { agentName?: string; chatId?: string; webhookUrl?: string; recipients?: string; subject?: string; template?: string };
  idle: string;
  done: string;
}) {
  const [status, setStatus] = useState<"idle" | "busy" | "ok" | "error">("idle");
  const [error, setError] = useState("");

  async function send() {
    if (!agentId) {
      setStatus("error");
      setError("Сначала сохраните голосового агента, чтобы отправить тест.");
      return;
    }
    setStatus("busy");
    setError("");
    try {
      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/integrations/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ kind, ...payload }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (!response.ok) {
        setStatus("error");
        setError(body?.error || "Не удалось отправить.");
        return;
      }
      setStatus("ok");
    } catch {
      setStatus("error");
      setError("Не удалось отправить.");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 pt-0.5">
      <button
        type="button"
        disabled={status === "busy"}
        className={actionBtnClass}
        onClick={() => void send()}
      >
        {status === "busy" ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" />
        ) : (
          <Send className="h-3.5 w-3.5 text-neutral-500" />
        )}
        <span>{idle}</span>
      </button>
      {status === "ok" ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
          <span>{done}</span>
        </span>
      ) : null}
      {status === "error" ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </span>
      ) : null}
    </div>
  );
}

const GCAL_SLOT_OPTIONS = [15, 30, 45, 60, 90] as const;
const GCAL_BUFFER_OPTIONS = [0, 5, 10, 15, 30] as const;
const STRIPE_CURRENCIES = ["usd", "eur", "gbp", "gel"] as const;

function PaymentWebhookCopyBox({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  if (!url) return null;
  return (
    <div className="space-y-1.5">
      <span className={settingsLabelClass}>Webhook URL (для уведомлений об оплате)</span>
      <div className="flex items-center gap-2">
        <input
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className={`${settingsInputClass} font-mono text-[11px] text-neutral-600`}
        />
        <button
          type="button"
          className={actionBtnClass}
          onClick={() => {
            void copyText(url).then((ok) => {
              if (!ok) return;
              setCopied(true);
              toast.success("Webhook URL скопирован");
              window.setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-neutral-500" />}
          <span>{copied ? "Скопировано" : "Копировать"}</span>
        </button>
      </div>
    </div>
  );
}

function VoiceGoogleCalendarRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  calendarId,
  timezone,
  slotMinutes,
  bufferMinutes,
  onFieldsChange,
  onIntegrationsChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  calendarId: string;
  timezone: string;
  slotMinutes: number;
  bufferMinutes: number;
  onFieldsChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onIntegrationsChange: (patch: Partial<VoiceIntegrationsConfig>) => void;
  onDisconnected: () => void;
}) {
  const [pending, setPending] = useState<"test" | "save" | "off" | null>(null);
  const [calendars, setCalendars] = useState<Array<{ id: string; summary: string; primary: boolean }>>([]);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");

  async function testAndLoadCalendars() {
    if (!agentId) return;
    setPending("test");
    setError("");
    setStatusMessage("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/calendar`, {
        method: "GET",
        credentials: "same-origin",
        headers: authHeaders(false),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        calendars?: Array<{ id: string; summary: string; primary: boolean }>;
      } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось проверить Google Calendar.");
        return;
      }
      const list = data.calendars ?? [];
      setCalendars(list);
      const msg = list.length > 0 ? `Подключено: найдено календарей — ${list.length}` : "Подключение активно";
      setStatusMessage(msg);
      toast.success(msg);
    } catch {
      setError("Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function saveCalendarSettingsNow() {
    if (!agentId) return;
    setPending("save");
    setError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/calendar`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({
          calendarId: calendarId.trim() || "primary",
          timezone,
        }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось сохранить настройки календаря.");
        return;
      }
      setStatusMessage("Календарь и часовой пояс сохранены");
      toast.success("Настройки Google Calendar сохранены");
    } catch {
      setError("Не удалось сохранить настройки календаря.");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    setError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/calendar`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(false),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить Google Calendar.");
        return;
      }
      setCalendars([]);
      setStatusMessage("");
      onDisconnected();
      toast.success("Google Calendar отключён");
    } finally {
      setPending(null);
    }
  }

  const calendarOptions =
    calendars.length > 0
      ? calendars.some((c) => c.id === calendarId)
        ? calendars
        : [...calendars, { id: calendarId || "primary", summary: calendarId || "primary", primary: false }]
      : [{ id: calendarId || "primary", summary: calendarId === "primary" ? "Основной календарь (primary)" : calendarId, primary: true }];

  return (
    <SettingsAccordionRow
      icon={<GoogleCalendarIcon />}
      title="Google Calendar"
      description="Проверка свободных слотов и запись клиента на встречу прямо в голосовом диалоге"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            ИИ-ассистент голосом уточнит удобный день и контакты, проверит свободные окошки с учётом длительности и буфера, создаст событие в календаре и покажет карточку подтверждения на экране виджета.
          </span>
        </p>

        {connected ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={settingsLabelClass}>Календарь</span>
                <select
                  className={settingsInputClass}
                  value={calendarId || "primary"}
                  onChange={(event) => onFieldsChange({ gcal_calendar_id: event.target.value })}
                >
                  {calendarOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.summary}
                      {item.primary && item.id !== "primary" ? " (Основной)" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className={settingsLabelClass}>Часовой пояс</span>
                <select
                  className={settingsInputClass}
                  value={timezone || "UTC"}
                  onChange={(event) => onFieldsChange({ gcal_timezone: event.target.value })}
                >
                  {CALENDAR_TIMEZONES.map((tz) => (
                    <option key={tz.id} value={tz.id}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={settingsLabelClass}>Длительность слота</span>
                <select
                  className={settingsInputClass}
                  value={slotMinutes}
                  onChange={(event) => onIntegrationsChange({ gcal_slot_minutes: Number(event.target.value) })}
                >
                  {GCAL_SLOT_OPTIONS.map((mins) => (
                    <option key={mins} value={mins}>
                      {mins} мин
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className={settingsLabelClass}>Буфер между встречами</span>
                <select
                  className={settingsInputClass}
                  value={bufferMinutes}
                  onChange={(event) => onIntegrationsChange({ gcal_buffer_minutes: Number(event.target.value) })}
                >
                  {GCAL_BUFFER_OPTIONS.map((mins) => (
                    <option key={mins} value={mins}>
                      {mins === 0 ? "Без буфера" : `${mins} мин`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                className={actionBtnClass}
                disabled={!agentId || pending !== null}
                onClick={() => void saveCalendarSettingsNow()}
              >
                {pending === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" /> : null}
                <span>{pending === "save" ? "Сохраняем..." : "Сохранить календарь и пояс"}</span>
              </button>

              <button
                type="button"
                className={actionBtnClass}
                disabled={!agentId || pending !== null}
                onClick={() => void testAndLoadCalendars()}
              >
                {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" /> : null}
                <span>{pending === "test" ? "Проверяем..." : "Проверить подключение"}</span>
              </button>

              <button
                type="button"
                className={`${actionBtnClass} border-rose-200 text-rose-700 hover:bg-rose-50`}
                disabled={!agentId || pending !== null}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </div>
          </>
        ) : agentId ? (
          <div>
            <a
              href={`/api/agents/${encodeURIComponent(agentId)}/calendar/auth`}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-neutral-900 px-4 text-xs font-medium text-white transition-colors hover:bg-neutral-800"
            >
              <span>Подключить Google Calendar</span>
            </a>
          </div>
        ) : (
          <p className="text-xs text-neutral-500">
            <span>Сначала сохраните голосового агента, чтобы подключить Google Calendar через OAuth.</span>
          </p>
        )}

        {statusMessage ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{statusMessage}</span>
          </p>
        ) : null}
        {error ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        ) : null}
      </div>
    </SettingsAccordionRow>
  );
}

function VoiceYclientsRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  platform,
  companyId,
  partnerToken,
  userToken,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  platform: "yclients" | "altegio";
  companyId: string;
  partnerToken: string;
  userToken: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualTokenOpen, setManualTokenOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  const tokenOpen = manualTokenOpen && manualTokenOpen.connected === connected ? manualTokenOpen.open : !connected;

  async function checkConnection() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    setResult("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/yclients/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({
          platform,
          companyId: companyId.trim(),
          partnerToken: partnerToken.trim(),
          userToken: userToken.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        servicesCount?: number;
        staffCount?: number;
      } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к YCLIENTS.");
        return;
      }
      const message = `Подключено: услуг — ${data.servicesCount ?? 0}, мастеров — ${data.staffCount ?? 0}`;
      setResult(message);
      toast.success(message);
    } catch {
      setError("Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/yclients`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(false),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить YCLIENTS.");
        return;
      }
      setManualTokenOpen(null);
      setResult("");
      onDisconnected();
      toast.success("YCLIENTS / Altegio отключён");
    } finally {
      setPending(null);
    }
  }

  const canTest = Boolean(companyId.trim()) && (Boolean(partnerToken.trim()) || connected);

  return (
    <SettingsAccordionRow
      icon={<YclientsIcon />}
      title="YCLIENTS / Altegio"
      description="Проверка услуг, мастеров, свободных окошек и запись голосом в реальном времени"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            Голосовой агент в реальном времени подберёт услугу и мастера, предложит 2–3 свободных окошка на слух, оформит запись и выведет карточку подтверждения прямо в виджете.
          </span>
        </p>

        <div>
          <span className={settingsLabelClass}>Платформа</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onChange({ yclients_platform: "yclients" })}
              className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                platform === "yclients"
                  ? "border-neutral-900 bg-neutral-900 text-white"
                  : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
              }`}
            >
              <span>YCLIENTS</span>
            </button>
            <button
              type="button"
              onClick={() => onChange({ yclients_platform: "altegio" })}
              className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                platform === "altegio"
                  ? "border-neutral-900 bg-neutral-900 text-white"
                  : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
              }`}
            >
              <span>Altegio</span>
            </button>
          </div>
        </div>

        <label className="block">
          <span className={settingsLabelClass}>ID филиала (Company ID)</span>
          <input
            className={settingsInputClass}
            value={companyId}
            onChange={(event) => onChange({ yclients_company_id: event.target.value.slice(0, 32) })}
            placeholder="123456"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {tokenOpen ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={settingsLabelClass}>Partner Token</span>
              <input
                type="password"
                className={settingsInputClass}
                value={partnerToken}
                onChange={(event) => onChange({ yclients_partner_token: event.target.value })}
                placeholder={connected ? "Новый Partner Token" : "Partner Token"}
                autoComplete="new-password"
                spellCheck={false}
              />
            </label>
            <label className="block">
              <span className={settingsLabelClass}>User Token (опционально)</span>
              <input
                type="password"
                className={settingsInputClass}
                value={userToken}
                onChange={(event) => onChange({ yclients_user_token: event.target.value })}
                placeholder={connected ? "Новый User Token" : "User Token"}
                autoComplete="new-password"
                spellCheck={false}
              />
            </label>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || !canTest || pending !== null}
            onClick={() => void checkConnection()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить подключение"}</span>
          </button>

          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualTokenOpen({ connected, open: !tokenOpen })}
              >
                <span>{tokenOpen ? "Скрыть токены" : "Обновить токены"}</span>
              </button>
              <button
                type="button"
                className={`${actionBtnClass} border-rose-200 text-rose-700 hover:bg-rose-50`}
                disabled={pending !== null}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {result ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{result}</span>
          </p>
        ) : null}
        {error ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        ) : null}
        {!agentId ? (
          <p className="text-xs text-neutral-500"><span>Сначала сохраните агента, чтобы проверить подключение.</span></p>
        ) : null}
      </div>
    </SettingsAccordionRow>
  );
}

function VoiceStripeRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  webhookConnected,
  currency,
  secret,
  webhookSecret,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  webhookConnected: boolean;
  currency: string;
  secret: string;
  webhookSecret: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualTokenOpen, setManualTokenOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  const tokenOpen = manualTokenOpen && manualTokenOpen.connected === connected ? manualTokenOpen.open : !connected;
  const webhookUrl = agentId ? `https://www.strikeplatform.io/api/webhooks/payments/stripe/${agentId}` : "";

  async function check() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    setResult("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/payments/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ provider: "stripe", stripeSecretKey: secret.trim() }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к Stripe.");
        return;
      }
      setResult("Подключено: Stripe отвечает");
      toast.success("Stripe отвечает");
    } catch {
      setError("Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/payments`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ provider: "stripe" }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить Stripe.");
        return;
      }
      setManualTokenOpen(null);
      setResult("");
      onDisconnected();
      toast.success("Stripe отключён");
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsAccordionRow
      icon={<StripeIcon />}
      title="Stripe"
      description="Платёжная ссылка Checkout прямо из голосового диалога и подтверждение оплаты"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            Когда клиент подтвердит заказ голосом, агент создаст ссылку Stripe Checkout и сразу выведет кликабельную карточку оплаты на экране без зачитывания URL.
          </span>
        </p>

        <label className="block max-w-xs">
          <span className={settingsLabelClass}>Валюта по умолчанию</span>
          <select
            className={settingsInputClass}
            value={currency || "usd"}
            onChange={(event) => onChange({ stripe_currency: event.target.value })}
          >
            {STRIPE_CURRENCIES.map((item) => (
              <option key={item} value={item}>
                {item.toUpperCase()}
              </option>
            ))}
          </select>
        </label>

        {tokenOpen ? (
          <div className="space-y-3">
            <label className="block">
              <span className={settingsLabelClass}>Secret Key</span>
              <input
                type="password"
                className={settingsInputClass}
                value={secret}
                onChange={(event) => onChange({ stripe_secret_key: event.target.value })}
                placeholder={connected ? "Новый Secret Key" : "sk_live_... или sk_test_..."}
                autoComplete="new-password"
                spellCheck={false}
              />
            </label>
            <label className="block">
              <span className={settingsLabelClass}>
                Webhook Signing Secret {webhookConnected ? "(уже задан)" : ""}
              </span>
              <input
                type="password"
                className={settingsInputClass}
                value={webhookSecret}
                onChange={(event) => onChange({ stripe_webhook_secret: event.target.value })}
                placeholder={webhookConnected ? "Новый whsec_..." : "whsec_..."}
                autoComplete="new-password"
                spellCheck={false}
              />
            </label>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || pending !== null || (!secret.trim() && !connected)}
            onClick={() => void check()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить подключение"}</span>
          </button>

          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualTokenOpen({ connected, open: !tokenOpen })}
              >
                <span>{tokenOpen ? "Скрыть ключи" : "Обновить ключи"}</span>
              </button>
              <button
                type="button"
                className={`${actionBtnClass} border-rose-200 text-rose-700 hover:bg-rose-50`}
                disabled={pending !== null}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {result ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{result}</span>
          </p>
        ) : null}
        {error ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        ) : null}

        <PaymentWebhookCopyBox url={webhookUrl} />

        <CollapsibleGuide label="Как настроить за 2 минуты">
          <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
            <li><span>1. В Stripe откройте Developers → API keys и скопируйте Secret key (sk_live_... или sk_test_...).</span></li>
            <li><span>2. Перейдите в Developers → Webhooks → Add endpoint, вставьте Webhook URL выше и выберите событие checkout.session.completed.</span></li>
            <li><span>3. Скопируйте Signing secret (whsec_...) в поле Webhook Signing Secret и сохраните агента.</span></li>
          </ol>
        </CollapsibleGuide>
      </div>
    </SettingsAccordionRow>
  );
}

function VoiceYookassaRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  shopId,
  secret,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  shopId: string;
  secret: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualTokenOpen, setManualTokenOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  const tokenOpen = manualTokenOpen && manualTokenOpen.connected === connected ? manualTokenOpen.open : !connected;
  const webhookUrl = agentId ? `https://www.strikeplatform.io/api/webhooks/payments/yookassa/${agentId}` : "";

  async function check() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    setResult("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/payments/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({
          provider: "yookassa",
          yookassaShopId: shopId.trim(),
          yookassaSecretKey: secret.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; accountId?: string } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к ЮKassa.");
        return;
      }
      const message = data.accountId ? `Подключено: магазин ${data.accountId}` : "Подключено: ЮKassa отвечает";
      setResult(message);
      toast.success(message);
    } catch {
      setError("Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/payments`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ provider: "yookassa" }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить ЮKassa.");
        return;
      }
      setManualTokenOpen(null);
      setResult("");
      onDisconnected();
      toast.success("ЮKassa отключена");
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsAccordionRow
      icon={<YookassaIcon />}
      title="ЮKassa"
      description="Ссылка на оплату в рублях и отслеживание подтверждения платежа"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            После согласования оплаты голосовой агент выставит счёт ЮKassa, выведет кнопку оплаты на экран клиента и зафиксирует статус в CRM / вебхуке после оплаты.
          </span>
        </p>

        <label className="block">
          <span className={settingsLabelClass}>Shop ID</span>
          <input
            className={settingsInputClass}
            value={shopId}
            onChange={(event) => onChange({ yookassa_shop_id: event.target.value.slice(0, 32) })}
            placeholder="123456"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {tokenOpen ? (
          <label className="block">
            <span className={settingsLabelClass}>Секретный ключ</span>
            <input
              type="password"
              className={settingsInputClass}
              value={secret}
              onChange={(event) => onChange({ yookassa_secret_key: event.target.value })}
              placeholder={connected ? "Новый секретный ключ" : "live_... или test_..."}
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || !shopId.trim() || pending !== null || (!secret.trim() && !connected)}
            onClick={() => void check()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить подключение"}</span>
          </button>

          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualTokenOpen({ connected, open: !tokenOpen })}
              >
                <span>{tokenOpen ? "Скрыть ключ" : "Обновить ключ"}</span>
              </button>
              <button
                type="button"
                className={`${actionBtnClass} border-rose-200 text-rose-700 hover:bg-rose-50`}
                disabled={pending !== null}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {result ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{result}</span>
          </p>
        ) : null}
        {error ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        ) : null}

        <PaymentWebhookCopyBox url={webhookUrl} />

        <CollapsibleGuide label="Как настроить за 2 минуты">
          <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
            <li><span>1. В личном кабинете ЮKassa откройте Интеграция → Ключи API и скопируйте shopId и Секретный ключ.</span></li>
            <li><span>2. В разделе Интеграция → HTTP-уведомления вставьте Webhook URL выше и выберите событие payment.succeeded.</span></li>
            <li><span>3. Сохраните изменения агента кнопкой внизу окна.</span></li>
          </ol>
        </CollapsibleGuide>
      </div>
    </SettingsAccordionRow>
  );
}

function VoiceProdamusRow({
  agentId,
  open,
  onToggleOpen,
  connected,
  shopUrl,
  secret,
  onChange,
  onDisconnected,
}: {
  agentId: string | null;
  open: boolean;
  onToggleOpen: () => void;
  connected: boolean;
  shopUrl: string;
  secret: string;
  onChange: (patch: Partial<VoiceIntegrationFields>) => void;
  onDisconnected: () => void;
}) {
  const [manualTokenOpen, setManualTokenOpen] = useState<{ connected: boolean; open: boolean } | null>(null);
  const [pending, setPending] = useState<"test" | "off" | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  const tokenOpen = manualTokenOpen && manualTokenOpen.connected === connected ? manualTokenOpen.open : !connected;
  const webhookUrl = agentId ? `https://www.strikeplatform.io/api/webhooks/payments/prodamus/${agentId}` : "";

  async function check() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента.");
      return;
    }
    setPending("test");
    setError("");
    setResult("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/payments/test`, {
        method: "POST",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({
          provider: "prodamus",
          prodamusShopUrl: shopUrl.trim(),
          prodamusSecretKey: secret.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error || "Не удалось подключиться к Продамус.");
        return;
      }
      setResult("Подключено: ссылка payform формируется");
      toast.success("Продамус отвечает");
    } catch {
      setError("Сеть недоступна");
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setPending("off");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}/payments`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: authHeaders(true),
        body: JSON.stringify({ provider: "prodamus" }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        toast.error(data?.error || "Не удалось отключить Продамус.");
        return;
      }
      setManualTokenOpen(null);
      setResult("");
      onDisconnected();
      toast.success("Продамус отключён");
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsAccordionRow
      icon={<ProdamusIcon />}
      title="Продамус (Prodamus)"
      description="Короткая ссылка payform в рублях и проверка оплаты по подписи Sign"
      open={open}
      onToggleOpen={onToggleOpen}
      badge={<SettingsStatusPill label={connected ? "Подключено" : "Не подключено"} active={connected} />}
    >
      <div className="space-y-3.5">
        <p className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-600">
          <span>
            Голосовой ассистент сформирует короткую ссылку payform Продамус, откроет её кнопкой на экране клиента и получит уведомление об оплате по подписи Sign.
          </span>
        </p>

        <label className="block">
          <span className={settingsLabelClass}>URL платёжной страницы</span>
          <input
            className={settingsInputClass}
            value={shopUrl}
            onChange={(event) => onChange({ prodamus_shop_url: event.target.value.slice(0, 400) })}
            placeholder="https://myshop.payform.ru"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {tokenOpen ? (
          <label className="block">
            <span className={settingsLabelClass}>Секретный ключ</span>
            <input
              type="password"
              className={settingsInputClass}
              value={secret}
              onChange={(event) => onChange({ prodamus_secret_key: event.target.value })}
              placeholder={connected ? "Новый секретный ключ" : "Секретный ключ Продамус"}
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={actionBtnClass}
            disabled={!agentId || !shopUrl.trim() || pending !== null || (!secret.trim() && !connected)}
            onClick={() => void check()}
          >
            {pending === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" /> : null}
            <span>{pending === "test" ? "Проверяем..." : "Проверить подключение"}</span>
          </button>

          {connected ? (
            <>
              <button
                type="button"
                className={actionBtnClass}
                disabled={pending !== null}
                onClick={() => setManualTokenOpen({ connected, open: !tokenOpen })}
              >
                <span>{tokenOpen ? "Скрыть ключ" : "Обновить ключ"}</span>
              </button>
              <button
                type="button"
                className={`${actionBtnClass} border-rose-200 text-rose-700 hover:bg-rose-50`}
                disabled={pending !== null}
                onClick={() => void disconnect()}
              >
                <span>{pending === "off" ? "Отключаем..." : "Отключить"}</span>
              </button>
            </>
          ) : null}
        </div>

        {result ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{result}</span>
          </p>
        ) : null}
        {error ? (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        ) : null}

        <PaymentWebhookCopyBox url={webhookUrl} />

        <CollapsibleGuide label="Как настроить за 2 минуты">
          <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
            <li><span>1. В настройках Продамус скопируйте URL вашей страницы (https://....payform.ru) и Секретный ключ.</span></li>
            <li><span>2. В поле «URL для уведомлений» вставьте Webhook URL выше.</span></li>
            <li><span>3. Сохраните голосового агента.</span></li>
          </ol>
        </CollapsibleGuide>
      </div>
    </SettingsAccordionRow>
  );
}
