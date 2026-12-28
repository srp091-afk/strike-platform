import { createHash } from "node:crypto";
import { isIP } from "node:net";

import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import {
  META_CRM_CURRENCIES,
  META_CRM_EVENT_PRESETS,
  META_CUSTOM_EVENT_NAME_RE,
  META_GRAPH_API_VERSION,
  type CrmMetaCapiClientSummary,
  type CrmMetaStageMapping,
  type MetaCapiClientSummary,
  type MetaCapiLogRow,
  type MetaCrmEventPreset,
} from "@/lib/meta/constants";

export {
  META_CRM_CURRENCIES,
  META_CRM_EVENT_PRESETS,
  META_CUSTOM_EVENT_NAME_RE,
  META_GRAPH_API_VERSION,
  type CrmMetaCapiClientSummary,
  type CrmMetaStageMapping,
  type MetaCapiClientSummary,
  type MetaCapiLogRow,
  type MetaCrmEventPreset,
};

export type CrmMetaCapiStoredConfig = {
  enabled: boolean;
  pixelId: string;
  tokenEncrypted: string | null;
  tokenLast4: string | null;
  testEventCode: string;
  defaultCurrency: string;
  stageMappings: CrmMetaStageMapping[];
  updatedAt: string | null;
};

export type MetaCapiStoredConfig = {
  enabled: boolean;
  tokenEncrypted: string | null;
  tokenLast4: string | null;
  testEventCode: string;
  sendLead: boolean;
  sendSchedule: boolean;
  updatedAt: string | null;
};

export type MetaAttributionData = {
  eventId?: string | null;
  scheduleEventId?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  fbclid?: string | null;
  clientIp?: string | null;
  clientUserAgent?: string | null;
  eventSourceUrl?: string | null;
  pixelId?: string | null;
  capturedAt?: string | null;
};

export type MetaCapiMatchKey =
  | "em"
  | "ph"
  | "fn"
  | "ln"
  | "external_id"
  | "ip"
  | "ua"
  | "fbp"
  | "fbc";

export type MetaCapiContactInput = {
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  externalId?: string | null;
};

export type MetaCapiUserDataPayload = {
  em?: string[];
  ph?: string[];
  fn?: string[];
  ln?: string[];
  external_id?: string[];
  client_ip_address?: string;
  client_user_agent?: string;
  fbp?: string;
  fbc?: string;
};

export type MetaCapiRequestPayload = {
  data: Array<{
    event_name: string;
    event_time: number;
    event_id: string;
    action_source: string;
    event_source_url?: string;
    user_data: MetaCapiUserDataPayload;
    custom_data?: Record<string, unknown>;
  }>;
  test_event_code?: string;
};

export type HeaderLike = Headers | Record<string, string | string[] | undefined | null>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FBCLID_RE = /^[A-Za-z0-9._-]{4,256}$/;
const FBP_RE = /^fb\.[0-9]{1,4}\.[0-9]{8,20}\.[A-Za-z0-9._-]{1,160}$/;
const FBC_RE = /^fb\.[0-9]{1,4}\.[0-9]{8,20}\.[A-Za-z0-9._-]{4,256}$/;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function cleanString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

export function normalizeMetaEmail(email: string | null | undefined): string | null {
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL_RE.test(normalized)) return null;
  return normalized;
}

export function normalizeMetaPhone(phone: string | null | undefined): string | null {
  if (typeof phone !== "string") return null;
  let digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) {
    digits = digits.replace(/^00+/, "");
  }
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

export function normalizeMetaName(name: string | null | undefined): string | null {
  if (typeof name !== "string") return null;
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;
  return normalized.slice(0, 120);
}

