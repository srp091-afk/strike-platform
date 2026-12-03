"use client";

import { AlertTriangle, Check, Copy, Info, Loader2, RefreshCw, TableProperties } from "lucide-react";
import { useState, useTransition } from "react";
import useSWR from "swr";

import { saveCampaignGoogleSheets } from "@/app/leads/actions";
import { cardClass, fieldClass } from "@/components/outreach/outreach-ui";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { toast } from "@/components/ui/toaster";
import {
  GOOGLE_SHEETS_DATE_FORMATS,
  type GoogleSheetsDateFormat,
  type GoogleSheetsSyncConfig,
} from "@/lib/outreach-types";
import { jsonFetcher } from "@/lib/swr";

type SheetsMeta = {
  configured: boolean;
  serviceAccountEmail: string | null;
};

type SheetHeader = {
  column: string;
  label: string;
};

type InspectResponse = {
  spreadsheetId: string;
  title: string;
  sheets: string[];
  selectedSheet: string;
  headers: SheetHeader[];
  error?: string;
};

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
      {children}
    </span>
  );
}

function guessHeader(headers: SheetHeader[], pattern: RegExp): string | null {
  return headers.find((header) => pattern.test(header.label))?.column ?? null;
}

function buildColumnOptions(
  headers: SheetHeader[],
  current: string | null | undefined,
  includeEmpty: boolean,
): Array<{ value: string; label: string }> {
  const options: Array<{ value: string; label: string }> = includeEmpty
    ? [{ value: "", label: "— не выбрано —" }]
    : [{ value: "", label: "— выберите колонку —" }];
  const seen = new Set<string>([""]);
  for (const header of headers) {
    if (!seen.has(header.column)) {
      seen.add(header.column);
      options.push({ value: header.column, label: header.label });
    }
  }
  const normalized = current?.trim().toUpperCase() ?? "";
  if (normalized && !seen.has(normalized)) {
    options.push({ value: normalized, label: `${normalized} — Колонка ${normalized}` });
  }
  return options;
}

