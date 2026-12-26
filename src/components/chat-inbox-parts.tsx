"use client";

import { memo, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Download,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  MapPin,
  MessagesSquare,
  Mic,
  Smile,
  User,
  X,
} from "lucide-react";

import { ChannelIcon } from "@/components/channel-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  formatFileSize,
  parseDisplayMessage,
  parsePreviewMedia,
  type ChatAttachmentKind,
  type ChatMessageAttachment,
} from "@/lib/chat-media";
import type { ChatMessage, ChatProvider, ChatThread } from "@/lib/chat-types";
import { formatChatTimestamp, type AppLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import { channelLabel } from "@/lib/integration-catalog";
import { cn } from "@/lib/utils";

export function formatChatStamp(value: string | null, locale: AppLocale = "ru") {
  return formatChatTimestamp(value, locale);
}

export const ProviderMark = memo(function ProviderMark({ provider }: { provider: ChatProvider }) {
  if (provider === "unknown") {
    return (
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-zinc-300">
        <MessagesSquare className="size-4" strokeWidth={2} />
      </span>
    );
  }

  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-zinc-700 bg-zinc-900 text-white">
      <ChannelIcon provider={provider} className="size-5" />
    </span>
  );
});

function MediaKindIcon({ kind, className }: { kind: ChatAttachmentKind; className?: string }) {
  switch (kind) {
    case "video":
      return <Film className={className} strokeWidth={2} />;
    case "image":
      return <ImageIcon className={className} strokeWidth={2} />;
    case "audio":
      return <Mic className={className} strokeWidth={2} />;
    case "sticker":
      return <Smile className={className} strokeWidth={2} />;
    case "contact":
      return <User className={className} strokeWidth={2} />;
    case "location":
      return <MapPin className={className} strokeWidth={2} />;
    case "document":
    default:
      return <FileText className={className} strokeWidth={2} />;
  }
}

function useMediaKindLabel() {
  const { t } = useI18n();
  return (kind: ChatAttachmentKind) => {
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
      case "document":
      default:
        return t("chats.mediaDocument");
    }
  };
}

export const ChatThreadRow = memo(function ChatThreadRow({
  thread,
  active,
  onOpen,
}: {
  thread: ChatThread;
  active: boolean;
  onOpen: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const mediaLabel = useMediaKindLabel();
  const stamp = useMemo(() => formatChatStamp(thread.lastMessageAt, locale), [thread.lastMessageAt, locale]);
  const providerLabel = channelLabel(thread.provider);
  const parsedPreview = useMemo(() => parsePreviewMedia(thread.preview), [thread.preview]);

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(thread.id)}
        className={cn(
          "flex w-full gap-3 px-4 py-3 text-left transition-colors",
          active ? "bg-white/10" : "hover:bg-white/5",
        )}
      >
        <ProviderMark provider={thread.provider} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-heading text-sm font-semibold text-white">{thread.title}</span>
            <span className="shrink-0 text-[10px] text-zinc-400">{stamp}</span>
          </span>
          <span className="mt-0.5 block text-[11px] text-zinc-400">{providerLabel}</span>
          {parsedPreview.kind ? (
            <span className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-zinc-400">
              <MediaKindIcon kind={parsedPreview.kind} className="size-3.5 shrink-0 text-zinc-500" />
              <span className="truncate">
                {mediaLabel(parsedPreview.kind)}
                {parsedPreview.caption
                  ? ` · ${parsedPreview.caption}`
                  : parsedPreview.fileName
                    ? ` · ${parsedPreview.fileName}`
                    : parsedPreview.label
                      ? ` · ${parsedPreview.label}`
                      : ""}
              </span>
            </span>
          ) : (
            <span className="mt-1 block truncate text-sm text-zinc-400">
              {parsedPreview.caption || t("chats.noMessages")}
            </span>
          )}
        </span>
      </button>
    </li>
  );
});

