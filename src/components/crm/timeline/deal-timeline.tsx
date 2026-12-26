"use client";

import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  GitCommitHorizontal,
  Link2,
  ListChecks,
  Loader2,
  MessageCircle,
  Mic,
  PhoneCall,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { AiSummaryCard } from "@/components/crm/timeline/ai-summary-card";
import { AudioPlayer } from "@/components/crm/timeline/audio-player";
import type { CrmFeedChatSummary } from "@/lib/crm/timeline-filters";
import type {
  CrmLinkedConversation,
  CrmTimelineCounts,
  CrmTimelineItem,
  CrmTimelineResponse,
  CrmTimelineTab,
} from "@/lib/crm/timeline-types";
import { getIntlLocale, type AppLocale } from "@/lib/i18n";
import { parseDisplayMessage } from "@/lib/chat-media";
import { useI18n } from "@/lib/i18n/locale-provider";

const FILTER_TAB_IDS: CrmTimelineTab[] = ["feed", "chats", "calls", "notes", "files", "events"];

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

type DealTimelineProps = {
  filter: CrmTimelineTab;
  items: CrmTimelineItem[];
  countsByFilter: CrmTimelineCounts;
  latestAiSummary: CrmTimelineResponse["latestAiSummary"];
  linkedConversation: CrmLinkedConversation | null;
  chatSummary: CrmFeedChatSummary | null;
  suggestedConversation: CrmLinkedConversation | null;
  loading: boolean;
  generatingSummary: boolean;
  retranscribingId: string | null;
  error: string;
  onChangeFilter: (filter: CrmTimelineTab) => void;
  onGenerateSummary: () => void;
  onLinkSuggestedConversation: (conversationId: string) => void;
  onDeleteActivity: (activityId: string) => void;
  onRetranscribeVoice: (activityId: string) => void;
  onDropFiles: (files: File[]) => void;
};

