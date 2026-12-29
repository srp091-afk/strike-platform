"use client";

import { AlertTriangle, Briefcase, FileSpreadsheet, Info, Loader2, MessageSquare, Plus, Shuffle, Sparkles, Trash2, UploadCloud } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";

import { generateOutreachInstruction, importContacts } from "@/app/leads/actions";
import { OutreachChatsPicker } from "@/components/outreach/outreach-chats-picker";
import { OutreachCrmPicker } from "@/components/outreach/outreach-crm-picker";
import { OutreachSheetsSection } from "@/components/outreach/outreach-sheets-section";
import { cardClass, fieldClass } from "@/components/outreach/outreach-ui";
import { TimeZoneField } from "@/components/outreach/timezone-field";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { toast } from "@/components/ui/toaster";
import { Textarea } from "@/components/ui/textarea";
import { interpolate } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  MAX_EXACT_TEXT_LENGTH,
  MAX_EXACT_TEXT_VARIANTS,
  normalizeExactTextVariants,
} from "@/lib/outreach/exact-text-variants";
import type { AudienceSourceTab } from "@/lib/outreach-audience-core";
import type { OutreachSettingsSnapshot } from "@/lib/outreach-settings-dirty";
import {
  DEFAULT_GOOGLE_SHEETS_CONFIG,
  OUTREACH_CHANNELS,
  OUTREACH_LANGUAGES,
  OUTREACH_MAX_ROWS,
  filterWhatsAppOutreachChannels,
  isWhatsAppOutreachChannel,
  type GoogleSheetsSyncConfig,
  type OutreachAgentOption,
  type OutreachCampaign,
  type OutreachLog,
} from "@/lib/outreach-types";

const CHUNK = 500;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

type ParsedFile = { fileName: string; columns: string[]; rows: Array<Record<string, string>> };

function SectionTitle({ index, title, hint }: { index: number; title: string; hint?: string }) {
  return (
    <div className="mb-4">
      <h2 className="font-sans text-[16px] font-semibold tracking-[-0.01em] leading-snug text-neutral-900">
        <span className="mr-2 tabular-nums text-strike">{index}.</span>
        {title}
      </h2>
      {hint ? <p className="mt-1 text-sm leading-6 text-neutral-500">{hint}</p> : null}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-500">
      {children}
    </span>
  );
}