function formatSyncTime(value: string | null | undefined): string {
  if (!value) return "";
  return new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function OutreachSheetsSection({
  campaignId,
  value,
  onChange,
  suggestedSenderLabel,
  onSaved,
}: {
  campaignId: string;
  value: GoogleSheetsSyncConfig;
  onChange: (next: GoogleSheetsSyncConfig) => void;
  suggestedSenderLabel: string | null;
  onSaved: () => void;
}) {
  const { data: meta } = useSWR<SheetsMeta>("/api/integrations/google-sheets/meta", jsonFetcher, {
    revalidateOnFocus: false,
  });

  const [sheets, setSheets] = useState<string[]>(() => (value.sheet_name ? [value.sheet_name] : []));
  const [headers, setHeaders] = useState<SheetHeader[]>([]);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savingSheets, startSavingSheets] = useTransition();

  async function copyEmail() {
    if (!meta?.serviceAccountEmail) return;
    try {
      await navigator.clipboard.writeText(meta.serviceAccountEmail);
      setCopied(true);
      toast.success("Email сервисного аккаунта скопирован");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Не удалось скопировать адрес");
    }
  }

  async function inspectSpreadsheet(sheetOverride?: string) {
    const url = value.spreadsheet_url.trim() || value.spreadsheet_id.trim();
    if (!url) {
      setInspectError("Сначала вставьте ссылку на Google Таблицу.");
      return;
    }
    setInspecting(true);
    setInspectError(null);
    try {
      const response = await fetch("/api/integrations/google-sheets/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          spreadsheetUrl: url,
          sheetName: sheetOverride ?? (value.sheet_name || undefined),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as InspectResponse;
      if (!response.ok) {
        setInspectError(payload.error ?? "Не удалось загрузить Google Таблицу.");
        return;
      }

      setSheets(payload.sheets ?? []);
      setHeaders(payload.headers ?? []);

      const loadedHeaders = payload.headers ?? [];
      const changedSheet = Boolean(sheetOverride && sheetOverride !== value.sheet_name);
      const nextColumns = {
        phone:
          (!changedSheet && value.columns.phone) ||
          guessHeader(loadedHeaders, /телеф|phone|whats|номер|моб/i) ||
          "",
        date:
          (!changedSheet ? value.columns.date : null) ??
          guessHeader(loadedHeaders, /дата|date|касан/i),
        status:
          (!changedSheet ? value.columns.status : null) ??
          guessHeader(loadedHeaders, /статус|status|этап/i),
        sender:
          (!changedSheet ? value.columns.sender : null) ??
          guessHeader(loadedHeaders, /отправит|sender|аккаунт|номер\s*отправ/i),
        comment:
          (!changedSheet ? value.columns.comment : null) ??
          guessHeader(loadedHeaders, /коммент|comment|примеч|ошиб/i),
      };

      onChange({
        ...value,
        spreadsheet_id: payload.spreadsheetId,
        spreadsheet_title: payload.title,
        sheet_name: payload.selectedSheet,
        columns: nextColumns,
        values: {
          ...value.values,
          sender_label: value.values.sender_label || suggestedSenderLabel || "",
        },
        last_sync_error: null,
      });
      toast.success(`Таблица «${payload.title}» загружена`);
    } catch {
      setInspectError("Не удалось связаться с сервером при проверке таблицы.");
    } finally {
      setInspecting(false);
    }
  }

  function handleSaveOnlySheets() {
    startSavingSheets(async () => {
      const result = await saveCampaignGoogleSheets(campaignId, value);
      if (result.ok) {
        toast.success(result.message ?? "Настройки Google Таблицы сохранены");
        onSaved();
      } else {
        toast.error(result.error);
      }
    });
  }

  const sheetOptions =
    sheets.length > 0
      ? sheets.map((title) => ({ value: title, label: title }))
      : value.sheet_name
        ? [{ value: value.sheet_name, label: value.sheet_name }]
        : [{ value: "", label: "— сначала загрузите листы —" }];

  const selectClass =
    "border-neutral-200 bg-[#ffffff] px-3.5 py-2.5 text-neutral-900 hover:border-neutral-300 focus:border-strike";

  return (
    <section className={cardClass}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-sans text-[16px] font-semibold tracking-[-0.01em] leading-snug text-neutral-900">
            <span className="tabular-nums text-strike">6.</span>
            <span>Синхронизация с Google Таблицей</span>
          </h2>
          <p className="mt-1 text-sm leading-6 text-neutral-500">
            Автоматически отмечайте дату касания, статус, отправителя и ошибки прямо в вашей Google Таблице.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={value.enabled}
          aria-label="Включить синхронизацию с Google Таблицей"
          onClick={() => onChange({ ...value, enabled: !value.enabled })}
          className="inline-flex shrink-0 items-center gap-2.5 self-start rounded-xl border border-neutral-200 bg-neutral-50/80 px-3 py-2 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-100/70"
        >
          <span
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              value.enabled ? "bg-strike" : "bg-neutral-300"
            }`}
          >
            <span
              className={`inline-block size-3.5 rounded-full bg-[#ffffff] shadow-xs transition-transform ${
                value.enabled ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </span>
          <span className={value.enabled ? "font-semibold text-neutral-900" : "text-neutral-500"}>
            {value.enabled ? "Включена" : "Выключена"}
          </span>
        </button>
      </div>

      {meta && !meta.configured ? (
        <div className="mt-4 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <p>
            Интеграция ожидает настройки сервисного аккаунта администратором (ENV-переменные{" "}
            <code className="rounded bg-amber-100/80 px-1.5 py-0.5 text-xs">GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL</code> и{" "}
            <code className="rounded bg-amber-100/80 px-1.5 py-0.5 text-xs">GOOGLE_SHEETS_PRIVATE_KEY</code>). После
            добавления ключей вы сможете подключать любые таблицы.
          </p>
        </div>
      ) : null}

      {value.enabled ? (
        <div className="mt-5 grid gap-5">
          {meta?.serviceAccountEmail ? (
            <div className="flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50/80 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-2.5 text-xs leading-5 text-sky-900">
                <Info className="mt-0.5 size-4 shrink-0 text-sky-600" />
                <div className="min-w-0">
                  <p>Выдайте права «Редактор» в Google Таблице на этот адрес, затем вставьте ссылку ниже:</p>
                  <p className="mt-1 truncate font-mono text-[12px] font-semibold text-sky-950">
                    {meta.serviceAccountEmail}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyEmail()}
                className="h-8 shrink-0 rounded-lg border-sky-200 bg-[#ffffff] px-3 font-sans text-xs font-medium tracking-normal text-sky-900 hover:border-sky-300 hover:bg-sky-50"
              >
                {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                {copied ? "Скопировано" : "Скопировать"}
              </Button>
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
            <div>
              <FieldLabel>Ссылка на Google Таблицу *</FieldLabel>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  className={fieldClass}
                  type="url"
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  value={value.spreadsheet_url}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      spreadsheet_url: event.target.value,
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={inspecting || !value.spreadsheet_url.trim()}
                  onClick={() => void inspectSpreadsheet()}
                  className="h-[42px] shrink-0 rounded-xl border-neutral-200 bg-[#ffffff] px-4 font-sans text-[13px] font-medium tracking-normal text-neutral-800 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                >
                  {inspecting ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  {inspecting ? "Загружаем..." : "Загрузить листы"}
                </Button>
              </div>
              {value.spreadsheet_title ? (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-neutral-500">
                  <TableProperties className="size-3.5 text-neutral-400" />
                  <span>
                    Таблица: <span className="font-medium text-neutral-700">{value.spreadsheet_title}</span>
                  </span>
                </p>
              ) : null}
            </div>

            <div>
              <FieldLabel>Лист таблицы *</FieldLabel>
              <SelectField
                value={value.sheet_name}
                options={sheetOptions}
                disabled={inspecting || (sheets.length === 0 && !value.sheet_name)}
                className={selectClass}
                onChange={(nextSheet) => {
                  if (!nextSheet || nextSheet === value.sheet_name) return;
                  onChange({ ...value, sheet_name: nextSheet });
                  void inspectSpreadsheet(nextSheet);
                }}
              />
            </div>
          </div>

          {inspectError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              {inspectError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/60 p-4 md:grid-cols-2">
            <div>
              <FieldLabel>Колонка с телефоном (ключ поиска) *</FieldLabel>
              <SelectField
                value={value.columns.phone}
                options={buildColumnOptions(headers, value.columns.phone, false)}
                className={selectClass}
                onChange={(col) =>
                  onChange({ ...value, columns: { ...value.columns, phone: col } })
                }
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel>Колонка «Дата касания»</FieldLabel>
                <SelectField
                  value={value.columns.date ?? ""}
                  options={buildColumnOptions(headers, value.columns.date, true)}
                  className={selectClass}
                  onChange={(col) =>
                    onChange({ ...value, columns: { ...value.columns, date: col || null } })
                  }
                />
              </div>
              <div>
                <FieldLabel>Формат даты</FieldLabel>
                <SelectField
                  value={value.values.date_format}
                  options={GOOGLE_SHEETS_DATE_FORMATS.map((item) => ({ value: item.value, label: item.label }))}
                  className={selectClass}
                  onChange={(fmt) =>
                    onChange({
                      ...value,
                      values: {
                        ...value.values,
                        date_format: fmt as GoogleSheetsDateFormat,
                      },
                    })
                  }
                />
              </div>
            </div>

            <div className="grid gap-3 rounded-xl border border-neutral-200/70 bg-[#ffffff] p-3.5">
              <div>
                <FieldLabel>Колонка «Статус»</FieldLabel>
                <SelectField
                  value={value.columns.status ?? ""}
                  options={buildColumnOptions(headers, value.columns.status, true)}
                  className={selectClass}
                  onChange={(col) =>
                    onChange({ ...value, columns: { ...value.columns, status: col || null } })
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  <FieldLabel>Значение при отправке</FieldLabel>
                  <input
                    className={fieldClass}
                    placeholder="Напр.: Отправлено 1 касание"
                    value={value.values.status_sent ?? ""}
                    onChange={(event) =>
                      onChange({
                        ...value,
                        values: { ...value.values, status_sent: event.target.value },
                      })
                    }
                  />
                </label>
                <label>
                  <FieldLabel>Значение при ошибке</FieldLabel>
                  <input
                    className={fieldClass}
                    placeholder="Напр.: Ошибка отправки"
                    value={value.values.status_error ?? ""}
                    onChange={(event) =>
                      onChange({
                        ...value,
                        values: { ...value.values, status_error: event.target.value },
                      })
                    }
                  />
                </label>
              </div>
              <p className="text-xs leading-5 text-neutral-500">
                Укажите точное название, если в таблице выпадающий список. Если поле пустое — статус не меняется.
              </p>
            </div>

            <div className="grid gap-3 rounded-xl border border-neutral-200/70 bg-[#ffffff] p-3.5">
              <div>
                <FieldLabel>Колонка «Отправитель»</FieldLabel>
                <SelectField
                  value={value.columns.sender ?? ""}
                  options={buildColumnOptions(headers, value.columns.sender, true)}
                  className={selectClass}
                  onChange={(col) =>
                    onChange({ ...value, columns: { ...value.columns, sender: col || null } })
                  }
                />
              </div>
              <label>
                <FieldLabel>Метка отправителя этой кампании</FieldLabel>
                <input
                  className={fieldClass}
                  placeholder={suggestedSenderLabel ? `Напр.: ${suggestedSenderLabel}` : "Напр.: WA1 (591063532)"}
                  value={value.values.sender_label ?? ""}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      values: { ...value.values, sender_label: event.target.value },
                    })
                  }
                />
              </label>
              {suggestedSenderLabel && value.values.sender_label !== suggestedSenderLabel ? (
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...value,
                      values: { ...value.values, sender_label: suggestedSenderLabel },
                    })
                  }
                  className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800"
                >
                  Подставить: {suggestedSenderLabel}
                </button>
              ) : (
                <p className="text-xs leading-5 text-neutral-500">
                  Используется для поиска своей строки и отметки аккаунта, с которого ушло сообщение.
                </p>
              )}
            </div>

            <div className="md:col-span-2 grid gap-3 rounded-xl border border-neutral-200/70 bg-[#ffffff] p-3.5 sm:grid-cols-2 sm:items-center">
              <div>
                <FieldLabel>Колонка «Комментарий»</FieldLabel>
                <SelectField
                  value={value.columns.comment ?? ""}
                  options={buildColumnOptions(headers, value.columns.comment, true)}
                  className={selectClass}
                  onChange={(col) =>
                    onChange({ ...value, columns: { ...value.columns, comment: col || null } })
                  }
                />
              </div>
              <label className="mt-2 flex cursor-pointer items-center gap-2.5 text-sm text-neutral-700 sm:mt-5">
                <input
                  type="checkbox"
                  checked={value.values.write_error_to_comment}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      values: { ...value.values, write_error_to_comment: event.target.checked },
                    })
                  }
                  className="size-4 rounded border-neutral-300"
                />
                <span>Записывать причину ошибки (если комментарий пуст)</span>
              </label>
            </div>
          </div>

          <div className="grid gap-2.5 rounded-xl border border-neutral-200/80 bg-[#ffffff] p-4">
            <FieldLabel>Правила защиты данных</FieldLabel>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={value.rules.strict_sender_match}
                onChange={(event) =>
                  onChange({
                    ...value,
                    rules: { ...value.rules, strict_sender_match: event.target.checked },
                  })
                }
                className="size-4 rounded border-neutral-300"
              />
              <span>Проверять отправителя: не перезаписывать строки других отправителей</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={!value.rules.overwrite_existing_date}
                onChange={(event) =>
                  onChange({
                    ...value,
                    rules: { ...value.rules, overwrite_existing_date: !event.target.checked },
                  })
                }
                className="size-4 rounded border-neutral-300"
              />
              <span>Не перезаписывать дату, если уже заполнена</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={!value.rules.overwrite_existing_status}
                onChange={(event) =>
                  onChange({
                    ...value,
                    rules: { ...value.rules, overwrite_existing_status: !event.target.checked },
                  })
                }
                className="size-4 rounded border-neutral-300"
              />
              <span>Не перезаписывать статус, если уже заполнен</span>
            </label>
          </div>
        </div>
      ) : null}

      <div className="mt-5 flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-xs text-neutral-500">
          {value.last_sync_error ? (
            <p className="text-amber-800">Последняя ошибка синхронизации: {value.last_sync_error}</p>
          ) : value.last_sync_at ? (
            <p className="tabular-nums" suppressHydrationWarning>
              Последняя синхронизация: {formatSyncTime(value.last_sync_at)}
            </p>
          ) : (
            <p>Настройки таблицы можно сохранять и обновлять без паузы кампании.</p>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={savingSheets}
          onClick={handleSaveOnlySheets}
          className="h-9 shrink-0 rounded-xl border-neutral-200 bg-[#ffffff] px-4 font-sans text-[13px] font-medium tracking-normal text-neutral-800 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
        >
          {savingSheets ? "Сохраняем..." : "Сохранить настройки таблицы"}
        </Button>
      </div>
    </section>
  );
}
