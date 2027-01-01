"use client";

import {
  FileUp,
  Link2,
  ListChecks,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  Send,
  Square,
  StickyNote,
  Unlink,
  X,
} from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import TextareaAutosize from "react-textarea-autosize";

import {
  crmFetch,
  presetDueDate,
  taskTypeLabel,
  toLocalDateTimeInput,
} from "@/components/crm/crm-api";
import {
  CRM_TASK_TYPES,
  type CrmTaskType,
  type CrmTeamMember,
} from "@/lib/crm/phase3-types";
import { getDefaultTaskTitleForType, resolveTaskTitle } from "@/lib/crm/task-helpers";
import type { CrmLinkedConversation, CrmTimelineTab } from "@/lib/crm/timeline-types";
import { useI18n } from "@/lib/i18n/locale-provider";

type ComposerMode = "note" | "task" | "voice" | "file" | "reply";

export type DealComposerHandle = {
  syncWithTimelineTab: (tab: CrmTimelineTab) => void;
  openTaskComposer: () => void;
};

const PROVIDER_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  instagram: "Instagram",
  widget: "Виджет",
  viber: "Viber",
  sms: "SMS",
  email: "Email",
  messenger: "Messenger",
};

type DealComposerProps = {
  composerRef?: Ref<DealComposerHandle>;
  dealId: string;
  dealOwnerId?: string | null;
  teamMembers?: CrmTeamMember[];
  linkedConversation: CrmLinkedConversation | null;
  uploadingFiles: boolean;
  onSendNote: (body: string) => Promise<boolean>;
  onSendTask?: (input: {
    type: CrmTaskType;
    title: string;
    dueAt: string;
    assigneeId: string | null;
    assigneeName: string | null;
  }) => Promise<boolean>;
  onSendVoiceNote: (blob: Blob, durationSec: number) => Promise<boolean>;
  onUploadFiles: (files: File[]) => Promise<void>;
  onSendChatReply: (text: string) => Promise<boolean>;
  onLinkConversation: (conversationId: string | null) => Promise<void>;
};

