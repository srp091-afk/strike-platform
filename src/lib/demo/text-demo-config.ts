import { DEFAULT_WIDGET_SETTINGS, type WidgetSettings } from "@/lib/agent-models";
import { isDemoLanguageCode, type DemoLanguageCode } from "@/lib/voice/demo-i18n";

export const DEFAULT_TEXT_DEMO_ACCENT = "#D91E48";

export const TEXT_DEMO_ACCENT_PRESETS = [
  "#D91E48",
  "#CF0234",
  "#2563EB",
  "#7C3AED",
  "#059669",
  "#EA580C",
] as const;

export const TEXT_DEMO_MAX_QUESTIONS = 4;
export const TEXT_DEMO_MAX_QUESTION_CHARS = 120;
export const TEXT_DEMO_MAX_TITLE_CHARS = 120;
export const TEXT_DEMO_MAX_SUBTITLE_CHARS = 160;
export const TEXT_DEMO_MAX_GREETING_CHARS = 1000;
export const TEXT_DEMO_MAX_MESSAGE_CHARS = 2000;
export const TEXT_DEMO_MAX_HISTORY_MESSAGES = 20;
export const TEXT_DEMO_RATE_LIMIT_PER_MIN = 20;
export const TEXT_DEMO_RATE_WINDOW_MS = 60_000;
export const TEXT_DEMO_MAX_RESPONSE_DELAY_SEC = 3;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HTTP_URL_RE = /^https?:\/\//i;
const DEFAULT_WIDGET_NEUTRAL_BG = "#171717";

export type TextDemoConfig = {
  enabled: boolean;
  slug: string;
  /** Опциональное переопределение имени (пустая строка — наследует Web Widget / имя агента). */
  title: string;
  /** Короткий подзаголовок под именем агента. */
  subtitle: string;
  /** Кастомный аватар демо-страницы (null — наследует Web Widget, если avatarCleared === false). */
  avatarUrl: string | null;
  /** Явное удаление унаследованного аватара из Web Widget. */
  avatarCleared: boolean;
  /** HEX-цвет `#RRGGBB` или пустая строка (наследование Web Widget / дефолт `#D91E48`). */
  accentColor: string;
  /** Опциональное переопределение приветствия (пустая строка — наследует Web Widget). */
  greeting: string;
  /** Быстрые стартовые вопросы (до 4). */
  suggestedQuestions: string[];
  /** Плавная пословная/символьная анимация печати ответа. */
  typingAnimation: boolean;
  /** Показывать экран выбора языка перед стартом, если не передан `?lang=`. */
  showLanguagePicker: boolean;
  /** Голосовой ввод (диктофон) с автоматическим AI-форматированием. */
  voiceInputEnabled: boolean;
  /** `null` — наследовать `widget_hide_branding`, boolean — явное переопределение. */
  hideBranding: boolean | null;
};

export const DEFAULT_TEXT_DEMO_CONFIG: TextDemoConfig = {
  enabled: false,
  slug: "",
  title: "",
  subtitle: "",
  avatarUrl: null,
  avatarCleared: false,
  accentColor: "",
  greeting: "",
  suggestedQuestions: [],
  typingAnimation: true,
  showLanguagePicker: true,
  voiceInputEnabled: true,
  hideBranding: null,
};

export type TextDemoSummary = {
  enabled: boolean;
  slug: string;
  config: TextDemoConfig;
};

export type PublicTextDemoPayload = {
  agentType: "text";
  slug: string;
  displayName: string;
  subtitle: string;
  avatarUrl: string | null;
  accentColor: string;
  greeting: string;
  suggestedQuestions: string[];
  typingAnimation: boolean;
  showLanguagePicker: boolean;
  voiceInputEnabled: boolean;
  showPoweredBy: boolean;
  responseDelaySec: number;
};

export type DemoChatMessage = {
  role: "user" | "assistant";
  content: string;
};

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function cleanString(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function cleanAvatarUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !HTTP_URL_RE.test(trimmed)) return null;
  return trimmed.slice(0, 1000);
}

/** Нормализует HEX-цвет `#RRGGBB` (верхний регистр). При невалидном значении возвращает `fallback`. */
export function normalizeTextDemoAccentColor(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

/** Очищает, обрезает и дедуплицирует список быстрых вопросов (до 4 штук). */
export function normalizeSuggestedQuestions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.replace(/\s+/g, " ").trim().slice(0, TEXT_DEMO_MAX_QUESTION_CHARS);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= TEXT_DEMO_MAX_QUESTIONS) break;
  }

  return result;
}

/**
 * Извлекает `TextDemoConfig` как из плоских колонок `agents` (`demo_enabled`, `demo_slug`, `demo_config`),
 * так и из fallback-объекта `active_channels.text_demo` до применения SQL-миграции.
 */
