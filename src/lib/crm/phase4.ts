import { createHash, randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ensureDefaultPipelineCore,
  ingestLeadToCrmCore,
} from "@/lib/crm/core";
import {
  isCrmUuid,
  normalizeAmount,
  normalizeEmail,
  normalizeHandle,
  normalizePhone,
} from "@/lib/crm/normalize";
import {
  CRM_CHANNEL_PROVIDERS,
  CRM_INBOUND_SOURCE_KINDS,
  type CrmApiKey,
  type CrmChannelProvider,
  type CrmChannelRule,
  type CrmFieldMapping,
  type CrmInboundSource,
  type CrmInboundSourceKind,
} from "@/lib/crm/phase4-types";

export class CrmPhase4Error extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CrmPhase4Error";
    this.status = status;
    this.code = code;
  }
}

export function isCrmPhase4MissingError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_(inbound_sources|channel_rules|api_keys|outgoing_webhooks|webhook_deliveries|stage_triggers)/i.test(
      message,
    ) && /(does not exist|schema cache|Could not find the table)/i.test(message)
  );
}

function throwPhase4DbError(message: string): never {
  if (isCrmPhase4MissingError(message)) {
    throw new CrmPhase4Error(
      "Таблицы Хаба интеграций CRM ещё не созданы. Примените SQL-миграцию 20261223_crm_integrations_hub_v4.sql в Supabase.",
      503,
      "MIGRATION_REQUIRED",
    );
  }
  throw new Error(message);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s || null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function assertStageInPipeline(
  supabase: SupabaseClient,
  userId: string,
  pipelineId: string,
  stageId: string,
): Promise<{ id: string; pipelineId: string; name: string; stageType: string }> {
  if (!isCrmUuid(pipelineId) || !isCrmUuid(stageId)) {
    throw new CrmPhase4Error("Укажите корректные воронку и этап.", 400);
  }
  const res = await supabase
    .from("crm_stages")
    .select("id, pipeline_id, name, stage_type")
    .eq("id", stageId)
    .eq("pipeline_id", pipelineId)
    .eq("user_id", userId)
    .maybeSingle();
  if (res.error) throwPhase4DbError(res.error.message);
  if (!res.data) {
    throw new CrmPhase4Error("Выбранный этап не принадлежит этой воронке.", 400);
  }
  const row = res.data as Record<string, unknown>;
  return {
    id: str(row.id),
    pipelineId: str(row.pipeline_id),
    name: str(row.name),
    stageType: str(row.stage_type) || "active",
  };
}

// ---------------------------------------------------------------------------
// Crypto, tokens & REST API keys
// ---------------------------------------------------------------------------

export function generatePublicToken(): string {
  return randomBytes(24).toString("base64url");
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`;
}

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey.trim()).digest("hex");
}

export function generateApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const secretHex = randomBytes(20).toString("hex");
  const rawKey = `stk_live_${secretHex}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 17),
    keyHash: hashApiKey(rawKey),
  };
}

export function extractBearerOrApiKey(headers: Headers): string | null {
  const auth = headers.get("authorization")?.trim() ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const xApiKey = headers.get("x-api-key")?.trim() ?? "";
  return xApiKey || null;
}

// ---------------------------------------------------------------------------
// Inbound payload parsing, auto-detection & mapping
// ---------------------------------------------------------------------------

const SENSITIVE_KEY_RE =
  /(password|passwd|pass|pwd|cvv|cvc|card_number|cardnumber|cardnum|creditcard|pan|csrf|xsrf|__requestverificationtoken)/i;

const RESERVED_PAYLOAD_KEYS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "page_url",
  "referrer",
  "formid",
  "formname",
  "tranid",
  "test",
]);

function coerceFlatValue(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed ? trimmed.slice(0, 2000) : null;
  }
  if (typeof val === "number" || typeof val === "boolean") {
    return String(val);
  }
  if (Array.isArray(val)) {
    const joined = val
      .map((item) => (typeof item === "string" || typeof item === "number" ? String(item).trim() : ""))
      .filter(Boolean)
      .join(", ");
    return joined ? joined.slice(0, 2000) : null;
  }
  return null;
}

function flattenInto(
  source: Record<string, unknown>,
  prefix: string,
  out: Record<string, string>,
  depth: number,
) {
  if (depth > 4 || Object.keys(out).length >= 80) return;
  for (const [rawKey, rawVal] of Object.entries(source)) {
    if (Object.keys(out).length >= 80) break;
    const key = rawKey.trim().slice(0, 120);
    if (!key || SENSITIVE_KEY_RE.test(key)) continue;

    if (rawVal && typeof rawVal === "object" && !Array.isArray(rawVal)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      flattenInto(rawVal as Record<string, unknown>, nextPrefix, out, depth + 1);
      continue;
    }

    const val = coerceFlatValue(rawVal);
    if (!val) continue;
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (!(fullKey in out)) out[fullKey] = val;
    if (prefix && !(key in out)) {
      // Promote leaf key for intuitive mapping (e.g. Webflow payload.data.Email -> Email)
      out[key] = val;
    }
  }
}

