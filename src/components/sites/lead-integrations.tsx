"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
} from "lucide-react";

import {
  SettingsAccordionRow,
  SettingsIcon,
  SettingsStatusPill,
  settingsInputClass,
  settingsLabelClass,
} from "@/components/sites/settings-accordion";
import { DEFAULT_TELEGRAM_TEMPLATE } from "@/lib/sites/contact-channels";
import {
  DEFAULT_EMAIL_SUBJECT,
  DEFAULT_EMAIL_TEMPLATE,
  MAX_EMAIL_RECIPIENTS,
  parseEmailRecipients,
} from "@/lib/sites/email-lead";
import { copyText } from "@/lib/sites/public-url";
import {
  DEFAULT_EXISTING_SHEET_NAME,
  DEFAULT_NEW_SHEET_NAME,
  buildSheetsAppsScript,
  normalizeGoogleSheetsMode,
  type GoogleSheetsMode,
} from "@/lib/sites/sheets-apps-script";
import type { QuizIntegrations } from "@/lib/sites/quiz-schema";

export function LeadIntegrations({
  siteId,
  integrations,
  onChange,
}: {
  siteId: string;
  integrations: QuizIntegrations | undefined;
  onChange: (next: QuizIntegrations | undefined) => void;
}) {
  const [openTelegram, setOpenTelegram] = useState(false);
  const [openSheets, setOpenSheets] = useState(false);
  const [openEmail, setOpenEmail] = useState(false);

  const telegram = integrations?.telegram ?? { enabled: false, chatId: "", template: "" };
  const sheets = integrations?.googleSheets ?? { enabled: false, webhookUrl: "" };
  const email = integrations?.email ?? { enabled: false, recipients: "" };
  const emailParsed = parseEmailRecipients(email.recipients);
  const sheetMode = normalizeGoogleSheetsMode(sheets.mode);
  const defaultSheetForMode = sheetMode === "existing_sheet" ? DEFAULT_EXISTING_SHEET_NAME : DEFAULT_NEW_SHEET_NAME;
  const sheetNameValue = sheets.sheetName ?? defaultSheetForMode;
  const appsScript = buildSheetsAppsScript({ mode: sheetMode, sheetName: sheetNameValue });

  function patch(next: Partial<QuizIntegrations>) {
    const merged: QuizIntegrations = { telegram, googleSheets: sheets, ...integrations, ...next };
    const telegramOff = !merged.telegram?.enabled && !merged.telegram?.chatId.trim() && !merged.telegram?.template?.trim();
    const sheetsOff =
      !merged.googleSheets?.enabled &&
      !merged.googleSheets?.webhookUrl.trim() &&
      !merged.googleSheets?.mode &&
      !merged.googleSheets?.sheetName?.trim();
    const emailOff =
      !merged.email?.enabled &&
      !merged.email?.recipients.trim() &&
      !merged.email?.subject?.trim() &&
      !merged.email?.template?.trim();
    const waOff = !merged.whatsapp_auto_followup;
    if (telegramOff && sheetsOff && emailOff && waOff) {
      onChange(undefined);
      return;
    }
    if (emailOff) {
      const { email: _omitted, ...withoutEmail } = merged;
      void _omitted;
      onChange(withoutEmail);
      return;
    }
    onChange(merged);
  }

  function selectSheetMode(nextMode: GoogleSheetsMode) {
    const currentName = (sheets.sheetName ?? "").trim();
    const isDefault =
      !currentName || currentName === DEFAULT_NEW_SHEET_NAME || currentName === DEFAULT_EXISTING_SHEET_NAME;
    const nextName = isDefault
      ? nextMode === "existing_sheet"
        ? DEFAULT_EXISTING_SHEET_NAME
        : DEFAULT_NEW_SHEET_NAME
      : sheets.sheetName;
    patch({
      googleSheets: {
        ...sheets,
        mode: nextMode,
        sheetName: nextName,
      },
    });
  }

  const emailStatusLabel = email.enabled
    ? emailParsed.valid.length > 0
      ? `Включено (${emailParsed.valid.length})`
      : "Включено"
    : "Выключено";

  return (
    <>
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
        badge={<SettingsStatusPill label={telegram.enabled ? "Включено" : "Выключено"} active={telegram.enabled} />}
        switchControl={{
          checked: telegram.enabled,
          label: "Уведомления в Telegram",
          onChange: (enabled) => {
            patch({ telegram: { ...telegram, enabled } });
            if (enabled && !telegram.chatId.trim()) setOpenTelegram(true);
          },
        }}
      >
        <div className="space-y-3.5">
          <ol className="space-y-1.5 text-xs leading-5 text-neutral-500">
            <li>
              <span>
                1. Создайте группу в Telegram и добавьте в неё бота <b className="font-medium text-neutral-800">@StrikeNotifyBot</b>. Сделайте его администратором или разрешите отправку сообщений.
              </span>
            </li>
            <li>
              <span>
                2. Узнайте ID группы: перешлите любое сообщение из этой группы боту <b className="font-medium text-neutral-800">@getmyid_bot</b> и скопируйте число вместе с минусом, например -1001234567890.
              </span>
            </li>
          </ol>
          <label className="block">
            <span className={settingsLabelClass}>Chat ID группы</span>
            <input
              className={settingsInputClass}
              value={telegram.chatId}
              placeholder="-1001234567890"
              onChange={(event) => patch({ telegram: { ...telegram, chatId: event.target.value } })}
            />
          </label>
          <TemplateField
            value={telegram.template || DEFAULT_TELEGRAM_TEMPLATE}
            onChange={(template) =>
              patch({ telegram: { ...telegram, template: template === DEFAULT_TELEGRAM_TEMPLATE ? "" : template } })
            }
            onReset={() => patch({ telegram: { ...telegram, template: "" } })}
          />
          <TestButton
            siteId={siteId}
            kind="telegram"
            payload={{ chatId: telegram.chatId, template: telegram.template || DEFAULT_TELEGRAM_TEMPLATE }}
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
        badge={<SettingsStatusPill label={sheets.enabled ? "Включено" : "Выключено"} active={sheets.enabled} />}
        switchControl={{
          checked: sheets.enabled,
          label: "Выгрузка в Google Таблицы",
          onChange: (enabled) => {
            patch({ googleSheets: { ...sheets, enabled } });
            if (enabled && !sheets.webhookUrl.trim()) setOpenSheets(true);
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
                { id: "existing_sheet", label: "Действующая таблица (по заголовкам)" },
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
              {sheetMode === "existing_sheet" ? "Название существующего листа" : "Название листа"}
            </span>
            <input
              className={settingsInputClass}
              value={sheetNameValue}
              placeholder={defaultSheetForMode}
              onChange={(event) =>
                patch({
                  googleSheets: {
                    ...sheets,
                    mode: sheetMode,
                    sheetName: event.target.value.slice(0, 100),
                  },
                })
              }
            />
            <p className="mt-1.5 text-xs leading-snug text-neutral-400">
              <span>
                {sheetMode === "existing_sheet"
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
              value={sheets.webhookUrl}
              placeholder="https://script.google.com/macros/s/.../exec"
              onChange={(event) => patch({ googleSheets: { ...sheets, webhookUrl: event.target.value } })}
            />
          </label>
          <TestButton
            siteId={siteId}
            kind="sheets"
            payload={{ webhookUrl: sheets.webhookUrl }}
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
        badge={<SettingsStatusPill label={emailStatusLabel} active={email.enabled} />}
        switchControl={{
          checked: email.enabled,
          label: "Уведомления на Email",
          onChange: (enabled) => {
            patch({ email: { ...email, enabled } });
            if (enabled && !email.recipients.trim()) setOpenEmail(true);
          },
        }}
      >
        <div className="space-y-3.5">
          <label className="block">
            <span className={settingsLabelClass}>Почта получателей</span>
            <input
              className={settingsInputClass}
              value={email.recipients}
              placeholder="sales@company.com, manager@company.com"
              onChange={(event) => patch({ email: { ...email, recipients: event.target.value.slice(0, 1000) } })}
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
              value={email.subject ?? DEFAULT_EMAIL_SUBJECT}
              placeholder={DEFAULT_EMAIL_SUBJECT}
              onChange={(event) => patch({ email: { ...email, subject: event.target.value.slice(0, 200) } })}
            />
          </label>

          <TemplateField
            summaryLabel="Шаблон письма"
            maxLength={4000}
            value={email.template ?? DEFAULT_EMAIL_TEMPLATE}
            onChange={(template) =>
              patch({
                email: {
                  ...email,
                  template: template === DEFAULT_EMAIL_TEMPLATE ? undefined : template,
                },
              })
            }
            onReset={() => patch({ email: { ...email, template: undefined } })}
          />

          <TestButton
            siteId={siteId}
            kind="email"
            payload={{
              recipients: email.recipients,
              subject: email.subject ?? DEFAULT_EMAIL_SUBJECT,
              template: email.template ?? DEFAULT_EMAIL_TEMPLATE,
            }}
            idle="Отправить тестовое письмо"
            done="Тестовое письмо отправлено"
          />
        </div>
      </SettingsAccordionRow>
    </>
  );
}

const TEMPLATE_VARS = ["{site}", "{name}", "{phone}", "{email}", "{messenger}", "{answers}", "{bonus}", "{crm_url}"];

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
      onChange(`${value}${token}`);
      return;
    }
    const start = area.selectionStart ?? value.length;
    const end = area.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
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
            {TEMPLATE_VARS.map((token) => (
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

function ScriptCopy({ script, mode }: { script: string; mode: GoogleSheetsMode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-3 py-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
          {mode === "existing_sheet" ? "Google Apps Script · По заголовкам" : "Google Apps Script · Отдельный лист"}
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
      <pre className="max-h-48 overflow-auto px-3 py-2.5 text-[11px] leading-5 text-neutral-600"><code>{script}</code></pre>
    </div>
  );
}

function TestButton({
  siteId,
  kind,
  payload,
  idle,
  done,
}: {
  siteId: string;
  kind: "telegram" | "sheets" | "email";
  payload: { chatId?: string; webhookUrl?: string; recipients?: string; subject?: string; template?: string };
  idle: string;
  done: string;
}) {
  const [status, setStatus] = useState<"idle" | "busy" | "ok" | "error">("idle");
  const [error, setError] = useState("");

  async function send() {
    setStatus("busy");
    setError("");
    try {
      const response = await fetch("/api/sites/integrations/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId, kind, ...payload }),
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
