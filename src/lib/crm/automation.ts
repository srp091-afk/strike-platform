import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createTaskCore } from "@/lib/crm/phase3";
import { CRM_TASK_TYPES } from "@/lib/crm/phase3-types";
import {
  assertStageInPipeline,
  generateWebhookSecret,
  isCrmPhase4MissingError,
} from "@/lib/crm/phase4";
import {
  CRM_TRIGGER_ACTIONS,
  CRM_WEBHOOK_EVENTS,
  MAX_DEAL_CREATED_TRIGGERS,
  MAX_STAGE_TRIGGERS_PER_STAGE,
  type CrmOutgoingWebhook,
  type CrmStageTrigger,
  type CrmStageTriggerConfig,
  type CrmTriggerActionType,
  type CrmTriggerEventType,
  type CrmWebhookDelivery,
  type CrmWebhookEventType,
} from "@/lib/crm/phase4-types";
import { normalizeWhatsAppGreetingConfig } from "@/lib/crm/whatsapp-lead-automation";
import { isCrmUuid } from "@/lib/crm/normalize";
import { recordDealActivityCore } from "@/lib/crm/timeline";

const DEFAULT_WEBHOOK_TIMEOUT_MS = 6000;
const DEFAULT_DNS_TIMEOUT_MS = 3000;
const MAX_DELIVERIES_PER_WEBHOOK = 50;

export class CrmAutomationError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CrmAutomationError";
    this.status = status;
    this.code = code;
  }
}

function throwAutomationDbError(message: string): never {
  if (isCrmPhase4MissingError(message)) {
    throw new CrmAutomationError(
      "Таблицы автоматизации CRM ещё не созданы. Примените SQL-миграцию 20261223_crm_integrations_hub_v4.sql в Supabase.",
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

// ---------------------------------------------------------------------------
// SSRF validation & HMAC signing
// ---------------------------------------------------------------------------

export type DnsLookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string }>>;

export function isPrivateIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith("::ffff:")) {
    const embedded = ip.slice("::ffff:".length);
    if (isIP(embedded) === 4) {
      return isPrivateIpAddress(embedded);
    }
    const hexParts = embedded.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0]!, 16);
      const lo = Number.parseInt(hexParts[1]!, 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateIpAddress(ipv4);
      }
    }
  }

  const family = isIP(ip);
  if (family === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (family === 6) {
    const clean = ip.split("%")[0] ?? ip;
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA fc00::/7
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (clean.startsWith("ff")) return true; // multicast
    return false;
  }

  return true;
}

export function validateWebhookTargetUrl(
  rawUrl: string,
  options?: { allowHttpInDev?: boolean },
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = str(rawUrl);
  if (!trimmed) {
    return { ok: false, error: "Укажите URL исходящего вебхука." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Некорректный формат Webhook URL." };
  }

  const allowHttp = options?.allowHttpInDev ?? process.env.NODE_ENV !== "production";
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    return {
      ok: false,
      error: "Разрешены только защищённые https:// адреса вебхуков.",
    };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Webhook URL не должен содержать логин или пароль." };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) {
    return { ok: false, error: "Не указан хост Webhook URL." };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, error: "Локальные и внутренние адреса вебхуков запрещены." };
  }

  if (isIP(host) !== 0 && isPrivateIpAddress(host)) {
    return { ok: false, error: "Приватные IP-адреса вебхуков запрещены." };
  }

  return { ok: true, url: parsed };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function assertSafeWebhookUrl(
  rawUrl: string,
  options?: { lookupImpl?: DnsLookupFn; allowHttpInDev?: boolean },
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const syntax = validateWebhookTargetUrl(rawUrl, {
    allowHttpInDev: options?.allowHttpInDev,
  });
  if (!syntax.ok) return syntax;

  const host = syntax.url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) === 0) {
    const dnsLookup =
      options?.lookupImpl ?? ((hostname: string, opts: { all: true }) => lookup(hostname, opts));
    try {
      const addresses = await withTimeout(
        dnsLookup(host, { all: true }),
        DEFAULT_DNS_TIMEOUT_MS,
        "DNS-проверка домена вебхука превысила время ожидания.",
      );
      if (!Array.isArray(addresses) || addresses.length === 0) {
        return { ok: false, error: "Не удалось разрешить домен Webhook URL." };
      }
      if (addresses.some((entry) => isPrivateIpAddress(entry.address))) {
        return {
          ok: false,
          error: "Домен Webhook URL указывает на приватный IP-адрес.",
        };
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Ошибка DNS-проверки домена вебхука.",
      };
    }
  }

  return { ok: true, url: syntax.url };
}

