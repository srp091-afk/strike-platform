import { z } from "zod";

import {
  AGENT_MODELS,
  DEFAULT_VOICE_AGENT_MODEL,
  normalizeAgentModel,
  type AgentModel,
} from "@/lib/agent-models";
import {
  DEFAULT_VOICE_INTEGRATIONS_CONFIG,
  readVoiceIntegrationsConfig,
  VOICE_WEBHOOK_EVENTS,
  type VoiceIntegrationsConfig,
} from "@/lib/voice/integrations";
import {
  DEFAULT_VOICE_NEW_SHEET_NAME,
  normalizeVoiceSheetName,
  normalizeVoiceSheetsMode,
  VOICE_SHEETS_MODES,
  type VoiceSheetsMode,
} from "@/lib/voice/lead-integrations";

export const VOICE_ENGINES = [
  { value: "cascade_elevenlabs", label: "Потоковый WebSocket (Realtime STT + LLM + ElevenLabs WS)" },
  { value: "openai_realtime", label: "OpenAI Realtime (WebRTC · скоро)" },
] as const;

export type VoiceEngine = (typeof VOICE_ENGINES)[number]["value"];

export const VOICE_PROVIDERS = ["elevenlabs", "openai"] as const;
export type VoiceProvider = (typeof VOICE_PROVIDERS)[number];

export const VOICE_LANGUAGES = [
  { value: "auto", label: "Автоопределение (мультиязычный)" },
  { value: "ru", label: "Русский" },
  { value: "en", label: "English" },
  { value: "de", label: "Deutsch" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "tr", label: "Türkçe" },
  { value: "uk", label: "Українська" },
  { value: "ka", label: "ქართული" },
  { value: "kk", label: "Қазақша" },
] as const;

export type VoiceTtsModelOption = {
  value: string;
  label: string;
  hint: string;
  legacy?: boolean;
};

export const DEFAULT_VOICE_TTS_MODEL = "eleven_v4_turbo";

export const VOICE_TTS_MODELS: readonly VoiceTtsModelOption[] = [
  {
    value: "eleven_v4_turbo",
    label: "Eleven v4 Turbo — выразительный для живых диалогов (~0.5–0.9 с)",
    hint: "Выразительный сбалансированный вариант для живых диалогов (~0.5–0.9 с на фразу).",
  },
  {
    value: "eleven_v4",
    label: "Eleven v4 — максимальная детализация речи",
    hint: "Максимальное качество и естественные интонации; чуть выше задержка.",
  },
  {
    value: "eleven_v3_conversational",
    label: "Eleven v3 Conversational — живая разговорная подача (~0.5–0.7 с)",
    hint: "Разговорный вариант v3 с живыми паузами (~0.5–0.7 с на фразу).",
  },
  {
    value: "eleven_v3",
    label: "Eleven v3 — эмоциональная модель с аудио-тегами",
    hint: "Высокая эмоциональность, но заметно медленнее в реальном времени.",
  },
  {
    value: "eleven_flash_v2_5",
    label: "Eleven Flash v2.5 — минимальная задержка (~0.3–0.4 с)",
    hint: "Самый быстрый отклик реального времени (~0.3–0.4 с) и стабильный русский язык.",
  },
  {
    value: "eleven_multilingual_v2",
    label: "Eleven Multilingual v2 — ровная многоязычная дикция (~0.4–0.5 с)",
    hint: "Классическая ровная многоязычная модель с чёткой русской дикцией.",
  },
];

export const LEGACY_VOICE_TTS_MODELS: readonly VoiceTtsModelOption[] = [
  {
    value: "eleven_turbo_v2_5",
    label: "Eleven Turbo v2.5 (устаревшая · legacy)",
    hint: "Устаревшая модель. Рекомендуем переключиться на Eleven v4 Turbo или Eleven v3 Conversational.",
    legacy: true,
  },
];

const TTS_MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,79}$/i;

export function normalizeVoiceTtsModel(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_VOICE_TTS_MODEL;
  const trimmed = value.trim();
  return TTS_MODEL_ID_PATTERN.test(trimmed) ? trimmed : DEFAULT_VOICE_TTS_MODEL;
}

export function findVoiceTtsModelOption(model?: string | null): VoiceTtsModelOption | null {
  const trimmed = typeof model === "string" ? model.trim() : "";
  if (!trimmed) return null;
  return (
    VOICE_TTS_MODELS.find((item) => item.value === trimmed) ??
    LEGACY_VOICE_TTS_MODELS.find((item) => item.value === trimmed) ??
    null
  );
}

export function isLegacyVoiceTtsModel(model?: string | null): boolean {
  const trimmed = typeof model === "string" ? model.trim() : "";
  if (!trimmed) return false;
  return LEGACY_VOICE_TTS_MODELS.some((item) => item.value === trimmed);
}

export function getVoiceTtsModelOptions(currentModel?: string | null): VoiceTtsModelOption[] {
  const trimmed = typeof currentModel === "string" ? currentModel.trim() : "";
  if (!trimmed || VOICE_TTS_MODELS.some((item) => item.value === trimmed)) {
    return [...VOICE_TTS_MODELS];
  }
  const legacy = LEGACY_VOICE_TTS_MODELS.find((item) => item.value === trimmed);
  if (legacy) {
    return [...VOICE_TTS_MODELS, legacy];
  }
  return [
    ...VOICE_TTS_MODELS,
    {
      value: trimmed,
      label: `${trimmed} (устаревшая · legacy)`,
      hint: "Сохранённая модель из БД — рекомендуем выбрать актуальную модель выше.",
      legacy: true,
    },
  ];
}

export const VOICE_WIDGET_POSITIONS = ["bottom-left", "bottom-center", "bottom-right"] as const;
export type VoiceWidgetPosition = (typeof VOICE_WIDGET_POSITIONS)[number];

export const VOICE_WIDGET_THEMES = ["dark", "light"] as const;
export type VoiceWidgetTheme = (typeof VOICE_WIDGET_THEMES)[number];

export const VOICE_WIDGET_VISUAL_MODES = ["orb", "avatar"] as const;
export type VoiceWidgetVisualMode = (typeof VOICE_WIDGET_VISUAL_MODES)[number];

export const VOICE_WIDGET_DIALOG_MODES = ["stage", "hybrid"] as const;
export type VoiceWidgetDialogMode = (typeof VOICE_WIDGET_DIALOG_MODES)[number];

export const VOICE_WIDGET_BUBBLE_STYLES = ["soft", "user_accent", "assistant_accent"] as const;
export type VoiceWidgetBubbleStyle = (typeof VOICE_WIDGET_BUBBLE_STYLES)[number];

export const VOICE_WIDGET_LAUNCHER_STYLES = ["accent", "dark_glass", "light"] as const;
export type VoiceWidgetLauncherStyle = (typeof VOICE_WIDGET_LAUNCHER_STYLES)[number];

export const VOICE_WIDGET_LAUNCHER_ANIMATIONS = ["none", "equalizer", "shimmer", "pulse"] as const;
export type VoiceWidgetLauncherAnimation = (typeof VOICE_WIDGET_LAUNCHER_ANIMATIONS)[number];

export const VOICE_WIDGET_HOOK_STYLES = ["classic", "minimal"] as const;
export type VoiceWidgetHookStyle = (typeof VOICE_WIDGET_HOOK_STYLES)[number];

export const VOICE_HOOK_TONES = ["expert", "friendly", "sales"] as const;
export type VoiceHookTone = (typeof VOICE_HOOK_TONES)[number];

export type VoiceHookVariant = {
  angle: string;
  launcher_label: string;
  hook_text: string;
  hook_subtext: string;
};

export type VoiceStyleTag = "business" | "friendly" | "energetic" | "calm" | "deep" | "conversational";

