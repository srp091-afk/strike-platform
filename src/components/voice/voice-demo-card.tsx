"use client";

import {
  Check,
  Copy,
  ExternalLink,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { activeAccountHeader } from "@/lib/active-account";
import {
  buildEnableDemoPatch,
  buildRegeneratedDemoPatch,
  isDemoLinkExpired,
} from "@/lib/voice/demo-utils";
import {
  normalizeDemoSlug,
  validateDemoSlug,
  VOICE_DEMO_ACCENT_PRESETS,
  type VoiceDemoConfig,
} from "@/lib/voice/types";

const fieldClass =
  "w-full rounded-xl border border-zinc-800 bg-black px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-zinc-600 hover:border-zinc-700 focus:border-white";
const labelClass = "text-[10px] font-semibold uppercase tracking-widest text-zinc-400";
const cardClass = "grid gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-4";

const EXPIRY_DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const EXPIRY_PRESETS: Array<{ label: string; hours: number | null }> = [
  { label: "24 часа", hours: 24 },
  { label: "3 дня", hours: 24 * 3 },
  { label: "7 дней", hours: 24 * 7 },
  { label: "30 дней", hours: 24 * 30 },
  { label: "Бессрочно", hours: null },
];

function formatExpiry(iso: string | null): string {
  if (!iso) return "Бессрочно";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "Бессрочно" : EXPIRY_DATE_FORMAT.format(date);
}

function computeExpiryIso(hours: number | null): string | null {
  if (hours === null) return null;
  return new Date(Date.now() + hours * 3600_000).toISOString();
}

export function VoiceDemoCard({
  agentId,
  demo,
  demoUsedSeconds,
  hasUnsavedChanges,
  saving = false,
  onChange,
  onSaveDemo,
  onSaveChanges,
}: {
  agentId: string | null;
  demo: VoiceDemoConfig;
  demoUsedSeconds: number;
  hasUnsavedChanges: boolean;
  saving?: boolean;
  onChange: (patch: Partial<VoiceDemoConfig>) => void;
  onSaveDemo?: (nextDemo: VoiceDemoConfig) => Promise<boolean>;
  onSaveChanges?: () => Promise<boolean>;
}) {
  const [questionInput, setQuestionInput] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [customHex, setCustomHex] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.strikeplatform.io";
  const currentSlug = demo.slug.trim();
  const slugValidation = currentSlug ? validateDemoSlug(currentSlug) : null;
  const demoUrl = currentSlug ? `${origin}/demo/${currentSlug}` : "";
  const demoExpired = isDemoLinkExpired(demo.expiresAt);

  const usedMinutes = Number((Math.max(0, demoUsedSeconds) / 60).toFixed(1));
  const displayUsedMinutes = demo.usageResetAt ? 0 : usedMinutes;

  function handleToggleEnabled(enabled: boolean) {
    if (enabled) {
      onChange(buildEnableDemoPatch(demo));
      return;
    }
    onChange({ enabled: false });
  }

  async function handleRegenerateSlug() {
    const wasExpired = isDemoLinkExpired(demo.expiresAt);
    const patch = buildRegeneratedDemoPatch(demo);
    const nextDemo: VoiceDemoConfig = { ...demo, ...patch };
    onChange(patch);
    setConfirmRegen(false);

    if (agentId && !hasUnsavedChanges && onSaveDemo) {
      setRegenerating(true);
      try {
        const saved = await onSaveDemo(nextDemo);
        if (saved) {
          toast.success(
            wasExpired
              ? "Новая демо-ссылка сохранена, истёкший срок сброшен (бессрочно)."
              : "Новая демо-ссылка сохранена и готова к открытию.",
          );
          return;
        }
      } finally {
        setRegenerating(false);
      }
    }

    toast.success(
      wasExpired
        ? "Новая демо-ссылка сгенерирована, истёкший срок сброшен. Нажмите «Сохранить»."
        : "Новая демо-ссылка сгенерирована. Не забудьте сохранить изменения.",
    );
  }

  async function handleCopyUrl() {
    if (!demoUrl) return;
    try {
      await navigator.clipboard.writeText(demoUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.success("Демо-ссылка скопирована");
    } catch {
      toast.error("Не удалось скопировать ссылку");
    }
  }

  function addQuestion() {
    const trimmed = questionInput.trim().slice(0, 120);
    if (!trimmed) return;
    if (demo.suggestedQuestions.length >= 4) {
      toast.error("Можно добавить не более 4 быстрых вопросов.");
      return;
    }
    if (demo.suggestedQuestions.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
      setQuestionInput("");
      return;
    }
    onChange({ suggestedQuestions: [...demo.suggestedQuestions, trimmed] });
    setQuestionInput("");
  }

  function removeQuestion(index: number) {
    onChange({
      suggestedQuestions: demo.suggestedQuestions.filter((_, idx) => idx !== index),
    });
  }

  function applyExpiryHours(hours: number | null) {
    onChange({ expiresAt: computeExpiryIso(hours) });
  }

  async function handleLogoFileChange(file: File | null) {
    if (!file || !agentId) return;
    setUploadingLogo(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const headers = new Headers();
      const accountId = activeAccountHeader();
      if (accountId) headers.set("x-account-id", accountId);

      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/demo-logo`, {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!response.ok || !payload?.url) {
        toast.error(payload?.error ?? "Не удалось загрузить логотип.");
        return;
      }
      onChange({ logoUrl: payload.url });
      toast.success("Логотип загружен");
    } catch {
      toast.error("Ошибка загрузки логотипа.");
    } finally {
      setUploadingLogo(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const displayedHex = demo.accentColor;
  const hexInputValue = customHex ?? demo.accentColor;

  return (
    <section className={cardClass}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2.5">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-strike" />
          <div>
            <h3 className="text-sm font-semibold text-white">Публичная демо-ссылка для клиента</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Персональная страница со сферой, логотипом клиента и лимитами минут для быстрого показа без кода.
            </p>
          </div>
        </div>
        <Switch
          checked={demo.enabled}
          onCheckedChange={handleToggleEnabled}
          aria-label="Включить публичное демо"
        />
      </div>

      {demo.enabled ? (
        <div className="grid gap-4 border-t border-zinc-800 pt-4">
          {/* Ссылка и управление slug */}
          <div className="grid gap-2">
            <span className={labelClass}>Адрес демо-страницы</span>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center rounded-xl border border-zinc-800 bg-black px-3 py-2 text-xs">
                <span className="hidden shrink-0 select-none text-zinc-500 sm:inline">{origin}/demo/</span>
                <span className="shrink-0 select-none text-zinc-500 sm:hidden">/demo/</span>
                <input
                  type="text"
                  value={demo.slug}
                  maxLength={48}
                  placeholder="client-demo"
                  onChange={(event) => onChange({ slug: normalizeDemoSlug(event.target.value) })}
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs text-white outline-none placeholder:text-zinc-600"
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!demoUrl || Boolean(slugValidation && !slugValidation.ok)}
                onClick={() => void handleCopyUrl()}
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? "Скопировано" : "Копировать"}
              </Button>
              {demoUrl && !hasUnsavedChanges && agentId && (!slugValidation || slugValidation.ok) ? (
                <a
                  href={demoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-800 bg-black px-3 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white"
                >
                  <ExternalLink className="size-3.5" />
                  Открыть
                </a>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled
                  title="Сохраните агента, чтобы открыть актуальную демо-ссылку"
                >
                  <ExternalLink className="size-3.5" />
                  Открыть
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={regenerating || saving}
                onClick={() => setConfirmRegen((prev) => !prev)}
                title="Перегенерировать ссылку"
              >
                {regenerating ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                Перегенерировать
              </Button>
            </div>

            {slugValidation && !slugValidation.ok ? (
              <p className="text-xs text-red-400">{slugValidation.error}</p>
            ) : hasUnsavedChanges ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-amber-500">
                  Есть несохранённые изменения — сохраните агента, чтобы новая ссылка заработала.
                </p>
                {onSaveChanges ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving || regenerating}
                    onClick={() => void onSaveChanges()}
                  >
                    {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    Сохранить
                  </Button>
                ) : null}
              </div>
            ) : demoExpired ? (
              <p className="text-xs text-red-400">
                Срок действия этой ссылки истёк — выберите новый срок ниже или нажмите «Перегенерировать».
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                <Link2 className="size-3 shrink-0" />
                <span className="truncate font-mono">{demoUrl || `${origin}/demo/...`}</span>
              </p>
            )}

            {confirmRegen ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3 py-2 text-xs text-neutral-900">
                <span>Старая ссылка сразу перестанет работать. Перегенерировать адрес?</span>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" disabled={regenerating || saving} onClick={() => void handleRegenerateSlug()}>
                    Подтвердить
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setConfirmRegen(false)}>
                    Отмена
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Тема и цвет акцента */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <span className={labelClass}>Тема страницы</span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { value: "dark", label: "Тёмная" },
                    { value: "light", label: "Светлая" },
                  ] as const
                ).map((item) => {
                  const active = demo.theme === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => onChange({ theme: item.value })}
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

            <div className="grid gap-1.5">
              <span className={labelClass}>Акцентный цвет (сфера и кнопка)</span>
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-black px-2.5 py-1.5">
                {VOICE_DEMO_ACCENT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-label={`Выбрать цвет ${preset}`}
                    onClick={() => {
                      setCustomHex(null);
                      onChange({ accentColor: preset });
                    }}
                    className={`size-5 shrink-0 rounded-full border transition-transform ${
                      demo.accentColor.toUpperCase() === preset.toUpperCase()
                        ? "scale-110 border-white ring-2 ring-white/40"
                        : "border-white/20 hover:scale-105"
                    }`}
                    style={{ backgroundColor: preset }}
                  />
                ))}
                <input
                  type="color"
                  aria-label="Свой цвет акцента"
                  value={displayedHex}
                  onChange={(event) => {
                    const next = event.target.value.toUpperCase();
                    setCustomHex(null);
                    onChange({ accentColor: next });
                  }}
                  className="ml-auto h-6 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <input
                  type="text"
                  aria-label="HEX код цвета"
                  value={hexInputValue}
                  maxLength={7}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (/^#[0-9a-fA-F]{6}$/.test(next.trim())) {
                      setCustomHex(null);
                      onChange({ accentColor: next.trim().toUpperCase() });
                    } else {
                      setCustomHex(next);
                    }
                  }}
                  onBlur={() => setCustomHex(null)}
                  className="w-[70px] bg-transparent font-mono text-xs text-white outline-none"
                />
              </div>
            </div>
          </div>

          {/* Брендинг клиента */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5">
              <span className={labelClass}>Название компании / заголовок</span>
              <input
                type="text"
                className={fieldClass}
                value={demo.brandName}
                maxLength={120}
                placeholder="Например: Клиника «МедЛайн»"
                onChange={(event) => onChange({ brandName: event.target.value })}
              />
            </label>

            <div className="grid gap-1.5">
              <span className={labelClass}>Логотип клиента</span>
              <div className="flex items-center gap-2">
                {demo.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={demo.logoUrl}
                    alt="Логотип"
                    className="h-10 w-10 shrink-0 rounded-xl border border-zinc-800 bg-black object-contain p-1"
                  />
                ) : null}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                  className="hidden"
                  onChange={(event) => void handleLogoFileChange(event.target.files?.[0] ?? null)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!agentId || uploadingLogo}
                  onClick={() => fileInputRef.current?.click()}
                  title={!agentId ? "Сначала сохраните агента" : "Загрузить логотип"}
                >
                  {uploadingLogo ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />}
                  {uploadingLogo ? "Загрузка..." : "Загрузить"}
                </Button>
                {demo.logoUrl ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onChange({ logoUrl: null })}
                    title="Удалить логотип"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                ) : null}
              </div>
              {!agentId ? (
                <p className="text-[11px] text-zinc-500">Загрузка файла доступна после создания агента.</p>
              ) : null}
            </div>
          </div>

          {/* Быстрые вопросы */}
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className={labelClass}>Быстрые вопросы под сферой (до 4)</span>
                <p className="text-[11px] text-zinc-500">Оставьте пустым, чтобы скрыть подсказки.</p>
              </div>
              <span className="text-xs tabular-nums text-zinc-500">{demo.suggestedQuestions.length}/4</span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                className={fieldClass}
                value={questionInput}
                maxLength={120}
                placeholder="Например: Какие услуги и цены?"
                onChange={(event) => setQuestionInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addQuestion();
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                onClick={addQuestion}
                disabled={demo.suggestedQuestions.length >= 4}
              >
                <Plus className="size-4" />
                Добавить
              </Button>
            </div>

            {demo.suggestedQuestions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {demo.suggestedQuestions.map((q, index) => (
                  <span
                    key={`${q}-${index}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-black px-3 py-1 text-xs text-zinc-200"
                  >
                    <span className="max-w-[240px] truncate">{q}</span>
                    <button
                      type="button"
                      onClick={() => removeQuestion(index)}
                      aria-label={`Удалить вопрос ${q}`}
                      className="text-zinc-500 hover:text-white"
                    >
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {/* Защита баланса (лимиты демо) */}
          <div className="grid gap-3 rounded-xl border border-zinc-800 bg-black p-3.5">
            <div>
              <h4 className="text-xs font-semibold text-white">Защита баланса (лимиты демо)</h4>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                После истечения срока или лимита минут страница автоматически закроет запуск новых звонков.
              </p>
            </div>

            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={labelClass}>Срок действия ссылки</span>
                {demoExpired ? (
                  <span className="text-[11px] font-semibold text-red-400">
                    Срок истёк: {formatExpiry(demo.expiresAt)}
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-zinc-300">
                    {demo.expiresAt ? `Истекает: ${formatExpiry(demo.expiresAt)}` : "Без ограничения по дате"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {EXPIRY_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyExpiryHours(preset.hours)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      preset.hours === null && demo.expiresAt === null
                        ? "border-white bg-white text-black"
                        : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <span className={labelClass}>Общий лимит минут</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={demo.maxTotalMinutes ?? ""}
                    placeholder="15"
                    onChange={(event) => {
                      const raw = event.target.value;
                      if (!raw.trim()) {
                        onChange({ maxTotalMinutes: null });
                        return;
                      }
                      const parsed = Math.min(10000, Math.max(1, Math.round(Number(raw) || 15)));
                      onChange({ maxTotalMinutes: parsed });
                    }}
                    className={fieldClass}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onChange({ usageResetAt: new Date().toISOString() })}
                    title="Сбросить счётчик израсходованных минут"
                  >
                    <RotateCcw className="size-3.5" />
                    Сбросить
                  </Button>
                </div>
                <p className="text-[11px] tabular-nums text-zinc-400">
                  Использовано {displayUsedMinutes.toFixed(1)}{" "}
                  {demo.maxTotalMinutes ? `из ${demo.maxTotalMinutes} мин` : "мин (без лимита)"}
                </p>
              </div>

              <label className="grid gap-1.5">
                <span className={labelClass}>Макс. длительность одного звонка (мин)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={demo.maxSessionMinutes ?? ""}
                  placeholder="5"
                  onChange={(event) => {
                    const raw = event.target.value;
                    if (!raw.trim()) {
                      onChange({ maxSessionMinutes: null });
                      return;
                    }
                    const parsed = Math.min(30, Math.max(1, Math.round(Number(raw) || 5)));
                    onChange({ maxSessionMinutes: parsed });
                  }}
                  className={fieldClass}
                />
                <span className="text-[11px] text-zinc-500">От 1 до 30 минут на одну сессию.</span>
              </label>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
