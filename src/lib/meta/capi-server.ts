import "server-only";

import { decryptSecret } from "@/lib/crypto-secrets";
import {
  buildMetaCapiRequestPayload,
  isMissingMetaCapiColumnError,
  isMissingMetaCapiEventsTableError,
  META_GRAPH_API_VERSION,
  normalizeMetaCapiStoredConfig,
  redactMetaError,
  sanitizeTestEventCode,
  type MetaAttributionData,
  type MetaCapiContactInput,
  type MetaCapiMatchKey,
} from "@/lib/meta/capi";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { parseAnalytics } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const CAPI_TIMEOUT_MS = 8000;

export type SendMetaCapiResult = {
  ok: boolean;
  status: "sent" | "failed" | "skipped";
  httpStatus: number | null;
  eventsReceived: number | null;
  fbtraceId: string | null;
  matchKeys: MetaCapiMatchKey[];
  errorMessage: string | null;
  eventId: string;
};

async function writeMetaCapiLog(entry: {
  userId: string;
  landingId: string | null;
  submissionId?: string | null;
  crmDealId?: string | null;
  pixelId: string;
  eventName: string;
  eventId: string;
  actionSource?: string;
  isTest: boolean;
  status: "sent" | "failed" | "skipped";
  httpStatus: number | null;
  eventsReceived: number | null;
  fbtraceId: string | null;
  matchKeys: string[];
  errorMessage: string | null;
}): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const { error } = await admin.from("meta_capi_events").insert({
      user_id: entry.userId,
      landing_id: entry.landingId,
      submission_id: entry.submissionId ?? null,
      crm_deal_id: entry.crmDealId ?? null,
      pixel_id: entry.pixelId,
      event_name: entry.eventName,
      event_id: entry.eventId,
      action_source: entry.actionSource ?? "website",
      is_test: entry.isTest,
      status: entry.status,
      http_status: entry.httpStatus,
      events_received: entry.eventsReceived,
      fbtrace_id: entry.fbtraceId,
      match_keys: entry.matchKeys,
      error_message: entry.errorMessage,
    });
    if (error && !isMissingMetaCapiEventsTableError(error.message)) {
      console.error("[meta-capi-log]", error.message);
    }
  } catch (error) {
    console.error("[meta-capi-log]", error instanceof Error ? error.message : error);
  }
}