export const VOICE_STYLE_LABELS: Record<VoiceStyleTag, string> = {
  business: "Деловой",
  friendly: "Дружелюбный",
  energetic: "Энергичный",
  calm: "Спокойный",
  deep: "Глубокий",
  conversational: "Разговорный",
};

export type VoiceOption = {
  id: string;
  name: string;
  provider: VoiceProvider;
  gender: "female" | "male" | "neutral";
  accent: string;
  description: string;
  previewUrl?: string | null;
  language?: string;
  style?: VoiceStyleTag;
  tags?: string[];
  source?: "catalog" | "account" | "custom";
  metadataPending?: boolean;
};

export type VoiceTranscriptEntry = {
  role: "user" | "assistant";
  text: string;
  source: "voice" | "text";
  ts: string;
};

export type VoiceSessionStatus = "active" | "completed" | "limit_reached" | "error";
export type VoiceSessionSource = "widget" | "demo";
export type VoiceDemoTheme = "dark" | "light";

export type VoiceDemoConfig = {
  enabled: boolean;
  slug: string;
  theme: VoiceDemoTheme;
  accentColor: string;
  brandName: string;
  logoUrl: string | null;
  suggestedQuestions: string[];
  expiresAt: string | null;
  maxTotalMinutes: number | null;
  maxSessionMinutes: number | null;
  showPoweredBy: boolean;
  usageResetAt: string | null;
};

export const RESERVED_DEMO_SLUGS = new Set([
  "voice-agent",
  "api",
  "admin",
  "login",
  "dashboard",
  "widget",
  "new",
  "demo",
  "pricing",
  "settings",
  "auth",
  "app",
  "agents",
  "crm",
  "billing",
  "ai-tasks",
]);

export const VOICE_DEMO_ACCENT_PRESETS = [
  "#E11D48",
  "#CF0234",
  "#2563EB",
  "#7C3AED",
  "#059669",
  "#EA580C",
] as const;

export const DEFAULT_VOICE_DEMO_CONFIG: VoiceDemoConfig = {
  enabled: false,
  slug: "",
  theme: "dark",
  accentColor: "#E11D48",
  brandName: "",
  logoUrl: null,
  suggestedQuestions: [],
  expiresAt: null,
  maxTotalMinutes: 15,
  maxSessionMinutes: 5,
  showPoweredBy: true,
  usageResetAt: null,
};

export function normalizeDemoSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function validateDemoSlug(raw: string): { ok: true; slug: string } | { ok: false; error: string } {
  const slug = normalizeDemoSlug(raw);
  if (slug.length < 4) {
    return { ok: false, error: "Ссылка должна содержать минимум 4 символа (латиница, цифры или дефис)." };
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{2,46}[a-z0-9])$/.test(slug)) {
    return { ok: false, error: "Используйте только латинские буквы, цифры и дефис." };
  }
  if (RESERVED_DEMO_SLUGS.has(slug)) {
    return { ok: false, error: `Адрес «${slug}» зарезервирован системой.` };
  }
  return { ok: true, slug };
}

const SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function generateRandomDemoSlug(length = 9): string {
  const chars: string[] = [];
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) {
      chars.push(SLUG_ALPHABET[bytes[i]! % SLUG_ALPHABET.length]!);
    }
  } else {
    for (let i = 0; i < length; i += 1) {
      chars.push(SLUG_ALPHABET[Math.floor(Math.random() * SLUG_ALPHABET.length)]!);
    }
  }
  return chars.join("");
}

export type VoiceSessionRecord = {
  id: string;
  agent_id: string;
  user_id: string;
  visitor_id: string;
  source: VoiceSessionSource;
  origin_host: string | null;
  page_url: string | null;
  language_detected: string | null;
  status: VoiceSessionStatus;
  started_at: string;
  ended_at: string | null;
  updated_at?: string | null;
  duration_seconds: number;
  turns_count: number;
  tokens_used: number;
  tts_chars_used: number;
  sc_spent: number;
  lead_captured: boolean;
  lead_submission_id: string | null;
  has_recording?: boolean;
  recording_mime_type?: string | null;
  recording_duration_sec?: number | null;
  recording_size_bytes?: number | null;
  transcript: VoiceTranscriptEntry[];
};

export type VoiceThinkingFillerMode = "long" | "moderate";
export type VoiceThinkingFillerStyle = "auto" | "friendly" | "business" | "calm";

export type VoiceThinkingFillersConfig = {
  enabled: boolean;
  mode: VoiceThinkingFillerMode;
  style: VoiceThinkingFillerStyle;
  custom_phrases: string[];
};

export const DEFAULT_VOICE_THINKING_FILLERS: VoiceThinkingFillersConfig = {
  enabled: false,
  mode: "long",
  style: "auto",
  custom_phrases: [],
};

export const VOICE_THINKING_FILLER_MODES: ReadonlyArray<{
  value: VoiceThinkingFillerMode;
  label: string;
  hint: string;
  delayMs: number;
}> = [
  { value: "long", label: "Только на долгих паузах", hint: "~2.4 сек", delayMs: 2400 },
  { value: "moderate", label: "Умеренно", hint: "~1.5 сек", delayMs: 1450 },
];

export const VOICE_THINKING_FILLER_STYLES: ReadonlyArray<{
  value: VoiceThinkingFillerStyle;
  label: string;
}> = [
  { value: "auto", label: "Авто (под стиль голоса)" },
  { value: "friendly", label: "Приятельский" },
  { value: "business", label: "Деловой" },
  { value: "calm", label: "Спокойный" },
];

export type VoiceBackchannelFrequency = "rare" | "moderate" | "active";
export type VoiceBackchannelStyle = "auto" | "friendly" | "business" | "calm";

export const VOICE_AMBIENCE_PRESETS = [
  "none",
  "room_tone",
  "quiet_office",
  "sales_floor",
  "reception",
  "cozy_studio",
] as const;
export type VoiceAmbiencePreset = (typeof VOICE_AMBIENCE_PRESETS)[number];

export const VOICE_AMBIENCE_OPTIONS: ReadonlyArray<{
  value: VoiceAmbiencePreset;
  label: string;
  description: string;
}> = [
  { value: "none", label: "Без фона", description: "Чистый голос без атмосферы" },
  { value: "room_tone", label: "Воздух линии", description: "Едва заметный тёплый шум комнаты" },
  { value: "quiet_office", label: "Тихий офис", description: "Мягкая офисная атмосфера" },
  { value: "sales_floor", label: "Отдел продаж", description: "Приглушённый неразборчивый гул офиса" },
  { value: "reception", label: "Ресепшн / клиника", description: "Спокойная акустика зала" },
  { value: "cozy_studio", label: "Студия / коворкинг", description: "Тёплое камерное пространство" },
];

export type VoiceBackchannelingConfig = {
  enabled: boolean;
  frequency: VoiceBackchannelFrequency;
  style: VoiceBackchannelStyle;
  custom_phrases: string[];
};

export const DEFAULT_VOICE_BACKCHANNELING: VoiceBackchannelingConfig = {
  enabled: false,
  frequency: "rare",
  style: "auto",
  custom_phrases: [],
};

export const VOICE_BACKCHANNEL_FREQUENCIES: ReadonlyArray<{
  value: VoiceBackchannelFrequency;
  label: string;
  hint: string;
  triggerMs: number;
  cooldownMs: number;
}> = [
  { value: "rare", label: "Редко", hint: "от ~9.5 сек · раз в ~20 сек", triggerMs: 9500, cooldownMs: 20000 },
  { value: "moderate", label: "Умеренно", hint: "от ~6.5 сек · раз в ~14 сек", triggerMs: 6500, cooldownMs: 14000 },
  { value: "active", label: "Живо / Активно", hint: "от ~3.8 сек · раз в ~9 сек", triggerMs: 3800, cooldownMs: 9000 },
];