export function flattenInboundPayload(raw: unknown): Record<string, string> {
  const obj = asRecord(raw);
  const out: Record<string, string> = {};

  // Webflow v2 wraps form submissions in payload.data
  const nestedPayload = asRecord(obj.payload);
  const webflowData = asRecord(nestedPayload.data);
  if (Object.keys(webflowData).length > 0) {
    flattenInto(webflowData, "", out, 0);
  }
  const directData = asRecord(obj.data);
  if (Object.keys(directData).length > 0) {
    flattenInto(directData, "", out, 0);
  }
  flattenInto(obj, "", out, 0);
  return out;
}

export function parseInboundRequestBody(
  rawText: string,
  contentType: string,
  formEntries?: Array<[string, unknown]>,
): Record<string, string> {
  const ct = contentType.toLowerCase();

  if (formEntries && formEntries.length > 0) {
    const obj: Record<string, unknown> = {};
    for (const [key, value] of formEntries) {
      if (typeof value === "string") {
        obj[key] = value;
      }
    }
    return flattenInboundPayload(obj);
  }

  const trimmed = rawText.trim();
  if (!trimmed) return {};

  if (ct.includes("application/json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return flattenInboundPayload(parsed);
      }
    } catch {
      // Fallback to form-urlencoded below
    }
  }

  if (ct.includes("application/x-www-form-urlencoded") || trimmed.includes("=")) {
    const params = new URLSearchParams(trimmed);
    const obj: Record<string, unknown> = {};
    for (const [key, value] of params.entries()) {
      if (key in obj) {
        const prev = obj[key];
        obj[key] = Array.isArray(prev) ? [...prev, value] : [prev, value];
      } else {
        obj[key] = value;
      }
    }
    // Tilda nested JSON strings inside `COOKIES` / `payment` remain harmless strings or can stay flat
    return flattenInboundPayload(obj);
  }

  return {};
}

export function isTildaTestPing(flatPayload: Record<string, unknown>): boolean {
  const testVal = str(flatPayload.test).toLowerCase();
  if (testVal !== "test") return false;
  const contactHints = ["name", "phone", "tel", "email", "имя", "телефон", "почта"];
  return !Object.keys(flatPayload).some((key) =>
    contactHints.includes(key.toLowerCase()),
  );
}

function lookupPayloadKey(flatPayload: Record<string, unknown>, mappedKey?: string | null): string | null {
  const key = str(mappedKey);
  if (!key) return null;
  if (key in flatPayload) return strOrNull(flatPayload[key]);
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(flatPayload)) {
    if (k.toLowerCase() === lower) {
      return strOrNull(v);
    }
  }
  return null;
}

function autoDetectField(
  flatPayload: Record<string, unknown>,
  candidates: string[],
): string | null {
  const entries = Object.entries(flatPayload);
  for (const candidate of candidates) {
    for (const [k, v] of entries) {
      if (k.toLowerCase() === candidate) {
        const val = strOrNull(v);
        if (val) return val;
      }
    }
  }
  for (const candidate of candidates) {
    for (const [k, v] of entries) {
      if (k.toLowerCase().includes(candidate)) {
        const val = strOrNull(v);
        if (val) return val;
      }
    }
  }
  return null;
}

export function normalizeFieldMapping(raw: unknown): CrmFieldMapping {
  const obj = asRecord(raw);
  const customRaw = asRecord(obj.customFields);
  const customFields: Record<string, string> = {};
  for (const [fieldKey, sourceKey] of Object.entries(customRaw)) {
    const fk = str(fieldKey).slice(0, 60);
    const sk = str(sourceKey).slice(0, 120);
    if (fk && sk) customFields[fk] = sk;
  }
  return {
    ...(strOrNull(obj.name) ? { name: str(obj.name).slice(0, 120) } : {}),
    ...(strOrNull(obj.phone) ? { phone: str(obj.phone).slice(0, 120) } : {}),
    ...(strOrNull(obj.email) ? { email: str(obj.email).slice(0, 120) } : {}),
    ...(strOrNull(obj.company) ? { company: str(obj.company).slice(0, 120) } : {}),
    ...(strOrNull(obj.title) ? { title: str(obj.title).slice(0, 120) } : {}),
    ...(strOrNull(obj.amount) ? { amount: str(obj.amount).slice(0, 120) } : {}),
    ...(strOrNull(obj.note) ? { note: str(obj.note).slice(0, 120) } : {}),
    ...(Object.keys(customFields).length > 0 ? { customFields } : {}),
  };
}