export function splitMetaFullName(fullName: string | null | undefined): {
  firstName: string | null;
  lastName: string | null;
} {
  const normalized = normalizeMetaName(fullName);
  if (!normalized) return { firstName: null, lastName: null };
  const parts = normalized.split(" ").filter(Boolean);
  return {
    firstName: parts[0] ?? null,
    lastName: parts.length > 1 ? parts.slice(1).join(" ") : null,
  };
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function sanitizeFbclid(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !FBCLID_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Builds Meta `fbc` click identifier from `fbclid` while strictly preserving original casing.
 */
export function buildFbcFromFbclid(
  fbclid: string | null | undefined,
  timestampMs: number = Date.now(),
): string | null {
  const cleanFbclid = sanitizeFbclid(fbclid);
  if (!cleanFbclid) return null;
  const ts = Number.isFinite(timestampMs) && timestampMs > 0 ? Math.floor(timestampMs) : Date.now();
  return `fb.1.${ts}.${cleanFbclid}`;
}

export function sanitizeFbp(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || !FBP_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeFbc(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 320 || !FBC_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeTestEventCode(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

export function sanitizeEventSourceUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString().slice(0, 1000);
  } catch {
    return null;
  }
}

export function sanitizeEventId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (!/^[A-Za-z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}

function readHeader(headers: HeaderLike, name: string): string | null {
  const lower = name.toLowerCase();
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return headers.get(lower);
  }
  const record = headers as Record<string, string | string[] | undefined | null>;
  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase() !== lower) continue;
    if (Array.isArray(value)) return value.join(",");
    return typeof value === "string" ? value : null;
  }
  return null;
}

function normalizeCandidateIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  // Strip surrounding quotes if any proxy adds them
  candidate = candidate.replace(/^"|"$/g, "");

  // Handle bracketed IPv6 with optional port: [2001:db8::1]:443
  if (candidate.startsWith("[")) {
    const closeIdx = candidate.indexOf("]");
    if (closeIdx > 1) {
      candidate = candidate.slice(1, closeIdx);
    }
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(candidate)) {
    // Handle IPv4:port
    candidate = candidate.slice(0, candidate.lastIndexOf(":"));
  }

  return isIP(candidate) ? candidate : null;
}

/**
 * Extracts visitor client IP from request headers.
 * Priority: `cf-connecting-ip` > first valid IP from `x-forwarded-for` > `x-real-ip`.
 */
export function extractClientIpFromHeaders(headers: HeaderLike): string | null {
  const cfIp = normalizeCandidateIp(readHeader(headers, "cf-connecting-ip"));
  if (cfIp) return cfIp;

  const xff = readHeader(headers, "x-forwarded-for");
  if (xff) {
    for (const part of xff.split(",")) {
      const valid = normalizeCandidateIp(part);
      if (valid) return valid;
    }
  }

  const realIp = normalizeCandidateIp(readHeader(headers, "x-real-ip"));
  if (realIp) return realIp;

  return null;
}

export function mergeMetaAttribution(
  clientRaw: unknown,
  options: {
    headers: HeaderLike;
    pixelId?: string | null;
    fallbackEventSourceUrl?: string | null;
    nowMs?: number;
  },
): MetaAttributionData {
  const raw = asRecord(clientRaw);
  const nowMs = options.nowMs ?? Date.now();
  const eventId = sanitizeEventId(raw.eventId as string | undefined);
  const scheduleEventId = sanitizeEventId(raw.scheduleEventId as string | undefined);
  const fbp = sanitizeFbp(raw.fbp as string | undefined);
  const fbclid = sanitizeFbclid(raw.fbclid as string | undefined);
  const fbcFromClient = sanitizeFbc(raw.fbc as string | undefined);
  const fbc = fbcFromClient ?? (fbclid ? buildFbcFromFbclid(fbclid, nowMs) : null);
  const clientIp = extractClientIpFromHeaders(options.headers);
  const clientUserAgent = cleanString(readHeader(options.headers, "user-agent"), 512);
  const eventSourceUrl =
    sanitizeEventSourceUrl(raw.eventSourceUrl as string | undefined) ??
    sanitizeEventSourceUrl(options.fallbackEventSourceUrl);
  const pixelId = sanitizeMetaPixelId(options.pixelId) || null;

  return {
    ...(eventId ? { eventId } : {}),
    ...(scheduleEventId ? { scheduleEventId } : {}),
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    ...(fbclid ? { fbclid } : {}),
    ...(clientIp ? { clientIp } : {}),
    ...(clientUserAgent ? { clientUserAgent } : {}),
    ...(eventSourceUrl ? { eventSourceUrl } : {}),
    ...(pixelId ? { pixelId } : {}),
    capturedAt: new Date(nowMs).toISOString(),
  };
}

