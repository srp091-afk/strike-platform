"use client";

import {
  Check,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mutate as swrMutate } from "swr";

import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { TextDemoSphere, type TextDemoSphereState } from "@/components/demo/text-demo-sphere";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { activeAccountHeader } from "@/lib/active-account";
import { readWidgetSettings, type AgentRecord, type WidgetSettings } from "@/lib/agent-models";
import {
  buildTextDemoUrl,
  DEFAULT_TEXT_DEMO_CONFIG,
  resolvePublicTextDemoConfig,
  TEXT_DEMO_ACCENT_PRESETS,
  TEXT_DEMO_MAX_QUESTIONS,
  type TextDemoConfig,
  type TextDemoSummary,
} from "@/lib/demo/text-demo-config";
import { useI18n } from "@/lib/i18n/locale-provider";
import { normalizeDemoSlug, validateDemoSlug } from "@/lib/voice/types";

const fieldClass =
  "w-full rounded-xl border border-zinc-800 bg-black px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-zinc-600 hover:border-zinc-700 focus:border-white";
const labelClass = "text-[10px] font-semibold uppercase tracking-widest text-zinc-400";
const cardClass = "grid gap-3.5 rounded-2xl border border-zinc-800 bg-zinc-900 p-4";

type LinkLangOption = "auto" | "ru" | "en" | "sk";

