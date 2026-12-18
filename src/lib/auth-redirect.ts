export const DEFAULT_PRODUCTION_ORIGIN = "https://www.strikeplatform.io";

const CONTROL_CHARS_RE = /[\r\n\t\0]/;

export function isLocalHostname(hostname: string): boolean {
  let clean = hostname.trim().toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  clean = clean.replace(/\.+$/, "");
  return (
    clean === "localhost" ||
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "0.0.0.0" ||
    clean.endsWith(".localhost")
  );
}

export function parseValidOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function classifyOrigin(origin: string | null): { publicOrigin: string | null; localOrigin: string | null } {
  if (!origin) return { publicOrigin: null, localOrigin: null };
  try {
    const parsed = new URL(origin);
    if (isLocalHostname(parsed.hostname)) {
      return { publicOrigin: null, localOrigin: origin };
    }
    return { publicOrigin: origin, localOrigin: null };
  } catch {
    return { publicOrigin: null, localOrigin: null };
  }
}

function parseHeaderOrigin(request: { url: string; headers: Headers }): string | null {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? "";
  const hostHeader = request.headers.get("host")?.split(",")[0]?.trim() ?? "";
  const candidateHost = forwardedHost || hostHeader;

  if (
    !candidateHost ||
    CONTROL_CHARS_RE.test(candidateHost) ||
    /[\s/\\@?#]/.test(candidateHost)
  ) {
    return null;
  }

  const rawProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() ?? "";
  let proto: "http" | "https";
  if (rawProto === "http" || rawProto === "https") {
    proto = rawProto;
  } else {
    // Determine whether candidateHost is local before picking default protocol.
    let probeHost = candidateHost;
    try {
      probeHost = new URL(`http://${candidateHost}`).hostname;
    } catch {
      return null;
    }
    if (!isLocalHostname(probeHost)) {
      proto = "https";
    } else {
      const reqOrigin = parseValidOrigin(request.url);
      proto = reqOrigin?.startsWith("https://") ? "https" : "http";
    }
  }

  try {
    const parsed = new URL(`${proto}://${candidateHost}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash ||
      !parsed.hostname
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveAuthOrigin(
  request: { url: string; headers: Headers },
  options?: { env?: Record<string, string | undefined>; nodeEnv?: string },
): string {
  const env = options?.env ?? process.env;
  const nodeEnv = options?.nodeEnv ?? env.NODE_ENV ?? "production";

  const envCandidates = [
    parseValidOrigin(env.NEXT_PUBLIC_APP_URL),
    parseValidOrigin(env.NEXT_PUBLIC_SITE_URL),
  ];

  let configuredPublicOrigin: string | null = null;
  let configuredLocalOrigin: string | null = null;
  for (const candidate of envCandidates) {
    const { publicOrigin, localOrigin } = classifyOrigin(candidate);
    if (!configuredPublicOrigin && publicOrigin) configuredPublicOrigin = publicOrigin;
    if (!configuredLocalOrigin && localOrigin) configuredLocalOrigin = localOrigin;
  }

  const { publicOrigin: headerPublicOrigin, localOrigin: headerLocalOrigin } = classifyOrigin(
    parseHeaderOrigin(request),
  );
  const { publicOrigin: requestPublicOrigin, localOrigin: requestLocalOrigin } = classifyOrigin(
    parseValidOrigin(request.url),
  );

  if (nodeEnv === "development") {
    return (
      headerPublicOrigin ??
      headerLocalOrigin ??
      requestPublicOrigin ??
      requestLocalOrigin ??
      configuredLocalOrigin ??
      configuredPublicOrigin ??
      "http://localhost:3000"
    );
  }

  return (
    configuredPublicOrigin ??
    headerPublicOrigin ??
    requestPublicOrigin ??
    DEFAULT_PRODUCTION_ORIGIN
  );
}

export function safeNextPath(
  rawNext: string | null | undefined,
  allowedOrigin?: string,
  fallback = "/",
): string {
  if (!rawNext) return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed) || trimmed.includes("\\")) {
    return fallback;
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
      return fallback;
    }
    try {
      const parsed = new URL(trimmed, "https://strikeplatform.invalid");
      if (parsed.origin !== "https://strikeplatform.invalid") return fallback;
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return fallback;
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    if (!allowedOrigin) return fallback;
    const validAllowedOrigin = parseValidOrigin(allowedOrigin);
    if (!validAllowedOrigin) return fallback;
    try {
      const parsed = new URL(trimmed);
      const allowedHostIsLocal = isLocalHostname(new URL(validAllowedOrigin).hostname);
      if (parsed.origin !== validAllowedOrigin) return fallback;
      if (!allowedHostIsLocal && isLocalHostname(parsed.hostname)) return fallback;
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return fallback;
    }
  }

  return fallback;
}

export function buildAuthRedirectUrl(
  request: { url: string; headers: Headers },
  pathOrQuery: string,
  options?: { env?: Record<string, string | undefined>; nodeEnv?: string },
): URL {
  const origin = resolveAuthOrigin(request, options);
  const safePath = safeNextPath(pathOrQuery, origin, "/");
  return new URL(safePath, origin);
}

export function classifyAuthErrorCode(
  error: { message?: string | null; code?: string | null } | string | null | undefined,
): string {
  const code = (typeof error === "object" && error ? error.code ?? "" : "").toLowerCase();
  const message = (
    typeof error === "string" ? error : (error?.message ?? "")
  ).toLowerCase();
  const combined = `${code} ${message}`;

  if (
    /otp_expired|expired|invalid|already|used|access_denied|not found/.test(combined)
  ) {
    return "expired_link";
  }

  if (/code verifier|pkce/.test(combined)) {
    return "pkce_mismatch";
  }

  return "confirm_failed";
}

export function formatAuthErrorMessage(rawError: string | null | undefined): string | null {
  if (!rawError) return null;
  const trimmed = rawError.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();

  if (lower === "no_code" || lower === "no_token") {
    return "Ссылка недействительна или устарела. Запросите новую.";
  }

  if (
    lower === "expired_link" ||
    lower === "otp_expired" ||
    /expired|invalid|already|used|otp_expired|access_denied/.test(lower)
  ) {
    return "Ссылка подтверждения устарела или уже была использована. Войдите в аккаунт или запросите новое письмо.";
  }

  if (lower === "pkce_mismatch" || /code verifier|pkce/.test(lower)) {
    return "Откройте ссылку в том же браузере, где запрашивали вход, или запросите новую ссылку.";
  }

  if (lower === "confirm_failed") {
    return "Не удалось подтвердить почту. Попробуйте войти снова или запросите новую ссылку.";
  }

  return trimmed;
}