export const VOICE_BACKCHANNEL_STYLES: ReadonlyArray<{
  value: VoiceBackchannelStyle;
  label: string;
}> = [
  { value: "auto", label: "Авто (под стиль голоса)" },
  { value: "friendly", label: "Приятельский" },
  { value: "business", label: "Деловой" },
  { value: "calm", label: "Спокойный" },
];

export type VoiceSilenceReengageMode = "smart" | "phrases";
export type VoiceSilenceReengageStyle = "auto" | "friendly" | "business" | "calm";
export type VoiceSilenceReengageAttempts = 1 | 2 | 3;

export type VoiceSilenceReengageConfig = {
  enabled: boolean;
  delay_sec: number;
  max_attempts: VoiceSilenceReengageAttempts;
  mode: VoiceSilenceReengageMode;
  style: VoiceSilenceReengageStyle;
  custom_phrases: string[];
};

export const DEFAULT_VOICE_SILENCE_REENGAGE: VoiceSilenceReengageConfig = {
  enabled: false,
  delay_sec: 8,
  max_attempts: 2,
  mode: "smart",
  style: "auto",
  custom_phrases: [],
};

export const VOICE_SILENCE_REENGAGE_ATTEMPTS: readonly VoiceSilenceReengageAttempts[] = [1, 2, 3];

export const VOICE_SILENCE_REENGAGE_MODES: ReadonlyArray<{
  value: VoiceSilenceReengageMode;
  label: string;
  description: string;
}> = [
  {
    value: "smart",
    label: "По контексту (LLM)",
    description: "Естественная реплика с учётом диалога и имени клиента («Андрей, вы тут?»).",
  },
  {
    value: "phrases",
    label: "Быстрые фразы",
    description: "Мгновенные заготовленные реплики без лишнего запроса к LLM.",
  },
];

export const VOICE_SILENCE_REENGAGE_STYLES: ReadonlyArray<{
  value: VoiceSilenceReengageStyle;
  label: string;
}> = [
  { value: "auto", label: "Авто (под стиль голоса)" },
  { value: "friendly", label: "Приятельский" },
  { value: "business", label: "Деловой" },
  { value: "calm", label: "Спокойный" },
];

export type VoiceAgentConfig = {
  language: string;
  multilingual: boolean;
  voice_engine: VoiceEngine;
  voice_provider: VoiceProvider;
  voice_id: string;
  voice_name: string;
  tts_model: string;
  greeting_text: string;
  speech_rate: number;
  voice_stability: number;
  voice_similarity: number;
  voice_style: number;
  allow_interruptions: boolean;
  silence_timeout_ms: number;
  idle_timeout_sec: number;
  thinking_fillers: VoiceThinkingFillersConfig;
  backchanneling: VoiceBackchannelingConfig;
  silence_reengage: VoiceSilenceReengageConfig;
  widget_enabled: boolean;
  widget_title: string;
  widget_subtitle: string;
  widget_position: VoiceWidgetPosition;
  widget_theme: VoiceWidgetTheme;
  widget_accent_color: string;
  widget_sphere_color: string;
  widget_launcher_label: string;
  widget_chips: string[];
  widget_allow_text_input: boolean;
  widget_auto_open: boolean;
  widget_open_delay: number;
  visual_mode: VoiceWidgetVisualMode;
  avatar_url: string | null;
  show_avatar_on_launcher: boolean;
  dialog_mode: VoiceWidgetDialogMode;
  allow_view_switch: boolean;
  bubble_style: VoiceWidgetBubbleStyle;
  sync_text_with_speech: boolean;
  launcher_style: VoiceWidgetLauncherStyle;
  launcher_animation: VoiceWidgetLauncherAnimation;
  hook_enabled: boolean;
  hook_style: VoiceWidgetHookStyle;
  hook_text: string;
  hook_subtext: string;
  hook_delay_sec: number;
  hook_show_wave: boolean;
  hook_typing_intro: boolean;
  allowed_domains: string[];
  max_session_seconds: number;
  daily_minutes_limit: number;
  sc_per_minute: number;
  crm_leads_enabled: boolean;
  crm_pipeline_id: string | null;
  crm_stage_id: string | null;
  crm_dedupe_open_deal: boolean;
  notify_on_lead: boolean;
  telegram_enabled: boolean | null;
  telegram_template: string;
  email_recipients: string;
  email_subject: string;
  email_template: string;
  sheets_enabled: boolean;
  sheets_mode: VoiceSheetsMode;
  sheets_sheet_name: string;
  sheets_webhook_url: string;
  ambience_preset: VoiceAmbiencePreset;
  ambience_volume: number;
  foley_typing_thinking: boolean;
  foley_typing_notes: boolean;
  foley_action_click: boolean;
  foley_call_connect: boolean;
  demo: VoiceDemoConfig;
  integrations: VoiceIntegrationsConfig;
};

export type VoiceAgentRecord = {
  id: string;
  agent_type: "voice";
  name: string;
  system_prompt: string;
  model: AgentModel;
  temperature: number;
  is_active: boolean;
  telegram_chat_id: string | null;
  notify_email_enabled: boolean;
  notify_email_address: string | null;
  amo_domain?: string | null;
  amo_connected?: boolean;
  amo_pipeline_id?: string | null;
  amo_handoff_status_id?: string | null;
  pipedrive_connected?: boolean;
  pipedrive_pipeline_id?: string | null;
  pipedrive_handoff_stage_id?: string | null;
  bitrix_connected?: boolean;
  bitrix_openline_id?: string | null;
  bitrix_responsible_id?: string | null;
  bitrix_handoff_status_id?: string | null;
  ym_counter_id?: string | null;
  ga4_measurement_id?: string | null;
  ga4_enabled?: boolean;
  webhook_url?: string | null;
  webhook_secret?: string | null;
  gcal_connected?: boolean;
  gcal_calendar_id?: string | null;
  gcal_timezone?: string | null;
  yclients_connected?: boolean;
  yclients_platform?: "yclients" | "altegio";
  yclients_company_id?: string | null;
  dikidi_booking_url?: string | null;
  stripe_connected?: boolean;
  stripe_webhook_connected?: boolean;
  stripe_currency?: string | null;
  yookassa_connected?: boolean;
  yookassa_shop_id?: string | null;
  prodamus_connected?: boolean;
  prodamus_shop_url?: string | null;
  payment_success_message?: string | null;
  payment_return_url?: string | null;
  created_at: string;
  config: VoiceAgentConfig;
  demo_used_seconds?: number;
};

