"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { VoiceHookBubble, VoiceLauncherButton } from "@/components/voice/voice-avatar-stage";
import { VoiceSpherePlayer } from "@/components/voice/voice-sphere-player";
import type { PublicVoiceWidgetConfig } from "@/lib/voice/pipeline";
import type { VoiceWidgetPosition } from "@/lib/voice/types";
import { trackVoiceWidgetEvent } from "@/lib/widget-analytics";

const PANEL_POSITION: Record<VoiceWidgetPosition, string> = {
  "bottom-right": "right-3 origin-bottom-right",
  "bottom-left": "left-3 origin-bottom-left",
  "bottom-center": "left-1/2 -translate-x-1/2 origin-bottom",
};

const LAUNCHER_POSITION: Record<VoiceWidgetPosition, string> = {
  "bottom-right": "right-3 items-end",
  "bottom-left": "left-3 items-start",
  "bottom-center": "left-1/2 -translate-x-1/2 items-center",
};

type HookVisibilityState = "pending" | "shown" | "dismissed";

function notifyHost(
  type: "ready" | "open" | "close" | "hook" | "action_card",
  position: VoiceWidgetPosition,
  hasLabel: boolean,
  hookVisible: boolean,
  actionCardVisible = false,
) {
  if (typeof window === "undefined" || window.parent === window) return;
  window.parent.postMessage(
    { source: "strike-voice-widget", type, position, hasLabel, hookVisible, actionCardVisible },
    "*",
  );
}

