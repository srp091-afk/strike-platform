"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Clock,
  Copy,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import useSWR from "swr";

import { TelegramMessagePreview } from "@/components/leads/telegram/telegram-message-preview";
import { TelegramSequenceEnrollmentsDrawer } from "@/components/leads/telegram/telegram-sequence-enrollments-drawer";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_MAX_BUTTONS,
  TELEGRAM_MESSAGE_LIMIT,
  buildTelegramDeepLinkUrl,
  type TelegramBotOption,
  type TelegramBroadcastButton,
  type TelegramBroadcastMediaType,
  type TelegramDeepLinkRecord,
} from "@/lib/leads/telegram-marketing";
import {
  TELEGRAM_SEQUENCE_TIMEZONES,
  type TelegramSequenceCrmPipelineOption,
  type TelegramSequenceDelayUnit,
  type TelegramSequenceRecord,
  type TelegramSequenceStepRecord,
  type TelegramSequenceTriggerType,
} from "@/lib/leads/telegram-sequences";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike";

type DraftStep = Omit<TelegramSequenceStepRecord, "id" | "sequence_id"> & {
  id: string | null;
  localKey: string;
};

function makeLocalStep(position: number, overrides?: Partial<DraftStep>): DraftStep {
  return {
    id: null,
    localKey: crypto.randomUUID(),
    position,
    delay_value: position === 0 ? 0 : 1,
    delay_unit: "days",
    message_text: "",
    media_type: "none",
    media_url: null,
    buttons: [],
    sent_count: 0,
    clicks_count: 0,
    failed_count: 0,
    waiting_count: 0,
    ...overrides,
  };
}

