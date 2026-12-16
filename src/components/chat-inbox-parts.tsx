"use client";

import { memo, useMemo, useState, type FormEvent } from "react";
import { MessagesSquare } from "lucide-react";

import { ChannelIcon } from "@/components/channel-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ChatMessage, ChatProvider, ChatThread } from "@/lib/chat-types";
import { channelLabel } from "@/lib/integration-catalog";
import { cn } from "@/lib/utils";

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export function formatChatStamp(value: string | null) {
  if (!value) return "";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const dubai = new Date(time + 4 * 60 * 60 * 1000);
  const hours = String(dubai.getUTCHours()).padStart(2, "0");
  const minutes = String(dubai.getUTCMinutes()).padStart(2, "0");
  return `${dubai.getUTCDate()} ${MONTHS[dubai.getUTCMonth()]}, ${hours}:${minutes}`;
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

export const ChatThreadRow = memo(function ChatThreadRow({
  thread,
  active,
  onOpen,
}: {
  thread: ChatThread;
  active: boolean;
  onOpen: (id: string) => void;
}) {
  const stamp = useMemo(() => formatChatStamp(thread.lastMessageAt), [thread.lastMessageAt]);
  const providerLabel = channelLabel(thread.provider);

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
          <span className="mt-1 block truncate text-sm text-zinc-400">
            {thread.preview || "Нет сообщений"}
          </span>
        </span>
      </button>
    </li>
  );
});

export const ChatMessageItem = memo(function ChatMessageItem({
  message,
  showWidgetSender,
  widgetSenderName,
}: {
  message: ChatMessage;
  showWidgetSender: boolean;
  widgetSenderName: string;
}) {
  const outbound = message.role === "assistant";
  const stamp = useMemo(() => formatChatStamp(message.createdAt), [message.createdAt]);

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
      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.content}</p>
      <p className={cn("mt-1 text-[10px]", outbound ? "text-zinc-500" : "text-zinc-400")}>{stamp}</p>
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
  if (messages.length === 0) {
    return <p className="text-sm text-zinc-400">В этом диалоге пока нет сообщений.</p>;
  }

  const isWidget = provider === "widget";
  const assistantName = operatorName || "Оператор";

  return (
    <>
      {messages.map((message) => (
        <ChatMessageItem
          key={message.id}
          message={message}
          showWidgetSender={isWidget}
          widgetSenderName={message.role === "assistant" ? assistantName : contactTitle}
        />
      ))}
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
      className="flex items-center gap-2 border-t border-zinc-800 px-5 py-3"
    >
      <Input
        value={reply}
        onChange={(event) => setReply(event.target.value)}
        placeholder="Ответ клиенту"
        disabled={sending || disabled}
        aria-label="Ответ клиенту"
      />
      <Button type="submit" disabled={sending || disabled || !reply.trim()}>
        {sending ? "Отправка" : "Отправить"}
      </Button>
    </form>
  );
});
