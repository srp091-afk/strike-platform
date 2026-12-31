export const CLIENT_ERROR_MAX_BODY_BYTES = 16 * 1024;
export const CLIENT_ERROR_MAX_MESSAGE = 500;
export const CLIENT_ERROR_MAX_NAME = 120;
export const CLIENT_ERROR_MAX_STACK = 3000;
export const CLIENT_ERROR_MAX_COMPONENT_STACK = 2000;
export const CLIENT_ERROR_MAX_DIGEST = 120;
export const CLIENT_ERROR_MAX_URL = 500;
export const CLIENT_ERROR_RATE_LIMIT_MAX = 10;
export const CLIENT_ERROR_RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMITER_MAX_USERS = 2000;

export const CLIENT_ERROR_SOURCES = [
  "error-boundary",
  "window-error",
  "unhandled-rejection",
] as const;

export type ClientErrorSource = (typeof CLIENT_ERROR_SOURCES)[number];

export type SanitizedClientError = {
  source: ClientErrorSource;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  digest: string;
  url: string;
};

function stripControlChars(value: string, preserveNewlines: boolean): string {
  if (preserveNewlines) {
    return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  }
  return value.replace(/[\u0000-\u001F\u007F]/g, " ");
}

function cleanString(raw: unknown, maxLen: number, preserveNewlines = false): string {
  if (typeof raw !== "string") return "";
  const cleaned = stripControlChars(raw, preserveNewlines).trim();
  if (!cleaned) return "";
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeSource(raw: unknown): ClientErrorSource {
  if (typeof raw === "string" && (CLIENT_ERROR_SOURCES as readonly string[]).includes(raw)) {
    return raw as ClientErrorSource;
  }
  return "window-error";
}

export function shouldIgnoreClientError(message: string, name?: string | null): boolean {
  const safeName = typeof name === "string" ? name.trim() : "";
  const safeMessage = typeof message === "string" ? message.trim() : "";
  if (safeName === "AbortError" || /\bAbortError\b/i.test(safeMessage)) {
    return true;
  }
  if (/ResizeObserver loop/i.test(safeMessage)) {
    return true;
  }
  return false;
}

export function sanitizeClientErrorPayload(input: unknown): SanitizedClientError | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const obj = input as Record<string, unknown>;

  const message = cleanString(obj.message, CLIENT_ERROR_MAX_MESSAGE, false);
  if (!message) return null;

  const name = cleanString(obj.name, CLIENT_ERROR_MAX_NAME, false) || "Error";
  if (shouldIgnoreClientError(message, name)) return null;

  const source = normalizeSource(obj.source);
  const stack = cleanString(obj.stack, CLIENT_ERROR_MAX_STACK, true);
  const componentStack = cleanString(obj.componentStack, CLIENT_ERROR_MAX_COMPONENT_STACK, true);
  const digest = cleanString(obj.digest, CLIENT_ERROR_MAX_DIGEST, false);
  const url = cleanString(obj.url, CLIENT_ERROR_MAX_URL, false);

  return {
    source,
    name,
    message,
    stack,
    componentStack,
    digest,
    url,
  };
}

export function createClientErrorRateLimiter(
  maxPerWindow = CLIENT_ERROR_RATE_LIMIT_MAX,
  windowMs = CLIENT_ERROR_RATE_LIMIT_WINDOW_MS,
) {
  const buckets = new Map<string, number[]>();

  function prune(nowMs: number) {
    const cutoff = nowMs - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) buckets.delete(key);
      else buckets.set(key, kept);
    }
  }

  return {
    check(userId: string, nowMs: number = Date.now()): boolean {
      const key = userId.trim();
      if (!key) return false;

      if (buckets.size > RATE_LIMITER_MAX_USERS) {
        prune(nowMs);
        if (buckets.size > RATE_LIMITER_MAX_USERS) {
          const oldest = buckets.keys().next().value;
          if (oldest) buckets.delete(oldest);
        }
      }

      const cutoff = nowMs - windowMs;
      const existing = buckets.get(key) ?? [];
      const active = existing.filter((ts) => ts > cutoff);
      if (active.length >= maxPerWindow) {
        buckets.set(key, active);
        return false;
      }
      active.push(nowMs);
      buckets.set(key, active);
      return true;
    },
  };
}

function toSingleLine(value: string): string {
  return value.replace(/\r?\n+/g, " | ").replace(/\s+/g, " ").trim();
}

export function formatClientErrorLogLine(params: {
  timestampIso: string;
  userId: string;
  payload: SanitizedClientError;
}): string {
  const { timestampIso, userId, payload } = params;
  const parts = [
    `[CLIENT_ERROR] ${timestampIso}`,
    `user=${userId}`,
    `source=${payload.source}`,
    `url=${toSingleLine(payload.url) || "-"}`,
    `digest=${toSingleLine(payload.digest) || "-"}`,
    `name=${toSingleLine(payload.name) || "Error"}`,
    `msg=${toSingleLine(payload.message)}`,
  ];
  if (payload.stack) {
    parts.push(`stack=${toSingleLine(payload.stack)}`);
  }
  if (payload.componentStack) {
    parts.push(`componentStack=${toSingleLine(payload.componentStack)}`);
  }
  return parts.join(" ");
}