export function TextDemoConfigModal({
  agent,
  agentId,
  agentName,
  initialWidgetSettings,
  initialDemo,
  allowWhiteLabel = false,
  onClose,
  onSaved,
}: {
  agent?: AgentRecord | null;
  agentId: string;
  agentName: string;
  initialWidgetSettings?: WidgetSettings;
  initialDemo?: TextDemoSummary | null;
  allowWhiteLabel?: boolean;
  onClose: () => void;
  onSaved?: (summary: TextDemoSummary) => void;
}) {
  useHideSupportWidget(true);
  const { t } = useI18n();
  const baseWidget = useMemo(
    () => initialWidgetSettings ?? readWidgetSettings(agent ? { ...agent } : undefined),
    [agent, initialWidgetSettings],
  );

  const [widgetSettings, setWidgetSettings] = useState<WidgetSettings>(baseWidget);
  const [canWhiteLabel, setCanWhiteLabel] = useState<boolean>(allowWhiteLabel);
  const [demo, setDemo] = useState<TextDemoConfig>(
    initialDemo?.config ?? agent?.textDemo?.config ?? DEFAULT_TEXT_DEMO_CONFIG,
  );
  const [savedSnapshot, setSavedSnapshot] = useState<string>(
    JSON.stringify(initialDemo?.config ?? agent?.textDemo?.config ?? DEFAULT_TEXT_DEMO_CONFIG),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [questionInput, setQuestionInput] = useState("");
  const [customHex, setCustomHex] = useState<string | null>(null);
  const [linkLang, setLinkLang] = useState<LinkLangOption>("auto");
  const [previewState, setPreviewState] = useState<TextDemoSphereState>("idle");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://www.strikeplatform.io";

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    const headers = new Headers();
    const accountId = activeAccountHeader();
    if (accountId) headers.set("x-account-id", accountId);

    void (async () => {
      try {
        const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/demo`, {
          credentials: "same-origin",
          headers,
          cache: "no-store",
        });
        if (!active) return;
        const payload = (await res.json().catch(() => null)) as {
          demo?: TextDemoConfig;
          widgetSettings?: WidgetSettings;
          allowWhiteLabel?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !payload?.demo) {
          setError(payload?.error ?? t("textDemo.loadError"));
          return;
        }
        setDemo(payload.demo);
        setSavedSnapshot(JSON.stringify(payload.demo));
        if (payload.widgetSettings) setWidgetSettings(payload.widgetSettings);
        if (typeof payload.allowWhiteLabel === "boolean") setCanWhiteLabel(payload.allowWhiteLabel);
      } catch {
        if (active) setError(t("textDemo.loadError"));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [agentId, t]);

  function patch(values: Partial<TextDemoConfig>) {
    setDemo((prev) => ({ ...prev, ...values }));
    setError(null);
  }

  const resolved = useMemo(
    () =>
      resolvePublicTextDemoConfig({
        agentName,
        widget: widgetSettings,
        demo,
        allowWhiteLabel: canWhiteLabel,
      }),
    [agentName, canWhiteLabel, demo, widgetSettings],
  );

  const hasUnsavedChanges = useMemo(
    () => JSON.stringify(demo) !== savedSnapshot,
    [demo, savedSnapshot],
  );

  const slugValidation = demo.slug.trim() ? validateDemoSlug(demo.slug) : null;
  const fullUrl = useMemo(
    () => buildTextDemoUrl(origin, demo.slug, linkLang),
    [demo.slug, linkLang, origin],
  );

  async function saveChanges(overridePatch?: Record<string, unknown>, successMessage?: string) {
    setError(null);
    const body = overridePatch ?? {
      enabled: demo.enabled,
      slug: demo.slug,
      title: demo.title,
      subtitle: demo.subtitle,
      avatarUrl: demo.avatarUrl,
      avatarCleared: demo.avatarCleared,
      accentColor: demo.accentColor,
      greeting: demo.greeting,
      suggestedQuestions: demo.suggestedQuestions,
      typingAnimation: demo.typingAnimation,
      showLanguagePicker: demo.showLanguagePicker,
      voiceInputEnabled: demo.voiceInputEnabled,
      hideBranding: canWhiteLabel ? demo.hideBranding : null,
    };

    const headers = new Headers({ "Content-Type": "application/json" });
    const accountId = activeAccountHeader();
    if (accountId) headers.set("x-account-id", accountId);

    const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/demo`, {
      method: "PATCH",
      credentials: "same-origin",
      headers,
      body: JSON.stringify(body),
    });
    const payload = (await res.json().catch(() => null)) as {
      demo?: TextDemoConfig;
      error?: string;
    } | null;

    if (!res.ok || !payload?.demo) {
      setError(payload?.error ?? t("textDemo.saveError"));
      return false;
    }

    setDemo(payload.demo);
    setSavedSnapshot(JSON.stringify(payload.demo));
    onSaved?.({
      enabled: payload.demo.enabled,
      slug: payload.demo.slug,
      config: payload.demo,
    });
    void swrMutate("/api/agents");
    toast.success(successMessage ?? t("textDemo.saveSuccess"));
    return true;
  }

  async function handleSaveClick() {
    setSaving(true);
    try {
      await saveChanges();
    } finally {
      setSaving(false);
    }
  }

  async function handleRegenerate() {
    setRegenerating(true);
    setConfirmRegen(false);
    try {
      await saveChanges(
        {
          enabled: demo.enabled,
          regenerateSlug: true,
        },
        t("textDemo.linkRegenerated"),
      );
    } finally {
      setRegenerating(false);
    }
  }

  async function handleCopy() {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.success(t("textDemo.linkCopied"));
    } catch {
      toast.error(t("textDemo.linkCopyError"));
    }
  }

  async function handleAvatarUpload(file: File | null) {
    if (!file) return;
    setUploadingAvatar(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const headers = new Headers();
      const accountId = activeAccountHeader();
      if (accountId) headers.set("x-account-id", accountId);

      const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/demo/avatar`, {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: formData,
      });
      const payload = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !payload?.url) {
        setError(payload?.error ?? t("textDemo.avatarUploadError"));
        return;
      }
      patch({ avatarUrl: payload.url, avatarCleared: false });
      toast.success(t("textDemo.avatarUploaded"));
    } catch {
      setError(t("textDemo.avatarUploadError"));
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function addQuestion() {
    const trimmed = questionInput.trim().slice(0, 120);
    if (!trimmed) return;
    if (demo.suggestedQuestions.length >= TEXT_DEMO_MAX_QUESTIONS) {
      toast.error(t("textDemo.questionsMaxError"));
      return;
    }
    if (demo.suggestedQuestions.some((q) => q.toLowerCase() === trimmed.toLowerCase())) {
      setQuestionInput("");
      return;
    }
    patch({ suggestedQuestions: [...demo.suggestedQuestions, trimmed] });
    setQuestionInput("");
  }

  function removeQuestion(index: number) {
    patch({
      suggestedQuestions: demo.suggestedQuestions.filter((_, i) => i !== index),
    });
  }

  const effectiveHideBranding =
    demo.hideBranding !== null ? demo.hideBranding : Boolean(widgetSettings.widget_hide_branding);
  const displayedHex = resolved.accentColor;
  const hexInputValue = customHex ?? displayedHex;

  return createPortal(
    <div
      data-channel-dialog=""
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="text-demo-modal-title"
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 text-white shadow-2xl"
      >
        {/* Шапка */}
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800/80 px-6 py-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
              {t("textDemo.modalEyebrow")}
            </p>
            <h2 id="text-demo-modal-title" className="mt-0.5 text-xl font-semibold text-white">
              {t("textDemo.modalTitle")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("textDemo.modalCloseAria")}
            className="grid size-9 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        {/* Контент */}
        <div className="scrollbar-strike min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="flex min-h-[260px] items-center justify-center">
              <Loader2 className="size-6 animate-spin text-zinc-400" />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_350px] lg:items-start">
              {/* Левая колонка: настройки */}
              <div className="grid min-w-0 gap-4">
                {/* Блок ссылки */}
                <section className={cardClass}>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-white">{t("textDemo.enableLabel")}</p>
                      <p className="mt-0.5 text-xs text-zinc-400">{t("textDemo.enableHint")}</p>
                    </div>
                    <Switch
                      checked={demo.enabled}
                      onCheckedChange={(checked) => patch({ enabled: checked })}
                      aria-label={t("textDemo.enableLabel")}
                    />
                  </div>

                  <div className="grid gap-2 border-t border-zinc-800 pt-3">
                    <span className={labelClass}>{t("textDemo.linkLabel")}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex min-w-[200px] flex-1 items-center rounded-xl border border-zinc-800 bg-black px-3 py-2 text-xs">
                        <span className="hidden shrink-0 select-none text-zinc-500 sm:inline">
                          {origin}/demo/
                        </span>
                        <span className="shrink-0 select-none text-zinc-500 sm:hidden">/demo/</span>
                        <input
                          type="text"
                          value={demo.slug}
                          maxLength={48}
                          placeholder={t("textDemo.linkPlaceholder")}
                          onChange={(e) => patch({ slug: normalizeDemoSlug(e.target.value) })}
                          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-white outline-none placeholder:text-zinc-600"
                        />
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!fullUrl || Boolean(slugValidation && !slugValidation.ok)}
                        onClick={() => void handleCopy()}
                      >
                        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        {copied ? t("textDemo.copiedBtn") : t("textDemo.copyBtn")}
                      </Button>

                      {fullUrl && demo.enabled && !hasUnsavedChanges && (!slugValidation || slugValidation.ok) ? (
                        <a
                          href={fullUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-white transition-colors hover:border-zinc-500 hover:bg-zinc-800"
                        >
                          <ExternalLink className="size-3.5" />
                          {t("textDemo.openBtn")}
                        </a>
                      ) : (
                        <Button type="button" size="sm" variant="outline" disabled>
                          <ExternalLink className="size-3.5" />
                          {t("textDemo.openBtn")}
                        </Button>
                      )}

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={regenerating || saving}
                        onClick={() => setConfirmRegen((prev) => !prev)}
                      >
                        {regenerating ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5" />
                        )}
                        {t("textDemo.regenerateBtn")}
                      </Button>
                    </div>

                    {/* Язык ссылки */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-[11px] text-zinc-500">{t("textDemo.linkLangLabel")}:</span>
                      {(["auto", "ru", "en", "sk"] as const).map((code) => {
                        const active = linkLang === code;
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => setLinkLang(code)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              active
                                ? "border-white bg-white text-black"
                                : "border-zinc-800 bg-black text-zinc-400 hover:border-zinc-600 hover:text-white"
                            }`}
                          >
                            {code === "auto" ? t("textDemo.linkLangAuto") : code.toUpperCase()}
                          </button>
                        );
                      })}
                    </div>

                    {slugValidation && !slugValidation.ok ? (
                      <p className="text-xs text-red-400">{t("textDemo.slugInvalidHint")}</p>
                    ) : hasUnsavedChanges ? (
                      <p className="text-[11px] text-amber-400">{t("textDemo.unsavedHint")}</p>
                    ) : null}

                    {confirmRegen ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
                        <span>{t("textDemo.regenerateConfirmText")}</span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={regenerating}
                            onClick={() => void handleRegenerate()}
                          >
                            {t("textDemo.regenerateConfirmBtn")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmRegen(false)}
                          >
                            {t("common.cancel")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </section>

                {/* Внешний вид */}
                <section className={cardClass}>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {t("textDemo.appearanceTitle")}
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-400">{t("textDemo.inheritedHint")}</p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1.5">
                      <span className={labelClass}>{t("textDemo.titleLabel")}</span>
                      <input
                        type="text"
                        className={fieldClass}
                        value={demo.title}
                        maxLength={120}
                        placeholder={resolved.displayName}
                        onChange={(e) => patch({ title: e.target.value })}
                      />
                    </label>

                    <label className="grid gap-1.5">
                      <span className={labelClass}>{t("textDemo.subtitleLabel")}</span>
                      <input
                        type="text"
                        className={fieldClass}
                        value={demo.subtitle}
                        maxLength={160}
                        placeholder={t("textDemo.subtitlePlaceholder")}
                        onChange={(e) => patch({ subtitle: e.target.value })}
                      />
                    </label>
                  </div>

                  {/* Аватар + цвет сферы */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <span className={labelClass}>{t("textDemo.avatarLabel")}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        {resolved.avatarUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolved.avatarUrl}
                            alt={resolved.displayName}
                            className="size-10 shrink-0 rounded-full border border-zinc-700 object-cover"
                          />
                        ) : (
                          <span
                            className="grid size-10 shrink-0 place-items-center rounded-full border border-zinc-700"
                            style={{ backgroundColor: `${resolved.accentColor}30` }}
                          >
                            <Sparkles className="size-4 text-white" />
                          </span>
                        )}
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          className="hidden"
                          onChange={(e) => void handleAvatarUpload(e.target.files?.[0] ?? null)}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={uploadingAvatar}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {uploadingAvatar ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <ImagePlus className="size-3.5" />
                          )}
                          {uploadingAvatar ? t("textDemo.avatarUploading") : t("textDemo.avatarUpload")}
                        </Button>
                        {resolved.avatarUrl ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title={t("textDemo.avatarClear")}
                            onClick={() => patch({ avatarUrl: null, avatarCleared: true })}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        ) : demo.avatarCleared && widgetSettings.widget_avatar_agent ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => patch({ avatarUrl: null, avatarCleared: false })}
                          >
                            <RotateCcw className="size-3.5" />
                            {t("textDemo.avatarResetToWidget")}
                          </Button>
                        ) : null}
                      </div>
                      <span className="text-[11px] text-zinc-500">{t("textDemo.avatarHint")}</span>
                    </div>

                    <div className="grid gap-1.5">
                      <span className={labelClass}>{t("textDemo.accentLabel")}</span>
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-black px-2.5 py-2">
                        {TEXT_DEMO_ACCENT_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            aria-label={preset}
                            onClick={() => {
                              setCustomHex(null);
                              patch({ accentColor: preset });
                            }}
                            className={`size-5 shrink-0 rounded-full border transition-transform ${
                              displayedHex.toUpperCase() === preset.toUpperCase()
                                ? "scale-110 border-white ring-2 ring-white/40"
                                : "border-white/20 hover:scale-105"
                            }`}
                            style={{ backgroundColor: preset }}
                          />
                        ))}
                        <input
                          type="color"
                          value={displayedHex}
                          onChange={(e) => {
                            setCustomHex(null);
                            patch({ accentColor: e.target.value.toUpperCase() });
                          }}
                          className="ml-auto h-6 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <input
                          type="text"
                          value={hexInputValue}
                          maxLength={7}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (/^#[0-9a-fA-F]{6}$/.test(val.trim())) {
                              setCustomHex(null);
                              patch({ accentColor: val.trim().toUpperCase() });
                            } else {
                              setCustomHex(val);
                            }
                          }}
                          onBlur={() => setCustomHex(null)}
                          className="w-[70px] bg-transparent font-mono text-xs text-white outline-none"
                        />
                      </div>
                      <span className="text-[11px] text-zinc-500">{t("textDemo.accentHint")}</span>
                    </div>
                  </div>

                  {/* Стартовое приветствие */}
                  <label className="grid gap-1.5">
                    <span className={labelClass}>{t("textDemo.greetingLabel")}</span>
                    <textarea
                      rows={3}
                      className={`${fieldClass} resize-y`}
                      maxLength={1000}
                      value={demo.greeting}
                      placeholder={widgetSettings.widget_greeting || t("textDemo.greetingPlaceholder")}
                      onChange={(e) => patch({ greeting: e.target.value })}
                    />
                  </label>

                  {/* Быстрые вопросы */}
                  <div className="grid gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className={labelClass}>{t("textDemo.questionsLabel")}</span>
                        <p className="text-[11px] text-zinc-500">{t("textDemo.questionsHint")}</p>
                      </div>
                      <span className="text-xs tabular-nums text-zinc-500">
                        {demo.suggestedQuestions.length}/{TEXT_DEMO_MAX_QUESTIONS}
                      </span>
                    </div>

                    <div className="flex gap-2">
                      <input
                        type="text"
                        className={fieldClass}
                        value={questionInput}
                        maxLength={120}
                        placeholder={t("textDemo.questionsPlaceholder")}
                        onChange={(e) => setQuestionInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addQuestion();
                          }
                        }}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={demo.suggestedQuestions.length >= TEXT_DEMO_MAX_QUESTIONS}
                        onClick={addQuestion}
                      >
                        <Plus className="size-4" />
                        {t("textDemo.questionsAdd")}
                      </Button>
                    </div>

                    {demo.suggestedQuestions.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {demo.suggestedQuestions.map((q, index) => (
                          <span
                            key={`${q}-${index}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-black px-3 py-1 text-xs text-zinc-200"
                          >
                            <span className="max-w-[220px] truncate">{q}</span>
                            <button
                              type="button"
                              onClick={() => removeQuestion(index)}
                              className="text-zinc-500 hover:text-white"
                            >
                              <X className="size-3.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </section>

                {/* Поведение и брендинг */}
                <section className={cardClass}>
                  <h3 className="text-sm font-semibold text-white">{t("textDemo.behaviorTitle")}</h3>

                  <label className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm text-zinc-200">{t("textDemo.typingAnimationLabel")}</p>
                      <p className="text-[11px] text-zinc-500">{t("textDemo.typingAnimationHint")}</p>
                    </div>
                    <Switch
                      checked={demo.typingAnimation}
                      onCheckedChange={(checked) => patch({ typingAnimation: checked })}
                    />
                  </label>

                  <label className="flex items-center justify-between gap-4 border-t border-zinc-800/80 pt-3">
                    <div>
                      <p className="text-sm text-zinc-200">{t("textDemo.languagePickerLabel")}</p>
                      <p className="text-[11px] text-zinc-500">{t("textDemo.languagePickerHint")}</p>
                    </div>
                    <Switch
                      checked={demo.showLanguagePicker}
                      onCheckedChange={(checked) => patch({ showLanguagePicker: checked })}
                    />
                  </label>

                  <label className="flex items-center justify-between gap-4 border-t border-zinc-800/80 pt-3">
                    <div>
                      <p className="text-sm text-zinc-200">{t("textDemo.voiceInputLabel")}</p>
                      <p className="text-[11px] text-zinc-500">{t("textDemo.voiceInputHint")}</p>
                    </div>
                    <Switch
                      checked={demo.voiceInputEnabled}
                      onCheckedChange={(checked) => patch({ voiceInputEnabled: checked })}
                    />
                  </label>

                  <div className="border-t border-zinc-800/80 pt-3">
                    <label className="flex items-center justify-between gap-4">
                      <p className="text-sm text-zinc-200">{t("textDemo.hideBrandingLabel")}</p>
                      <Switch
                        checked={canWhiteLabel && effectiveHideBranding}
                        disabled={!canWhiteLabel}
                        onCheckedChange={(checked) => patch({ hideBranding: checked })}
                      />
                    </label>
                    {!canWhiteLabel ? (
                      <p className="mt-1.5 text-[11px] text-zinc-400">
                        <span>{t("textDemo.hideBrandingAgencyOnly")}</span>
                        <a
                          href="/dashboard/billing"
                          className="font-medium text-white underline underline-offset-2"
                        >
                          {t("textDemo.hideBrandingUpgrade")}
                        </a>
                      </p>
                    ) : null}
                  </div>
                </section>
              </div>

              {/* Правая колонка: компактное Live-превью */}
              <aside className="lg:sticky lg:top-0">
                <div className="mb-2 flex items-center justify-between">
                  <span className={labelClass}>{t("textDemo.previewTitle")}</span>
                  <div className="flex gap-1">
                    {(
                      [
                        { id: "idle", label: t("textDemo.previewStateIdle") },
                        { id: "thinking", label: t("textDemo.previewStateThinking") },
                        { id: "responding", label: t("textDemo.previewStateResponding") },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setPreviewState(st.id)}
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                          previewState === st.id
                            ? "border-white bg-white text-black"
                            : "border-zinc-800 bg-black text-zinc-400 hover:border-zinc-600 hover:text-white"
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="theme-dark relative flex min-h-[490px] flex-col overflow-hidden rounded-[26px] border border-white/10 bg-[#050507] p-3.5 text-white shadow-2xl">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -top-20 left-1/2 h-44 w-64 -translate-x-1/2 rounded-full opacity-25 blur-3xl"
                    style={{ backgroundColor: resolved.accentColor }}
                  />

                  {/* Мини-шапка превью */}
                  <div className="relative z-10 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      {resolved.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolved.avatarUrl}
                          alt={resolved.displayName}
                          className="size-7 shrink-0 rounded-full border border-white/15 object-cover"
                        />
                      ) : (
                        <span
                          className="grid size-7 shrink-0 place-items-center rounded-full border border-white/15"
                          style={{
                            background: `radial-gradient(circle at 30% 30%, ${resolved.accentColor}, #14050A)`,
                          }}
                        >
                          <Sparkles className="size-3 text-white" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-white">
                          {resolved.displayName}
                        </p>
                        <p className="flex items-center gap-1 text-[10px] text-zinc-400">
                          <span className="size-1.5 rounded-full bg-emerald-400" />
                          <span className="truncate">
                            {resolved.subtitle || t("textDemo.previewOnline")}
                          </span>
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 font-mono text-[9px] text-zinc-300">
                      {linkLang === "auto" ? "RU" : linkLang.toUpperCase()}
                    </span>
                  </div>

                  {/* Центр превью со сферой */}
                  <div className="relative z-10 flex flex-1 flex-col items-center justify-center py-2 text-center">
                    <div className="-mx-3.5 w-[calc(100%+1.75rem)]">
                      <TextDemoSphere
                        state={previewState}
                        accentColor={resolved.accentColor}
                        size="preview"
                      />
                    </div>
                    <p className="mt-1 text-sm font-semibold text-white">{resolved.displayName}</p>
                    {resolved.subtitle ? (
                      <p className="mt-0.5 text-[11px] text-zinc-400">{resolved.subtitle}</p>
                    ) : null}

                    {/* Стеклянное приветствие */}
                    <div className="mt-3 w-full rounded-2xl border border-white/10 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs leading-relaxed text-zinc-100 backdrop-blur-md">
                      <p className="line-clamp-4">{resolved.greeting}</p>
                    </div>

                    {/* Чипы */}
                    {resolved.suggestedQuestions.length > 0 ? (
                      <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                        {resolved.suggestedQuestions.map((chip, idx) => (
                          <span
                            key={`${idx}-${chip}`}
                            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[10.5px] text-zinc-200"
                          >
                            <span
                              className="size-1 rounded-full"
                              style={{ backgroundColor: resolved.accentColor }}
                            />
                            <span className="max-w-[140px] truncate">{chip}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {/* Поле ввода + бейдж */}
                  <div className="relative z-10 mt-auto flex flex-col items-center gap-2 pt-2">
                    <div className="flex w-full items-center gap-1.5 rounded-full border border-white/12 bg-zinc-950/90 py-1.5 pr-1.5 pl-3.5 text-[11px] text-zinc-500">
                      <span className="min-w-0 flex-1 truncate">{t("textDemo.previewInputPlaceholder")}</span>
                      {resolved.voiceInputEnabled ? (
                        <span className="grid size-7 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-300">
                          <Mic className="size-3" />
                        </span>
                      ) : null}
                      <span
                        className="grid size-7 shrink-0 place-items-center rounded-full text-white"
                        style={{ backgroundColor: resolved.accentColor }}
                      >
                        <Send className="size-3" />
                      </span>
                    </div>
                    {resolved.showPoweredBy ? <DemoPoweredBadge theme="dark" /> : null}
                  </div>
                </div>
              </aside>
            </div>
          )}
        </div>

        {/* Футер */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 px-6 py-4">
          <div className="min-w-0 flex-1">
            {error ? <p className="text-xs text-red-400">{error}</p> : null}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              disabled={loading || saving || Boolean(slugValidation && !slugValidation.ok)}
              onClick={() => void handleSaveClick()}
              className="bg-white text-black hover:bg-zinc-200"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {saving ? t("textDemo.savingBtn") : t("textDemo.saveBtn")}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