export function signWebhookPayload(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

// ---------------------------------------------------------------------------
// Outgoing webhooks CRUD & delivery
// ---------------------------------------------------------------------------

function normalizeWebhookEvents(events: unknown): CrmWebhookEventType[] {
  if (!Array.isArray(events)) return [...CRM_WEBHOOK_EVENTS];
  const valid = new Set<CrmWebhookEventType>();
  for (const item of events) {
    if (typeof item === "string" && CRM_WEBHOOK_EVENTS.includes(item as CrmWebhookEventType)) {
      valid.add(item as CrmWebhookEventType);
    }
  }
  return [...valid];
}

function mapOutgoingWebhookRow(row: Record<string, unknown>): CrmOutgoingWebhook {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    name: str(row.name) || "Webhook",
    targetUrl: str(row.target_url),
    secret: str(row.secret),
    events: normalizeWebhookEvents(row.events),
    isActive: row.is_active !== false,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function mapDeliveryRow(row: Record<string, unknown>): CrmWebhookDelivery {
  return {
    id: str(row.id),
    userId: str(row.user_id),
    webhookId: str(row.webhook_id),
    eventType: str(row.event_type),
    statusCode: typeof row.status_code === "number" ? row.status_code : null,
    ok: row.ok === true,
    durationMs: typeof row.duration_ms === "number" ? row.duration_ms : null,
    errorMessage: strOrNull(row.error_message),
    payloadPreview: asRecord(row.payload_preview),
    createdAt: str(row.created_at),
  };
}

export async function listOutgoingWebhooksCore(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrmOutgoingWebhook[]> {
  const res = await supabase
    .from("crm_outgoing_webhooks")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (res.error) throwAutomationDbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapOutgoingWebhookRow);
}

export async function createOutgoingWebhookCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    name: string;
    targetUrl: string;
    events?: CrmWebhookEventType[];
    isActive?: boolean;
  },
): Promise<CrmOutgoingWebhook> {
  const name = str(input.name).slice(0, 120);
  if (!name) throw new CrmAutomationError("Укажите название вебхука.", 400);

  const validUrl = validateWebhookTargetUrl(input.targetUrl);
  if (!validUrl.ok) throw new CrmAutomationError(validUrl.error, 400);

  const events = normalizeWebhookEvents(input.events);
  if (events.length === 0) {
    throw new CrmAutomationError("Выберите хотя бы одно событие.", 400);
  }

  const nowIso = new Date().toISOString();
  const res = await supabase
    .from("crm_outgoing_webhooks")
    .insert({
      user_id: userId,
      name,
      target_url: validUrl.url.toString(),
      secret: generateWebhookSecret(),
      events,
      is_active: input.isActive ?? true,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();
  if (res.error) throwAutomationDbError(res.error.message);
  return mapOutgoingWebhookRow(res.data as Record<string, unknown>);
}

export async function updateOutgoingWebhookCore(
  supabase: SupabaseClient,
  userId: string,
  webhookId: string,
  patch: {
    name?: string;
    targetUrl?: string;
    events?: CrmWebhookEventType[];
    isActive?: boolean;
    regenerateSecret?: boolean;
  },
): Promise<CrmOutgoingWebhook | null> {
  if (!isCrmUuid(webhookId)) return null;
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (patch.name !== undefined) {
    const name = str(patch.name).slice(0, 120);
    if (!name) throw new CrmAutomationError("Название вебхука не может быть пустым.", 400);
    row.name = name;
  }
  if (patch.targetUrl !== undefined) {
    const valid = validateWebhookTargetUrl(patch.targetUrl);
    if (!valid.ok) throw new CrmAutomationError(valid.error, 400);
    row.target_url = valid.url.toString();
  }
  if (patch.events !== undefined) {
    const events = normalizeWebhookEvents(patch.events);
    if (events.length === 0) throw new CrmAutomationError("Выберите хотя бы одно событие.", 400);
    row.events = events;
  }
  if (patch.isActive !== undefined) row.is_active = Boolean(patch.isActive);
  if (patch.regenerateSecret) row.secret = generateWebhookSecret();

  const res = await supabase
    .from("crm_outgoing_webhooks")
    .update(row)
    .eq("id", webhookId)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();
  if (res.error) throwAutomationDbError(res.error.message);
  return res.data ? mapOutgoingWebhookRow(res.data as Record<string, unknown>) : null;
}

export async function deleteOutgoingWebhookCore(
  supabase: SupabaseClient,
  userId: string,
  webhookId: string,
): Promise<boolean> {
  if (!isCrmUuid(webhookId)) return false;
  const res = await supabase
    .from("crm_outgoing_webhooks")
    .delete()
    .eq("id", webhookId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwAutomationDbError(res.error.message);
  return Boolean(res.data);
}

export async function listWebhookDeliveriesCore(
  supabase: SupabaseClient,
  userId: string,
  webhookId: string,
  limit = 20,
): Promise<CrmWebhookDelivery[]> {
  if (!isCrmUuid(webhookId)) return [];
  const res = await supabase
    .from("crm_webhook_deliveries")
    .select("*")
    .eq("user_id", userId)
    .eq("webhook_id", webhookId)
    .order("created_at", { ascending: false })
    .limit(Math.min(50, Math.max(1, limit)));
  if (res.error) throwAutomationDbError(res.error.message);
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(mapDeliveryRow);
}

export async function deliverWebhookCore(
  supabase: SupabaseClient,
  webhook: CrmOutgoingWebhook,
  eventType: string,
  payload: Record<string, unknown>,
  options?: {
    fetchImpl?: typeof fetch;
    lookupImpl?: DnsLookupFn;
    allowHttpInDev?: boolean;
    timeoutMs?: number;
  },
): Promise<CrmWebhookDelivery> {
  const startedAt = Date.now();
  const envelope = {
    event: eventType,
    timestamp: new Date().toISOString(),
    data: payload,
  };
  const body = JSON.stringify(envelope);

  let statusCode: number | null = null;
  let ok = false;
  let errorMessage: string | null = null;

  const safeUrl = await assertSafeWebhookUrl(webhook.targetUrl, {
    lookupImpl: options?.lookupImpl,
    allowHttpInDev: options?.allowHttpInDev,
  });

  if (!safeUrl.ok) {
    errorMessage = safeUrl.error;
  } else {
    const doFetch = options?.fetchImpl ?? fetch;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(safeUrl.url.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Strike-Event": eventType,
          "X-Strike-Signature": signWebhookPayload(body, webhook.secret),
        },
        body,
        redirect: "manual",
        signal: controller.signal,
      });
      statusCode = response.status;
      if (response.status >= 300 && response.status < 400) {
        errorMessage = "Редиректы для исходящего Webhook запрещены.";
      } else if (!response.ok) {
        errorMessage = `HTTP ${response.status}`;
      } else {
        ok = true;
      }
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      errorMessage = aborted
        ? "Таймаут ожидания ответа (6 с)"
        : err instanceof Error
          ? err.message.slice(0, 240)
          : "Не удалось отправить вебхук.";
    } finally {
      clearTimeout(timer);
    }
  }

  const durationMs = Math.max(1, Date.now() - startedAt);
  const preview = asRecord(payload);

  const inserted = await supabase
    .from("crm_webhook_deliveries")
    .insert({
      user_id: webhook.userId,
      webhook_id: webhook.id,
      event_type: eventType,
      status_code: statusCode,
      ok,
      duration_ms: durationMs,
      error_message: errorMessage,
      payload_preview: preview,
    })
    .select("*")
    .single();

  if (inserted.error) {
    return {
      id: "",
      userId: webhook.userId,
      webhookId: webhook.id,
      eventType,
      statusCode,
      ok,
      durationMs,
      errorMessage,
      payloadPreview: preview,
      createdAt: new Date().toISOString(),
    };
  }

  // Prune older deliveries beyond MAX_DELIVERIES_PER_WEBHOOK (best-effort)
  const overflowRes = await supabase
    .from("crm_webhook_deliveries")
    .select("id")
    .eq("webhook_id", webhook.id)
    .order("created_at", { ascending: false })
    .range(MAX_DELIVERIES_PER_WEBHOOK, MAX_DELIVERIES_PER_WEBHOOK + 20);
  if (!overflowRes.error && overflowRes.data && overflowRes.data.length > 0) {
    const staleIds = overflowRes.data.map((r) => str((r as Record<string, unknown>).id)).filter(Boolean);
    if (staleIds.length > 0) {
      await supabase.from("crm_webhook_deliveries").delete().in("id", staleIds);
    }
  }

  return mapDeliveryRow(inserted.data as Record<string, unknown>);
}

