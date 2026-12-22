import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { evaluateDemoLinkStatus } from "@/lib/voice/demo-utils";
import type { VoicePublicAnalyticsConfig } from "@/lib/voice/integrations";
import { loadPublicVoiceAgent, type LoadedVoiceAgent } from "@/lib/voice/pipeline";
import {
  matchVoiceSpeechPreset,
  normalizeDemoSlug,
  validateDemoSlug,
  type VoiceBackchannelingConfig,
  type VoiceDemoConfig,
  type VoiceDemoTheme,
  type VoiceSilenceReengageConfig,
  type VoiceSpeechPresetId,
  type VoiceThinkingFillersConfig,
} from "@/lib/voice/types";

export type DemoUnavailableReason = "not_found" | "disabled" | "expired" | "limit_reached";

export type PublicDemoPayload = {
  slug: string;
  theme: VoiceDemoTheme;
  accentColor: string;
  brandName: string;
  logoUrl: string | null;
  suggestedQuestions: string[];
  showPoweredBy: boolean;
  greetingText: string;
  language: string;
  voiceId: string;
  ttsModel: string;
  allowInterruptions: boolean;
  silenceTimeoutMs: number;
  idleTimeoutSec: number;
  maxSessionSeconds: number;
  remainingTotalSeconds: number | null;
  thinkingFillers: VoiceThinkingFillersConfig;
  backchanneling: VoiceBackchannelingConfig;
  silenceReengage: VoiceSilenceReengageConfig;
  speechPreset: VoiceSpeechPresetId | null;
  ambiencePreset: LoadedVoiceAgent["config"]["ambience_preset"];
  ambienceVolume: number;
  foleyTypingThinking: boolean;
  foleyTypingNotes: boolean;
  foleyActionClick: boolean;
  foleyCallConnect: boolean;
  analytics: VoicePublicAnalyticsConfig;
};

export type DemoAvailabilityResult =
  | {
      ok: true;
      agent: LoadedVoiceAgent;
      usedSeconds: number;
      remainingTotalSeconds: number | null;
      effectiveMaxSessionSeconds: number;
      publicDemo: PublicDemoPayload;
    }
  | {
      ok: false;
      reason: DemoUnavailableReason;
      status: number;
      error: string;
      theme: VoiceDemoTheme;
      accentColor: string;
      brandName: string;
      logoUrl: string | null;
      showPoweredBy: boolean;
    };

/** Подсчитывает суммарно израсходованные секунды по всем демо-сессиям агента с момента usageResetAt. */
export async function getDemoVoiceSecondsUsed(
  agentId: string,
  demo: Pick<VoiceDemoConfig, "usageResetAt" | "maxSessionMinutes">,
): Promise<number> {
  const admin = createSupabaseAdminClient();
  let query = admin
    .from("voice_sessions")
    .select("duration_seconds, started_at, status")
    .eq("agent_id", agentId)
    .eq("source", "demo");

  if (demo.usageResetAt) {
    query = query.gte("started_at", demo.usageResetAt);
  }

  const { data, error } = await query;
  if (error || !data) {
    return 0;
  }

  const nowMs = Date.now();
  const maxSessionSec = Math.max(60, (demo.maxSessionMinutes ?? 5) * 60);

  let total = 0;
  for (const row of data) {
    const duration = Number(row.duration_seconds ?? 0);
    const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
    if (row.status === "active" && typeof row.started_at === "string") {
      const startedMs = Date.parse(row.started_at);
      if (Number.isFinite(startedMs)) {
        const elapsed = Math.max(0, Math.round((nowMs - startedMs) / 1000));
        total += Math.max(safeDuration, Math.min(maxSessionSec, elapsed));
        continue;
      }
    }
    total += safeDuration;
  }

  return Math.max(0, Math.round(total));
}

/** Проверяет, свободен ли demo_slug в БД (и среди голосовых, и среди текстовых агентов). */
export async function isDemoSlugAvailable(slug: string, excludeAgentId?: string | null): Promise<boolean> {
  const normalized = normalizeDemoSlug(slug);
  if (!normalized) return false;
  const admin = createSupabaseAdminClient();

  let voiceQuery = admin
    .from("voice_agent_configs")
    .select("agent_id")
    .ilike("demo_slug", normalized)
    .limit(1);

  if (excludeAgentId) {
    voiceQuery = voiceQuery.neq("agent_id", excludeAgentId);
  }

  let textQuery = admin
    .from("agents")
    .select("id")
    .ilike("demo_slug", normalized)
    .limit(1);

  if (excludeAgentId) {
    textQuery = textQuery.neq("id", excludeAgentId);
  }

  const [voiceRes, textRes] = await Promise.all([voiceQuery, textQuery]);
  if (voiceRes.error) {
    // Если колонка demo_slug ещё не добавлена миграцией — не блокируем базовое сохранение агента.
    if (!/demo_slug|schema cache/i.test(voiceRes.error.message)) {
      return false;
    }
  } else if (voiceRes.data && voiceRes.data.length > 0) {
    return false;
  }

  if (textRes.error) {
    if (!/demo_slug|schema cache/i.test(textRes.error.message)) {
      return false;
    }
  } else if (textRes.data && textRes.data.length > 0) {
    return false;
  }

  return true;
}