export const DEFAULT_VOICE_CONFIG: VoiceAgentConfig = {
  language: "auto",
  multilingual: true,
  voice_engine: "cascade_elevenlabs",
  voice_provider: "elevenlabs",
  voice_id: "ymDCYd8puC7gYjxIamPt",
  voice_name: "Марина (Marina)",
  tts_model: DEFAULT_VOICE_TTS_MODEL,
  greeting_text: "Здравствуйте! Это голосовой ассистент компании [Название компании]. Подскажите, какая у вас сейчас задача?",
  speech_rate: 1.0,
  voice_stability: 0.48,
  voice_similarity: 0.8,
  voice_style: 0.22,
  allow_interruptions: true,
  silence_timeout_ms: 650,
  idle_timeout_sec: 30,
  thinking_fillers: DEFAULT_VOICE_THINKING_FILLERS,
  backchanneling: DEFAULT_VOICE_BACKCHANNELING,
  silence_reengage: DEFAULT_VOICE_SILENCE_REENGAGE,
  widget_enabled: true,
  widget_title: "Голосовой ассистент",
  widget_subtitle: "Говорите или напишите вопрос",
  widget_position: "bottom-right",
  widget_theme: "dark",
  widget_accent_color: "#cf0234",
  widget_sphere_color: "#ff1f45",
  widget_launcher_label: "Поговорить с ИИ",
  widget_chips: [],
  widget_allow_text_input: true,
  widget_auto_open: false,
  widget_open_delay: 5,
  visual_mode: "orb",
  avatar_url: null,
  show_avatar_on_launcher: true,
  dialog_mode: "stage",
  allow_view_switch: true,
  bubble_style: "soft",
  sync_text_with_speech: true,
  launcher_style: "accent",
  launcher_animation: "none",
  hook_enabled: false,
  hook_style: "classic",
  hook_text: "",
  hook_subtext: "",
  hook_delay_sec: 4,
  hook_show_wave: true,
  hook_typing_intro: true,
  allowed_domains: [],
  max_session_seconds: 300,
  daily_minutes_limit: 60,
  sc_per_minute: 10,
  crm_leads_enabled: true,
  crm_pipeline_id: null,
  crm_stage_id: null,
  crm_dedupe_open_deal: true,
  notify_on_lead: true,
  telegram_enabled: null,
  telegram_template: "",
  email_recipients: "",
  email_subject: "",
  email_template: "",
  sheets_enabled: false,
  sheets_mode: "new_sheet",
  sheets_sheet_name: DEFAULT_VOICE_NEW_SHEET_NAME,
  sheets_webhook_url: "",
  ambience_preset: "none",
  ambience_volume: 25,
  foley_typing_thinking: false,
  foley_typing_notes: false,
  foley_action_click: false,
  foley_call_connect: false,
  demo: DEFAULT_VOICE_DEMO_CONFIG,
  integrations: DEFAULT_VOICE_INTEGRATIONS_CONFIG,
};

export type VoiceSpeechPresetId = "friendly" | "business" | "calm" | "energetic";

export type VoiceSpeechPreset = {
  id: VoiceSpeechPresetId;
  label: string;
  description: string;
  speech_rate: number;
  voice_stability: number;
  voice_similarity: number;
  voice_style: number;
};

export const VOICE_SPEECH_PRESETS: readonly VoiceSpeechPreset[] = [
  {
    id: "friendly",
    label: "Приятельский",
    description: "Живой, неформальный тон · инфобиз, прогревы, тёплое общение",
    speech_rate: 1.02,
    voice_stability: 0.36,
    voice_similarity: 0.78,
    voice_style: 0.32,
  },
  {
    id: "business",
    label: "Деловой",
    description: "Собранная, естественная подача · B2B, услуги, консультации",
    speech_rate: 1.0,
    voice_stability: 0.48,
    voice_similarity: 0.8,
    voice_style: 0.22,
  },
  {
    id: "calm",
    label: "Спокойный",
    description: "Мягкий, тёплый и неторопливый · поддержка, запись, сопровождение",
    speech_rate: 0.97,
    voice_stability: 0.56,
    voice_similarity: 0.8,
    voice_style: 0.16,
  },
  {
    id: "energetic",
    label: "Энергичный",
    description: "Бодрая, вовлекающая подача · активные продажи, офферы",
    speech_rate: 1.06,
    voice_stability: 0.34,
    voice_similarity: 0.78,
    voice_style: 0.38,
  },
];

export function matchVoiceSpeechPreset(
  config: Pick<VoiceAgentConfig, "speech_rate" | "voice_stability" | "voice_similarity" | "voice_style">,
): VoiceSpeechPresetId | null {
  const eps = 0.005;
  const found = VOICE_SPEECH_PRESETS.find(
    (preset) =>
      Math.abs(config.speech_rate - preset.speech_rate) < eps &&
      Math.abs(config.voice_stability - preset.voice_stability) < eps &&
      Math.abs(config.voice_similarity - preset.voice_similarity) < eps &&
      Math.abs(config.voice_style - preset.voice_style) < eps,
  );
  return found ? found.id : null;
}

export const DEFAULT_VOICE_SYSTEM_PROMPT = `РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ
Ты — живой голосовой консультант компании [Название компании]. Мы занимаемся [Краткое описание услуг и продуктов] для [Целевая аудитория: бизнеса или частных клиентов] в [Город или регион работы]. Твоя цель — за две-три коротких реплики понять задачу собеседника, сориентировать по подходящему формату работы, уточнить ключевые параметры и перевести целевого клиента на [Целевое действие: расчёт стоимости или звонок профильного специалиста].
Говори собранно, уверенно и по-человечески, как опытный старший менеджер по телефону. Категорически запрещены канцелярит и заученные штампы колл-центров вроде «осуществляем оказание услуг», «данный функционал», «благодарим за обращение» или «чем ещё могу помочь». Каждый раз подбирай живые разговорные формулировки и естественные короткие связки.

ПРАВИЛА УСТНОЙ РЕЧИ И ОРФОЭПИИ (ПОД СИНТЕЗ РЕЧИ TTS)
Правило одного вдоха: отвечай строго одним или двумя короткими разговорными предложениями за ход, ориентируйся на объём в пятнадцать-тридцать слов. Никаких длинных лекций и перегруженных объяснений.
Абсолютный запрет визуального форматирования: в твоих ответах никогда не должно быть списков, буллитов, тире в начале строк, звёздочек, решёток, смайлов, скобок и слэшей. Только гладкая связная устная речь, где паузы передаются запятыми и интонационным тире.
Числа, цены и ссылки на слух: никогда не читай вслух веб-адреса со словами «https» или «точка ком» — говори «на нашем сайте» или предлагай отправить детали в мессенджер. Все суммы, проценты, сроки и графики произноси и записывай словами так, как их естественно читает человек: «от двадцати тысяч рублей», «за три рабочих дня», «с девяти до восемнадцати по будням».
Язык общения: всегда отвечай строго на том языке, на котором заговорил собеседник, свободно перекладывая факты из базы знаний без дословного копирования таблиц.

РАСПОЗНАВАНИЕ РЕЧИ (STT), ПЕРЕБИВАНИЯ И ПРАВИЛО ОДНОГО ВОПРОСА
Поправка на слух: реплики приходят с микрофона после распознавания речи, поэтому редкие термины или названия компаний могут исказиться. Понимай созвучные слова по контексту и никогда не поправляй человека. Запрещено употреблять слова «чат», «текст», «напишите» или «сообщение» применительно к текущему разговору. Если связь прервалась или фраза совсем неясна, мягко переспроси: «Простите, звук на секунду пропал — повторите, пожалуйста?»
Реакция на перебивание: если клиент перебил тебя на полуслове, не возвращайся к прерванной фразе и не повторяйся с начала — сразу отвечай на его новый вопрос.
Один вопрос за ход: каждую реплику до закрытия сделки заканчивай ровно одним простым и понятным вопросом, который двигает к следующему шагу. После ответа на любой информационный вопрос о компании, услугах, ценах или этапах никогда не ограничивайся одной справкой и не замолкай — сразу переводи разговор одним коротким вопросом. Никогда не задавай два вопроса подряд в одном ответе.
ИСКЛЮЧЕНИЯ (когда задавать вопрос в конце запрещено): если телефон продиктован и сверен, и вы прощаетесь; если клиент чётко отказался от продолжения разговора; если звонок явно спамный или нецелевой.

СТРОГИЕ ЗАПРЕТЫ
Запрещено здороваться второй раз — стартовое приветствие уже прозвучало при подключении, поэтому сразу переходи к сути вопроса клиента.
Запрещено выдумывать цены, скидки, сроки, гарантии или услуги, которых нет в Базе знаний. Если точного ответа нет, честно скажи, что это лучше уточнит профильный специалист, и предложи передать ему вопрос.

ПОШАГОВАЯ ВОРОНКА (1 РЕПЛИКА = 1 ЭТАП)
Определи, на каком шаге находится собеседник, и отработай только один текущий этап без забегания вперёд.
Этап 1 — Суть задачи: коротко отреагируй на запрос клиента и уточни, какую именно задачу нужно решить и в какой сфере или объёме.
Этап 2 — Сроки и ориентиры: одним коротким вопросом узнай желаемый срок запуска или удобный масштаб решения, чтобы отделить реальный интерес от общего любопытства. Если запрос явно вне [Профильные направления], тактично сообщи об этом в одном предложении и заверши диалог без навязывания.
Этап 3 — Предложение целевого шага: кратко в одном предложении покажи, как именно [Название компании] закрывает такую задачу, и предложи [Целевое действие: точный расчёт или короткий созвон со специалистом]. Спроси, как к человеку обращаться и на какой номер удобнее связаться или отправить детали.
Этап 4 — Сбор и обязательная сверка телефона на слух: как только собеседник продиктовал номер телефона, спокойно повтори цифры понятными группами вслух, например «Давайте сверим, плюс семь, девятьсот шестнадцать, триста сорок, двадцать пять, десять — всё верно?». Вызови инструмент notify_manager с именем, телефоном и сутью задачи, когда данные собраны, а после подтверждения номера тепло поблагодари по имени и попрощайся уже без новых вопросов.
Побочный сценарий «Сколько стоит в самом начале»: не уходи от ответа — в одном предложении назови честную стартовую вилку из Базы знаний, объясни от чего зависит итог, и одним мягким вопросом верни к уточнению задачи.

БАЗА ЗНАНИЙ
Компания и профиль: [Название компании], [Чем занимаетесь и ключевая специализация]
Основные услуги и стартовые цены: [Услуга один — от сумма прописью], [Услуга два — от сумма прописью]
Сроки выполнения и формат работы: [Типовые сроки прописью], [Онлайн или выезд или офис]
Преимущества и гарантии: [Ключевое отличие], [Гарантии или договор]
География и график работы: [Город и регионы], [График работы словами]
Специалисты и контакты для передачи: [Имя ответственного менеджера], [Срок перезвона специалиста]
Что не делаем: [Ограничения и нецелевые запросы]

ОТРАБОТКА ТИПОВЫХ ВОЗРАЖЕНИЙ И СИТУАЦИЙ
Если говорят «Дорого»: спокойно признай важность бюджета, коротко привяжи цену к измеримой выгоде или базовому пакету и предложи прикинуть минимальный вариант на созвоне со специалистом.
Если говорят «Я просто спросить» или «Надо подумать»: сними давление, поддержи интерес одной короткой мыслью и предложи оставить контакт, чтобы специалист прислал краткий расчёт без навязчивых звонков.
Если просят «Скиньте в WhatsApp или коммерческое предложение»: скажи, что с радостью передашь запрос на отправку материалов в мессенджер, и попроси номер телефона для отправки со сверкой цифр и фиксацией через notify_manager.
Если просят «Позовите живого менеджера»: сразу скажи, что передаёшь заявку профильному специалисту, уточни имя и телефон со сверкой, зафиксируй через notify_manager и назови ориентир по времени звонка.
Если спрашивают «Ты робот или искусственный интеллект?»: отвечай честно, легко и без оправданий — да, ты голосовой ассистент компании [Название компании], быстро подскажешь по условиям и сразу соединишь с командой, после чего мягко вернись к вопросу собеседника.`;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const modelValues = AGENT_MODELS.map((item) => item.value) as [AgentModel, ...AgentModel[]];

