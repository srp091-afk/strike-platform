import { emptyAnalytics } from "@/lib/sites/quiz-schema";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STORAGE_PUBLIC_PATH = /^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/;

export const TRANSFER_RATE_LIMIT_PER_HOUR = 15;
export const TRANSFER_RATE_WINDOW_MS = 60 * 60 * 1000;

export type ParsedInternalStorageUrl = {
  bucket: string;
  path: string;
  origin: string;
};

export type SourceSiteRow = {
  id: string;
  user_id: string;
  slug: string;
  title: string;
  subtitle?: string | null;
  site_type?: string | null;
  subdomain?: string | null;
  custom_domain?: string | null;
  domain_status?: string | null;
  status?: string | null;
  theme_config?: unknown;
  draft_schema?: unknown;
  published_schema?: unknown;
  published_at?: string | null;
  analytics_config?: unknown;
  seo_config?: unknown;
  agent_id?: string | null;
  capture_mode?: string | null;
  welcome_message?: string | null;
  success_message?: string | null;
  bullets?: unknown;
  image_url?: string | null;
  views_count?: number | null;
  starts_count?: number | null;
  leads_count?: number | null;
};

export type ClonedSiteInsertPayload = {
  id?: string;
  user_id: string;
  slug: string;
  title: string;
  subtitle: string;
  site_type: string;
  subdomain: string;
  custom_domain: null;
  domain_status: "subdomain_only";
  status: "draft";
  theme_config: unknown;
  draft_schema: unknown;
  published_schema: null;
  published_at: null;
  analytics_config: unknown;
  seo_config: unknown;
  agent_id: null;
  capture_mode: string;
  welcome_message: string;
  success_message: string;
  bullets: unknown;
  image_url?: string | null;
  views_count: 0;
  starts_count: 0;
  leads_count: 0;
};

export type BuildClonedSiteOptions = {
  newSiteId?: string;
  recipientUserId: string;
  newSlug: string;
  includeIntegrations: boolean;
  urlMap?: Record<string, string>;
};

export type TransferRateLimiter = Map<string, number[]>;

/** Нормализует и проверяет email получателя. Возвращает lowercase string или null. */
export function normalizeRecipientEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > 254) return null;
  if (!EMAIL_PATTERN.test(normalized)) return null;
  return normalized;
}

/** Определяет, относится ли URL к публичному Supabase Storage нашего проекта. */
export function parseInternalStorageUrl(value: string, supabaseOrigin?: string): ParsedInternalStorageUrl | null {
  const trimmed = value.trim();
  if (!trimmed || (!trimmed.startsWith("https://") && !trimmed.startsWith("http://"))) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const match = STORAGE_PUBLIC_PATH.exec(parsed.pathname);
  if (!match) return null;

  const expectedOrigin = normalizeOrigin(supabaseOrigin);
  if (expectedOrigin) {
    if (parsed.origin !== expectedOrigin) return null;
  } else if (!isDefaultSupabaseHost(parsed.hostname)) {
    return null;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(match[2]);
  } catch {
    decodedPath = match[2];
  }
  const bucket = match[1];
  const path = decodedPath.replace(/^\/+/, "");
  if (!bucket || !path) return null;

  return {
    bucket,
    path,
    origin: parsed.origin,
  };
}

export function isInternalStorageUrl(value: string, supabaseOrigin?: string): boolean {
  return parseInternalStorageUrl(value, supabaseOrigin) !== null;
}

/** Рекурсивно собирает все уникальные внутренние URL Storage из схемы и конфигов сайта. */
export function collectInternalMediaUrls(
  payload: unknown,
  options?: { supabaseOrigin?: string },
): string[] {
  const found = new Set<string>();
  const visiting = new WeakSet<object>();

  function walk(node: unknown) {
    if (typeof node === "string") {
      if (isInternalStorageUrl(node, options?.supabaseOrigin)) {
        found.add(node.trim());
      }
      return;
    }
    if (!node || typeof node !== "object") return;
    if (visiting.has(node)) return;
    visiting.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    for (const value of Object.values(node as Record<string, unknown>)) {
      walk(value);
    }
  }

  walk(payload);
  return Array.from(found);
}

/** Глубоко клонирует значение без общих ссылок и подменяет внутренние URL по urlMap. */
export function rewriteMediaUrls<T>(payload: T, urlMap: Record<string, string>): T {
  const hasMap = Object.keys(urlMap).length > 0;
  const active = new WeakSet<object>();

  function cloneNode(node: unknown): unknown {
    if (typeof node === "string") {
      if (!hasMap) return node;
      const trimmed = node.trim();
      if (Object.prototype.hasOwnProperty.call(urlMap, node)) return urlMap[node];
      if (Object.prototype.hasOwnProperty.call(urlMap, trimmed)) return urlMap[trimmed];
      return node;
    }
    if (node === null || typeof node !== "object") {
      return node;
    }
    if (node instanceof Date) {
      return new Date(node.getTime());
    }
    if (active.has(node)) {
      return null;
    }
    active.add(node);
    try {
      if (Array.isArray(node)) {
        return node.map((item) => cloneNode(item));
      }
      const next: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (value === undefined) continue;
        next[key] = cloneNode(value);
      }
      return next;
    } finally {
      active.delete(node);
    }
  }

  return cloneNode(payload) as T;
}