export function TelegramSequenceEditor({
  bot,
  initial,
  crmPipelines,
  onBack,
  onSaved,
}: {
  bot: TelegramBotOption;
  initial: TelegramSequenceRecord;
  crmPipelines: TelegramSequenceCrmPipelineOption[];
  onBack: () => void;
  onSaved: (updated: TelegramSequenceRecord) => void;
}) {
  const { dict } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [status, setStatus] = useState(initial.status);
  const [name, setName] = useState(initial.name);
  const [triggerType, setTriggerType] = useState<TelegramSequenceTriggerType>(initial.trigger_type);
  const [triggerConfig, setTriggerConfig] = useState(initial.trigger_config);
  const [stopConfig, setStopConfig] = useState(initial.stop_config);
  const [sendWindow, setSendWindow] = useState(initial.send_window);
  const [injectToAgentContext, setInjectToAgentContext] = useState(initial.inject_to_agent_context);
  const [allowReentry, setAllowReentry] = useState(initial.allow_reentry);

  const [steps, setSteps] = useState<DraftStep[]>(() =>
    initial.steps.length > 0
      ? initial.steps.map((s, i) => ({
          ...s,
          position: i,
          localKey: s.id || crypto.randomUUID(),
        }))
      : [makeLocalStep(0)],
  );
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [enrollmentsOpen, setEnrollmentsOpen] = useState(false);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testChatId, setTestChatId] = useState("");
  const [sendingTest, setSendingTest] = useState(false);

  const { data: linksData } = useSWR<{ links: TelegramDeepLinkRecord[] }>(
    `/api/leads/telegram/deep-links?agentId=${encodeURIComponent(bot.id)}`,
    jsonFetcher,
    { revalidateOnFocus: false },
  );
  const deepLinks = linksData?.links ?? [];

  const safeIndex = Math.min(Math.max(0, selectedIndex), Math.max(0, steps.length - 1));
  const selectedStep = steps[safeIndex] ?? null;

  const selectedDeepLinkUrl = useMemo(() => {
    const code = triggerConfig.deepLinkCode?.trim();
    if (!code || !bot.username) return "";
    return buildTelegramDeepLinkUrl(bot.username, code);
  }, [triggerConfig.deepLinkCode, bot.username]);

  const activePipeline = useMemo(
    () => crmPipelines.find((p) => p.id === triggerConfig.pipelineId) ?? crmPipelines[0] ?? null,
    [crmPipelines, triggerConfig.pipelineId],
  );

  function markDirty() {
    setIsDirty(true);
  }

  function updateSelectedStep(patch: Partial<DraftStep>) {
    setSteps((prev) => prev.map((s, i) => (i === safeIndex ? { ...s, ...patch } : s)));
    markDirty();
  }

  function addStep() {
    const next = makeLocalStep(steps.length, {
      delay_value: steps.length === 0 ? 0 : 1,
      delay_unit: "days",
    });
    setSteps((prev) => [...prev, next]);
    setSelectedIndex(steps.length);
    markDirty();
  }

  function removeStep(index: number) {
    if (steps.length <= 1) return;
    setSteps((prev) => prev.filter((_, i) => i !== index).map((s, i) => ({ ...s, position: i })));
    setSelectedIndex((prev) => Math.max(0, prev >= index ? prev - 1 : prev));
    markDirty();
  }

  function moveStep(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next.map((s, i) => ({ ...s, position: i }));
    });
    setSelectedIndex(target);
    markDirty();
  }

  function duplicateStep(index: number) {
    const source = steps[index];
    if (!source) return;
    const copy: DraftStep = {
      ...source,
      id: null,
      localKey: crypto.randomUUID(),
      sent_count: 0,
      clicks_count: 0,
      failed_count: 0,
      waiting_count: 0,
    };
    setSteps((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, copy);
      return next.map((s, i) => ({ ...s, position: i }));
    });
    setSelectedIndex(index + 1);
    markDirty();
  }

  function formatDelayPill(step: DraftStep): string {
    if (step.delay_value <= 0) return dict.leadsTelegram.sequences.editor.delayImmediate;
    const unit = dict.leadsTelegram.sequences.editor.delayUnits[step.delay_unit];
    return dict.leadsTelegram.sequences.editor.delayPrefix
      .replace("{value}", String(step.delay_value))
      .replace("{unit}", unit);
  }

  function insertVariable(token: string) {
    if (!selectedStep) return;
    const el = textareaRef.current;
    if (!el) {
      updateSelectedStep({ message_text: `${selectedStep.message_text}${token}` });
      return;
    }
    const start = el.selectionStart ?? selectedStep.message_text.length;
    const end = el.selectionEnd ?? selectedStep.message_text.length;
    const nextText = `${selectedStep.message_text.slice(0, start)}${token}${selectedStep.message_text.slice(end)}`;
    updateSelectedStep({ message_text: nextText });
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
      const res = await fetch("/api/media-library/upload", { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as {
        url?: string;
        mediaType?: string;
        error?: string;
      };
      if (!res.ok || !json.url) {
        toast.error(json.error ?? "Не удалось загрузить файл.");
        return;
      }
      updateSelectedStep({
        media_url: json.url,
        media_type: json.mediaType === "image" ? "photo" : "document",
      });
      toast.success(dict.leadsTelegram.editor.uploadSuccessToast);
    } finally {
      setUploading(false);
    }
  }

  async function handleSave(): Promise<TelegramSequenceRecord | null> {
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/telegram/sequences/${initial.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || "Новая цепочка",
          trigger_type: triggerType,
          trigger_config: triggerConfig,
          stop_config: stopConfig,
          send_window: sendWindow,
          inject_to_agent_context: injectToAgentContext,
          allow_reentry: allowReentry,
          steps: steps.map((s, i) => ({
            id: s.id,
            position: i,
            delay_value: s.delay_value,
            delay_unit: s.delay_unit,
            message_text: s.message_text,
            media_type: s.media_type,
            media_url: s.media_url,
            buttons: s.buttons,
          })),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        sequence?: TelegramSequenceRecord;
        error?: string;
      };
      if (!res.ok || !json.sequence) {
        toast.error(json.error ?? "Не удалось сохранить цепочку.");
        return null;
      }
      setSteps(
        json.sequence.steps.map((s, i) => ({
          ...s,
          position: i,
          localKey: s.id,
        })),
      );
      setIsDirty(false);
      onSaved(json.sequence);
      toast.success(dict.leadsTelegram.sequences.editor.savedToast);
      return json.sequence;
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus() {
    setTogglingStatus(true);
    try {
      if (isDirty) {
        const saved = await handleSave();
        if (!saved) return;
      }
      const nextStatus = status === "active" ? "paused" : "active";
      const res = await fetch(`/api/leads/telegram/sequences/${initial.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        sequence?: TelegramSequenceRecord;
        error?: string;
      };
      if (!res.ok || !json.sequence) {
        toast.error(json.error ?? "Не удалось изменить статус.");
        return;
      }
      setStatus(json.sequence.status);
      onSaved(json.sequence);
      toast.success(
        nextStatus === "active"
          ? dict.leadsTelegram.sequences.editor.statusActivatedToast
          : dict.leadsTelegram.sequences.editor.statusPausedToast,
      );
    } finally {
      setTogglingStatus(false);
    }
  }

  async function handleSendTestStep() {
    if (!selectedStep) return;
    if (!testChatId.trim()) {
      toast.error("Укажите Telegram chat_id.");
      return;
    }
    setSendingTest(true);
    try {
      const res = await fetch(`/api/leads/telegram/sequences/${initial.id}/test-step`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: testChatId.trim(),
          step: {
            message_text: selectedStep.message_text,
            media_type: selectedStep.media_type,
            media_url: selectedStep.media_url,
            buttons: selectedStep.buttons,
          },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось отправить тест.");
        return;
      }
      toast.success(dict.leadsTelegram.sequences.editor.testStepSentToast);
      setTestModalOpen(false);
    } finally {
      setSendingTest(false);
    }
  }

  function addButton() {
    if (!selectedStep || selectedStep.buttons.length >= TELEGRAM_MAX_BUTTONS) return;
    updateSelectedStep({
      buttons: [...selectedStep.buttons, { text: "", type: "callback", prompt: "" }],
    });
  }

  function updateButton(
    btnIndex: number,
    patch: Partial<TelegramBroadcastButton> & { url?: string; prompt?: string },
  ) {
    if (!selectedStep) return;
    updateSelectedStep({
      buttons: selectedStep.buttons.map((btn, i) => {
        if (i !== btnIndex) return btn;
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
    });
  }

  const maxChars = selectedStep && selectedStep.media_type !== "none" ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_MESSAGE_LIMIT;
  const charCount = selectedStep?.message_text.length ?? 0;

  return (
    <div className="space-y-5">
      {/* Top compact toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-[#ffffff] px-4 py-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{dict.leadsTelegram.sequences.editor.back}</span>
          </button>

          <input
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              markDirty();
            }}
            className="h-8 min-w-[180px] max-w-xs flex-1 rounded-lg border border-transparent bg-transparent px-2 font-sans text-[16px] font-semibold text-neutral-900 outline-none hover:border-gray-200 focus:border-strike focus:bg-[#ffffff]"
          />

          <span
            className={cn(
              "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium leading-none",
              status === "active"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : status === "paused"
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-gray-200 bg-neutral-100 text-neutral-600",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                status === "active"
                  ? "bg-emerald-500"
                  : status === "paused"
                    ? "bg-amber-500"
                    : "bg-neutral-400",
              )}
            />
            {dict.leadsTelegram.sequences.statuses[status]}
          </span>

          {isDirty ? (
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
              {dict.leadsTelegram.sequences.editor.unsavedBadge}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setEnrollmentsOpen(true)}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <Users className="mr-1.5 size-3.5" aria-hidden="true" />
            {dict.leadsTelegram.sequences.editor.participantsButton.replace(
              "{count}",
              String(initial.enrolled_count),
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={togglingStatus || saving}
            onClick={() => void handleToggleStatus()}
            className={cn(
              "h-9 rounded-xl px-3 text-xs font-medium",
              status === "active"
                ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
            )}
          >
            {togglingStatus ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : status === "active" ? (
              <Pause className="mr-1.5 size-3.5" />
            ) : (
              <Play className="mr-1.5 size-3.5" />
            )}
            {status === "active"
              ? dict.leadsTelegram.sequences.pause
              : dict.leadsTelegram.sequences.activate}
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
          >
            {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
            {saving
              ? dict.leadsTelegram.sequences.editor.saving
              : dict.leadsTelegram.sequences.editor.save}
          </Button>
        </div>
      </div>

      {/* Two-column timeline layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT: Vertical Timeline */}
        <div className="lg:col-span-7">
          {/* 1. Trigger Card */}
          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-lg border border-gray-200 bg-neutral-50 text-strike">
                <Zap className="size-3.5" aria-hidden="true" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
                {dict.leadsTelegram.sequences.editor.triggerCardTitle}
              </p>
            </div>

            <div className="mt-3">
              <label className="block text-xs font-medium text-neutral-500">
                {dict.leadsTelegram.sequences.editor.triggerTypeLabel}
              </label>
              <select
                value={triggerType}
                onChange={(e) => {
                  setTriggerType(e.target.value as TelegramSequenceTriggerType);
                  markDirty();
                }}
                className={cn(fieldClass, "mt-1.5")}
              >
                <option value="deep_link">{dict.leadsTelegram.sequences.triggers.deep_link}</option>
                <option value="new_subscriber">{dict.leadsTelegram.sequences.triggers.new_subscriber}</option>
                <option value="tag_added">{dict.leadsTelegram.sequences.triggers.tag_added}</option>
                <option value="crm_stage_changed">{dict.leadsTelegram.sequences.triggers.crm_stage_changed}</option>
                <option value="manual">{dict.leadsTelegram.sequences.triggers.manual}</option>
              </select>
            </div>

            {triggerType === "deep_link" ? (
              <div className="mt-3 space-y-2">
                <label className="block text-xs font-medium text-neutral-500">
                  {dict.leadsTelegram.sequences.editor.deepLinkSelectLabel}
                </label>
                <select
                  value={triggerConfig.deepLinkCode ?? ""}
                  onChange={(e) => {
                    setTriggerConfig({ ...triggerConfig, deepLinkCode: e.target.value || null });
                    markDirty();
                  }}
                  className={fieldClass}
                >
                  <option value="">{dict.leadsTelegram.sequences.editor.deepLinkAnyOption}</option>
                  {deepLinks.map((link) => (
                    <option key={link.id} value={link.code}>
                      {link.name} ({link.code})
                    </option>
                  ))}
                </select>
                {selectedDeepLinkUrl ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-neutral-50 px-3 py-2">
                    <span className="truncate font-mono text-xs text-neutral-700">{selectedDeepLinkUrl}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(selectedDeepLinkUrl);
                        setCopiedLink(true);
                        toast.success(dict.leadsTelegram.deepLinks.copied);
                        window.setTimeout(() => setCopiedLink(false), 1500);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50"
                    >
                      {copiedLink ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                      {dict.leadsTelegram.deepLinks.copy}
                    </button>
                  </div>
                ) : null}
                <p className="text-[12px] leading-5 text-neutral-500">
                  {dict.leadsTelegram.sequences.editor.deepLinkQuizHint}
                </p>
              </div>
            ) : null}

            {triggerType === "tag_added" ? (
              <div className="mt-3">
                <label className="block text-xs font-medium text-neutral-500">
                  {dict.leadsTelegram.sequences.editor.tagInputLabel}
                </label>
                <input
                  type="text"
                  value={triggerConfig.tag ?? ""}
                  onChange={(e) => {
                    setTriggerConfig({ ...triggerConfig, tag: e.target.value });
                    markDirty();
                  }}
                  placeholder={dict.leadsTelegram.sequences.editor.tagInputPlaceholder}
                  className={cn(fieldClass, "mt-1.5")}
                />
              </div>
            ) : null}

            {triggerType === "crm_stage_changed" ? (
              <div className="mt-3">
                {crmPipelines.length === 0 ? (
                  <p className="text-xs text-neutral-500">{dict.leadsTelegram.sequences.editor.crmNoPipelines}</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-neutral-500">
                        {dict.leadsTelegram.sequences.editor.crmPipelineLabel}
                      </label>
                      <select
                        value={triggerConfig.pipelineId ?? ""}
                        onChange={(e) => {
                          const pipe = crmPipelines.find((p) => p.id === e.target.value);
                          setTriggerConfig({
                            ...triggerConfig,
                            pipelineId: e.target.value || null,
                            stageId: pipe?.stages[0]?.id ?? null,
                          });
                          markDirty();
                        }}
                        className={cn(fieldClass, "mt-1.5")}
                      >
                        <option value="">{dict.leadsTelegram.sequences.editor.crmPipelinePlaceholder}</option>
                        {crmPipelines.map((pipe) => (
                          <option key={pipe.id} value={pipe.id}>
                            {pipe.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-500">
                        {dict.leadsTelegram.sequences.editor.crmStageLabel}
                      </label>
                      <select
                        value={triggerConfig.stageId ?? ""}
                        onChange={(e) => {
                          setTriggerConfig({ ...triggerConfig, stageId: e.target.value || null });
                          markDirty();
                        }}
                        className={cn(fieldClass, "mt-1.5")}
                      >
                        <option value="">{dict.leadsTelegram.sequences.editor.crmStagePlaceholder}</option>
                        {(activePipeline?.stages ?? []).map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {triggerType === "manual" ? (
              <p className="mt-3 text-[12.5px] text-neutral-500">
                {dict.leadsTelegram.sequences.editor.manualHint}
              </p>
            ) : null}
          </div>

          {/* 2. Timeline Steps */}
          <div className="relative pl-0">
            {steps.map((step, index) => {
              const selected = index === safeIndex;
              return (
                <div key={step.localKey}>
                  {/* Connector line + delay pill */}
                  <div className="flex flex-col items-center">
                    <div className="h-4 w-px bg-gray-200" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => setSelectedIndex(index)}
                      className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium text-neutral-600 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-gray-300"
                    >
                      <Clock className="size-3 text-neutral-400" aria-hidden="true" />
                      <span>{formatDelayPill(step)}</span>
                    </button>
                    <div className="h-4 w-px bg-gray-200" aria-hidden="true" />
                  </div>

                  {/* Step Card */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedIndex(index)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedIndex(index);
                      }
                    }}
                    className={cn(
                      "cursor-pointer rounded-2xl border p-4 transition-all",
                      selected
                        ? "border-rose-500 bg-rose-50/40 shadow-[0_1px_4px_rgba(207,2,52,0.08)]"
                        : "border-gray-200 bg-[#ffffff] hover:border-gray-300",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[12px] font-semibold uppercase tracking-wide text-neutral-800">
                            {dict.leadsTelegram.sequences.editor.stepLabel.replace("{index}", String(index + 1))}
                          </span>
                          {step.media_type === "photo" ? (
                            <ImageIcon className="size-3.5 text-neutral-400" aria-hidden="true" />
                          ) : step.media_type === "document" ? (
                            <FileText className="size-3.5 text-neutral-400" aria-hidden="true" />
                          ) : null}
                          {step.buttons.length > 0 ? (
                            <Link2 className="size-3.5 text-neutral-400" aria-hidden="true" />
                          ) : null}
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-5 text-neutral-700">
                          {step.message_text.trim() || (
                            <span className="italic text-neutral-400">
                              {dict.leadsTelegram.sequences.editor.stepEmptyText}
                            </span>
                          )}
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-neutral-500">
                          <span>
                            {dict.leadsTelegram.sequences.editor.stepSent.replace("{count}", String(step.sent_count))}
                          </span>
                          <span>
                            {dict.leadsTelegram.sequences.editor.stepWaiting.replace(
                              "{count}",
                              String(step.waiting_count ?? 0),
                            )}
                          </span>
                          <span>
                            {dict.leadsTelegram.sequences.editor.stepClicks.replace(
                              "{count}",
                              String(step.clicks_count),
                            )}
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={index === 0}
                          title={dict.leadsTelegram.sequences.editor.moveUp}
                          onClick={() => moveStep(index, -1)}
                          className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:text-neutral-900 disabled:opacity-40"
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={index === steps.length - 1}
                          title={dict.leadsTelegram.sequences.editor.moveDown}
                          onClick={() => moveStep(index, 1)}
                          className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:text-neutral-900 disabled:opacity-40"
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          title={dict.leadsTelegram.sequences.duplicate}
                          onClick={() => duplicateStep(index)}
                          className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:text-neutral-900"
                        >
                          <Copy className="size-3.5" />
                        </button>
                        {steps.length > 1 ? (
                          <button
                            type="button"
                            title={dict.leadsTelegram.sequences.delete}
                            onClick={() => removeStep(index)}
                            className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            <div className="flex flex-col items-center">
              <div className="h-4 w-px bg-gray-200" aria-hidden="true" />
              <Button
                type="button"
                variant="outline"
                onClick={addStep}
                className="h-9 rounded-full border-gray-300 bg-[#ffffff] px-4 text-xs font-semibold text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50"
              >
                {dict.leadsTelegram.sequences.editor.addStep}
              </Button>
              <div className="h-4 w-px bg-gray-200" aria-hidden="true" />
            </div>
          </div>

          {/* 3. Stop Rules & Send Window Card */}
          <div className="space-y-4 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-lg border border-gray-200 bg-neutral-50 text-neutral-700">
                <ShieldCheck className="size-3.5" aria-hidden="true" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
                {dict.leadsTelegram.sequences.editor.stopRulesTitle}
              </p>
            </div>

            <div className="space-y-3.5 divide-y divide-gray-200/70">
              <div className="flex items-start justify-between gap-4 pt-1">
                <div>
                  <p className="text-[13px] font-medium text-neutral-900">
                    {dict.leadsTelegram.sequences.editor.stopOnReplyTitle}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {dict.leadsTelegram.sequences.editor.stopOnReplyDesc}
                  </p>
                </div>
                <Switch
                  checked={stopConfig.stopOnReply}
                  onCheckedChange={(v) => {
                    setStopConfig((prev) => ({ ...prev, stopOnReply: v }));
                    markDirty();
                  }}
                />
              </div>

              <div className="flex items-start justify-between gap-4 pt-3.5">
                <div>
                  <p className="text-[13px] font-medium text-neutral-900">
                    {dict.leadsTelegram.sequences.editor.stopOnCrmTitle}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {dict.leadsTelegram.sequences.editor.stopOnCrmDesc}
                  </p>
                </div>
                <Switch
                  checked={stopConfig.stopOnCrmWonLost}
                  onCheckedChange={(v) => {
                    setStopConfig((prev) => ({ ...prev, stopOnCrmWonLost: v }));
                    markDirty();
                  }}
                />
              </div>

              <div className="flex items-start justify-between gap-4 pt-3.5">
                <div>
                  <p className="text-[13px] font-medium text-neutral-900">
                    {dict.leadsTelegram.sequences.editor.injectContextTitle}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {dict.leadsTelegram.sequences.editor.injectContextDesc}
                  </p>
                </div>
                <Switch
                  checked={injectToAgentContext}
                  onCheckedChange={(v) => {
                    setInjectToAgentContext(v);
                    markDirty();
                  }}
                />
              </div>

              <div className="space-y-2.5 pt-3.5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[13px] font-medium text-neutral-900">
                      {dict.leadsTelegram.sequences.editor.sendWindowTitle}
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-500">
                      {dict.leadsTelegram.sequences.editor.sendWindowDesc}
                    </p>
                  </div>
                  <Switch
                    checked={sendWindow.enabled}
                    onCheckedChange={(v) => {
                      setSendWindow((prev) => ({ ...prev, enabled: v }));
                      markDirty();
                    }}
                  />
                </div>
                {sendWindow.enabled ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                    <span className="text-neutral-500">{dict.leadsTelegram.sequences.editor.sendWindowFrom}</span>
                    <select
                      value={sendWindow.startHour}
                      onChange={(e) => {
                        const start = Number(e.target.value);
                        setSendWindow((prev) => ({
                          ...prev,
                          startHour: start,
                          endHour: Math.max(start + 1, prev.endHour),
                        }));
                        markDirty();
                      }}
                      className="h-8 rounded-lg border border-gray-200 bg-[#ffffff] px-2 text-xs text-neutral-900"
                    >
                      {Array.from({ length: 23 }, (_, h) => (
                        <option key={h} value={h}>
                          {String(h).padStart(2, "0")}:00
                        </option>
                      ))}
                    </select>
                    <span className="text-neutral-500">{dict.leadsTelegram.sequences.editor.sendWindowTo}</span>
                    <select
                      value={sendWindow.endHour}
                      onChange={(e) => {
                        setSendWindow((prev) => ({ ...prev, endHour: Number(e.target.value) }));
                        markDirty();
                      }}
                      className="h-8 rounded-lg border border-gray-200 bg-[#ffffff] px-2 text-xs text-neutral-900"
                    >
                      {Array.from({ length: 24 }, (_, h) =>
                        h > sendWindow.startHour ? (
                          <option key={h} value={h}>
                            {String(h).padStart(2, "0")}:00
                          </option>
                        ) : null,
                      )}
                    </select>
                    <select
                      value={sendWindow.timezone}
                      onChange={(e) => {
                        setSendWindow((prev) => ({ ...prev, timezone: e.target.value }));
                        markDirty();
                      }}
                      className="h-8 rounded-lg border border-gray-200 bg-[#ffffff] px-2 text-xs text-neutral-900"
                    >
                      {TELEGRAM_SEQUENCE_TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>

              <div className="flex items-start justify-between gap-4 pt-3.5">
                <div>
                  <p className="text-[13px] font-medium text-neutral-900">
                    {dict.leadsTelegram.sequences.editor.allowReentryTitle}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {dict.leadsTelegram.sequences.editor.allowReentryDesc}
                  </p>
                </div>
                <Switch
                  checked={allowReentry}
                  onCheckedChange={(v) => {
                    setAllowReentry(v);
                    markDirty();
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT: Sticky Step Editor + Live Preview */}
        {selectedStep ? (
          <div className="lg:col-span-5">
            <div className="sticky top-6 space-y-4">
              <div className="space-y-4 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[15px] font-semibold text-neutral-900">
                    {dict.leadsTelegram.sequences.editor.stepEditorTitle.replace(
                      "{index}",
                      String(safeIndex + 1),
                    )}
                  </h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setTestModalOpen(true)}
                    className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                  >
                    {dict.leadsTelegram.sequences.editor.testStepButton}
                  </Button>
                </div>

                {/* Delay settings */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    {dict.leadsTelegram.sequences.editor.delayEditorLabel}
                  </label>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={selectedStep.delay_value}
                      onChange={(e) =>
                        updateSelectedStep({ delay_value: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
                      }
                      className="h-9 w-24 rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-sm tabular-nums text-neutral-900 outline-none focus:border-strike"
                    />
                    <select
                      value={selectedStep.delay_unit}
                      onChange={(e) =>
                        updateSelectedStep({ delay_unit: e.target.value as TelegramSequenceDelayUnit })
                      }
                      className="h-9 flex-1 rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-sm text-neutral-900 outline-none focus:border-strike"
                    >
                      <option value="minutes">{dict.leadsTelegram.sequences.editor.delayUnits.minutes}</option>
                      <option value="hours">{dict.leadsTelegram.sequences.editor.delayUnits.hours}</option>
                      <option value="days">{dict.leadsTelegram.sequences.editor.delayUnits.days}</option>
                    </select>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[
                      { label: dict.leadsTelegram.sequences.editor.presetNow, value: 0, unit: "minutes" as const },
                      { label: dict.leadsTelegram.sequences.editor.preset1h, value: 1, unit: "hours" as const },
                      { label: dict.leadsTelegram.sequences.editor.preset1d, value: 1, unit: "days" as const },
                      { label: dict.leadsTelegram.sequences.editor.preset2d, value: 2, unit: "days" as const },
                      { label: dict.leadsTelegram.sequences.editor.preset3d, value: 3, unit: "days" as const },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => updateSelectedStep({ delay_value: preset.value, delay_unit: preset.unit })}
                        className="rounded-full border border-gray-200 bg-neutral-50 px-2.5 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Message text */}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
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
                    rows={5}
                    value={selectedStep.message_text}
                    onChange={(e) => updateSelectedStep({ message_text: e.target.value })}
                    placeholder={dict.leadsTelegram.editor.messagePlaceholder}
                    className={cn(fieldClass, "mt-1.5 resize-y leading-6")}
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[
                      { label: dict.leadsTelegram.editor.varFirstName, token: "{{first_name}}" },
                      { label: dict.leadsTelegram.editor.varName, token: "{{name}}" },
                      { label: dict.leadsTelegram.editor.varUsername, token: "{{username}}" },
                    ].map((item) => (
                      <button
                        key={item.token}
                        type="button"
                        onClick={() => insertVariable(item.token)}
                        className="rounded-lg border border-gray-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Media */}
                <div>
                  <div className="flex flex-wrap gap-1.5">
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
                        onClick={() =>
                          updateSelectedStep({
                            media_type: type as TelegramBroadcastMediaType,
                            media_url: type === "none" ? null : selectedStep.media_url,
                          })
                        }
                        className={cn(
                          "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-medium",
                          selectedStep.media_type === type
                            ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                            : "border-gray-200 bg-[#ffffff] text-neutral-600 hover:bg-neutral-50",
                        )}
                      >
                        <Icon className="size-3" />
                        {label}
                      </button>
                    ))}
                  </div>

                  {selectedStep.media_type !== "none" ? (
                    <div className="mt-2 space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept={selectedStep.media_type === "photo" ? "image/*" : "application/pdf,.pdf,.doc,.docx"}
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleFileUpload(file);
                            e.target.value = "";
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={uploading}
                          onClick={() => fileInputRef.current?.click()}
                          className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-700"
                        >
                          {uploading ? (
                            <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                          ) : (
                            <Upload className="mr-1.5 size-3.5" />
                          )}
                          {uploading ? dict.leadsTelegram.editor.uploading : dict.leadsTelegram.editor.uploadButton}
                        </Button>
                      </div>
                      <input
                        type="url"
                        value={selectedStep.media_url ?? ""}
                        onChange={(e) => updateSelectedStep({ media_url: e.target.value || null })}
                        placeholder={dict.leadsTelegram.editor.mediaUrlPlaceholder}
                        className={fieldClass}
                      />
                    </div>
                  ) : null}
                </div>

                {/* Inline buttons */}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      {dict.leadsTelegram.editor.buttonsLabel}
                    </span>
                    {selectedStep.buttons.length < TELEGRAM_MAX_BUTTONS ? (
                      <button
                        type="button"
                        onClick={addButton}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-strike hover:underline"
                      >
                        <Plus className="size-3" />
                        {dict.leadsTelegram.editor.addButton}
                      </button>
                    ) : null}
                  </div>
                  {selectedStep.buttons.length > 0 ? (
                    <div className="mt-2 space-y-2">
                      {selectedStep.buttons.map((btn, btnIdx) => (
                        <div key={btnIdx} className="space-y-1.5 rounded-xl border border-gray-200 bg-neutral-50/70 p-2.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={btn.text}
                              onChange={(e) => updateButton(btnIdx, { text: e.target.value })}
                              placeholder={dict.leadsTelegram.editor.buttonTextPlaceholder}
                              className="h-8 min-w-0 flex-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-900 outline-none focus:border-strike"
                            />
                            <select
                              value={btn.type}
                              onChange={(e) =>
                                updateButton(btnIdx, { type: e.target.value === "url" ? "url" : "callback" })
                              }
                              className="h-8 rounded-lg border border-gray-200 bg-[#ffffff] px-2 text-[11px] text-neutral-700"
                            >
                              <option value="callback">{dict.leadsTelegram.editor.buttonTypeCallback}</option>
                              <option value="url">{dict.leadsTelegram.editor.buttonTypeUrl}</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                updateSelectedStep({
                                  buttons: selectedStep.buttons.filter((_, i) => i !== btnIdx),
                                })
                              }
                              className="grid size-7 shrink-0 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:text-rose-600"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </div>
                          {btn.type === "url" ? (
                            <input
                              type="url"
                              value={btn.url}
                              onChange={(e) => updateButton(btnIdx, { url: e.target.value })}
                              placeholder={dict.leadsTelegram.editor.buttonUrlPlaceholder}
                              className="h-8 w-full rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-900 outline-none focus:border-strike"
                            />
                          ) : (
                            <input
                              type="text"
                              value={btn.prompt ?? ""}
                              onChange={(e) => updateButton(btnIdx, { prompt: e.target.value })}
                              placeholder={dict.leadsTelegram.editor.buttonPromptPlaceholder}
                              className="h-8 w-full rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-900 outline-none focus:border-strike"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              <TelegramMessagePreview
                bot={bot}
                messageText={selectedStep.message_text}
                mediaType={selectedStep.media_type}
                mediaUrl={selectedStep.media_url ?? ""}
                buttons={selectedStep.buttons}
              />
            </div>
          </div>
        ) : null}
      </div>

      {enrollmentsOpen ? (
        <TelegramSequenceEnrollmentsDrawer
          sequence={initial}
          deepLinks={deepLinks}
          onClose={() => setEnrollmentsOpen(false)}
          onChanged={() => {}}
        />
      ) : null}

      {testModalOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl">
            <h3 className="text-[17px] font-semibold text-neutral-900">
              {dict.leadsTelegram.sequences.editor.testStepButton}
            </h3>
            <p className="mt-1.5 text-[13px] text-neutral-500">{dict.leadsTelegram.editor.testModalDesc}</p>
            <input
              type="text"
              value={testChatId}
              onChange={(e) => setTestChatId(e.target.value)}
              placeholder={dict.leadsTelegram.editor.testChatIdPlaceholder}
              className={cn(fieldClass, "mt-4")}
            />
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
                onClick={() => void handleSendTestStep()}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {sendingTest ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsTelegram.editor.testSendAction}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