export function readTextDemoConfig(rawRowOrJson: unknown): TextDemoConfig {
  const root = asObject(rawRowOrJson);
  const activeChannels = asObject(root.active_channels);
  const fallbackWrap = asObject(activeChannels.text_demo);
  const hasColumns = "demo_enabled" in root || "demo_slug" in root || "demo_config" in root;

  const enabledSource = hasColumns
    ? root.demo_enabled
    : "enabled" in root
      ? root.enabled
      : fallbackWrap.enabled;

  const slugSource = hasColumns
    ? root.demo_slug
    : "slug" in root
      ? root.slug
      : fallbackWrap.slug;

  const nestedConfig = hasColumns
    ? asObject(root.demo_config)
    : "config" in fallbackWrap
      ? asObject(fallbackWrap.config)
      : Object.keys(fallbackWrap).length > 0
        ? fallbackWrap
        : root;

  const hideBrandingRaw = nestedConfig.hideBranding;
  const hideBranding =
    typeof hideBrandingRaw === "boolean" ? hideBrandingRaw : null;

  return {
    enabled: enabledSource === true,
    slug: cleanString(slugSource, 48).toLowerCase(),
    title: cleanString(nestedConfig.title, TEXT_DEMO_MAX_TITLE_CHARS),
    subtitle: cleanString(nestedConfig.subtitle, TEXT_DEMO_MAX_SUBTITLE_CHARS),
    avatarUrl: cleanAvatarUrl(nestedConfig.avatarUrl),
    avatarCleared: nestedConfig.avatarCleared === true,
    accentColor: normalizeTextDemoAccentColor(nestedConfig.accentColor, ""),
    greeting: cleanString(nestedConfig.greeting, TEXT_DEMO_MAX_GREETING_CHARS),
    suggestedQuestions: normalizeSuggestedQuestions(nestedConfig.suggestedQuestions),
    typingAnimation: nestedConfig.typingAnimation !== false,
    showLanguagePicker: nestedConfig.showLanguagePicker !== false,
    voiceInputEnabled: nestedConfig.voiceInputEnabled !== false,
    hideBranding,
  };
}

/**
 * Сливает настройки демо с фолбэками из Web Widget агента и проверяет право на White-label.
 */
export function resolvePublicTextDemoConfig(input: {
  agentName: string;
  widget: WidgetSettings;
  demo: TextDemoConfig;
  allowWhiteLabel: boolean;
  responseDelaySec?: number;
}): PublicTextDemoPayload {
  const { widget, demo } = input;
  const demoTitle = demo.title.trim();
  const widgetAgentName = widget.widget_agent_name.trim();
  const cleanAgentName = input.agentName.trim();
  const isCustomWidgetName =
    Boolean(widgetAgentName) && widgetAgentName !== DEFAULT_WIDGET_SETTINGS.widget_agent_name;

  const displayName =
    demoTitle ||
    (isCustomWidgetName ? widgetAgentName : "") ||
    cleanAgentName ||
    widgetAgentName ||
    DEFAULT_WIDGET_SETTINGS.widget_agent_name;

  const avatarUrl = demo.avatarCleared
    ? null
    : cleanAvatarUrl(demo.avatarUrl) ?? cleanAvatarUrl(widget.widget_avatar_agent);

  const demoAccent = normalizeTextDemoAccentColor(demo.accentColor, "");
  const widgetBg = normalizeTextDemoAccentColor(widget.widget_color_header_bg, "");
  const isCustomWidgetBg = Boolean(widgetBg) && widgetBg !== DEFAULT_WIDGET_NEUTRAL_BG;
  const accentColor = demoAccent || (isCustomWidgetBg ? widgetBg : DEFAULT_TEXT_DEMO_ACCENT);

  const greeting =
    demo.greeting.trim() ||
    widget.widget_greeting.trim() ||
    DEFAULT_WIDGET_SETTINGS.widget_greeting;

  const wantsHideBranding =
    demo.hideBranding !== null ? demo.hideBranding : Boolean(widget.widget_hide_branding);
  const showPoweredBy = !(wantsHideBranding && input.allowWhiteLabel);

  const rawDelay = Number(input.responseDelaySec ?? 0);
  const responseDelaySec = Number.isFinite(rawDelay)
    ? Math.min(TEXT_DEMO_MAX_RESPONSE_DELAY_SEC, Math.max(0, rawDelay))
    : 0;

  return {
    agentType: "text",
    slug: demo.slug.trim().toLowerCase(),
    displayName,
    subtitle: demo.subtitle.trim(),
    avatarUrl,
    accentColor,
    greeting,
    suggestedQuestions: normalizeSuggestedQuestions(demo.suggestedQuestions),
    typingAnimation: demo.typingAnimation !== false,
    showLanguagePicker: demo.showLanguagePicker !== false,
    voiceInputEnabled: demo.voiceInputEnabled !== false,
    showPoweredBy,
    responseDelaySec,
  };
}

