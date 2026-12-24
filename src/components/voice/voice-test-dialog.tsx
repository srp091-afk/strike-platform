"use client";

import { Loader2, Mic, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { VoiceSpherePlayer } from "@/components/voice/voice-sphere-player";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import { activeAccountHeader } from "@/lib/active-account";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { matchVoiceSpeechPreset, type VoiceAgentRecord } from "@/lib/voice/types";

function accountHeaders() {
  const headers = new Headers();
  const accountId = activeAccountHeader();
  if (accountId) headers.set("x-account-id", accountId);
  return headers;
}

export function VoiceTestDialog({
  agentId,
  agentName,
  onClose,
}: {
  agentId: string;
  agentName: string;
  onClose: () => void;
}) {
  useHideSupportWidget(true);
  const [agent, setAgent] = useState<VoiceAgentRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => lockBodyScroll(), []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}`, {
          credentials: "same-origin",
          headers: accountHeaders(),
        });
        const data = (await response.json().catch(() => null)) as { agent?: VoiceAgentRecord; error?: string } | null;
        if (cancelled) return;
        if (!response.ok || !data?.agent) {
          setError(data?.error ?? "Не удалось загрузить голосового агента.");
          return;
        }
        setAgent(data.agent);
      } catch {
        if (!cancelled) setError("Не удалось загрузить голосового агента.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-test-title"
        className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-widest text-strike">
              <Mic className="size-3" />
              Тест голосового агента
            </span>
            <h2 id="voice-test-title" className="truncate text-base font-semibold text-white">
              {agent?.name ?? agentName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть тест голосового агента"
            className="grid size-8 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        {loading ? (
          <div className="grid h-[480px] place-items-center rounded-2xl border border-zinc-800 bg-black">
            <Loader2 className="size-6 animate-spin text-zinc-400" />
          </div>
        ) : error || !agent ? (
          <div className="grid h-64 place-items-center rounded-2xl border border-red-900/60 bg-red-950/30 p-6 text-center text-sm text-red-200">
            {error ?? "Голосовой агент не найден."}
          </div>
        ) : !agent.is_active || !agent.config.widget_enabled ? (
          <div className="grid gap-2 rounded-2xl border border-amber-900/60 bg-amber-950/30 p-5 text-sm text-amber-200">
            <p className="font-semibold">Агент или виджет выключен</p>
            <p className="text-xs leading-5 text-amber-200/80">
              Включите активность агента (вкладка «Основные») и публичный виджет (вкладка «Виджет и установка»), затем сохраните изменения.
            </p>
          </div>
        ) : (
          <div className="h-[510px] w-full">
            <VoiceSpherePlayer
              settings={{
                agentId: agent.id,
                title: agent.config.widget_title,
                subtitle: agent.config.widget_subtitle,
                theme: agent.config.widget_theme,
                accentColor: agent.config.widget_accent_color,
                sphereColor: agent.config.widget_sphere_color,
                visualMode: agent.config.visual_mode,
                avatarUrl: agent.config.avatar_url,
                dialogMode: agent.config.dialog_mode,
                allowViewSwitch: agent.config.allow_view_switch,
                bubbleStyle: agent.config.bubble_style,
                syncTextWithSpeech: agent.config.sync_text_with_speech,
                speechRate: agent.config.speech_rate,
                greetingText: agent.config.greeting_text,
                chips: agent.config.widget_chips,
                allowTextInput: agent.config.widget_allow_text_input,
                allowInterruptions: agent.config.allow_interruptions,
                silenceTimeoutMs: agent.config.silence_timeout_ms,
                idleTimeoutSec: agent.config.idle_timeout_sec,
                maxSessionSeconds: agent.config.max_session_seconds,
                language: agent.config.language,
                voiceId: agent.config.voice_id,
                ttsModel: agent.config.tts_model,
                speechPreset: matchVoiceSpeechPreset(agent.config),
                thinkingFillers: agent.config.thinking_fillers,
                backchanneling: agent.config.backchanneling,
                silenceReengage: agent.config.silence_reengage,
                ambiencePreset: agent.config.ambience_preset,
                ambienceVolume: agent.config.ambience_volume,
                foleyTypingThinking: agent.config.foley_typing_thinking,
                foleyTypingNotes: agent.config.foley_typing_notes,
                foleyActionClick: agent.config.foley_action_click,
                foleyCallConnect: agent.config.foley_call_connect,
              }}
            />
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