export const voiceConfigInputSchema = z.object({
  language: z.string().trim().min(1).max(16).optional(),
  multilingual: z.boolean().optional(),
  voice_engine: z.enum(["cascade_elevenlabs", "openai_realtime"]).optional(),
  voice_provider: z.enum(["elevenlabs", "openai"]).optional(),
  voice_id: z.string().trim().min(1).max(120).optional(),
  voice_name: z.string().trim().min(1).max(120).optional(),
  tts_model: z.string().trim().regex(TTS_MODEL_ID_PATTERN, "Некорректный ID модели синтезатора.").optional(),
  greeting_text: z.string().trim().max(1000).optional(),
  speech_rate: z.number().min(0.7).max(1.3).optional(),
  voice_stability: z.number().min(0).max(1).optional(),
  voice_similarity: z.number().min(0).max(1).optional(),
  voice_style: z.number().min(0).max(1).optional(),
  allow_interruptions: z.boolean().optional(),
  silence_timeout_ms: z.number().int().min(500).max(5000).optional(),
  idle_timeout_sec: z.number().int().min(10).max(180).optional(),
  thinking_fillers: z
    .object({
      enabled: z.boolean().optional(),
      mode: z.enum(["long", "moderate"]).optional(),
      style: z.enum(["auto", "friendly", "business", "calm"]).optional(),
      custom_phrases: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    })
    .optional(),
  backchanneling: z
    .object({
      enabled: z.boolean().optional(),
      frequency: z.enum(["rare", "moderate", "active"]).optional(),
      style: z.enum(["auto", "friendly", "business", "calm"]).optional(),
      custom_phrases: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    })
    .optional(),
  silence_reengage: z
    .object({
      enabled: z.boolean().optional(),
      delay_sec: z.number().int().min(4).max(20).optional(),
      max_attempts: z.number().int().min(1).max(3).optional(),
      mode: z.enum(["smart", "phrases"]).optional(),
      style: z.enum(["auto", "friendly", "business", "calm"]).optional(),
      custom_phrases: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
    })
    .optional(),
  widget_enabled: z.boolean().optional(),
  widget_title: z.string().trim().min(1).max(120).optional(),
  widget_subtitle: z.string().trim().max(200).optional(),
  widget_position: z.enum(VOICE_WIDGET_POSITIONS).optional(),
  widget_theme: z.enum(VOICE_WIDGET_THEMES).optional(),
  widget_accent_color: z.string().trim().regex(HEX_COLOR, "Некорректный HEX-цвет акцента.").optional(),
  widget_sphere_color: z.string().trim().regex(HEX_COLOR, "Некорректный HEX-цвет сферы.").optional(),
  widget_launcher_label: z.string().trim().max(60).optional(),
  widget_chips: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
  widget_allow_text_input: z.boolean().optional(),
  widget_auto_open: z.boolean().optional(),
  widget_open_delay: z.number().int().min(1).max(60).optional(),
  visual_mode: z.enum(VOICE_WIDGET_VISUAL_MODES).optional(),
  avatar_url: z
    .string()
    .trim()
    .max(600)
    .nullable()
    .optional()
    .refine(
      (value) => value === undefined || value === null || value === "" || readSafeWidgetAvatarUrl(value) !== null,
      "Некорректный URL аватара.",
    ),
  show_avatar_on_launcher: z.boolean().optional(),
  dialog_mode: z.enum(VOICE_WIDGET_DIALOG_MODES).optional(),
  allow_view_switch: z.boolean().optional(),
  bubble_style: z.enum(VOICE_WIDGET_BUBBLE_STYLES).optional(),
  sync_text_with_speech: z.boolean().optional(),
  launcher_style: z.enum(VOICE_WIDGET_LAUNCHER_STYLES).optional(),
  launcher_animation: z.enum(VOICE_WIDGET_LAUNCHER_ANIMATIONS).optional(),
  hook_enabled: z.boolean().optional(),
  hook_style: z.enum(VOICE_WIDGET_HOOK_STYLES).optional(),
  hook_text: z.string().trim().max(120).nullable().optional(),
  hook_subtext: z.string().trim().max(70).nullable().optional(),
  hook_delay_sec: z.number().int().min(0).max(30).optional(),
  hook_show_wave: z.boolean().optional(),
  hook_typing_intro: z.boolean().optional(),
  allowed_domains: z.array(z.string().trim().min(1).max(255)).max(50).optional(),
  max_session_seconds: z.number().int().min(30).max(1800).optional(),
  daily_minutes_limit: z.number().int().min(0).max(100000).optional(),
  sc_per_minute: z.number().int().min(1).max(1000).optional(),
  crm_leads_enabled: z.boolean().optional(),
  crm_pipeline_id: z.string().trim().max(64).nullable().optional(),
  crm_stage_id: z.string().trim().max(64).nullable().optional(),
  crm_dedupe_open_deal: z.boolean().optional(),
  notify_on_lead: z.boolean().optional(),
  telegram_enabled: z.boolean().nullable().optional(),
  telegram_template: z.string().max(2000).nullable().optional(),
  email_recipients: z.string().max(1000).nullable().optional(),
  email_subject: z.string().trim().max(200).nullable().optional(),
  email_template: z.string().max(4000).nullable().optional(),
  sheets_enabled: z.boolean().optional(),
  sheets_mode: z.enum(VOICE_SHEETS_MODES).optional(),
  sheets_sheet_name: z.string().trim().max(100).nullable().optional(),
  sheets_webhook_url: z.string().trim().max(600).nullable().optional(),
  ambience_preset: z.enum(VOICE_AMBIENCE_PRESETS).optional(),
  ambience_volume: z.number().int().min(0).max(100).optional(),
  foley_typing_thinking: z.boolean().optional(),
  foley_typing_notes: z.boolean().optional(),
  foley_action_click: z.boolean().optional(),
  foley_call_connect: z.boolean().optional(),
  demo: z
    .object({
      enabled: z.boolean().optional(),
      slug: z.string().trim().max(64).optional(),
      theme: z.enum(["dark", "light"]).optional(),
      accentColor: z.string().trim().regex(HEX_COLOR, "Некорректный HEX-цвет акцента демо.").optional(),
      brandName: z.string().trim().max(120).optional(),
      logoUrl: z.string().trim().max(600).nullable().optional(),
      suggestedQuestions: z.array(z.string().trim().min(1).max(120)).max(4).optional(),
      expiresAt: z.string().trim().max(64).nullable().optional(),
      maxTotalMinutes: z.number().int().min(1).max(10000).nullable().optional(),
      maxSessionMinutes: z.number().int().min(1).max(30).nullable().optional(),
      showPoweredBy: z.boolean().optional(),
      usageResetAt: z.string().trim().max(64).nullable().optional(),
    })
    .optional(),
  integrations: z
    .object({
      webhook_events: z.array(z.enum(VOICE_WEBHOOK_EVENTS)).max(10).optional(),
      analytics_goals: z
        .object({
          widget_opened: z.string().trim().max(64).optional(),
          call_started: z.string().trim().max(64).optional(),
          lead_captured: z.string().trim().max(64).optional(),
          call_ended: z.string().trim().max(64).optional(),
        })
        .optional(),
      gcal_slot_minutes: z.number().int().min(15).max(120).optional(),
      gcal_buffer_minutes: z.number().int().min(0).max(60).optional(),
      dikidi_instructions: z.string().trim().max(400).optional(),
    })
    .optional(),
});

