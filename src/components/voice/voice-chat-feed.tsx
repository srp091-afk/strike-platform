"use client";

import { ArrowUpRight, Globe } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

import type { VoiceWidgetMessage } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
import { parseWidgetMessageSegments } from "@/lib/voice/widget-message";

const PREVIEW_SAMPLE_MESSAGES: readonly VoiceWidgetMessage[] = [
  {
    id: "preview-user-1",
    role: "user",
    content: "Подскажите, где посмотреть актуальный прайс и примеры работ?",
    source: "voice",
  },
  {
    id: "preview-assistant-1",
    role: "assistant",
    content:
      "Конечно! С удовольствием расскажу условия голосом, а подробный прайс и кейсы можно открыть прямо здесь: [Смотреть каталог и цены](https://strikeplatform.io/catalog)",
    source: "voice",
  },
];

function MessageBody({
  text,
  isUser,
  isLight,
  accentColor,
}: {
  text: string;
  isUser: boolean;
  isLight: boolean;
  accentColor: string;
}) {
  const segments = useMemo(() => parseWidgetMessageSegments(text), [text]);
  const textParts = segments.filter((segment) => segment.type === "text");
  const linkParts = segments.filter((segment) => segment.type === "link");
  const hasInlineText = textParts.some((part) => part.text.trim().length > 0);

  return (
    <div className="grid gap-2">
      {hasInlineText || linkParts.length === 0 ? (
        <p className="whitespace-pre-wrap break-words text-[13px] leading-[1.45]">
          {segments.map((segment, index) => {
            if (segment.type === "text") {
              return <span key={index}>{segment.text}</span>;
            }
            return (
              <span
                key={index}
                className={cn(
                  "font-medium underline decoration-dotted underline-offset-2",
                  isUser ? "text-[#ffffff]" : isLight ? "text-zinc-900" : "text-white",
                )}
              >
                {segment.label}
              </span>
            );
          })}
        </p>
      ) : null}

      {linkParts.length > 0 ? (
        <div className="grid gap-1.5">
          {linkParts.map((link, index) => (
            <a
              key={`${link.url}-${index}`}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                "group flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-all duration-150",
                isUser
                  ? "border-white/25 bg-black/20 text-[#ffffff] hover:bg-black/30"
                  : isLight
                    ? "border-zinc-200/90 bg-zinc-50/90 text-zinc-900 hover:border-zinc-300 hover:bg-zinc-100"
                    : "border-white/12 bg-white/[0.06] text-zinc-100 hover:border-white/25 hover:bg-white/[0.11]",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-lg",
                    isUser ? "bg-white/15 text-[#ffffff]" : isLight ? "bg-white text-zinc-700 shadow-2xs" : "bg-black/40 text-zinc-200",
                  )}
                  style={!isUser ? { color: accentColor } : undefined}
                >
                  <Globe className="size-3.5" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold leading-tight">{link.label}</span>
                  <span
                    className={cn(
                      "block truncate text-[10.5px] leading-tight",
                      isUser ? "text-white/75" : isLight ? "text-zinc-500" : "text-zinc-400",
                    )}
                  >
                    {link.domain}
                  </span>
                </span>
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition-transform group-hover:translate-x-0.5",
                  isUser
                    ? "bg-white/15 text-[#ffffff]"
                    : isLight
                      ? "bg-zinc-900 text-[#ffffff]"
                      : "bg-white/10 text-white",
                )}
              >
                Открыть
                <ArrowUpRight className="size-3" />
              </span>
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function VoiceChatFeed({
  messages,
  greetingText,
  chips,
  userSpeaking,
  interim,
  isReplying,
  isSpeaking,
  error,
  supported,
  limitReached,
  isLight,
  accentColor,
  previewMode = false,
  onSelectChip,
}: {
  messages: VoiceWidgetMessage[];
  greetingText: string;
  chips: string[];
  userSpeaking: boolean;
  interim: string;
  isReplying: boolean;
  isSpeaking: boolean;
  error: string | null;
  supported: boolean;
  limitReached: boolean;
  isLight: boolean;
  accentColor: string;
  previewMode?: boolean;
  onSelectChip: (chip: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const displayMessages = useMemo(() => {
    if (messages.length > 0) return messages;
    const base: VoiceWidgetMessage[] = greetingText.trim()
      ? [{ id: "greeting-initial", role: "assistant", content: greetingText.trim(), source: "voice" }]
      : [];
    if (previewMode) {
      return [...base, ...PREVIEW_SAMPLE_MESSAGES];
    }
    return base;
  }, [greetingText, messages, previewMode]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [displayMessages, interim, isReplying, isSpeaking, userSpeaking]);

  const showChipsInFeed = messages.length === 0 && chips.length > 0;

  return (
    <div
      ref={scrollRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-3.5",
        isLight ? "bg-zinc-50/75" : "bg-zinc-950/90",
      )}
    >
      {displayMessages.map((msg) => {
        const isUser = msg.role === "user";
        return (
          <div key={msg.id} className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[86%] rounded-2xl px-3.5 py-2.5 shadow-2xs",
                isUser
                  ? "rounded-br-md text-[#ffffff]"
                  : isLight
                    ? "rounded-bl-md border border-zinc-200/90 bg-white text-zinc-900"
                    : "rounded-bl-md border border-zinc-800/90 bg-zinc-900/95 text-zinc-100",
              )}
              style={isUser ? { backgroundColor: accentColor } : undefined}
            >
              <MessageBody text={msg.content} isUser={isUser} isLight={isLight} accentColor={accentColor} />
            </div>
          </div>
        );
      })}

      {/* Живая реплика пользователя во время речи */}
      {userSpeaking ? (
        <div className="flex justify-end">
          <div
            className="max-w-[82%] rounded-2xl rounded-br-md px-3.5 py-2 text-[12.5px] text-[#ffffff] opacity-85"
            style={{ backgroundColor: accentColor }}
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 animate-pulse rounded-full bg-white" />
              <span>{interim || "Слушаю…"}</span>
            </span>
          </div>
        </div>
      ) : null}

      {/* Индикатор «думает / говорит» */}
      {(isReplying || isSpeaking) && !displayMessages[displayMessages.length - 1]?.streaming ? (
        <div className="flex justify-start">
          <div
            className={cn(
              "inline-flex items-center gap-2 rounded-2xl rounded-bl-md border px-3 py-2 text-xs",
              isLight ? "border-zinc-200 bg-white text-zinc-500" : "border-zinc-800 bg-zinc-900 text-zinc-400",
            )}
          >
            <span className="flex gap-1">
              <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.2s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.1s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-current" />
            </span>
            <span>{isSpeaking ? "Говорит…" : "Думает…"}</span>
          </div>
        </div>
      ) : null}

      {/* Чипсы-подсказки в пустом чате */}
      {showChipsInFeed ? (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={limitReached}
              onClick={() => onSelectChip(chip)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-left text-xs font-medium transition-colors disabled:opacity-40",
                isLight
                  ? "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100"
                  : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800",
              )}
            >
              {chip}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className={cn(
            "rounded-xl border px-3 py-2 text-xs",
            isLight ? "border-rose-200 bg-rose-50 text-rose-700" : "border-rose-900/60 bg-rose-950/40 text-rose-300",
          )}
        >
          {error}
        </p>
      ) : !supported ? (
        <p
          role="alert"
          className={cn(
            "rounded-xl border px-3 py-2 text-xs",
            isLight ? "border-amber-200 bg-amber-50 text-amber-800" : "border-amber-900/60 bg-amber-950/40 text-amber-300",
          )}
        >
          Микрофон недоступен в этом браузере — используйте Chrome/Safari или текстовый ввод.
        </p>
      ) : null}
    </div>
  );
}