/**
 * Формирует публичную ссылку `/demo/<slug>` с опциональным параметром `?lang=ru|en|sk`.
 */
export function buildTextDemoUrl(
  origin: string,
  slug: string,
  lang?: DemoLanguageCode | "auto" | null,
): string {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return "";
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  const base = `${cleanOrigin}/demo/${encodeURIComponent(cleanSlug)}`;
  if (!lang || lang === "auto" || !isDemoLanguageCode(lang)) {
    return base;
  }
  return `${base}?lang=${encodeURIComponent(lang)}`;
}

/**
 * Адаптивный шаг анимации появления текста:
 * - короткие ответы печатаются живо и приятно,
 * - длинные ответы ускоряются, чтобы не тянуться мучительно долго.
 */
export function computeRevealStep(
  totalChars: number,
  revealedChars: number,
  fullText?: string,
): { nextChars: number; intervalMs: number } {
  const safeTotal = Math.max(0, Math.floor(totalChars));
  const safeCurrent = Math.max(0, Math.min(safeTotal, Math.floor(revealedChars)));
  if (safeCurrent >= safeTotal) {
    return { nextChars: safeTotal, intervalMs: 24 };
  }

  let step: number;
  let intervalMs: number;

  if (safeTotal <= 120) {
    step = 2;
    intervalMs = 28;
  } else if (safeTotal <= 400) {
    step = 5;
    intervalMs = 24;
  } else {
    step = 10;
    intervalMs = 20;
  }

  let nextChars = Math.min(safeTotal, safeCurrent + step);

  if (fullText && nextChars < safeTotal) {
    const lookaheadEnd = Math.min(safeTotal, nextChars + 4);
    for (let i = nextChars; i < lookaheadEnd; i += 1) {
      const ch = fullText[i];
      if (ch === " " || ch === "\n" || ch === "\t") {
        nextChars = i + 1;
        break;
      }
    }
  }

  return { nextChars: Math.min(safeTotal, nextChars), intervalMs };
}

/**
 * Санитизирует историю сообщений публичного демо-чата.
 * Возвращает `null`, если массив пуст или последнее сообщение не от `user`.
 */
export function sanitizeDemoChatMessages(
  value: unknown,
  opts?: { maxMessages?: number; maxMessageChars?: number },
): DemoChatMessage[] | null {
  if (!Array.isArray(value)) return null;
  const maxMessages = Math.max(1, opts?.maxMessages ?? TEXT_DEMO_MAX_HISTORY_MESSAGES);
  const maxMessageChars = Math.max(1, opts?.maxMessageChars ?? TEXT_DEMO_MAX_MESSAGE_CHARS);

  const cleaned: DemoChatMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    const role = record.role === "user" ? "user" : record.role === "assistant" ? "assistant" : null;
    if (!role || typeof record.content !== "string") return null;
    const content = record.content.trim().slice(0, maxMessageChars);
    if (!content) continue;
    cleaned.push({ role, content });
  }

  const sliced = cleaned.slice(-maxMessages);
  if (sliced.length === 0 || sliced[sliced.length - 1]!.role !== "user") {
    return null;
  }
  return sliced;
}

export type RateLimitCheckResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
};

/**
 * Скользящее окно ограничения частоты запросов в памяти (по IP или sessionId).
 */
export function createSlidingWindowRateLimiter(options: {
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
}) {
  const maxRequests = Math.max(1, options.maxRequests);
  const windowMs = Math.max(1000, options.windowMs);
  const maxKeys = Math.max(100, options.maxKeys ?? 5000);
  const buckets = new Map<string, number[]>();

  function prune(nowMs: number) {
    if (buckets.size <= maxKeys) return;
    for (const [key, timestamps] of buckets) {
      const fresh = timestamps.filter((t) => nowMs - t < windowMs);
      if (fresh.length === 0) buckets.delete(key);
      else buckets.set(key, fresh);
    }
  }

  return {
    check(key: string, nowMs = Date.now()): RateLimitCheckResult {
      const cleanKey = key.trim() || "anonymous";
      const recent = (buckets.get(cleanKey) ?? []).filter((t) => nowMs - t < windowMs);

      if (recent.length >= maxRequests) {
        const oldest = recent[0] ?? nowMs;
        const retryAfterMs = Math.max(1000, windowMs - (nowMs - oldest));
        buckets.set(cleanKey, recent);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      recent.push(nowMs);
      buckets.set(cleanKey, recent);
      prune(nowMs);

      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - recent.length),
        retryAfterSec: 0,
      };
    },
  };
}