export function DealTimeline({
  filter,
  items,
  countsByFilter,
  latestAiSummary,
  linkedConversation,
  chatSummary,
  suggestedConversation,
  loading,
  generatingSummary,
  retranscribingId,
  error,
  onChangeFilter,
  onGenerateSummary,
  onLinkSuggestedConversation,
  onDeleteActivity,
  onRetranscribeVoice,
  onDropFiles,
}: DealTimelineProps) {
  const { locale, t } = useI18n();
  const [dragOver, setDragOver] = useState(false);

  const filterLabel = (id: CrmTimelineTab): string => {
    switch (id) {
      case "feed":
        return t("crm.drawer.filterFeed");
      case "chats":
        return t("crm.drawer.filterChats");
      case "calls":
        return t("crm.drawer.filterCalls");
      case "notes":
        return t("crm.drawer.filterNotes");
      case "files":
        return t("crm.drawer.filterFiles");
      case "events":
        return t("crm.drawer.filterEvents");
    }
  };
  const providerLabel = (provider: string): string =>
    provider === "widget" ? t("crm.drawer.providerWidget") : PROVIDER_LABELS[provider] ?? provider;

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) {
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        const dropped = Array.from(event.dataTransfer.files);
        if (dropped.length > 0) onDropFiles(dropped);
      }}
    >
      {/* Шапка фильтров + кнопка AI-сводки в одну строку */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 px-5 py-2.5">
        <div className="scrollbar-crm flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {FILTER_TAB_IDS.map((tabId) => {
            const count = countsByFilter[tabId] ?? 0;
            const active = filter === tabId;
            return (
              <button
                key={tabId}
                type="button"
                onClick={() => onChangeFilter(tabId)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] transition-colors ${
                  active
                    ? "bg-zinc-900 font-medium text-white"
                    : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                <span>{filterLabel(tabId)}</span>
                {count > 0 ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] leading-none tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-500"
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={generatingSummary}
          onClick={onGenerateSummary}
          title={t("crm.drawer.makeAiSummary")}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-200/90 bg-white px-3 text-xs font-medium text-zinc-800 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:border-rose-300 hover:bg-rose-50/40 hover:text-rose-700 disabled:cursor-wait disabled:opacity-60"
        >
          {generatingSummary ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-rose-600" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
          )}
          <span>{t("crm.drawer.aiSummaryTitle")}</span>
        </button>
      </div>

      {/* Плашка предложенного чата */}
      {suggestedConversation ? (
        <div className="mx-5 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-[12.5px]">
          <div className="flex min-w-0 items-center gap-2 text-zinc-700">
            <MessageCircle className="h-4 w-4 shrink-0 text-zinc-500" />
            <span className="truncate">
              {t("crm.drawer.suggestedChatFound")}{" "}
              <strong>{providerLabel(suggestedConversation.provider)}</strong>
              {suggestedConversation.contactName ? ` (${suggestedConversation.contactName})` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onLinkSuggestedConversation(suggestedConversation.id)}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-zinc-900 px-2.5 text-[11.5px] font-medium text-white hover:bg-[#cf0234]"
          >
            <Link2 className="h-3 w-3" />
            <span>{t("crm.drawer.linkButton")}</span>
          </button>
        </div>
      ) : null}

      {/* AI-сводка */}
      {latestAiSummary && filter !== "chats" ? (
        <AiSummaryCard
          summary={latestAiSummary}
          generating={generatingSummary}
          onRegenerate={onGenerateSummary}
        />
      ) : null}

      {/* Хронологическая лента */}
      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {error ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-[#cf0234]">
            <span>{error}</span>
          </p>
        ) : null}

        {filter === "feed" && chatSummary && chatSummary.count > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 px-4 py-3">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-zinc-200 bg-white text-[#cf0234]">
                <MessageCircle className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                  <span className="font-semibold text-zinc-900">
                    {providerLabel(chatSummary.provider)}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 ring-1 ring-zinc-200/80">
                    <span>{t("crm.drawer.messagesCount", { count: chatSummary.count })}</span>
                  </span>
                  {chatSummary.lastMessageAt ? (
                    <span className="text-[11px] text-zinc-400">
                      {formatTime(chatSummary.lastMessageAt, locale)}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 truncate text-[12.5px] text-zinc-600">
                  <span>
                    {chatSummary.lastMessageRole === "user"
                      ? t("crm.drawer.clientPrefix")
                      : t("crm.drawer.operatorPrefix")}
                    {chatSummary.lastMessageBody}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onChangeFilter("chats")}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-900 transition-colors hover:border-zinc-300 hover:text-[#cf0234]"
            >
              <span>{t("crm.drawer.openThread")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {filter === "chats" && (linkedConversation || chatSummary) ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
              <MessageCircle className="h-4 w-4 shrink-0 text-[#cf0234]" />
              <span className="font-semibold text-zinc-900">
                {providerLabel(linkedConversation?.provider ?? chatSummary?.provider ?? "")}
              </span>
              {linkedConversation?.contactName || linkedConversation?.contactHandle ? (
                <span className="truncate text-zinc-500">
                  · {linkedConversation.contactName || linkedConversation.contactHandle}
                </span>
              ) : null}
              {countsByFilter.chats > 0 ? (
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 ring-1 ring-zinc-200/80">
                  <span>{t("crm.drawer.messagesCount", { count: countsByFilter.chats })}</span>
                </span>
              ) : null}
            </div>
            {(linkedConversation?.id ?? chatSummary?.conversationId) ? (
              <Link
                href={`/chats?conversation=${linkedConversation?.id ?? chatSummary?.conversationId}`}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-800 transition-colors hover:border-zinc-300 hover:text-[#cf0234]"
              >
                <span>{t("crm.drawer.openInChats")}</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            ) : null}
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{t("crm.drawer.loadingTimeline")}</span>
          </div>
        ) : null}

        {!loading && items.length === 0 && !(filter === "feed" && chatSummary) ? (
          <div className="rounded-2xl border border-dashed border-zinc-200 px-5 py-12 text-center text-[13px] text-zinc-400">
            <span>
              {filter === "chats" ? t("crm.drawer.emptyChats") : t("crm.drawer.emptyFeedHint")}
            </span>
          </div>
        ) : null}

        {items.map((item) => {
          if (item.kind === "chat_message") {
            return <ChatMessageRow key={item.id} item={item} />;
          }
          if (item.kind === "call") {
            return <VoiceCallRow key={item.id} item={item} />;
          }
          if (item.activityType === "note_text") {
            return (
              <TextNoteRow
                key={item.id}
                item={item}
                onDelete={() => onDeleteActivity(item.id)}
              />
            );
          }
          if (item.activityType === "note_voice") {
            return (
              <VoiceNoteRow
                key={item.id}
                item={item}
                retranscribing={retranscribingId === item.id}
                onRetranscribe={() => onRetranscribeVoice(item.id)}
                onDelete={() => onDeleteActivity(item.id)}
              />
            );
          }
          if (item.activityType === "file") {
            return (
              <FileAttachmentRow
                key={item.id}
                item={item}
                onDelete={() => onDeleteActivity(item.id)}
              />
            );
          }
          if (item.activityType === "task_created" || item.activityType === "task_done") {
            return <TaskActivityRow key={item.id} item={item} />;
          }
          return <SystemEventRow key={item.id} item={item} />;
        })}
      </div>

      {/* Drag & drop overlay */}
      {dragOver ? (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#cf0234] bg-white/90 backdrop-blur-xs">
          <UploadCloud className="h-8 w-8 text-[#cf0234]" />
          <p className="mt-2 text-[14px] font-semibold text-zinc-900">
            <span>{t("crm.drawer.dropFileTitle")}</span>
          </p>
          <p className="mt-0.5 text-[12px] text-zinc-500">
            <span>{t("crm.drawer.dropFileHint")}</span>
          </p>
        </div>
      ) : null}
    </div>
  );
}

function formatTime(iso: string, locale: AppLocale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(getIntlLocale(locale), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".0", "")} MB`;
}

function TextNoteRow({
  item,
  onDelete,
}: {
  item: Extract<CrmTimelineItem, { kind: "activity" }>;
  onDelete: () => void;
}) {
  const { locale, t } = useI18n();
  return (
    <article className="group rounded-2xl border border-zinc-200/80 bg-amber-50/35 px-4 py-3">
      <div className="flex items-center justify-between gap-2 text-[11.5px] text-zinc-500">
        <div className="flex items-center gap-2">
          <span className="font-medium text-zinc-800">{item.authorName || t("crm.drawer.composerNote")}</span>
          <span>·</span>
          <span>{formatTime(item.createdAt, locale)}</span>
        </div>
        <button
          type="button"
          aria-label={t("crm.drawer.deleteNoteAria")}
          onClick={onDelete}
          className="text-zinc-400 opacity-0 transition-opacity hover:text-[#cf0234] group-hover:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-zinc-900">
        <span>{item.body}</span>
      </p>
    </article>
  );
}

function VoiceNoteRow({
  item,
  retranscribing,
  onRetranscribe,
  onDelete,
}: {
  item: Extract<CrmTimelineItem, { kind: "activity" }>;
  retranscribing: boolean;
  onRetranscribe: () => void;
  onDelete: () => void;
}) {
  const { locale, t } = useI18n();
  const attachment = item.attachments[0] ?? null;
  const failed = item.metadata.transcriptionFailed === true;
  const durationSec =
    attachment?.durationSec ??
    (typeof item.metadata.durationSec === "number" ? item.metadata.durationSec : null);

  return (
    <article className="group rounded-2xl border border-zinc-200/80 bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-2 text-[11.5px] text-zinc-500">
        <div className="flex items-center gap-1.5">
          <Mic className="h-3.5 w-3.5 text-[#cf0234]" />
          <span className="font-medium text-zinc-800">
            {item.authorName || t("crm.drawer.voiceNoteTitle")}
          </span>
          <span>·</span>
          <span>{formatTime(item.createdAt, locale)}</span>
        </div>
        <button
          type="button"
          aria-label={t("crm.drawer.deleteVoiceAria")}
          onClick={onDelete}
          className="text-zinc-400 opacity-0 transition-opacity hover:text-[#cf0234] group-hover:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {attachment?.signedUrl ? (
        <div className="mt-2.5">
          <AudioPlayer src={attachment.signedUrl} initialDurationSec={durationSec} />
        </div>
      ) : null}

      {item.body ? (
        <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-700">
          <span>{item.body}</span>
        </p>
      ) : failed ? (
        <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-zinc-500">
          <span>{t("crm.drawer.voiceTranscribeFailed")}</span>
          <button
            type="button"
            disabled={retranscribing}
            onClick={onRetranscribe}
            className="inline-flex items-center gap-1 font-medium text-[#cf0234] hover:underline disabled:opacity-60"
          >
            {retranscribing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>{t("crm.drawer.retry")}</span>
          </button>
        </div>
      ) : null}
    </article>
  );
}

function FileAttachmentRow({
  item,
  onDelete,
}: {
  item: Extract<CrmTimelineItem, { kind: "activity" }>;
  onDelete: () => void;
}) {
  const { locale, t } = useI18n();
  const att = item.attachments[0] ?? null;
  if (!att) return null;
  const isImage = att.mimeType.startsWith("image/") && Boolean(att.signedUrl);

  return (
    <article className="group rounded-2xl border border-zinc-200/80 bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-600">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-zinc-900">
              <span>{att.fileName}</span>
            </p>
            <p className="text-[11.5px] text-zinc-400">
              <span>
                {formatBytes(att.sizeBytes)} · {item.authorName ? `${item.authorName} · ` : ""}
                {formatTime(item.createdAt, locale)}
              </span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {att.signedUrl ? (
            <a
              href={att.signedUrl}
              target="_blank"
              rel="noreferrer"
              download={att.fileName}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-800 hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t("crm.drawer.download")}</span>
            </a>
          ) : null}
          <button
            type="button"
            aria-label={t("crm.drawer.deleteFileAria")}
            onClick={onDelete}
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 opacity-0 transition-opacity hover:bg-rose-50 hover:text-[#cf0234] group-hover:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {isImage && att.signedUrl ? (
        <a href={att.signedUrl} target="_blank" rel="noreferrer" className="mt-2.5 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={att.signedUrl}
            alt={att.fileName}
            className="max-h-48 rounded-xl border border-zinc-200/80 object-contain"
          />
        </a>
      ) : null}
    </article>
  );
}

function ChatMessageRow({
  item,
}: {
  item: Extract<CrmTimelineItem, { kind: "chat_message" }>;
}) {
  const { locale, t } = useI18n();
  const isClient = item.role === "user";
  const channelLabel =
    item.provider === "widget" ? t("crm.drawer.providerWidget") : PROVIDER_LABELS[item.provider] ?? item.provider;
  const parsed = parseDisplayMessage({ content: item.body });

  const mediaBadgeLabel = (kind: string) => {
    switch (kind) {
      case "video":
        return t("chats.mediaVideo");
      case "image":
        return t("chats.mediaImage");
      case "audio":
        return t("chats.mediaAudio");
      case "sticker":
        return t("chats.mediaSticker");
      case "contact":
        return t("chats.mediaContact");
      case "location":
        return t("chats.mediaLocation");
      default:
        return t("chats.mediaDocument");
    }
  };

  return (
    <div className={`flex flex-col ${isClient ? "items-start" : "items-end"}`}>
      <div
        className={`max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-[13px] leading-relaxed ${
          isClient
            ? "border-zinc-200/80 bg-zinc-50 text-zinc-900"
            : "border-zinc-900 bg-zinc-900 text-white"
        }`}
      >
        {parsed.attachments.length > 0 ? (
          <div className="mb-1 flex flex-wrap gap-1.5">
            {parsed.attachments.map((att) => (
              <span
                key={att.id}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  isClient ? "bg-zinc-200/80 text-zinc-700" : "bg-white/15 text-zinc-100"
                }`}
              >
                {mediaBadgeLabel(att.kind)}
                {att.fileName ? ` · ${att.fileName}` : att.label ? ` · ${att.label}` : ""}
              </span>
            ))}
          </div>
        ) : null}
        {parsed.text ? (
          <p dir="auto" className="whitespace-pre-wrap">
            <span>{parsed.text}</span>
          </p>
        ) : null}
      </div>
      <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
        <span>
          {isClient ? t("crm.drawer.roleClient") : t("crm.drawer.operatorOrAgent")} · {channelLabel} ·{" "}
          {formatTime(item.createdAt, locale)}
        </span>
      </div>
    </div>
  );
}

