"use client";

import {
  ArrowLeft,
  Bot,
  CalendarClock,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Plus,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_MAX_BUTTONS,
  TELEGRAM_MESSAGE_LIMIT,
  normalizeTags,
  renderTelegramBroadcastText,
  validateBroadcastContent,
  type TelegramAudienceFilter,
  type TelegramBotOption,
  type TelegramBroadcastButton,
  type TelegramBroadcastMediaType,
  type TelegramBroadcastRecord,
  type TelegramDeepLinkRecord,
} from "@/lib/leads/telegram-marketing";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type SampleSub = {
  id: string;
  chat_id: string;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
};

type AudiencePreviewResponse = {
  count: number;
  sampleSubscribers: SampleSub[];
};

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3.5 py-2 text-sm text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike disabled:bg-neutral-50 disabled:text-neutral-500";

function toDateTimeLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function TelegramBroadcastEditor({
  bot,
  initial,
  onBack,
  onSaved,
}: {
  bot: TelegramBotOption;
  initial: TelegramBroadcastRecord | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const { dict } = useI18n();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [broadcastId, setBroadcastId] = useState<string | null>(initial?.id ?? null);
  const [status, setStatus] = useState<TelegramBroadcastRecord["status"]>(initial?.status ?? "draft");
  const [name, setName] = useState(initial?.name ?? "");
  const [messageText, setMessageText] = useState(initial?.message_text ?? "");
  const [mediaType, setMediaType] = useState<TelegramBroadcastMediaType>(initial?.media_type ?? "none");
  const [mediaUrl, setMediaUrl] = useState(initial?.media_url ?? "");
  const [buttons, setButtons] = useState<TelegramBroadcastButton[]>(initial?.buttons ?? []);
  const [audienceMode, setAudienceMode] = useState<TelegramAudienceFilter["mode"]>(
    initial?.audience_filter.mode ?? "all",
  );
  const [audienceTagsInput, setAudienceTagsInput] = useState((initial?.audience_filter.tags ?? []).join(", "));
  const [audienceDeepLink, setAudienceDeepLink] = useState(initial?.audience_filter.deepLinkCode ?? "");
  const [injectToAgentContext, setInjectToAgentContext] = useState(initial?.inject_to_agent_context !== false);
  const [scheduleMode, setScheduleMode] = useState<"now" | "scheduled">(
    initial?.scheduled_at ? "scheduled" : "now",
  );
  const [scheduledLocal, setScheduledLocal] = useState(toDateTimeLocal(initial?.scheduled_at ?? null));

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testChatId, setTestChatId] = useState("");
  const [testSubId, setTestSubId] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [confirmLaunchOpen, setConfirmLaunchOpen] = useState(false);
  const [launching, setLaunching] = useState(false);

  const isLocked = status === "sending" || status === "completed";

  const audienceFilter: TelegramAudienceFilter = useMemo(() => {
    if (audienceMode === "tags") {
      return { mode: "tags", tags: normalizeTags(audienceTagsInput) };
    }
    if (audienceMode === "deep_link" && audienceDeepLink.trim()) {
      return { mode: "deep_link", deepLinkCode: audienceDeepLink.trim() };
    }
    return { mode: "all" };
  }, [audienceMode, audienceTagsInput, audienceDeepLink]);

  const { data: linksData } = useSWR<{ links: TelegramDeepLinkRecord[] }>(
    `/api/leads/telegram/deep-links?agentId=${encodeURIComponent(bot.id)}`,
    jsonFetcher,
    { revalidateOnFocus: false },
  );

  const [audiencePreview, setAudiencePreview] = useState<AudiencePreviewResponse>({
    count: bot.activeSubscribers,
    sampleSubscribers: [],
  });
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await fetch("/api/leads/telegram/audience-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agentId: bot.id, audienceFilter }),
        });
        if (!res.ok || !active) return;
        const json = (await res.json()) as AudiencePreviewResponse;
        if (active) setAudiencePreview(json);
      } catch {
        // Ignore transient preview errors
      } finally {
        if (active) setPreviewLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [bot.id, audienceFilter]);

  const maxChars = mediaType !== "none" ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_MESSAGE_LIMIT;
  const charCount = messageText.length;
  const overCaptionLimit = mediaType !== "none" && charCount > TELEGRAM_CAPTION_LIMIT;

  const previewHtml = useMemo(
    () =>
      renderTelegramBroadcastText(
        messageText,
        { first_name: "Александр", last_name: "Иванов", username: "client" },
        { html: false },
      ),
    [messageText],
  );

  function insertVariable(token: string) {
    const el = textareaRef.current;
    if (!el || isLocked) {
      setMessageText((prev) => `${prev}${token}`);
      return;
    }
    const start = el.selectionStart ?? messageText.length;
    const end = el.selectionEnd ?? messageText.length;
    const next = `${messageText.slice(0, start)}${token}${messageText.slice(end)}`;
    setMessageText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function handleFileUpload(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/media-library/upload", { method: "POST", body: form });
      const payload = (await response.json().catch(() => ({}))) as {
        url?: string;
        mediaType?: string;
        error?: string;
      };
      if (!response.ok || !payload.url) {
        toast.error(payload.error ?? "Не удалось загрузить файл.");
        return;
      }
      setMediaUrl(payload.url);
      setMediaType(payload.mediaType === "image" ? "photo" : "document");
      toast.success(dict.leadsTelegram.editor.uploadSuccessToast);
    } catch {
      toast.error("Ошибка загрузки файла.");
    } finally {
      setUploading(false);
    }
  }

  async function saveDraftInternal(): Promise<TelegramBroadcastRecord | null> {
    const payload = {
      agentId: bot.id,
      name: name.trim() || "Новая рассылка",
      message_text: messageText,
      media_type: mediaType,
      media_url: mediaType !== "none" ? mediaUrl.trim() || null : null,
      buttons,
      audience_filter: audienceFilter,
      inject_to_agent_context: injectToAgentContext,
      scheduled_at:
        scheduleMode === "scheduled" && scheduledLocal ? new Date(scheduledLocal).toISOString() : null,
    };

    const url = broadcastId
      ? `/api/leads/telegram/broadcasts/${broadcastId}`
      : "/api/leads/telegram/broadcasts";
    const response = await fetch(url, {
      method: broadcastId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await response.json().catch(() => ({}))) as {
      broadcast?: TelegramBroadcastRecord;
      error?: string;
    };
    if (!response.ok || !json.broadcast) {
      toast.error(json.error ?? "Не удалось сохранить рассылку.");
      return null;
    }
    setBroadcastId(json.broadcast.id);
    setStatus(json.broadcast.status);
    onSaved();
    return json.broadcast;
  }

  async function handleSaveDraft() {
    if (isLocked || saving) return;
    setSaving(true);
    try {
      const saved = await saveDraftInternal();
      if (saved) toast.success(dict.leadsTelegram.editor.savedToast);
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenTest() {
    const validation = validateBroadcastContent({
      message_text: messageText,
      media_type: mediaType,
      media_url: mediaUrl,
      buttons,
    });
    if (!validation.ok) {
      toast.error(validation.error);
      return;
    }
    setTestModalOpen(true);
  }

  async function handleSendTest() {
    if (!testChatId.trim()) {
      toast.error("Укажите Telegram chat_id.");
      return;
    }
    setSendingTest(true);
    try {
      const saved = isLocked && broadcastId ? ({ id: broadcastId } as TelegramBroadcastRecord) : await saveDraftInternal();
      if (!saved) return;
      const response = await fetch(`/api/leads/telegram/broadcasts/${saved.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: testChatId.trim(),
          ...(testSubId ? { subscriberId: testSubId } : {}),
        }),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        toast.error(json.error ?? "Не удалось отправить тест.");
        return;
      }
      toast.success(dict.leadsTelegram.editor.testSentToast);
      setTestModalOpen(false);
    } finally {
      setSendingTest(false);
    }
  }

  function handleRequestLaunch() {
    const validation = validateBroadcastContent({
      message_text: messageText,
      media_type: mediaType,
      media_url: mediaUrl,
      buttons,
    });
    if (!validation.ok) {
      toast.error(validation.error);
      return;
    }
    if (audiencePreview.count === 0) {
      toast.error(dict.leadsTelegram.editor.audienceCountZero);
      return;
    }
    if (scheduleMode === "scheduled" && !scheduledLocal) {
      toast.error("Укажите дату и время отправки.");
      return;
    }
    setConfirmLaunchOpen(true);
  }

  async function handleConfirmLaunch() {
    setLaunching(true);
    try {
      const saved = await saveDraftInternal();
      if (!saved) return;
      const scheduledAt =
        scheduleMode === "scheduled" && scheduledLocal ? new Date(scheduledLocal).toISOString() : undefined;
      const response = await fetch(`/api/leads/telegram/broadcasts/${saved.id}/launch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledAt }),
      });
      const json = (await response.json().catch(() => ({}))) as { total?: number; error?: string };
      if (!response.ok) {
        toast.error(json.error ?? "Не удалось запустить рассылку.");
        return;
      }
      const total = json.total ?? audiencePreview.count;
      toast.success(
        (scheduleMode === "scheduled"
          ? dict.leadsTelegram.editor.scheduledToast
          : dict.leadsTelegram.editor.launchedToast
        ).replace("{count}", String(total)),
      );
      setConfirmLaunchOpen(false);
      onSaved();
      onBack();
    } finally {
      setLaunching(false);
    }
  }

  function addButton() {
    if (buttons.length >= TELEGRAM_MAX_BUTTONS) return;
    setButtons((prev) => [...prev, { text: "", type: "callback", prompt: "" }]);
  }

  function updateButton(index: number, patch: Partial<TelegramBroadcastButton> & { url?: string; prompt?: string }) {
    setButtons((prev) =>
      prev.map((btn, i) => {
        if (i !== index) return btn;
        const nextType = patch.type ?? btn.type;
        if (nextType === "url") {
          return {
            text: patch.text ?? btn.text,
            type: "url",
            url: patch.url ?? (btn.type === "url" ? btn.url : "https://"),
          };
        }
        return {
          text: patch.text ?? btn.text,
          type: "callback",
          prompt: patch.prompt ?? (btn.type === "callback" ? btn.prompt ?? "" : ""),
        };
      }),
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{dict.leadsTelegram.editor.back}</span>
          </button>
          <h2 className="font-sans text-[18px] font-semibold text-neutral-900">
            {broadcastId ? dict.leadsTelegram.editor.editTitle : dict.leadsTelegram.editor.newTitle}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving || launching}
            onClick={() => void handleOpenTest()}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50"
          >
            {dict.leadsTelegram.editor.sendTest}
          </Button>
          {!isLocked ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={saving || launching}
                onClick={() => void handleSaveDraft()}
                className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50"
              >
                {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {saving ? dict.leadsTelegram.editor.saving : dict.leadsTelegram.editor.saveDraft}
              </Button>
              <Button
                type="button"
                disabled={saving || launching}
                onClick={handleRequestLaunch}
                className="h-9 rounded-xl border border-strike bg-strike px-4 text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                <Send className="mr-1.5 size-3.5" aria-hidden="true" />
                {dict.leadsTelegram.editor.launchButton}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {isLocked ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800">
          {dict.leadsTelegram.editor.lockedNote}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: editor form */}
        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
              {dict.leadsTelegram.editor.nameLabel}
            </label>
            <input
              type="text"
              disabled={isLocked}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={dict.leadsTelegram.editor.namePlaceholder}
              className={cn(fieldClass, "mt-2")}
            />
          </div>

          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsTelegram.editor.audienceTitle}
              </p>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium tabular-nums",
                  audiencePreview.count > 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-amber-200 bg-amber-50 text-amber-800",
                )}
              >
                <Users className="size-3.5" aria-hidden="true" />
                {previewLoading ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : audiencePreview.count > 0 ? (
                  dict.leadsTelegram.editor.audienceCount.replace("{count}", String(audiencePreview.count))
                ) : (
                  dict.leadsTelegram.editor.audienceCountZero
                )}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {(
                [
                  ["all", dict.leadsTelegram.editor.audienceModes.all],
                  ["tags", dict.leadsTelegram.editor.audienceModes.tags],
                  ["deep_link", dict.leadsTelegram.editor.audienceModes.deepLink],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  disabled={isLocked}
                  onClick={() => setAudienceMode(mode)}
                  className={cn(
                    "h-8 rounded-full border px-3 text-xs font-medium transition-colors",
                    audienceMode === mode
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600 hover:bg-neutral-50",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {audienceMode === "tags" ? (
              <input
                type="text"
                disabled={isLocked}
                value={audienceTagsInput}
                onChange={(e) => setAudienceTagsInput(e.target.value)}
                placeholder={dict.leadsTelegram.editor.audienceTagsPlaceholder}
                className={cn(fieldClass, "mt-3")}
              />
            ) : null}

            {audienceMode === "deep_link" ? (
              <select
                disabled={isLocked}
                value={audienceDeepLink}
                onChange={(e) => setAudienceDeepLink(e.target.value)}
                className={cn(fieldClass, "mt-3")}
              >
                <option value="">{dict.leadsTelegram.editor.audienceDeepLinkPlaceholder}</option>
                {(linksData?.links ?? []).map((link) => (
                  <option key={link.id} value={link.code}>
                    {link.name} ({link.code})
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsTelegram.editor.messageLabel}
              </label>
              <span
                className={cn(
                  "text-xs tabular-nums",
                  charCount > maxChars ? "font-semibold text-rose-600" : "text-neutral-400",
                )}
              >
                {charCount} / {maxChars}
              </span>
            </div>

            <textarea
              ref={textareaRef}
              rows={6}
              disabled={isLocked}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={dict.leadsTelegram.editor.messagePlaceholder}
              className={cn(fieldClass, "mt-2 resize-y leading-6")}
            />

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] text-neutral-500">{dict.leadsTelegram.editor.variablePrefix}</span>
              {[
                { label: dict.leadsTelegram.editor.varFirstName, token: "{{first_name}}" },
                { label: dict.leadsTelegram.editor.varName, token: "{{name}}" },
                { label: dict.leadsTelegram.editor.varUsername, token: "{{username}}" },
              ].map((item) => (
                <button
                  key={item.token}
                  type="button"
                  disabled={isLocked}
                  onClick={() => insertVariable(item.token)}
                  className="rounded-lg border border-gray-200 bg-neutral-50 px-2 py-1 text-[11.5px] font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
                >
                  {item.label} <span className="text-neutral-400">{item.token}</span>
                </button>
              ))}
            </div>

            {overCaptionLimit ? (
              <p className="mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {dict.leadsTelegram.editor.captionLimitWarning.replace("{count}", String(charCount))}
              </p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              {dict.leadsTelegram.editor.mediaLabel}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(
                [
                  ["none", dict.leadsTelegram.editor.mediaTypes.none, X],
                  ["photo", dict.leadsTelegram.editor.mediaTypes.photo, ImageIcon],
                  ["document", dict.leadsTelegram.editor.mediaTypes.document, FileText],
                ] as const
              ).map(([type, label, Icon]) => (
                <button
                  key={type}
                  type="button"
                  disabled={isLocked}
                  onClick={() => {
                    setMediaType(type);
                    if (type === "none") setMediaUrl("");
                  }}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                    mediaType === type
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600 hover:bg-neutral-50",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {mediaType !== "none" ? (
              <div className="mt-3 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={mediaType === "photo" ? "image/*" : "application/pdf,.pdf,.doc,.docx"}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileUpload(file);
                      e.target.value = "";
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isLocked || uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
                  >
                    {uploading ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <Upload className="mr-1.5 size-3.5" />
                    )}
                    {uploading ? dict.leadsTelegram.editor.uploading : dict.leadsTelegram.editor.uploadButton}
                  </Button>
                  {mediaUrl ? (
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => setMediaUrl("")}
                      className="text-xs font-medium text-rose-600 hover:underline"
                    >
                      {dict.leadsTelegram.editor.removeMedia}
                    </button>
                  ) : null}
                </div>
                <input
                  type="url"
                  disabled={isLocked}
                  value={mediaUrl}
                  onChange={(e) => setMediaUrl(e.target.value)}
                  placeholder={dict.leadsTelegram.editor.mediaUrlPlaceholder}
                  className={fieldClass}
                />
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsTelegram.editor.buttonsLabel}
              </p>
              {!isLocked && buttons.length < TELEGRAM_MAX_BUTTONS ? (
                <button
                  type="button"
                  onClick={addButton}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-strike hover:underline"
                >
                  <Plus className="size-3.5" />
                  <span>{dict.leadsTelegram.editor.addButton}</span>
                </button>
              ) : null}
            </div>

            {buttons.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {buttons.map((btn, index) => (
                  <div key={index} className="space-y-2 rounded-xl border border-gray-200/90 bg-neutral-50/70 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={btn.text}
                        onChange={(e) => updateButton(index, { text: e.target.value })}
                        placeholder={dict.leadsTelegram.editor.buttonTextPlaceholder}
                        className="h-9 min-w-[160px] flex-1 rounded-lg border border-gray-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none focus:border-strike"
                      />
                      <select
                        disabled={isLocked}
                        value={btn.type}
                        onChange={(e) =>
                          updateButton(index, { type: e.target.value === "url" ? "url" : "callback" })
                        }
                        className="h-9 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-700 outline-none focus:border-strike"
                      >
                        <option value="callback">{dict.leadsTelegram.editor.buttonTypeCallback}</option>
                        <option value="url">{dict.leadsTelegram.editor.buttonTypeUrl}</option>
                      </select>
                      {!isLocked ? (
                        <button
                          type="button"
                          onClick={() => setButtons((prev) => prev.filter((_, i) => i !== index))}
                          className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                    {btn.type === "url" ? (
                      <input
                        type="url"
                        disabled={isLocked}
                        value={btn.url}
                        onChange={(e) => updateButton(index, { url: e.target.value })}
                        placeholder={dict.leadsTelegram.editor.buttonUrlPlaceholder}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none focus:border-strike"
                      />
                    ) : (
                      <input
                        type="text"
                        disabled={isLocked}
                        value={btn.prompt ?? ""}
                        onChange={(e) => updateButton(index, { prompt: e.target.value })}
                        placeholder={dict.leadsTelegram.editor.buttonPromptPlaceholder}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none focus:border-strike"
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="space-y-4 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[13.5px] font-semibold text-neutral-900">
                  {dict.leadsTelegram.editor.injectContextTitle}
                </p>
                <p className="mt-0.5 text-[12.5px] leading-5 text-neutral-500">
                  {dict.leadsTelegram.editor.injectContextDesc}
                </p>
              </div>
              <Switch
                disabled={isLocked}
                checked={injectToAgentContext}
                onCheckedChange={setInjectToAgentContext}
              />
            </div>

            <div className="border-t border-gray-200/80 pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsTelegram.editor.scheduleLabel}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setScheduleMode("now")}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium",
                    scheduleMode === "now"
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600",
                  )}
                >
                  <Send className="size-3" />
                  {dict.leadsTelegram.editor.launchNow}
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setScheduleMode("scheduled")}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium",
                    scheduleMode === "scheduled"
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600",
                  )}
                >
                  <CalendarClock className="size-3" />
                  {dict.leadsTelegram.editor.launchScheduled}
                </button>
              </div>
              {scheduleMode === "scheduled" ? (
                <input
                  type="datetime-local"
                  disabled={isLocked}
                  value={scheduledLocal}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                  className={cn(fieldClass, "mt-3 max-w-xs")}
                />
              ) : null}
            </div>
          </div>
        </div>

        {/* Right: live Telegram preview */}
        <div className="lg:col-span-5">
          <div className="sticky top-6 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsTelegram.editor.previewTitle}
              </p>
              <span className="text-[11px] text-neutral-400">{dict.leadsTelegram.editor.previewSampleNote}</span>
            </div>

            <div className="mt-4 overflow-hidden rounded-2xl border border-gray-200 bg-neutral-100/90 p-4">
              <div className="mb-3 flex items-center gap-2.5 border-b border-gray-200/80 pb-2.5">
                <div className="flex size-8 items-center justify-center rounded-full bg-neutral-900 text-[#ffffff]">
                  <Bot className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-neutral-900">{bot.name}</p>
                  <p className="truncate text-[11px] text-neutral-500">
                    {bot.username ? `@${bot.username}` : "Telegram Bot"}
                  </p>
                </div>
              </div>

              <div className="max-w-[92%] space-y-1.5">
                <div className="overflow-hidden rounded-2xl rounded-tl-sm border border-gray-200/80 bg-[#ffffff] shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  {mediaType === "photo" && mediaUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={mediaUrl} alt="" className="max-h-56 w-full object-cover" />
                  ) : mediaType === "document" && mediaUrl ? (
                    <div className="flex items-center gap-2.5 border-b border-gray-200/80 bg-neutral-50 px-3.5 py-3">
                      <FileText className="size-5 shrink-0 text-strike" />
                      <span className="truncate text-xs font-medium text-neutral-700">
                        {mediaUrl.split("/").pop()?.split("?")[0] || "document.pdf"}
                      </span>
                    </div>
                  ) : null}

                  <div className="px-3.5 py-2.5">
                    {previewHtml ? (
                      <p className="whitespace-pre-wrap break-words text-[13.5px] leading-5 text-neutral-900">
                        {previewHtml}
                      </p>
                    ) : (
                      <p className="text-[13px] italic text-neutral-400">
                        {dict.leadsTelegram.editor.previewEmpty}
                      </p>
                    )}
                    <p className="mt-1 text-right text-[10px] text-neutral-400">12:00</p>
                  </div>
                </div>

                {buttons.filter((b) => b.text.trim()).length > 0 ? (
                  <div className="grid gap-1">
                    {buttons
                      .filter((b) => b.text.trim())
                      .map((btn, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff]/95 px-3 py-2 text-[12.5px] font-medium text-sky-700 shadow-[0_1px_1px_rgba(0,0,0,0.03)]"
                        >
                          {btn.type === "url" ? <Link2 className="size-3.5" /> : <Bot className="size-3.5" />}
                          <span className="truncate">{btn.text}</span>
                        </div>
                      ))}
                    {buttons.some((b) => b.type === "callback" && b.text.trim()) ? (
                      <p className="pt-1 text-center text-[11px] text-neutral-500">
                        {dict.leadsTelegram.editor.previewAiHint}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Test send modal */}
      {testModalOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl">
            <h3 className="text-[17px] font-semibold text-neutral-900">{dict.leadsTelegram.editor.testModalTitle}</h3>
            <p className="mt-1.5 text-[13px] leading-5 text-neutral-500">{dict.leadsTelegram.editor.testModalDesc}</p>

            <div className="mt-4 space-y-3">
              {audiencePreview.sampleSubscribers.length > 0 ? (
                <div>
                  <label className="block text-xs font-medium text-neutral-600">
                    {dict.leadsTelegram.editor.testPickSubscriber}
                  </label>
                  <select
                    value={testSubId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setTestSubId(id);
                      const found = audiencePreview.sampleSubscribers.find((s) => s.id === id);
                      if (found) setTestChatId(found.chat_id);
                    }}
                    className={cn(fieldClass, "mt-1")}
                  >
                    <option value="">—</option>
                    {audiencePreview.sampleSubscribers.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {[sub.first_name, sub.last_name].filter(Boolean).join(" ") || sub.username || sub.chat_id} (
                        {sub.chat_id})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div>
                <label className="block text-xs font-medium text-neutral-600">
                  {dict.leadsTelegram.editor.testChatIdLabel}
                </label>
                <input
                  type="text"
                  value={testChatId}
                  onChange={(e) => setTestChatId(e.target.value)}
                  placeholder={dict.leadsTelegram.editor.testChatIdPlaceholder}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={sendingTest}
                onClick={() => setTestModalOpen(false)}
                className="border-gray-200 bg-[#ffffff] text-neutral-700"
              >
                {dict.leadsTelegram.editor.cancel}
              </Button>
              <Button
                type="button"
                disabled={sendingTest}
                onClick={() => void handleSendTest()}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {sendingTest ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsTelegram.editor.testSendAction}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Confirm launch modal */}
      {confirmLaunchOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl">
            <h3 className="text-[17px] font-semibold text-neutral-900">
              {dict.leadsTelegram.editor.confirmLaunchTitle}
            </h3>
            <p className="mt-2 text-[13.5px] leading-6 text-neutral-600">
              {(scheduleMode === "scheduled"
                ? dict.leadsTelegram.editor.confirmLaunchScheduledDesc
                : dict.leadsTelegram.editor.confirmLaunchDesc
              )
                .replace("{count}", String(audiencePreview.count))
                .replace("{bot}", bot.username ? `@${bot.username}` : bot.name)
                .replace("{date}", scheduledLocal ? new Date(scheduledLocal).toLocaleString("ru-RU") : "")}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={launching}
                onClick={() => setConfirmLaunchOpen(false)}
                className="border-gray-200 bg-[#ffffff] text-neutral-700"
              >
                {dict.leadsTelegram.editor.cancel}
              </Button>
              <Button
                type="button"
                disabled={launching}
                onClick={() => void handleConfirmLaunch()}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {launching ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {scheduleMode === "scheduled"
                  ? dict.leadsTelegram.editor.confirmScheduleAction
                  : dict.leadsTelegram.editor.confirmLaunchAction}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
