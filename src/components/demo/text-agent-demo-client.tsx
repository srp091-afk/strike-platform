"use client";

import { ArrowDown, ArrowUp, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import TextareaAutosize from "react-textarea-autosize";

import {
  DemoLanguageHeaderSwitcher,
  DemoLanguageStartOverlay,
} from "@/components/demo/demo-language-selector";
import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { TextDemoMarkdown } from "@/components/demo/text-demo-markdown";
import { TextDemoSphere, type TextDemoSphereState } from "@/components/demo/text-demo-sphere";
import {
  computeRevealStep,
  TEXT_DEMO_MAX_MESSAGE_CHARS,
  type PublicTextDemoPayload,
} from "@/lib/demo/text-demo-config";
import { cn } from "@/lib/utils";
import {
  DEFAULT_DEMO_LANGUAGE,
  getDemoDirection,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  error?: boolean;
};

type TranslatedCopy = {
  greeting: string;
  subtitle: string;
  suggestedQuestions: string[];
};

type LocalizedDemoStrings = {
  badge: string;
  pickerTitle: string;
  pickerSubtitle: string;
  statusOnline: string;
  statusThinking: string;
  statusTyping: string;
  thinkingLabel: string;
  restart: string;
  placeholder: string;
  sendAria: string;
  scrollToBottom: string;
  skipAnimationHint: string;
  retry: string;
  genericError: string;
  rateLimitError: string;
  greetingBadge: string;
  newChatConfirm: string;
};

function getTextDemoStrings(lang: DemoLanguageCode): LocalizedDemoStrings {
  if (lang === "ru") {
    return {
      badge: "AI Текстовое демо",
      pickerTitle: "Выберите язык для старта",
      pickerSubtitle:
        "Выберите удобный язык — интерфейс, приветствие и переписка с ИИ-агентом сразу подстроятся под вас.",
      statusOnline: "онлайн",
      statusThinking: "думает…",
      statusTyping: "печатает…",
      thinkingLabel: "Агент печатает…",
      restart: "Начать заново",
      placeholder: "Напишите сообщение…",
      sendAria: "Отправить сообщение",
      scrollToBottom: "К последним сообщениям",
      skipAnimationHint: "Нажмите, чтобы показать весь ответ",
      retry: "Повторить",
      genericError: "Не удалось получить ответ от агента. Попробуйте ещё раз.",
      rateLimitError: "Слишком много сообщений. Подождите минуту и попробуйте снова.",
      greetingBadge: "Онлайн-консультант",
      newChatConfirm: "Сбросить переписку?",
    };
  }
  if (lang === "sk") {
    return {
      badge: "AI Textové demo",
      pickerTitle: "Vyberte si jazyk na začiatok",
      pickerSubtitle:
        "Vyberte si preferovaný jazyk — rozhranie, pozdrav aj konverzácia s AI agentom sa okamžite prispôsobia.",
      statusOnline: "online",
      statusThinking: "premýšľa…",
      statusTyping: "píše…",
      thinkingLabel: "Agent píše…",
      restart: "Začať znova",
      placeholder: "Napíšte správu…",
      sendAria: "Odoslať správu",
      scrollToBottom: "Na koniec konverzácie",
      skipAnimationHint: "Kliknite pre zobrazenie celej odpovede",
      retry: "Skúsiť znova",
      genericError: "Nepodarilo sa získať odpoveď od agenta. Skúste to znova.",
      rateLimitError: "Príliš veľa správ. Počkajte minútu a skúste to znova.",
      greetingBadge: "Online konzultant",
      newChatConfirm: "Vynulovať konverzáciu?",
    };
  }
  return {
    badge: "AI Chat Demo",
    pickerTitle: "Hi! Pick your language to start",
    pickerSubtitle:
      "Choose your preferred language — the interface, greeting, and chat conversation will adapt instantly.",
    statusOnline: "online",
    statusThinking: "thinking…",
    statusTyping: "typing…",
    thinkingLabel: "Agent is typing…",
    restart: "Restart",
    placeholder: "Type a message…",
    sendAria: "Send message",
    scrollToBottom: "Scroll to latest",
    skipAnimationHint: "Click to show full reply",
    retry: "Retry",
    genericError: "Failed to get a response from the agent. Please try again.",
    rateLimitError: "Too many messages. Please wait a minute and try again.",
    greetingBadge: "Online assistant",
    newChatConfirm: "Reset chat?",
  };
}

function getAccentContrast(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.68 ? "#09090b" : "#ffffff";
}

function makeMessageId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function AgentAvatar({
  avatarUrl,
  displayName,
  accentColor,
  sizeClass = "size-8",
}: {
  avatarUrl: string | null;
  displayName: string;
  accentColor: string;
  sizeClass?: string;
}) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt={displayName}
        className={cn(sizeClass, "shrink-0 rounded-full border border-white/15 object-cover shadow-md")}
      />
    );
  }
  return (
    <span
      className={cn(
        sizeClass,
        "grid shrink-0 place-items-center rounded-full border border-white/15 shadow-md",
      )}
      style={{
        background: `radial-gradient(circle at 30% 30%, ${accentColor}, #14050A)`,
      }}
    >
      <Sparkles className="size-3.5 text-white/95" strokeWidth={2} />
    </span>
  );
}