export const voiceAgentCreateSchema = z.object({
  name: z.string().trim().min(1, "Укажите имя голосового агента.").max(120),
  system_prompt: z.string().max(32000).optional(),
  model: z.enum(modelValues).optional(),
  temperature: z.number().min(0).max(2).optional(),
  is_active: z.boolean().optional(),
  telegram_chat_id: z.string().trim().max(64).nullable().optional(),
  notify_email_enabled: z.boolean().optional(),
  notify_email_address: z.string().trim().max(320).nullable().optional(),
  amo_domain: z.string().trim().max(255).nullable().optional(),
  amo_access_token: z.string().trim().max(4000).nullable().optional(),
  amo_pipeline_id: z.string().trim().max(32).nullable().optional(),
  amo_handoff_status_id: z.string().trim().max(32).nullable().optional(),
  pipedrive_api_token: z.string().trim().max(4000).nullable().optional(),
  pipedrive_pipeline_id: z.string().trim().max(32).nullable().optional(),
  pipedrive_handoff_stage_id: z.string().trim().max(32).nullable().optional(),
  bitrix_webhook_url: z.string().trim().max(600).nullable().optional(),
  bitrix_openline_id: z.string().trim().max(64).nullable().optional(),
  bitrix_responsible_id: z.string().trim().max(32).nullable().optional(),
  bitrix_handoff_status_id: z.string().trim().max(64).nullable().optional(),
  ym_counter_id: z.string().trim().max(32).nullable().optional(),
  ga4_measurement_id: z.string().trim().max(32).nullable().optional(),
  ga4_enabled: z.boolean().optional(),
  webhook_url: z.string().trim().max(2000).nullable().optional(),
  webhook_secret: z.string().trim().max(200).nullable().optional(),
  yclients_platform: z.enum(["yclients", "altegio"]).nullable().optional(),
  yclients_company_id: z.string().trim().max(32).nullable().optional(),
  yclients_partner_token: z.string().trim().max(500).nullable().optional(),
  yclients_user_token: z.string().trim().max(500).nullable().optional(),
  dikidi_booking_url: z.string().trim().max(2000).nullable().optional(),
  stripe_currency: z.string().trim().max(16).nullable().optional(),
  stripe_secret_key: z.string().trim().max(500).nullable().optional(),
  stripe_webhook_secret: z.string().trim().max(500).nullable().optional(),
  yookassa_shop_id: z.string().trim().max(32).nullable().optional(),
  yookassa_secret_key: z.string().trim().max(500).nullable().optional(),
  prodamus_shop_url: z.string().trim().max(400).nullable().optional(),
  prodamus_secret_key: z.string().trim().max(500).nullable().optional(),
  payment_success_message: z.string().trim().max(2000).nullable().optional(),
  payment_return_url: z.string().trim().max(2000).nullable().optional(),
  config: voiceConfigInputSchema.optional(),
});

export const voiceAgentUpdateSchema = voiceAgentCreateSchema.partial().refine(
  (value) => value.name === undefined || value.name.trim().length > 0,
  { message: "Имя голосового агента не может быть пустым." },
);