async function parseSpreadsheet(file: File): Promise<ParsedFile> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error("В файле нет листов.");
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" });
  if (matrix.length < 1) throw new Error("В файле нет строк с данными.");

  // Файл без строки заголовков: первая строка уже содержит данные (номер, e-mail, ссылка).
  const headerless = (matrix[0] ?? []).some((cell) => looksLikeData(String(cell ?? "")));
  const width = Math.max(...matrix.slice(0, 50).map((row) => row.length));
  const headerRow: unknown[] = headerless ? Array.from({ length: width }, () => "") : (matrix[0] ?? []);

  const used = new Map<string, number>();
  const columns = headerRow.map((cell, index) => {
    const base = String(cell ?? "").trim() || `Колонка ${index + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });

  const rows = matrix
    .slice(headerless ? 0 : 1)
    .filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""))
    .map((row) => Object.fromEntries(columns.map((column, index) => [column, String(row[index] ?? "").trim()])));
  if (rows.length === 0) throw new Error("В файле нет строк с данными.");
  if (rows.length > OUTREACH_MAX_ROWS) throw new Error(`В файле ${rows.length} строк, максимум ${OUTREACH_MAX_ROWS}.`);
  return { fileName: file.name, columns, rows };
}

function guessColumn(columns: string[], pattern: RegExp) {
  return columns.find((column) => pattern.test(column)) ?? "";
}

const PHONE_VALUE = /^\+?[\d\s().-]{7,}$/;
const EMAIL_VALUE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_VALUE = /^(https?:\/\/|www\.)\S+$/i;
const SOCIAL_VALUE = /(instagram\.com|facebook\.com|fb\.com|t\.me|telegram\.me|vk\.com|linkedin\.com|tiktok\.com|twitter\.com|x\.com)/i;

function isPhone(value: string) {
  return PHONE_VALUE.test(value) && value.replace(/\D/g, "").length >= 7;
}

function looksLikeData(value: string) {
  const v = value.trim();
  return v !== "" && (isPhone(v) || EMAIL_VALUE.test(v) || URL_VALUE.test(v));
}

/** Подбор колонки по содержимому: доля подходящих значений среди непустых в первых 30 строках. */
function guessByContent(parsed: ParsedFile, test: (value: string) => boolean) {
  let best = "";
  let bestShare = 0;
  for (const column of parsed.columns) {
    const values = parsed.rows.slice(0, 30).map((row) => (row[column] ?? "").trim()).filter(Boolean);
    if (values.length === 0) continue;
    const share = values.filter(test).length / values.length;
    if (share > bestShare) {
      best = column;
      bestShare = share;
    }
  }
  return bestShare >= 0.6 ? best : "";
}

export function OutreachSettings({
  campaign,
  draft,
  onChangeDraft,
  locked,
  total,
  logs,
  agents,
  onImported,
  onChanged,
}: {
  campaign: OutreachCampaign;
  draft: OutreachSettingsSnapshot;
  onChangeDraft: (updater: (current: OutreachSettingsSnapshot) => OutreachSettingsSnapshot) => void;
  locked: boolean;
  total: number;
  logs: OutreachLog[];
  agents: OutreachAgentOption[];
  onImported: (mapping: { contact: string; website: string; name: string; social: string }) => void;
  onChanged: () => void;
}) {
  const { dict } = useI18n();
  const audience = dict.leadsAudience;
  const outreachDict = dict.leadsOutreach;
  const [sourceTab, setSourceTab] = useState<AudienceSourceTab>("file");
  const [generating, startGenerating] = useTransition();
  const [sheetsConfig, setSheetsConfig] = useState<GoogleSheetsSyncConfig>(
    () => campaign.google_sheets_config ?? DEFAULT_GOOGLE_SHEETS_CONFIG,
  );
  const variantRefs = useRef<Array<HTMLTextAreaElement | null>>([]);
  const selectionByVariantRef = useRef<Record<number, { start: number; end: number }>>({});
  const [activeVariantIndex, setActiveVariantIndex] = useState(0);

  const {
    name,
    agent_id: agentId,
    channel_type: channel,
    force_activate_agent: forceActivateAgent,
    outreach_prompt: prompt,
    min_delay_minutes: minDelay,
    max_delay_minutes: maxDelay,
    daily_limit: dailyLimit,
    webhook_url: webhook,
    contact_column: contactColumn,
    website_column: websiteColumn,
    name_column: nameColumn,
    social_column: socialColumn,
    message_type: messageType,
    exact_text_variants: rawExactVariants,
    fallback_message: fallbackMessage,
    language,
    delay_mode: delayMode,
    fixed_delay_minutes: fixedDelay,
    work_time_start: workStart,
    work_time_end: workEnd,
    timezone,
  } = draft;

  const exactVariants = rawExactVariants.length > 0 ? rawExactVariants : [""];
  const safeActiveIndex = Math.min(activeVariantIndex, exactVariants.length - 1);

  const selectedAgent = agents.find((agent) => agent.id === agentId) ?? null;
  const whatsappChannels = selectedAgent ? filterWhatsAppOutreachChannels(selectedAgent.channels) : [];
  const whatsappInbound = selectedAgent ? filterWhatsAppOutreachChannels(selectedAgent.inbound) : [];
  const whatsappChannelOptions = filterWhatsAppOutreachChannels(OUTREACH_CHANNELS).filter((item) =>
    whatsappChannels.includes(item.value),
  );
  const effectiveChannel = channel && isWhatsAppOutreachChannel(channel) ? channel : null;
  const hasLegacyNonWhatsAppChannel = Boolean(channel && !isWhatsAppOutreachChannel(channel));
  const activeChannelLabel = effectiveChannel
    ? OUTREACH_CHANNELS.find((item) => item.value === effectiveChannel)?.label
    : null;
  const activeAccount = effectiveChannel && selectedAgent ? selectedAgent.accounts[effectiveChannel] : null;
  const suggestedSenderLabel = activeChannelLabel
    ? activeAccount
      ? `${activeChannelLabel} (${activeAccount})`
      : activeChannelLabel
    : null;
  const noChannels = Boolean(selectedAgent) && whatsappChannels.length === 0;
  const inboundOff = Boolean(
    selectedAgent &&
      !noChannels &&
      (effectiveChannel
        ? whatsappChannels.includes(effectiveChannel) && !whatsappInbound.includes(effectiveChannel)
        : whatsappChannels.every((item) => !whatsappInbound.includes(item))),
  );

  function chooseAgent(id: string) {
    const next = agents.find((agent) => agent.id === id);
    const nextWaChannels = next ? filterWhatsAppOutreachChannels(next.channels) : [];
    // В WhatsApp-рассылках автоматически выбирается только первый доступный WhatsApp-канал агента.
    onChangeDraft((current) => ({
      ...current,
      agent_id: id,
      channel_type:
        current.channel_type &&
        isWhatsAppOutreachChannel(current.channel_type) &&
        nextWaChannels.includes(current.channel_type)
          ? current.channel_type
          : (nextWaChannels[0] ?? null),
    }));
  }

  function generateInstruction() {
    startGenerating(async () => {
      const result = await generateOutreachInstruction(agentId);
      if (result.ok) {
        onChangeDraft((current) => ({ ...current, outreach_prompt: result.instruction }));
        toast.success("Инструкция сгенерирована");
      } else {
        toast.error(result.error);
      }
    });
  }

  function updateVariants(updater: (list: string[]) => string[]) {
    onChangeDraft((current) => {
      const currentList = current.exact_text_variants.length > 0 ? current.exact_text_variants : [""];
      const nextRaw = updater(currentList).slice(0, MAX_EXACT_TEXT_VARIANTS);
      const nextList = nextRaw.length > 0 ? nextRaw : [""];
      const primary = normalizeExactTextVariants(nextList)[0] ?? nextList[0] ?? "";
      return {
        ...current,
        exact_text_variants: nextList,
        fixed_message: primary,
      };
    });
  }

  function handleVariantChange(index: number, value: string) {
    updateVariants((list) => list.map((item, idx) => (idx === index ? value : item)));
  }

  function handleAddVariant() {
    if (locked || exactVariants.length >= MAX_EXACT_TEXT_VARIANTS) return;
    const nextIndex = exactVariants.length;
    updateVariants((list) => [...list, ""]);
    setActiveVariantIndex(nextIndex);
    requestAnimationFrame(() => {
      const area = variantRefs.current[nextIndex];
      if (area) {
        area.focus();
        selectionByVariantRef.current[nextIndex] = { start: 0, end: 0 };
      }
    });
  }

  function handleRemoveVariant(removeIndex: number) {
    if (locked || exactVariants.length <= 1) return;
    const nextSelection: Record<number, { start: number; end: number }> = {};
    for (const [key, val] of Object.entries(selectionByVariantRef.current)) {
      const idx = Number(key);
      if (idx < removeIndex) nextSelection[idx] = val;
      else if (idx > removeIndex) nextSelection[idx - 1] = val;
    }
    selectionByVariantRef.current = nextSelection;
    updateVariants((list) => list.filter((_, idx) => idx !== removeIndex));
    setActiveVariantIndex((current) => {
      if (current === removeIndex) return Math.max(0, removeIndex - 1);
      if (current > removeIndex) return current - 1;
      return current;
    });
  }

  function rememberSelection(index: number, element: HTMLTextAreaElement) {
    setActiveVariantIndex(index);
    selectionByVariantRef.current[index] = {
      start: element.selectionStart ?? element.value.length,
      end: element.selectionEnd ?? element.value.length,
    };
  }

  function insertVariable(variable: string) {
    const targetIndex = safeActiveIndex;
    const area = variantRefs.current[targetIndex];
    const token = `{{${variable}}}`;
    const currentText = exactVariants[targetIndex] ?? "";
    const savedRange = selectionByVariantRef.current[targetIndex];
    const rawStart = savedRange?.start ?? area?.selectionStart ?? currentText.length;
    const rawEnd = savedRange?.end ?? area?.selectionEnd ?? currentText.length;
    const start = Math.max(0, Math.min(rawStart, currentText.length));
    const end = Math.max(start, Math.min(rawEnd, currentText.length));
    const nextPos = start + token.length;

    updateVariants((list) =>
      list.map((item, idx) =>
        idx === targetIndex ? item.slice(0, start) + token + item.slice(end) : item,
      ),
    );
    selectionByVariantRef.current[targetIndex] = { start: nextPos, end: nextPos };

    requestAnimationFrame(() => {
      const nextArea = variantRefs.current[targetIndex];
      if (nextArea) {
        nextArea.focus();
        nextArea.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  const columnOptions = [{ value: "", label: "— не выбрано —" }, ...campaign.source_columns.map((column) => ({ value: column, label: column }))];

  return (
    <div className="grid gap-6">
      <section className={cardClass}>
        <FieldLabel>Название кампании</FieldLabel>
        <input
          className={fieldClass}
          value={name}
          maxLength={120}
          disabled={locked}
          onChange={(event) => onChangeDraft((current) => ({ ...current, name: event.target.value }))}
        />
      </section>

      <section className={cardClass}>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 className="font-sans text-[16px] font-semibold tracking-[-0.01em] leading-snug text-neutral-900">
              <span className="mr-2 tabular-nums text-strike">1.</span>
              {audience.sectionTitle}
            </h2>
            <p className="mt-1 text-sm leading-6 text-neutral-500">
              {sourceTab === "chats"
                ? audience.sectionHintChats
                : sourceTab === "crm"
                  ? audience.sectionHintCrm
                  : audience.sectionHintFile}
            </p>
          </div>
          <div
            role="tablist"
            aria-label={audience.sectionTitle}
            className="inline-flex w-fit shrink-0 flex-wrap gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/80 p-1"
          >
            {(
              [
                ["file", audience.tabs.file, FileSpreadsheet],
                ["chats", audience.tabs.chats, MessageSquare],
                ["crm", audience.tabs.crm, Briefcase],
              ] as const
            ).map(([value, label, Icon]) => {
              const active = sourceTab === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSourceTab(value)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all duration-150 ${
                    active
                      ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80"
                      : "text-neutral-500 hover:text-neutral-900"
                  }`}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
        <DataSource
          sourceTab={sourceTab}
          campaignId={campaign.id}
          locked={locked}
          total={total}
          columns={campaign.source_columns}
          sample={logs.slice(0, 3)}
          contactColumn={contactColumn}
          websiteColumn={websiteColumn}
          nameColumn={nameColumn}
          socialColumn={socialColumn}
          columnOptions={columnOptions}
          onContactColumn={(value) => onChangeDraft((current) => ({ ...current, contact_column: value }))}
          onWebsiteColumn={(value) => onChangeDraft((current) => ({ ...current, website_column: value }))}
          onNameColumn={(value) => onChangeDraft((current) => ({ ...current, name_column: value }))}
          onSocialColumn={(value) => onChangeDraft((current) => ({ ...current, social_column: value }))}
          onImported={onImported}
        />
      </section>

      <section className={cardClass}>
        <SectionTitle index={2} title="Агент и канал" />
        {agents.length === 0 ? (
          <Button asChild variant="outline">
            <Link href="/agents">Сначала создайте агента в разделе «Агенты»</Link>
          </Button>
        ) : (
          <div className="grid gap-5">
            <div className="max-w-md">
              <FieldLabel>Агент</FieldLabel>
              <SelectField
                value={agentId}
                disabled={locked}
                onChange={chooseAgent}
                options={[{ value: "", label: "— выберите агента —" }, ...agents.map((agent) => ({ value: agent.id, label: agent.name }))]}
              />
            </div>

            {hasLegacyNonWhatsAppChannel ? (
              <div role="alert" className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm leading-6 text-amber-900">
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden="true" />
                <p>{outreachDict.legacyNonWhatsAppChannelNotice}</p>
              </div>
            ) : null}

            {selectedAgent ? (
              noChannels ? (
                <div role="alert" className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm leading-6 text-amber-900">
                  <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden="true" />
                  <p>
                    {outreachDict.noWhatsAppChannelPrefix}
                    <Link href={`/agents/${selectedAgent.id}`} className="font-semibold underline">
                      {outreachDict.noWhatsAppChannelLink}
                    </Link>
                    .
                  </p>
                </div>
              ) : (
                <div>
                  <FieldLabel>Канал отправки</FieldLabel>
                  <div role="radiogroup" aria-label="Канал отправки" className="flex flex-wrap gap-2">
                    {whatsappChannelOptions.map((item) => {
                      const selected = effectiveChannel === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={locked}
                          onClick={() => onChangeDraft((current) => ({ ...current, channel_type: item.value }))}
                          className={`rounded-xl border px-4 py-2.5 text-sm font-medium transition-all duration-150 disabled:opacity-50 ${
                            selected ? "border-strike/45 bg-rose-50/70 text-[#a30128]" : "border-neutral-200/80 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                          }`}
                        >
                          {item.label}
                          {selectedAgent.accounts[item.value] ? ` (${selectedAgent.accounts[item.value]})` : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            ) : null}

            {noChannels ? null : (
              <div className="flex gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-900">
                <Info className="mt-0.5 size-5 shrink-0 text-sky-600" />
                {inboundOff ? (
                  <p>
                    Канал подключён: исходящая рассылка уйдёт с этого номера. Автоответ бота на входящие выключен, поэтому на сообщения
                    клиентов бот сам не ответит. Включить автоответ можно в разделе «Агенты» → «Каналы связи».
                  </p>
                ) : (
                  <p>
                    Этот агент проанализирует сайт и отправит стартовое сообщение в выбранный канал. Как только клиент ответит, бот автоматически
                    продолжит диалог, опираясь на свою базовую инструкцию для входящих сообщений из раздела «Агенты».
                  </p>
                )}
              </div>
            )}

            <div
              className={`flex items-start justify-between gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/60 p-4 transition-opacity ${
                locked ? "opacity-65" : ""
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm font-medium leading-snug text-neutral-900">{outreachDict.forceActivateTitle}</p>
                <p className="mt-1 text-xs leading-5 text-neutral-500">{outreachDict.forceActivateDescription}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={forceActivateAgent}
                aria-label={outreachDict.forceActivateTitle}
                disabled={locked}
                onClick={() =>
                  onChangeDraft((current) => ({
                    ...current,
                    force_activate_agent: !current.force_activate_agent,
                  }))
                }
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-strike/40 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${
                  forceActivateAgent ? "bg-strike" : "bg-neutral-300"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block size-4 rounded-full bg-[#ffffff] shadow-xs transition-transform ${
                    forceActivateAgent ? "translate-x-[18px]" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        )}
      </section>

      <section className={cardClass}>
        <SectionTitle
          index={3}
          title="Первое сообщение"
          hint="Выберите: пусть AI напишет персональный текст по инструкции или отправляйте один и тот же текст с подстановкой переменных."
        />
        <div role="radiogroup" aria-label="Режим первого сообщения" className="mb-4 inline-flex gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/70 p-1">
          {([
            ["ai", "AI-генерация"],
            ["fixed", "Точный текст"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={messageType === value}
              disabled={locked}
              onClick={() => onChangeDraft((current) => ({ ...current, message_type: value }))}
              className={`rounded-lg px-4 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50 ${
                messageType === value ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80" : "text-neutral-500 hover:text-neutral-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {messageType === "ai" ? (
          <>
            <p className="mb-3 text-sm leading-6 text-neutral-500">
              Логика только для стартового касания. Например: «Проанализируй сайт, найди главную услугу, составь короткий оффер на 1 абзац и спроси, берут ли они новые объекты». Текст пишет модель выбранного агента.
            </p>
            <Textarea
              value={prompt}
              disabled={locked}
              maxLength={6000}
              onChange={(event) => onChangeDraft((current) => ({ ...current, outreach_prompt: event.target.value }))}
              placeholder="Что должно быть в первом сообщении?"
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={generateInstruction}
                disabled={locked || generating || !agentId}
                title={agentId ? undefined : "Сначала выберите агента"}
                className="inline-flex items-center gap-2 rounded-xl border border-strike/25 bg-rose-50/70 px-3.5 py-2 text-[13px] font-semibold text-strike transition-all duration-150 hover:border-strike/40 hover:bg-rose-50 disabled:opacity-60"
              >
                {generating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                {generating ? "Генерируем…" : "Сгенерировать инструкцию"}
              </button>
              <span className="text-xs text-neutral-500">AI предложит вариант по системной инструкции агента. Каждый клик даёт новый.</span>
            </div>
            <div className="mt-5">
              <FieldLabel>Что отправить, если сайт недоступен</FieldLabel>
              <Textarea
                value={fallbackMessage}
                disabled={locked}
                maxLength={4000}
                onChange={(event) => onChangeDraft((current) => ({ ...current, fallback_message: event.target.value }))}
                placeholder="Здравствуйте, {{Имя}}! Подскажите, вы сейчас берёте новые проекты?"
              />
              <p className="mt-2 text-xs leading-5 text-neutral-500">
                Если поле заполнено, при недоступном сайте сообщение уйдёт этим текстом без анализа сайта (переменные вида {"{{Имя}}"} подставляются). Если пусто — строка получит ошибку и будет пропущена.
              </p>
            </div>
            <div className="mt-5 max-w-xs">
              <FieldLabel>Язык сообщения</FieldLabel>
              <SelectField
                value={language}
                disabled={locked}
                onChange={(value) => onChangeDraft((current) => ({ ...current, language: value }))}
                options={(OUTREACH_LANGUAGES.includes(language as never) ? [...OUTREACH_LANGUAGES] : [language, ...OUTREACH_LANGUAGES]).map((item) => ({ value: item, label: item }))}
              />
            </div>
          </>
        ) : (
          <>
            <p className="mb-3 text-sm leading-6 text-neutral-500">
              {outreachDict.exactTextHint}
            </p>
            {exactVariants.length > 1 ? (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-strike/25 bg-rose-50/80 px-2.5 text-[11.5px] font-medium leading-none text-strike">
                  <Shuffle className="size-3 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">
                    {interpolate(
                      exactVariants.length <= 4
                        ? outreachDict.exactTextRotationBadgeFew
                        : outreachDict.exactTextRotationBadgeMany,
                      { count: exactVariants.length },
                    )}
                  </span>
                </span>
              </div>
            ) : null}
            <div className="grid gap-3">
              {exactVariants.map((text, index) => {
                const isActive = safeActiveIndex === index;
                return (
                  <div
                    key={index}
                    className={`rounded-xl border p-3 transition-all duration-150 ${
                      isActive
                        ? "border-strike/45 bg-[#ffffff] ring-2 ring-strike/10"
                        : "border-neutral-200/90 bg-[#ffffff] hover:border-neutral-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex h-6 items-center rounded-md border px-2 text-[11.5px] font-semibold leading-none tabular-nums transition-colors ${
                          isActive
                            ? "border-strike/25 bg-rose-50/80 text-strike"
                            : "border-neutral-200/80 bg-neutral-100/90 text-neutral-600"
                        }`}
                      >
                        {interpolate(outreachDict.exactTextVariantLabel, { index: index + 1 })}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] tabular-nums text-neutral-400">
                          {text.length} / {MAX_EXACT_TEXT_LENGTH}
                        </span>
                        {exactVariants.length > 1 ? (
                          <button
                            type="button"
                            disabled={locked}
                            aria-label={interpolate(outreachDict.exactTextRemoveVariantAria, { index: index + 1 })}
                            onClick={() => handleRemoveVariant(index)}
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-neutral-200/80 bg-[#ffffff] text-neutral-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <textarea
                      ref={(el) => {
                        variantRefs.current[index] = el;
                      }}
                      value={text}
                      disabled={locked}
                      maxLength={MAX_EXACT_TEXT_LENGTH}
                      rows={4}
                      placeholder={interpolate(outreachDict.exactTextPlaceholder, {
                        nameVar: "{{Имя}}",
                        siteVar: "{{Сайт}}",
                      })}
                      onFocus={(event) => rememberSelection(index, event.currentTarget)}
                      onClick={(event) => rememberSelection(index, event.currentTarget)}
                      onKeyUp={(event) => rememberSelection(index, event.currentTarget)}
                      onSelect={(event) => rememberSelection(index, event.currentTarget)}
                      onChange={(event) => {
                        handleVariantChange(index, event.target.value);
                        rememberSelection(index, event.currentTarget);
                      }}
                      className="mt-2.5 min-h-[108px] w-full resize-y rounded-lg border border-neutral-200 bg-[#ffffff] px-3 py-2.5 text-sm leading-6 text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 focus:border-strike disabled:cursor-not-allowed disabled:bg-neutral-50 disabled:text-neutral-500 disabled:opacity-70"
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {exactVariants.length < MAX_EXACT_TEXT_VARIANTS ? (
                <button
                  type="button"
                  disabled={locked}
                  onClick={handleAddVariant}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-neutral-300 bg-[#ffffff] px-3.5 py-2 text-[13px] font-medium text-neutral-700 transition-colors hover:border-strike/50 hover:bg-rose-50/50 hover:text-strike disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{outreachDict.exactTextAddVariant}</span>
                </button>
              ) : (
                <span className="text-xs text-neutral-500">{outreachDict.exactTextLimitReached}</span>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="text-xs text-neutral-500">{outreachDict.insertVariableLabel}</span>
              {exactVariants.length > 1 ? (
                <span className="inline-flex items-center rounded-md border border-strike/20 bg-rose-50/70 px-2 py-0.5 text-[11px] font-medium tabular-nums text-strike">
                  {interpolate(outreachDict.insertVariableTarget, { index: safeActiveIndex + 1 })}
                </span>
              ) : null}
              {["Имя", "Сайт", "Соцсети", ...campaign.source_columns.filter((column) => !["Имя", "Сайт", "Соцсети"].includes(column)).slice(0, 6)].map((variable) => (
                <button
                  key={variable}
                  type="button"
                  disabled={locked}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertVariable(variable)}
                  className="rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-rose-300 hover:bg-rose-50 disabled:opacity-50"
                >
                  {`{{${variable}}}`}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-5 text-neutral-500">
              {"{{Имя}}, {{Сайт}}, {{Соцсети}}, {{Телефон}} берутся из выбранных колонок маппинга; любое другое {{Название}} — из одноимённой колонки файла."}
            </p>
          </>
        )}
      </section>
      <section className={cardClass}>
        <SectionTitle index={4} title="Безопасность и лимиты" hint="Паузы между отправками защищают номер от антиспам-систем: случайные в диапазоне или строго фиксированные." />
        <div className="grid gap-4">
          <div>
            <FieldLabel>Пауза между отправками</FieldLabel>
            <div role="radiogroup" aria-label="Тип паузы" className="inline-flex gap-1 rounded-xl border border-neutral-200/80 bg-neutral-100/70 p-1">
              {([
                ["random", "Случайная"],
                ["fixed", "Фиксированная"],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={delayMode === value}
                  disabled={locked}
                  onClick={() => onChangeDraft((current) => ({ ...current, delay_mode: value }))}
                  className={`rounded-lg px-4 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50 ${
                    delayMode === value ? "bg-[#ffffff] text-strike shadow-xs ring-1 ring-neutral-200/80" : "text-neutral-500 hover:text-neutral-900"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {delayMode === "random" ? (
              <>
                <label>
                  <FieldLabel>Пауза от (мин)</FieldLabel>
                  <input
                    className={`${fieldClass} tabular-nums`}
                    type="number"
                    min={0}
                    max={1440}
                    value={minDelay}
                    disabled={locked}
                    onChange={(event) => onChangeDraft((current) => ({ ...current, min_delay_minutes: event.target.value }))}
                  />
                </label>
                <label>
                  <FieldLabel>Пауза до (мин)</FieldLabel>
                  <input
                    className={`${fieldClass} tabular-nums`}
                    type="number"
                    min={0}
                    max={1440}
                    value={maxDelay}
                    disabled={locked}
                    onChange={(event) => onChangeDraft((current) => ({ ...current, max_delay_minutes: event.target.value }))}
                  />
                </label>
              </>
            ) : (
              <label>
                <FieldLabel>Пауза (мин), точно</FieldLabel>
                <input
                  className={`${fieldClass} tabular-nums`}
                  type="number"
                  min={0}
                  max={1440}
                  value={fixedDelay}
                  disabled={locked}
                  onChange={(event) => onChangeDraft((current) => ({ ...current, fixed_delay_minutes: event.target.value }))}
                />
              </label>
            )}
            <label>
              <FieldLabel>Суточный лимит</FieldLabel>
              <input
                className={`${fieldClass} tabular-nums`}
                type="number"
                min={1}
                max={5000}
                value={dailyLimit}
                disabled={locked}
                onChange={(event) => onChangeDraft((current) => ({ ...current, daily_limit: event.target.value }))}
              />
            </label>
          </div>
        </div>
        <label className="mt-4 block">
          <FieldLabel>Вебхук (Make.com, опционально)</FieldLabel>
          <input
            className={fieldClass}
            type="url"
            placeholder="https://hook.eu1.make.com/..."
            value={webhook}
            disabled={locked}
            onChange={(event) => onChangeDraft((current) => ({ ...current, webhook_url: event.target.value }))}
          />
          <span className="mt-1.5 block text-xs text-neutral-500">STRIKE отправит сюда телефон, статус и текст после каждой отправки.</span>
        </label>
      </section>

      <section className={cardClass}>
        <SectionTitle
          index={5}
          title="Режим работы"
          hint="Сообщения уходят только в эти часы. Суточный лимит считается с полуночи выбранного пояса и на следующий день снимается сам: кампания продолжит отправку в новом окне."
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <label>
            <FieldLabel>Время начала</FieldLabel>
            <input
              className={`${fieldClass} tabular-nums`}
              type="time"
              step={60}
              value={workStart}
              disabled={locked}
              onChange={(event) => onChangeDraft((current) => ({ ...current, work_time_start: event.target.value }))}
            />
          </label>
          <label>
            <FieldLabel>Время окончания</FieldLabel>
            <input
              className={`${fieldClass} tabular-nums`}
              type="time"
              step={60}
              value={workEnd}
              disabled={locked}
              onChange={(event) => onChangeDraft((current) => ({ ...current, work_time_end: event.target.value }))}
            />
          </label>
          <div>
            <FieldLabel>Часовой пояс</FieldLabel>
            <TimeZoneField
              value={timezone}
              disabled={locked}
              onChange={(value) => onChangeDraft((current) => ({ ...current, timezone: value }))}
            />
          </div>
        </div>
        {workStart > workEnd ? (
          <p className="mt-3 text-xs leading-5 tabular-nums text-neutral-500">
            {`Окно переходит через полночь: отправка будет идти с ${workStart} до ${workEnd}.`}
          </p>
        ) : null}
      </section>

      <OutreachSheetsSection
        campaignId={campaign.id}
        value={sheetsConfig}
        onChange={setSheetsConfig}
        suggestedSenderLabel={suggestedSenderLabel}
        onSaved={onChanged}
      />
    </div>
  );
}

function DataSource({
  sourceTab,
  campaignId,
  locked,
  total,
  columns,
  sample,
  contactColumn,
  websiteColumn,
  nameColumn,
  socialColumn,
  columnOptions,
  onContactColumn,
  onWebsiteColumn,
  onNameColumn,
  onSocialColumn,
  onImported,
}: {
  sourceTab: AudienceSourceTab;
  campaignId: string;
  locked: boolean;
  total: number;
  columns: string[];
  sample: OutreachLog[];
  contactColumn: string;
  websiteColumn: string;
  nameColumn: string;
  socialColumn: string;
  columnOptions: Array<{ value: string; label: string }>;
  onContactColumn: (value: string) => void;
  onWebsiteColumn: (value: string) => void;
  onNameColumn: (value: string) => void;
  onSocialColumn: (value: string) => void;
  onImported: (mapping: { contact: string; website: string; name: string; social: string }) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [newContact, setNewContact] = useState("");
  const [newWebsite, setNewWebsite] = useState("");
  const [newName, setNewName] = useState("");
  const [newSocial, setNewSocial] = useState("");
  const [progress, setProgress] = useState<number | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    if (!/\.(csv|xlsx|xls)$/i.test(file.name)) return setFileError("Поддерживаются файлы .csv, .xlsx и .xls.");
    if (file.size > MAX_FILE_BYTES) return setFileError("Файл больше 8 МБ.");
    try {
      const result = await parseSpreadsheet(file);
      setParsed(result);
      setNewContact(guessColumn(result.columns, /phone|тел|whats|номер|mobile|e-?mail|почт/i) || guessByContent(result, (v) => isPhone(v) || EMAIL_VALUE.test(v)));
      setNewWebsite(guessColumn(result.columns, /site|сайт|url|web|домен|domain/i) || guessByContent(result, (v) => URL_VALUE.test(v) && !SOCIAL_VALUE.test(v)));
      setNewName(guessColumn(result.columns, /^(name|имя|фио|first.?name|contact.?name)$/i) || guessColumn(result.columns, /имя|name|фио/i));
      setNewSocial(guessColumn(result.columns, /social|соц|insta|telegram|tg|vk|facebook|linkedin|ссылк/i) || guessByContent(result, (v) => SOCIAL_VALUE.test(v)));
    } catch (error) {
      setParsed(null);
      setFileError(error instanceof Error ? error.message : "Не удалось прочитать файл.");
    }
  }

  async function upload() {
    if (!parsed || !newContact) return;
    setProgress(0);
    try {
      for (let start = 0; start < parsed.rows.length; start += CHUNK) {
        const result = await importContacts(campaignId, {
          columns: parsed.columns,
          rows: parsed.rows.slice(start, start + CHUNK),
          replace: start === 0,
          startIndex: start,
          contact_column: newContact,
          website_column: newWebsite || null,
          name_column: newName || null,
          social_column: newSocial || null,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        setProgress(Math.min(100, Math.round(((start + CHUNK) / parsed.rows.length) * 100)));
      }
      toast.success(`База загружена: ${parsed.rows.length} контактов`);
      onImported({ contact: newContact, website: newWebsite, name: newName, social: newSocial });
      setParsed(null);
    } finally {
      setProgress(null);
    }
  }

  const uploadOptions = parsed
    ? [{ value: "", label: "— не выбрано —" }, ...parsed.columns.map((column) => ({ value: column, label: column }))]
    : [];

  return (
    <div className="grid gap-4">
      {sourceTab === "chats" ? (
        <OutreachChatsPicker
          campaignId={campaignId}
          locked={locked}
          currentTotal={total}
          onImported={onImported}
        />
      ) : sourceTab === "crm" ? (
        <OutreachCrmPicker
          campaignId={campaignId}
          locked={locked}
          currentTotal={total}
          onImported={onImported}
        />
      ) : (
        <>
          {!locked ? (
            <div
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && inputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void handleFile(event.dataTransfer.files[0]);
              }}
              className={`flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                dragging
                  ? "border-strike bg-rose-50/60"
                  : "border-neutral-200 bg-neutral-50/50 hover:border-neutral-300 hover:bg-neutral-50"
              }`}
            >
              <UploadCloud className="size-8 text-neutral-400" strokeWidth={1.5} />
              <p className="text-sm font-medium text-neutral-900">Перетащите файл сюда или нажмите, чтобы выбрать</p>
              <p className="text-xs text-neutral-500">CSV, XLSX · до {OUTREACH_MAX_ROWS} строк · первая строка — заголовки</p>
              <input ref={inputRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(event) => {
                void handleFile(event.target.files?.[0]);
                event.target.value = "";
              }} />
            </div>
          ) : null}
          {fileError ? <p className="text-sm text-rose-700">{fileError}</p> : null}

          {parsed ? (
            <div className="grid gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-4">
              <p className="flex items-center gap-2 text-sm font-medium tabular-nums text-neutral-900">
                <FileSpreadsheet className="size-4 text-strike" /> {parsed.fileName} · {parsed.rows.length} строк · {parsed.columns.length} колонок
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <FieldLabel>Колонка с номером / email *</FieldLabel>
                  <SelectField value={newContact} options={uploadOptions} onChange={setNewContact} />
                </div>
                <div>
                  <FieldLabel>Колонка с сайтом</FieldLabel>
                  <SelectField value={newWebsite} options={uploadOptions} onChange={setNewWebsite} />
                </div>
                <div>
                  <FieldLabel>Колонка с именем</FieldLabel>
                  <SelectField value={newName} options={uploadOptions} onChange={setNewName} />
                </div>
                <div>
                  <FieldLabel>Колонка с соцсетями</FieldLabel>
                  <SelectField value={newSocial} options={uploadOptions} onChange={setNewSocial} />
                </div>
              </div>
              <div className="overflow-x-auto rounded-lg border border-neutral-200/80 bg-[#ffffff]">
                <table className="w-full min-w-max text-left text-xs">
                  <thead className="border-b border-neutral-200/80 bg-neutral-50 text-[11px] font-semibold uppercase tracking-[0.05em] text-neutral-500">
                    <tr>
                      {parsed.columns.map((column) => (
                        <th key={column} className="px-3 py-2 font-semibold">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {parsed.rows.slice(0, 3).map((row, index) => (
                      <tr key={index}>
                        {parsed.columns.map((column) => (
                          <td key={column} className="max-w-[200px] truncate px-3 py-2 tabular-nums text-neutral-700">{row[column]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={!newContact || progress !== null}
                  className="h-9 rounded-xl border border-strike bg-strike px-4 font-sans text-[13px] font-medium tracking-normal text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] transition-all duration-150 hover:border-[#b5022d] hover:bg-[#b5022d] hover:shadow-[0_2px_6px_rgba(207,2,52,0.26)] active:scale-[0.98]"
                  onClick={() => void upload()}
                >
                  {progress !== null ? `Загружаем ${progress}%` : `Загрузить ${parsed.rows.length} контактов`}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={progress !== null}
                  className="h-9 rounded-xl border-neutral-200 bg-[#ffffff] px-4 font-sans text-[13px] font-medium tracking-normal text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                  onClick={() => setParsed(null)}
                >
                  Отмена
                </Button>
                {!newContact ? <span className="text-xs text-rose-700">Укажите колонку с номером или email</span> : null}
              </div>
            </div>
          ) : null}
        </>
      )}

      {(sourceTab !== "file" || !parsed) && total > 0 ? (
        <div className="grid gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-4">
          <p className="text-sm font-medium tabular-nums text-neutral-900">
            Загружено контактов: {total} · колонок: {columns.length}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FieldLabel>Колонка с номером / email</FieldLabel>
              <SelectField value={contactColumn} options={columnOptions} onChange={onContactColumn} disabled={locked} />
            </div>
            <div>
              <FieldLabel>Колонка с сайтом</FieldLabel>
              <SelectField value={websiteColumn} options={columnOptions} onChange={onWebsiteColumn} disabled={locked} />
            </div>
            <div>
              <FieldLabel>Колонка с именем</FieldLabel>
              <SelectField value={nameColumn} options={columnOptions} onChange={onNameColumn} disabled={locked} />
            </div>
            <div>
              <FieldLabel>Колонка с соцсетями</FieldLabel>
              <SelectField value={socialColumn} options={columnOptions} onChange={onSocialColumn} disabled={locked} />
            </div>
          </div>
          {sample.length > 0 ? (
            <p className="truncate text-xs tabular-nums text-neutral-500">
              Пример: {columns.map((column) => sample[0].contact_data[column]).filter(Boolean).join(" · ")}
            </p>
          ) : null}
          <p className="text-xs text-neutral-500">Новый файл заменит текущую базу и сбросит статусы.</p>
        </div>
      ) : null}
    </div>
  );
}