export async function dispatchCrmEventCore(
  supabase: SupabaseClient,
  userId: string,
  eventType: CrmWebhookEventType,
  payload: Record<string, unknown>,
  options?: {
    fetchImpl?: typeof fetch;
    lookupImpl?: DnsLookupFn;
    allowHttpInDev?: boolean;
  },
): Promise<CrmWebhookDelivery[]> {
  if (!isCrmUuid(userId)) return [];
  const res = await supabase
    .from("crm_outgoing_webhooks")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (res.error) {
    if (isCrmPhase4MissingError(res.error.message)) return [];
    throw new Error(res.error.message);
  }

  const hooks = ((res.data ?? []) as Array<Record<string, unknown>>)
    .map(mapOutgoingWebhookRow)
    .filter((hook) => hook.events.includes(eventType));

  if (hooks.length === 0) return [];
  return Promise.all(
    hooks.map((hook) => deliverWebhookCore(supabase, hook, eventType, payload, options)),
  );
}

// ---------------------------------------------------------------------------
// Stage triggers CRUD & execution
// ---------------------------------------------------------------------------

function normalizeTriggerConfig(
  actionType: CrmTriggerActionType,
  raw: unknown,
): CrmStageTriggerConfig {
  const obj = asRecord(raw);
  if (actionType === "create_task") {
    const rawTaskType = str(obj.taskType);
    const taskType = CRM_TASK_TYPES.includes(rawTaskType as (typeof CRM_TASK_TYPES)[number])
      ? (rawTaskType as (typeof CRM_TASK_TYPES)[number])
      : "follow_up";
    const titleTemplate =
      str(obj.titleTemplate).slice(0, 180) || "Связаться по сделке {{deal_title}}";
    const parsedOffset = Number(obj.dueOffsetHours ?? 24);
    const dueOffsetHours = Number.isFinite(parsedOffset)
      ? Math.max(0, Math.min(24 * 90, Math.round(parsedOffset)))
      : 24;
    return { taskType, titleTemplate, dueOffsetHours };
  }

  if (actionType === "notify") {
    return {
      titleTemplate:
        str(obj.titleTemplate).slice(0, 180) ||
        "Сделка «{{deal_title}}» перешла на этап {{stage_name}}",
      telegramChatId: strOrNull(obj.telegramChatId)?.slice(0, 80) ?? null,
    };
  }

  if (actionType === "send_whatsapp_greeting") {
    return normalizeWhatsAppGreetingConfig(obj);
  }

  return {
    webhookId: str(obj.webhookId),
  };
}

function isMissingTriggerEventColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\btrigger_event\b/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}

function mapStageTriggerRow(row: Record<string, unknown>): CrmStageTrigger {
  const rawAction = str(row.action_type) as CrmTriggerActionType;
  const actionType = CRM_TRIGGER_ACTIONS.includes(rawAction) ? rawAction : "create_task";
  const triggerEvent: CrmTriggerEventType =
    row.trigger_event === "deal_created" || actionType === "send_whatsapp_greeting"
      ? "deal_created"
      : "stage_entered";
  return {
    id: str(row.id),
    userId: str(row.user_id),
    pipelineId: strOrNull(row.pipeline_id),
    stageId: strOrNull(row.stage_id),
    triggerEvent,
    actionType,
    config: normalizeTriggerConfig(actionType, row.config),
    isActive: row.is_active !== false,
    createdAt: str(row.created_at),
  };
}

export async function listStageTriggersCore(
  supabase: SupabaseClient,
  userId: string,
  pipelineId?: string | null,
  options?: { includeDealCreated?: boolean },
): Promise<CrmStageTrigger[]> {
  let query = supabase
    .from("crm_stage_triggers")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (pipelineId && isCrmUuid(pipelineId) && !options?.includeDealCreated) {
    query = query.eq("pipeline_id", pipelineId);
  }
  const res = await query;
  if (res.error) throwAutomationDbError(res.error.message);
  const mapped = ((res.data ?? []) as Array<Record<string, unknown>>).map(mapStageTriggerRow);
  if (pipelineId && isCrmUuid(pipelineId) && options?.includeDealCreated) {
    return mapped.filter(
      (t) =>
        t.pipelineId === pipelineId ||
        t.triggerEvent === "deal_created" ||
        t.actionType === "send_whatsapp_greeting",
    );
  }
  return mapped;
}