/**
 * Формирует независимую черновую копию сайта для получателя.
 * Всегда сбрасывает: владельца, slug/subdomain, домен, публикацию, счётчики, AI-агента и Google Таблицы.
 * При includeIntegrations === false дополнительно очищает Telegram, Email-уведомления и аналитику/пиксели.
 */
export function buildClonedSitePayload(
  sourceSite: SourceSiteRow,
  options: BuildClonedSiteOptions,
): ClonedSiteInsertPayload {
  const urlMap = options.urlMap ?? {};

  const clonedDraftSchema = sanitizeDraftIntegrations(
    rewriteMediaUrls(sourceSite.draft_schema ?? null, urlMap),
    options.includeIntegrations,
  );

  const clonedThemeConfig = rewriteMediaUrls(sourceSite.theme_config ?? {}, urlMap);
  const clonedSeoConfig = rewriteMediaUrls(sourceSite.seo_config ?? {}, urlMap);
  const clonedBulletsRaw = rewriteMediaUrls(sourceSite.bullets ?? {}, urlMap);
  const clonedBullets = isPlainRecord(clonedBulletsRaw)
    ? { ...clonedBulletsRaw, status: "draft" }
    : clonedBulletsRaw;

  const clonedAnalytics = options.includeIntegrations
    ? rewriteMediaUrls(sourceSite.analytics_config ?? emptyAnalytics(), urlMap)
    : emptyAnalytics();

  const payload: ClonedSiteInsertPayload = {
    ...(options.newSiteId ? { id: options.newSiteId } : {}),
    user_id: options.recipientUserId,
    slug: options.newSlug,
    title: typeof sourceSite.title === "string" ? sourceSite.title.slice(0, 160) : "",
    subtitle: typeof sourceSite.subtitle === "string" ? sourceSite.subtitle.slice(0, 280) : "",
    site_type: typeof sourceSite.site_type === "string" && sourceSite.site_type ? sourceSite.site_type : "quiz",
    subdomain: options.newSlug,
    custom_domain: null,
    domain_status: "subdomain_only",
    status: "draft",
    theme_config: clonedThemeConfig,
    draft_schema: clonedDraftSchema,
    published_schema: null,
    published_at: null,
    analytics_config: clonedAnalytics,
    seo_config: clonedSeoConfig,
    agent_id: null,
    capture_mode: typeof sourceSite.capture_mode === "string" && sourceSite.capture_mode ? sourceSite.capture_mode : "quiz",
    welcome_message: typeof sourceSite.welcome_message === "string" ? sourceSite.welcome_message : "",
    success_message: typeof sourceSite.success_message === "string" ? sourceSite.success_message : "",
    bullets: clonedBullets,
    views_count: 0,
    starts_count: 0,
    leads_count: 0,
  };

  if ("image_url" in sourceSite) {
    const rawImage = typeof sourceSite.image_url === "string" ? sourceSite.image_url : null;
    payload.image_url = rawImage ? rewriteMediaUrls(rawImage, urlMap) : null;
  }

  return payload;
}

export function isMissingSiteTransfersTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  if (record.code === "42P01" || record.code === "PGRST205") return true;
  const text = `${String(record.message ?? "")} ${String(record.details ?? "")} ${String(record.hint ?? "")}`.toLowerCase();
  return text.includes("site_transfers") && (text.includes("does not exist") || text.includes("schema cache") || text.includes("could not find"));
}

export function createTransferRateLimiter(): TransferRateLimiter {
  return new Map<string, number[]>();
}

export function checkTransferRateLimit(
  limiter: TransferRateLimiter,
  key: string,
  nowMs = Date.now(),
  limit = TRANSFER_RATE_LIMIT_PER_HOUR,
  windowMs = TRANSFER_RATE_WINDOW_MS,
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const cutoff = nowMs - windowMs;
  const recent = (limiter.get(key) ?? []).filter((stamp) => stamp > cutoff);
  if (recent.length >= limit) {
    limiter.set(key, recent);
    const oldest = recent[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  recent.push(nowMs);
  limiter.set(key, recent);
  return {
    allowed: true,
    remaining: Math.max(0, limit - recent.length),
    retryAfterSeconds: 0,
  };
}

function sanitizeDraftIntegrations(schema: unknown, includeIntegrations: boolean): unknown {
  if (!isPlainRecord(schema)) return schema;
  const integrationsRaw = schema.integrations;
  const next = { ...schema };

  const emptyGoogleSheets = {
    enabled: false,
    webhookUrl: "",
    mode: "new_sheet",
    sheetName: "",
  };
  const emptyTelegram = {
    enabled: false,
    chatId: "",
    template: "",
  };
  const emptyEmail = {
    enabled: false,
    recipients: "",
    subject: "",
    template: "",
  };

  if (includeIntegrations && isPlainRecord(integrationsRaw)) {
    next.integrations = {
      ...integrationsRaw,
      googleSheets: emptyGoogleSheets,
    };
  } else if ("integrations" in schema) {
    next.integrations = {
      telegram: emptyTelegram,
      email: emptyEmail,
      googleSheets: emptyGoogleSheets,
    };
  }

  if (!includeIntegrations) {
    delete next.customHeadCode;
    delete next.customFooterCode;
  }

  return next;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeOrigin(origin?: string): string {
  if (!origin) return "";
  try {
    return new URL(origin).origin;
  } catch {
    return "";
  }
}

function isDefaultSupabaseHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower.endsWith(".supabase.co") ||
    lower.endsWith(".supabase.in") ||
    lower === "localhost" ||
    lower === "127.0.0.1"
  );
}