export async function sendMetaCapiEvent(input: {
  userId: string;
  landingId: string | null;
  submissionId?: string | null;
  crmDealId?: string | null;
  pixelId: string;
  accessToken: string;
  testEventCode?: string | null;
  eventName: string;
  eventId: string;
  eventSourceUrl?: string | null;
  contact?: MetaCapiContactInput;
  attribution?: MetaAttributionData | null;
  customData?: Record<string, unknown>;
  isTest?: boolean;
}): Promise<SendMetaCapiResult> {
  const cleanPixelId = sanitizeMetaPixelId(input.pixelId);
  const cleanToken = typeof input.accessToken === "string" ? input.accessToken.trim() : "";
  const isTest = Boolean(input.isTest);

  if (!cleanPixelId) {
    return {
      ok: false,
      status: "skipped",
      httpStatus: null,
      eventsReceived: null,
      fbtraceId: null,
      matchKeys: [],
      errorMessage: "Meta Pixel ID is missing or invalid.",
      eventId: input.eventId,
    };
  }
  if (!cleanToken) {
    return {
      ok: false,
      status: "skipped",
      httpStatus: null,
      eventsReceived: null,
      fbtraceId: null,
      matchKeys: [],
      errorMessage: "Meta Conversions API access token is missing.",
      eventId: input.eventId,
    };
  }

  const cleanTestCode = sanitizeTestEventCode(input.testEventCode);
  const externalId = input.contact?.externalId || input.submissionId || input.crmDealId || undefined;
  const { payload, matchKeys } = buildMetaCapiRequestPayload({
    eventName: input.eventName,
    eventId: input.eventId,
    actionSource: "website",
    eventSourceUrl: input.eventSourceUrl,
    testEventCode: cleanTestCode || undefined,
    contact: { ...input.contact, ...(externalId ? { externalId } : {}) },
    attribution: input.attribution,
    customData: input.customData,
  });

  const endpoint = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(cleanPixelId)}/events`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CAPI_TIMEOUT_MS);

  let httpStatus: number | null = null;
  let eventsReceived: number | null = null;
  let fbtraceId: string | null = null;
  let errorMessage: string | null = null;
  let ok = false;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // access_token is intentionally passed in JSON body, never in URL.
      body: JSON.stringify({ ...payload, access_token: cleanToken }),
      signal: controller.signal,
    });
    httpStatus = response.status;
    const rawBody = (await response.json().catch(() => null)) as {
      events_received?: number;
      fbtrace_id?: string;
      error?: {
        message?: string;
        error_user_msg?: string;
        fbtrace_id?: string;
      };
    } | null;

    if (typeof rawBody?.events_received === "number") {
      eventsReceived = rawBody.events_received;
    }
    if (typeof rawBody?.fbtrace_id === "string" && rawBody.fbtrace_id.trim()) {
      fbtraceId = rawBody.fbtrace_id.trim().slice(0, 128);
    } else if (typeof rawBody?.error?.fbtrace_id === "string" && rawBody.error.fbtrace_id.trim()) {
      fbtraceId = rawBody.error.fbtrace_id.trim().slice(0, 128);
    }

    if (response.ok && (eventsReceived === null || eventsReceived > 0)) {
      ok = true;
    } else {
      const apiErr =
        rawBody?.error?.error_user_msg ||
        rawBody?.error?.message ||
        `Meta Graph API returned HTTP ${response.status}`;
      errorMessage = redactMetaError(apiErr, cleanToken);
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      errorMessage = `Meta Graph API request timed out (${CAPI_TIMEOUT_MS}ms)`;
    } else {
      errorMessage = redactMetaError(error, cleanToken);
    }
  } finally {
    clearTimeout(timeout);
  }

  const status: "sent" | "failed" = ok ? "sent" : "failed";

  await writeMetaCapiLog({
    userId: input.userId,
    landingId: input.landingId,
    submissionId: input.submissionId,
    crmDealId: input.crmDealId,
    pixelId: cleanPixelId,
    eventName: input.eventName,
    eventId: input.eventId,
    actionSource: "website",
    isTest: isTest || Boolean(cleanTestCode),
    status,
    httpStatus,
    eventsReceived,
    fbtraceId,
    matchKeys,
    errorMessage,
  });

  return {
    ok,
    status,
    httpStatus,
    eventsReceived,
    fbtraceId,
    matchKeys,
    errorMessage,
    eventId: input.eventId,
  };
}

export async function dispatchLandingMetaCapiEvent(input: {
  landingId: string;
  userId: string;
  eventName: "Lead" | "Schedule" | string;
  eventId: string;
  submissionId?: string | null;
  crmDealId?: string | null;
  contact?: MetaCapiContactInput;
  attribution?: MetaAttributionData | null;
  customData?: Record<string, unknown>;
}): Promise<SendMetaCapiResult | null> {
  try {
    const admin = createSupabaseAdminClient();
    const res = await admin
      .from("landings")
      .select("analytics_config, meta_capi_config")
      .eq("id", input.landingId)
      .eq("user_id", input.userId)
      .maybeSingle();

    if (res.error) {
      if (isMissingMetaCapiColumnError(res.error.message)) {
        return null;
      }
      console.error("[meta-capi-dispatch]", res.error.message);
      return null;
    }
    if (!res.data) return null;

    const row = res.data as Record<string, unknown>;
    const cfg = normalizeMetaCapiStoredConfig(row.meta_capi_config);
    if (!cfg.enabled || !cfg.tokenEncrypted) return null;

    if (input.eventName === "Lead" && !cfg.sendLead) return null;
    if (input.eventName === "Schedule" && !cfg.sendSchedule) return null;

    const analytics = parseAnalytics(row.analytics_config);
    const pixelId = sanitizeMetaPixelId(analytics.metaPixelId);
    if (!pixelId) return null;

    let accessToken: string;
    try {
      accessToken = decryptSecret(cfg.tokenEncrypted);
    } catch (error) {
      const message = redactMetaError(
        error instanceof Error ? `Failed to decrypt Meta CAPI token: ${error.message}` : "Failed to decrypt Meta CAPI token",
      );
      await writeMetaCapiLog({
        userId: input.userId,
        landingId: input.landingId,
        submissionId: input.submissionId,
        crmDealId: input.crmDealId,
        pixelId,
        eventName: input.eventName,
        eventId: input.eventId,
        isTest: Boolean(cfg.testEventCode),
        status: "failed",
        httpStatus: null,
        eventsReceived: null,
        fbtraceId: null,
        matchKeys: [],
        errorMessage: message,
      });
      return {
        ok: false,
        status: "failed",
        httpStatus: null,
        eventsReceived: null,
        fbtraceId: null,
        matchKeys: [],
        errorMessage: message,
        eventId: input.eventId,
      };
    }

    return await sendMetaCapiEvent({
      userId: input.userId,
      landingId: input.landingId,
      submissionId: input.submissionId,
      crmDealId: input.crmDealId,
      pixelId,
      accessToken,
      testEventCode: cfg.testEventCode || undefined,
      eventName: input.eventName,
      eventId: input.eventId,
      eventSourceUrl: input.attribution?.eventSourceUrl ?? undefined,
      contact: input.contact,
      attribution: input.attribution,
      customData: input.customData,
      isTest: Boolean(cfg.testEventCode),
    });
  } catch (error) {
    console.error("[meta-capi-dispatch]", redactMetaError(error));
    return null;
  }
}