export async function createStageTriggerCore(
  supabase: SupabaseClient,
  userId: string,
  input: {
    pipelineId?: string | null;
    stageId?: string | null;
    triggerEvent?: CrmTriggerEventType;
    actionType: CrmTriggerActionType;
    config: CrmStageTriggerConfig;
    isActive?: boolean;
  },
): Promise<CrmStageTrigger> {
  if (!CRM_TRIGGER_ACTIONS.includes(input.actionType)) {
    throw new CrmAutomationError("Некорректный тип триггера.", 400);
  }

  const isWaGreeting = input.actionType === "send_whatsapp_greeting";
  const triggerEvent: CrmTriggerEventType = isWaGreeting
    ? "deal_created"
    : input.triggerEvent === "deal_created"
      ? "deal_created"
      : "stage_entered";

  const pipelineId = strOrNull(input.pipelineId);
  const stageId = strOrNull(input.stageId);

  if (isWaGreeting) {
    if (stageId) {
      if (!pipelineId) {
        throw new CrmAutomationError("Выберите воронку для выбранного этапа.", 400);
      }
      await assertStageInPipeline(supabase, userId, pipelineId, stageId);
    } else if (pipelineId) {
      if (!isCrmUuid(pipelineId)) {
        throw new CrmAutomationError("Некорректный ID воронки.", 400);
      }
      const pipeRes = await supabase
        .from("crm_pipelines")
        .select("id")
        .eq("id", pipelineId)
        .eq("user_id", userId)
        .maybeSingle();
      if (pipeRes.error) throwAutomationDbError(pipeRes.error.message);
      if (!pipeRes.data) throw new CrmAutomationError("Выбранная воронка не найдена.", 404);
    }

    const existingAll = await supabase
      .from("crm_stage_triggers")
      .select("id, action_type")
      .eq("user_id", userId);
    if (existingAll.error) throwAutomationDbError(existingAll.error.message);
    const waCount = ((existingAll.data ?? []) as Array<Record<string, unknown>>).filter(
      (r) => str(r.action_type) === "send_whatsapp_greeting",
    ).length;
    if (waCount >= MAX_DEAL_CREATED_TRIGGERS) {
      throw new CrmAutomationError(
        `Можно создать не более ${MAX_DEAL_CREATED_TRIGGERS} правил авто-приветствия WhatsApp.`,
        400,
      );
    }

    const config = normalizeTriggerConfig(input.actionType, input.config);
    if (!config.agentId || !isCrmUuid(config.agentId)) {
      throw new CrmAutomationError("Выберите WhatsApp-агента для авто-приветствия.", 400);
    }
    const agentRes = await supabase
      .from("agents")
      .select("id")
      .eq("id", config.agentId)
      .eq("user_id", userId)
      .maybeSingle();
    if (agentRes.error) throw new Error(agentRes.error.message);
    if (!agentRes.data) throw new CrmAutomationError("Выбранный агент не найден.", 404);

    const res = await supabase
      .from("crm_stage_triggers")
      .insert({
        user_id: userId,
        pipeline_id: pipelineId,
        stage_id: stageId,
        trigger_event: triggerEvent,
        action_type: input.actionType,
        config,
        is_active: input.isActive ?? true,
      })
      .select("*")
      .single();

    if (res.error) {
      if (
        isMissingTriggerEventColumnError(res.error.message) ||
        /crm_stage_triggers_action_check|not-null constraint|violates check constraint/i.test(
          res.error.message,
        )
      ) {
        throw new CrmAutomationError(
          "Для правил WhatsApp-приветствия примените SQL-миграцию 20261232_crm_make_wa_automation.sql в Supabase.",
          503,
          "MIGRATION_REQUIRED",
        );
      }
      throwAutomationDbError(res.error.message);
    }
    return mapStageTriggerRow(res.data as Record<string, unknown>);
  }

  if (!pipelineId || !stageId) {
    throw new CrmAutomationError("Укажите корректные воронку и этап.", 400);
  }
  await assertStageInPipeline(supabase, userId, pipelineId, stageId);

  const existing = await supabase
    .from("crm_stage_triggers")
    .select("id")
    .eq("user_id", userId)
    .eq("stage_id", stageId);
  if (existing.error) throwAutomationDbError(existing.error.message);
  if ((existing.data ?? []).length >= MAX_STAGE_TRIGGERS_PER_STAGE) {
    throw new CrmAutomationError(
      `На одном этапе можно создать не более ${MAX_STAGE_TRIGGERS_PER_STAGE} правил.`,
      400,
    );
  }

  const config = normalizeTriggerConfig(input.actionType, input.config);
  if (input.actionType === "webhook") {
    if (!config.webhookId || !isCrmUuid(config.webhookId)) {
      throw new CrmAutomationError("Выберите исходящий вебхук для триггера.", 400);
    }
    const hookRes = await supabase
      .from("crm_outgoing_webhooks")
      .select("id")
      .eq("id", config.webhookId)
      .eq("user_id", userId)
      .maybeSingle();
    if (hookRes.error) throwAutomationDbError(hookRes.error.message);
    if (!hookRes.data) throw new CrmAutomationError("Выбранный вебхук не найден.", 404);
  }

  let res = await supabase
    .from("crm_stage_triggers")
    .insert({
      user_id: userId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      trigger_event: triggerEvent,
      action_type: input.actionType,
      config,
      is_active: input.isActive ?? true,
    })
    .select("*")
    .single();
  if (res.error && isMissingTriggerEventColumnError(res.error.message)) {
    res = await supabase
      .from("crm_stage_triggers")
      .insert({
        user_id: userId,
        pipeline_id: pipelineId,
        stage_id: stageId,
        action_type: input.actionType,
        config,
        is_active: input.isActive ?? true,
      })
      .select("*")
      .single();
  }
  if (res.error) throwAutomationDbError(res.error.message);
  return mapStageTriggerRow(res.data as Record<string, unknown>);
}

