"use client";

import { ArrowUpRight, Globe } from "lucide-react";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";

import type { VoiceWidgetMessage } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
import type { VoiceWidgetBubbleStyle } from "@/lib/voice/types";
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

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) {
    return `rgba(207, 2, 52, ${alpha})`;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function resolveBubbleAppearance({
  isUser,
  isLight,
  bubbleStyle,
  accentColor,
}: {
  isUser: boolean;
  isLight: boolean;
  bubbleStyle: VoiceWidgetBubbleStyle;
  accentColor: string;
}): {
  className: string;
  style?: CSSProperties;
  isAccentUserBubble: boolean;
} {
  if (isUser) {
    if (bubbleStyle === "user_accent") {
      return {
        className: "rounded-br-md text-[#ffffff] shadow-xs",
        style: { backgroundColor: accentColor },
        isAccentUserBubble: true,
      };
    }
    return {
      className: isLight
        ? "rounded-br-md border border-neutral-300/90 bg-[#ffffff] text-neutral-900 shadow-2xs"
        : "rounded-br-md border border-white/15 bg-zinc-800/95 text-[#ffffff]",
      isAccentUserBubble: false,
    };
  }

  if (bubbleStyle === "assistant_accent") {
    return {
      className: isLight
        ? "rounded-bl-md border text-neutral-900 shadow-2xs"
        : "rounded-bl-md border text-zinc-100",
      style: {
        backgroundColor: hexToRgba(accentColor, isLight ? 0.08 : 0.14),
        borderColor: hexToRgba(accentColor, isLight ? 0.28 : 0.34),
      },
      isAccentUserBubble: false,
    };
  }

  return {
    className: isLight
      ? "rounded-bl-md border border-neutral-200/80 bg-neutral-100 text-neutral-900"
      : "rounded-bl-md border border-white/10 bg-zinc-900/90 text-zinc-100",
    isAccentUserBubble: false,
  };
}

function MessageBody({
  text,
  isAccentUserBubble,
  isLight,
  accentColor,
}: {
  text: string;
  isAccentUserBubble: boolean;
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
                  isAccentUserBubble ? "text-[#ffffff]" : isLight ? "text-neutral-900" : "text-[#ffffff]",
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
                isAccentUserBubble
                  ? "border-white/25 bg-black/20 text-[#ffffff] hover:bg-black/30"
                  : isLight
                    ? "border-neutral-200/90 bg-[#ffffff] text-neutral-900 shadow-2xs hover:border-neutral-300 hover:bg-neutral-50"
                    : "border-white/12 bg-black/35 text-zinc-100 hover:border-white/25 hover:bg-black/50",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-lg",
                    isAccentUserBubble
                      ? "bg-white/15 text-[#ffffff]"
                      : isLight
                        ? "bg-neutral-100 text-neutral-700"
                        : "bg-white/[0.08] text-zinc-200",
                  )}
                  style={!isAccentUserBubble ? { color: accentColor } : undefined}
                >
                  <Globe className="size-3.5" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold leading-tight">{link.label}</span>
                  <span
                    className={cn(
                      "block truncate text-[10.5px] leading-tight",
                      isAccentUserBubble ? "text-white/75" : isLight ? "text-neutral-500" : "text-zinc-400",
                    )}
                  >
                    {link.domain}
                  </span>
                </span>
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition-transform group-hover:translate-x-0.5",
                  isAccentUserBubble
                    ? "bg-white/15 text-[#ffffff]"
                    : isLight
                      ? "bg-neutral-900 text-[#ffffff]"
                      : "bg-white/12 text-[#ffffff]",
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
  bubbleStyle = "soft",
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
  bubbleStyle?: VoiceWidgetBubbleStyle;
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
  const liveUserBubble = resolveBubbleAppearance({
    isUser: true,
    isLight,
    bubbleStyle,
    accentColor,
  });

  return (
    <div
      ref={scrollRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-3.5",
        isLight ? "bg-neutral-50/80" : "bg-zinc-950/90",
      )}
    >
      {displayMessages.map((msg) => {
        const isUser = msg.role === "user";
        const appearance = resolveBubbleAppearance({
          isUser,
          isLight,
          bubbleStyle,
          accentColor,
        });
        return (
          <div key={msg.id} className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}>
            <div
              className={cn("max-w-[86%] rounded-2xl px-3.5 py-2.5", appearance.className)}
              style={appearance.style}
            >
              <MessageBody
                text={msg.content}
                isAccentUserBubble={appearance.isAccentUserBubble}
                isLight={isLight}
                accentColor={accentColor}
              />
            </div>
          </div>
        );
      })}

      {/* Живая реплика пользователя во время речи */}
      {userSpeaking ? (
        <div className="flex justify-end">
          <div
            className={cn("max-w-[82%] rounded-2xl px-3.5 py-2 text-[12.5px] opacity-90", liveUserBubble.className)}
            style={liveUserBubble.style}
          >
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  "size-1.5 animate-pulse rounded-full",
                  liveUserBubble.isAccentUserBubble || !isLight ? "bg-[#ffffff]" : "bg-neutral-500",
                )}
              />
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
              isLight ? "border-neutral-200 bg-neutral-100 text-neutral-500" : "border-white/10 bg-zinc-900 text-zinc-400",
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
                  ? "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-100"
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