function VoiceCallRow({
  item,
}: {
  item: Extract<CrmTimelineItem, { kind: "call" }>;
}) {
  const { locale, t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  const directionBadge =
    item.status === "missed"
      ? { label: t("crm.drawer.callMissed"), tone: "bg-rose-50 text-[#cf0234]" }
      : item.direction === "outbound"
        ? { label: t("crm.drawer.callOutbound"), tone: "bg-zinc-100 text-zinc-700" }
        : item.direction === "inbound"
          ? { label: t("crm.drawer.callInbound"), tone: "bg-emerald-50 text-emerald-700" }
          : null;

  const sentimentLabel =
    item.aiSummary?.sentiment === "positive"
      ? t("crm.drawer.sentimentPositive")
      : item.aiSummary?.sentiment === "negative"
        ? t("crm.drawer.sentimentNegative")
        : t("crm.drawer.sentimentNeutral");

  const hasStructuredTranscript = item.transcript.length > 0;
  const hasPlainTranscript = Boolean(item.plainTranscript);

  return (
    <article className="rounded-2xl border border-zinc-200/80 bg-white px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-2">
          <PhoneCall className="h-3.5 w-3.5 text-[#cf0234]" />
          <span className="font-medium text-zinc-900">
            {item.authorName || t("crm.drawer.callFallback")}
          </span>
          {directionBadge ? (
            <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${directionBadge.tone}`}>
              <span>{directionBadge.label}</span>
            </span>
          ) : null}
          {item.phone ? (
            <span className="text-[11.5px] text-zinc-500">{item.phone}</span>
          ) : null}
          {item.durationSec > 0 ? (
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600">
              {item.durationSec} {t("crm.drawer.secShort")}
            </span>
          ) : null}
        </div>
        <span className="text-[11px] text-zinc-400">{formatTime(item.createdAt, locale)}</span>
      </div>

      {item.recordingUrl ? (
        <div className="mt-2.5">
          <AudioPlayer src={item.recordingUrl} initialDurationSec={item.durationSec} />
        </div>
      ) : null}

      {item.aiSummary ? (
        <div className="mt-2.5 space-y-1 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-2.5 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900">{t("crm.drawer.callAiTitle")}</span>
            <span className="rounded-md bg-white px-1.5 py-0.5 text-[10.5px] text-zinc-600 ring-1 ring-zinc-200/80">
              <span>{sentimentLabel}</span>
            </span>
          </div>
          <p className="text-zinc-700">
            <span>{item.aiSummary.summary}</span>
          </p>
          {item.aiSummary.nextStep ? (
            <p className="text-[11.5px] text-zinc-500">
              <strong className="font-medium text-zinc-700">{t("crm.drawer.nextStepLabel")}</strong>
              <span>{item.aiSummary.nextStep}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {hasStructuredTranscript || hasPlainTranscript ? (
        <div className="mt-2.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-zinc-600 hover:text-zinc-950"
          >
            <span>
              {hasStructuredTranscript
                ? t("crm.drawer.transcriptCount", { count: item.transcript.length })
                : t("crm.drawer.transcriptPlain")}
            </span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {expanded ? (
            <div className="mt-2 space-y-1.5 rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 text-[12.5px]">
              {hasStructuredTranscript ? (
                item.transcript.map((entry, idx) => (
                  <p key={idx} className="leading-snug text-zinc-800">
                    <span className="font-semibold text-zinc-950">
                      {entry.role === "user"
                        ? t("crm.drawer.clientPrefix")
                        : t("crm.drawer.agentPrefix")}
                    </span>
                    <span>{entry.text}</span>
                  </p>
                ))
              ) : (
                <p className="whitespace-pre-wrap leading-snug text-zinc-800">
                  <span>{item.plainTranscript}</span>
                </p>
              )}
            </div>
          ) : null}
        </div>
      ) : item.summary ? (
        <p className="mt-2 whitespace-pre-wrap text-[12.5px] text-zinc-600">
          <span>{item.summary}</span>
        </p>
      ) : null}
    </article>
  );
}

function TaskActivityRow({
  item,
}: {
  item: Extract<CrmTimelineItem, { kind: "activity" }>;
}) {
  const { locale } = useI18n();
  const isDone = item.activityType === "task_done";
  return (
    <div className="flex items-center justify-center gap-2 py-1 text-[11.5px] text-zinc-500">
      {isDone ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
      ) : (
        <ListChecks className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
      )}
      <span>{item.body}</span>
      <span>·</span>
      <span className="text-zinc-400">{formatTime(item.createdAt, locale)}</span>
    </div>
  );
}

function SystemEventRow({
  item,
}: {
  item: Extract<CrmTimelineItem, { kind: "activity" }>;
}) {
  const { locale, t } = useI18n();
  return (
    <div className="flex items-center justify-center gap-2 py-1 text-[11.5px] text-zinc-400">
      <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" />
      <span>
        {item.body ||
          (item.activityType === "deal_created"
            ? t("crm.drawer.eventDealCreated")
            : t("crm.drawer.eventFallback"))}
      </span>
      <span>·</span>
      <span>{formatTime(item.createdAt, locale)}</span>
    </div>
  );
}