export async function updateStageTriggerCore(
  supabase: SupabaseClient,
  userId: string,
  triggerId: string,
  patch: {
    pipelineId?: string | null;
    stageId?: string | null;
    config?: CrmStageTriggerConfig;
    isActive?: boolean;
  },
): Promise<CrmStageTrigger | null> {
  if (!isCrmUuid(triggerId)) return null;
  const currentRes = await supabase
    .from("crm_stage_triggers")
    .select("*")
    .eq("id", triggerId)
    .eq("user_id", userId)
    .maybeSingle();
  if (currentRes.error) throwAutomationDbError(currentRes.error.message);
  if (!currentRes.data) return null;

  const current = mapStageTriggerRow(currentRes.data as Record<string, unknown>);
  const row: Record<string, unknown> = {};

  if (current.actionType === "send_whatsapp_greeting") {
    const nextPipelineId =
      patch.pipelineId !== undefined ? strOrNull(patch.pipelineId) : current.pipelineId;
    const nextStageId =
      patch.stageId !== undefined ? strOrNull(patch.stageId) : current.stageId;
    if (patch.pipelineId !== undefined || patch.stageId !== undefined) {
      if (nextStageId) {
        if (!nextPipelineId) {
          throw new CrmAutomationError("Выберите воронку для выбранного этапа.", 400);
        }
        await assertStageInPipeline(supabase, userId, nextPipelineId, nextStageId);
      } else if (nextPipelineId) {
        if (!isCrmUuid(nextPipelineId)) {
          throw new CrmAutomationError("Некорректный ID воронки.", 400);
        }
        const pipeRes = await supabase
          .from("crm_pipelines")
          .select("id")
          .eq("id", nextPipelineId)
          .eq("user_id", userId)
          .maybeSingle();
        if (pipeRes.error) throwAutomationDbError(pipeRes.error.message);
        if (!pipeRes.data) throw new CrmAutomationError("Выбранная воронка не найдена.", 404);
      }
      row.pipeline_id = nextPipelineId;
      row.stage_id = nextStageId;
    }
  }

  if (patch.config !== undefined) {
    const nextConfig = normalizeTriggerConfig(current.actionType, patch.config);
    if (current.actionType === "send_whatsapp_greeting") {
      if (!nextConfig.agentId || !isCrmUuid(nextConfig.agentId)) {
        throw new CrmAutomationError("Выберите WhatsApp-агента для авто-приветствия.", 400);
      }
      const agentRes = await supabase
        .from("agents")
        .select("id")
        .eq("id", nextConfig.agentId)
        .eq("user_id", userId)
        .maybeSingle();
      if (agentRes.error) throw new Error(agentRes.error.message);
      if (!agentRes.data) throw new CrmAutomationError("Выбранный агент не найден.", 404);
    }
    row.config = nextConfig;
  }
  if (patch.isActive !== undefined) {
    row.is_active = Boolean(patch.isActive);
  }
  if (Object.keys(row).length === 0) return current;

  const updated = await supabase
    .from("crm_stage_triggers")
    .update(row)
    .eq("id", triggerId)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();
  if (updated.error) throwAutomationDbError(updated.error.message);
  return updated.data ? mapStageTriggerRow(updated.data as Record<string, unknown>) : null;
}