export function normalizeMetaCapiStoredConfig(raw: unknown): MetaCapiStoredConfig {
  const obj = asRecord(raw);
  const tokenEncrypted = cleanString(obj.tokenEncrypted ?? obj.token_encrypted, 4096);
  const tokenLast4 = cleanString(obj.tokenLast4 ?? obj.token_last4, 8);
  const testEventCode = sanitizeTestEventCode(
    typeof obj.testEventCode === "string"
      ? obj.testEventCode
      : typeof obj.test_event_code === "string"
        ? obj.test_event_code
        : "",
  );
  const updatedAt = cleanString(obj.updatedAt ?? obj.updated_at, 64);

  return {
    enabled: obj.enabled === true,
    tokenEncrypted,
    tokenLast4: tokenEncrypted ? tokenLast4 : null,
    testEventCode,
    sendLead: obj.sendLead !== false && obj.send_lead !== false,
    sendSchedule: obj.sendSchedule !== false && obj.send_schedule !== false,
    updatedAt,
  };
}

/**
 * Strips all encrypted/raw token material before sending CAPI config to clients.
 */
export function toMetaCapiClientSummary(
  stored: MetaCapiStoredConfig | unknown | null | undefined,
): MetaCapiClientSummary {
  const cfg = normalizeMetaCapiStoredConfig(stored);
  const hasToken = Boolean(cfg.tokenEncrypted);
  return {
    enabled: cfg.enabled,
    hasToken,
    tokenLast4: hasToken ? cfg.tokenLast4 : null,
    testEventCode: cfg.testEventCode,
    sendLead: cfg.sendLead,
    sendSchedule: cfg.sendSchedule,
  };
}

export function buildMetaCapiRequestPayload(input: {
  eventName: string;
  eventId: string;
  eventTimeSec?: number;
  actionSource?: "website" | "system_generated" | string;
  eventSourceUrl?: string | null;
  testEventCode?: string | null;
  contact?: MetaCapiContactInput;
  attribution?: MetaAttributionData | null;
  customData?: Record<string, unknown>;
  includeDealValue?: boolean;
  dealValue?: number | string | null;
  dealCurrency?: string | null;
  defaultCurrency?: string;
  nowMs?: number;
}): { payload: MetaCapiRequestPayload; matchKeys: MetaCapiMatchKey[] } {
  const nowMs = input.nowMs ?? Date.now();
  const eventTime =
    typeof input.eventTimeSec === "number" && Number.isFinite(input.eventTimeSec)
      ? Math.floor(input.eventTimeSec)
      : Math.floor(nowMs / 1000);

  const userData: MetaCapiUserDataPayload = {};
  const matchKeys: MetaCapiMatchKey[] = [];

  const normEmail = normalizeMetaEmail(input.contact?.email);
  if (normEmail) {
    userData.em = [sha256Hex(normEmail)];
    matchKeys.push("em");
  }

  const normPhone = normalizeMetaPhone(input.contact?.phone);
  if (normPhone) {
    userData.ph = [sha256Hex(normPhone)];
    matchKeys.push("ph");
  }

  const split = splitMetaFullName(input.contact?.name);
  const normFirst = normalizeMetaName(input.contact?.firstName) ?? split.firstName;
  const normLast = normalizeMetaName(input.contact?.lastName) ?? split.lastName;
  if (normFirst) {
    userData.fn = [sha256Hex(normFirst)];
    matchKeys.push("fn");
  }
  if (normLast) {
    userData.ln = [sha256Hex(normLast)];
    matchKeys.push("ln");
  }

  const extId = cleanString(input.contact?.externalId, 200);
  if (extId) {
    userData.external_id = [sha256Hex(extId.toLowerCase())];
    matchKeys.push("external_id");
  }

  const attr = input.attribution;
  const ip = normalizeCandidateIp(attr?.clientIp ?? null);
  if (ip) {
    userData.client_ip_address = ip;
    matchKeys.push("ip");
  }

  const ua = cleanString(attr?.clientUserAgent, 512);
  if (ua) {
    userData.client_user_agent = ua;
    matchKeys.push("ua");
  }

  const fbp = sanitizeFbp(attr?.fbp);
  if (fbp) {
    userData.fbp = fbp;
    matchKeys.push("fbp");
  }

  const fbc =
    sanitizeFbc(attr?.fbc) ?? (attr?.fbclid ? buildFbcFromFbclid(attr.fbclid, nowMs) : null);
  if (fbc) {
    userData.fbc = fbc;
    matchKeys.push("fbc");
  }

  const actionSource = input.actionSource?.trim() || "website";
  const isCrmEvent = actionSource === "system_generated";
  const eventSourceUrl =
    sanitizeEventSourceUrl(input.eventSourceUrl) ?? sanitizeEventSourceUrl(attr?.eventSourceUrl);

  const customData: Record<string, unknown> = isCrmEvent
    ? {
        event_source: "crm",
        lead_event_source: "STRIKE CRM",
        ...(input.customData ?? {}),
      }
    : { ...(input.customData ?? {}) };

  if (input.includeDealValue === true) {
    const val = normalizeDealValue(input.dealValue);
    if (val !== null) {
      customData.value = val;
      customData.currency = normalizeDealCurrency(
        input.dealCurrency,
        input.defaultCurrency ?? "EUR",
      );
    }
  }

  const eventObj: MetaCapiRequestPayload["data"][number] = {
    event_name: input.eventName,
    event_time: eventTime,
    event_id: input.eventId,
    action_source: actionSource,
    ...(eventSourceUrl ? { event_source_url: eventSourceUrl } : {}),
    user_data: userData,
    ...(Object.keys(customData).length > 0 ? { custom_data: customData } : {}),
  };

  const cleanTestCode = sanitizeTestEventCode(input.testEventCode);
  const payload: MetaCapiRequestPayload = {
    data: [eventObj],
    ...(cleanTestCode ? { test_event_code: cleanTestCode } : {}),
  };

  return { payload, matchKeys };
}

