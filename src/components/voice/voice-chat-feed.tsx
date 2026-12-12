"use client";

import { ArrowUpRight, Globe, Mic } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import type { SpeechPlaybackSnapshot, VoiceWidgetMessage } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
import type { VoiceWidgetBubbleStyle } from "@/lib/voice/types";
import {
  computeSpeechRevealState,
  estimateSpeechDurationSec,
  parseWidgetMessageSegments,
} from "@/lib/voice/widget-message";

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

function LinkCard({
  link,
  isAccentUserBubble,
  isLight,
  accentColor,
  animate = false,
}: {
  link: { label: string; url: string; domain: string };
  isAccentUserBubble: boolean;
  isLight: boolean;
  accentColor: string;
  animate?: boolean;
}) {
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "group flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-all duration-150",
        animate && "animate-voice-card",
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
  );
}

function StaticMessageBody({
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
            <LinkCard
              key={`${link.url}-${index}`}
              link={link}
              isAccentUserBubble={isAccentUserBubble}
              isLight={isLight}
              accentColor={accentColor}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SynchronizedMessageBody({
  text,
  progress,
  streaming,
  isAccentUserBubble,
  isLight,
  accentColor,
}: {
  text: string;
  progress: number;
  streaming?: boolean;
  isAccentUserBubble: boolean;
  isLight: boolean;
  accentColor: string;
}) {
  const reveal = useMemo(
    () => computeSpeechRevealState(text, progress, { streaming }),
    [progress, streaming, text],
  );

  const visibleTokens = reveal.tokens.filter((token) => token.visible);
  const hasVisibleText = visibleTokens.some((token) => token.type === "word");

  return (
    <div className="grid gap-2">
      {hasVisibleText ? (
        <p className="whitespace-pre-wrap break-words text-[13px] leading-[1.45]">
          {visibleTokens.map((token) => {
            if (token.type === "word") {
              return (
                <span key={token.index}>
                  {token.leadingSpace}
                  <span className="inline-block animate-voice-word">{token.text}</span>
                  {token.trailingSpace}
                </span>
              );
            }
            return (
              <span key={token.index}>
                {token.leadingSpace}
                <span
                  className={cn(
                    "inline-block animate-voice-word font-medium underline decoration-dotted underline-offset-2",
                    isAccentUserBubble ? "text-[#ffffff]" : isLight ? "text-neutral-900" : "text-[#ffffff]",
                  )}
                >
                  {token.label}
                </span>
                {token.trailingSpace}
              </span>
            );
          })}
        </p>
      ) : null}

      {reveal.visibleLinks.length > 0 ? (
        <div className="grid gap-1.5">
          {reveal.visibleLinks.map((link, index) => (
            <LinkCard
              key={`${link.url}-${index}`}
              link={link}
              isAccentUserBubble={isAccentUserBubble}
              isLight={isLight}
              accentColor={accentColor}
              animate
            />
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
  isMuted = false,
  syncTextWithSpeech = true,
  speechRate = 1,
  activeSpokenMessageId = null,
  getSpeechPlaybackSnapshot,
  syncDemoToken = 0,
  error,
  supported,
  limitReached,
  isLight,
  accentColor,
  bubbleStyle = "soft",
  previewMode = false,
  showVoiceStartPrompt = false,
  onStartVoice,
  onSelectChip,
}: {
  messages: VoiceWidgetMessage[];
  greetingText: string;
  chips: string[];
  userSpeaking: boolean;
  interim: string;
  isReplying: boolean;
  isSpeaking: boolean;
  isMuted?: boolean;
  syncTextWithSpeech?: boolean;
  speechRate?: number;
  activeSpokenMessageId?: string | null;
  getSpeechPlaybackSnapshot?: () => SpeechPlaybackSnapshot;
  syncDemoToken?: number;
  error: string | null;
  supported: boolean;
  limitReached: boolean;
  isLight: boolean;
  accentColor: string;
  bubbleStyle?: VoiceWidgetBubbleStyle;
  previewMode?: boolean;
  showVoiceStartPrompt?: boolean;
  onStartVoice?: () => void;
  onSelectChip: (chip: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const lastScrollHeightRef = useRef(0);
  const lastDisplayCountRef = useRef(0);
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const [liveReveal, setLiveReveal] = useState<{ msgId: string; progress: number } | null>(null);
  const [demoReveal, setDemoReveal] = useState<{ token: number; progress: number } | null>(null);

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

  const liveSyncMsgId =
    syncTextWithSpeech && !isMuted && activeSpokenMessageId && (isSpeaking || isReplying)
      ? activeSpokenMessageId
      : null;

  // Синхронизация с реальным прогрессом аудиопотока (Web Audio / PCM / HTTP).
  useEffect(() => {
    if (!liveSyncMsgId || !getSpeechPlaybackSnapshot) return;
    let rafId = 0;
    let maxProgress = 0;

    const tick = () => {
      const snapshot = getSpeechPlaybackSnapshot();
      if (snapshot.activeMessageId !== liveSyncMsgId || snapshot.completed) {
        setLiveReveal({ msgId: liveSyncMsgId, progress: 1 });
        return;
      }

      if (snapshot.speaking) {
        const msg = messagesRef.current.find((item) => item.id === liveSyncMsgId);
        const estDuration = estimateSpeechDurationSec(msg?.content ?? "", speechRate);
        const totalDuration =
          snapshot.streamEnded && snapshot.scheduledDurationSec > 0
            ? snapshot.scheduledDurationSec
            : Math.max(snapshot.scheduledDurationSec, estDuration);
        const ratio = totalDuration > 0 ? Math.min(0.995, snapshot.elapsedSec / totalDuration) : 0;
        if (ratio > maxProgress) {
          maxProgress = ratio;
        }
      }

      setLiveReveal((prev) =>
        prev && prev.msgId === liveSyncMsgId && Math.abs(prev.progress - maxProgress) < 0.008
          ? prev
          : { msgId: liveSyncMsgId, progress: maxProgress },
      );

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [getSpeechPlaybackSnapshot, liveSyncMsgId, speechRate]);

  // Однократная демонстрация плавного проявления последнего ответа в Live-превью при включении тумблера.
  const demoActive = previewMode && syncTextWithSpeech && syncDemoToken > 0 && messages.length === 0;
  useEffect(() => {
    if (!demoActive) return;
    let rafId = 0;
    const durationMs = 2400;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0.04, (now - startedAt) / durationMs));
      setDemoReveal({ token: syncDemoToken, progress });
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [demoActive, syncDemoToken]);

  const getMessageProgress = (msg: VoiceWidgetMessage): number => {
    if (msg.role !== "assistant") return 1;

    if (liveSyncMsgId === msg.id) {
      if (liveReveal && liveReveal.msgId === msg.id) {
        return liveReveal.progress;
      }
      return 0;
    }

    if (demoActive && msg.id === "preview-assistant-1") {
      if (demoReveal && demoReveal.token === syncDemoToken) {
        return demoReveal.progress;
      }
      return 0.04;
    }

    return 1;
  };

  const activeMessageHiddenWaitingForAudio = Boolean(
    liveSyncMsgId &&
      (() => {
        const msg = displayMessages.find((item) => item.id === liveSyncMsgId);
        if (!msg) return false;
        const progress = getMessageProgress(msg);
        return progress <= 0 || computeSpeechRevealState(msg.content, progress, { streaming: msg.streaming }).revealedWords === 0;
      })(),
  );

  // Умный автоскролл: следует за лентой только когда пользователь у нижнего края или сам отправил сообщение.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const prevCount = lastDisplayCountRef.current;
    const prevHeight = lastScrollHeightRef.current;
    const nextCount = displayMessages.length;
    const nextHeight = el.scrollHeight;
    const lastMsg = displayMessages[nextCount - 1];
    const userJustSent = nextCount > prevCount && lastMsg?.role === "user";

    lastDisplayCountRef.current = nextCount;
    lastScrollHeightRef.current = nextHeight;

    if (userJustSent) {
      isNearBottomRef.current = true;
      el.scrollTo({ top: nextHeight, behavior: "smooth" });
      return;
    }

    if (isNearBottomRef.current && nextHeight !== prevHeight) {
      el.scrollTop = nextHeight;
    }
  }, [demoReveal, displayMessages, interim, isReplying, isSpeaking, liveReveal, userSpeaking]);

  const showChipsInFeed = messages.length === 0 && chips.length > 0;
  const hasUserMessages = displayMessages.some((msg) => msg.role === "user");
  const effectiveAccent = accentColor || "#cf0234";
  const liveUserBubble = resolveBubbleAppearance({
    isUser: true,
    isLight,
    bubbleStyle,
    accentColor,
  });

  const lastMessage = displayMessages[displayMessages.length - 1];
  const showThinkingPill =
    (isReplying || isSpeaking) && (!lastMessage?.streaming || activeMessageHiddenWaitingForAudio);

  return (
    <div
      ref={scrollRef}
      onScroll={() => {
        const el = scrollRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        isNearBottomRef.current = distanceFromBottom <= 56;
      }}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-3.5",
        isLight ? "bg-neutral-50/80" : "bg-zinc-950/90",
      )}
    >
      {displayMessages.map((msg) => {
        const isUser = msg.role === "user";
        const progress = getMessageProgress(msg);
        const isAnimated = !isUser && progress < 1;

        if (isAnimated) {
          const previewReveal = computeSpeechRevealState(msg.content, progress, { streaming: msg.streaming });
          if (previewReveal.revealedWords === 0) {
            return null;
          }
        }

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
              {isAnimated ? (
                <SynchronizedMessageBody
                  text={msg.content}
                  progress={progress}
                  streaming={msg.streaming}
                  isAccentUserBubble={appearance.isAccentUserBubble}
                  isLight={isLight}
                  accentColor={accentColor}
                />
              ) : (
                <StaticMessageBody
                  text={msg.content}
                  isAccentUserBubble={appearance.isAccentUserBubble}
                  isLight={isLight}
                  accentColor={accentColor}
                />
              )}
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
      {showThinkingPill ? (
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

      {/* Вариант А: воздушное голосовое приглашение в пустой центральной/нижней области чата */}
      {!hasUserMessages && supported && !limitReached && onStartVoice ? (
        <div
          aria-hidden={!showVoiceStartPrompt}
          className={cn(
            "flex flex-col items-center justify-end transition-all duration-200 ease-out",
            showVoiceStartPrompt
              ? "flex-1 pb-2 pt-4 opacity-100 translate-y-0 scale-100"
              : "pointer-events-none max-h-0 flex-none overflow-hidden py-0 opacity-0 translate-y-2 scale-95",
          )}
        >
          <div className="relative flex flex-col items-center gap-2 text-center">
            <span
              aria-hidden="true"
              className="animate-voice-cta-halo pointer-events-none absolute -inset-x-3 -top-1.5 h-12 rounded-full blur-xl"
              style={{ backgroundColor: effectiveAccent }}
            />
            <button
              type="button"
              onClick={onStartVoice}
              tabIndex={showVoiceStartPrompt ? 0 : -1}
              className={cn(
                "group relative inline-flex items-center gap-2.5 rounded-full border py-2 pr-4 pl-2 text-[13px] font-semibold shadow-lg transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.98]",
                isLight
                  ? "border-neutral-200/90 bg-[#ffffff] text-neutral-900 shadow-[0_12px_30px_-12px_rgba(15,23,42,0.2)] hover:border-neutral-300"
                  : "border-white/15 bg-zinc-900/95 text-[#ffffff] shadow-[0_14px_32px_-12px_rgba(0,0,0,0.7)] hover:border-white/25",
              )}
            >
              <span
                className="grid size-7 shrink-0 place-items-center rounded-full text-[#ffffff] shadow-xs transition-transform duration-150 group-hover:scale-105"
                style={{ backgroundColor: effectiveAccent }}
              >
                <Mic className="size-3.5" strokeWidth={2.2} />
              </span>
              <span className="tracking-[-0.01em]">Нажмите и спросите голосом</span>
              <span aria-hidden="true" className="inline-flex h-3 items-end gap-[2px]">
                <span
                  className="h-2 w-[2px] rounded-full animate-voice-eq"
                  style={{ backgroundColor: effectiveAccent, animationDelay: "0ms" }}
                />
                <span
                  className="h-3 w-[2px] rounded-full animate-voice-eq"
                  style={{ backgroundColor: effectiveAccent, animationDelay: "160ms" }}
                />
                <span
                  className="h-2 w-[2px] rounded-full animate-voice-eq"
                  style={{ backgroundColor: effectiveAccent, animationDelay: "320ms" }}
                />
              </span>
            </button>
            <p className={cn("relative text-[11px]", isLight ? "text-neutral-500" : "text-zinc-400")}>
              Микрофон включится сразу
            </p>
          </div>
        </div>
      ) : null}

      {/* Чипсы-подсказки в пустом чате */}
      {showChipsInFeed ? (
        <div
          className={cn(
            "flex flex-wrap gap-1.5 pt-2",
            showVoiceStartPrompt ? "justify-center" : "mt-auto",
          )}
        >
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
