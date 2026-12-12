"use client";

import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Database,
  FileSpreadsheet,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import {
  SettingsAccordionRow,
  SettingsIcon,
  SettingsSection,
  SettingsStatusPill,
  settingsInputClass,
  settingsLabelClass,
} from "@/components/sites/settings-accordion";
import { activeAccountHeader } from "@/lib/active-account";
import { copyText } from "@/lib/sites/public-url";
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

const DURATION_PRESETS = [
  { seconds: 60, label: "1 мин" },
  { seconds: 180, label: "3 мин" },
  { seconds: 300, label: "5 мин" },
  { seconds: 600, label: "10 мин" },
  { seconds: 900, label: "15 мин" },
] as const;

export function VoiceLimitsTab({
  agentId,
  agentName,
  config,
  telegramChatId,
  notifyEmailEnabled,
  notifyEmailAddress,
  onConfigChange,
  onNotifyChange,
}: {
  agentId: string | null;
  agentName: string;
  config: VoiceAgentConfig;
  telegramChatId: string;
  notifyEmailEnabled: boolean;
  notifyEmailAddress: string;
  onConfigChange: (patch: Partial<VoiceAgentConfig>) => void;
  onNotifyChange: (patch: {
    telegram_chat_id?: string;
    notify_email_enabled?: boolean;
    notify_email_address?: string;
  }) => void;
}) {
  const [openCrm, setOpenCrm] = useState(false);
  const [openTelegram, setOpenTelegram] = useState(false);
  const [openSheets, setOpenSheets] = useState(false);
  const [openEmail, setOpenEmail] = useState(false);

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

  return (
    <div className="studio-ink grid gap-5">
      {/* Лимиты длительности */}
      <section className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="flex items-start gap-3">
          <SettingsIcon tone="bg-rose-50 text-[#cf0234]">
            <Clock className="h-4 w-4" aria-hidden />
          </SettingsIcon>
          <div className="min-w-0 flex-1">
            <h3 className="font-sans text-[15px] font-semibold tracking-normal text-neutral-900">
              Лимиты длительности
            </h3>
            <p className="mt-0.5 text-xs leading-5 text-neutral-500">
              Защита от чрезмерно длинных диалогов и превышения суточного бюджета минут.
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <span className={settingsLabelClass}>Максимальная длительность одной сессии</span>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((preset) => {
                const active = config.max_session_seconds === preset.seconds;
                return (
                  <button
                    key={preset.seconds}
                    type="button"
                    onClick={() => onConfigChange({ max_session_seconds: preset.seconds })}
                    className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "border-neutral-900 bg-neutral-900 text-white shadow-2xs"
                        : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className="block">
              <span className={settingsLabelClass}>Точное значение (30–1800 сек)</span>
              <input
                type="number"
                min={30}
                max={1800}
                step={15}
                value={config.max_session_seconds}
                onChange={(event) =>
                  onConfigChange({
                    max_session_seconds: Math.min(1800, Math.max(30, Math.round(Number(event.target.value) || 300))),
                  })
                }
                className={settingsInputClass}
              />
            </label>

            <label className="block">
              <span className={settingsLabelClass}>Дневной лимит минут (UTC)</span>
              <input
                type="number"
                min={0}
                max={100000}
                step={5}
                value={config.daily_minutes_limit}
                onChange={(event) =>
                  onConfigChange({
                    daily_minutes_limit: Math.min(100000, Math.max(0, Math.round(Number(event.target.value) || 0))),
                  })
                }
                className={settingsInputClass}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                Укажите 0, чтобы отключить суточный лимит.
              </p>
            </label>
          </div>
        </div>
      </section>

      {/* Единый блок ЗАЯВКИ И ИНТЕГРАЦИИ в стиле модуля «Сайты» */}
      <SettingsSection title="Заявки и интеграции">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-amber-50 text-amber-600">
              <Database className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="CRM"
          description="Сохранение заявок голосового агента в CRM с контактами и транскриптом"
          open={openCrm}
          onToggleOpen={() => setOpenCrm((value) => !value)}
          badge={<SettingsStatusPill label={config.crm_leads_enabled ? "Включено" : "Выключено"} active={config.crm_leads_enabled} />}
          switchControl={{
            checked: config.crm_leads_enabled,
            label: "Сохранять лиды в CRM",
            onChange: (crm_leads_enabled) => onConfigChange({ crm_leads_enabled }),
          }}
        >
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
      const headers = new Headers({ "Content-Type": "application/json" });
      const accountId = activeAccountHeader();
      if (accountId) headers.set("x-account-id", accountId);

      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/integrations/test`, {
        method: "POST",
        credentials: "same-origin",
        headers,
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
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3.5 text-xs font-medium text-neutral-800 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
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
