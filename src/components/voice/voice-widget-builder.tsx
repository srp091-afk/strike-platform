"use client";

import { AlertTriangle, Check, Copy, ExternalLink, Globe, Loader2, Plus, RefreshCw, ShieldCheck, Sparkles, Trash2, UploadCloud, X } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { VoiceHookBubble, VoiceLauncherButton } from "@/components/voice/voice-avatar-stage";
import { VoiceDemoCard } from "@/components/voice/voice-demo-card";
import { VoiceSpherePlayer } from "@/components/voice/voice-sphere-player";
import { activeAccountHeader } from "@/lib/active-account";
import { AI_AVATARS } from "@/lib/sites/ai-avatars";
import { buildApplyHookVariantPatch } from "@/lib/voice/hook-generator";
import {
  matchVoiceSpeechPreset,
  normalizeAllowedDomain,
  VOICE_WIDGET_POSITIONS,
  type VoiceAgentConfig,
  type VoiceHookTone,
  type VoiceHookVariant,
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
  "bottom-left": "items-start",
  "bottom-center": "items-center",
  "bottom-right": "items-end",
};

export function VoiceWidgetBuilder({
  agentId,
  draftName,
  draftInstructions,
  demoUsedSeconds = 0,
  hasUnsavedChanges,
  saving,
  config,
  onChange,
  onSaveAgent,
  onSaveDemo,
}: {
  agentId: string | null;
  draftName?: string;
  draftInstructions?: string;
  demoUsedSeconds?: number;
  hasUnsavedChanges: boolean;
  saving: boolean;
  config: VoiceAgentConfig;
  onChange: (patch: Partial<VoiceAgentConfig>) => void;
  onSaveAgent: () => Promise<string | null>;
  onSaveDemo?: (nextDemo: VoiceAgentConfig["demo"]) => Promise<boolean>;
}) {
  const [chipInput, setChipInput] = useState("");
  const [domainInput, setDomainInput] = useState("");
  const [previewView, setPreviewView] = useState<"panel" | "launcher">("panel");
  const [liveTest, setLiveTest] = useState(false);
  const [copied, setCopied] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [syncDemoToken, setSyncDemoToken] = useState(0);
  const [hookTone, setHookTone] = useState<VoiceHookTone>("expert");
  const [generatingHooks, setGeneratingHooks] = useState(false);
  const [hookVariants, setHookVariants] = useState<VoiceHookVariant[]>([]);
  const [applyVariantLauncherLabel, setApplyVariantLauncherLabel] = useState(false);
  const [hookPreviewKey, setHookPreviewKey] = useState(0);
  const [hookPreviewTypingOverride, setHookPreviewTypingOverride] = useState<boolean | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  function replayHookPreview(useTypingIntro?: boolean) {
    setHookPreviewTypingOverride(typeof useTypingIntro === "boolean" ? useTypingIntro : null);
    setHookPreviewKey((current) => current + 1);
  }

  async function handleGenerateHooks() {
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента, чтобы сгенерировать хуки.");
      return;
    }
    setGeneratingHooks(true);
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      const accountId = activeAccountHeader();
      if (accountId) headers.set("x-account-id", accountId);

      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/generate-hooks`, {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({
          tone: hookTone,
          draftInstructions,
          draftName,
          draftGreeting: config.greeting_text,
          draftTitle: config.widget_title,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        variants?: VoiceHookVariant[];
        error?: string;
      } | null;
      if (!response.ok || !Array.isArray(payload?.variants) || payload.variants.length === 0) {
        toast.error(payload?.error ?? "Не удалось сгенерировать варианты хуков.");
        return;
      }
      setHookVariants(payload.variants);
      toast.success("Сгенерировано 4 варианта хука");
    } catch {
      toast.error("Не удалось сгенерировать варианты хуков.");
    } finally {
      setGeneratingHooks(false);
    }
  }

  function applyHookVariant(variant: VoiceHookVariant) {
    onChange(buildApplyHookVariantPatch(variant, { applyLauncherLabel: applyVariantLauncherLabel }));
    setPreviewView("launcher");
    replayHookPreview();
    toast.success(`Применён вариант «${variant.angle}»`);
  }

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

  async function handleAvatarFileChange(file: File | null) {
    if (!file) return;
    if (!agentId) {
      toast.error("Сначала сохраните голосового агента, чтобы загрузить своё фото.");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error("Файл слишком большой: максимум 4 МБ.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type.toLowerCase())) {
      toast.error("Поддерживаются только PNG, JPG или WebP.");
      return;
    }

    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const headers = new Headers();
      const accountId = activeAccountHeader();
      if (accountId) headers.set("x-account-id", accountId);

      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/avatar`, {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!response.ok || !payload?.url) {
        toast.error(payload?.error ?? "Не удалось загрузить аватар.");
        return;
      }
      onChange({ visual_mode: "avatar", avatar_url: payload.url });
      toast.success("Аватар загружен. Не забудьте сохранить изменения.");
    } catch {
      toast.error("Не удалось загрузить аватар.");
    } finally {
      setUploadingAvatar(false);
    }
  }

  const isPresetAvatar = Boolean(config.avatar_url && AI_AVATARS.some((item) => item.previewImageUrl === config.avatar_url));
  const hasCustomAvatar = Boolean(config.avatar_url && !isPresetAvatar);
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
          saving={saving}
          onChange={(patch) => onChange({ demo: { ...config.demo, ...patch } })}
          onSaveDemo={onSaveDemo}
          onSaveChanges={async () => Boolean(await onSaveAgent())}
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

          <div className="grid gap-2">
            <span className={labelClass}>Образ ассистента</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "orb", label: "3D-сфера" },
                  { value: "avatar", label: "Аватар" },
                ] as const
              ).map((mode) => {
                const active = config.visual_mode === mode.value;
                return (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => {
                      if (mode.value === "avatar" && !config.avatar_url) {
                        onChange({
                          visual_mode: "avatar",
                          avatar_url: AI_AVATARS[0]?.previewImageUrl ?? null,
                        });
                      } else {
                        onChange({ visual_mode: mode.value });
                      }
                    }}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
          </div>

          {config.visual_mode === "avatar" ? (
            <div className="grid gap-3 rounded-xl border border-zinc-800 bg-black/60 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={labelClass}>Готовые консультанты или своё фото</span>
                <div className="flex items-center gap-2">
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      event.target.value = "";
                      void handleAvatarFileChange(file);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={uploadingAvatar}
                    onClick={() => {
                      if (!agentId) {
                        toast.error("Сначала сохраните голосового агента, чтобы загрузить своё фото.");
                        return;
                      }
                      avatarInputRef.current?.click();
                    }}
                  >
                    {uploadingAvatar ? <Loader2 className="size-3.5 animate-spin" /> : <UploadCloud className="size-3.5" />}
                    {uploadingAvatar ? "Загружаем…" : "Загрузить своё фото"}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {AI_AVATARS.map((avatar) => {
                  const selected = config.avatar_url === avatar.previewImageUrl;
                  return (
                    <button
                      key={avatar.id}
                      type="button"
                      onClick={() => onChange({ visual_mode: "avatar", avatar_url: avatar.previewImageUrl })}
                      title={`${avatar.name} · ${avatar.styleTag}`}
                      className={`group flex flex-col items-center gap-1.5 rounded-xl border p-2 text-center transition-all ${
                        selected
                          ? "border-strike bg-strike/10 text-white ring-1 ring-strike/40"
                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      <span className="relative block size-11 overflow-hidden rounded-full border border-zinc-700">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={avatar.previewImageUrl}
                          alt={avatar.name}
                          className="size-full object-cover object-center transition-transform duration-200 group-hover:scale-105"
                        />
                      </span>
                      <span className="w-full truncate text-[11px] font-medium leading-tight">
                        {avatar.name.split(" ")[0]}
                      </span>
                    </button>
                  );
                })}
              </div>

              {hasCustomAvatar && config.avatar_url ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={config.avatar_url}
                      alt="Загруженный аватар"
                      className="size-9 shrink-0 rounded-full border border-zinc-700 object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">Загруженное фото</p>
                      <p className="truncate text-[11px] text-zinc-400">Используется как портрет ассистента</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChange({ avatar_url: AI_AVATARS[0]?.previewImageUrl ?? null })}
                    className="shrink-0 text-xs font-medium text-zinc-400 transition-colors hover:text-white"
                  >
                    Сбросить
                  </button>
                </div>
              ) : null}

              <label className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs font-medium text-zinc-300">Показывать аватар на кнопке лаунчера</span>
                <Switch
                  checked={config.show_avatar_on_launcher}
                  onCheckedChange={(show_avatar_on_launcher) => onChange({ show_avatar_on_launcher })}
                  aria-label="Показывать аватар на кнопке лаунчера"
                />
              </label>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <ColorPickerField
              label={config.visual_mode === "avatar" ? "Цвет свечения / ореола" : "Цвет 3D-сферы"}
              value={config.widget_sphere_color}
              onChange={(widget_sphere_color) => onChange({ widget_sphere_color })}
            />
            <ColorPickerField
              label="Цвет акцента и кнопки"
              value={config.widget_accent_color}
              onChange={(widget_accent_color) => onChange({ widget_accent_color })}
            />
          </div>

          <div className="grid gap-2">
            <span className={labelClass}>Стиль кнопки</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: "accent", label: "Акцентная" },
                  { value: "dark_glass", label: "Тёмное стекло" },
                  { value: "light", label: "Светлая" },
                ] as const
              ).map((item) => {
                const active = config.launcher_style === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => onChange({ launcher_style: item.value })}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2">
            <span className={labelClass}>Анимация кнопки</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  { value: "none", label: "Нет" },
                  { value: "equalizer", label: "Эквалайзер" },
                  { value: "shimmer", label: "Блик" },
                  { value: "pulse", label: "Пульс" },
                ] as const
              ).map((item) => {
                const active = config.launcher_animation === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => onChange({ launcher_animation: item.value })}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2">
            <span className={labelClass}>Стиль сообщений</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: "soft", label: "Мягкий" },
                  { value: "user_accent", label: "Акцент клиента" },
                  { value: "assistant_accent", label: "Выделение ИИ" },
                ] as const
              ).map((item) => {
                const active = config.bubble_style === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => onChange({ bubble_style: item.value })}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs leading-5 text-zinc-400">
              {config.dialog_mode === "hybrid"
                ? "Управляет оформлением пузырей в ленте чата: по умолчанию спокойный нейтральный стиль, а акцент остаётся на кнопках и ссылках."
                : "Применяется в режиме «Голос + Чат» (включается ниже в блоке «Поведение»)."}
            </p>
          </div>
        </section>

        <section className={cardClass}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">Всплывающий хук и ИИ-генератор</h3>
              <p className="text-xs text-zinc-400">
                Облачко над кнопкой с конкретной выгодой повышает открытия виджета на сайте.
              </p>
            </div>
            <Switch
              checked={config.hook_enabled}
              onCheckedChange={(hook_enabled) => {
                onChange({ hook_enabled });
                if (hook_enabled) {
                  setPreviewView("launcher");
                  replayHookPreview();
                }
              }}
              aria-label="Показывать хук над кнопкой"
            />
          </div>

          <div className="grid gap-3 rounded-xl border border-zinc-800 bg-black/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-black p-1">
                {(
                  [
                    { value: "expert", label: "Экспертный" },
                    { value: "friendly", label: "Дружелюбный" },
                    { value: "sales", label: "Продающий" },
                  ] as const
                ).map((toneOption) => {
                  const active = hookTone === toneOption.value;
                  return (
                    <button
                      key={toneOption.value}
                      type="button"
                      onClick={() => setHookTone(toneOption.value)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        active ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      {toneOption.label}
                    </button>
                  );
                })}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={generatingHooks}
                onClick={() => void handleGenerateHooks()}
              >
                {generatingHooks ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5 text-strike" />}
                {generatingHooks ? "Генерируем…" : "Сгенерировать 4 варианта с ИИ"}
              </Button>
            </div>

            {hookVariants.length > 0 ? (
              <div className="grid gap-2.5">
                <label className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/70 px-3 py-2">
                  <span className="text-[11px] font-medium text-zinc-300">Также подставлять подпись кнопки</span>
                  <Switch
                    checked={applyVariantLauncherLabel}
                    onCheckedChange={setApplyVariantLauncherLabel}
                    aria-label="Также подставлять подпись кнопки"
                  />
                </label>

                <div className="grid gap-2 sm:grid-cols-2">
                  {hookVariants.map((variant, index) => (
                    <div
                      key={`${variant.angle}-${index}`}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-3"
                    >
                      <div className="grid gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full bg-strike/15 px-2 py-0.5 text-[10px] font-semibold text-strike">
                            {variant.angle}
                          </span>
                          {applyVariantLauncherLabel ? (
                            <span className="truncate text-[10.5px] font-medium text-zinc-400">
                              Кнопка: «{variant.launcher_label}»
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs font-medium leading-snug text-white">{variant.hook_text}</p>
                        <p className="text-[11px] leading-snug text-zinc-400">{variant.hook_subtext}</p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 w-full text-[11px]"
                        onClick={() => applyHookVariant(variant)}
                      >
                        Применить
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-[11px] leading-4 text-zinc-500">
                ИИ изучит инструкцию агента и базу знаний, чтобы предложить 4 конверсионных варианта хука без шаблонных фраз (ваша подпись кнопки не перезаписывается).
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <span className={labelClass}>Стиль облачка</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "classic", label: "Классический" },
                  { value: "minimal", label: "Минимал без хвостика" },
                ] as const
              ).map((item) => {
                const active = config.hook_style === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      onChange({ hook_style: item.value });
                      if (config.hook_enabled && config.hook_text.trim()) {
                        setPreviewView("launcher");
                        replayHookPreview(false);
                      }
                    }}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="grid gap-1.5">
            <span className={labelClass}>Текст хука</span>
            <input
              className={fieldClass}
              value={config.hook_text}
              maxLength={120}
              placeholder="Например: Подберу решение под ваш бюджет и сроки за 30 секунд"
              onChange={(event) => onChange({ hook_text: event.target.value })}
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_130px]">
            <label className="grid gap-1.5">
              <span className={labelClass}>Микро-подсказка снизу</span>
              <input
                className={fieldClass}
                value={config.hook_subtext}
                maxLength={70}
                placeholder="Голосом или текстом • ответ сразу"
                onChange={(event) => onChange({ hook_subtext: event.target.value })}
              />
            </label>
            <label className="grid gap-1.5">
              <span className={labelClass}>Задержка (сек)</span>
              <input
                type="number"
                min={0}
                max={30}
                className={fieldClass}
                value={config.hook_delay_sec}
                onChange={(event) =>
                  onChange({ hook_delay_sec: Math.min(30, Math.max(0, Math.round(Number(event.target.value) || 0))) })
                }
              />
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label
              className={`flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-black/50 px-3 py-2 ${
                config.hook_style === "minimal" ? "opacity-55" : ""
              }`}
            >
              <span className="text-xs text-zinc-300">Взмах ладони 👋 при появлении</span>
              <Switch
                checked={config.hook_show_wave}
                disabled={config.hook_style === "minimal"}
                onCheckedChange={(hook_show_wave) => {
                  onChange({ hook_show_wave });
                  if (hook_show_wave && config.hook_enabled) {
                    setPreviewView("launcher");
                    replayHookPreview(false);
                  }
                }}
                aria-label="Взмах ладони при появлении хука"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-black/50 px-3 py-2">
              <span className="text-xs text-zinc-300">Эффект «печатает…»</span>
              <Switch
                checked={config.hook_typing_intro}
                onCheckedChange={(hook_typing_intro) => {
                  onChange({ hook_typing_intro });
                  if (!hook_typing_intro) {
                    setHookPreviewTypingOverride(null);
                  } else if (config.hook_enabled) {
                    setPreviewView("launcher");
                    replayHookPreview(true);
                  }
                }}
                aria-label="Эффект печатает перед текстом хука"
              />
            </label>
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

          <div className="grid gap-2">
            <span className={labelClass}>Режим окна</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "stage", label: "Только голос (сцена)" },
                  { value: "hybrid", label: "Голос + Чат" },
                ] as const
              ).map((mode) => {
                const active = config.dialog_mode === mode.value;
                return (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => onChange({ dialog_mode: mode.value })}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs leading-5 text-zinc-400">
              Агент продолжает говорить голосом, а реплики, условия и кликабельные ссылки дублируются в чате.
            </p>
          </div>

          {config.dialog_mode === "hybrid" ? (
            <label className="flex items-center justify-between gap-3">
              <span className="text-sm text-zinc-300">Разрешить клиенту переключать Сцена ↔ Чат</span>
              <Switch
                checked={config.allow_view_switch}
                onCheckedChange={(allow_view_switch) => onChange({ allow_view_switch })}
                aria-label="Разрешить переключение Сцена и Чат"
              />
            </label>
          ) : null}

          <label className="flex items-start justify-between gap-3">
            <div className="grid gap-0.5">
              <span className={`text-sm ${config.dialog_mode === "hybrid" ? "text-zinc-300" : "text-zinc-500"}`}>
                Синхронное появление текста с речью
              </span>
              <span className="text-xs leading-4 text-zinc-400">
                {config.dialog_mode === "hybrid"
                  ? "Слова ассистента в чате плавно проявляются в такт озвучке."
                  : "Слова ассистента в чате плавно проявляются в такт озвучке (доступно в режиме «Голос + Чат»)."}
              </span>
            </div>
            <Switch
              checked={config.sync_text_with_speech}
              disabled={config.dialog_mode !== "hybrid"}
              onCheckedChange={(sync_text_with_speech) => {
                onChange({ sync_text_with_speech });
                if (sync_text_with_speech && config.dialog_mode === "hybrid") {
                  setSyncDemoToken((current) => current + 1);
                }
              }}
              aria-label="Синхронное появление текста с речью"
            />
          </label>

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

              <div className="h-[500px] w-full">
                <VoiceSpherePlayer
                  key={`${liveTest ? "live" : "mock"}-${agentId ?? "draft"}`}
                  previewMode={!liveTest}
                  syncDemoToken={syncDemoToken}
                  onClose={() => setPreviewView("launcher")}
                  settings={{
                    agentId: agentId ?? "preview",
                    title: config.widget_title,
                    subtitle: config.widget_subtitle,
                    theme: config.widget_theme,
                    accentColor: config.widget_accent_color,
                    sphereColor: config.widget_sphere_color,
                    visualMode: config.visual_mode,
                    avatarUrl: config.avatar_url,
                    dialogMode: config.dialog_mode,
                    allowViewSwitch: config.allow_view_switch,
                    bubbleStyle: config.bubble_style,
                    syncTextWithSpeech: config.sync_text_with_speech,
                    speechRate: config.speech_rate,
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
                    ambiencePreset: config.ambience_preset,
                    ambienceVolume: config.ambience_volume,
                    foleyTypingThinking: config.foley_typing_thinking,
                    foleyTypingNotes: config.foley_typing_notes,
                    foleyActionClick: config.foley_action_click,
                    foleyCallConnect: config.foley_call_connect,
                  }}
                />
              </div>
            </div>
          ) : (
            <div
              className={`relative flex h-72 flex-col justify-end rounded-2xl border p-4 ${
                config.widget_theme === "light"
                  ? "studio-ink border-zinc-200 bg-gradient-to-b from-zinc-100 to-zinc-200"
                  : "theme-dark border-zinc-800 bg-[radial-gradient(circle_at_top,#18181b,#09090b)]"
              }`}
            >
              {config.hook_enabled && config.hook_text.trim() ? (
                <button
                  type="button"
                  onClick={() => replayHookPreview()}
                  className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-lg border border-zinc-500/25 bg-black/15 px-2 py-1 text-[10px] font-medium backdrop-blur-xs transition-opacity hover:opacity-80"
                  title="Повторить анимацию появления хука"
                >
                  <RefreshCw className="size-2.5" />
                  Повторить хук
                </button>
              ) : null}
              <div className={`flex w-full flex-col gap-3 ${PREVIEW_ALIGN[config.widget_position]}`}>
                <VoiceHookBubble
                  visible={config.hook_enabled && Boolean(config.hook_text.trim())}
                  text={config.hook_text}
                  subtext={config.hook_subtext}
                  hookStyle={config.hook_style}
                  accentColor={config.widget_accent_color}
                  typingIntro={hookPreviewTypingOverride ?? config.hook_typing_intro}
                  replayKey={hookPreviewKey}
                  showWave={config.hook_show_wave}
                  isLight={config.widget_theme === "light"}
                  position={config.widget_position}
                  onOpen={() => setPreviewView("panel")}
                />
                <VoiceLauncherButton
                  label={config.widget_launcher_label}
                  accentColor={config.widget_accent_color}
                  glowColor={config.widget_sphere_color}
                  visualMode={config.visual_mode}
                  avatarUrl={config.avatar_url}
                  showAvatarOnLauncher={config.show_avatar_on_launcher}
                  launcherStyle={config.launcher_style}
                  launcherAnimation={config.launcher_animation}
                  onClick={() => setPreviewView("panel")}
                />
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