function AttachmentView({
  attachment,
  isOutgoing,
  onOpenImage,
}: {
  attachment: ChatMessageAttachment;
  isOutgoing: boolean;
  onOpenImage: (url: string, alt: string) => void;
}) {
  const { t } = useI18n();
  const mediaLabel = useMediaKindLabel();
  const kindLabel = mediaLabel(attachment.kind);
  const sizeLabel = formatFileSize(attachment.sizeBytes);
  const url = attachment.status === "ready" && attachment.url ? attachment.url : null;
  const downloadUrl = url ? `${url}${url.includes("?") ? "&" : "?"}download=1` : null;

  // Use explicit hex #ffffff and slate-* classes so `.portal` CSS variable inversion
  // never turns text dark inside the dark outgoing bubble.
  const badgeTone = isOutgoing
    ? "border-[#ffffff]/15 bg-[#ffffff]/10 text-[#ffffff]"
    : "border-slate-200 bg-[#ffffff]/90 text-slate-900";
  const badgeSecondary = isOutgoing ? "text-[#ffffff]/70" : "text-slate-500";
  const badgeDetail = isOutgoing ? "text-[#ffffff]/80" : "text-slate-600";

  if (attachment.kind === "video" && url && downloadUrl) {
    return (
      <div className="mb-2 overflow-hidden rounded-xl border border-[#ffffff]/10 bg-[#09090b]">
        <video
          controls
          playsInline
          preload="metadata"
          src={url}
          className="max-h-72 w-full max-w-sm rounded-t-xl bg-[#09090b] object-contain"
        />
        <div className="flex items-center justify-between gap-2 border-t border-[#ffffff]/10 bg-[#111114] px-3 py-2 text-[11px] text-slate-200">
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <Film className="size-3.5 shrink-0 text-[#D91E48]" strokeWidth={2} />
            <span className="truncate">{attachment.fileName || kindLabel}</span>
            {sizeLabel ? <span className="shrink-0 tabular-nums text-slate-400">{sizeLabel}</span> : null}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-slate-300 hover:text-[#ffffff]"
            >
              <ExternalLink className="size-3" strokeWidth={2} />
              <span>{t("chats.mediaOpen")}</span>
            </a>
            <a
              href={downloadUrl}
              download={attachment.fileName || undefined}
              className="inline-flex items-center gap-1 font-medium text-[#ffffff] hover:text-[#ff5c80]"
            >
              <Download className="size-3" strokeWidth={2} />
              <span>{t("chats.mediaDownload")}</span>
            </a>
          </span>
        </div>
      </div>
    );
  }

  if (attachment.kind === "image" && url && downloadUrl) {
    const alt = attachment.fileName || kindLabel;
    return (
      <div className="mb-2 overflow-hidden rounded-xl">
        <button
          type="button"
          onClick={() => onOpenImage(url, alt)}
          className="group block max-w-sm overflow-hidden rounded-xl border border-[#ffffff]/10 bg-[#09090b]"
          aria-label={t("chats.mediaOpen")}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={alt}
            loading="lazy"
            className="max-h-72 max-w-full rounded-xl object-contain transition-transform group-hover:scale-[1.01]"
          />
        </button>
      </div>
    );
  }

  if (attachment.kind === "audio" && url && downloadUrl) {
    return (
      <div
        className={cn(
          "mb-2 flex flex-col gap-1.5 rounded-xl border px-3 py-2",
          isOutgoing
            ? "border-[#ffffff]/15 bg-[#ffffff]/10 text-[#ffffff]"
            : "border-slate-200 bg-[#ffffff]/90 text-slate-700",
        )}
      >
        <audio controls preload="metadata" src={url} className="h-9 w-64 max-w-full" />
        <div className={cn("flex items-center justify-between gap-2 text-[11px]", badgeSecondary)}>
          <span className="flex items-center gap-1.5">
            <Mic className="size-3 shrink-0" strokeWidth={2} />
            <span>{kindLabel}</span>
            {sizeLabel ? <span className="tabular-nums">· {sizeLabel}</span> : null}
          </span>
          <a
            href={downloadUrl}
            download={attachment.fileName || undefined}
            className={cn(
              "inline-flex items-center gap-1 font-medium",
              isOutgoing ? "text-[#ffffff] hover:text-[#ff5c80]" : "text-slate-700 hover:text-slate-950",
            )}
          >
            <Download className="size-3" strokeWidth={2} />
            <span>{t("chats.mediaDownload")}</span>
          </a>
        </div>
      </div>
    );
  }

  if (attachment.kind === "document" && url && downloadUrl) {
    return (
      <a
        href={downloadUrl}
        download={attachment.fileName || undefined}
        className={cn(
          "mb-2 flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors",
          isOutgoing
            ? "border-[#ffffff]/15 bg-[#ffffff]/10 text-[#ffffff] hover:bg-[#ffffff]/15"
            : "border-slate-200 bg-[#ffffff]/90 text-slate-900 hover:border-slate-300",
        )}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#D91E48]/15 text-[#D91E48]">
          <FileText className="size-4" strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium">{attachment.fileName || kindLabel}</span>
          <span className={cn("mt-0.5 block text-[11px]", badgeSecondary)}>
            {sizeLabel ? `${kindLabel} · ${sizeLabel}` : kindLabel}
          </span>
        </span>
        <Download
          className={cn("size-4 shrink-0", isOutgoing ? "text-[#ffffff]/80" : "text-slate-600")}
          strokeWidth={2}
        />
      </a>
    );
  }

  const statusNote =
    attachment.status === "too_large"
      ? t("chats.mediaTooLarge")
      : attachment.status === "failed"
        ? t("chats.mediaFailed")
        : attachment.kind === "sticker" || attachment.kind === "contact" || attachment.kind === "location"
          ? null
          : t("chats.mediaUnavailable");

  const detail = attachment.fileName || attachment.label || null;

  return (
    <div className={cn("mb-2 inline-flex max-w-full items-center gap-2 rounded-xl border px-3 py-2 text-xs", badgeTone)}>
      <MediaKindIcon kind={attachment.kind} className="size-4 shrink-0 text-[#D91E48]" />
      <span className="min-w-0">
        <span className="font-medium">{kindLabel}</span>
        {detail ? <span className={cn("ml-1.5 truncate", badgeDetail)}>· {detail}</span> : null}
        {statusNote ? <span className={cn("block text-[11px]", badgeSecondary)}>{statusNote}</span> : null}
      </span>
    </div>
  );
}

export const ChatMessageItem = memo(function ChatMessageItem({
  message,
  showWidgetSender,
  widgetSenderName,
  onOpenImage,
}: {
  message: ChatMessage;
  showWidgetSender: boolean;
  widgetSenderName: string;
  onOpenImage: (url: string, alt: string) => void;
}) {
  const { locale } = useI18n();
  const outbound = message.role === "assistant";
  const stamp = useMemo(() => formatChatStamp(message.createdAt, locale), [message.createdAt, locale]);
  const display = useMemo(
    () => parseDisplayMessage({ content: message.content, attachments: message.attachments }),
    [message.content, message.attachments],
  );

  return (
    <article
      className={cn(
        "max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-6 shadow-sm",
        outbound
          ? "ml-auto rounded-br-md bg-white text-black"
          : "mr-auto rounded-bl-md bg-zinc-800 text-zinc-100",
      )}
    >
      {showWidgetSender ? (
        <p
          className={cn(
            "mb-1 text-[10px] font-semibold uppercase tracking-widest",
            outbound ? "text-zinc-500" : "text-zinc-400",
          )}
        >
          {widgetSenderName}
        </p>
      ) : null}
      {display.attachments.map((attachment) => (
        <AttachmentView
          key={attachment.id}
          attachment={attachment}
          isOutgoing={outbound}
          onOpenImage={onOpenImage}
        />
      ))}
      {display.text ? (
        <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {display.text}
        </p>
      ) : null}
      <p className={cn("mt-1 text-[10px] tabular-nums", outbound ? "text-zinc-500" : "text-zinc-400")}>{stamp}</p>
    </article>
  );
});

export const ChatMessageList = memo(function ChatMessageList({
  messages,
  provider,
  operatorName,
  contactTitle,
}: {
  messages: ChatMessage[];
  provider: ChatProvider;
  operatorName: string | null;
  contactTitle: string;
}) {
  const { t } = useI18n();
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setLightbox(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  if (messages.length === 0) {
    return <p className="text-sm text-zinc-400">{t("chats.emptyThread")}</p>;
  }

  const isWidget = provider === "widget";
  const assistantName = operatorName || t("chats.operatorFallback");

  return (
    <>
      {messages.map((message) => (
        <ChatMessageItem
          key={message.id}
          message={message}
          showWidgetSender={isWidget}
          widgetSenderName={message.role === "assistant" ? assistantName : contactTitle}
          onOpenImage={(url, alt) => setLightbox({ url, alt })}
        />
      ))}
      {lightbox ? (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(null)}
          className="theme-dark fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
        >
          <div className="mb-3 flex w-full max-w-5xl items-center justify-end gap-2">
            <a
              href={`${lightbox.url}${lightbox.url.includes("?") ? "&" : "?"}download=1`}
              download
              onClick={(event) => event.stopPropagation()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Download className="size-3.5" strokeWidth={2} />
              {t("chats.mediaDownload")}
            </a>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              aria-label={t("chats.mediaClosePreview")}
              className="grid size-8 place-items-center rounded-lg border border-white/15 bg-zinc-900 text-white hover:bg-zinc-800"
            >
              <X className="size-4" strokeWidth={2} />
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.url}
            alt={lightbox.alt}
            onClick={(event) => event.stopPropagation()}
            className="max-h-[85vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
          />
        </div>
      ) : null}
    </>
  );
});

export const ChatReplyComposer = memo(function ChatReplyComposer({
  conversationId,
  disabled,
  sending,
  onSend,
}: {
  conversationId: string;
  disabled: boolean;
  sending: boolean;
  onSend: (conversationId: string, text: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [reply, setReply] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (sending || disabled) return;
    const text = reply.trim();
    if (!text) return;
    const ok = await onSend(conversationId, text);
    if (ok) setReply("");
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="flex shrink-0 items-center gap-2 border-t border-zinc-800 px-5 py-3"
    >
      <Input
        value={reply}
        onChange={(event) => setReply(event.target.value)}
        placeholder={t("chats.replyPlaceholder")}
        disabled={sending || disabled}
        aria-label={t("chats.replyAria")}
      />
      <Button type="submit" disabled={sending || disabled || !reply.trim()}>
        {sending ? t("chats.sending") : t("chats.send")}
      </Button>
    </form>
  );
});