export function extractMappedLead(
  flatPayload: Record<string, unknown>,
  mapping: CrmFieldMapping,
): {
  name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  title: string | null;
  amount: number | null;
  note: string | null;
  utm: Record<string, string>;
  customFields: Record<string, unknown>;
  answers: Array<{ questionId: string; questionTitle: string; answerText: string }>;
} {
  const name =
    lookupPayloadKey(flatPayload, mapping.name) ??
    autoDetectField(flatPayload, [
      "name",
      "full_name",
      "fullname",
      "client_name",
      "your-name",
      "имя",
      "фио",
      "клиент",
    ]);
  const phone =
    lookupPayloadKey(flatPayload, mapping.phone) ??
    autoDetectField(flatPayload, [
      "phone",
      "tel",
      "telephone",
      "mobile",
      "your-phone",
      "телефон",
      "номер",
    ]);
  const email =
    lookupPayloadKey(flatPayload, mapping.email) ??
    autoDetectField(flatPayload, ["email", "e-mail", "your-email", "mail", "почта"]);
  const company =
    lookupPayloadKey(flatPayload, mapping.company) ??
    autoDetectField(flatPayload, ["company", "org", "organization", "компания", "организация"]);
  const title =
    lookupPayloadKey(flatPayload, mapping.title) ??
    autoDetectField(flatPayload, ["title", "deal_title", "subject", "formname", "тема"]);
  const amountRaw =
    lookupPayloadKey(flatPayload, mapping.amount) ??
    autoDetectField(flatPayload, ["amount", "budget", "price", "сумма", "бюджет"]);
  const note =
    lookupPayloadKey(flatPayload, mapping.note) ??
    autoDetectField(flatPayload, [
      "note",
      "comment",
      "comments",
      "message",
      "your-message",
      "комментарий",
      "сообщение",
    ]);

  const utm: Record<string, string> = {};
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]) {
    const val = lookupPayloadKey(flatPayload, key);
    if (val) utm[key] = val.slice(0, 200);
  }
  const pageUrl = lookupPayloadKey(flatPayload, "page_url");
  const referrer = lookupPayloadKey(flatPayload, "referrer");
  if (pageUrl) utm.page_url = pageUrl.slice(0, 500);
  if (referrer) utm.referrer = referrer.slice(0, 500);

  const customFields: Record<string, unknown> = {};
  if (mapping.customFields) {
    for (const [fieldKey, sourceKey] of Object.entries(mapping.customFields)) {
      const val = lookupPayloadKey(flatPayload, sourceKey);
      if (val !== null) {
        customFields[fieldKey] = val;
      }
    }
  }

  const mappedKeysLower = new Set(
    [
      mapping.name,
      mapping.phone,
      mapping.email,
      mapping.company,
      mapping.title,
      mapping.amount,
      mapping.note,
      ...Object.values(mapping.customFields ?? {}),
    ]
      .filter(Boolean)
      .map((k) => String(k).toLowerCase()),
  );

  const answers: Array<{ questionId: string; questionTitle: string; answerText: string }> = [];
  for (const [k, v] of Object.entries(flatPayload)) {
    const low = k.toLowerCase();
    if (RESERVED_PAYLOAD_KEYS.has(low) || mappedKeysLower.has(low)) continue;
    const val = strOrNull(v);
    if (!val) continue;
    answers.push({ questionId: k, questionTitle: k, answerText: val.slice(0, 500) });
  }

  return {
    name: name ? name.slice(0, 140) : null,
    phone: phone ? phone.slice(0, 60) : null,
    email: email ? email.slice(0, 140) : null,
    company: company ? company.slice(0, 140) : null,
    title: title ? title.slice(0, 180) : null,
    amount: amountRaw ? normalizeAmount(amountRaw) : null,
    note: note ? note.slice(0, 4000) : null,
    utm,
    customFields,
    answers,
  };
}

export function normalizeAllowedOrigins(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out = new Set<string>();
  for (const raw of input) {
    const text = str(raw).toLowerCase().replace(/\/+$/, "");
    if (!text) continue;
    out.add(text.slice(0, 200));
    if (out.size >= 20) break;
  }
  return [...out];
}

export function isOriginAllowed(origin: string | null, allowedOrigins: string[]): boolean {
  if (!allowedOrigins || allowedOrigins.length === 0) return true;
  if (!origin) return false;
  const normalized = origin.trim().toLowerCase().replace(/\/+$/, "");
  if (!normalized) return false;
  let host = normalized;
  try {
    host = new URL(normalized).hostname.toLowerCase();
  } catch {
    // Keep normalized string
  }
  return allowedOrigins.some((allowed) => {
    const clean = allowed.toLowerCase().replace(/\/+$/, "");
    return clean === normalized || clean === host || clean === `https://${host}` || clean === `http://${host}`;
  });
}