export function redactMetaError(message: unknown, token?: string | null): string {
  let out = typeof message === "string" ? message : message instanceof Error ? message.message : String(message ?? "");
  const cleanToken = typeof token === "string" ? token.trim() : "";
  if (cleanToken) {
    out = out.split(cleanToken).join("[REDACTED]");
    try {
      const encoded = encodeURIComponent(cleanToken);
      if (encoded && encoded !== cleanToken) {
        out = out.split(encoded).join("[REDACTED]");
      }
    } catch {
      // ignore encode errors
    }
  }
  out = out.replace(/access_token=[^&\s"']+/gi, "access_token=[REDACTED]");
  out = out.replace(/"access_token"\s*:\s*"[^"]+"/gi, '"access_token":"[REDACTED]"');
  out = out.replace(/EAA[A-Za-z0-9_-]{10,}/g, "[REDACTED]");
  return out.trim().slice(0, 500);
}

export function isMissingMetaCapiColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\b(meta_capi_config|meta_attribution)\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

export function isMissingMetaCapiEventsTableError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\bmeta_capi_events\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42P01)/i.test(message)
  );
}

export function isMissingCrmMetaCapiConfigTableError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\bcrm_meta_capi_configs\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42P01)/i.test(message)
  );
}

export function isMissingMetaCapiCrmColumnsError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\b(crm_stage_id|deal_value|deal_currency)\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

export function isValidMetaEventName(name: string | null | undefined): boolean {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  return META_CUSTOM_EVENT_NAME_RE.test(trimmed);
}

export function sanitizeMetaEventName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  return META_CUSTOM_EVENT_NAME_RE.test(trimmed) ? trimmed : null;
}

export function normalizeDealCurrency(currency: unknown, fallback = "EUR"): string {
  const cleanFallback =
    typeof fallback === "string" && /^[A-Za-z]{3}$/.test(fallback.trim())
      ? fallback.trim().toUpperCase()
      : "EUR";
  if (typeof currency !== "string") return cleanFallback;
  const upper = currency.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper : cleanFallback;
}

