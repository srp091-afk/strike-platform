"use client";

import { ArrowUp, Globe, Mic, MicOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { DemoBrandHeader } from "@/components/demo/demo-brand-header";
import { DemoLanguageHeaderSwitcher, DemoLanguageStartOverlay } from "@/components/demo/demo-language-selector";
import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { PlasmaSphere, type PlasmaState } from "@/components/demo/plasma-sphere";
import { VoiceActionCard } from "@/components/voice/voice-action-card";
import { useVoiceSession } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
import { trackVoiceWidgetEvent } from "@/lib/widget-analytics";
import type { VoiceActionCardData } from "@/lib/voice/action-cards";
import type { PublicDemoPayload } from "@/lib/voice/demo";
import {
  DEFAULT_DEMO_LANGUAGE,
  getDemoDictionary,
  getDemoDirection,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";
import { resolveMicButtonVisualState } from "@/lib/voice/widget-message";

type TranslatedDemoCopy = {
  greetingText: string;
  suggestedQuestions: string[];
};

function getAccentContrastText(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.68 ? "#09090b" : "#ffffff";
}

export function AgentDemoClient({
  demo,
  initialLang = null,
}: {
  demo: PublicDemoPayload;
  initialLang?: DemoLanguageCode | null;
}) {
  const [draft, setDraft] = useState("");
  const [selectedLang, setSelectedLang] = useState<DemoLanguageCode>(initialLang ?? DEFAULT_DEMO_LANGUAGE);
  const [showStartPicker, setShowStartPicker] = useState<boolean>(initialLang === null);
  const [isPickerClosing, setIsPickerClosing] = useState(false);
  const [translatedGreeting, setTranslatedGreeting] = useState<string>(demo.greetingText);
  const [translatedQuestions, setTranslatedQuestions] = useState<string[]>(demo.suggestedQuestions);

  const selectedLangRef = useRef<DemoLanguageCode>(selectedLang);
  const translationCacheRef = useRef<Map<DemoLanguageCode, TranslatedDemoCopy>>(new Map());
  const translationPromisesRef = useRef<Map<DemoLanguageCode, Promise<string | null>>>(new Map());
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    selectedLangRef.current = selectedLang;
  }, [selectedLang]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const dict = useMemo(() => getDemoDictionary(selectedLang), [selectedLang]);
  const dir = useMemo(() => getDemoDirection(selectedLang), [selectedLang]);

  useEffect(() => {
    const titleBrand = demo.brandName.trim() || dict.defaultBrandTitle;
    document.title = `${titleBrand} — ${dict.pageTitleSuffix}`;
  }, [demo.brandName, dict.defaultBrandTitle, dict.pageTitleSuffix]);

  const preloadTranslation = useCallback(
    async (lang: DemoLanguageCode): Promise<string | null> => {
      const cached = translationCacheRef.current.get(lang);
      if (cached) {
        if (selectedLangRef.current === lang) {
          setTranslatedGreeting(cached.greetingText);
          setTranslatedQuestions(cached.suggestedQuestions);
        }
        return cached.greetingText;
      }

      if (!demo.greetingText.trim() && demo.suggestedQuestions.length === 0) {
        return "";
      }

      const existing = translationPromisesRef.current.get(lang);
      if (existing) {
        return existing;
      }

      const task = (async (): Promise<string | null> => {
        try {
          const response = await fetch("/api/voice/demo/translate-greeting", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ slug: demo.slug, targetLang: lang }),
          });
          if (!response.ok) {
            return demo.greetingText;
          }
          const data = (await response.json().catch(() => null)) as {
            greetingText?: unknown;
            suggestedQuestions?: unknown;
          } | null;
          const nextGreeting = typeof data?.greetingText === "string" ? data.greetingText : demo.greetingText;
          const nextQuestions = Array.isArray(data?.suggestedQuestions)
            ? data.suggestedQuestions.filter((item): item is string => typeof item === "string")
            : demo.suggestedQuestions;

          const entry: TranslatedDemoCopy = {
            greetingText: nextGreeting,
            suggestedQuestions: nextQuestions.length === demo.suggestedQuestions.length ? nextQuestions : demo.suggestedQuestions,
          };
          translationCacheRef.current.set(lang, entry);

          if (selectedLangRef.current === lang) {
            setTranslatedGreeting(entry.greetingText);
            setTranslatedQuestions(entry.suggestedQuestions);
          }
          return entry.greetingText;
        } catch {
          return demo.greetingText;
        } finally {
          translationPromisesRef.current.delete(lang);
        }
      })();

      translationPromisesRef.current.set(lang, task);
      return task;
    },
    [demo.greetingText, demo.slug, demo.suggestedQuestions],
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
        setTranslatedGreeting(cached.greetingText);
        setTranslatedQuestions(cached.suggestedQuestions);
      } else {
        setTranslatedGreeting(demo.greetingText);
        setTranslatedQuestions(demo.suggestedQuestions);
      }

      if (typeof window !== "undefined") {
        try {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set("lang", lang);
          window.history.replaceState(null, "", nextUrl.toString());
        } catch {
          // ignore history errors
        }
      }

      if (source === "start") {
        setIsPickerClosing(true);
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          setShowStartPicker(false);
          setIsPickerClosing(false);
        }, 280);
      }

      void preloadTranslation(lang);
    },
    [demo.greetingText, demo.suggestedQuestions, preloadTranslation],
  );

  const prepareGreeting = useCallback(
    () => preloadTranslation(selectedLangRef.current),
    [preloadTranslation],
  );

  const demoMessages = useMemo(
    () => ({
      micDenied: dict.errorMicDenied,
      listening: dict.statusListening,
      endedIdle: dict.statusEndedIdle,
      sessionFailed: dict.errorSessionFailed,
      sessionLimitReached: dict.errorSessionLimitReached,
      sttFailed: dict.errorSttFailed,
      chatFailed: dict.errorChatFailed,
      streamTimeout: dict.errorStreamTimeout,
      expired: dict.unavailableExpiredTitle,
      disabled: dict.unavailableDisabledTitle,
    }),
    [dict],
  );

  const {
    isRecording,
    isBooting,
    isReplying,
    isSpeaking,
    userSpeaking,
    interim,
    lastReply,
    isMicPaused,
    micDenied,
    activeActionCard,
    dismissActionCard,
    idleNotice,
    error,
    supported,
    limitReached,
    analyserRef,
    toggleMic,
    handleSphereClick,
    sendTextTurn,
  } = useVoiceSession({
    target: { kind: "demo", slug: demo.slug },
    greetingText: translatedGreeting,
    allowInterruptions: demo.allowInterruptions,
    silenceTimeoutMs: demo.silenceTimeoutMs,
    idleTimeoutSec: demo.idleTimeoutSec,
    maxSessionSeconds: demo.maxSessionSeconds,
    language: demo.language,
    preferredLanguage: selectedLang,
    prepareGreeting,
    demoMessages,
    voiceId: demo.voiceId,
    ttsModel: demo.ttsModel,
    speechPreset: demo.speechPreset,
    thinkingFillers: demo.thinkingFillers,
    backchanneling: demo.backchanneling,
    silenceReengage: demo.silenceReengage,
    ambiencePreset: demo.ambiencePreset,
    ambienceVolume: demo.ambienceVolume,
    foleyTypingThinking: demo.foleyTypingThinking,
    foleyTypingNotes: demo.foleyTypingNotes,
    foleyActionClick: demo.foleyActionClick,
    foleyCallConnect: demo.foleyCallConnect,
    onSessionStarted: ({ sessionId }) => {
      trackVoiceWidgetEvent(
        {
          agentId: demo.slug,
          ymCounterId: demo.analytics.ymCounterId,
          ga4MeasurementId: demo.analytics.ga4MeasurementId,
          ga4Enabled: demo.analytics.ga4Enabled,
        },
        demo.analytics.goals.call_started,
        { session_id: sessionId, source: "demo", demo_slug: demo.slug },
      );
    },
    onLeadCaptured: ({ sessionId }) => {
      trackVoiceWidgetEvent(
        {
          agentId: demo.slug,
          ymCounterId: demo.analytics.ymCounterId,
          ga4MeasurementId: demo.analytics.ga4MeasurementId,
          ga4Enabled: demo.analytics.ga4Enabled,
        },
        demo.analytics.goals.lead_captured,
        { ...(sessionId ? { session_id: sessionId } : {}), source: "demo", demo_slug: demo.slug },
      );
    },
    onSessionEnded: ({ sessionId, durationSeconds, status }) => {
      trackVoiceWidgetEvent(
        {
          agentId: demo.slug,
          ymCounterId: demo.analytics.ymCounterId,
          ga4MeasurementId: demo.analytics.ga4MeasurementId,
          ga4Enabled: demo.analytics.ga4Enabled,
        },
        demo.analytics.goals.call_ended,
        {
          ...(sessionId ? { session_id: sessionId } : {}),
          source: "demo",
          demo_slug: demo.slug,
          duration_sec: durationSeconds,
          status,
        },
      );
    },
  });

  function handleChip(chip: string) {
    if (limitReached) return;
    void sendTextTurn(chip);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || limitReached) return;
    const text = draft;
    setDraft("");
    void sendTextTurn(text);
  }

  const isLight = demo.theme === "light";
  const accentFg = getAccentContrastText(demo.accentColor);
  const micVisual = resolveMicButtonVisualState({
    supported,
    micDenied,
    isConnecting: isBooting,
    isRecording,
    isMicPaused,
    limitReached,
    labels: {
      idle: dict.micLabelIdle,
      connecting: dict.micLabelConnecting,
      active: dict.micLabelActive,
      muted: dict.micLabelPaused,
      denied: dict.micLabelDenied,
    },
  });
  const sphereState: PlasmaState = isSpeaking
    ? "speaking"
    : isReplying
      ? "thinking"
      : userSpeaking
        ? "listening"
        : "idle";

  const canInterruptNow = isRecording && (isSpeaking || isReplying) && demo.allowInterruptions;
  const sphereClickable = !limitReached && supported && (!isRecording || canInterruptNow);

  const caption = error
    ? null
    : userSpeaking
      ? interim
      : isBooting && !isSpeaking
        ? dict.statusConnecting
        : isReplying && !isSpeaking
          ? dict.statusThinking
          : isSpeaking
            ? dict.statusSpeaking
            : isRecording
              ? dict.statusListening
              : idleNotice || lastReply;

  const hasHeader = Boolean(demo.logoUrl || demo.brandName.trim());
  const overlayDimmed = showStartPicker && !isPickerClosing;

  const handleDemoActionCardClick = useCallback(
    (card: VoiceActionCardData) => {
      const eventName = card.type === "payment_link" ? "voice_payment_clicked" : "voice_booking_clicked";
      trackVoiceWidgetEvent(
        {
          agentId: demo.slug,
          ymCounterId: demo.analytics.ymCounterId,
          ga4MeasurementId: demo.analytics.ga4MeasurementId,
          ga4Enabled: demo.analytics.ga4Enabled,
        },
        eventName,
        { agent_id: demo.slug, card_type: card.type, provider: card.provider, source: "demo" },
      );
    },
    [demo.analytics.ga4Enabled, demo.analytics.ga4MeasurementId, demo.analytics.ymCounterId, demo.slug],
  );

  return (
    <div
      className={cn(
        "fixed inset-0 z-30 flex flex-col items-center overflow-hidden px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]",
        hasHeader ? "pt-16 sm:pt-20" : "pt-14 sm:pt-16",
        isLight
          ? "bg-gradient-to-b from-[#ffffff] to-[#f8fafc] text-[#0f172a]"
          : "bg-[#050507] text-white",
      )}
    >
      {/* Шапка клиента + компактный переключатель языка в правом верхнем углу */}
      <DemoBrandHeader
        logoUrl={demo.logoUrl}
        brandName={demo.brandName}
        theme={demo.theme}
        logoAltFallback={dict.logoAltFallback}
        rightSlot={
          <DemoLanguageHeaderSwitcher
            currentLang={selectedLang}
            theme={demo.theme}
            accentColor={demo.accentColor}
            onSelect={(lang) => handleSelectLanguage(lang, "header")}
          />
        }
      />

      {/* Центральная сцена со сферой */}
      <div
        className={cn(
          "relative flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-2 transition-opacity duration-300",
          overlayDimmed ? "pointer-events-none opacity-55" : "opacity-100",
        )}
      >
        {isLight ? (
          <div
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 size-72 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-20 blur-3xl sm:size-96"
            style={{ backgroundColor: demo.accentColor }}
          />
        ) : null}

        <button
          type="button"
          onClick={handleSphereClick}
          disabled={!sphereClickable}
          aria-label={
            canInterruptNow
              ? dict.sphereInterruptAriaLabel
              : !isRecording
                ? dict.sphereStartAriaLabel
                : dict.sphereActiveAriaLabel
          }
          className={cn(
            "flex h-full max-h-[26rem] min-h-40 w-full max-w-6xl items-center justify-center rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:pointer-events-none",
            sphereClickable ? "cursor-pointer" : "cursor-default",
          )}
        >
          <div className="pointer-events-none flex h-full w-full items-center justify-center">
            <PlasmaSphere state={sphereState} analyserRef={analyserRef} accentColor={demo.accentColor} theme={demo.theme} />
          </div>
        </button>

        <div dir={dir} className="flex min-h-10 max-w-xl shrink-0 flex-col items-center justify-center gap-1 px-2 text-center">
          {error ? (
            <p role="alert" className={cn("text-sm font-medium", isLight ? "text-rose-600" : "text-red-400")}>
              {error}
            </p>
          ) : null}
          {!supported ? (
            <p role="alert" className={cn("text-sm", isLight ? "text-amber-700" : "text-amber-400")}>
              {dict.errorBrowserUnsupported}
            </p>
          ) : null}
          {caption ? (
            <p className={cn("line-clamp-2 text-sm transition-opacity", isLight ? "text-slate-600" : "text-zinc-300")}>
              {caption}
            </p>
          ) : null}
        </div>
      </div>

      {/* Нижняя панель управления */}
      <div
        className={cn(
          "flex w-full max-w-3xl shrink-0 flex-col items-center gap-3 transition-opacity duration-300",
          overlayDimmed ? "pointer-events-none opacity-45" : "opacity-100",
        )}
      >
        {activeActionCard ? (
          <VoiceActionCard
            card={activeActionCard}
            variant="demo"
            theme={demo.theme}
            accentColor={demo.accentColor}
            dir={dir}
            onDismiss={dismissActionCard}
            onActionClick={handleDemoActionCardClick}
            className="max-w-xl"
          />
        ) : null}
        <p
          dir={dir}
          className={cn("flex items-center gap-1.5 text-xs tracking-wide", isLight ? "text-slate-500" : "text-zinc-500")}
        >
          <Globe className="size-3.5" strokeWidth={1.5} />
          {dict.speaksAnyLanguage}
        </p>

        {translatedQuestions.length > 0 ? (
          <div
            dir={dir}
            className="flex w-full flex-nowrap gap-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {translatedQuestions.map((chip, idx) => (
              <button
                key={`${idx}-${chip}`}
                type="button"
                onClick={() => handleChip(chip)}
                disabled={limitReached}
                className={cn(
                  "shrink-0 rounded-full border px-4 py-2 text-sm transition-all duration-200 first:ml-auto last:mr-auto active:scale-95 disabled:pointer-events-none disabled:opacity-40",
                  isLight
                    ? "border-slate-200 bg-white text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950"
                    : "border-white/10 text-zinc-300 hover:border-white/30 hover:bg-white/5 hover:text-white",
                )}
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}

        <form dir={dir} onSubmit={handleSubmit} className="flex w-full max-w-xl items-center gap-2">
          <input
            type="text"
            dir={dir}
            autoComplete="off"
            value={draft}
            disabled={limitReached}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={dict.inputPlaceholder}
            aria-label={dict.inputAriaLabel}
            className={cn(
              "min-w-0 flex-1 border-b bg-transparent px-1 py-2.5 text-sm outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              isLight
                ? "border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-slate-700"
                : "border-white/10 text-white placeholder:text-zinc-500 focus:border-white/40",
            )}
          />

          <button
            type="submit"
            disabled={!draft.trim() || limitReached}
            aria-label={dict.sendAriaLabel}
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full transition-all",
              draft.trim()
                ? isLight
                  ? "bg-slate-900 text-white hover:bg-slate-800 active:scale-95"
                  : "bg-white/15 text-white hover:bg-white/25 active:scale-95"
                : isLight
                  ? "cursor-default bg-transparent text-slate-300"
                  : "cursor-default bg-transparent text-zinc-600",
            )}
          >
            <ArrowUp className="size-4" strokeWidth={2} />
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={toggleMic}
              disabled={!supported || limitReached}
              aria-pressed={micVisual.state === "active"}
              aria-label={micVisual.label}
              title={micVisual.tooltip}
              style={
                micVisual.state === "idle" || micVisual.state === "connecting" || micVisual.state === "active"
                  ? {
                      backgroundColor: demo.accentColor,
                      color: accentFg,
                      boxShadow: isLight
                        ? `0 10px 26px -8px ${demo.accentColor}99`
                        : `0 0 28px -4px ${demo.accentColor}CC`,
                    }
                  : undefined
              }
              className={cn(
                "relative grid size-12 place-items-center rounded-full transition-all hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
                micVisual.state === "muted"
                  ? isLight
                    ? "bg-slate-200 text-slate-700"
                    : "bg-zinc-800 text-zinc-300"
                  : micVisual.state === "denied"
                    ? isLight
                      ? "bg-rose-100 text-rose-600"
                      : "bg-rose-950/70 text-rose-300"
                    : "",
              )}
            >
              {micVisual.state === "idle" || micVisual.state === "connecting" || userSpeaking ? (
                <span
                  aria-hidden
                  className="absolute inset-0 animate-ping rounded-full opacity-40"
                  style={{ backgroundColor: demo.accentColor }}
                />
              ) : null}
              {micVisual.showMicOffIcon ? (
                <MicOff className="relative size-5" strokeWidth={1.75} />
              ) : (
                <Mic className="relative size-5" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </form>

        {/* Подсказка под строкой ввода — никогда не перекрывает чипсы */}
        <div dir={dir} className="flex min-h-7 w-full max-w-xl items-center justify-end">
          {!isRecording && supported && !limitReached ? (
            <span
              role="tooltip"
              style={{
                backgroundColor: demo.accentColor,
                color: accentFg,
                boxShadow: `0 8px 20px -6px ${demo.accentColor}AA`,
              }}
              className="pointer-events-none relative inline-flex animate-bounce items-center whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium"
            >
              <span
                aria-hidden
                style={{ backgroundColor: demo.accentColor }}
                className={cn("absolute -top-1 size-2 rotate-45", dir === "rtl" ? "left-5" : "right-5")}
              />
              {dict.micTapHint}
            </span>
          ) : null}
        </div>

        {demo.showPoweredBy ? (
          <div className="pt-0.5">
            <DemoPoweredBadge theme={demo.theme} />
          </div>
        ) : null}
      </div>

      {/* Стартовый оверлей выбора языка поверх живой сферы */}
      {showStartPicker ? (
        <DemoLanguageStartOverlay
          theme={demo.theme}
          accentColor={demo.accentColor}
          isClosing={isPickerClosing}
          onSelect={(lang) => handleSelectLanguage(lang, "start")}
        />
      ) : null}
    </div>
  );
}