export async function deleteStageTriggerCore(
  supabase: SupabaseClient,
  userId: string,
  triggerId: string,
): Promise<boolean> {
  if (!isCrmUuid(triggerId)) return false;
  const res = await supabase
    .from("crm_stage_triggers")
    .delete()
    .eq("id", triggerId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (res.error) throwAutomationDbError(res.error.message);
  return Boolean(res.data);
}

export function renderTriggerTemplate(
  template: string,
  vars: {
    dealTitle?: string | null;
    contactName?: string | null;
    stageName?: string | null;
  },
): string {
  const dealTitle = str(vars.dealTitle) || "Сделка";
  const contactName = str(vars.contactName) || "Клиент";
  const stageName = str(vars.stageName) || "Новый этап";
  return template
    .replace(/\{\{\s*deal_title\s*\}\}/gi, dealTitle)
    .replace(/\{\{\s*contact_name\s*\}\}/gi, contactName)
    .replace(/\{\{\s*stage_name\s*\}\}/gi, stageName)
    .trim()
    .slice(0, 220);
}

export function computeDueAtFromOffsetHours(
  dueOffsetHours: number | undefined,
  now: Date = new Date(),
): string {
  const hours = Number.isFinite(dueOffsetHours) ? Math.max(0, Number(dueOffsetHours)) : 24;
  return new Date(now.getTime() + hours * 3_600_000).toISOString();
}

export async function runStageTriggersCore(
  supabase: SupabaseClient,
  input: {
    userId: string;
    dealId: string;
    pipelineId: string;
    stageId: string;
    stageName?: string | null;
    dealTitle?: string | null;
    contactId?: string | null;
    contactName?: string | null;
    ownerId?: string | null;
    ownerName?: string | null;
    depth?: number;
  },
  options?: {
    now?: Date;
    fetchImpl?: typeof fetch;
    lookupImpl?: DnsLookupFn;
    allowHttpInDev?: boolean;
    onTelegramNotify?: (chatId: string, message: string) => Promise<void>;
  },
): Promise<{ executed: number }> {
  // Recursion guard: automated task creation never cascades into another trigger
  if ((input.depth ?? 0) > 0) return { executed: 0 };
  if (!isCrmUuid(input.userId) || !isCrmUuid(input.stageId) || !isCrmUuid(input.dealId)) {
    return { executed: 0 };
  }

  const triggersRes = await supabase
    .from("crm_stage_triggers")
    .select("*")
    .eq("user_id", input.userId)
    .eq("stage_id", input.stageId)
    .eq("is_active", true)
    .order("created_at", { ascending: true });

  if (triggersRes.error) {
    if (isCrmPhase4MissingError(triggersRes.error.message)) return { executed: 0 };
    throw new Error(triggersRes.error.message);
  }

  const triggers = ((triggersRes.data ?? []) as Array<Record<string, unknown>>)
    .map(mapStageTriggerRow)
    .filter(
      (t) =>
        t.actionType !== "send_whatsapp_greeting" && t.triggerEvent !== "deal_created",
    );
  if (triggers.length === 0) return { executed: 0 };

  let stageName = str(input.stageName);
  if (!stageName) {
    const stageRes = await supabase
      .from("crm_stages")
      .select("name")
      .eq("id", input.stageId)
      .eq("user_id", input.userId)
      .maybeSingle();
    stageName = str((stageRes.data as Record<string, unknown> | null)?.name) || "Этап";
  }

  let executed = 0;
  for (const trigger of triggers.slice(0, MAX_STAGE_TRIGGERS_PER_STAGE)) {
    if (trigger.actionType === "create_task") {
      const title = renderTriggerTemplate(
        trigger.config.titleTemplate || "Связаться по сделке {{deal_title}}",
        {
          dealTitle: input.dealTitle,
          contactName: input.contactName,
          stageName,
        },
      );
      const dueAt = computeDueAtFromOffsetHours(trigger.config.dueOffsetHours, options?.now);
      await createTaskCore(supabase, input.userId, {
        dealId: input.dealId,
        contactId: input.contactId ?? null,
        assigneeId: input.ownerId ?? null,
        assigneeName: input.ownerName ?? null,
        type: trigger.config.taskType ?? "follow_up",
        title,
        dueAt,
        authorName: "Автоматизация",
      });
      executed++;
      continue;
    }

    if (trigger.actionType === "notify") {
      const text = renderTriggerTemplate(
        trigger.config.titleTemplate ||
          "Сделка «{{deal_title}}» перешла на этап {{stage_name}}",
        {
          dealTitle: input.dealTitle,
          contactName: input.contactName,
          stageName,
        },
      );
      await recordDealActivityCore(supabase, {
        userId: input.userId,
        dealId: input.dealId,
        contactId: input.contactId ?? null,
        type: "automation_notice",
        body: text,
        metadata: {
          dealTitle: str(input.dealTitle),
          stageId: input.stageId,
          stageName,
          triggerId: trigger.id,
        },
        authorName: "Триггер CRM",
      });
      if (trigger.config.telegramChatId && options?.onTelegramNotify) {
        await options.onTelegramNotify(trigger.config.telegramChatId, text).catch(() => {});
      }
      executed++;
      continue;
    }

    if (trigger.actionType === "webhook" && trigger.config.webhookId) {
      const hookRes = await supabase
        .from("crm_outgoing_webhooks")
        .select("*")
        .eq("id", trigger.config.webhookId)
        .eq("user_id", input.userId)
        .eq("is_active", true)
        .maybeSingle();
      if (!hookRes.error && hookRes.data) {
        const hook = mapOutgoingWebhookRow(hookRes.data as Record<string, unknown>);
        await deliverWebhookCore(
          supabase,
          hook,
          "deal.stage_changed",
          {
            triggerId: trigger.id,
            dealId: input.dealId,
            dealTitle: str(input.dealTitle),
            pipelineId: input.pipelineId,
            stageId: input.stageId,
            stageName,
            contactId: input.contactId ?? null,
            contactName: strOrNull(input.contactName),
          },
          options,
        );
        executed++;
      }
    }
  }

  return { executed };
}
