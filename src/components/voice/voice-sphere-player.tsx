"use client";

import { ArrowUp, ArrowUpRight, MessageSquareText, Mic, MicOff, Sparkles, Volume2, VolumeX, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";

import { VoiceActionCard } from "@/components/voice/voice-action-card";
import { VoiceAvatarStage, VoiceHeaderAvatar, VoiceLiveStatusBar, type VoiceLiveBarState } from "@/components/voice/voice-avatar-stage";
import { VoiceChatFeed } from "@/components/voice/voice-chat-feed";
import type { VoiceSphereState } from "@/components/voice/voice-sphere";
import { useVoiceSession } from "@/hooks/use-voice-session";
import { cn } from "@/lib/utils";
import type { VoiceActionCardData } from "@/lib/voice/action-cards";
import type { VoicePublicAnalyticsConfig } from "@/lib/voice/integrations";
import { trackVoiceWidgetEvent } from "@/lib/widget-analytics";
import {
  DEFAULT_VOICE_BACKCHANNELING,
  DEFAULT_VOICE_SILENCE_REENGAGE,
  DEFAULT_VOICE_THINKING_FILLERS,
  type VoiceAmbiencePreset,
  type VoiceBackchannelingConfig,
  type VoiceSilenceReengageConfig,
  type VoiceSpeechPresetId,
  type VoiceThinkingFillersConfig,
  type VoiceWidgetBubbleStyle,
  type VoiceWidgetDialogMode,
  type VoiceWidgetVisualMode,
} from "@/lib/voice/types";
import {
  messageHasLinks,
  parseWidgetMessageSegments,
  resolveMicButtonVisualState,
  sanitizeTextForTts,
  shouldShowVoiceStartPrompt,
} from "@/lib/voice/widget-message";

const VoiceSphere = dynamic(() => import("@/components/voice/voice-sphere").then((mod) => mod.VoiceSphere), {
  ssr: false,
});

export type VoicePlayerTheme = "dark" | "light";

export type VoicePlayerSettings = {
  agentId: string;
  title: string;
  subtitle: string;
  theme: VoicePlayerTheme;
  accentColor: string;
  sphereColor: string;
  visualMode?: VoiceWidgetVisualMode;
  avatarUrl?: string | null;
  dialogMode?: VoiceWidgetDialogMode;
  allowViewSwitch?: boolean;
  bubbleStyle?: VoiceWidgetBubbleStyle;
  syncTextWithSpeech?: boolean;
  speechRate?: number;
  greetingText: string;
  chips: string[];
  allowTextInput: boolean;
  allowInterruptions: boolean;
  silenceTimeoutMs: number;
  idleTimeoutSec?: number;
  maxSessionSeconds: number;
  language?: string;
  voiceId?: string;
  ttsModel?: string;
  speechPreset?: VoiceSpeechPresetId | null;
  thinkingFillers?: VoiceThinkingFillersConfig;
  backchanneling?: VoiceBackchannelingConfig;
  silenceReengage?: VoiceSilenceReengageConfig;
  ambiencePreset?: VoiceAmbiencePreset;
  ambienceVolume?: number;
  foleyTypingThinking?: boolean;
  foleyTypingNotes?: boolean;
  foleyActionClick?: boolean;
  foleyCallConnect?: boolean;
  analytics?: VoicePublicAnalyticsConfig | null;
};

export function VoiceSpherePlayer({
  settings,
  embedOrigin = null,
  previewMode = false,
  syncDemoToken = 0,
  onClose,
  onActionCardVisibilityChange,
}: {
  settings: VoicePlayerSettings;
  embedOrigin?: string | null;
  previewMode?: boolean;
  syncDemoToken?: number;
  onClose?: () => void;
  onActionCardVisibilityChange?: (visible: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [viewOverride, setViewOverride] = useState<{
    forMode: VoiceWidgetDialogMode;
    view: VoiceWidgetDialogMode;
    linkMsgId: string | null;
  } | null>(null);

  const {
    isRecording,
    isBooting,
    isReplying,
    isSpeaking,
    userSpeaking,
    interim,
    lastReply,
    messages,
    isMuted,
    isMicPaused,
    micDenied,
    activeSpokenMessageId,
    activeActionCard,
    dismissActionCard,
    idleNotice,
    error,
    supported,
    limitReached,
    analyserRef,
    micAnalyserRef,
    toggleMic,
    toggleMute,
    getSpeechPlaybackSnapshot,
    handleSphereClick,
    sendTextTurn,
  } = useVoiceSession({
    target: {
      kind: "widget",
      agentId: settings.agentId,
      embedOrigin,
      previewMode,
    },
    greetingText: settings.greetingText,
    allowInterruptions: settings.allowInterruptions,
    silenceTimeoutMs: settings.silenceTimeoutMs,
    idleTimeoutSec: settings.idleTimeoutSec ?? 30,
    maxSessionSeconds: settings.maxSessionSeconds,
    language: settings.language ?? "auto",
    voiceId: settings.voiceId,
    ttsModel: settings.ttsModel,
    speechPreset: settings.speechPreset ?? null,
    thinkingFillers: settings.thinkingFillers ?? DEFAULT_VOICE_THINKING_FILLERS,
    backchanneling: settings.backchanneling ?? DEFAULT_VOICE_BACKCHANNELING,
    silenceReengage: settings.silenceReengage ?? DEFAULT_VOICE_SILENCE_REENGAGE,
    ambiencePreset: settings.ambiencePreset ?? "none",
    ambienceVolume: settings.ambienceVolume ?? 25,
    foleyTypingThinking: settings.foleyTypingThinking === true,
    foleyTypingNotes: settings.foleyTypingNotes === true,
    foleyActionClick: settings.foleyActionClick === true,
    foleyCallConnect: settings.foleyCallConnect === true,
    onSessionStarted: ({ sessionId }) => {
      if (previewMode || !settings.analytics) return;
      trackVoiceWidgetEvent(
        {
          agentId: settings.agentId,
          ymCounterId: settings.analytics.ymCounterId,
          ga4MeasurementId: settings.analytics.ga4MeasurementId,
          ga4Enabled: settings.analytics.ga4Enabled,
        },
        settings.analytics.goals.call_started,
        { agent_id: settings.agentId, session_id: sessionId, source: "widget" },
      );
    },
    onLeadCaptured: ({ sessionId }) => {
      if (previewMode || !settings.analytics) return;
      trackVoiceWidgetEvent(
        {
          agentId: settings.agentId,
          ymCounterId: settings.analytics.ymCounterId,
          ga4MeasurementId: settings.analytics.ga4MeasurementId,
          ga4Enabled: settings.analytics.ga4Enabled,
        },
        settings.analytics.goals.lead_captured,
        { agent_id: settings.agentId, ...(sessionId ? { session_id: sessionId } : {}), source: "widget" },
      );
    },
    onActionCardReceived: () => {
      onActionCardVisibilityChange?.(true);
    },
    onSessionEnded: ({ sessionId, durationSeconds, status }) => {
      if (previewMode || !settings.analytics) return;
      trackVoiceWidgetEvent(
        {
          agentId: settings.agentId,
          ymCounterId: settings.analytics.ymCounterId,
          ga4MeasurementId: settings.analytics.ga4MeasurementId,
          ga4Enabled: settings.analytics.ga4Enabled,
        },
        settings.analytics.goals.call_ended,
        {
          agent_id: settings.agentId,
          ...(sessionId ? { session_id: sessionId } : {}),
          source: "widget",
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

  function handleSubmit() {
    if (!draft.trim() || limitReached) return;
    const text = draft;
    setDraft("");
    void sendTextTurn(text);
  }

  function handleActionCardClick(card: VoiceActionCardData) {
    if (previewMode || !settings.analytics) return;
    const eventName = card.type === "payment_link" ? "voice_payment_clicked" : "voice_booking_clicked";
    trackVoiceWidgetEvent(
      {
        agentId: settings.agentId,
        ymCounterId: settings.analytics.ymCounterId,
        ga4MeasurementId: settings.analytics.ga4MeasurementId,
        ga4Enabled: settings.analytics.ga4Enabled,
      },
      eventName,
      { agent_id: settings.agentId, card_type: card.type, provider: card.provider, source: "widget" },
    );
  }

  const isLight = settings.theme === "light";
  const visualMode: VoiceWidgetVisualMode = settings.visualMode === "avatar" ? "avatar" : "orb";
  const dialogMode: VoiceWidgetDialogMode = settings.dialogMode === "hybrid" ? "hybrid" : "stage";
  const canSwitchView = dialogMode === "hybrid" && settings.allowViewSwitch !== false;

  const latestLinkedAssistantMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const item = messages[i];
      if (item && item.role === "assistant" && messageHasLinks(item.content)) {
        return item;
      }
    }
    return null;
  }, [messages]);

  const activeView: VoiceWidgetDialogMode = (() => {
    if (dialogMode !== "hybrid") return "stage";
    if (!canSwitchView) return "hybrid";
    if (!viewOverride || viewOverride.forMode !== dialogMode) return "hybrid";
    if (latestLinkedAssistantMsg && latestLinkedAssistantMsg.id !== viewOverride.linkMsgId) {
      return "hybrid";
    }
    return viewOverride.view;
  })();

  const isHybridView = activeView === "hybrid";

  function handleToggleView() {
    if (!canSwitchView) return;
    const nextView: VoiceWidgetDialogMode = activeView === "hybrid" ? "stage" : "hybrid";
    setViewOverride({
      forMode: dialogMode,
      view: nextView,
      linkMsgId: latestLinkedAssistantMsg?.id ?? null,
    });
  }

  const sphereState: VoiceSphereState = isSpeaking
    ? "speaking"
    : isReplying
      ? "thinking"
      : userSpeaking
        ? "listening"
        : "idle";

  const canInterruptNow = isRecording && (isSpeaking || isReplying) && settings.allowInterruptions;
  const sphereClickable = !limitReached && supported && (!isRecording || canInterruptNow);

  const micVisual = resolveMicButtonVisualState({
    supported,
    micDenied,
    isConnecting: isBooting,
    isRecording,
    isMicPaused,
    limitReached,
  });

  const hasUserMessages = previewMode || messages.some((msg) => msg.role === "user");
  const showVoiceStartPrompt =
    supported &&
    !limitReached &&
    shouldShowVoiceStartPrompt({
      isChatView: isHybridView,
      hasUserMessages,
      isSessionActive: isRecording || isMicPaused,
      isConnecting: isBooting,
      hasDraftText: Boolean(draft.trim()),
    });

  const liveBarVisible = isHybridView && !limitReached && (isRecording || isBooting || isMicPaused);
  const liveBarState: VoiceLiveBarState = isBooting
    ? "connecting"
    : isMicPaused && !isRecording
      ? "paused"
      : isSpeaking
        ? "speaking"
        : isReplying
          ? "thinking"
          : "listening";

  const liveStatusLabel = isBooting
    ? "Подключает микрофон…"
    : isMicPaused && !isRecording
      ? "Микрофон на паузе"
      : userSpeaking
        ? "Слушает…"
        : isReplying && !isSpeaking
          ? "Думает…"
          : isSpeaking
            ? "Говорит…"
            : isRecording
              ? "На связи · слушает"
              : settings.subtitle || "Голосовой ассистент";

  const rawStageSubtitle = error
    ? null
    : userSpeaking
      ? interim
      : isReplying && !isSpeaking
        ? "Думаю…"
        : isSpeaking
          ? "Говорю…"
          : isRecording
            ? "Слушаю…"
            : idleNotice || lastReply || settings.greetingText;

  const cleanStageSubtitle = useMemo(
    () => (rawStageSubtitle ? sanitizeTextForTts(rawStageSubtitle) || rawStageSubtitle : null),
    [rawStageSubtitle],
  );

  const stageLinks = useMemo(() => {
    const sourceText = lastReply || settings.greetingText;
    if (!sourceText) return [];
    return parseWidgetMessageSegments(sourceText)
      .filter((segment) => segment.type === "link")
      .slice(0, 2);
  }, [lastReply, settings.greetingText]);

  const stageUsesLightCanvas = isLight && visualMode === "avatar";

  return (
    <div
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-2xl border shadow-2xl",
        isLight
          ? "studio-ink border-zinc-200/90 bg-white text-zinc-900"
          : "theme-dark border-zinc-800 bg-zinc-950 text-white",
      )}
    >
      {/* Шапка */}
      <header
        className={cn(
          "flex shrink-0 items-center justify-between gap-2.5 border-b px-4 py-3",
          isLight ? "border-zinc-200/80 bg-white/95" : "border-zinc-800/80 bg-zinc-950/95",
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {isHybridView ? (
            <VoiceHeaderAvatar
              visualMode={visualMode}
              avatarUrl={settings.avatarUrl}
              title={settings.title || "Голосовой ассистент"}
              state={sphereState}
              accentColor={settings.accentColor}
              glowColor={settings.sphereColor}
              isLight={isLight}
            />
          ) : null}

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {!isHybridView ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 shrink-0 rounded-full transition-colors",
                    sphereState === "speaking" || sphereState === "thinking"
                      ? "animate-pulse"
                      : isRecording
                        ? "bg-emerald-400"
                        : isLight
                          ? "bg-emerald-500"
                          : "bg-emerald-400/80",
                  )}
                  style={
                    sphereState === "speaking" || sphereState === "thinking"
                      ? { backgroundColor: settings.accentColor }
                      : undefined
                  }
                />
              ) : null}
              <p className="truncate text-[13.5px] font-semibold leading-tight tracking-[-0.01em]">
                {settings.title || "Голосовой ассистент"}
              </p>
            </div>
            <p
              className={cn(
                "mt-0.5 truncate text-[11px] leading-tight",
                isLight ? "text-zinc-500" : "text-zinc-400",
              )}
            >
              {liveStatusLabel}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={toggleMute}
            aria-pressed={isMuted}
            aria-label={isMuted ? "Включить звук ассистента" : "Отключить звук ассистента"}
            title={isMuted ? "Включить звук" : "Выключить звук"}
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg transition-colors",
              isMuted
                ? isLight
                  ? "bg-rose-50 text-rose-600 hover:bg-rose-100"
                  : "bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                : isLight
                  ? "bg-zinc-100/80 text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-900"
                  : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white",
            )}
          >
            {isMuted ? <VolumeX className="size-4" strokeWidth={2} /> : <Volume2 className="size-4" strokeWidth={2} />}
          </button>

          {canSwitchView ? (
            <button
              type="button"
              onClick={handleToggleView}
              aria-label={isHybridView ? "Переключиться на сцену" : "Переключиться в чат"}
              title={isHybridView ? "Показать сцену" : "Открыть ленту чата"}
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg transition-colors",
                isLight
                  ? "bg-zinc-100/80 text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-900"
                  : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white",
              )}
            >
              {isHybridView ? (
                <Sparkles className="size-4" strokeWidth={2} />
              ) : (
                <MessageSquareText className="size-4" strokeWidth={2} />
              )}
            </button>
          ) : null}

          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Свернуть голосовой виджет"
              title="Свернуть"
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg transition-colors",
                isLight
                  ? "bg-zinc-100/80 text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-900"
                  : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white",
              )}
            >
              <X className="size-4" strokeWidth={2} />
            </button>
          ) : null}
        </div>
      </header>

      {/* Центральная часть: либо режим «Сцена», либо лента «Голос + Чат» */}
      {isHybridView ? (
        <VoiceChatFeed
          messages={messages}
          greetingText={settings.greetingText}
          chips={settings.chips}
          userSpeaking={userSpeaking}
          interim={interim}
          isReplying={isReplying}
          isSpeaking={isSpeaking}
          isMuted={isMuted}
          syncTextWithSpeech={settings.syncTextWithSpeech !== false}
          speechRate={settings.speechRate ?? 1}
          activeSpokenMessageId={activeSpokenMessageId}
          getSpeechPlaybackSnapshot={getSpeechPlaybackSnapshot}
          syncDemoToken={syncDemoToken}
          error={error}
          supported={supported}
          limitReached={limitReached}
          isLight={isLight}
          accentColor={settings.accentColor}
          bubbleStyle={settings.bubbleStyle ?? "soft"}
          previewMode={previewMode}
          showVoiceStartPrompt={showVoiceStartPrompt}
          onStartVoice={toggleMic}
          onSelectChip={handleChip}
        />
      ) : (
        <div
          className={cn(
            "relative flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-2",
            stageUsesLightCanvas
              ? "bg-gradient-to-b from-zinc-50 via-white to-zinc-100/80 text-zinc-900"
              : isLight
                ? "bg-gradient-to-b from-zinc-950 via-zinc-900 to-zinc-950 text-white"
                : "bg-black text-white",
          )}
        >
          <button
            type="button"
            onClick={handleSphereClick}
            disabled={!sphereClickable}
            aria-label={
              canInterruptNow
                ? "Перебить агента и начать говорить"
                : !isRecording
                  ? "Начать голосовой диалог"
                  : visualMode === "avatar"
                    ? "Аватар голосового ассистента"
                    : "Сфера голосового ассистента"
            }
            className={cn(
              "flex w-full items-center justify-center rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:pointer-events-none",
              sphereClickable ? "cursor-pointer" : "cursor-default",
            )}
          >
            <div
              className={cn(
                "pointer-events-none flex w-full justify-center transition-transform duration-200",
                activeActionCard && visualMode === "avatar" ? "scale-[0.82] -my-3" : "",
              )}
            >
              {visualMode === "avatar" ? (
                <VoiceAvatarStage
                  avatarUrl={settings.avatarUrl}
                  title={settings.title || "Голосовой ассистент"}
                  state={sphereState}
                  analyserRef={analyserRef}
                  glowColor={settings.sphereColor}
                  accentColor={settings.accentColor}
                  isLight={stageUsesLightCanvas}
                />
              ) : (
                <VoiceSphere
                  state={sphereState}
                  analyserRef={analyserRef}
                  sphereColor={settings.sphereColor}
                  className={cn("w-full shrink-0 transition-all duration-200", activeActionCard ? "h-28" : "h-44")}
                />
              )}
            </div>
          </button>

          <div className="mt-1 flex min-h-10 max-w-full flex-col items-center justify-center gap-2 px-2 text-center">
            {error ? (
              <p role="alert" className={cn("text-xs leading-snug", stageUsesLightCanvas ? "text-rose-600" : "text-red-400")}>
                {error}
              </p>
            ) : !supported ? (
              <p role="alert" className={cn("text-xs leading-snug", stageUsesLightCanvas ? "text-amber-700" : "text-amber-400")}>
                Микрофон недоступен в этом браузере — используйте Chrome/Safari или текстовый ввод.
              </p>
            ) : cleanStageSubtitle ? (
              <p
                className={cn(
                  "line-clamp-2 text-xs leading-relaxed",
                  stageUsesLightCanvas ? "text-zinc-600" : "text-zinc-300",
                )}
              >
                {cleanStageSubtitle}
              </p>
            ) : null}

            {stageLinks.length > 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {stageLinks.map((link, index) => (
                  <a
                    key={`${link.url}-${index}`}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      "inline-flex max-w-[260px] items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors",
                      stageUsesLightCanvas
                        ? "border-zinc-200 bg-white text-zinc-900 shadow-2xs hover:border-zinc-300 hover:bg-zinc-50"
                        : "border-white/15 bg-white/10 text-white hover:border-white/30 hover:bg-white/15",
                    )}
                  >
                    <span className="truncate">{link.label}</span>
                    <ArrowUpRight className="size-3 shrink-0" />
                  </a>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Интерактивная карточка оплаты или записи */}
      {activeActionCard ? (
        <div
          className={cn(
            "shrink-0 border-t px-3 py-2",
            isLight ? "border-zinc-200/80 bg-zinc-50/75" : "border-zinc-800/80 bg-zinc-950/95",
          )}
        >
          <VoiceActionCard
            card={activeActionCard}
            variant="widget"
            theme={settings.theme}
            accentColor={settings.accentColor}
            onDismiss={() => {
              dismissActionCard();
              onActionCardVisibilityChange?.(false);
            }}
            onActionClick={handleActionCardClick}
          />
        </div>
      ) : null}

      {/* Нижняя панель: чипсы (в режиме сцены) + текстовый ввод + микрофон */}
      <div
        className={cn(
          "flex shrink-0 flex-col gap-2.5 border-t px-4 py-3",
          isLight ? "border-zinc-200/80 bg-white" : "border-zinc-800/80 bg-zinc-950",
        )}
      >
        {!isHybridView && settings.chips.length > 0 ? (
          <div className="flex w-full flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {settings.chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={limitReached}
                onClick={() => handleChip(chip)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-40",
                  isLight
                    ? "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-400 hover:bg-zinc-100"
                    : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600 hover:text-white",
                )}
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}

        <VoiceLiveStatusBar
          visible={liveBarVisible}
          state={liveBarState}
          micAnalyserRef={micAnalyserRef}
          playbackAnalyserRef={analyserRef}
          accentColor={settings.accentColor}
          isLight={isLight}
          onResume={toggleMic}
        />

        <div className="flex items-center gap-2">
          {settings.allowTextInput ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <input
                type="text"
                autoComplete="off"
                value={draft}
                disabled={limitReached}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="Или напишите текстом…"
                aria-label="Сообщение голосовому агенту"
                className={cn(
                  "min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs outline-none transition-colors disabled:opacity-40",
                  isLight
                    ? "border-zinc-200 bg-zinc-50 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400"
                    : "border-zinc-800 bg-black text-white placeholder:text-zinc-500 focus:border-zinc-600",
                )}
              />
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!draft.trim() || limitReached}
                aria-label="Отправить"
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-xl transition-all disabled:opacity-35",
                  isLight ? "bg-zinc-900 text-[#ffffff] hover:bg-zinc-700" : "bg-zinc-800 text-[#ffffff] hover:bg-zinc-700",
                )}
              >
                <ArrowUp className="size-4" strokeWidth={2} />
              </button>
            </div>
          ) : (
            <p className={cn("flex-1 text-xs", isLight ? "text-zinc-500" : "text-zinc-400")}>
              {isRecording ? "Нажмите, чтобы поставить на паузу" : "Нажмите на микрофон для разговора"}
            </p>
          )}

          <button
            type="button"
            onClick={toggleMic}
            disabled={!supported || limitReached}
            aria-pressed={micVisual.state === "active"}
            aria-label={micVisual.label}
            title={micVisual.tooltip}
            className={cn(
              "relative grid size-10 shrink-0 place-items-center rounded-full shadow-lg transition-transform active:scale-95 disabled:opacity-40",
              micVisual.state === "muted"
                ? isLight
                  ? "bg-zinc-200 text-zinc-700 hover:bg-zinc-300"
                  : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                : micVisual.state === "denied"
                  ? isLight
                    ? "bg-rose-100 text-rose-600"
                    : "bg-rose-950/70 text-rose-300"
                  : "text-[#ffffff]",
            )}
            style={
              micVisual.state === "idle" || micVisual.state === "connecting" || micVisual.state === "active"
                ? { backgroundColor: settings.accentColor }
                : undefined
            }
          >
            {micVisual.state === "connecting" || micVisual.state === "active" ? (
              <span
                aria-hidden="true"
                className="animate-voice-pulse pointer-events-none absolute -inset-0.5 rounded-full border-2"
                style={{ borderColor: settings.accentColor }}
              />
            ) : null}
            {micVisual.showMicOffIcon ? (
              <MicOff className="relative size-4" strokeWidth={2} />
            ) : (
              <Mic className="relative size-4" strokeWidth={2} />
            )}
          </button>
        </div>

        <p className={cn("text-center text-[10px]", isLight ? "text-zinc-400" : "text-zinc-500")}>
          Работает на платформе{" "}
          <a href="/" target="_blank" rel="noreferrer" className="font-semibold hover:underline">
            STRIKE
          </a>
        </p>
      </div>
    </div>
  );
}