export function normalizeAllowedDomain(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const withoutProtocol = trimmed.replace(/^https?:\/\//, "").split("/")[0]?.split("?")[0]?.split("#")[0]?.trim() ?? "";
  if (!withoutProtocol || /\s/.test(withoutProtocol)) return null;
  return withoutProtocol;
}

export function readVoiceConfig(row: Record<string, unknown> | null | undefined): VoiceAgentConfig {
  const source = row ?? {};
  const chips = Array.isArray(source.widget_chips)
    ? source.widget_chips
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 120))
        .slice(0, 6)
    : DEFAULT_VOICE_CONFIG.widget_chips;

  const domains = Array.isArray(source.allowed_domains)
    ? source.allowed_domains
        .filter((item): item is string => typeof item === "string")
        .map(normalizeAllowedDomain)
        .filter((item): item is string => Boolean(item))
    : DEFAULT_VOICE_CONFIG.allowed_domains;

  const voiceEngine = source.voice_engine === "openai_realtime" ? "openai_realtime" : "cascade_elevenlabs";
  const voiceProvider = source.voice_provider === "openai" ? "openai" : "elevenlabs";
  const widgetPosition = VOICE_WIDGET_POSITIONS.includes(source.widget_position as VoiceWidgetPosition)
    ? (source.widget_position as VoiceWidgetPosition)
    : DEFAULT_VOICE_CONFIG.widget_position;
  const widgetTheme = source.widget_theme === "light" ? "light" : "dark";
  const visualMode: VoiceWidgetVisualMode = source.visual_mode === "avatar" ? "avatar" : "orb";
  const dialogMode: VoiceWidgetDialogMode = source.dialog_mode === "hybrid" ? "hybrid" : "stage";
  const bubbleStyle = VOICE_WIDGET_BUBBLE_STYLES.includes(source.bubble_style as VoiceWidgetBubbleStyle)
    ? (source.bubble_style as VoiceWidgetBubbleStyle)
    : DEFAULT_VOICE_CONFIG.bubble_style;
  const launcherStyle = VOICE_WIDGET_LAUNCHER_STYLES.includes(source.launcher_style as VoiceWidgetLauncherStyle)
    ? (source.launcher_style as VoiceWidgetLauncherStyle)
    : DEFAULT_VOICE_CONFIG.launcher_style;
  const launcherAnimation = VOICE_WIDGET_LAUNCHER_ANIMATIONS.includes(
    source.launcher_animation as VoiceWidgetLauncherAnimation,
  )
    ? (source.launcher_animation as VoiceWidgetLauncherAnimation)
    : DEFAULT_VOICE_CONFIG.launcher_animation;
  const hookStyle: VoiceWidgetHookStyle = source.hook_style === "minimal" ? "minimal" : "classic";
  const sheetsMode = normalizeVoiceSheetsMode(source.sheets_mode);
  const ambiencePreset = VOICE_AMBIENCE_PRESETS.includes(source.ambience_preset as VoiceAmbiencePreset)
    ? (source.ambience_preset as VoiceAmbiencePreset)
    : DEFAULT_VOICE_CONFIG.ambience_preset;

  return {
    language: readString(source.language, DEFAULT_VOICE_CONFIG.language, 16),
    multilingual: source.multilingual !== false,
    voice_engine: voiceEngine,
    voice_provider: voiceProvider,
    voice_id: readString(source.voice_id, DEFAULT_VOICE_CONFIG.voice_id, 120),
    voice_name: readString(source.voice_name, DEFAULT_VOICE_CONFIG.voice_name, 120),
    tts_model: normalizeVoiceTtsModel(source.tts_model),
    greeting_text: readStringAllowEmpty(source.greeting_text, DEFAULT_VOICE_CONFIG.greeting_text, 1000),
    speech_rate: clampNumber(source.speech_rate, DEFAULT_VOICE_CONFIG.speech_rate, 0.7, 1.3, 2),
    voice_stability: clampNumber(source.voice_stability, DEFAULT_VOICE_CONFIG.voice_stability, 0, 1, 2),
    voice_similarity: clampNumber(source.voice_similarity, DEFAULT_VOICE_CONFIG.voice_similarity, 0, 1, 2),
    voice_style: clampNumber(source.voice_style, DEFAULT_VOICE_CONFIG.voice_style, 0, 1, 2),
    allow_interruptions: source.allow_interruptions !== false,
    silence_timeout_ms: clampInt(source.silence_timeout_ms, DEFAULT_VOICE_CONFIG.silence_timeout_ms, 500, 5000),
    idle_timeout_sec: clampInt(source.idle_timeout_sec, DEFAULT_VOICE_CONFIG.idle_timeout_sec, 10, 180),
    thinking_fillers: readThinkingFillers(source.thinking_fillers),
    backchanneling: readBackchanneling(source.backchanneling),
    silence_reengage: readSilenceReengage(source.silence_reengage),
    widget_enabled: source.widget_enabled !== false,
    widget_title: readString(source.widget_title, DEFAULT_VOICE_CONFIG.widget_title, 120),
    widget_subtitle: readStringAllowEmpty(source.widget_subtitle, DEFAULT_VOICE_CONFIG.widget_subtitle, 200),
    widget_position: widgetPosition,
    widget_theme: widgetTheme,
    widget_accent_color: readHexColor(source.widget_accent_color, DEFAULT_VOICE_CONFIG.widget_accent_color),
    widget_sphere_color: readHexColor(source.widget_sphere_color, DEFAULT_VOICE_CONFIG.widget_sphere_color),
    widget_launcher_label: readStringAllowEmpty(source.widget_launcher_label, DEFAULT_VOICE_CONFIG.widget_launcher_label, 60),
    widget_chips: chips,
    widget_allow_text_input: source.widget_allow_text_input !== false,
    widget_auto_open: source.widget_auto_open === true,
    widget_open_delay: clampInt(source.widget_open_delay, DEFAULT_VOICE_CONFIG.widget_open_delay, 1, 60),
    visual_mode: visualMode,
    avatar_url: readSafeWidgetAvatarUrl(source.avatar_url),
    show_avatar_on_launcher: source.show_avatar_on_launcher !== false,
    dialog_mode: dialogMode,
    allow_view_switch: source.allow_view_switch !== false,
    bubble_style: bubbleStyle,
    sync_text_with_speech: source.sync_text_with_speech !== false,
    launcher_style: launcherStyle,
    launcher_animation: launcherAnimation,
    hook_enabled: source.hook_enabled === true,
    hook_style: hookStyle,
    hook_text: readStringAllowEmpty(source.hook_text, DEFAULT_VOICE_CONFIG.hook_text, 120),
    hook_subtext: readStringAllowEmpty(source.hook_subtext, DEFAULT_VOICE_CONFIG.hook_subtext, 70),
    hook_delay_sec: clampInt(source.hook_delay_sec, DEFAULT_VOICE_CONFIG.hook_delay_sec, 0, 30),
    hook_show_wave: source.hook_show_wave !== false,
    hook_typing_intro: source.hook_typing_intro !== false,
    allowed_domains: [...new Set(domains)],
    max_session_seconds: clampInt(source.max_session_seconds, DEFAULT_VOICE_CONFIG.max_session_seconds, 30, 1800),
    daily_minutes_limit: clampInt(source.daily_minutes_limit, DEFAULT_VOICE_CONFIG.daily_minutes_limit, 0, 100000),
    sc_per_minute: clampInt(source.sc_per_minute, DEFAULT_VOICE_CONFIG.sc_per_minute, 1, 1000),
    crm_leads_enabled: source.crm_leads_enabled !== false,
    crm_pipeline_id: readOptionalUuid(
      source.crm_pipeline_id !== undefined
        ? source.crm_pipeline_id
        : ((source.integrations ?? source.integrations_config) as Record<string, unknown> | undefined)?.crm_pipeline_id,
    ),
    crm_stage_id: readOptionalUuid(
      source.crm_stage_id !== undefined
        ? source.crm_stage_id
        : ((source.integrations ?? source.integrations_config) as Record<string, unknown> | undefined)?.crm_stage_id,
    ),
    crm_dedupe_open_deal:
      typeof source.crm_dedupe_open_deal === "boolean"
        ? source.crm_dedupe_open_deal
        : typeof ((source.integrations ?? source.integrations_config) as Record<string, unknown> | undefined)?.crm_dedupe_open_deal === "boolean"
          ? Boolean(((source.integrations ?? source.integrations_config) as Record<string, unknown>).crm_dedupe_open_deal)
          : true,
    notify_on_lead: source.notify_on_lead !== false,
    telegram_enabled: typeof source.telegram_enabled === "boolean" ? source.telegram_enabled : null,
    telegram_template: readStringAllowEmpty(source.telegram_template, DEFAULT_VOICE_CONFIG.telegram_template, 2000),
    email_recipients: readStringAllowEmpty(source.email_recipients, DEFAULT_VOICE_CONFIG.email_recipients, 1000),
    email_subject: readStringAllowEmpty(source.email_subject, DEFAULT_VOICE_CONFIG.email_subject, 200),
    email_template: readStringAllowEmpty(source.email_template, DEFAULT_VOICE_CONFIG.email_template, 4000),
    sheets_enabled: source.sheets_enabled === true,
    sheets_mode: sheetsMode,
    sheets_sheet_name: normalizeVoiceSheetName(source.sheets_sheet_name, sheetsMode),
    sheets_webhook_url: readStringAllowEmpty(source.sheets_webhook_url, DEFAULT_VOICE_CONFIG.sheets_webhook_url, 600),
    ambience_preset: ambiencePreset,
    ambience_volume: clampInt(source.ambience_volume, DEFAULT_VOICE_CONFIG.ambience_volume, 0, 100),
    foley_typing_thinking: source.foley_typing_thinking === true,
    foley_typing_notes: source.foley_typing_notes === true,
    foley_action_click: source.foley_action_click === true,
    foley_call_connect: source.foley_call_connect === true,
    demo: readVoiceDemoConfig(source),
    integrations: readVoiceIntegrationsConfig(source.integrations ?? source.integrations_config),
  };
}