export function DealComposer({
  composerRef,
  dealId,
  dealOwnerId = null,
  teamMembers = [],
  linkedConversation,
  uploadingFiles,
  onSendNote,
  onSendTask,
  onSendVoiceNote,
  onUploadFiles,
  onSendChatReply,
  onLinkConversation,
}: DealComposerProps) {
  const { locale, t } = useI18n();
  const providerLabel = (provider: string) =>
    provider === "widget" ? t("crm.drawer.providerWidget") : PROVIDER_LABELS[provider] ?? provider;
  const [mode, setMode] = useState<ComposerMode>("note");
  const [noteText, setNoteText] = useState("");
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  // Task composer state
  const [taskType, setTaskType] = useState<CrmTaskType>("call");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDueLocal, setTaskDueLocal] = useState(() =>
    toLocalDateTimeInput(presetDueDate("2h")),
  );
  const [activeTaskPreset, setActiveTaskPreset] = useState<"2h" | "tomorrow10" | "3d" | null>("2h");
  const [taskDueFlash, setTaskDueFlash] = useState(false);
  const taskDueFlashTimerRef = useRef<number | null>(null);
  const [taskAssigneeId, setTaskAssigneeId] = useState(dealOwnerId ?? teamMembers[0]?.userId ?? "");

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [micError, setMicError] = useState("");
  const [savingVoice, setSavingVoice] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const cancelFlagRef = useRef<boolean>(false);

  // Link chat picker
  const [pickerOpen, setPickerOpen] = useState(false);
  const [convSearch, setConvSearch] = useState("");
  const [convOptions, setConvOptions] = useState<CrmLinkedConversation[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const taskInputRef = useRef<HTMLInputElement | null>(null);

  useImperativeHandle(
    composerRef,
    () => ({
      syncWithTimelineTab(tab: CrmTimelineTab) {
        if (recording) return;
        if (tab === "chats") {
          if (linkedConversation && !noteText.trim() && !taskTitle.trim()) {
            setMode("reply");
          }
          return;
        }
        if (tab === "feed" || tab === "notes") {
          if (!replyText.trim() && !taskTitle.trim()) {
            setMode("note");
          }
        }
      },
      openTaskComposer() {
        if (recording) return;
        setMode("task");
        window.requestAnimationFrame(() => {
          taskInputRef.current?.focus();
        });
      },
    }),
    [linkedConversation, noteText, recording, replyText, taskTitle],
  );

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setRecordSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (taskDueFlashTimerRef.current !== null) {
        window.clearTimeout(taskDueFlashTimerRef.current);
      }
    };
  }, []);

  function applyTaskDuePreset(preset: "2h" | "tomorrow10" | "3d") {
    setTaskDueLocal(toLocalDateTimeInput(presetDueDate(preset)));
    setActiveTaskPreset(preset);
    if (taskDueFlashTimerRef.current !== null) {
      window.clearTimeout(taskDueFlashTimerRef.current);
    }
    setTaskDueFlash(true);
    taskDueFlashTimerRef.current = window.setTimeout(() => {
      setTaskDueFlash(false);
      taskDueFlashTimerRef.current = null;
    }, 400);
  }

  useEffect(() => {
    if (!pickerOpen) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void crmFetch<{ conversations: CrmLinkedConversation[] }>(
        `/api/crm/deals/${dealId}/conversation?q=${encodeURIComponent(convSearch.trim())}`,
        { signal: controller.signal },
      )
        .then((res) => setConvOptions(res.conversations))
        .catch(() => {});
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [dealId, pickerOpen, convSearch]);

  async function submitNote() {
    const clean = noteText.trim();
    if (!clean || sending) return;
    setSending(true);
    const ok = await onSendNote(clean);
    if (ok) setNoteText("");
    setSending(false);
  }

  function defaultTaskTitleFor(itemType: CrmTaskType): string {
    switch (itemType) {
      case "call":
        return t("crm.tasks.defaultTitleCall");
      case "meeting":
        return t("crm.tasks.defaultTitleMeeting");
      case "proposal":
        return t("crm.tasks.defaultTitleProposal");
      case "follow_up":
        return t("crm.tasks.defaultTitleFollowUp");
      case "other":
        return t("crm.tasks.defaultTitleOther");
      default:
        return getDefaultTaskTitleForType(itemType, locale);
    }
  }

  async function submitTask() {
    if (!onSendTask || sending) return;
    const dueMs = Date.parse(taskDueLocal);
    if (!Number.isFinite(dueMs)) return;
    const assignee = teamMembers.find((m) => m.userId === taskAssigneeId) ?? null;
    const effectiveTitle = resolveTaskTitle(
      taskTitle,
      taskType,
      defaultTaskTitleFor(taskType),
      locale,
    );
    setSending(true);
    const ok = await onSendTask({
      type: taskType,
      title: effectiveTitle,
      dueAt: new Date(dueMs).toISOString(),
      assigneeId: assignee?.userId ?? null,
      assigneeName: assignee?.name ?? null,
    });
    if (ok) setTaskTitle("");
    setSending(false);
  }

  async function submitReply() {
    const clean = replyText.trim();
    if (!clean || sending) return;
    setSending(true);
    const ok = await onSendChatReply(clean);
    if (ok) setReplyText("");
    setSending(false);
  }

  async function startRecording() {
    setMicError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicError(t("crm.drawer.composerMicUnsupported"));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      const mimeType = preferredTypes.find((type) =>
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type),
      );
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      chunksRef.current = [];
      cancelFlagRef.current = false;
      startedAtRef.current = Date.now();
      setRecordSeconds(0);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setRecording(false);

        if (cancelFlagRef.current || chunksRef.current.length === 0) {
          chunksRef.current = [];
          return;
        }

        const durationSec = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || mimeType || "audio/webm",
        });
        chunksRef.current = [];

        setSavingVoice(true);
        void onSendVoiceNote(blob, durationSec).finally(() => setSavingVoice(false));
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
    } catch {
      setMicError(t("crm.drawer.composerMicDenied"));
    }
  }

  function stopAndSaveRecording() {
    cancelFlagRef.current = false;
    recorderRef.current?.stop();
  }

  function cancelRecording() {
    cancelFlagRef.current = true;
    recorderRef.current?.stop();
  }

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, "0");
  const ss = String(recordSeconds % 60).padStart(2, "0");

  return (
    <div className="shrink-0 border-t border-neutral-200/80 bg-neutral-50/60 px-5 py-3.5 font-sans">
      {/* Переключатель режимов композера */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-neutral-200/60 p-0.5 text-[12px]">
          {(
            [
              ["note", t("crm.drawer.composerNote"), StickyNote],
              ["task", t("crm.drawer.composerTask"), ListChecks],
              ["voice", t("crm.drawer.composerVoice"), Mic],
              ["file", t("crm.drawer.composerFile"), Paperclip],
              ["reply", t("crm.drawer.composerReply"), MessageSquare],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`inline-flex items-center gap-1.5 rounded-[9px] px-2.5 py-1 transition-colors ${
                mode === id
                  ? "bg-[#ffffff] font-medium text-neutral-950 shadow-xs"
                  : "text-neutral-600 hover:text-neutral-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {linkedConversation ? (
          <div className="flex items-center gap-1.5 text-[11.5px] text-neutral-500">
            <span>{providerLabel(linkedConversation.provider)}</span>
            <button
              type="button"
              title={t("crm.drawer.composerUnlinkChat")}
              onClick={() => void onLinkConversation(null)}
              className="text-neutral-400 hover:text-[#cf0234]"
            >
              <Unlink className="h-3 w-3" />
            </button>
          </div>
        ) : null}
      </div>

      {mode === "note" ? (
        <div className="flex items-end gap-2">
          <TextareaAutosize
            minRows={2}
            maxRows={5}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder={t("crm.drawer.composerNotePlaceholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submitNote();
              }
            }}
            className="w-full resize-none rounded-xl border border-neutral-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-950 outline-none placeholder:text-neutral-400"
          />
          <button
            type="button"
            disabled={sending || !noteText.trim()}
            onClick={() => void submitNote()}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-neutral-900 text-[#ffffff] hover:bg-[#cf0234] disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      ) : null}

      {mode === "task" ? (
        <div className="space-y-2.5 rounded-xl border border-neutral-200 bg-[#ffffff] p-3">
          <div className="grid grid-cols-[135px_1fr] gap-2">
            <select
              value={taskType}
              onChange={(e) => setTaskType(e.target.value as CrmTaskType)}
              className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[12.5px] outline-none"
            >
              {CRM_TASK_TYPES.map((taskTypeItem) => (
                <option key={taskTypeItem} value={taskTypeItem}>
                  {taskTypeLabel(taskTypeItem, locale)}
                </option>
              ))}
            </select>
            <div className="relative">
              <input
                ref={taskInputRef}
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder={defaultTaskTitleFor(taskType)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitTask();
                  }
                }}
                className="h-9 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 pr-24 text-[13px] text-neutral-950 outline-none placeholder:text-neutral-500"
              />
              {!taskTitle.trim() ? (
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">
                  {t("crm.tasks.defaultTitleBadge")}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["2h", t("crm.drawer.preset2h")],
                  ["tomorrow10", t("crm.drawer.presetTomorrow")],
                  ["3d", t("crm.drawer.preset3d")],
                ] as const
              ).map(([preset, label]) => {
                const isActive = activeTaskPreset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => applyTaskDuePreset(preset)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-all duration-150 active:scale-[0.96] ${
                      isActive
                        ? "border-[#171717] bg-neutral-100/80 font-medium text-neutral-950"
                        : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-neutral-300 hover:text-neutral-900"
                    }`}
                  >
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#171717]"
                      />
                    ) : null}
                    <span>{label}</span>
                  </button>
                );
              })}
              <input
                type="datetime-local"
                value={taskDueLocal}
                onChange={(e) => {
                  setTaskDueLocal(e.target.value);
                  setActiveTaskPreset(null);
                }}
                className={`h-7 rounded-lg border px-2 text-[11.5px] tabular-nums text-neutral-900 outline-none transition-all duration-300 ${
                  taskDueFlash
                    ? "border-neutral-400 bg-neutral-50 ring-2 ring-neutral-900/12"
                    : "border-neutral-200 bg-[#ffffff]"
                }`}
              />
              {teamMembers.length > 1 ? (
                <select
                  value={taskAssigneeId}
                  onChange={(e) => setTaskAssigneeId(e.target.value)}
                  className="h-7 rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[11.5px] outline-none"
                >
                  <option value="">{t("crm.drawer.composerNoAssignee")}</option>
                  {teamMembers.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            <button
              type="button"
              disabled={sending}
              onClick={() => void submitTask()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-strike px-3 text-[12px] font-medium text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-40"
            >
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{t("crm.drawer.addTask")}</span>
            </button>
          </div>
        </div>
      ) : null}

      {mode === "voice" ? (
        <div className="rounded-xl border border-neutral-200 bg-[#ffffff] p-3">
          {savingVoice ? (
            <div className="flex items-center gap-2 text-[13px] text-neutral-600">
              <Loader2 className="h-4 w-4 animate-spin text-[#cf0234]" />
              <span>{t("crm.drawer.composerVoiceSaving")}</span>
            </div>
          ) : recording ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#cf0234]" />
                <span className="font-mono text-[13.5px] font-semibold text-neutral-950">
                  {mm}:{ss}
                </span>
                <span className="text-[12px] text-neutral-500">{t("crm.drawer.composerVoiceRecording")}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={cancelRecording}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-neutral-200 px-2.5 text-[12px] font-medium text-neutral-700 hover:bg-neutral-50"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{t("common.cancel")}</span>
                </button>
                <button
                  type="button"
                  onClick={stopAndSaveRecording}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-strike px-3 text-[12px] font-medium text-[#ffffff] hover:bg-[#b5022d]"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>{t("crm.drawer.composerVoiceSave")}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[12.5px] text-neutral-500">
                {t("crm.drawer.composerVoiceHint")}
              </span>
              <button
                type="button"
                onClick={() => void startRecording()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#cf0234] px-3 text-[12.5px] font-medium text-[#ffffff] hover:bg-[#b5022d]"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>{t("crm.drawer.composerVoiceStart")}</span>
              </button>
            </div>
          )}
          {micError ? (
            <p className="mt-2 text-[12px] font-medium text-[#cf0234]">{micError}</p>
          ) : null}
        </div>
      ) : null}

      {mode === "file" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-neutral-300 bg-[#ffffff] px-4 py-3">
          <div className="flex items-center gap-2.5 text-[12.5px] text-neutral-600">
            <FileUp className="h-4 w-4 text-neutral-400" />
            <span>
              {uploadingFiles
                ? t("crm.drawer.composerFileUploading")
                : t("crm.drawer.composerFileHint")}
            </span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (selected.length > 0) void onUploadFiles(selected);
            }}
          />
          <button
            type="button"
            disabled={uploadingFiles}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] font-medium text-neutral-900 hover:bg-neutral-50 disabled:opacity-60"
          >
            {uploadingFiles ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{t("crm.drawer.composerFilePick")}</span>
          </button>
        </div>
      ) : null}

      {mode === "reply" ? (
        linkedConversation ? (
          <div className="space-y-1.5">
            <p className="text-[11.5px] text-neutral-500">
              {t("crm.drawer.composerReplyTo")}{" "}
              <strong className="text-neutral-800">
                {providerLabel(linkedConversation.provider)}
              </strong>
            </p>
            <div className="flex items-end gap-2">
              <TextareaAutosize
                minRows={2}
                maxRows={5}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={t("crm.drawer.composerReplyPlaceholder", {
                  provider: providerLabel(linkedConversation.provider),
                })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
                    e.preventDefault();
                    void submitReply();
                  }
                }}
                className="w-full resize-none rounded-xl border border-neutral-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-950 outline-none placeholder:text-neutral-400"
              />
              <button
                type="button"
                disabled={sending || !replyText.trim()}
                onClick={() => void submitReply()}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-strike text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-40"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-neutral-200 bg-[#ffffff] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12.5px] text-neutral-600">
                {t("crm.drawer.composerNoChatLinked")}
              </span>
              <button
                type="button"
                onClick={() => setPickerOpen((prev) => !prev)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 px-3 text-[12px] font-medium text-neutral-900 hover:bg-neutral-50"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>{t("crm.drawer.composerLinkChat")}</span>
              </button>
            </div>
            {pickerOpen ? (
              <div className="mt-2.5 space-y-2 border-t border-neutral-100 pt-2.5">
                <input
                  value={convSearch}
                  onChange={(e) => setConvSearch(e.target.value)}
                  placeholder={t("crm.drawer.composerSearchChat")}
                  className="h-8 w-full rounded-lg border border-neutral-200 px-2.5 text-[12.5px] outline-none"
                />
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {convOptions.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setPickerOpen(false);
                        void onLinkConversation(c.id);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12.5px] hover:bg-neutral-100"
                    >
                      <span className="truncate font-medium text-neutral-900">
                        {c.contactName || c.contactHandle || c.externalChatId}
                      </span>
                      <span className="shrink-0 text-[11px] text-neutral-500">
                        {providerLabel(c.provider)}
                      </span>
                    </button>
                  ))}
                  {convOptions.length === 0 ? (
                    <p className="py-2 text-center text-[12px] text-neutral-400">
                      {t("crm.drawer.composerNoChatsFound")}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}