export function TextAgentDemoClient({
  demo,
  initialLang = null,
}: {
  demo: PublicTextDemoPayload;
  initialLang?: DemoLanguageCode | null;
}) {
  const [selectedLang, setSelectedLang] = useState<DemoLanguageCode>(
    initialLang ?? DEFAULT_DEMO_LANGUAGE,
  );
  const [showStartPicker, setShowStartPicker] = useState<boolean>(
    demo.showLanguagePicker && initialLang === null,
  );
  const [isPickerClosing, setIsPickerClosing] = useState(false);

  const [copy, setCopy] = useState<TranslatedCopy>({
    greeting: demo.greeting,
    subtitle: demo.subtitle,
    suggestedQuestions: demo.suggestedQuestions,
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<TextDemoSphereState>("idle");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastUserPrompt, setLastUserPrompt] = useState<string | null>(null);
  const [greetingRevealed, setGreetingRevealed] = useState<number>(
    demo.typingAnimation ? 0 : demo.greeting.length,
  );
  const [activeAssistantId, setActiveAssistantId] = useState<string | null>(null);
  const [activeFullText, setActiveFullText] = useState<string>("");
  const [activeRevealedChars, setActiveRevealedChars] = useState<number>(0);
  const [streamDone, setStreamDone] = useState<boolean>(true);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const sessionIdRef = useRef<string>(makeMessageId("sess"));
  const selectedLangRef = useRef<DemoLanguageCode>(selectedLang);
  const translationCacheRef = useRef<Map<DemoLanguageCode, TranslatedCopy>>(new Map());
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const activeFullTextRef = useRef("");
  const streamDoneRef = useRef(true);
  const activeAssistantIdRef = useRef<string | null>(null);
  const skipRevealRef = useRef(false);

  const strings = useMemo(() => getTextDemoStrings(selectedLang), [selectedLang]);
  const dir = useMemo(() => getDemoDirection(selectedLang), [selectedLang]);
  const accentFg = useMemo(() => getAccentContrast(demo.accentColor), [demo.accentColor]);
  const hasStarted = messages.length > 0;
  const isBusy = phase === "thinking" || phase === "responding";
  const animateTyping = demo.typingAnimation && !prefersReducedMotion;

  useEffect(() => {
    selectedLangRef.current = selectedLang;
  }, [selectedLang]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  useEffect(() => {
    document.title = `${demo.displayName} — AI Chat Demo`;
  }, [demo.displayName]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  // Плавное появление приветствия на стартовом экране
  useEffect(() => {
    const full = copy.greeting;
    if (showStartPicker && !isPickerClosing) return;
    if (!animateTyping) {
      const raf = window.requestAnimationFrame(() => setGreetingRevealed(full.length));
      return () => window.cancelAnimationFrame(raf);
    }
    if (greetingRevealed >= full.length) return;

    const { nextChars, intervalMs } = computeRevealStep(full.length, greetingRevealed, full);
    const timer = window.setTimeout(() => {
      setGreetingRevealed(nextChars);
    }, intervalMs);
    return () => window.clearTimeout(timer);
  }, [animateTyping, copy.greeting, greetingRevealed, isPickerClosing, showStartPicker]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    nearBottomRef.current = true;
    setShowScrollButton(false);
  }, []);

  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 88;
    nearBottomRef.current = nearBottom;
    setShowScrollButton(!nearBottom && el.scrollHeight > el.clientHeight + 80);
  }, []);

  // Плавный движок пословной/символьной отрисовки активного ответа
  useEffect(() => {
    if (!activeAssistantId) return;

    if (!animateTyping || skipRevealRef.current) {
      const full = activeFullText;
      const raf = window.requestAnimationFrame(() => {
        setActiveRevealedChars(full.length);
        if (streamDone) {
          setMessages((prev) =>
            prev.map((m) => (m.id === activeAssistantId ? { ...m, content: full } : m)),
          );
          setActiveAssistantId(null);
          activeAssistantIdRef.current = null;
          setPhase("idle");
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }

    if (activeRevealedChars < activeFullText.length) {
      const { nextChars, intervalMs } = computeRevealStep(
        activeFullText.length,
        activeRevealedChars,
        activeFullText,
      );
      const timer = window.setTimeout(() => {
        setActiveRevealedChars(nextChars);
        if (nearBottomRef.current && feedRef.current) {
          feedRef.current.scrollTop = feedRef.current.scrollHeight;
        }
      }, intervalMs);
      return () => window.clearTimeout(timer);
    }

    if (streamDone && activeFullText.length > 0) {
      const raf = window.requestAnimationFrame(() => {
        const finalText = activeFullTextRef.current;
        setMessages((prev) =>
          prev.map((m) => (m.id === activeAssistantId ? { ...m, content: finalText } : m)),
        );
        setActiveAssistantId(null);
        activeAssistantIdRef.current = null;
        setPhase("idle");
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [activeAssistantId, activeFullText, activeRevealedChars, animateTyping, streamDone]);

  // Автоскролл при новых сообщениях или фазе thinking
  useEffect(() => {
    if (!hasStarted || !nearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      const el = feedRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [hasStarted, messages.length, phase]);

  const preloadTranslation = useCallback(
    async (lang: DemoLanguageCode) => {
      const cached = translationCacheRef.current.get(lang);
      if (cached) {
        if (selectedLangRef.current === lang) {
          setCopy(cached);
          setGreetingRevealed(animateTyping ? 0 : cached.greeting.length);
        }
        return;
      }

      try {
        const res = await fetch(`/api/demo/${encodeURIComponent(demo.slug)}/translate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetLang: lang }),
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as Partial<TranslatedCopy> | null;
        if (!data) return;

        const nextEntry: TranslatedCopy = {
          greeting: typeof data.greeting === "string" && data.greeting.trim() ? data.greeting : demo.greeting,
          subtitle: typeof data.subtitle === "string" ? data.subtitle : demo.subtitle,
          suggestedQuestions: Array.isArray(data.suggestedQuestions)
            ? data.suggestedQuestions.filter((i): i is string => typeof i === "string")
            : demo.suggestedQuestions,
        };
        translationCacheRef.current.set(lang, nextEntry);
        if (selectedLangRef.current === lang) {
          setCopy(nextEntry);
          setGreetingRevealed(animateTyping ? 0 : nextEntry.greeting.length);
        }
      } catch {
        // Keep current copy on transient network error.
      }
    },
    [animateTyping, demo.greeting, demo.slug, demo.subtitle, demo.suggestedQuestions],
  );

  useEffect(() => {
    if (initialLang) {
      void preloadTranslation(initialLang);
    }
  }, [initialLang, preloadTranslation]);

  const handleSelectLanguage = useCallback(
    (lang: DemoLanguageCode, source: "start" | "header") => {
      selectedLangRef.current = lang;
      setSelectedLang(lang);

      const cached = translationCacheRef.current.get(lang);
      if (cached) {
        setCopy(cached);
        setGreetingRevealed(animateTyping ? 0 : cached.greeting.length);
      } else {
        void preloadTranslation(lang);
      }

      if (typeof window !== "undefined") {
        try {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set("lang", lang);
          window.history.replaceState(null, "", nextUrl.toString());
        } catch {
          // Ignore URL update errors.
        }
      }

      if (source === "start") {
        setIsPickerClosing(true);
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          setShowStartPicker(false);
          setIsPickerClosing(false);
          setGreetingRevealed(animateTyping ? 0 : copy.greeting.length);
        }, 260);
      }
    },
    [animateTyping, copy.greeting.length, preloadTranslation],
  );

  const handleRestart = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    sessionIdRef.current = makeMessageId("sess");
    setMessages([]);
    setDraft("");
    setPhase("idle");
    setErrorBanner(null);
    setActiveAssistantId(null);
    activeAssistantIdRef.current = null;
    setActiveFullText("");
    activeFullTextRef.current = "";
    setActiveRevealedChars(0);
    setStreamDone(true);
    streamDoneRef.current = true;
    skipRevealRef.current = false;
    setShowScrollButton(false);
    nearBottomRef.current = true;
    setLastUserPrompt(null);
    setGreetingRevealed(animateTyping ? 0 : copy.greeting.length);
  }, [animateTyping, copy.greeting.length]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim().slice(0, TEXT_DEMO_MAX_MESSAGE_CHARS);
      if (!text || isBusy) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setErrorBanner(null);
      setDraft("");
      setLastUserPrompt(text);
      nearBottomRef.current = true;
      skipRevealRef.current = false;

      const userMessage: ChatMessage = {
        id: makeMessageId("u"),
        role: "user",
        content: text,
      };

      const historyPayload = [
        ...messages.filter((m) => !m.error && m.content.trim()),
        userMessage,
      ].map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMessage]);
      setPhase("thinking");

      const delayStartMs = Date.now();
      const minThinkingMs = Math.max(0, Math.round(demo.responseDelaySec * 1000));

      try {
        const response = await fetch(`/api/demo/${encodeURIComponent(demo.slug)}/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: historyPayload,
            sessionId: sessionIdRef.current,
            lang: selectedLangRef.current,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as { error?: string } | null;
          const errMsg =
            response.status === 429
              ? payload?.error || strings.rateLimitError
              : payload?.error || strings.genericError;
          setErrorBanner(errMsg);
          setPhase("idle");
          return;
        }

        if (!response.body) {
          setErrorBanner(strings.genericError);
          setPhase("idle");
          return;
        }

        const elapsed = Date.now() - delayStartMs;
        if (elapsed < minThinkingMs) {
          await new Promise<void>((resolve) => {
            const t = window.setTimeout(resolve, minThinkingMs - elapsed);
            controller.signal.addEventListener("abort", () => {
              window.clearTimeout(t);
              resolve();
            }, { once: true });
          });
          if (controller.signal.aborted) return;
        }

        const assistantId = makeMessageId("a");
        activeAssistantIdRef.current = assistantId;
        activeFullTextRef.current = "";
        streamDoneRef.current = false;

        setMessages((prev) => [...prev, { id: assistantId, role: "assistant", content: "" }]);
        setActiveAssistantId(assistantId);
        setActiveFullText("");
        setActiveRevealedChars(0);
        setStreamDone(false);
        setPhase("responding");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let accumulated = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (controller.signal.aborted) return;
          const chunk = decoder.decode(value, { stream: true });
          if (chunk) {
            accumulated += chunk;
            activeFullTextRef.current = accumulated;
            setActiveFullText(accumulated);
          }
        }
        const tail = decoder.decode();
        if (tail) {
          accumulated += tail;
          activeFullTextRef.current = accumulated;
          setActiveFullText(accumulated);
        }

        if (!accumulated.trim()) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
          setActiveAssistantId(null);
          activeAssistantIdRef.current = null;
          setErrorBanner(strings.genericError);
          setPhase("idle");
          return;
        }

        streamDoneRef.current = true;
        setStreamDone(true);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("[text demo chat]", error);
        setErrorBanner(strings.genericError);
        setActiveAssistantId(null);
        activeAssistantIdRef.current = null;
        setPhase("idle");
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [demo.responseDelaySec, demo.slug, isBusy, messages, strings.genericError, strings.rateLimitError],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(draft);
    }
  };

  const handleSkipReveal = useCallback(() => {
    if (!activeAssistantId) return;
    skipRevealRef.current = true;
    setActiveRevealedChars(activeFullTextRef.current.length);
  }, [activeAssistantId]);

  const statusText =
    phase === "thinking"
      ? strings.statusThinking
      : phase === "responding"
        ? strings.statusTyping
        : strings.statusOnline;

  const overlayDimmed = showStartPicker && !isPickerClosing;
  const displayedGreeting = copy.greeting.slice(0, greetingRevealed);
  const greetingStillTyping = greetingRevealed < copy.greeting.length;

  return (
    <div
      dir={dir}
      className="fixed inset-0 z-30 flex h-[100dvh] flex-col overflow-hidden bg-[#050507] text-white"
    >
      {/* Фоновое атмосферное свечение */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 h-[380px] w-[620px] -translate-x-1/2 rounded-full opacity-[0.16] blur-[120px] transition-opacity duration-700"
        style={{ backgroundColor: demo.accentColor }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute right-[-12%] bottom-[-14%] h-[320px] w-[320px] rounded-full opacity-[0.07] blur-[110px]"
        style={{ backgroundColor: demo.accentColor }}
      />

      {/* Шапка */}
      <header className="relative z-20 flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-[#050507]/75 px-4 py-3 backdrop-blur-xl sm:px-6 sm:py-3.5">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          {/* Компактная живая сфера появляется в шапке при старте диалога */}
          <div
            className={cn(
              "flex shrink-0 items-center transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
              hasStarted
                ? "w-10 scale-100 opacity-100"
                : "pointer-events-none -mr-2.5 w-0 scale-50 opacity-0 sm:-mr-3",
            )}
          >
            <TextDemoSphere state={phase} accentColor={demo.accentColor} size="compact" />
          </div>

          <AgentAvatar
            avatarUrl={demo.avatarUrl}
            displayName={demo.displayName}
            accentColor={demo.accentColor}
            sizeClass={hasStarted ? "size-8" : "size-9"}
          />

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate font-sans text-[14.5px] font-semibold leading-tight tracking-tight text-white sm:text-[15.5px]">
                {demo.displayName}
              </h1>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10.5px] font-medium text-zinc-300">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    phase === "idle" ? "bg-emerald-400" : "animate-pulse",
                  )}
                  style={
                    phase === "idle"
                      ? { boxShadow: "0 0 8px rgba(52,211,153,0.8)" }
                      : { backgroundColor: demo.accentColor, boxShadow: `0 0 8px ${demo.accentColor}` }
                  }
                />
                {statusText}
              </span>
            </div>
            {copy.subtitle ? (
              <p className="mt-0.5 truncate text-[11.5px] text-zinc-400 sm:text-xs">
                {copy.subtitle}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {hasStarted ? (
            <button
              type="button"
              onClick={handleRestart}
              title={strings.restart}
              aria-label={strings.restart}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-3 text-xs font-medium text-zinc-200 backdrop-blur-md transition-all hover:border-white/25 hover:bg-white/[0.1] hover:text-white active:scale-95"
            >
              <RotateCcw className="size-3.5" strokeWidth={1.85} />
              <span className="hidden sm:inline">{strings.restart}</span>
            </button>
          ) : null}
          <DemoLanguageHeaderSwitcher
            currentLang={selectedLang}
            theme="dark"
            accentColor={demo.accentColor}
            onSelect={(lang) => handleSelectLanguage(lang, "header")}
          />
        </div>
      </header>

      {/* Основная область: плавный переход от Hero-сцены к активному чату */}
      <div
        className={cn(
          "relative z-10 flex min-h-0 flex-1 flex-col transition-opacity duration-300",
          overlayDimmed ? "pointer-events-none opacity-45" : "opacity-100",
        )}
      >
        {!hasStarted ? (
          /* HERO СОСТОЯНИЕ */
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-6 sm:px-6">
            <div className="flex w-full max-w-2xl flex-col items-center text-center">
              <div className="transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]">
                <TextDemoSphere state={phase} accentColor={demo.accentColor} size="hero" />
              </div>

              <div className="mt-2 flex flex-col items-center gap-1.5">
                <h2 className="font-sans text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  {demo.displayName}
                </h2>
                {copy.subtitle ? (
                  <p className="max-w-lg text-sm text-zinc-400 sm:text-[15px]">{copy.subtitle}</p>
                ) : null}
              </div>

              {copy.greeting ? (
                <div className="demo-msg-in mt-6 w-full max-w-xl rounded-3xl border border-white/[0.11] bg-white/[0.04] px-5 py-4 text-left shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl sm:px-6 sm:py-5">
                  <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    <AgentAvatar
                      avatarUrl={demo.avatarUrl}
                      displayName={demo.displayName}
                      accentColor={demo.accentColor}
                      sizeClass="size-5"
                    />
                    <span>{strings.greetingBadge}</span>
                  </div>
                  <TextDemoMarkdown
                    text={displayedGreeting}
                    accentColor={demo.accentColor}
                    showCursor={greetingStillTyping}
                  />
                </div>
              ) : null}

              {copy.suggestedQuestions.length > 0 ? (
                <div className="mt-5 flex w-full max-w-xl flex-wrap items-center justify-center gap-2">
                  {copy.suggestedQuestions.map((question, idx) => (
                    <button
                      key={`${idx}-${question}`}
                      type="button"
                      onClick={() => void sendMessage(question)}
                      className="group inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-4 py-2 text-[13px] font-medium text-zinc-200 backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:border-white/30 hover:bg-white/[0.09] hover:text-white active:scale-[0.97]"
                    >
                      <span
                        className="size-1.5 rounded-full opacity-75 transition-opacity group-hover:opacity-100"
                        style={{ backgroundColor: demo.accentColor }}
                      />
                      <span>{question}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          /* АКТИВНЫЙ ДИАЛОГ */
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={feedRef}
              onScroll={handleFeedScroll}
              className="scrollbar-macos min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6"
            >
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-2">
                {/* Стартовое приветствие в начале ленты */}
                {copy.greeting ? (
                  <div className="demo-msg-in flex items-end gap-2.5">
                    <AgentAvatar
                      avatarUrl={demo.avatarUrl}
                      displayName={demo.displayName}
                      accentColor={demo.accentColor}
                      sizeClass="size-7 mb-0.5"
                    />
                    <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-white/[0.09] bg-white/[0.04] px-4 py-3 shadow-lg backdrop-blur-xl sm:max-w-[78%]">
                      <TextDemoMarkdown text={copy.greeting} accentColor={demo.accentColor} />
                    </div>
                  </div>
                ) : null}

                {messages.map((msg) => {
                  if (msg.role === "user") {
                    return (
                      <div key={msg.id} className="demo-msg-in flex justify-end">
                        <div
                          className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-white/15 px-4 py-2.5 text-[14.5px] leading-relaxed shadow-lg sm:max-w-[75%] sm:text-[15px]"
                          style={{
                            background: `linear-gradient(135deg, ${demo.accentColor}EE, ${demo.accentColor}C4)`,
                            color: accentFg,
                            boxShadow: `0 12px 30px -14px ${demo.accentColor}AA`,
                          }}
                        >
                          {msg.content}
                        </div>
                      </div>
                    );
                  }

                  const isActive = msg.id === activeAssistantId;
                  const visibleText = isActive
                    ? activeFullText.slice(0, activeRevealedChars)
                    : msg.content;
                  const showCursor = isActive && (!streamDone || activeRevealedChars < activeFullText.length);

                  return (
                    <div key={msg.id} className="demo-msg-in flex items-end gap-2.5">
                      <AgentAvatar
                        avatarUrl={demo.avatarUrl}
                        displayName={demo.displayName}
                        accentColor={demo.accentColor}
                        sizeClass="size-7 mb-0.5"
                      />
                      <div
                        onClick={isActive ? handleSkipReveal : undefined}
                        title={isActive && animateTyping ? strings.skipAnimationHint : undefined}
                        className={cn(
                          "max-w-[85%] rounded-2xl rounded-bl-md border border-white/[0.1] bg-white/[0.045] px-4 py-3 shadow-lg backdrop-blur-xl sm:max-w-[78%]",
                          isActive && animateTyping ? "cursor-pointer" : "",
                        )}
                      >
                        <TextDemoMarkdown
                          text={visibleText}
                          accentColor={demo.accentColor}
                          showCursor={showCursor}
                        />
                      </div>
                    </div>
                  );
                })}

                {/* Индикатор "Агент печатает..." */}
                {phase === "thinking" ? (
                  <div className="demo-msg-in flex items-end gap-2.5">
                    <AgentAvatar
                      avatarUrl={demo.avatarUrl}
                      displayName={demo.displayName}
                      accentColor={demo.accentColor}
                      sizeClass="size-7 mb-0.5"
                    />
                    <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-bl-md border border-white/[0.1] bg-white/[0.045] px-4 py-3 backdrop-blur-xl">
                      <span className="flex items-center gap-1" aria-hidden>
                        {[0, 1, 2].map((dot) => (
                          <span
                            key={dot}
                            className="demo-typing-dot size-1.5 rounded-full"
                            style={{
                              backgroundColor: demo.accentColor,
                              animationDelay: `${dot * 160}ms`,
                            }}
                          />
                        ))}
                      </span>
                      <span className="text-xs font-medium text-zinc-400">
                        {strings.thinkingLabel}
                      </span>
                    </div>
                  </div>
                ) : null}

                {errorBanner ? (
                  <div
                    role="alert"
                    className="demo-msg-in mx-auto flex w-full max-w-md items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-950/40 px-4 py-3 text-xs text-rose-200 backdrop-blur-md"
                  >
                    <span>{errorBanner}</span>
                    {lastUserPrompt ? (
                      <button
                        type="button"
                        onClick={() => void sendMessage(lastUserPrompt)}
                        className="shrink-0 rounded-full border border-rose-400/40 bg-rose-500/20 px-3 py-1 font-medium text-rose-100 transition-colors hover:bg-rose-500/35"
                      >
                        {strings.retry}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            {showScrollButton ? (
              <button
                type="button"
                onClick={() => scrollToBottom("smooth")}
                aria-label={strings.scrollToBottom}
                className="absolute right-5 bottom-3 z-20 inline-flex size-9 items-center justify-center rounded-full border border-white/15 bg-zinc-900/90 text-zinc-200 shadow-xl backdrop-blur-md transition-all hover:border-white/30 hover:text-white active:scale-95"
              >
                <ArrowDown className="size-4" />
              </button>
            ) : null}
          </div>
        )}

        {/* Плавающая строка ввода + футер */}
        <footer className="relative z-20 shrink-0 px-3 pt-2 pb-[max(0.85rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-2">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage(draft);
              }}
              className="flex w-full items-end gap-2 rounded-[26px] border border-white/[0.12] bg-zinc-950/85 p-2 pl-4 shadow-[0_18px_50px_-14px_rgba(0,0,0,0.85)] backdrop-blur-2xl transition-colors focus-within:border-white/25"
            >
              <TextareaAutosize
                minRows={1}
                maxRows={4}
                value={draft}
                maxLength={TEXT_DEMO_MAX_MESSAGE_CHARS}
                disabled={isBusy}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={strings.placeholder}
                aria-label={strings.placeholder}
                className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent py-2 text-[14.5px] leading-snug text-white outline-none placeholder:text-zinc-500 disabled:opacity-60 sm:text-[15px]"
              />
              <button
                type="submit"
                disabled={!draft.trim() || isBusy}
                aria-label={strings.sendAria}
                style={
                  draft.trim() && !isBusy
                    ? {
                        backgroundColor: demo.accentColor,
                        color: accentFg,
                        boxShadow: `0 0 24px -4px ${demo.accentColor}CC`,
                      }
                    : undefined
                }
                className={cn(
                  "grid size-10 shrink-0 place-items-center rounded-full transition-all duration-150",
                  draft.trim() && !isBusy
                    ? "hover:brightness-110 active:scale-95"
                    : "cursor-not-allowed bg-white/[0.06] text-zinc-500",
                )}
              >
                {isBusy ? (
                  <Loader2 className="size-4 animate-spin" strokeWidth={2.2} />
                ) : (
                  <ArrowUp className="size-4" strokeWidth={2.25} />
                )}
              </button>
            </form>

            {demo.showPoweredBy ? <DemoPoweredBadge theme="dark" /> : null}
          </div>
        </footer>
      </div>

      {/* Опциональный стартовый экран выбора языка */}
      {showStartPicker ? (
        <DemoLanguageStartOverlay
          theme="dark"
          accentColor={demo.accentColor}
          isClosing={isPickerClosing}
          badgeLabel={strings.badge}
          title={strings.pickerTitle}
          subtitle={strings.pickerSubtitle}
          onSelect={(lang) => handleSelectLanguage(lang, "start")}
        />
      ) : null}
    </div>
  );
}