export function normalizeDealValue(amount: unknown): number | null {
  if (amount === null || amount === undefined || amount === "") return null;
  const num = typeof amount === "number" ? amount : Number(String(amount).replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

export function normalizeCrmStageMappings(raw: unknown): CrmMetaStageMapping[] {
  if (!Array.isArray(raw)) return [];
  const out: CrmMetaStageMapping[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.length; i += 1) {
    const obj = asRecord(raw[i]);
    const pipelineId = cleanString(obj.pipelineId ?? obj.pipeline_id, 64);
    const stageId = cleanString(obj.stageId ?? obj.stage_id, 64);
    const eventName = sanitizeMetaEventName(obj.eventName ?? obj.event_name);
    if (!pipelineId || !stageId || !eventName) continue;

    const rawId = cleanString(obj.id, 80) ?? `rule_${i}_${stageId}`;
    const id = seenIds.has(rawId) ? `${rawId}_${i}` : rawId;
    seenIds.add(id);

    out.push({
      id,
      pipelineId,
      stageId,
      eventName,
      includeDealValue:
        obj.includeDealValue === true ||
        obj.include_deal_value === true ||
        (obj.includeDealValue === undefined &&
          obj.include_deal_value === undefined &&
          eventName === "Purchase"),
      enabled: obj.enabled !== false,
    });
  }

  return out;
}

export function normalizeCrmMetaCapiConfig(raw: unknown): CrmMetaCapiStoredConfig {
  const obj = asRecord(raw);
  const pixelId = sanitizeMetaPixelId(
    typeof obj.pixelId === "string"
      ? obj.pixelId
      : typeof obj.pixel_id === "string"
        ? obj.pixel_id
        : "",
  );
  const tokenEncrypted = cleanString(obj.tokenEncrypted ?? obj.token_encrypted, 4096);
  const tokenLast4 = cleanString(obj.tokenLast4 ?? obj.token_last4, 8);
  const testEventCode = sanitizeTestEventCode(
    typeof obj.testEventCode === "string"
      ? obj.testEventCode
      : typeof obj.test_event_code === "string"
        ? obj.test_event_code
        : "",
  );
  const defaultCurrency = normalizeDealCurrency(
    obj.defaultCurrency ?? obj.default_currency,
    "EUR",
  );
  const stageMappings = normalizeCrmStageMappings(obj.stageMappings ?? obj.stage_mappings);
  const updatedAt = cleanString(obj.updatedAt ?? obj.updated_at, 64);

  return {
    enabled: obj.enabled === true,
    pixelId,
    tokenEncrypted,
    tokenLast4: tokenEncrypted ? tokenLast4 : null,
    testEventCode,
    defaultCurrency,
    stageMappings,
    updatedAt,
  };
}

/**
 * Strips all encrypted/raw token material before sending CRM CAPI config to clients.
 */
export function toCrmMetaCapiClientSummary(
  stored: CrmMetaCapiStoredConfig | unknown | null | undefined,
): CrmMetaCapiClientSummary {
  const cfg = normalizeCrmMetaCapiConfig(stored);
  const hasToken = Boolean(cfg.tokenEncrypted);
  return {
    enabled: cfg.enabled,
    pixelId: cfg.pixelId,
    hasToken,
    tokenLast4: hasToken ? cfg.tokenLast4 : null,
    testEventCode: cfg.testEventCode,
    defaultCurrency: cfg.defaultCurrency,
    stageMappings: cfg.stageMappings,
  };
}

export function buildCrmMetaEventId(
  dealId: string,
  stageId: string,
  eventName: string,
): string {
  const safeDeal = dealId.trim().replace(/[^A-Za-z0-9_-]/g, "");
  const safeStage = stageId.trim().replace(/[^A-Za-z0-9_-]/g, "");
  const safeEvent = eventName.trim().replace(/[^A-Za-z0-9_-]/g, "");
  return `crm_${safeDeal}_${safeStage}_${safeEvent}`.slice(0, 128);
}

export function resolveCrmStageMapping(
  stageMappings: readonly CrmMetaStageMapping[],
  pipelineId: string,
  stageId: string,
): CrmMetaStageMapping | null {
  for (const mapping of stageMappings) {
    if (!mapping.enabled) continue;
    if (mapping.pipelineId === pipelineId && mapping.stageId === stageId) {
      return mapping;
    }
  }
  return null;
}

/**
 * Ensures CRM CAPI events carry at least one real contact or Meta click identifier.
 */
export function hasMinimumCrmMatchData(matchKeys: readonly string[]): boolean {
  return matchKeys.some(
    (key) => key === "em" || key === "ph" || key === "fbp" || key === "fbc",
  );
}