export function buildFormCatcherScript(collectUrl: string): string {
  const safeUrl = JSON.stringify(collectUrl);
  return `(function(){
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__strikeFormCatcherLoaded) return;
  window.__strikeFormCatcherLoaded = true;
  var ENDPOINT = ${safeUrl};
  var UTM_KEYS = ["utm_source","utm_medium","utm_campaign","utm_term","utm_content"];
  try {
    var params = new URLSearchParams(window.location.search || "");
    UTM_KEYS.forEach(function(k){
      var v = params.get(k);
      if (v) sessionStorage.setItem("strike_" + k, v);
    });
  } catch(e) {}
  var SENSITIVE_RE = /(password|passwd|pass|pwd|cvv|cvc|card|pan|csrf|xsrf|token)/i;
  document.addEventListener("submit", function(ev){
    try {
      var form = ev.target;
      if (!form || form.tagName !== "FORM") return;
      var payload = {};
      var els = form.elements || [];
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!el || el.disabled) continue;
        var tag = (el.tagName || "").toUpperCase();
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") continue;
        var type = (el.type || "").toLowerCase();
        if (type === "password" || type === "file" || type === "submit" || type === "button" || type === "reset") continue;
        if ((type === "checkbox" || type === "radio") && !el.checked) continue;
        var ac = (el.getAttribute("autocomplete") || "").toLowerCase();
        if (ac.indexOf("cc-") !== -1) continue;
        var key = (el.name || el.id || el.getAttribute("placeholder") || ("field_" + i)).trim();
        if (!key || SENSITIVE_RE.test(key)) continue;
        if (type === "hidden" && key.length > 32) continue;
        var val = (el.value || "").trim();
        if (!val) continue;
        if (payload[key]) {
          payload[key] = payload[key] + ", " + val;
        } else {
          payload[key] = val;
        }
      }
      if (Object.keys(payload).length === 0) return;
      try {
        UTM_KEYS.forEach(function(k){
          var saved = sessionStorage.getItem("strike_" + k);
          if (saved && !payload[k]) payload[k] = saved;
        });
      } catch(e) {}
      payload.page_url = window.location.href;
      if (document.referrer) payload.referrer = document.referrer;
      var body = JSON.stringify(payload);
      if (navigator.sendBeacon) {
        var blob = new Blob([body], { type: "application/json" });
        if (navigator.sendBeacon(ENDPOINT, blob)) return;
      }
      fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body,
        keepalive: true,
        mode: "cors"
      }).catch(function(){});
    } catch(e) {}
  }, true);
})();`;
}

// ---------------------------------------------------------------------------
// Inbound sources CRUD + ingestion
// ---------------------------------------------------------------------------