export function VoiceWidgetClient({
  config,
  initialEmbedOrigin = null,
}: {
  config: PublicVoiceWidgetConfig;
  initialEmbedOrigin?: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [actionCardOpen, setActionCardOpen] = useState(false);
  const [hookState, setHookState] = useState<HookVisibilityState>("pending");
  const touchedRef = useRef(false);
  const hasLabel = Boolean(config.widget_launcher_label.trim());
  const hookEnabled = config.hook_enabled && Boolean(config.hook_text.trim());
  const hookVisible = !isOpen && hookEnabled && hookState === "shown";
  const hookVisibleRef = useRef(hookVisible);
  const dismissStorageKey = `strike_voice_hook_dismissed_${config.agentId}`;

  useEffect(() => {
    hookVisibleRef.current = hookVisible;
  }, [hookVisible]);

  const open = useCallback(() => {
    setIsOpen(true);
    setHookState((current) => (current === "shown" ? "dismissed" : current));
    notifyHost("open", config.widget_position, hasLabel, false, actionCardOpen);
    trackVoiceWidgetEvent(
      {
        agentId: config.agentId,
        ymCounterId: config.analytics.ymCounterId,
        ga4MeasurementId: config.analytics.ga4MeasurementId,
        ga4Enabled: config.analytics.ga4Enabled,
      },
      config.analytics.goals.widget_opened,
      { agent_id: config.agentId, source: "widget" },
      { oncePerSession: true },
    );
  }, [actionCardOpen, config.agentId, config.analytics, config.widget_position, hasLabel]);

  const close = useCallback(() => {
    setIsOpen(false);
    setActionCardOpen(false);
    notifyHost("close", config.widget_position, hasLabel, false, false);
  }, [config.widget_position, hasLabel]);

  const dismissHook = useCallback(() => {
    try {
      window.sessionStorage.setItem(dismissStorageKey, "1");
    } catch {
      // ignore storage errors in restricted iframes
    }
    setHookState("dismissed");
  }, [dismissStorageKey]);

  useEffect(() => {
    notifyHost("ready", config.widget_position, hasLabel, hookVisibleRef.current);
  }, [config.widget_position, hasLabel]);

  useEffect(() => {
    if (isOpen) return;
    notifyHost("hook", config.widget_position, hasLabel, hookVisible);
  }, [config.widget_position, hasLabel, hookVisible, isOpen]);

  useEffect(() => {
    if (!config.widget_auto_open) return;
    const timer = window.setTimeout(() => {
      if (!touchedRef.current) open();
    }, Math.max(1, config.widget_open_delay) * 1000);
    return () => window.clearTimeout(timer);
  }, [config.widget_auto_open, config.widget_open_delay, open]);

  useEffect(() => {
    if (!hookEnabled || isOpen || hookState !== "pending") return;

    const delayMs = Math.max(0, Math.min(30, config.hook_delay_sec)) * 1000;
    const delayTimer = window.setTimeout(() => {
      try {
        if (window.sessionStorage.getItem(dismissStorageKey) === "1") {
          setHookState("dismissed");
          return;
        }
      } catch {
        // ignore storage errors
      }
      setHookState("shown");
    }, delayMs);

    return () => {
      window.clearTimeout(delayTimer);
    };
  }, [config.hook_delay_sec, dismissStorageKey, hookEnabled, hookState, isOpen]);

  return (
    <div className="pointer-events-none relative h-dvh w-full overflow-hidden">
      {/* Раскрытая панель голосового виджета */}
      <section
        aria-hidden={!isOpen}
        className={`absolute bottom-3 transition-all duration-300 ease-out ${PANEL_POSITION[config.widget_position]} ${
          actionCardOpen
            ? "h-[min(644px,calc(100dvh-24px))] w-[min(392px,calc(100vw-24px))]"
            : "h-[min(580px,calc(100dvh-24px))] w-[min(392px,calc(100vw-24px))]"
        } ${isOpen ? "pointer-events-auto scale-100 opacity-100" : "pointer-events-none scale-90 opacity-0"}`}
      >
        <VoiceSpherePlayer
          embedOrigin={initialEmbedOrigin}
          onActionCardVisibilityChange={(visible) => {
            setActionCardOpen(visible);
            notifyHost("action_card", config.widget_position, hasLabel, false, visible);
          }}
          onClose={() => {
            touchedRef.current = true;
            close();
          }}
          settings={{
            agentId: config.agentId,
            title: config.widget_title,
            subtitle: config.widget_subtitle,
            theme: config.widget_theme,
            accentColor: config.widget_accent_color,
            sphereColor: config.widget_sphere_color,
            visualMode: config.visual_mode,
            avatarUrl: config.avatar_url,
            dialogMode: config.dialog_mode,
            allowViewSwitch: config.allow_view_switch,
            bubbleStyle: config.bubble_style,
            syncTextWithSpeech: config.sync_text_with_speech,
            speechRate: config.speech_rate,
            greetingText: config.greeting_text,
            chips: config.widget_chips,
            allowTextInput: config.widget_allow_text_input,
            allowInterruptions: config.allow_interruptions,
            silenceTimeoutMs: config.silence_timeout_ms,
            idleTimeoutSec: config.idle_timeout_sec,
            maxSessionSeconds: config.max_session_seconds,
            language: config.language,
            voiceId: config.voice_id,
            ttsModel: config.tts_model,
            speechPreset: config.speech_preset,
            thinkingFillers: config.thinking_fillers,
            backchanneling: config.backchanneling,
            silenceReengage: config.silence_reengage,
            ambiencePreset: config.ambience_preset,
            ambienceVolume: config.ambience_volume,
            foleyTypingThinking: config.foley_typing_thinking,
            foleyTypingNotes: config.foley_typing_notes,
            foleyActionClick: config.foley_action_click,
            foleyCallConnect: config.foley_call_connect,
            analytics: config.analytics,
          }}
        />
      </section>

      {/* Свёрнутый лаунчер и всплывающий хук над кнопкой */}
      <div
        className={`absolute bottom-3 flex flex-col gap-3 ${LAUNCHER_POSITION[config.widget_position]} ${
          isOpen ? "pointer-events-none" : ""
        }`}
      >
        <VoiceHookBubble
          visible={hookVisible}
          text={config.hook_text}
          subtext={config.hook_subtext}
          hookStyle={config.hook_style}
          accentColor={config.widget_accent_color}
          typingIntro={config.hook_typing_intro}
          showWave={config.hook_show_wave}
          isLight={config.widget_theme === "light"}
          position={config.widget_position}
          className="pointer-events-auto"
          onOpen={() => {
            touchedRef.current = true;
            open();
          }}
          onDismiss={dismissHook}
        />

        <VoiceLauncherButton
          label={config.widget_launcher_label}
          accentColor={config.widget_accent_color}
          glowColor={config.widget_sphere_color}
          visualMode={config.visual_mode}
          avatarUrl={config.avatar_url}
          showAvatarOnLauncher={config.show_avatar_on_launcher}
          launcherStyle={config.launcher_style}
          launcherAnimation={config.launcher_animation}
          ariaHidden={isOpen}
          tabIndex={isOpen ? -1 : 0}
          onClick={() => {
            touchedRef.current = true;
            open();
          }}
          className={
            isOpen ? "pointer-events-none scale-75 opacity-0" : "pointer-events-auto scale-100 opacity-100"
          }
        />
      </div>
    </div>
  );
}
