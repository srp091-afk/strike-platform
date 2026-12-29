"use client";

import {
  AlertTriangle,
  BookOpen,
  Briefcase,
  Building2,
  Car,
  Check,
  Clock,
  Database,
  FileText,
  Globe,
  GraduationCap,
  HelpCircle,
  History,
  Loader2,
  Maximize,
  Mic,
  Play,
  Plug,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Stethoscope,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mutate as swrMutate } from "swr";

import { AgentKnowledge } from "@/components/agent-knowledge";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import {
  VoiceIntegrationsTab,
  type VoiceCrmConnectionState,
  type VoiceIntegrationFields,
  type VoiceIntegrationProviderKey,
} from "@/components/voice/voice-integrations-tab";
import { VoicePickerModal, type VoicePreviewTarget } from "@/components/voice/voice-picker-modal";
import { VoiceSessionsTab } from "@/components/voice/voice-sessions-tab";
import { VoiceTestDialog } from "@/components/voice/voice-test-dialog";
import { VoiceWidgetBuilder } from "@/components/voice/voice-widget-builder";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/select-field";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toaster";
import { activeAccountHeader } from "@/lib/active-account";
import { AGENT_MODELS, DEFAULT_VOICE_AGENT_MODEL, type AgentModel } from "@/lib/agent-models";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { isDemoLinkExpired } from "@/lib/voice/demo-utils";
import {
  isValidAmoDomainSyntax,
  isValidBitrixWebhookSyntax,
  normalizeVoiceTab,
  validateOutboundWebhookUrlSyntax,
} from "@/lib/voice/integrations";
import { readGa4MeasurementId, readYmCounterId } from "@/lib/widget-analytics";
import {
  parseCustomFillerPhrases,
  resolveBackchannelPhrases,
  resolveKnownVoiceGender,
  resolveSilenceReengagePhrases,
  resolveThinkingFillerPhrases,
} from "@/lib/voice/fillers";
import {
  UNIVERSAL_DEMO_SHOWCASE_TEMPLATE_ID,
  VOICE_AGENT_TEMPLATES,
  type VoiceAgentTemplate,
  type VoiceTemplateIcon,
} from "@/lib/voice/templates";
import {
  isVoiceTelegramEnabled,
  normalizeGoogleAppsScriptUrl,
  parseEmailRecipients,
  resolveVoiceEmailRecipients,
} from "@/lib/voice/lead-integrations";
import {
  AMBIENCE_PREVIEW_FALLBACK_DURATION_SEC,
  AMBIENCE_PREVIEW_GAIN_MULTIPLIER,
  computeAmbiencePreviewProgress,
  computeCircularProgressRing,
  resolveAmbiencePreviewButtonState,
  VoiceAmbienceEngine,
  type AmbiencePreviewProgress,
  type AmbiencePreviewStatus,
} from "@/lib/voice/ambience-engine";
import {
  DEFAULT_VOICE_CONFIG,
  DEFAULT_VOICE_SYSTEM_PROMPT,
  findVoiceTtsModelOption,
  generateRandomDemoSlug,
  getVoiceTtsModelOptions,
  isLegacyVoiceTtsModel,
  matchVoiceSpeechPreset,
  VOICE_AMBIENCE_OPTIONS,
  VOICE_BACKCHANNEL_FREQUENCIES,
  VOICE_BACKCHANNEL_STYLES,
  VOICE_ENGINES,
  VOICE_LANGUAGES,
  VOICE_SILENCE_REENGAGE_ATTEMPTS,
  VOICE_SILENCE_REENGAGE_MODES,
  VOICE_SILENCE_REENGAGE_STYLES,
  VOICE_SPEECH_PRESETS,
  VOICE_STYLE_LABELS,
  VOICE_THINKING_FILLER_MODES,
  VOICE_THINKING_FILLER_STYLES,
  type VoiceAgentConfig,
  type VoiceAgentRecord,
  type VoiceAmbiencePreset,
  type VoiceBackchannelingConfig,
  type VoiceOption,
  type VoiceSilenceReengageConfig,
  type VoiceThinkingFillersConfig,
} from "@/lib/voice/types";

const fieldClass =
  "w-full rounded-xl border border-zinc-800 bg-black px-4 py-3 text-sm text-white outline-none transition-colors duration-200 placeholder:text-zinc-600 hover:border-zinc-700 focus:border-white";
const labelClass = "text-[10px] font-semibold uppercase tracking-widest text-zinc-400";
const tabCardClass = "grid gap-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-sm";

const INITIAL_AMBIENCE_PREVIEW_PROGRESS: AmbiencePreviewProgress = {
  ratio: 0,
  percent: 0,
  elapsedSec: 0,
  durationSec: AMBIENCE_PREVIEW_FALLBACK_DURATION_SEC,
  completed: false,
};

const VOICE_TABS = [
  { value: "main", label: "Основные", Icon: SlidersHorizontal },
  { value: "speech", label: "Голос и речь", Icon: Mic },
  { value: "prompt", label: "Инструкции", Icon: FileText },
  { value: "knowledge", label: "База знаний", Icon: Database },
  { value: "widget", label: "Виджет и установка", Icon: Globe },
  { value: "integrations", label: "Интеграции", Icon: Plug },
  { value: "sessions", label: "Сессии", Icon: History },
] as const;

const DURATION_PRESETS = [
  { seconds: 60, label: "1 мин" },
  { seconds: 180, label: "3 мин" },
  { seconds: 300, label: "5 мин" },
  { seconds: 600, label: "10 мин" },
  { seconds: 900, label: "15 мин" },
] as const;

const TEMPERATURE_MODES = [
  { value: 0.2, label: "Точный и строгий", hint: "Минимум импровизации, строго по БЗ" },
  { value: 0.7, label: "Сбалансированный", hint: "Живая разговорная речь" },
  { value: 1.0, label: "Креативный", hint: "Более свободные формулировки" },
] as const;

type VoiceDraft = {
  name: string;
  is_active: boolean;
  model: AgentModel;
  temperature: number;
  system_prompt: string;
  telegram_chat_id: string;
  notify_email_enabled: boolean;
  notify_email_address: string;
  integrations: VoiceIntegrationFields;
  config: VoiceAgentConfig;
};

function accountHeaders(extra?: HeadersInit) {
  const headers = new Headers(extra);
  const accountId = activeAccountHeader();
  if (accountId) headers.set("x-account-id", accountId);
  return headers;
}

function emptyIntegrationFields(): VoiceIntegrationFields {
  return {
    amo_domain: "",
    amo_access_token: "",
    amo_pipeline_id: "",
    amo_handoff_status_id: "",
    pipedrive_api_token: "",
    pipedrive_pipeline_id: "",
    pipedrive_handoff_stage_id: "",
    bitrix_webhook_url: "",
    bitrix_openline_id: "",
    bitrix_responsible_id: "",
    bitrix_handoff_status_id: "",
    ym_counter_id: "",
    ga4_measurement_id: "",
    ga4_enabled: false,
    webhook_url: "",
    webhook_secret: "",
    gcal_calendar_id: "primary",
    gcal_timezone: "UTC",
    yclients_platform: "yclients",
    yclients_company_id: "",
    yclients_partner_token: "",
    yclients_user_token: "",
    dikidi_booking_url: "",
    stripe_currency: "usd",
    stripe_secret_key: "",
    stripe_webhook_secret: "",
    yookassa_shop_id: "",
    yookassa_secret_key: "",
    prodamus_shop_url: "",
    prodamus_secret_key: "",
    payment_success_message: "",
    payment_return_url: "",
  };
}

function emptyDraft(): VoiceDraft {
  return {
    name: "",
    is_active: true,
    model: DEFAULT_VOICE_AGENT_MODEL,
    temperature: 0.7,
    system_prompt: DEFAULT_VOICE_SYSTEM_PROMPT,
    telegram_chat_id: "",
    notify_email_enabled: false,
    notify_email_address: "",
    integrations: emptyIntegrationFields(),
    config: { ...DEFAULT_VOICE_CONFIG },
  };
}

function draftFromRecord(record: VoiceAgentRecord): VoiceDraft {
  return {
    name: record.name,
    is_active: record.is_active,
    model: record.model,
    temperature: record.temperature,
    system_prompt: record.system_prompt,
    telegram_chat_id: record.telegram_chat_id ?? "",
    notify_email_enabled: record.notify_email_enabled,
    notify_email_address: record.notify_email_address ?? "",
    integrations: {
      amo_domain: record.amo_domain ?? "",
      amo_access_token: "",
      amo_pipeline_id: record.amo_pipeline_id ?? "",
      amo_handoff_status_id: record.amo_handoff_status_id ?? "",
      pipedrive_api_token: "",
      pipedrive_pipeline_id: record.pipedrive_pipeline_id ?? "",
      pipedrive_handoff_stage_id: record.pipedrive_handoff_stage_id ?? "",
      bitrix_webhook_url: "",
      bitrix_openline_id: record.bitrix_openline_id ?? "",
      bitrix_responsible_id: record.bitrix_responsible_id ?? "",
      bitrix_handoff_status_id: record.bitrix_handoff_status_id ?? "",
      ym_counter_id: record.ym_counter_id ?? "",
      ga4_measurement_id: record.ga4_measurement_id ?? "",
      ga4_enabled: record.ga4_enabled === true,
      webhook_url: record.webhook_url ?? "",
      webhook_secret: record.webhook_secret ?? "",
      gcal_calendar_id: record.gcal_calendar_id ?? "primary",
      gcal_timezone: record.gcal_timezone ?? "UTC",
      yclients_platform: record.yclients_platform === "altegio" ? "altegio" : "yclients",
      yclients_company_id: record.yclients_company_id ?? "",
      yclients_partner_token: "",
      yclients_user_token: "",
      dikidi_booking_url: record.dikidi_booking_url ?? "",
      stripe_currency: record.stripe_currency ?? "usd",
      stripe_secret_key: "",
      stripe_webhook_secret: "",
      yookassa_shop_id: record.yookassa_shop_id ?? "",
      yookassa_secret_key: "",
      prodamus_shop_url: record.prodamus_shop_url ?? "",
      prodamus_secret_key: "",
      payment_success_message: record.payment_success_message ?? "",
      payment_return_url: record.payment_return_url ?? "",
    },
    config: { ...record.config },
  };
}