function mapInboundSourceRow(row: Record<string, unknown>): CrmInboundSource {
  const rawKind = str(row.kind) as CrmInboundSourceKind;
  return {
    id: str(row.id),
    userId: str(row.user_id),
    name: str(row.name) || "Источник",
    kind: CRM_INBOUND_SOURCE_KINDS.includes(rawKind) ? rawKind : "custom_webhook",
    publicToken: str(row.public_token),
    allowedOrigins: Array.isArray(row.allowed_origins)
      ? row.allowed_origins.filter((o): o is string => typeof o === "string")
      : [],
    pipelineId: str(row.pipeline_id),
    stageId: str(row.stage_id),
    fieldMapping: normalizeFieldMapping(row.field_mapping),
    lastSamplePayload:
      row.last_sample_payload && typeof row.last_sample_payload === "object"
        ? (row.last_sample_payload as Record<string, unknown>)
        : null,
    lastSampleAt: strOrNull(row.last_sample_at),
    isActive: row.is_active !== false,
    leadsCount: Number(row.leads_count ?? 0) || 0,
    lastLeadAt: strOrNull(row.last_lead_at),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export async function listInboundSourcesCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmInboundSource[]> {
  const res = await supabase
    .from("crm_inbound_sources")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (res.error) throwPhase4DbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapInboundSourceRow);
}

export async function createInboundSourceCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    name: string;
    kind: CrmInboundSourceKind;
    pipelineId?: string | null;
    stageId?: string | null;
    allowedOrigins?: string[];
    fieldMapping?: CrmFieldMapping;
  },
): Promise<CrmInboundSource> {
  const name = str(input.name).slice(0, 120);
  if (!name) throw new CrmPhase4Error("Укажите название источника.", 400);
  const kind = CRM_INBOUND_SOURCE_KINDS.includes(input.kind) ? input.kind : "custom_webhook";

  const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, userId);
  const pipelineId =
    input.pipelineId && isCrmUuid(input.pipelineId) ? input.pipelineId : defaultPipeline.id;
  let stageId = input.stageId && isCrmUuid(input.stageId) ? input.stageId : "";

  if (!stageId) {
    const pipeStage = defaultPipeline.stages.find((s) => s.stageType === "active") ?? defaultPipeline.stages[0];
    if (pipelineId === defaultPipeline.id && pipeStage) {
      stageId = pipeStage.id;
    } else {
      const stagesRes = await supabase
        .from("crm_stages")
        .select("id")
        .eq("user_id", userId)
        .eq("pipeline_id", pipelineId)
        .order("position", { ascending: true })
        .limit(1);
      if (stagesRes.error) throwPhase4DbError(stagesRes.error.message);
      stageId = str((stagesRes.data?.[0] as Record<string, unknown> | undefined)?.id);
    }
  }
  if (!stageId) throw new CrmPhase4Error("В выбранной воронке нет этапов.", 400);
  await assertStageInPipeline(supabase, userId, pipelineId, stageId);

  const nowIso = new Date().toISOString();
  const inserted = await supabase
    .from("crm_inbound_sources")
    .insert({
      user_id: userId,
      name,
      kind,
      public_token: generatePublicToken(),
      allowed_origins: normalizeAllowedOrigins(input.allowedOrigins ?? []),
      pipeline_id: pipelineId,
      stage_id: stageId,
      field_mapping: normalizeFieldMapping(input.fieldMapping ?? {}),
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();

  if (inserted.error) throwPhase4DbError(inserted.error.message);
  return mapInboundSourceRow(inserted.data as Record<string, unknown>);
}

export async function updateInboundSourceCore(
  supabase: SupabaseClient,
  userId: string,
  sourceId: string,
  patch: {
    name?: string;
    pipelineId?: string;
    stageId?: string;
    allowedOrigins?: string[];
    fieldMapping?: CrmFieldMapping;
    isActive?: boolean;
    regenerateToken?: boolean;
  },
): Promise<CrmInboundSource | null> {
  if (!isCrmUuid(sourceId)) return null;
  const currentRes = await supabase
    .from("crm_inbound_sources")
    .select("*")
    .eq("id", sourceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (currentRes.error) throwPhase4DbError(currentRes.error.message);
  if (!currentRes.data) return null;

  const current = mapInboundSourceRow(currentRes.data as Record<string, unknown>);
  const targetPipelineId =
    patch.pipelineId && isCrmUuid(patch.pipelineId) ? patch.pipelineId : current.pipelineId;
  const targetStageId =
    patch.stageId && isCrmUuid(patch.stageId) ? patch.stageId : current.stageId;

  if (patch.pipelineId !== undefined || patch.stageId !== undefined) {
    await assertStageInPipeline(supabase, userId, targetPipelineId, targetStageId);
  }

  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) {
    const clean = str(patch.name).slice(0, 120);
    if (!clean) throw new CrmPhase4Error("Название источника не может быть пустым.", 400);
    row.name = clean;
  }
  if (patch.pipelineId !== undefined) row.pipeline_id = targetPipelineId;
  if (patch.stageId !== undefined) row.stage_id = targetStageId;
  if (patch.allowedOrigins !== undefined) {
    row.allowed_origins = normalizeAllowedOrigins(patch.allowedOrigins);
  }
  if (patch.fieldMapping !== undefined) {
    row.field_mapping = normalizeFieldMapping(patch.fieldMapping);
  }
  if (patch.isActive !== undefined) row.is_active = Boolean(patch.isActive);
  if (patch.regenerateToken) row.public_token = generatePublicToken();

  const updatedRes = await supabase
    .from("crm_inbound_sources")
    .update(row)
    .eq("id", sourceId)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();
  if (updatedRes.error) throwPhase4DbError(updatedRes.error.message);
  return updatedRes.data ? mapInboundSourceRow(updatedRes.data as Record<string, unknown>) : null;
}

export async function deleteInboundSourceCore(
  supabase: SupabaseClient,
  userId: string,
  sourceId: string,
): Promise<boolean> {
  if (!isCrmUuid(sourceId)) return false;
  const res = await supabase
    .from("crm_inbound_sources")
    .delete()
    .eq("id", sourceId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwPhase4DbError(res.error.message);
  return Boolean(res.data);
}

export async function processInboundSourcePayloadCore(
  supabase: SupabaseClient,
  publicToken: string,
  input: {
    flatPayload: Record<string, string>;
    origin?: string | null;
    enforceOriginCheck?: boolean;
  },
): Promise<
  | { ok: true; ping: true; sourceId: string; userId: string }
  | {
      ok: true;
      ping: false;
      source: CrmInboundSource;
      dealId: string | null;
      contactId: string | null;
      pipelineId: string;
      stageId: string;
      updated: boolean;
    }
> {
  const token = str(publicToken);
  if (!token) throw new CrmPhase4Error("Недействительный токен источника.", 404);

  const sourceRes = await supabase
    .from("crm_inbound_sources")
    .select("*")
    .eq("public_token", token)
    .maybeSingle();
  if (sourceRes.error) throwPhase4DbError(sourceRes.error.message);
  if (!sourceRes.data) throw new CrmPhase4Error("Источник не найден.", 404);

  const source = mapInboundSourceRow(sourceRes.data as Record<string, unknown>);
  if (!source.isActive) {
    throw new CrmPhase4Error("Источник отключён в настройках CRM.", 403);
  }

  if (
    input.enforceOriginCheck &&
    source.allowedOrigins.length > 0 &&
    !isOriginAllowed(input.origin ?? null, source.allowedOrigins)
  ) {
    throw new CrmPhase4Error("Домен отправки не разрешён настройками источника.", 403);
  }

  if (isTildaTestPing(input.flatPayload)) {
    return { ok: true, ping: true, sourceId: source.id, userId: source.userId };
  }

  const nowIso = new Date().toISOString();
  const mapped = extractMappedLead(input.flatPayload, source.fieldMapping);

  if (
    !mapped.name &&
    !mapped.phone &&
    !mapped.email &&
    !mapped.note &&
    mapped.answers.length === 0
  ) {
    throw new CrmPhase4Error("Пустая заявка без контактных данных.", 400);
  }

  const ingested = await ingestLeadToCrmCore(supabase, {
    userId: source.userId,
    source: source.kind,
    sourceLabel: source.name,
    pipelineId: source.pipelineId,
    stageId: source.stageId,
    name: mapped.name,
    phone: mapped.phone,
    email: mapped.email,
    company: mapped.company,
    title: mapped.title,
    amount: mapped.amount,
    notes: mapped.note,
    utm: mapped.utm,
    customFields: mapped.customFields,
    answers: mapped.answers,
  });

  await supabase
    .from("crm_inbound_sources")
    .update({
      last_sample_payload: input.flatPayload,
      last_sample_at: nowIso,
      leads_count: source.leadsCount + 1,
      last_lead_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", source.id)
    .eq("user_id", source.userId);

  return {
    ok: true,
    ping: false,
    source,
    dealId: ingested.dealId,
    contactId: ingested.contactId,
    pipelineId: ingested.pipelineId ?? source.pipelineId,
    stageId: ingested.stageId ?? source.stageId,
    updated: ingested.updated,
  };
}

// ---------------------------------------------------------------------------
// API keys verification & CRUD
// ---------------------------------------------------------------------------

function mapApiKeyRow(row: Record<string, unknown>): CrmApiKey {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    name: str(row.name) || "API Key",
    keyPrefix: str(row.key_prefix),
    defaultPipelineId: strOrNull(row.default_pipeline_id),
    defaultStageId: strOrNull(row.default_stage_id),
    isActive: row.is_active !== false,
    lastUsedAt: strOrNull(row.last_used_at),
    createdAt: str(row.created_at),
  };
}

export async function listApiKeysCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmApiKey[]> {
  const res = await supabase
    .from("crm_api_keys")
    .select(
      "id, user_id, name, key_prefix, default_pipeline_id, default_stage_id, is_active, last_used_at, created_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (res.error) throwPhase4DbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapApiKeyRow);
}

export async function createApiKeyCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    name: string;
    defaultPipelineId?: string | null;
    defaultStageId?: string | null;
  },
): Promise<{ apiKey: CrmApiKey; rawKey: string }> {
  const name = str(input.name).slice(0, 100);
  if (!name) throw new CrmPhase4Error("Укажите название API-ключа.", 400);

  let defaultPipelineId: string | null = null;
  let defaultStageId: string | null = null;
  if (input.defaultPipelineId && isCrmUuid(input.defaultPipelineId)) {
    defaultPipelineId = input.defaultPipelineId;
    if (input.defaultStageId && isCrmUuid(input.defaultStageId)) {
      await assertStageInPipeline(supabase, userId, defaultPipelineId, input.defaultStageId);
      defaultStageId = input.defaultStageId;
    }
  }

  const generated = generateApiKey();
  const inserted = await supabase
    .from("crm_api_keys")
    .insert({
      user_id: userId,
      name,
      key_prefix: generated.keyPrefix,
      key_hash: generated.keyHash,
      default_pipeline_id: defaultPipelineId,
      default_stage_id: defaultStageId,
      is_active: true,
    })
    .select(
      "id, user_id, name, key_prefix, default_pipeline_id, default_stage_id, is_active, last_used_at, created_at",
    )
    .single();

  if (inserted.error) throwPhase4DbError(inserted.error.message);
  return {
    apiKey: mapApiKeyRow(inserted.data as Record<string, unknown>),
    rawKey: generated.rawKey,
  };
}

export async function deleteApiKeyCore(
  supabase: SupabaseClient,
  userId: string,
  keyId: string,
): Promise<boolean> {
  if (!isCrmUuid(keyId)) return false;
  const res = await supabase
    .from("crm_api_keys")
    .delete()
    .eq("id", keyId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwPhase4DbError(res.error.message);
  return Boolean(res.data);
}

export async function verifyApiKeyCore(
  supabase: SupabaseClient,
  rawKey: string | null,
): Promise<{
  apiKeyId: string;
  userId: string;
  defaultPipelineId: string | null;
  defaultStageId: string | null;
} | null> {
  const clean = str(rawKey);
  if (!clean || clean.length < 16) return null;
  const keyHash = hashApiKey(clean);

  const res = await supabase
    .from("crm_api_keys")
    .select("id, user_id, default_pipeline_id, default_stage_id, is_active")
    .eq("key_hash", keyHash)
    .maybeSingle();
  if (res.error) throwPhase4DbError(res.error.message);
  if (!res.data) return null;

  const row = res.data as Record<string, unknown>;
  if (row.is_active === false) return null;

  const apiKeyId = str(row.id);
  const userId = str(row.user_id);

  // Best-effort update last_used_at without blocking response on error
  await supabase
    .from("crm_api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", apiKeyId)
    .eq("user_id", userId);

  return {
    apiKeyId,
    userId,
    defaultPipelineId: strOrNull(row.default_pipeline_id),
    defaultStageId: strOrNull(row.default_stage_id),
  };
}

// ---------------------------------------------------------------------------
// Native channels auto-deal creation rules
// ---------------------------------------------------------------------------

function mapChannelRuleRow(row: Record<string, unknown>): CrmChannelRule {
  const rawProvider = str(row.provider) as CrmChannelProvider;
  return {
    id: str(row.id),
    userId: str(row.user_id),
    provider: CRM_CHANNEL_PROVIDERS.includes(rawProvider) ? rawProvider : "all",
    agentId: strOrNull(row.agent_id),
    pipelineId: str(row.pipeline_id),
    stageId: str(row.stage_id),
    createOnFirstMessage: row.create_on_first_message !== false,
    dedupeOpenDeal: row.dedupe_open_deal !== false,
    isActive: row.is_active !== false,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function matchChannelRule(
  rules: CrmChannelRule[],
  provider: string,
  agentId?: string | null,
): CrmChannelRule | null {
  const cleanProvider = str(provider).toLowerCase();
  const cleanAgentId = strOrNull(agentId);
  const active = rules.filter((r) => r.isActive && r.createOnFirstMessage);
  if (active.length === 0) return null;

  if (cleanAgentId) {
    const exactAgent = active.find(
      (r) => r.provider === cleanProvider && r.agentId === cleanAgentId,
    );
    if (exactAgent) return exactAgent;
  }

  const providerGeneral = active.find(
    (r) => r.provider === cleanProvider && !r.agentId,
  );
  if (providerGeneral) return providerGeneral;

  if (cleanAgentId) {
    const allWithAgent = active.find(
      (r) => r.provider === "all" && r.agentId === cleanAgentId,
    );
    if (allWithAgent) return allWithAgent;
  }

  return active.find((r) => r.provider === "all" && !r.agentId) ?? null;
}

export async function listChannelRulesCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmChannelRule[]> {
  const res = await supabase
    .from("crm_channel_rules")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (res.error) throwPhase4DbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapChannelRuleRow);
}

export async function createChannelRuleCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    provider: CrmChannelProvider;
    agentId?: string | null;
    pipelineId: string;
    stageId: string;
    createOnFirstMessage?: boolean;
    dedupeOpenDeal?: boolean;
    isActive?: boolean;
  },
): Promise<CrmChannelRule> {
  const provider = CRM_CHANNEL_PROVIDERS.includes(input.provider) ? input.provider : "all";
  await assertStageInPipeline(supabase, userId, input.pipelineId, input.stageId);
  const agentId = input.agentId && isCrmUuid(input.agentId) ? input.agentId : null;
  const nowIso = new Date().toISOString();

  const inserted = await supabase
    .from("crm_channel_rules")
    .insert({
      user_id: userId,
      provider,
      agent_id: agentId,
      pipeline_id: input.pipelineId,
      stage_id: input.stageId,
      create_on_first_message: input.createOnFirstMessage ?? true,
      dedupe_open_deal: input.dedupeOpenDeal ?? true,
      is_active: input.isActive ?? true,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();
  if (inserted.error) throwPhase4DbError(inserted.error.message);
  return mapChannelRuleRow(inserted.data as Record<string, unknown>);
}

export async function updateChannelRuleCore(
  supabase: SupabaseClient,
  userId: string,
  ruleId: string,
  patch: {
    provider?: CrmChannelProvider;
    agentId?: string | null;
    pipelineId?: string;
    stageId?: string;
    createOnFirstMessage?: boolean;
    dedupeOpenDeal?: boolean;
    isActive?: boolean;
  },
): Promise<CrmChannelRule | null> {
  if (!isCrmUuid(ruleId)) return null;
  const currentRes = await supabase
    .from("crm_channel_rules")
    .select("*")
    .eq("id", ruleId)
    .eq("user_id", userId)
    .maybeSingle();
  if (currentRes.error) throwPhase4DbError(currentRes.error.message);
  if (!currentRes.data) return null;

  const current = mapChannelRuleRow(currentRes.data as Record<string, unknown>);
  const targetPipelineId =
    patch.pipelineId && isCrmUuid(patch.pipelineId) ? patch.pipelineId : current.pipelineId;
  const targetStageId =
    patch.stageId && isCrmUuid(patch.stageId) ? patch.stageId : current.stageId;

  if (patch.pipelineId !== undefined || patch.stageId !== undefined) {
    await assertStageInPipeline(supabase, userId, targetPipelineId, targetStageId);
  }

  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.provider !== undefined) {
    row.provider = CRM_CHANNEL_PROVIDERS.includes(patch.provider) ? patch.provider : current.provider;
  }
  if (patch.agentId !== undefined) {
    row.agent_id = patch.agentId && isCrmUuid(patch.agentId) ? patch.agentId : null;
  }
  if (patch.pipelineId !== undefined) row.pipeline_id = targetPipelineId;
  if (patch.stageId !== undefined) row.stage_id = targetStageId;
  if (patch.createOnFirstMessage !== undefined) {
    row.create_on_first_message = Boolean(patch.createOnFirstMessage);
  }
  if (patch.dedupeOpenDeal !== undefined) row.dedupe_open_deal = Boolean(patch.dedupeOpenDeal);
  if (patch.isActive !== undefined) row.is_active = Boolean(patch.isActive);

  const updated = await supabase
    .from("crm_channel_rules")
    .update(row)
    .eq("id", ruleId)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();
  if (updated.error) throwPhase4DbError(updated.error.message);
  return updated.data ? mapChannelRuleRow(updated.data as Record<string, unknown>) : null;
}

export async function deleteChannelRuleCore(
  supabase: SupabaseClient,
  userId: string,
  ruleId: string,
): Promise<boolean> {
  if (!isCrmUuid(ruleId)) return false;
  const res = await supabase
    .from("crm_channel_rules")
    .delete()
    .eq("id", ruleId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwPhase4DbError(res.error.message);
  return Boolean(res.data);
}

const PROVIDER_DISPLAY_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  instagram: "Instagram",
  widget: "Web-виджет",
  messenger: "Messenger",
  viber: "Viber",
  email: "Email",
};

export type ChannelDealInput = {
  userId: string;
  provider: string;
  agentId?: string | null;
  conversationId: string;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  contactHandle?: string | null;
  messagePreview?: string | null;
};

export async function maybeCreateDealFromChannelMessageCore(
  supabase: SupabaseClient,
  input: ChannelDealInput,
): Promise<{
  created: boolean;
  dealId: string | null;
  contactId: string | null;
  pipelineId: string | null;
  stageId: string | null;
}> {
  if (!isCrmUuid(input.userId) || !isCrmUuid(input.conversationId)) {
    return { created: false, dealId: null, contactId: null, pipelineId: null, stageId: null };
  }

  const rulesRes = await supabase
    .from("crm_channel_rules")
    .select("*")
    .eq("user_id", input.userId)
    .eq("is_active", true);
  if (rulesRes.error) {
    if (isCrmPhase4MissingError(rulesRes.error.message)) {
      return { created: false, dealId: null, contactId: null, pipelineId: null, stageId: null };
    }
    throw new Error(rulesRes.error.message);
  }

  const rules = ((rulesRes.data ?? []) as Array<Record<string, unknown>>).map(mapChannelRuleRow);
  const rule = matchChannelRule(rules, input.provider, input.agentId);
  if (!rule) {
    return { created: false, dealId: null, contactId: null, pipelineId: null, stageId: null };
  }

  if (rule.dedupeOpenDeal) {
    // 1. Check existing open deal with same conversation_id in target pipeline
    const byConv = await supabase
      .from("crm_deals")
      .select("id, contact_id")
      .eq("user_id", input.userId)
      .eq("pipeline_id", rule.pipelineId)
      .eq("conversation_id", input.conversationId)
      .is("closed_at", null)
      .limit(1)
      .maybeSingle();
    if (byConv.error) throw new Error(byConv.error.message);
    if (byConv.data) {
      return {
        created: false,
        dealId: str((byConv.data as Record<string, unknown>).id),
        contactId: strOrNull((byConv.data as Record<string, unknown>).contact_id),
        pipelineId: rule.pipelineId,
        stageId: rule.stageId,
      };
    }

    // 2. Check open deal by matching normalized contact (phone/email/handle)
    const phoneNorm = normalizePhone(input.contactPhone);
    const emailNorm = normalizeEmail(input.contactEmail);
    const handle = strOrNull(input.contactHandle);

    const contactsRes = await supabase
      .from("crm_contacts")
      .select("id, phone_normalized, email_normalized, telegram_handle, instagram_handle")
      .eq("user_id", input.userId);
    if (contactsRes.error) throw new Error(contactsRes.error.message);

    const matchedContactIds = ((contactsRes.data ?? []) as Array<Record<string, unknown>>)
      .filter((c) => {
        if (phoneNorm && c.phone_normalized === phoneNorm) return true;
        if (emailNorm && c.email_normalized === emailNorm) return true;
        if (handle) {
          const lowHandle = normalizeHandle(handle)?.toLowerCase() ?? "";
          const tg = normalizeHandle(strOrNull(c.telegram_handle))?.toLowerCase() ?? "";
          const ig = normalizeHandle(strOrNull(c.instagram_handle))?.toLowerCase() ?? "";
          if (lowHandle && (lowHandle === tg || lowHandle === ig)) return true;
        }
        return false;
      })
      .map((c) => str(c.id));

    if (matchedContactIds.length > 0) {
      const byContact = await supabase
        .from("crm_deals")
        .select("id, contact_id, conversation_id")
        .eq("user_id", input.userId)
        .eq("pipeline_id", rule.pipelineId)
        .in("contact_id", matchedContactIds)
        .is("closed_at", null)
        .limit(1)
        .maybeSingle();
      if (byContact.error) throw new Error(byContact.error.message);
      if (byContact.data) {
        const existingDealId = str((byContact.data as Record<string, unknown>).id);
        if (!byContact.data.conversation_id) {
          await supabase
            .from("crm_deals")
            .update({ conversation_id: input.conversationId })
            .eq("id", existingDealId)
            .eq("user_id", input.userId);
        }
        return {
          created: false,
          dealId: existingDealId,
          contactId: strOrNull((byContact.data as Record<string, unknown>).contact_id),
          pipelineId: rule.pipelineId,
          stageId: rule.stageId,
        };
      }
    }
  }

  const providerKey = str(input.provider).toLowerCase() || "chat";
  const label = PROVIDER_DISPLAY_LABEL[providerKey] ?? providerKey;
  const telegramHandle =
    providerKey === "telegram" ? strOrNull(input.contactHandle) : null;
  const instagramHandle =
    providerKey === "instagram" ? strOrNull(input.contactHandle) : null;

  const created = await ingestLeadToCrmCore(supabase, {
    userId: input.userId,
    pipelineId: rule.pipelineId,
    stageId: rule.stageId,
    source: "chat_agent",
    sourceLabel: label,
    name: strOrNull(input.contactName),
    phone: strOrNull(input.contactPhone),
    email: strOrNull(input.contactEmail),
    telegramHandle,
    instagramHandle,
    notes: strOrNull(input.messagePreview)?.slice(0, 500) ?? null,
    conversationId: input.conversationId,
  });

  return {
    created: Boolean(created.dealId && !created.updated),
    dealId: created.dealId,
    contactId: created.contactId,
    pipelineId: created.pipelineId ?? rule.pipelineId,
    stageId: created.stageId ?? rule.stageId,
  };
}
