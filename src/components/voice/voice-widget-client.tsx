"use client";

import { Mic } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { VoiceSpherePlayer } from "@/components/voice/voice-sphere-player";
import type { PublicVoiceWidgetConfig } from "@/lib/voice/pipeline";
import type { VoiceWidgetPosition } from "@/lib/voice/types";

const PANEL_POSITION: Record<VoiceWidgetPosition, string> = {
  "bottom-right": "right-3 origin-bottom-right",
  "bottom-left": "left-3 origin-bottom-left",
  "bottom-center": "left-1/2 -translate-x-1/2 origin-bottom",
};

const LAUNCHER_POSITION: Record<VoiceWidgetPosition, string> = {
  "bottom-right": "right-3",
  "bottom-left": "left-3",
  "bottom-center": "left-1/2 -translate-x-1/2",
};

function notifyHost(type: "ready" | "open" | "close", position: VoiceWidgetPosition, hasLabel: boolean) {
  if (typeof window === "undefined" || window.parent === window) return;
  window.parent.postMessage({ source: "strike-voice-widget", type, position, hasLabel }, "*");
}

export function VoiceWidgetClient({
  config,
  initialEmbedOrigin = null,
}: {
  config: PublicVoiceWidgetConfig;
  initialEmbedOrigin?: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const touchedRef = useRef(false);
  const hasLabel = Boolean(config.widget_launcher_label.trim());

  const open = useCallback(() => {
    setIsOpen(true);
    notifyHost("open", config.widget_position, hasLabel);
  }, [config.widget_position, hasLabel]);

  const close = useCallback(() => {
    setIsOpen(false);
    notifyHost("close", config.widget_position, hasLabel);
  }, [config.widget_position, hasLabel]);

  useEffect(() => {
    notifyHost("ready", config.widget_position, hasLabel);
  }, [config.widget_position, hasLabel]);

  useEffect(() => {
    if (!config.widget_auto_open) return;
    const timer = window.setTimeout(() => {
      if (!touchedRef.current) open();
    }, Math.max(1, config.widget_open_delay) * 1000);
    return () => window.clearTimeout(timer);
  }, [config.widget_auto_open, config.widget_open_delay, open]);

  return (
    <div className="pointer-events-none relative h-dvh w-full overflow-hidden">
      {/* Раскрытая панель голосового виджета */}
      <section
        aria-hidden={!isOpen}
        className={`absolute bottom-3 transition-all duration-300 ease-out ${PANEL_POSITION[config.widget_position]} ${
          isOpen
            ? "pointer-events-auto h-[min(560px,calc(100dvh-24px))] w-[min(388px,calc(100vw-24px))] scale-100 opacity-100"
            : "pointer-events-none h-[min(560px,calc(100dvh-24px))] w-[min(388px,calc(100vw-24px))] scale-90 opacity-0"
        }`}
      >
        <VoiceSpherePlayer
          embedOrigin={initialEmbedOrigin}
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
          }}
        />
      </section>

      {/* Свёрнутый лаунчер в углу */}
      <button
        type="button"
        onClick={() => {
          touchedRef.current = true;
          open();
        }}
        aria-label="Открыть голосовой виджет"
        aria-hidden={isOpen}
        tabIndex={isOpen ? -1 : 0}
        className={`absolute bottom-3 flex items-center gap-2.5 rounded-full text-white shadow-xl transition-all duration-300 ease-out hover:scale-105 active:scale-95 ${LAUNCHER_POSITION[config.widget_position]} ${
          hasLabel ? "h-14 pr-5 pl-2.5" : "size-14 justify-center"
        } ${isOpen ? "pointer-events-none scale-75 opacity-0" : "pointer-events-auto scale-100 opacity-100"}`}
        style={{
          background: `radial-gradient(circle at 30% 30%, ${config.widget_sphere_color}, ${config.widget_accent_color})`,
          boxShadow: `0 10px 30px -6px ${config.widget_accent_color}`,
        }}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-black/25 backdrop-blur-xs">
          <Mic className="size-4" strokeWidth={2.2} />
        </span>
        {hasLabel ? (
          <span className="max-w-[160px] truncate text-sm font-semibold tracking-tight">
            {config.widget_launcher_label}
          </span>
        ) : null}
      </button>
    </div>
  );
}
