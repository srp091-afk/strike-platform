"use client";

import { AlertTriangle, Check, Copy, ExternalLink, Globe, Loader2, Mic, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { VoiceDemoCard } from "@/components/voice/voice-demo-card";
import { VoiceSpherePlayer } from "@/components/voice/voice-sphere-player";
import {
  matchVoiceSpeechPreset,
  normalizeAllowedDomain,
  VOICE_WIDGET_POSITIONS,
  type VoiceAgentConfig,
  type VoiceWidgetPosition,
} from "@/lib/voice/types";

const fieldClass =
  "w-full rounded-xl border border-zinc-800 bg-black px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-zinc-600 hover:border-zinc-700 focus:border-white";
const labelClass = "text-[10px] font-semibold uppercase tracking-widest text-zinc-400";
const cardClass = "grid gap-3.5 rounded-2xl border border-zinc-800 bg-zinc-900 p-4";

const POSITION_LABELS: Record<VoiceWidgetPosition, string> = {
  "bottom-left": "Слева",
  "bottom-center": "По центру",
  "bottom-right": "Справа",
};

const PREVIEW_ALIGN: Record<VoiceWidgetPosition, string> = {
  "bottom-left": "justify-start",
  "bottom-center": "justify-center",
  "bottom-right": "justify-end",
};

export function VoiceWidgetBuilder({
  agentId,
  demoUsedSeconds = 0,
  hasUnsavedChanges,
  saving,
  config,
  onChange,
  onSaveAgent,
}: {
  agentId: string | null;
  demoUsedSeconds?: number;
  hasUnsavedChanges: boolean;
  saving: boolean;
  config: VoiceAgentConfig;
  onChange: (patch: Partial<VoiceAgentConfig>) => void;
  onSaveAgent: () => Promise<string | null>;
}) {
  const [chipInput, setChipInput] = useState("");
  const [domainInput, setDomainInput] = useState("");
  const [previewView, setPreviewView] = useState<"panel" | "launcher">("panel");
  const [liveTest, setLiveTest] = useState(false);
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.strikeplatform.io";
  const embedCode = agentId
    ? `<script src="${origin}/widget/voice-embed.js" data-agent="${agentId}" async></script>`
    : "";
  const directUrl = agentId ? `${origin}/widget/voice/${agentId}` : "";

  function addChip() {
    const trimmed = chipInput.trim().slice(0, 120);
    if (!trimmed) return;
    if (config.widget_chips.length >= 6) {
      toast.error("Можно добавить не более 6 подсказок.");
      return;
    }
    if (config.widget_chips.includes(trimmed)) {
      setChipInput("");
      return;
    }
    onChange({ widget_chips: [...config.widget_chips, trimmed] });
    setChipInput("");
  }

  function removeChip(index: number) {
    onChange({ widget_chips: config.widget_chips.filter((_, idx) => idx !== index) });
  }

  function addDomain() {
    const normalized = normalizeAllowedDomain(domainInput);
    if (!normalized) {
      toast.error("Введите корректный домен, например site.ru или *.site.ru");
      return;
    }
    if (config.allowed_domains.includes(normalized)) {
      setDomainInput("");
      return;
    }
    if (config.allowed_domains.length >= 50) {
      toast.error("Максимум 50 разрешённых доменов.");
      return;
    }
    onChange({ allowed_domains: [...config.allowed_domains, normalized] });
    setDomainInput("");
  }

  function removeDomain(domain: string) {
    onChange({ allowed_domains: config.allowed_domains.filter((item) => item !== domain) });
  }

  async function copyEmbedCode() {
    if (!embedCode) return;
    try {
      await navigator.clipboard.writeText(embedCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast.success("Embed-код скопирован");
    } catch {
      toast.error("Не удалось скопировать. Выделите код вручную.");
    }
  }

  const canRunLiveTest = Boolean(agentId) && !hasUnsavedChanges && config.widget_enabled;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_390px] lg:items-start">
      {/* Левая колонка: демо-ссылка, настройки конструктора и безопасности */}
      <div className="grid min-w-0 gap-4">
        <VoiceDemoCard
          agentId={agentId}
          demo={config.demo}
          demoUsedSeconds={demoUsedSeconds}
          hasUnsavedChanges={hasUnsavedChanges}
          onChange={(patch) => onChange({ demo: { ...config.demo, ...patch } })}
        />

        <section className={cardClass}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">Публичный виджет</h3>
              <p className="text-xs text-zinc-400">Включает встраивание голосового агента на сайт.</p>
            </div>
            <Switch
              checked={config.widget_enabled}
              onCheckedChange={(widget_enabled) => onChange({ widget_enabled })}
              aria-label="Включить голосовой виджет"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5">
              <span className={labelClass}>Заголовок карточки</span>
              <input
                className={fieldClass}
                value={config.widget_title}
                maxLength={120}
                onChange={(event) => onChange({ widget_title: event.target.value })}
              />
            </label>
            <label className="grid gap-1.5">
              <span className={labelClass}>Подзаголовок</span>
              <input
                className={fieldClass}
                value={config.widget_subtitle}
                maxLength={200}
                onChange={(event) => onChange({ widget_subtitle: event.target.value })}
              />
            </label>
          </div>

          <label className="grid gap-1.5">
            <span className={labelClass}>Подпись кнопки (лаунчера)</span>
            <input
              className={fieldClass}
              value={config.widget_launcher_label}
              maxLength={60}
              placeholder="Оставьте пустым для компактной круглой кнопки"
              onChange={(event) => onChange({ widget_launcher_label: event.target.value })}
            />
          </label>
        </section>

        <section className={cardClass}>
          <h3 className="text-sm font-semibold text-white">Внешний вид и позиция</h3>

          <div className="grid gap-2">
            <span className={labelClass}>Позиция на экране</span>
            <div className="grid grid-cols-3 gap-2">
              {VOICE_WIDGET_POSITIONS.map((position) => {
                const active = config.widget_position === position;
                return (
                  <button
                    key={position}
                    type="button"
                    onClick={() => onChange({ widget_position: position })}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {POSITION_LABELS[position]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2">
            <span className={labelClass}>Тема карточки</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "dark", label: "Тёмная" },
                  { value: "light", label: "Светлая" },
                ] as const
              ).map((theme) => {
                const active = config.widget_theme === theme.value;
                return (
                  <button
                    key={theme.value}
                    type="button"
                    onClick={() => onChange({ widget_theme: theme.value })}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {theme.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <ColorPickerField
              label="Цвет 3D-сферы"
              value={config.widget_sphere_color}
              onChange={(widget_sphere_color) => onChange({ widget_sphere_color })}
            />
            <ColorPickerField
              label="Цвет акцента и кнопки"
              value={config.widget_accent_color}
              onChange={(widget_accent_color) => onChange({ widget_accent_color })}
            />
          </div>
        </section>

        <section className={cardClass}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Подсказки (чипсы)</h3>
              <p className="text-xs text-zinc-400">Быстрые вопросы над полем ввода (до 6 штук).</p>
            </div>
            <span className="text-xs tabular-nums text-zinc-500">{config.widget_chips.length}/6</span>
          </div>

          <div className="flex gap-2">
            <input
              className={fieldClass}
              value={chipInput}
              maxLength={120}
              placeholder="Например: Сколько стоит подключение?"
              onChange={(event) => setChipInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addChip();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addChip} disabled={config.widget_chips.length >= 6}>
              <Plus className="size-4" />
              Добавить
            </Button>
          </div>

          {config.widget_chips.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {config.widget_chips.map((chip, index) => (
                <span
                  key={`${chip}-${index}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-black px-3 py-1 text-xs text-zinc-200"
                >
                  <span className="max-w-[220px] truncate">{chip}</span>
                  <button
                    type="button"
                    onClick={() => removeChip(index)}
                    aria-label={`Удалить подсказку ${chip}`}
                    className="text-zinc-500 hover:text-white"
                  >
                    <X className="size-3.5" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </section>

        <section className={cardClass}>
          <h3 className="text-sm font-semibold text-white">Поведение</h3>

          <label className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-300">Разрешить текстовое поле ввода</span>
            <Switch
              checked={config.widget_allow_text_input}
              onCheckedChange={(widget_allow_text_input) => onChange({ widget_allow_text_input })}
              aria-label="Разрешить текстовый ввод"
            />
          </label>

          <label className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-300">Автоматическое открытие на сайте</span>
            <Switch
              checked={config.widget_auto_open}
              onCheckedChange={(widget_auto_open) => onChange({ widget_auto_open })}
              aria-label="Автооткрытие виджета"
            />
          </label>

          <label className="grid gap-1.5">
            <span className={labelClass}>Задержка автооткрытия (сек)</span>
            <input
              type="number"
              min={1}
              max={60}
              disabled={!config.widget_auto_open}
              value={config.widget_open_delay}
              onChange={(event) =>
                onChange({ widget_open_delay: Math.min(60, Math.max(1, Number(event.target.value) || 5)) })
              }
              className={`${fieldClass} disabled:opacity-40`}
            />
          </label>
        </section>

        <section className={cardClass}>
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-strike" />
            <div>
              <h3 className="text-sm font-semibold text-white">Разрешённые домены (allowed_domains)</h3>
              <p className="mt-0.5 text-xs leading-5 text-zinc-400">
                Поддерживаются точные домены (<code className="text-zinc-200">site.ru</code>) и wildcard-поддомены (
                <code className="text-zinc-200">*.site.ru</code>). Если список пуст, виджет открывается только на домене STRIKE.
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              className={fieldClass}
              value={domainInput}
              maxLength={255}
              placeholder="example.com или *.example.com"
              onChange={(event) => setDomainInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addDomain();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addDomain}>
              <Plus className="size-4" />
              Добавить
            </Button>
          </div>

          {config.allowed_domains.length === 0 ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-3 text-xs leading-5 text-amber-950">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" strokeWidth={2} />
              <p className="text-neutral-800">
                Список доменов пуст — внешние сайты заблокированы (403). Добавьте домен вашего сайта перед установкой.
              </p>
            </div>
          ) : (
            <ul className="grid gap-1.5">
              {config.allowed_domains.map((domain) => (
                <li
                  key={domain}
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-black px-3.5 py-2 text-xs text-zinc-200"
                >
                  <span className="flex items-center gap-2 truncate font-mono">
                    <Globe className="size-3.5 shrink-0 text-zinc-500" />
                    {domain}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeDomain(domain)}
                    aria-label={`Удалить домен ${domain}`}
                    className="text-zinc-500 transition-colors hover:text-red-400"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Правая колонка: Live-превью и embed-код */}
      <div className="grid gap-4 lg:sticky lg:top-0">
        <section className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className={labelClass}>Live-превью</span>
              <h3 className="text-sm font-semibold text-white">Вид на сайте</h3>
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-black p-1">
              <button
                type="button"
                onClick={() => setPreviewView("panel")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  previewView === "panel" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                Панель
              </button>
              <button
                type="button"
                onClick={() => setPreviewView("launcher")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  previewView === "launcher" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                Кнопка
              </button>
            </div>
          </div>

          {previewView === "panel" ? (
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400">
                  {liveTest ? "Живой тест (реальная сессия)" : "Режим превью (без расхода SC)"}
                </span>
                <button
                  type="button"
                  disabled={!canRunLiveTest}
                  onClick={() => setLiveTest((current) => !current)}
                  className="font-semibold text-strike transition-opacity hover:underline disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {liveTest ? "Переключить в макет" : "Живой тест"}
                </button>
              </div>
              {!canRunLiveTest && agentId ? (
                <p className="text-[11px] text-zinc-500">
                  {hasUnsavedChanges
                    ? "Сохраните изменения, чтобы протестировать виджет вживую."
                    : "Включите виджет для живого теста."}
                </p>
              ) : null}

              <div className="h-[460px] w-full">
                <VoiceSpherePlayer
                  key={`${liveTest ? "live" : "mock"}-${agentId ?? "draft"}`}
                  previewMode={!liveTest}
                  onClose={() => setPreviewView("launcher")}
                  settings={{
                    agentId: agentId ?? "preview",
                    title: config.widget_title,
                    subtitle: config.widget_subtitle,
                    theme: config.widget_theme,
                    accentColor: config.widget_accent_color,
                    sphereColor: config.widget_sphere_color,
                    greetingText: config.greeting_text,
                    chips: config.widget_chips,
                    allowTextInput: config.widget_allow_text_input,
                    allowInterruptions: config.allow_interruptions,
                    silenceTimeoutMs: config.silence_timeout_ms,
                    idleTimeoutSec: config.idle_timeout_sec,
                    maxSessionSeconds: config.max_session_seconds,
                    language: config.language,
                    voiceId: config.voice_id,
                    ttsModel: config.tts_model,
                    speechPreset: matchVoiceSpeechPreset(config),
                    thinkingFillers: config.thinking_fillers,
                    backchanneling: config.backchanneling,
                    silenceReengage: config.silence_reengage,
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="flex h-56 flex-col justify-end rounded-2xl border border-zinc-800 bg-[radial-gradient(circle_at_top,#18181b,#09090b)] p-4">
              <div className={`flex w-full ${PREVIEW_ALIGN[config.widget_position]}`}>
                <button
                  type="button"
                  onClick={() => setPreviewView("panel")}
                  className={`flex items-center gap-2.5 rounded-full text-white shadow-xl transition-transform hover:scale-105 ${
                    config.widget_launcher_label.trim() ? "h-14 pr-5 pl-2.5" : "size-14 justify-center"
                  }`}
                  style={{
                    background: `radial-gradient(circle at 30% 30%, ${config.widget_sphere_color}, ${config.widget_accent_color})`,
                    boxShadow: `0 10px 28px -6px ${config.widget_accent_color}`,
                  }}
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-black/25">
                    <Mic className="size-4" strokeWidth={2.2} />
                  </span>
                  {config.widget_launcher_label.trim() ? (
                    <span className="max-w-[160px] truncate text-sm font-semibold">
                      {config.widget_launcher_label}
                    </span>
                  ) : null}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className={cardClass}>
          <div>
            <span className={labelClass}>Установка</span>
            <h3 className="text-sm font-semibold text-white">Код вставки на сайт</h3>
          </div>

          {!agentId ? (
            <div className="grid gap-3 rounded-xl border border-dashed border-zinc-700 bg-black p-4">
              <p className="text-xs leading-5 text-zinc-400">
                Сохраните голосового агента, чтобы получить уникальный <code className="text-zinc-200">&lt;script&gt;</code> для установки.
              </p>
              <Button type="button" size="sm" disabled={saving} onClick={() => void onSaveAgent()}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                Сохранить и получить код
              </Button>
            </div>
          ) : (
            <div className="grid gap-3">
              <pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-black p-3 font-mono text-[11px] leading-5 text-zinc-200">
                {embedCode}
              </pre>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => void copyEmbedCode()}>
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copied ? "Скопировано" : "Скопировать <script>"}
                </Button>
                <a
                  href={directUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-800 bg-black px-3 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white"
                >
                  <ExternalLink className="size-3.5" />
                  Открыть виджет
                </a>
              </div>
              <p className="text-[11px] leading-4 text-zinc-500">
                Вставьте тег перед закрывающим <code className="text-zinc-300">&lt;/body&gt;</code>. Не забудьте указать домен сайта в{" "}
                <code className="text-zinc-300">allowed_domains</code>.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function ColorPickerField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <span className={labelClass}>{label}</span>
      <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-black px-2.5 py-1.5">
        <input
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-7 w-9 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
        />
        <input
          type="text"
          value={value}
          maxLength={7}
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-white outline-none"
        />
      </div>
    </label>
  );
}