/** Загружает голосового агента по публичному demo_slug (без приватного вывода наружу). */
export async function loadVoiceAgentByDemoSlug(rawSlug: string): Promise<LoadedVoiceAgent | null> {
  const checked = validateDemoSlug(rawSlug);
  if (!checked.ok) return null;

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("voice_agent_configs")
    .select("agent_id")
    .ilike("demo_slug", checked.slug)
    .maybeSingle();

  if (error || !data?.agent_id) {
    return null;
  }

  const agent = await loadPublicVoiceAgent(String(data.agent_id));
  if (!agent || agent.config.demo.slug !== checked.slug) {
    return null;
  }
  return agent;
}

/** Проверяет доступность демо-страницы и лимиты на сервере. Возвращает строго публичный payload без системных инструкций/ключей. */
export async function evaluateDemoAvailability(agent: LoadedVoiceAgent | null): Promise<DemoAvailabilityResult> {
  if (!agent) {
    return {
      ok: false,
      reason: "not_found",
      status: 404,
      error: "Демо-страница не найдена.",
      theme: "dark",
      accentColor: "#E11D48",
      brandName: "",
      logoUrl: null,
      showPoweredBy: true,
    };
  }

  const { config } = agent;
  const { demo } = config;
  const brandName = demo.brandName || agent.name;
  const baseMeta = {
    theme: demo.theme,
    accentColor: demo.accentColor,
    brandName,
    logoUrl: demo.logoUrl,
    showPoweredBy: demo.showPoweredBy !== false,
  };

  const initialStatus = evaluateDemoLinkStatus({ isActive: agent.isActive, demo });
  if (!initialStatus.ok) {
    if (initialStatus.reason === "disabled") {
      return {
        ok: false,
        reason: "disabled",
        status: 404,
        error: "Публичное демо отключено владельцем.",
        ...baseMeta,
      };
    }
    if (initialStatus.reason === "expired") {
      return {
        ok: false,
        reason: "expired",
        status: 403,
        error: "Срок действия демо-ссылки истёк.",
        ...baseMeta,
      };
    }
  }

  const usedSeconds = await getDemoVoiceSecondsUsed(agent.id, demo);
  const finalStatus = evaluateDemoLinkStatus({ isActive: agent.isActive, demo, usedSeconds });

  if (!finalStatus.ok) {
    return {
      ok: false,
      reason: "limit_reached",
      status: 403,
      error: "Лимит времени этого демо исчерпан.",
      ...baseMeta,
    };
  }

  const { remainingTotalSeconds } = finalStatus;
  const demoSessionCap = demo.maxSessionMinutes ? demo.maxSessionMinutes * 60 : config.max_session_seconds;
  const effectiveMaxSessionSeconds = Math.max(
    15,
    Math.min(config.max_session_seconds, demoSessionCap, remainingTotalSeconds ?? Number.POSITIVE_INFINITY),
  );

  return {
    ok: true,
    agent,
    usedSeconds,
    remainingTotalSeconds,
    effectiveMaxSessionSeconds,
    publicDemo: {
      slug: demo.slug,
      theme: demo.theme,
      accentColor: demo.accentColor,
      brandName,
      logoUrl: demo.logoUrl,
      suggestedQuestions: demo.suggestedQuestions,
      showPoweredBy: demo.showPoweredBy !== false,
      greetingText: config.greeting_text,
      language: config.language,
      voiceId: config.voice_id,
      ttsModel: config.tts_model,
      allowInterruptions: config.allow_interruptions,
      silenceTimeoutMs: config.silence_timeout_ms,
      idleTimeoutSec: config.idle_timeout_sec,
      maxSessionSeconds: effectiveMaxSessionSeconds,
      remainingTotalSeconds,
      thinkingFillers: config.thinking_fillers,
      backchanneling: config.backchanneling,
      silenceReengage: config.silence_reengage,
      speechPreset: matchVoiceSpeechPreset(config),
      ambiencePreset: config.ambience_preset,
      ambienceVolume: config.ambience_volume,
      foleyTypingThinking: config.foley_typing_thinking,
      foleyTypingNotes: config.foley_typing_notes,
      foleyActionClick: config.foley_action_click,
      foleyCallConnect: config.foley_call_connect,
      analytics: agent.analytics,
    },
  };
}