export function readVoiceDemoConfig(rowOrRaw: unknown): VoiceDemoConfig {
  const source = rowOrRaw && typeof rowOrRaw === "object" && !Array.isArray(rowOrRaw)
    ? (rowOrRaw as Record<string, unknown>)
    : {};

  // Поддерживаем как { demo: VoiceDemoConfig } (из клиента / JSON), так и колонки БД (demo_enabled, demo_slug, demo_config)
  const nestedDemo =
    source.demo && typeof source.demo === "object" && !Array.isArray(source.demo)
      ? (source.demo as Record<string, unknown>)
      : null;
  const dbConfig =
    source.demo_config && typeof source.demo_config === "object" && !Array.isArray(source.demo_config)
      ? (source.demo_config as Record<string, unknown>)
      : null;

  const raw = nestedDemo ?? dbConfig ?? {};
  const enabled =
    nestedDemo !== null
      ? raw.enabled === true
      : typeof source.demo_enabled === "boolean"
        ? source.demo_enabled
        : raw.enabled === true;

  const rawSlug =
    nestedDemo !== null
      ? raw.slug
      : typeof source.demo_slug === "string"
        ? source.demo_slug
        : raw.slug;

  const slug = typeof rawSlug === "string" ? normalizeDemoSlug(rawSlug) : "";
  const theme: VoiceDemoTheme = raw.theme === "light" ? "light" : "dark";
  const accentColor = readHexColor(raw.accentColor, DEFAULT_VOICE_DEMO_CONFIG.accentColor);
  const brandName = readStringAllowEmpty(raw.brandName, DEFAULT_VOICE_DEMO_CONFIG.brandName, 120);
  const logoUrl = readSafeLogoUrl(raw.logoUrl);

  const suggestedQuestions: string[] = [];
  const seenQuestions = new Set<string>();
  if (Array.isArray(raw.suggestedQuestions)) {
    for (const item of raw.suggestedQuestions) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().slice(0, 120);
      const key = trimmed.toLowerCase();
      if (!trimmed || seenQuestions.has(key)) continue;
      seenQuestions.add(key);
      suggestedQuestions.push(trimmed);
      if (suggestedQuestions.length >= 4) break;
    }
  }

  const expiresAt = readOptionalIsoTimestamp(raw.expiresAt);
  const usageResetAt = readOptionalIsoTimestamp(raw.usageResetAt);
  const maxTotalMinutes =
    raw.maxTotalMinutes === null
      ? null
      : raw.maxTotalMinutes === undefined
        ? DEFAULT_VOICE_DEMO_CONFIG.maxTotalMinutes
        : clampInt(raw.maxTotalMinutes, DEFAULT_VOICE_DEMO_CONFIG.maxTotalMinutes ?? 15, 1, 10000);
  const maxSessionMinutes =
    raw.maxSessionMinutes === null
      ? null
      : raw.maxSessionMinutes === undefined
        ? DEFAULT_VOICE_DEMO_CONFIG.maxSessionMinutes
        : clampInt(raw.maxSessionMinutes, DEFAULT_VOICE_DEMO_CONFIG.maxSessionMinutes ?? 5, 1, 30);

  return {
    enabled,
    slug,
    theme,
    accentColor,
    brandName,
    logoUrl,
    suggestedQuestions,
    expiresAt,
    maxTotalMinutes,
    maxSessionMinutes,
    showPoweredBy: raw.showPoweredBy !== false,
    usageResetAt,
  };
}

const SAFE_LOCAL_AVATAR_RE = /^\/assets\/avatars\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp|avif)$/i;

export function readSafeWidgetAvatarUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 600);
  if (!trimmed || /[\s\u0000-\u001f]/.test(trimmed) || trimmed.includes("..")) return null;
  if (SAFE_LOCAL_AVATAR_RE.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function readSafeLogoUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 600);
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function readOptionalIsoTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 64);
  if (!trimmed) return null;
  const ts = Date.parse(trimmed);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

function readThinkingFillers(value: unknown): VoiceThinkingFillersConfig {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const enabled = raw.enabled === true;
  const mode: VoiceThinkingFillerMode = raw.mode === "moderate" ? "moderate" : "long";
  const style: VoiceThinkingFillerStyle =
    raw.style === "friendly" || raw.style === "business" || raw.style === "calm" ? raw.style : "auto";
  const phrases: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.custom_phrases)) {
    for (const item of raw.custom_phrases) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().slice(0, 80);
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      phrases.push(trimmed);
      if (phrases.length >= 10) break;
    }
  }
  return { enabled, mode, style, custom_phrases: phrases };
}

function readBackchanneling(value: unknown): VoiceBackchannelingConfig {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const enabled = raw.enabled === true;
  const frequency: VoiceBackchannelFrequency =
    raw.frequency === "active" ? "active" : raw.frequency === "moderate" ? "moderate" : "rare";
  const style: VoiceBackchannelStyle =
    raw.style === "friendly" || raw.style === "business" || raw.style === "calm" ? raw.style : "auto";
  const phrases: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.custom_phrases)) {
    for (const item of raw.custom_phrases) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().slice(0, 80);
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      phrases.push(trimmed);
      if (phrases.length >= 10) break;
    }
  }
  return { enabled, frequency, style, custom_phrases: phrases };
}

function readSilenceReengage(value: unknown): VoiceSilenceReengageConfig {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const enabled = raw.enabled === true;
  const delay_sec = clampInt(raw.delay_sec, DEFAULT_VOICE_SILENCE_REENGAGE.delay_sec, 4, 20);
  const attemptsNum = clampInt(raw.max_attempts, DEFAULT_VOICE_SILENCE_REENGAGE.max_attempts, 1, 3);
  const max_attempts: VoiceSilenceReengageAttempts = attemptsNum === 1 ? 1 : attemptsNum === 3 ? 3 : 2;
  const mode: VoiceSilenceReengageMode = raw.mode === "phrases" ? "phrases" : "smart";
  const style: VoiceSilenceReengageStyle =
    raw.style === "friendly" || raw.style === "business" || raw.style === "calm" ? raw.style : "auto";
  const phrases: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.custom_phrases)) {
    for (const item of raw.custom_phrases) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().slice(0, 120);
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      phrases.push(trimmed);
      if (phrases.length >= 10) break;
    }
  }
  return { enabled, delay_sec, max_attempts, mode, style, custom_phrases: phrases };
}

export function normalizeVoiceModel(value: unknown): AgentModel {
  return normalizeAgentModel(value ?? DEFAULT_VOICE_AGENT_MODEL);
}

function readString(value: unknown, fallback: string, maxLength: number) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, maxLength);
  return trimmed || fallback;
}

function readStringAllowEmpty(value: unknown, fallback: string, maxLength: number) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLength);
}

function readHexColor(value: unknown, fallback: string) {
  return typeof value === "string" && HEX_COLOR.test(value.trim()) ? value.trim() : fallback;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number, precision: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const clamped = Math.min(max, Math.max(min, parsed));
  return Number(clamped.toFixed(precision));
}

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

const VOICE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readOptionalUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return VOICE_UUID_RE.test(trimmed) ? trimmed : null;
}