export function VoiceAgentDialog({
  agentId,
  initialName = "",
  initialTab,
  onSaved,
  onClose,
}: {
  agentId: string | null;
  initialName?: string;
  initialTab?: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  useHideSupportWidget(true);
  const [persistedId, setPersistedId] = useState<string | null>(agentId);
  const [loading, setLoading] = useState(Boolean(agentId));
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>(() => {
    if (initialTab) return normalizeVoiceTab(initialTab);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.has("calendar")) return "integrations";
      const tabParam = params.get("tab");
      if (tabParam) return normalizeVoiceTab(tabParam);
    }
    return "main";
  });
  const [crmStatus, setCrmStatus] = useState<VoiceCrmConnectionState>({
    amoConnected: false,
    pipedriveConnected: false,
    bitrixConnected: false,
    gcalConnected: false,
    yclientsConnected: false,
    stripeConnected: false,
    stripeWebhookConnected: false,
    yookassaConnected: false,
    prodamusConnected: false,
  });

  const initial = useMemo<VoiceDraft>(() => {
    const base = emptyDraft();
    return initialName ? { ...base, name: initialName } : base;
  }, [initialName]);

  const [draft, setDraft] = useState<VoiceDraft>(initial);
  const [baseline, setBaseline] = useState<VoiceDraft>(initial);

  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(true);
  const [elevenlabsConfigured, setElevenlabsConfigured] = useState(true);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [previewPhrase, setPreviewPhrase] = useState("");
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const [siteUrl, setSiteUrl] = useState("");
  const [parsingSite, setParsingSite] = useState(false);
  const [customFillersText, setCustomFillersText] = useState("");
  const [customBackchannelText, setCustomBackchannelText] = useState("");
  const [customReengageText, setCustomReengageText] = useState("");
  const [demoUsedSeconds, setDemoUsedSeconds] = useState(0);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [promptFullscreenOpen, setPromptFullscreenOpen] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [sessionsRefreshKey, setSessionsRefreshKey] = useState(0);
  const sessionsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [ambiencePreviewStatus, setAmbiencePreviewStatus] = useState<AmbiencePreviewStatus>("idle");
  const [ambiencePreviewError, setAmbiencePreviewError] = useState<string | null>(null);
  const [ambiencePreviewProgress, setAmbiencePreviewProgress] = useState<AmbiencePreviewProgress>(
    INITIAL_AMBIENCE_PREVIEW_PROGRESS,
  );
  const previewAmbienceCtxRef = useRef<AudioContext | null>(null);
  const previewAmbienceEngineRef = useRef<VoiceAmbienceEngine | null>(null);
  const ambiencePreviewRafRef = useRef<number | null>(null);
  const ambiencePreviewRunIdRef = useRef(0);
  const ambiencePreviewStartPerfRef = useRef(0);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(baseline), [draft, baseline]);

  const stopPreviewAudio = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.onended = null;
      previewAudioRef.current.onerror = null;
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPlayingId(null);
  }, []);

  const ensurePreviewAmbienceEngine = useCallback(() => {
    if (typeof window === "undefined") return null;
    if (!previewAmbienceCtxRef.current || previewAmbienceCtxRef.current.state === "closed") {
      const Ctx =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      previewAmbienceCtxRef.current = new Ctx();
    }
    if (previewAmbienceCtxRef.current.state === "suspended") {
      void previewAmbienceCtxRef.current.resume().catch(() => undefined);
    }
    if (!previewAmbienceEngineRef.current) {
      previewAmbienceEngineRef.current = new VoiceAmbienceEngine({
        getContext: () => previewAmbienceCtxRef.current,
      });
    }
    return previewAmbienceEngineRef.current;
  }, []);

  const cancelAmbienceProgressLoop = useCallback(() => {
    if (ambiencePreviewRafRef.current !== null) {
      window.cancelAnimationFrame(ambiencePreviewRafRef.current);
      ambiencePreviewRafRef.current = null;
    }
  }, []);

  const stopAmbiencePreview = useCallback(() => {
    ambiencePreviewRunIdRef.current += 1;
    cancelAmbienceProgressLoop();
    previewAmbienceEngineRef.current?.stopAmbience(200);
    setAmbiencePreviewStatus("idle");
    setAmbiencePreviewError(null);
    setAmbiencePreviewProgress(INITIAL_AMBIENCE_PREVIEW_PROGRESS);
  }, [cancelAmbienceProgressLoop]);

  const startAmbiencePreview = useCallback(
    async (preset: VoiceAmbiencePreset, volumePercent: number) => {
      if (preset === "none") {
        stopAmbiencePreview();
        return;
      }

      const runId = ++ambiencePreviewRunIdRef.current;
      cancelAmbienceProgressLoop();
      setAmbiencePreviewStatus("loading");
      setAmbiencePreviewError(null);
      setAmbiencePreviewProgress(INITIAL_AMBIENCE_PREVIEW_PROGRESS);

      const engine = ensurePreviewAmbienceEngine();
      if (!engine) {
        if (ambiencePreviewRunIdRef.current !== runId) return;
        setAmbiencePreviewStatus("error");
        setAmbiencePreviewError("Браузер не поддерживает Web Audio API для прослушивания.");
        return;
      }

      const result = await engine.startAmbience(preset, volumePercent, {
        loop: false,
        gainMultiplier: AMBIENCE_PREVIEW_GAIN_MULTIPLIER,
        onEnded: () => {
          if (ambiencePreviewRunIdRef.current !== runId) return;
          cancelAmbienceProgressLoop();
          setAmbiencePreviewStatus("idle");
          setAmbiencePreviewProgress(INITIAL_AMBIENCE_PREVIEW_PROGRESS);
        },
      });

      if (ambiencePreviewRunIdRef.current !== runId) return;

      if (!result.ok) {
        if (result.reason === "cancelled") return;
        setAmbiencePreviewStatus("error");
        setAmbiencePreviewProgress(INITIAL_AMBIENCE_PREVIEW_PROGRESS);
        setAmbiencePreviewError(
          result.reason === "suspended"
            ? "Браузер заблокировал воспроизведение — нажмите кнопку ещё раз."
            : result.reason === "load_failed"
              ? "Не удалось загрузить аудиофайл фона. Проверьте соединение."
              : "Не удалось запустить предпрослушивание фона.",
        );
        return;
      }

      const durationSec = result.durationSec;
      ambiencePreviewStartPerfRef.current = performance.now();
      setAmbiencePreviewStatus("playing");
      setAmbiencePreviewProgress(
        computeAmbiencePreviewProgress({ elapsedSec: 0, durationSec, loop: false }),
      );

      const reducedMotion =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      let lastUiCommitAt = 0;

      const tick = (nowMs: number) => {
        if (ambiencePreviewRunIdRef.current !== runId) return;
        const elapsedSec =
          engine.getAmbienceElapsedSec() ?? Math.max(0, (nowMs - ambiencePreviewStartPerfRef.current) / 1000);
        const nextProgress = computeAmbiencePreviewProgress({
          elapsedSec,
          durationSec,
          loop: false,
        });

        if (!reducedMotion || nowMs - lastUiCommitAt >= 250 || nextProgress.completed) {
          lastUiCommitAt = nowMs;
          setAmbiencePreviewProgress(nextProgress);
        }

        if (nextProgress.completed) {
          stopAmbiencePreview();
          return;
        }
        ambiencePreviewRafRef.current = window.requestAnimationFrame(tick);
      };

      ambiencePreviewRafRef.current = window.requestAnimationFrame(tick);
    },
    [cancelAmbienceProgressLoop, ensurePreviewAmbienceEngine, stopAmbiencePreview],
  );

  const toggleAmbiencePreview = useCallback(() => {
    if (ambiencePreviewStatus === "playing" || ambiencePreviewStatus === "loading") {
      stopAmbiencePreview();
      return;
    }
    void startAmbiencePreview(draft.config.ambience_preset, draft.config.ambience_volume);
  }, [
    ambiencePreviewStatus,
    draft.config.ambience_preset,
    draft.config.ambience_volume,
    startAmbiencePreview,
    stopAmbiencePreview,
  ]);

  const triggerFoleyPreview = useCallback(
    (kind: "typing_thinking" | "typing_notes" | "click" | "connect") => {
      const engine = ensurePreviewAmbienceEngine();
      if (!engine) return;
      if (kind === "typing_thinking") void engine.playThinkingTypingBurst();
      else if (kind === "typing_notes") void engine.playNotesBurst();
      else if (kind === "click") void engine.playRegularClickPreview();
      else void engine.playCallConnect();
    },
    [ensurePreviewAmbienceEngine],
  );

  useEffect(() => lockBodyScroll(), []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const calStatus = url.searchParams.get("calendar");
    if (!calStatus) return;
    const calMessage = url.searchParams.get("message");
    url.searchParams.delete("calendar");
    url.searchParams.delete("message");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    if (calStatus === "connected") {
      toast.success("Google Calendar подключён");
    } else if (calStatus === "error") {
      toast.error(calMessage || "Не удалось подключить Google Calendar.");
    }
  }, []);

  useEffect(() => {
    return () => {
      if (sessionsRefreshTimerRef.current) {
        clearTimeout(sessionsRefreshTimerRef.current);
        sessionsRefreshTimerRef.current = null;
      }
      cancelAmbienceProgressLoop();
      stopPreviewAudio();
      previewAmbienceEngineRef.current?.dispose();
      previewAmbienceEngineRef.current = null;
      void previewAmbienceCtxRef.current?.close().catch(() => undefined);
      previewAmbienceCtxRef.current = null;
    };
  }, [cancelAmbienceProgressLoop, stopPreviewAudio]);

  useEffect(() => {
    if (activeTab !== "speech") {
      cancelAmbienceProgressLoop();
      previewAmbienceEngineRef.current?.stopAmbience(180);
      previewAmbienceEngineRef.current?.stopRegularClicks();
      previewAmbienceEngineRef.current?.cancelThinkingTyping(60);
      previewAmbienceEngineRef.current?.cancelNotesBurst(60);
    }
  }, [activeTab, cancelAmbienceProgressLoop]);

  useEffect(() => {
    if (ambiencePreviewStatus !== "playing" || activeTab !== "speech" || draft.config.ambience_preset === "none") {
      return;
    }
    previewAmbienceEngineRef.current?.updateAmbience(draft.config.ambience_preset, draft.config.ambience_volume);
  }, [activeTab, ambiencePreviewStatus, draft.config.ambience_preset, draft.config.ambience_volume]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !saving &&
        !voicePickerOpen &&
        !templatePickerOpen &&
        !promptFullscreenOpen &&
        !testOpen
      ) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, saving, templatePickerOpen, voicePickerOpen, promptFullscreenOpen, testOpen]);

  // Загружаем детали голосового агента при редактировании.
  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}`, {
          credentials: "same-origin",
          headers: accountHeaders(),
        });
        const data = (await response.json().catch(() => null)) as { agent?: VoiceAgentRecord; error?: string } | null;
        if (cancelled) return;
        if (!response.ok || !data?.agent) {
          setLoadError(data?.error ?? "Не удалось загрузить голосового агента.");
          return;
        }
        const loaded = draftFromRecord(data.agent);
        setDraft(loaded);
        setBaseline(loaded);
        setCrmStatus({
          amoConnected: data.agent.amo_connected === true,
          pipedriveConnected: data.agent.pipedrive_connected === true,
          bitrixConnected: data.agent.bitrix_connected === true,
          gcalConnected: data.agent.gcal_connected === true,
          yclientsConnected: data.agent.yclients_connected === true,
          stripeConnected: data.agent.stripe_connected === true,
          stripeWebhookConnected: data.agent.stripe_webhook_connected === true,
          yookassaConnected: data.agent.yookassa_connected === true,
          prodamusConnected: data.agent.prodamus_connected === true,
        });
        setCustomFillersText(loaded.config.thinking_fillers.custom_phrases.join(", "));
        setCustomBackchannelText(loaded.config.backchanneling.custom_phrases.join(", "));
        setCustomReengageText(loaded.config.silence_reengage.custom_phrases.join(", "));
        setDemoUsedSeconds(data.agent.demo_used_seconds ?? 0);
        setPersistedId(data.agent.id);
      } catch {
        if (!cancelled) setLoadError("Не удалось загрузить голосового агента.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  // Загружаем каталог голосов.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setVoicesLoading(true);
      try {
        const response = await fetch("/api/voice/voices", {
          credentials: "same-origin",
          headers: accountHeaders(),
        });
        const data = (await response.json().catch(() => null)) as {
          voices?: VoiceOption[];
          elevenlabsConfigured?: boolean;
        } | null;
        if (cancelled || !response.ok) return;
        setVoices(data?.voices ?? []);
        setElevenlabsConfigured(data?.elevenlabsConfigured !== false);
      } catch {
        // Фолбэк остаётся пустым — селектор покажет текущий голос.
      } finally {
        if (!cancelled) setVoicesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function patchDraft(patch: Partial<VoiceDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function patchIntegrationFields(patch: Partial<VoiceIntegrationFields>) {
    setDraft((current) => ({
      ...current,
      integrations: { ...current.integrations, ...patch },
    }));
  }

  function handleCrmDisconnected(provider: VoiceIntegrationProviderKey) {
    if (provider === "amo") {
      setCrmStatus((s) => ({ ...s, amoConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, amo_access_token: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, amo_access_token: "" } }));
    } else if (provider === "pipedrive") {
      setCrmStatus((s) => ({ ...s, pipedriveConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, pipedrive_api_token: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, pipedrive_api_token: "" } }));
    } else if (provider === "bitrix") {
      setCrmStatus((s) => ({ ...s, bitrixConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, bitrix_webhook_url: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, bitrix_webhook_url: "" } }));
    } else if (provider === "gcal") {
      setCrmStatus((s) => ({ ...s, gcalConnected: false }));
    } else if (provider === "yclients") {
      setCrmStatus((s) => ({ ...s, yclientsConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, yclients_partner_token: "", yclients_user_token: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, yclients_partner_token: "", yclients_user_token: "" } }));
    } else if (provider === "stripe") {
      setCrmStatus((s) => ({ ...s, stripeConnected: false, stripeWebhookConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, stripe_secret_key: "", stripe_webhook_secret: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, stripe_secret_key: "", stripe_webhook_secret: "" } }));
    } else if (provider === "yookassa") {
      setCrmStatus((s) => ({ ...s, yookassaConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, yookassa_secret_key: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, yookassa_secret_key: "" } }));
    } else if (provider === "prodamus") {
      setCrmStatus((s) => ({ ...s, prodamusConnected: false }));
      setDraft((c) => ({ ...c, integrations: { ...c.integrations, prodamus_secret_key: "" } }));
      setBaseline((c) => ({ ...c, integrations: { ...c.integrations, prodamus_secret_key: "" } }));
    }
  }

  function patchConfig(patch: Partial<VoiceAgentConfig>) {
    setDraft((current) => ({ ...current, config: { ...current.config, ...patch } }));
  }

  function patchFillers(patch: Partial<VoiceThinkingFillersConfig>) {
    setDraft((current) => ({
      ...current,
      config: {
        ...current.config,
        thinking_fillers: { ...current.config.thinking_fillers, ...patch },
      },
    }));
  }

  function patchBackchanneling(patch: Partial<VoiceBackchannelingConfig>) {
    setDraft((current) => ({
      ...current,
      config: {
        ...current.config,
        backchanneling: { ...current.config.backchanneling, ...patch },
      },
    }));
  }

  function patchSilenceReengage(patch: Partial<VoiceSilenceReengageConfig>) {
    setDraft((current) => ({
      ...current,
      config: {
        ...current.config,
        silence_reengage: { ...current.config.silence_reengage, ...patch },
      },
    }));
  }

  const providerVoices = useMemo(
    () => voices.filter((voice) => voice.provider === draft.config.voice_provider),
    [voices, draft.config.voice_provider],
  );

  const selectedVoice = useMemo<VoiceOption>(() => {
    const matched = providerVoices.find((voice) => voice.id === draft.config.voice_id);
    if (matched) return matched;
    return {
      id: draft.config.voice_id,
      name: draft.config.voice_name || draft.config.voice_id,
      provider: draft.config.voice_provider,
      gender: "neutral",
      accent: "Свой Voice ID",
      language: "Мультиязычный",
      description: "Голос подключён по индивидуальному Voice ID.",
      source: "custom",
    };
  }, [providerVoices, draft.config.voice_provider, draft.config.voice_id, draft.config.voice_name]);

  const ttsModelOptions = useMemo(
    () => getVoiceTtsModelOptions(draft.config.tts_model),
    [draft.config.tts_model],
  );
  const selectedTtsModelInfo = useMemo(
    () => findVoiceTtsModelOption(draft.config.tts_model),
    [draft.config.tts_model],
  );
  const legacyTtsModel = useMemo(
    () => isLegacyVoiceTtsModel(draft.config.tts_model),
    [draft.config.tts_model],
  );
  const activeSpeechPreset = useMemo(
    () => matchVoiceSpeechPreset(draft.config),
    [draft.config],
  );
  const isDefaultSpeech = activeSpeechPreset === "business";

  async function saveVoiceAgent(
    showToast = true,
    configOverride?: Partial<VoiceAgentConfig>,
  ): Promise<string | null> {
    if (!draft.name.trim()) {
      toast.error("Укажите имя голосового агента.");
      setActiveTab("main");
      return null;
    }

    const effectiveConfig: VoiceAgentConfig = configOverride
      ? { ...draft.config, ...configOverride }
      : draft.config;

    const tgId = draft.telegram_chat_id.trim();
    const tgEnabled = isVoiceTelegramEnabled(effectiveConfig, tgId);
    if (tgId && !/^-?\d{5,20}$/.test(tgId)) {
      toast.error("ID чата Telegram должен быть числом, например -1001234567890.");
      setActiveTab("integrations");
      return null;
    }
    if (tgEnabled && !tgId) {
      toast.error("Укажите Chat ID группы Telegram или выключите уведомления в Telegram.");
      setActiveTab("integrations");
      return null;
    }

    const emailRecipients = resolveVoiceEmailRecipients(effectiveConfig.email_recipients, draft.notify_email_address);
    const emailParsed = parseEmailRecipients(emailRecipients);
    if (draft.notify_email_enabled) {
      if (emailParsed.invalid.length > 0) {
        toast.error(`Проверьте формат email: ${emailParsed.invalid.slice(0, 2).join(", ")}`);
        setActiveTab("integrations");
        return null;
      }
      if (emailParsed.valid.length === 0) {
        toast.error("Укажите хотя бы один корректный email для уведомлений о лидах.");
        setActiveTab("integrations");
        return null;
      }
    }

    if (effectiveConfig.sheets_enabled && !normalizeGoogleAppsScriptUrl(effectiveConfig.sheets_webhook_url)) {
      toast.error("Укажите корректный URL веб-приложения Google Apps Script (https://script.google.com/macros/s/.../exec).");
      setActiveTab("integrations");
      return null;
    }

    const { integrations: intFields } = draft;
    if (intFields.amo_domain.trim() && !isValidAmoDomainSyntax(intFields.amo_domain)) {
      toast.error("Домен amoCRM должен быть вида company.amocrm.ru или company.kommo.com.");
      setActiveTab("integrations");
      return null;
    }
    if (intFields.bitrix_webhook_url.trim() && !isValidBitrixWebhookSyntax(intFields.bitrix_webhook_url)) {
      toast.error("Входящий вебхук Битрикс24 должен быть вида https://company.bitrix24.ru/rest/1/код/.");
      setActiveTab("integrations");
      return null;
    }
    if (intFields.ym_counter_id.trim() && readYmCounterId(intFields.ym_counter_id) === null) {
      toast.error("ID счётчика Яндекс.Метрики должен содержать только цифры.");
      setActiveTab("integrations");
      return null;
    }
    if (intFields.ga4_measurement_id.trim() && readGa4MeasurementId(intFields.ga4_measurement_id) === null) {
      toast.error("Measurement ID GA4 должен быть вида G-XXXXXXXXXX.");
      setActiveTab("integrations");
      return null;
    }
    if (intFields.webhook_url.trim()) {
      const checkedWebhook = validateOutboundWebhookUrlSyntax(intFields.webhook_url);
      if (!checkedWebhook.ok) {
        toast.error(checkedWebhook.error);
        setActiveTab("integrations");
        return null;
      }
    }

    setSaving(true);
    try {
      const payload = {
        name: draft.name.trim(),
        is_active: draft.is_active,
        model: draft.model,
        temperature: draft.temperature,
        system_prompt: draft.system_prompt,
        telegram_chat_id: tgId || null,
        notify_email_enabled: draft.notify_email_enabled,
        notify_email_address: emailParsed.valid[0] ?? (draft.notify_email_address.trim().toLowerCase() || null),
        amo_domain: intFields.amo_domain.trim() || null,
        ...(intFields.amo_access_token.trim() ? { amo_access_token: intFields.amo_access_token.trim() } : {}),
        amo_pipeline_id: intFields.amo_pipeline_id.trim() || null,
        amo_handoff_status_id: intFields.amo_handoff_status_id.trim() || null,
        ...(intFields.pipedrive_api_token.trim()
          ? { pipedrive_api_token: intFields.pipedrive_api_token.trim() }
          : {}),
        pipedrive_pipeline_id: intFields.pipedrive_pipeline_id.trim() || null,
        pipedrive_handoff_stage_id: intFields.pipedrive_handoff_stage_id.trim() || null,
        ...(intFields.bitrix_webhook_url.trim()
          ? { bitrix_webhook_url: intFields.bitrix_webhook_url.trim() }
          : {}),
        bitrix_openline_id: intFields.bitrix_openline_id.trim() || null,
        bitrix_responsible_id: intFields.bitrix_responsible_id.trim() || null,
        bitrix_handoff_status_id: intFields.bitrix_handoff_status_id.trim() || null,
        ym_counter_id: intFields.ym_counter_id.trim() || null,
        ga4_measurement_id: intFields.ga4_measurement_id.trim().toUpperCase() || null,
        ga4_enabled: intFields.ga4_enabled,
        webhook_url: intFields.webhook_url.trim() || null,
        webhook_secret: intFields.webhook_secret.trim() || null,
        yclients_platform: intFields.yclients_platform,
        yclients_company_id: intFields.yclients_company_id.trim() || null,
        ...(intFields.yclients_partner_token.trim()
          ? { yclients_partner_token: intFields.yclients_partner_token.trim() }
          : {}),
        ...(intFields.yclients_user_token.trim()
          ? { yclients_user_token: intFields.yclients_user_token.trim() }
          : {}),
        dikidi_booking_url: intFields.dikidi_booking_url.trim() || null,
        stripe_currency: intFields.stripe_currency.trim() || "usd",
        ...(intFields.stripe_secret_key.trim() ? { stripe_secret_key: intFields.stripe_secret_key.trim() } : {}),
        ...(intFields.stripe_webhook_secret.trim()
          ? { stripe_webhook_secret: intFields.stripe_webhook_secret.trim() }
          : {}),
        yookassa_shop_id: intFields.yookassa_shop_id.trim() || null,
        ...(intFields.yookassa_secret_key.trim()
          ? { yookassa_secret_key: intFields.yookassa_secret_key.trim() }
          : {}),
        prodamus_shop_url: intFields.prodamus_shop_url.trim() || null,
        ...(intFields.prodamus_secret_key.trim()
          ? { prodamus_secret_key: intFields.prodamus_secret_key.trim() }
          : {}),
        payment_success_message: intFields.payment_success_message.trim() || null,
        payment_return_url: intFields.payment_return_url.trim() || null,
        config: {
          ...effectiveConfig,
          email_recipients: emailRecipients,
          notify_on_lead:
            effectiveConfig.notify_on_lead || tgEnabled || draft.notify_email_enabled || effectiveConfig.sheets_enabled,
        },
      };

      const url = persistedId ? `/api/voice/agents/${encodeURIComponent(persistedId)}` : "/api/voice/agents";
      const method = persistedId ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        credentials: "same-origin",
        headers: accountHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });

      const data = (await response.json().catch(() => null)) as { agent?: VoiceAgentRecord; error?: string } | null;
      if (!response.ok || !data?.agent) {
        toast.error(data?.error ?? "Не удалось сохранить голосового агента.");
        return null;
      }

      const savedDraft = draftFromRecord(data.agent);
      setPersistedId(data.agent.id);
      setDraft(savedDraft);
      setBaseline(savedDraft);
      setCrmStatus({
        amoConnected: data.agent.amo_connected === true,
        pipedriveConnected: data.agent.pipedrive_connected === true,
        bitrixConnected: data.agent.bitrix_connected === true,
        gcalConnected: data.agent.gcal_connected === true,
        yclientsConnected: data.agent.yclients_connected === true,
        stripeConnected: data.agent.stripe_connected === true,
        stripeWebhookConnected: data.agent.stripe_webhook_connected === true,
        yookassaConnected: data.agent.yookassa_connected === true,
        prodamusConnected: data.agent.prodamus_connected === true,
      });
      setCustomFillersText(savedDraft.config.thinking_fillers.custom_phrases.join(", "));
      setCustomBackchannelText(savedDraft.config.backchanneling.custom_phrases.join(", "));
      setCustomReengageText(savedDraft.config.silence_reengage.custom_phrases.join(", "));
      setDemoUsedSeconds(data.agent.demo_used_seconds ?? 0);
      void swrMutate("/api/agents");
      onSaved();
      if (showToast) toast.success(persistedId ? "Голосовой агент обновлён" : "Голосовой агент создан");
      return data.agent.id;
    } catch {
      toast.error("Ошибка сохранения голосового агента.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handlePreviewVoice(voice: VoicePreviewTarget, customText?: string) {
    if (playingId === voice.id) {
      stopPreviewAudio();
      return;
    }
    stopPreviewAudio();
    setPreviewingId(voice.id);

    const greeting = draft.config.greeting_text.trim();
    const usableGreeting = greeting && !/\[[^\]]+\]/.test(greeting) ? greeting : "";
    const textToSpeak =
      customText?.trim() ||
      previewPhrase.trim() ||
      usableGreeting ||
      "Привет! Подскажите, пожалуйста, чем могу помочь — давайте посмотрим варианты.";

    try {
      const response = await fetch("/api/voice/voices/preview", {
        method: "POST",
        credentials: "same-origin",
        headers: accountHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          provider: voice.provider,
          voiceId: voice.id,
          text: textToSpeak.slice(0, 300),
          ttsModel: draft.config.tts_model,
          speechRate: draft.config.speech_rate,
          stability: draft.config.voice_stability,
          similarity: draft.config.voice_similarity,
          style: draft.config.voice_style,
        }),
      });

      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as { error?: string } | null;
        toast.error(err?.error ?? "Не удалось прослушать голос.");
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      previewUrlRef.current = url;
      previewAudioRef.current = audio;
      setPlayingId(voice.id);
      audio.onended = () => stopPreviewAudio();
      audio.onerror = () => stopPreviewAudio();
      await audio.play().catch(() => stopPreviewAudio());
    } catch {
      toast.error("Не удалось прослушать голос.");
    } finally {
      setPreviewingId(null);
    }
  }

  async function handleGenerateFromSite() {
    const trimmed = siteUrl.trim();
    if (!/^https?:\/\/.+\..+/i.test(trimmed) && !/^[^\s]+\.[^\s]+$/.test(trimmed)) {
      toast.error("Введите корректный адрес сайта.");
      return;
    }
    setParsingSite(true);
    try {
      const selectedVoice = voices.find((v) => v.id === draft.config.voice_id);
      const voiceGender = selectedVoice?.gender ?? resolveKnownVoiceGender(draft.config.voice_id);
      const response = await fetch("/api/agents/parse-website", {
        method: "POST",
        credentials: "same-origin",
        headers: accountHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          url: trimmed,
          agentType: "voice",
          voiceId: draft.config.voice_id,
          voiceGender,
          agentName: draft.name.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        prompt?: string;
        greeting?: string;
        error?: string;
      } | null;
      const generated = data?.prompt?.trim() ?? "";
      const generatedGreeting = data?.greeting?.trim() ?? "";
      if (!response.ok || !generated) {
        toast.error(data?.error ?? "Не удалось разобрать сайт.");
        return;
      }
      setDraft((current) => {
        const currentPrompt = current.system_prompt.trim();
        const isUntouchedPrompt =
          !currentPrompt ||
          currentPrompt === DEFAULT_VOICE_SYSTEM_PROMPT.trim() ||
          VOICE_AGENT_TEMPLATES.some((tpl) => tpl.systemPrompt.trim() === currentPrompt);

        const currentGreeting = current.config.greeting_text.trim();
        const isUntouchedGreeting =
          !currentGreeting ||
          currentGreeting === DEFAULT_VOICE_CONFIG.greeting_text.trim() ||
          VOICE_AGENT_TEMPLATES.some((tpl) => tpl.greeting.trim() === currentGreeting) ||
          currentGreeting.includes("[");

        return {
          ...current,
          system_prompt: isUntouchedPrompt ? generated : `${currentPrompt}\n\n${generated}`,
          ...(generatedGreeting && isUntouchedGreeting
            ? {
                config: {
                  ...current.config,
                  greeting_text: generatedGreeting,
                },
              }
            : {}),
        };
      });
      toast.success("Голосовая инструкция сгенерирована по сайту");
    } catch {
      toast.error("Не удалось разобрать сайт.");
    } finally {
      setParsingSite(false);
    }
  }

  function applyVoiceTemplate(template: VoiceAgentTemplate, scope: "prompt_only" | "full") {
    if (scope === "prompt_only") {
      setDraft((current) => ({
        ...current,
        system_prompt: template.systemPrompt,
        config: {
          ...current.config,
          greeting_text: template.greeting,
        },
      }));
      setTemplatePickerOpen(false);
      toast.success(`Применена инструкция шаблона «${template.title}»`);
      return;
    }

    setDraft((current) => {
      const nextDemo = template.demoPreset
        ? {
            ...current.config.demo,
            enabled: template.demoPreset.enabled,
            slug: current.config.demo.slug.trim()
              ? current.config.demo.slug
              : template.demoPreset.enabled
                ? generateRandomDemoSlug(9)
                : "",
            expiresAt:
              template.demoPreset.enabled && isDemoLinkExpired(current.config.demo.expiresAt)
                ? null
                : current.config.demo.expiresAt,
            brandName: current.config.demo.brandName.trim() || template.demoPreset.brandName || template.agentName,
            maxTotalMinutes: template.demoPreset.maxTotalMinutes ?? current.config.demo.maxTotalMinutes,
            maxSessionMinutes: template.demoPreset.maxSessionMinutes ?? current.config.demo.maxSessionMinutes,
            suggestedQuestions: [...template.suggestedQuestions],
          }
        : {
            ...current.config.demo,
            suggestedQuestions: [...template.suggestedQuestions],
          };

      return {
        ...current,
        model: template.model,
        system_prompt: template.systemPrompt,
        config: {
          ...current.config,
          language: "auto",
          multilingual: true,
          greeting_text: template.greeting,
          voice_provider: template.voicePreset.voice_provider,
          voice_id: template.voicePreset.voice_id,
          voice_name: template.voicePreset.voice_name,
          tts_model: template.voicePreset.tts_model,
          speech_rate: template.voicePreset.speech_rate,
          voice_stability: template.voicePreset.voice_stability,
          voice_similarity: template.voicePreset.voice_similarity,
          voice_style: template.voicePreset.voice_style,
          allow_interruptions: template.behaviorPreset.allow_interruptions,
          silence_timeout_ms: template.behaviorPreset.silence_timeout_ms,
          idle_timeout_sec: template.behaviorPreset.idle_timeout_sec,
          thinking_fillers: template.behaviorPreset.thinking_fillers,
          backchanneling: template.behaviorPreset.backchanneling,
          widget_chips: [...template.suggestedQuestions],
          demo: nextDemo,
        },
      };
    });
    setCustomFillersText(template.behaviorPreset.thinking_fillers.custom_phrases.join(", "));
    setCustomBackchannelText(template.behaviorPreset.backchanneling.custom_phrases.join(", "));
    setTemplatePickerOpen(false);
    toast.success(
      template.demoPreset?.enabled
        ? `Применён пресет «${template.title}» — публичная демо-ссылка включена, сохраните агента`
        : `Применён полный пресет «${template.title}»`,
    );
  }

  return (
    <div className="fixed inset-0 z-[60]">
      <DialogContent aria-labelledby="voice-agent-dialog-title" className="flex flex-col overflow-hidden">
        <form
          className="flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (saving) return;
            if (!dirty && persistedId) return;
            void saveVoiceAgent(true);
          }}
        >
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-black px-6 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-strike/40 bg-strike/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-strike">
                  <Mic className="size-3" />
                  Голосовой агент
                </span>
              </div>
              <h2 id="voice-agent-dialog-title" className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-2xl font-semibold text-white">
                  {persistedId ? "Правка голосового агента" : "Новый голосовой агент"}
                </span>
                {draft.name.trim() ? (
                  <span className="max-w-full truncate rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-sm font-medium text-zinc-100">
                    {draft.name.trim()}
                  </span>
                ) : null}
              </h2>
            </div>

            <div className="flex flex-wrap gap-2">
              {persistedId ? (
                <Button
                  type="button"
                  variant="dark"
                  disabled={saving}
                  onClick={() => {
                    if (dirty) {
                      void saveVoiceAgent(true).then((id) => {
                        if (id) setTestOpen(true);
                      });
                      return;
                    }
                    setTestOpen(true);
                  }}
                >
                  <Play className="size-4" strokeWidth={2} />
                  Тестировать
                </Button>
              ) : null}
              <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                Закрыть
              </Button>
              <Button
                type="submit"
                disabled={saving || (Boolean(persistedId) && !dirty)}
                className="disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Сохранение
                  </>
                ) : persistedId ? (
                  "Сохранить"
                ) : (
                  "Создать агента"
                )}
              </Button>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-6xl min-w-0 p-4 sm:p-6">
              {loadError ? (
                <div className="rounded-2xl border border-red-900/60 bg-red-950/40 p-5 text-sm text-red-200">
                  {loadError}
                </div>
              ) : loading ? (
                <div className="grid gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
                  <div className="h-10 animate-pulse rounded-xl bg-zinc-800" />
                  <div className="h-10 animate-pulse rounded-xl bg-zinc-800" />
                  <div className="h-44 animate-pulse rounded-xl bg-zinc-800" />
                </div>
              ) : (
                <Tabs
              value={normalizeVoiceTab(activeTab)}
              onValueChange={(nextTab) => {
                const resolved = normalizeVoiceTab(nextTab);
                if (resolved !== "speech") stopAmbiencePreview();
                setActiveTab(resolved);
              }}
              className="min-w-0 gap-0"
            >
                  <TabsList variant="underline" className="mb-6">
                    {VOICE_TABS.map(({ value, label, Icon }) => (
                      <TabsTrigger key={value} value={value} variant="underline">
                        <Icon
                          className="size-4 shrink-0 text-gray-400 transition-colors group-hover:text-gray-600 group-data-[state=active]:text-strike"
                          strokeWidth={1.85}
                          aria-hidden="true"
                        />
                        <span>{label}</span>
                      </TabsTrigger>
                    ))}
                  </TabsList>

                  {/* 1. ОСНОВНЫЕ */}
                  <TabsContent value="main" className="grid gap-4">
                    <section className={tabCardClass}>
                      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-4">
                        <div>
                          <p className="text-sm font-semibold text-white">Агент активен</p>
                          <p className="text-xs text-zinc-400">
                            При отключении голосовой виджет на сайте перестанет принимать новые звонки.
                          </p>
                        </div>
                        <Switch
                          checked={draft.is_active}
                          onCheckedChange={(is_active) => patchDraft({ is_active })}
                          aria-label="Активность голосового агента"
                        />
                      </div>

                      <label className="grid gap-2">
                        <span className={labelClass}>Имя агента</span>
                        <input
                          className={fieldClass}
                          value={draft.name}
                          required
                          maxLength={120}
                          placeholder="Голосовой консультант"
                          onChange={(event) => patchDraft({ name: event.target.value })}
                        />
                      </label>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="grid min-w-0 gap-2">
                          <span className={labelClass}>Основной язык</span>
                          <SelectField
                            value={draft.config.language}
                            options={VOICE_LANGUAGES.map((lang) => ({ value: lang.value, label: lang.label }))}
                            onChange={(language) => patchConfig({ language })}
                          />
                        </label>

                        <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-black px-4 py-3">
                          <div>
                            <p className="text-sm font-medium text-white">Мультиязычность</p>
                            <p className="text-xs text-zinc-500">Отвечать на языке собеседника</p>
                          </div>
                          <Switch
                            checked={draft.config.multilingual}
                            onCheckedChange={(multilingual) => patchConfig({ multilingual })}
                            aria-label="Мультиязычность"
                          />
                        </div>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="grid min-w-0 gap-2">
                          <span className={labelClass}>Модель LLM</span>
                          <SelectField
                            value={draft.model}
                            options={AGENT_MODELS.map((model) => ({
                              value: model.value,
                              label: `${model.value} (${model.label})`,
                            }))}
                            onChange={(value) => patchDraft({ model: value as AgentModel })}
                          />
                        </label>

                        <label className="grid min-w-0 gap-2">
                          <span className={labelClass}>Голосовой движок</span>
                          <SelectField
                            value={draft.config.voice_engine}
                            options={VOICE_ENGINES.map((engine) => ({
                              value: engine.value,
                              label: engine.label,
                            }))}
                            onChange={(value) => {
                              const nextEngine = value === "openai_realtime" ? "openai_realtime" : "cascade_elevenlabs";
                              patchConfig({
                                voice_engine: nextEngine,
                                voice_provider: nextEngine === "openai_realtime" ? "openai" : "elevenlabs",
                                voice_id:
                                  nextEngine === "openai_realtime" ? "alloy" : DEFAULT_VOICE_CONFIG.voice_id,
                                voice_name:
                                  nextEngine === "openai_realtime" ? "Alloy" : DEFAULT_VOICE_CONFIG.voice_name,
                              });
                            }}
                          />
                        </label>
                      </div>

                      {draft.config.voice_engine === "openai_realtime" ? (
                        <p className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
                          Режим OpenAI Realtime (WebRTC) запланирован к подключению отдельно; базово для виджета используется каскад Whisper + LLM + ElevenLabs.
                        </p>
                      ) : null}

                      <div className="grid gap-2">
                        <span className={labelClass}>Креативность ответов (Temperature)</span>
                        <div className="grid gap-2 sm:grid-cols-3">
                          {TEMPERATURE_MODES.map((mode) => {
                            const active = Math.abs(draft.temperature - mode.value) < 0.2;
                            return (
                              <button
                                key={mode.value}
                                type="button"
                                onClick={() => patchDraft({ temperature: mode.value })}
                                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                                  active
                                    ? "border-rose-500 bg-rose-50 text-rose-950"
                                    : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700"
                                }`}
                              >
                                <span
                                  className={
                                    active
                                      ? "block text-sm font-semibold text-neutral-900"
                                      : "block text-sm font-medium text-white"
                                  }
                                >
                                  {mode.label}
                                </span>
                                <span
                                  className={
                                    active
                                      ? "mt-0.5 block text-xs text-neutral-600"
                                      : "mt-0.5 block text-xs text-zinc-400"
                                  }
                                >
                                  {mode.hint}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </section>

                    {/* Лимиты длительности */}
                    <section className={tabCardClass}>
                      <div className="flex items-start gap-3 border-b border-zinc-800 pb-4">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
                          <Clock className="size-4" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-base font-semibold text-white">Лимиты длительности</h3>
                          <p className="mt-0.5 text-xs text-zinc-400">
                            Защита от чрезмерно длинных диалогов и превышения суточного бюджета минут.
                          </p>
                        </div>
                      </div>

                      <div className="grid gap-4">
                        <div className="grid gap-2">
                          <span className={labelClass}>Максимальная длительность одной сессии</span>
                          <div className="flex flex-wrap gap-2">
                            {DURATION_PRESETS.map((preset) => {
                              const active = draft.config.max_session_seconds === preset.seconds;
                              return (
                                <button
                                  key={preset.seconds}
                                  type="button"
                                  onClick={() => patchConfig({ max_session_seconds: preset.seconds })}
                                  className={`cursor-pointer rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                                    active
                                      ? "border-rose-500 bg-rose-50 text-neutral-900"
                                      : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                                  }`}
                                >
                                  <span>{preset.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2">
                          <label className="grid gap-2">
                            <span className={labelClass}>Точное значение (30–1800 сек)</span>
                            <input
                              type="number"
                              min={30}
                              max={1800}
                              step={15}
                              value={draft.config.max_session_seconds}
                              onChange={(event) =>
                                patchConfig({
                                  max_session_seconds: Math.min(
                                    1800,
                                    Math.max(30, Math.round(Number(event.target.value) || 300)),
                                  ),
                                })
                              }
                              className={fieldClass}
                            />
                          </label>

                          <label className="grid gap-2">
                            <span className={labelClass}>Дневной лимит минут (UTC)</span>
                            <input
                              type="number"
                              min={0}
                              max={100000}
                              step={5}
                              value={draft.config.daily_minutes_limit}
                              onChange={(event) =>
                                patchConfig({
                                  daily_minutes_limit: Math.min(
                                    100000,
                                    Math.max(0, Math.round(Number(event.target.value) || 0)),
                                  ),
                                })
                              }
                              className={fieldClass}
                            />
                            <span className="text-xs text-zinc-500">
                              Укажите 0, чтобы отключить суточный лимит.
                            </span>
                          </label>
                        </div>
                      </div>
                    </section>
                  </TabsContent>

                  {/* 2. ГОЛОС И РЕЧЬ */}
                  <TabsContent value="speech" className="grid gap-4">
                    <section className={tabCardClass}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="text-base font-semibold text-white">Голос агента</h3>
                          <p className="text-xs text-zinc-400">
                            Провайдер: {draft.config.voice_provider === "elevenlabs" ? "ElevenLabs" : "OpenAI"}
                            {providerVoices.length > 0 ? ` · Доступно в каталоге: ${providerVoices.length}` : ""}
                            {!elevenlabsConfigured && draft.config.voice_provider === "elevenlabs"
                              ? " · ELEVENLABS_API_KEY не задан в env (прослушивание недоступно)"
                              : ""}
                          </p>
                        </div>
                      </div>

                      {voicesLoading ? (
                        <div className="h-24 animate-pulse rounded-xl bg-zinc-800" />
                      ) : (
                        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-rose-500/40 bg-rose-50/70 p-4 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#D10A38] text-[#ffffff]">
                                <Volume2 className="size-4" />
                              </span>
                              <span className="truncate text-base font-semibold text-neutral-950">
                                {selectedVoice.name}
                              </span>
                              {selectedVoice.source === "custom" ? (
                                <span className="rounded-full border border-neutral-300 bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-neutral-700">
                                  Свой Voice ID
                                </span>
                              ) : selectedVoice.source === "account" ? (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                                  Аккаунт ElevenLabs
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-neutral-700">
                              <span className="rounded-md bg-[#ffffff]/80 px-2 py-0.5 font-medium text-neutral-800">
                                {selectedVoice.gender === "female"
                                  ? "Женский"
                                  : selectedVoice.gender === "male"
                                    ? "Мужской"
                                    : "Нейтральный"}
                              </span>
                              {selectedVoice.style ? (
                                <span className="rounded-md bg-[#ffffff]/80 px-2 py-0.5 font-medium text-neutral-800">
                                  {VOICE_STYLE_LABELS[selectedVoice.style]}
                                </span>
                              ) : null}
                              {selectedVoice.language ? (
                                <span className="rounded-md bg-[#ffffff]/80 px-2 py-0.5 font-medium text-neutral-700">
                                  {selectedVoice.language}
                                </span>
                              ) : null}
                              <span>{selectedVoice.accent}</span>
                              <span className="font-mono text-[11px] text-neutral-500">ID: {selectedVoice.id}</span>
                            </div>

                            {selectedVoice.description ? (
                              <p className="mt-1.5 line-clamp-2 text-xs text-neutral-600">
                                {selectedVoice.description}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handlePreviewVoice(selectedVoice)}
                              disabled={previewingId === selectedVoice.id}
                              aria-label={`Прослушать голос ${selectedVoice.name}`}
                              className="inline-flex h-10 items-center gap-2 rounded-xl border border-rose-200 bg-[#ffffff] px-3.5 text-xs font-semibold text-[#D10A38] transition-colors hover:bg-rose-50 disabled:opacity-50"
                            >
                              {previewingId === selectedVoice.id ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : playingId === selectedVoice.id ? (
                                <Square className="size-3.5 fill-current" />
                              ) : (
                                <Play className="size-3.5 fill-current" />
                              )}
                              {playingId === selectedVoice.id ? "Стоп" : "Прослушать"}
                            </button>

                            <Button
                              type="button"
                              onClick={() => setVoicePickerOpen(true)}
                              className="h-10 gap-2 rounded-xl px-4 text-xs"
                            >
                              <SlidersHorizontal className="size-3.5" />
                              Сменить голос
                            </Button>
                          </div>
                        </div>
                      )}

                      <div className="grid gap-2">
                        <span className={labelClass}>Тестовая фраза для прослушивания</span>
                        <input
                          className={fieldClass}
                          value={previewPhrase}
                          maxLength={300}
                          placeholder={draft.config.greeting_text || "Здравствуйте! Чем могу помочь?"}
                          onChange={(event) => setPreviewPhrase(event.target.value)}
                        />
                      </div>

                      {draft.config.voice_provider === "elevenlabs" ? (
                        <div className="grid gap-2">
                          <span className={labelClass}>Модель синтезатора ElevenLabs</span>
                          <SelectField
                            value={draft.config.tts_model}
                            options={ttsModelOptions.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(tts_model) => patchConfig({ tts_model })}
                          />
                          {selectedTtsModelInfo ? (
                            <p className="text-xs text-zinc-400">{selectedTtsModelInfo.hint}</p>
                          ) : null}
                          {legacyTtsModel ? (
                            <p className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
                              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
                              <span>
                                Этот агент использует устаревшую модель Eleven Turbo v2.5. Рекомендуем переключиться на Eleven v4 Turbo или Eleven v3 Conversational.
                              </span>
                            </p>
                          ) : null}
                        </div>
                      ) : null}

                      <label className="grid gap-2">
                        <span className={labelClass}>Приветственная фраза при старте разговора</span>
                        <textarea
                          className={`${fieldClass} min-h-20 resize-y`}
                          value={draft.config.greeting_text}
                          maxLength={1000}
                          placeholder="Здравствуйте! Чем могу вам помочь?"
                          onChange={(event) => patchConfig({ greeting_text: event.target.value })}
                        />
                      </label>
                    </section>

                    <section className={tabCardClass}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h3 className="text-base font-semibold text-white">Параметры речи и синтезатора</h3>
                          {activeSpeechPreset === null ? (
                            <span className="rounded-full border border-zinc-700 bg-black px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">
                              Свой
                            </span>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          disabled={isDefaultSpeech}
                          onClick={() =>
                            patchConfig({
                              speech_rate: DEFAULT_VOICE_CONFIG.speech_rate,
                              voice_stability: DEFAULT_VOICE_CONFIG.voice_stability,
                              voice_similarity: DEFAULT_VOICE_CONFIG.voice_similarity,
                              voice_style: DEFAULT_VOICE_CONFIG.voice_style,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white disabled:cursor-default disabled:opacity-45"
                        >
                          <RotateCcw className="size-3.5" />
                          Сбросить
                        </button>
                      </div>

                      <div className="grid gap-2">
                        <span className={labelClass}>Стиль речи</span>
                        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                          {VOICE_SPEECH_PRESETS.map((preset) => {
                            const active = activeSpeechPreset === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() =>
                                  patchConfig({
                                    speech_rate: preset.speech_rate,
                                    voice_stability: preset.voice_stability,
                                    voice_similarity: preset.voice_similarity,
                                    voice_style: preset.voice_style,
                                  })
                                }
                                className={`flex flex-col items-start rounded-xl border px-3.5 py-3 text-left transition-colors ${
                                  active
                                    ? "border-rose-500 bg-rose-50/90 text-neutral-950 shadow-xs"
                                    : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700"
                                }`}
                              >
                                <div className="flex w-full items-center justify-between gap-2">
                                  <span
                                    className={
                                      active
                                        ? "text-sm font-semibold text-neutral-950"
                                        : "text-sm font-medium text-white"
                                    }
                                  >
                                    {preset.label}
                                  </span>
                                  {active ? (
                                    <span className="size-2 shrink-0 rounded-full bg-[#D10A38]" aria-hidden />
                                  ) : null}
                                </div>
                                <span
                                  className={
                                    active
                                      ? "mt-1 text-[11px] leading-4 text-neutral-600"
                                      : "mt-1 text-[11px] leading-4 text-zinc-400"
                                  }
                                >
                                  {preset.description}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-xs text-zinc-400">
                          Стиль настраивает интонацию и темп озвучки. Манеру общения («на ты/вы», сленг и речевые обороты) задавайте во вкладке «Инструкции».
                        </p>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <RangeSetting
                          label="Скорость речи"
                          tooltip="Темп произношения агента. Оптимально для живых диалогов — 0.95×–1.08×: слишком высокая речь может «проглатывать» слова, слишком низкая затягивает разговор."
                          minLabel="Медленнее"
                          maxLabel="Быстрее"
                          value={draft.config.speech_rate}
                          min={0.7}
                          max={1.3}
                          step={0.01}
                          format={(v) => `${v.toFixed(2)}×`}
                          onChange={(speech_rate) => patchConfig({ speech_rate })}
                        />
                        <RangeSetting
                          label="Стабильность (Stability)"
                          tooltip="Насколько ровно и предсказуемо звучит голос. Выше — спокойнее и стабильнее от фразы к фразе; ниже — живее и эмоциональнее, но интонация может заметнее меняться."
                          minLabel="Живее"
                          maxLabel="Ровнее"
                          value={draft.config.voice_stability}
                          min={0}
                          max={1}
                          step={0.01}
                          format={(v) => `${Math.round(v * 100)}%`}
                          onChange={(voice_stability) => patchConfig({ voice_stability })}
                        />
                        <RangeSetting
                          label="Сходство тембра (Similarity)"
                          tooltip="Насколько точно синтез держится выбранного голоса. Рекомендуемый диапазон — 75–85%. Слишком высокие значения (95–100%) иногда усиливают шумы исходной записи."
                          minLabel="Свободнее"
                          maxLabel="Ближе к оригиналу"
                          value={draft.config.voice_similarity}
                          min={0}
                          max={1}
                          step={0.01}
                          format={(v) => `${Math.round(v * 100)}%`}
                          onChange={(voice_similarity) => patchConfig({ voice_similarity })}
                        />
                        <RangeSetting
                          label="Эмоциональность (Style)"
                          tooltip="Усиливает выразительность и стилистическую окраску речи. Для деловых и спокойных сценариев лучше держать 0–20%, для живых и продающих — 30–45%. Очень высокие значения могут замедлять ответ."
                          minLabel="Сдержанно"
                          maxLabel="Выразительно"
                          value={draft.config.voice_style}
                          min={0}
                          max={1}
                          step={0.01}
                          format={(v) => `${Math.round(v * 100)}%`}
                          onChange={(voice_style) => patchConfig({ voice_style })}
                        />
                      </div>
                    </section>

                    <section className={tabCardClass}>
                      <h3 className="text-base font-semibold text-white">Перебивание и таймаут тишины</h3>

                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-medium text-white">Разрешить перебивание агента</p>
                            <ParamTooltip
                              label="Разрешить перебивание агента"
                              text="При включённой опции собеседник может прервать длинную реплику агента голосом или кнопкой — как в живом разговоре. Выключайте, если агент зачитывает важные условия или клиенты часто звонят из шумных мест, где фоновые звуки ложно сбивают речь."
                            />
                          </div>
                          <p className="text-xs text-zinc-400">
                            Посетитель может остановить реплику агента и сразу задать следующий вопрос.
                          </p>
                        </div>
                        <Switch
                          checked={draft.config.allow_interruptions}
                          onCheckedChange={(allow_interruptions) => patchConfig({ allow_interruptions })}
                          aria-label="Разрешить перебивание"
                        />
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <RangeSetting
                          label="Пауза тишины до отправки речи"
                          tooltip="Сколько секунд тишины агент ждёт после слов собеседника, прежде чем решить, что фраза закончена, и начать отвечать. Меньше (0.5–0.7 сек) — живой бодрый диалог без пауз; больше (1.0–1.8 сек) — для очень неторопливой речи. Оптимально: 0.6–0.9 сек."
                          minLabel="Отвечает быстрее"
                          maxLabel="Ждёт дольше"
                          value={draft.config.silence_timeout_ms}
                          min={500}
                          max={5000}
                          step={100}
                          format={(v) => `${(v / 1000).toFixed(1)} сек`}
                          onChange={(silence_timeout_ms) => patchConfig({ silence_timeout_ms })}
                        />
                        <RangeSetting
                          label="Таймаут ожидания ответа (тишина)"
                          tooltip="Через сколько секунд полной тишины со стороны собеседника агент автоматически выключит микрофон и завершит голосовую сессию, чтобы не расходовать минуты впустую. Рекомендуемый диапазон: 20–45 сек."
                          minLabel="Завершает быстрее"
                          maxLabel="Ждёт дольше"
                          value={draft.config.idle_timeout_sec}
                          min={10}
                          max={180}
                          step={5}
                          format={(v) => `${v} сек`}
                          onChange={(idle_timeout_sec) => patchConfig({ idle_timeout_sec })}
                        />
                      </div>

                      <div className="grid gap-4 border-t border-zinc-800 pt-5">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-medium text-white">Заполнять паузы раздумья</p>
                              <ParamTooltip
                                label="Заполнять паузы раздумья"
                                text="Если подготовка ответа после реплики клиента занимает больше 1.5–2.4 сек, агент мягко и коротко подтвердит, что принял вопрос («Угу.», «Так.», «Поняла.»/«Понял.»), заполняя задержку и плавно переходя к основному ответу. На быстрые ответы не влияет."
                              />
                            </div>
                            <p className="text-xs text-zinc-400">
                              Короткий живой отклик сразу после речи клиента, если ответ готовится дольше 1.5–2.4 сек.
                            </p>
                          </div>
                          <Switch
                            checked={draft.config.thinking_fillers.enabled}
                            onCheckedChange={(enabled) => patchFillers({ enabled })}
                            aria-label="Заполнять паузы раздумья"
                          />
                        </div>

                        {draft.config.thinking_fillers.enabled ? (
                          <div className="grid gap-4 rounded-xl border border-zinc-800 bg-black p-4">
                            <div className="grid gap-2">
                              <span className={labelClass}>Задержка срабатывания</span>
                              <div className="grid gap-2 sm:grid-cols-2">
                                {VOICE_THINKING_FILLER_MODES.map((item) => {
                                  const active = draft.config.thinking_fillers.mode === item.value;
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      onClick={() => patchFillers({ mode: item.value })}
                                      className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                                        active
                                          ? "border-rose-500 bg-rose-50/90 text-neutral-950 shadow-xs"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700"
                                      }`}
                                    >
                                      <span
                                        className={
                                          active
                                            ? "text-xs font-semibold text-neutral-950"
                                            : "text-xs font-medium text-white"
                                        }
                                      >
                                        {item.label}
                                      </span>
                                      <span
                                        className={
                                          active
                                            ? "text-[11px] font-semibold text-[#D10A38]"
                                            : "text-[11px] text-zinc-400"
                                        }
                                      >
                                        {item.hint}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="grid gap-2">
                              <span className={labelClass}>Стиль фраз</span>
                              <div className="flex flex-wrap gap-1.5">
                                {VOICE_THINKING_FILLER_STYLES.map((item) => {
                                  const active = draft.config.thinking_fillers.style === item.value;
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      onClick={() => patchFillers({ style: item.value })}
                                      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                                        active
                                          ? "border-[#cf0234] bg-[#cf0234] text-[#ffffff]"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
                                      }`}
                                    >
                                      {item.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="text-[11px] text-zinc-400">
                                Примеры фраз:{" "}
                                {resolveThinkingFillerPhrases({
                                  fillers: draft.config.thinking_fillers,
                                  speechPreset: activeSpeechPreset,
                                  language: draft.config.language,
                                  voiceId: draft.config.voice_id,
                                }).join(" · ")}
                              </p>
                            </div>

                            <label className="grid gap-1.5">
                              <span className={labelClass}>Свои фразы (через запятую, необязательно)</span>
                              <input
                                type="text"
                                value={customFillersText}
                                maxLength={400}
                                placeholder="Например: Угу., Так., Понимаю., Секунду."
                                onChange={(event) => {
                                  const raw = event.target.value;
                                  setCustomFillersText(raw);
                                  patchFillers({ custom_phrases: parseCustomFillerPhrases(raw) });
                                }}
                                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs text-white outline-none transition-colors placeholder:text-zinc-500 hover:border-zinc-700 focus:border-white"
                              />
                            </label>
                          </div>
                        ) : null}
                      </div>

                      <div className="grid gap-4 border-t border-zinc-800 pt-5">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-medium text-white">Поддакивать во время речи</p>
                              <ParamTooltip
                                label="Поддакивать во время речи"
                                text="Во время длинного монолога клиента (от 3.8–9.5+ сек) агент тихо и естественно подаёт отклик по смыслу завершённой мысли и мгновенно затухает, если собеседник продолжает говорить."
                              />
                            </div>
                            <p className="text-xs text-zinc-400">
                              Тихие естественные отклики на длинных монологах (3.8–9.5+ сек) с мгновенным гашением при продолжении речи.
                            </p>
                          </div>
                          <Switch
                            checked={draft.config.backchanneling.enabled}
                            onCheckedChange={(enabled) => patchBackchanneling({ enabled })}
                            aria-label="Поддакивать во время речи"
                          />
                        </div>

                        {draft.config.backchanneling.enabled ? (
                          <div className="grid gap-4 rounded-xl border border-zinc-800 bg-black p-4">
                            <div className="grid gap-2">
                              <span className={labelClass}>Частота</span>
                              <div className="grid gap-2 sm:grid-cols-3">
                                {VOICE_BACKCHANNEL_FREQUENCIES.map((item) => {
                                  const active = draft.config.backchanneling.frequency === item.value;
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      onClick={() => patchBackchanneling({ frequency: item.value })}
                                      className={`flex flex-col items-start justify-between gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                                        active
                                          ? "border-rose-500 bg-rose-50/90 text-neutral-950 shadow-xs"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700"
                                      }`}
                                    >
                                      <span
                                        className={
                                          active
                                            ? "text-xs font-semibold text-neutral-950"
                                            : "text-xs font-medium text-white"
                                        }
                                      >
                                        {item.label}
                                      </span>
                                      <span
                                        className={
                                          active
                                            ? "text-[11px] font-semibold text-[#D10A38]"
                                            : "text-[11px] text-zinc-400"
                                        }
                                      >
                                        {item.hint}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="grid gap-2">
                              <span className={labelClass}>Стиль фраз</span>
                              <div className="flex flex-wrap gap-1.5">
                                {VOICE_BACKCHANNEL_STYLES.map((item) => {
                                  const active = draft.config.backchanneling.style === item.value;
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      onClick={() => patchBackchanneling({ style: item.value })}
                                      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                                        active
                                          ? "border-[#cf0234] bg-[#cf0234] text-[#ffffff]"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
                                      }`}
                                    >
                                      {item.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="text-[11px] text-zinc-400">
                                Примеры фраз:{" "}
                                {resolveBackchannelPhrases({
                                  backchanneling: draft.config.backchanneling,
                                  speechPreset: activeSpeechPreset,
                                  language: draft.config.language,
                                  voiceId: draft.config.voice_id,
                                }).join(" · ")}
                              </p>
                            </div>

                            <label className="grid gap-1.5">
                              <span className={labelClass}>Свои фразы (через запятую, необязательно)</span>
                              <input
                                type="text"
                                value={customBackchannelText}
                                maxLength={400}
                                placeholder="Например: Угу., Ага., Понимаю., Да."
                                onChange={(event) => {
                                  const raw = event.target.value;
                                  setCustomBackchannelText(raw);
                                  patchBackchanneling({ custom_phrases: parseCustomFillerPhrases(raw) });
                                }}
                                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs text-white outline-none transition-colors placeholder:text-zinc-500 hover:border-zinc-700 focus:border-white"
                              />
                            </label>
                          </div>
                        ) : null}
                      </div>

                      <div className="grid gap-4 border-t border-zinc-800 pt-5">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-medium text-white">Напоминать о себе при тишине</p>
                              <ParamTooltip
                                label="Напоминать о себе при тишине"
                                text="Если собеседник молчит дольше заданной паузы, агент мягко уточнит, на связи ли он («Вы тут?», «Я всё ещё жду ваш ответ»). Работает до срабатывания финального таймаута завершения разговора."
                              />
                            </div>
                            <p className="text-xs text-zinc-400">
                              Мягкая проверка связи при затянувшейся паузе клиента до обрыва звонка по общему таймауту.
                            </p>
                          </div>
                          <Switch
                            checked={draft.config.silence_reengage.enabled}
                            onCheckedChange={(enabled) => patchSilenceReengage({ enabled })}
                            aria-label="Напоминать о себе при тишине"
                          />
                        </div>

                        {draft.config.silence_reengage.enabled ? (
                          <div className="grid gap-4 rounded-xl border border-zinc-800 bg-black p-4">
                            <RangeSetting
                              label="Пауза тишины до напоминания"
                              minLabel="Переспрашивает раньше"
                              maxLabel="Ждёт дольше"
                              value={draft.config.silence_reengage.delay_sec}
                              min={4}
                              max={20}
                              step={1}
                              format={(v) => `${v} сек`}
                              onChange={(delay_sec) => patchSilenceReengage({ delay_sec })}
                            />

                            {draft.config.silence_reengage.delay_sec >= draft.config.idle_timeout_sec ? (
                              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-5 text-amber-950">
                                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" strokeWidth={2} />
                                <p className="text-neutral-800">
                                  Пауза до напоминания ({draft.config.silence_reengage.delay_sec} сек) не должна превышать
                                  общий таймаут ожидания ({draft.config.idle_timeout_sec} сек) — уменьшите её или увеличьте таймаут завершения, иначе звонок закроется раньше.
                                </p>
                              </div>
                            ) : null}

                            <div className="grid gap-2">
                              <span className={labelClass}>Максимум напоминаний подряд</span>
                              <div className="grid grid-cols-3 gap-2">
                                {VOICE_SILENCE_REENGAGE_ATTEMPTS.map((count) => {
                                  const active = draft.config.silence_reengage.max_attempts === count;
                                  return (
                                    <button
                                      key={count}
                                      type="button"
                                      onClick={() => patchSilenceReengage({ max_attempts: count })}
                                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                                        active
                                          ? "border-rose-500 bg-rose-50/90 text-[#D10A38] shadow-xs"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
                                      }`}
                                    >
                                      {count}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="grid gap-2">
                              <span className={labelClass}>Как формировать фразу</span>
                              <div className="grid gap-2 sm:grid-cols-2">
                                {VOICE_SILENCE_REENGAGE_MODES.map((item) => {
                                  const active = draft.config.silence_reengage.mode === item.value;
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      onClick={() => patchSilenceReengage({ mode: item.value })}
                                      className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                                        active
                                          ? "border-rose-500 bg-rose-50/90 text-neutral-950 shadow-xs"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700"
                                      }`}
                                    >
                                      <span
                                        className={
                                          active
                                            ? "text-xs font-semibold text-[#D10A38]"
                                            : "text-xs font-medium text-white"
                                        }
                                      >
                                        {item.label}
                                      </span>
                                      <span
                                        className={
                                          active
                                            ? "mt-1 text-[11px] leading-4 text-neutral-700"
                                            : "mt-1 text-[11px] leading-4 text-zinc-400"
                                        }
                                      >
                                        {item.description}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {draft.config.silence_reengage.mode === "phrases" ? (
                              <div className="grid gap-3 border-t border-zinc-800 pt-3">
                                <div className="grid gap-2">
                                  <span className={labelClass}>Стиль фраз</span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {VOICE_SILENCE_REENGAGE_STYLES.map((item) => {
                                      const active = draft.config.silence_reengage.style === item.value;
                                      return (
                                        <button
                                          key={item.value}
                                          type="button"
                                          onClick={() => patchSilenceReengage({ style: item.value })}
                                          className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                                            active
                                              ? "border-[#cf0234] bg-[#cf0234] text-[#ffffff]"
                                              : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
                                          }`}
                                        >
                                          {item.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                  <p className="text-[11px] text-zinc-400">
                                    Примеры фраз:{" "}
                                    {resolveSilenceReengagePhrases({
                                      reengage: draft.config.silence_reengage,
                                      speechPreset: activeSpeechPreset,
                                      language: draft.config.language,
                                    }).join(" · ")}
                                  </p>
                                </div>

                                <label className="grid gap-1.5">
                                  <span className={labelClass}>Свои фразы (через запятую, необязательно)</span>
                                  <input
                                    type="text"
                                    value={customReengageText}
                                    maxLength={500}
                                    placeholder="Например: {name}, вы тут?, Алло, вы на связи?"
                                    onChange={(event) => {
                                      const raw = event.target.value;
                                      setCustomReengageText(raw);
                                      patchSilenceReengage({ custom_phrases: parseCustomFillerPhrases(raw) });
                                    }}
                                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs text-white outline-none transition-colors placeholder:text-zinc-500 hover:border-zinc-700 focus:border-white"
                                  />
                                  <span className="text-[11px] text-zinc-400">
                                    Можно использовать <code className="text-zinc-200">{`{name}`}</code>, если имя клиента известно — например: <code className="text-zinc-200">{`{name}`}, вы тут?</code>
                                  </span>
                                </label>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {/* Слой присутствия: атмосфера помещения и событийные Foley-звуки */}
                      <div className="grid gap-4 border-t border-zinc-800 pt-5">
                        {(() => {
                          const effectiveStatus: AmbiencePreviewStatus =
                            activeTab === "speech" && draft.config.ambience_preset !== "none"
                              ? ambiencePreviewStatus
                              : "idle";
                          const buttonState = resolveAmbiencePreviewButtonState({
                            preset: draft.config.ambience_preset,
                            status: effectiveStatus,
                            volumePercent: draft.config.ambience_volume,
                          });
                          const ring = computeCircularProgressRing(ambiencePreviewProgress.ratio, 9);
                          return (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <p className="text-sm font-medium text-white">Атмосфера и звуки присутствия</p>
                                    <ParamTooltip
                                      label="Атмосфера и звуки присутствия"
                                      text="Деликатная акустика помещения и приглушённые звуки действий (печать при поиске ответа, заметки, регулярные клики и сигнал подключения) создают ощущение живого разговора без перегруза."
                                    />
                                  </div>
                                  <p className="text-xs text-zinc-400">
                                    Лёгкий фон линии и естественные микро-звуки действий без ущерба разборчивости речи.
                                  </p>
                                </div>
                                <div className="flex items-center gap-2.5">
                                  {effectiveStatus === "playing" ? (
                                    <div
                                      role="progressbar"
                                      aria-label="Прогресс прослушивания фона"
                                      aria-valuemin={0}
                                      aria-valuemax={100}
                                      aria-valuenow={ambiencePreviewProgress.percent}
                                      className="flex size-6 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-black/90 shadow-xs"
                                    >
                                      <svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden="true">
                                        <circle
                                          cx="12"
                                          cy="12"
                                          r="9"
                                          fill="none"
                                          strokeWidth="2.5"
                                          className="stroke-zinc-800"
                                        />
                                        <circle
                                          cx="12"
                                          cy="12"
                                          r="9"
                                          fill="none"
                                          strokeWidth="2.5"
                                          strokeLinecap="round"
                                          strokeDasharray={ring.circumference}
                                          strokeDashoffset={ring.dashOffset}
                                          className="-rotate-90 origin-center stroke-emerald-400"
                                        />
                                        <circle cx="12" cy="12" r="2.8" className="fill-emerald-400/90" />
                                      </svg>
                                    </div>
                                  ) : null}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={buttonState.disabled}
                                    title={buttonState.hint ?? undefined}
                                    onClick={toggleAmbiencePreview}
                                    className={
                                      effectiveStatus === "playing"
                                        ? "border-zinc-700 bg-zinc-900 text-white hover:border-zinc-600 hover:bg-zinc-800"
                                        : undefined
                                    }
                                  >
                                    {effectiveStatus === "loading" ? (
                                      <Loader2 className="size-3.5 animate-spin" />
                                    ) : effectiveStatus === "playing" ? (
                                      <Square className="size-3.5" />
                                    ) : (
                                      <Play className="size-3.5" />
                                    )}
                                    {buttonState.label}
                                  </Button>
                                </div>
                              </div>

                              {effectiveStatus === "error" && ambiencePreviewError ? (
                                <div className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                                  <AlertTriangle className="size-3.5 shrink-0 text-amber-400" />
                                  <span>{ambiencePreviewError}</span>
                                </div>
                              ) : null}
                            </>
                          );
                        })()}

                        <div className="grid gap-2">
                          <span className={labelClass}>Фон помещения</span>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {VOICE_AMBIENCE_OPTIONS.map((option) => {
                              const active = draft.config.ambience_preset === option.value;
                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  onClick={() => {
                                    patchConfig({ ambience_preset: option.value });
                                    if (option.value === "none") {
                                      stopAmbiencePreview();
                                    } else if (
                                      ambiencePreviewStatus === "playing" ||
                                      ambiencePreviewStatus === "loading"
                                    ) {
                                      void startAmbiencePreview(option.value, draft.config.ambience_volume);
                                    } else {
                                      setAmbiencePreviewError(null);
                                      if (ambiencePreviewStatus === "error") setAmbiencePreviewStatus("idle");
                                    }
                                  }}
                                  className={`flex flex-col items-start gap-0.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                                    active
                                      ? "border-rose-500 bg-rose-50/90 text-neutral-950 shadow-xs"
                                      : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                                  }`}
                                >
                                  <span
                                    className={
                                      active
                                        ? "text-xs font-semibold text-neutral-950"
                                        : "text-xs font-medium text-white"
                                    }
                                  >
                                    {option.label}
                                  </span>
                                  <span
                                    className={
                                      active ? "text-[11px] text-neutral-700" : "text-[11px] text-zinc-400"
                                    }
                                  >
                                    {option.description}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid gap-2 rounded-xl border border-zinc-800 bg-black px-4 py-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-zinc-300">Громкость фона</span>
                            <span className="font-mono text-zinc-400">{draft.config.ambience_volume}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            disabled={draft.config.ambience_preset === "none"}
                            value={draft.config.ambience_volume}
                            onChange={(event) =>
                              patchConfig({ ambience_volume: Math.min(100, Math.max(0, Number(event.target.value) || 0)) })
                            }
                            aria-label="Громкость фона"
                            className="w-full accent-[#cf0234] disabled:cursor-not-allowed disabled:opacity-40"
                          />
                          <span className="text-[11px] text-zinc-500">
                            Автоматически приглушается на ~28% во время речи агента и не провоцирует ложных перебиваний.
                          </span>
                        </div>

                        <div className="grid gap-2">
                          <span className={labelClass}>Событийные звуки присутствия (Foley)</span>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {(
                              [
                                {
                                  key: "foley_typing_thinking",
                                  title: "Клавиатура при поиске ответа",
                                  desc: "Деловой набор только в паузе ожидания после вопроса клиента; гаснет при старте речи агента",
                                  previewKind: "typing_thinking" as const,
                                },
                                {
                                  key: "foley_typing_notes",
                                  title: "Короткие заметки во время речи",
                                  desc: "Редкие тихие нажатия клавиш только пока говорит клиент (никогда не звучат поверх ответа)",
                                  previewKind: "typing_notes" as const,
                                },
                                {
                                  key: "foley_action_click",
                                  title: "Регулярные мягкие клики",
                                  desc: "Тихие клики с разными интервалами во время разговора — создают ощущение работы менеджера за компьютером",
                                  previewKind: "click" as const,
                                },
                                {
                                  key: "foley_call_connect",
                                  title: "Звук подключения в начале разговора",
                                  desc: "Короткий естественный сигнал снятой трубки перед приветствием",
                                  previewKind: "connect" as const,
                                },
                              ] as const
                            ).map((item) => {
                              const checked = draft.config[item.key];
                              return (
                                <div
                                  key={item.key}
                                  className="flex items-start justify-between gap-3 rounded-xl border border-zinc-800 bg-black px-3.5 py-3"
                                >
                                  <div className="grid min-w-0 gap-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-medium text-white">{item.title}</span>
                                      <button
                                        type="button"
                                        onClick={() => triggerFoleyPreview(item.previewKind)}
                                        className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white"
                                      >
                                        <Volume2 className="size-2.5" />
                                        Тест звука
                                      </button>
                                    </div>
                                    <p className="text-[11px] leading-4 text-zinc-400">{item.desc}</p>
                                  </div>
                                  <Switch
                                    checked={checked}
                                    onCheckedChange={(val) => patchConfig({ [item.key]: val })}
                                    aria-label={item.title}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </section>
                  </TabsContent>

                  {/* 3. ИНСТРУКЦИИ */}
                  <TabsContent value="prompt" className="grid gap-4">
                    <section className={tabCardClass}>
                      <div className="rounded-2xl border border-zinc-800 bg-black p-4">
                        <p className="text-sm font-medium text-white">Автогенерация из сайта (Web-to-Knowledge)</p>
                        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                          <input
                            type="url"
                            inputMode="url"
                            value={siteUrl}
                            disabled={parsingSite}
                            placeholder="https://example.com"
                            onChange={(event) => setSiteUrl(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                if (!parsingSite) void handleGenerateFromSite();
                              }
                            }}
                            className={fieldClass}
                          />
                          <Button
                            type="button"
                            disabled={parsingSite}
                            onClick={() => void handleGenerateFromSite()}
                            className="shrink-0"
                          >
                            {parsingSite ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                            {parsingSite ? "Анализируем..." : "Сгенерировать инструкцию"}
                          </Button>
                        </div>
                      </div>

                      <div className="grid gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={labelClass}>Системная инструкция для устной речи</span>
                          <div className="flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                const demoTpl = VOICE_AGENT_TEMPLATES.find(
                                  (tpl) => tpl.id === UNIVERSAL_DEMO_SHOWCASE_TEMPLATE_ID,
                                );
                                if (demoTpl) applyVoiceTemplate(demoTpl, "full");
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-50/90 px-2.5 py-1 text-xs font-semibold text-[#D10A38] transition-colors hover:bg-rose-100"
                            >
                              <Sparkles className="size-3.5" />
                              Пресет: Универсальное демо
                            </button>
                            <button
                              type="button"
                              onClick={() => setTemplatePickerOpen(true)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D10A38] transition-colors hover:underline"
                            >
                              <BookOpen className="size-3.5" />
                              Выбрать шаблон
                            </button>
                            <button
                              type="button"
                              onClick={() => patchDraft({ system_prompt: DEFAULT_VOICE_SYSTEM_PROMPT })}
                              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 transition-colors hover:text-white"
                            >
                              <RotateCcw className="size-3.5" />
                              Сбросить на шаблон
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Развернуть системную инструкцию"
                              title="Развернуть на весь экран"
                              onClick={() => setPromptFullscreenOpen(true)}
                            >
                              <Maximize className="size-4" />
                            </Button>
                          </div>
                        </div>
                        <textarea
                          className={`${fieldClass} min-h-80 resize-y leading-6`}
                          value={draft.system_prompt}
                          placeholder={DEFAULT_VOICE_SYSTEM_PROMPT}
                          onChange={(event) => patchDraft({ system_prompt: event.target.value })}
                        />
                        <p className="text-xs text-zinc-500">
                          Совет: для голоса лучше работают короткие ответы по 1–3 предложения без списков, markdown и спецсимволов.
                        </p>
                      </div>
                    </section>
                  </TabsContent>

                  {/* 4. БАЗА ЗНАНИЙ */}
                  <TabsContent value="knowledge" className="grid gap-4">
                    <section className={tabCardClass}>
                      {persistedId ? (
                        <AgentKnowledge agentId={persistedId} />
                      ) : (
                        <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-zinc-700 bg-black p-6">
                          <p className="text-sm text-zinc-300">
                            Чтобы загрузить файлы в базу знаний (PDF, DOCX, TXT, CSV, XLSX), сначала сохраните нового агента.
                          </p>
                          <Button
                            type="button"
                            disabled={saving}
                            onClick={() => void saveVoiceAgent(true)}
                          >
                            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                            Создать агента и открыть базу знаний
                          </Button>
                        </div>
                      )}
                    </section>
                  </TabsContent>

                  {/* 5. ВИДЖЕТ И УСТАНОВКА */}
                  <TabsContent value="widget">
                    <VoiceWidgetBuilder
                      agentId={persistedId}
                      draftName={draft.name}
                      draftInstructions={draft.system_prompt}
                      demoUsedSeconds={demoUsedSeconds}
                      hasUnsavedChanges={dirty}
                      saving={saving}
                      config={draft.config}
                      onChange={patchConfig}
                      onSaveAgent={() => saveVoiceAgent(true)}
                      onSaveDemo={(nextDemo) => saveVoiceAgent(false, { demo: nextDemo }).then(Boolean)}
                    />
                  </TabsContent>
                  {/* 6. ИНТЕГРАЦИИ */}
                  <TabsContent value="integrations">
                    <VoiceIntegrationsTab
                      agentId={persistedId}
                      agentName={draft.name}
                      config={draft.config}
                      telegramChatId={draft.telegram_chat_id}
                      notifyEmailEnabled={draft.notify_email_enabled}
                      notifyEmailAddress={draft.notify_email_address}
                      fields={draft.integrations}
                      crmStatus={crmStatus}
                      onConfigChange={patchConfig}
                      onNotifyChange={(patch) => patchDraft(patch)}
                      onFieldsChange={patchIntegrationFields}
                      onCrmDisconnected={handleCrmDisconnected}
                    />
                  </TabsContent>

                  {/* 7. СЕССИИ */}
                  <TabsContent value="sessions">
                    <VoiceSessionsTab
                      agentId={persistedId}
                      active={activeTab === "sessions"}
                      refreshKey={sessionsRefreshKey}
                    />
                  </TabsContent>
                </Tabs>
              )}
            </div>
          </div>
        </form>
      </DialogContent>
      {voicePickerOpen ? (
        <VoicePickerModal
          provider={draft.config.voice_provider}
          voices={providerVoices}
          loading={voicesLoading}
          selectedVoiceId={draft.config.voice_id}
          selectedVoiceName={draft.config.voice_name}
          greetingText={draft.config.greeting_text}
          elevenlabsConfigured={elevenlabsConfigured}
          previewingId={previewingId}
          playingId={playingId}
          onPreview={(voice, customText) => void handlePreviewVoice(voice, customText)}
          onSelect={({ id, name }) => patchConfig({ voice_id: id, voice_name: name })}
          onClose={() => {
            stopPreviewAudio();
            setVoicePickerOpen(false);
          }}
          accountHeaders={accountHeaders}
        />
      ) : null}
      {templatePickerOpen ? (
        <VoiceTemplatePickerModal
          hasCustomPrompt={(() => {
            const currentPrompt = draft.system_prompt.trim();
            return (
              currentPrompt.length > 0 &&
              currentPrompt !== DEFAULT_VOICE_SYSTEM_PROMPT.trim() &&
              !VOICE_AGENT_TEMPLATES.some((tpl) => tpl.systemPrompt.trim() === currentPrompt)
            );
          })()}
          onApply={applyVoiceTemplate}
          onClose={() => setTemplatePickerOpen(false)}
        />
      ) : null}
      {promptFullscreenOpen ? (
        <VoiceSystemPromptDialog
          value={draft.system_prompt}
          onChange={(value) => patchDraft({ system_prompt: value })}
          onClose={() => setPromptFullscreenOpen(false)}
        />
      ) : null}
      {testOpen && persistedId ? (
        <VoiceTestDialog
          agentId={persistedId}
          agentName={draft.name.trim() || "Голосовой агент"}
          onClose={() => {
            setTestOpen(false);
            setSessionsRefreshKey((k) => k + 1);
            if (sessionsRefreshTimerRef.current) clearTimeout(sessionsRefreshTimerRef.current);
            sessionsRefreshTimerRef.current = setTimeout(() => {
              setSessionsRefreshKey((k) => k + 1);
            }, 1300);
          }}
        />
      ) : null}
    </div>
  );
}

function VoiceSystemPromptDialog({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  useEffect(() => lockBodyScroll(), []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const calStatus = url.searchParams.get("calendar");
    if (!calStatus) return;
    const calMessage = url.searchParams.get("message");
    url.searchParams.delete("calendar");
    url.searchParams.delete("message");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    if (calStatus === "connected") {
      toast.success("Google Calendar подключён");
    } else if (calStatus === "error") {
      toast.error(calMessage || "Не удалось подключить Google Calendar.");
    }
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-system-prompt-title"
        className="flex h-[min(90vh,calc(100dvh-2rem))] w-[min(90vw,calc(100dvw-2rem))] flex-col rounded-2xl border border-zinc-800 bg-zinc-950 p-6"
      >
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">Голосовой агент</p>
          <h2 id="voice-system-prompt-title" className="mt-1 text-2xl font-semibold text-white">
            Системная инструкция для устной речи
          </h2>
        </div>
        <textarea
          className={`${fieldClass} mt-4 min-h-0 flex-1 resize-none leading-6`}
          value={value}
          autoFocus
          placeholder={DEFAULT_VOICE_SYSTEM_PROMPT}
          onChange={(event) => onChange(event.target.value)}
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          <p>
            Совет: для голоса лучше работают короткие ответы по 1–3 предложения без списков, markdown и спецсимволов.
          </p>
          <span className="shrink-0 tabular-nums text-zinc-400">{value.length} симв.</span>
        </div>
        <div className="mt-4 flex justify-end">
          <Button type="button" onClick={onClose}>
            Готово
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const VOICE_TEMPLATE_ICONS: Record<VoiceTemplateIcon, LucideIcon> = {
  Sparkles,
  Briefcase,
  Stethoscope,
  Building2,
  Car,
  GraduationCap,
};

function VoiceTemplatePickerModal({
  hasCustomPrompt,
  onApply,
  onClose,
}: {
  hasCustomPrompt: boolean;
  onApply: (template: VoiceAgentTemplate, scope: "prompt_only" | "full") => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(VOICE_AGENT_TEMPLATES[0]!.id);
  const [showPrompt, setShowPrompt] = useState(false);
  const [confirmScope, setConfirmScope] = useState<"prompt_only" | "full" | null>(null);

  const selected =
    VOICE_AGENT_TEMPLATES.find((item) => item.id === selectedId) ?? VOICE_AGENT_TEMPLATES[0]!;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  function handleRequestApply(scope: "prompt_only" | "full") {
    if (hasCustomPrompt) {
      setConfirmScope(scope);
      return;
    }
    onApply(selected, scope);
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] grid place-items-center bg-black/75 p-4 backdrop-blur-xs"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-template-picker-title"
        className="flex max-h-[min(44rem,calc(100dvh-2rem))] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">Голосовые пресеты</p>
            <h2 id="voice-template-picker-title" className="font-heading text-lg font-semibold text-white">
              Библиотека голосовых шаблонов
            </h2>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Закрыть
          </Button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-zinc-800 md:grid-cols-[310px_minmax(0,1fr)] md:divide-x md:divide-y-0">
          {/* Список шаблонов */}
          <div className="flex flex-col gap-2 overflow-y-auto p-4">
            {VOICE_AGENT_TEMPLATES.map((item) => {
              const Icon = VOICE_TEMPLATE_ICONS[item.icon];
              const active = item.id === selected.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(item.id);
                    setConfirmScope(null);
                  }}
                  className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? "border-rose-500 bg-rose-50/90 text-neutral-950 shadow-xs"
                      : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      <Icon className="size-3.5" />
                      {item.category}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        active ? "bg-white text-[#D10A38]" : "bg-black text-zinc-400"
                      }`}
                    >
                      {item.recommendedStyleLabel}
                    </span>
                  </div>
                  <p className={`text-xs font-semibold ${active ? "text-neutral-950" : "text-white"}`}>
                    {item.title}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Предпросмотр и применение */}
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white">{selected.title}</h3>
                <span className="rounded-full border border-zinc-800 bg-black px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">
                  Голос {selected.voicePreset.voice_name} · {selected.voicePreset.tts_model}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-6 text-zinc-400">{selected.description}</p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
                Приветствие при соединении
              </p>
              <p className="mt-1 text-xs leading-5 text-white">{selected.greeting}</p>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px] text-zinc-300">
              <span className="rounded-lg border border-zinc-800 bg-black px-2.5 py-1">
                Стиль: {selected.recommendedStyleLabel}
              </span>
              <span className="rounded-lg border border-zinc-800 bg-black px-2.5 py-1">
                Пауза: {(selected.behaviorPreset.silence_timeout_ms / 1000).toFixed(1)} сек
              </span>
              {selected.demoPreset?.enabled ? (
                <span className="rounded-lg border border-rose-500/30 bg-rose-50/90 px-2.5 py-1 font-semibold text-[#D10A38]">
                  Демо-ссылка вкл. сразу
                </span>
              ) : null}
              <span className="rounded-lg border border-zinc-800 bg-black px-2.5 py-1">
                Паузы раздумья: {selected.behaviorPreset.thinking_fillers.enabled ? "вкл." : "выкл."}
              </span>
              <span className="rounded-lg border border-zinc-800 bg-black px-2.5 py-1">
                Поддакивание: {selected.behaviorPreset.backchanneling.enabled ? "редко" : "выкл."}
              </span>
            </div>

            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => setShowPrompt((prev) => !prev)}
                className="w-fit text-xs font-medium text-[#D10A38] hover:underline"
              >
                {showPrompt ? "Скрыть полный текст инструкции" : "Показать полный текст инструкции"}
              </button>
              {showPrompt ? (
                <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl border border-zinc-800 bg-black p-3.5 font-sans text-xs leading-5 text-zinc-300">
                  {selected.systemPrompt}
                </pre>
              ) : null}
            </div>

            {confirmScope ? (
              <div className="mt-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-xs text-neutral-900">
                <span>Текущая инструкция уже изменена и будет заменена. Продолжить?</span>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" onClick={() => onApply(selected, confirmScope)}>
                    <Check className="size-3.5" />
                    Заменить
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setConfirmScope(null)}>
                    Отмена
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 pt-4">
                <Button type="button" variant="outline" size="sm" onClick={() => handleRequestApply("prompt_only")}>
                  Только инструкцию и приветствие
                </Button>
                <Button type="button" size="sm" onClick={() => handleRequestApply("full")}>
                  Применить целиком (+ стиль речи)
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ParamTooltip({ label, text }: { label: string; text: string }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placement: "above" | "below" } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const tipId = useId();

  const open = hovered || pinned;

  const updateCoords = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(288, window.innerWidth - 24);
    const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left + rect.width / 2 - width / 2));
    const placeAbove = rect.top > 150;
    setCoords({
      top: placeAbove ? rect.top - 8 : rect.bottom + 8,
      left,
      placement: placeAbove ? "above" : "below",
    });
  }, []);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setPinned(false);
      setHovered(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setPinned(false);
        setHovered(false);
      }
    }

    window.addEventListener("resize", updateCoords);
    window.addEventListener("scroll", updateCoords, true);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("resize", updateCoords);
      window.removeEventListener("scroll", updateCoords, true);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, updateCoords]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Подсказка: ${label}`}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={() => {
          updateCoords();
          setHovered(true);
        }}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => {
          updateCoords();
          setHovered(true);
        }}
        onBlur={() => setHovered(false)}
        onClick={(event) => {
          event.preventDefault();
          updateCoords();
          setPinned((current) => !current);
        }}
        className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#cf0234]/50 ${
          open ? "text-[#D10A38]" : "text-zinc-500 hover:text-zinc-300"
        }`}
      >
        <HelpCircle className="size-3.5" />
      </button>
      {open && coords
        ? createPortal(
            <div
              ref={popoverRef}
              id={tipId}
              role="tooltip"
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              style={{
                top: coords.top,
                left: coords.left,
                transform: coords.placement === "above" ? "translateY(-100%)" : undefined,
              }}
              className="fixed z-[95] w-[min(18rem,calc(100vw-24px))] rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-3.5 py-2.5 text-xs leading-5 text-[#374151] shadow-xl"
            >
              <p className="font-semibold text-[#111827]">{label}</p>
              <p className="mt-1 text-[#4b5563]">{text}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function RangeSetting({
  label,
  tooltip,
  minLabel,
  maxLabel,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  tooltip?: string;
  minLabel?: string;
  maxLabel?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const inputId = useId();
  return (
    <div className="grid gap-2 rounded-xl border border-zinc-800 bg-black p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <label htmlFor={inputId} className="truncate text-xs font-medium text-zinc-300">
            {label}
          </label>
          {tooltip ? <ParamTooltip label={label} text={tooltip} /> : null}
        </div>
        <span className="shrink-0 text-xs font-semibold tabular-nums text-white">{format(value)}</span>
      </div>
      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-strike"
      />
      {minLabel || maxLabel ? (
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span>{minLabel ?? ""}</span>
          <span>{maxLabel ?? ""}</span>
        </div>
      ) : null}
    </div>
  );
}
