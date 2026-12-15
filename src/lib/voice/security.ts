import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import { normalizeAllowedDomain } from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_TOKEN_TTL_SEC = 300;
const MAX_TOKEN_TTL_SEC = 1860; // max_session_seconds (1800) + небольшой буфер на завершение последней реплики

export type VoiceSessionTokenPayload = {
  sid: string;
  aid: string;
  org: string;
  iat: number;
  exp: number;
  src?: "widget" | "demo";
  dslug?: string;
  max?: number;
  lang?: string;
};

let cachedFallbackSecret: Buffer | null = null;

function getTokenSecret(): Buffer {
  const explicit = process.env.VOICE_SESSION_SECRET?.trim();
  if (explicit) return Buffer.from(explicit, "utf8");

  if (!cachedFallbackSecret) {
    const seed =
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim() ||
      "strike-voice-dev-fallback-secret";
    cachedFallbackSecret = createHash("sha256").update(`strike:voice:session:v1:${seed}`).digest();
  }
  return cachedFallbackSecret;
}

export function parseUrlHost(raw: string | null | undefined): { host: string; hostname: string } | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return {
      host: parsed.host.toLowerCase(),
      hostname: parsed.hostname.toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function platformHosts(requestHostHeader: string | null | undefined): Set<string> {
  const hosts = new Set<string>();
  const ownRaw = requestHostHeader?.split(",")[0]?.trim();
  const own = parseUrlHost(ownRaw);
  if (own) {
    hosts.add(own.host);
    hosts.add(own.hostname);
  }

  const siteUrl = parseUrlHost(process.env.NEXT_PUBLIC_SITE_URL);
  if (siteUrl) {
    hosts.add(siteUrl.host);
    hosts.add(siteUrl.hostname);
  }

  if (process.env.NODE_ENV === "development") {
    hosts.add("localhost");
    hosts.add("127.0.0.1");
  }

  return hosts;
}

export function isPlatformHost(
  candidate: { host: string; hostname: string },
  knownPlatformHosts: Set<string>,
): boolean {
  return knownPlatformHosts.has(candidate.host) || knownPlatformHosts.has(candidate.hostname);
}

/**
 * Проверяет, соответствует ли домен/хост одному из шаблонов allowed_domains:
 * - точное совпадение (`example.com` или `example.com:3000`)
 * - wildcard-поддомены (`*.example.com` -> `app.example.com`, `a.b.example.com`)
 */
export function matchesAllowedDomain(
  candidate: { host: string; hostname: string },
  allowedDomains: readonly string[],
): boolean {
  for (const rawPattern of allowedDomains) {
    const pattern = normalizeAllowedDomain(rawPattern);
    if (!pattern) continue;

    if (pattern.startsWith("*.")) {
      const base = pattern.slice(2).split(":")[0];
      if (!base) continue;
      if (candidate.hostname.endsWith(`.${base}`) && candidate.hostname.length > base.length + 1) {
        return true;
      }
      continue;
    }

    if (pattern.includes(":")) {
      if (candidate.host === pattern) return true;
    } else if (candidate.hostname === pattern) {
      return true;
    }
  }
  return false;
}

export type DomainGuardResult =
  | { ok: true; originHost: string; isPlatform: boolean }
  | { ok: false; status: number; error: string };

/**
 * Проверяет Origin / Referer (и опциональный embedOrigin из iframe) против allowed_domains агента.
 * Правило при пустом allowed_domains: разрешается только origin самой платформы STRIKE.
 */
export function verifyVoiceRequestDomain(input: {
  request: NextRequest;
  allowedDomains: readonly string[];
  embedOrigin?: string | null;
}): DomainGuardResult {
  const { request, allowedDomains, embedOrigin } = input;
  const ownHosts = platformHosts(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");
  const source = parseUrlHost(originHeader ?? refererHeader);

  if (!source) {
    return { ok: false, status: 403, error: "Доступ запрещён: не определён источник запроса." };
  }

  const sourceIsPlatform = isPlatformHost(source, ownHosts);
  const sourceAllowed = sourceIsPlatform || matchesAllowedDomain(source, allowedDomains);

  if (!sourceAllowed) {
    return {
      ok: false,
      status: 403,
      error: "Домен не входит в список разрешённых для этого голосового виджета.",
    };
  }

  // Если виджет встроен в iframe на стороннем сайте, проверяем также домен родительской страницы.
  if (embedOrigin) {
    const embedParsed = parseUrlHost(embedOrigin);
    if (!embedParsed) {
      return { ok: false, status: 403, error: "Некорректный origin встраивания." };
    }
    const embedIsPlatform = isPlatformHost(embedParsed, ownHosts);
    const embedAllowed = embedIsPlatform || matchesAllowedDomain(embedParsed, allowedDomains);
    if (!embedAllowed) {
      return {
        ok: false,
        status: 403,
        error:
          allowedDomains.length === 0
            ? "Виджет работает только на домене STRIKE, пока не добавлены разрешённые домены."
            : "Домен сайта не разрешён в настройках виджета.",
      };
    }
    return { ok: true, originHost: embedParsed.host, isPlatform: embedIsPlatform };
  }

  return { ok: true, originHost: source.host, isPlatform: sourceIsPlatform };
}

/**
 * Выдаёт краткоживущий подписанный токен голосовой сессии (HMAC-SHA256).
 */
export function signVoiceSessionToken(input: {
  sessionId: string;
  agentId: string;
  originHost: string;
  ttlSeconds?: number;
  source?: "widget" | "demo";
  demoSlug?: string | null;
  maxSessionSeconds?: number;
  lang?: string | null;
}): { token: string; expiresAt: number } {
  const now = Date.now();
  const ttlSec = Math.min(MAX_TOKEN_TTL_SEC, Math.max(30, Math.round(input.ttlSeconds ?? DEFAULT_TOKEN_TTL_SEC)));
  const exp = now + ttlSec * 1000;
  const cleanLang = typeof input.lang === "string" ? input.lang.trim().toLowerCase() : "";

  const payload: VoiceSessionTokenPayload = {
    sid: input.sessionId,
    aid: input.agentId,
    org: input.originHost.toLowerCase(),
    iat: now,
    exp,
    ...(input.source ? { src: input.source } : {}),
    ...(input.demoSlug ? { dslug: input.demoSlug } : {}),
    ...(typeof input.maxSessionSeconds === "number" && Number.isFinite(input.maxSessionSeconds)
      ? { max: Math.max(15, Math.round(input.maxSessionSeconds)) }
      : {}),
    ...(/^[a-z]{2}$/.test(cleanLang) ? { lang: cleanLang } : {}),
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", getTokenSecret()).update(encoded).digest("hex");

  return { token: `${encoded}.${signature}`, expiresAt: exp };
}

export function verifyVoiceSessionToken(
  token: string | null | undefined,
  options?: { graceSeconds?: number },
):
  | { ok: true; payload: VoiceSessionTokenPayload }
  | { ok: false; status: number; error: string } {
  if (!token || typeof token !== "string") {
    return { ok: false, status: 401, error: "Отсутствует токен голосовой сессии." };
  }

  const parts = token.trim().split(".");
  if (parts.length !== 2) {
    return { ok: false, status: 401, error: "Некорректный токен голосовой сессии." };
  }

  const [encoded, signature] = parts;
  if (!encoded || !signature) {
    return { ok: false, status: 401, error: "Некорректный токен голосовой сессии." };
  }

  const expectedHex = createHmac("sha256", getTokenSecret()).update(encoded).digest("hex");
  const given = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expectedHex, "utf8");

  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return { ok: false, status: 401, error: "Подпись токена голосовой сессии недействительна." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, status: 401, error: "Повреждённый токен голосовой сессии." };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, status: 401, error: "Некорректный payload токена." };
  }

  const record = parsed as Record<string, unknown>;
  const sid = typeof record.sid === "string" ? record.sid : "";
  const aid = typeof record.aid === "string" ? record.aid : "";
  const org = typeof record.org === "string" ? record.org : "";
  const iat = Number(record.iat);
  const exp = Number(record.exp);

  if (!UUID_PATTERN.test(sid) || !UUID_PATTERN.test(aid) || !org || !Number.isFinite(iat) || !Number.isFinite(exp)) {
    return { ok: false, status: 401, error: "Некорректные поля токена сессии." };
  }

  const graceMs =
    typeof options?.graceSeconds === "number" && Number.isFinite(options.graceSeconds) && options.graceSeconds > 0
      ? options.graceSeconds * 1000
      : 0;

  if (Date.now() > exp + graceMs) {
    return { ok: false, status: 401, error: "Время голосовой сессии истекло." };
  }

  const src = record.src === "demo" ? "demo" : record.src === "widget" ? "widget" : undefined;
  const dslug = typeof record.dslug === "string" && record.dslug.trim() ? record.dslug.trim() : undefined;
  const maxRaw = Number(record.max);
  const max = Number.isFinite(maxRaw) && maxRaw > 0 ? Math.round(maxRaw) : undefined;
  const langRaw = typeof record.lang === "string" ? record.lang.trim().toLowerCase() : "";
  const lang = /^[a-z]{2}$/.test(langRaw) ? langRaw : undefined;

  return {
    ok: true,
    payload: {
      sid,
      aid,
      org,
      iat,
      exp,
      ...(src ? { src } : {}),
      ...(dslug ? { dslug } : {}),
      ...(max ? { max } : {}),
      ...(lang ? { lang } : {}),
    },
  };
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header && /^Bearer\s+/i.test(header)) {
    return header.replace(/^Bearer\s+/i, "").trim() || null;
  }
  return request.headers.get("x-voice-token")?.trim() || null;
}

/**
 * Формирует директиву CSP frame-ancestors для iframe /widget/voice/[id].
 * При пустом allowed_domains разрешает встраивание только в рамках самой платформы ('self').
 */
export function buildFrameAncestorsCsp(allowedDomains: readonly string[]): string {
  const sources = new Set<string>(["'self'"]);

  const siteUrl = parseUrlHost(process.env.NEXT_PUBLIC_SITE_URL);
  if (siteUrl) {
    sources.add(`https://${siteUrl.host}`);
  }

  for (const rawDomain of allowedDomains) {
    const domain = normalizeAllowedDomain(rawDomain);
    if (!domain) continue;
    const isLocal = domain === "localhost" || domain.startsWith("localhost:") || domain === "127.0.0.1" || domain.startsWith("127.0.0.1:");
    if (isLocal) {
      sources.add(`http://${domain}`);
      sources.add(`https://${domain}`);
    } else {
      sources.add(`https://${domain}`);
      sources.add(`http://${domain}`);
    }
  }

  return `frame-ancestors ${Array.from(sources).join(" ")}`;
}
