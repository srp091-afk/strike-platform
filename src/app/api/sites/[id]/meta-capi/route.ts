import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { encryptSecret } from "@/lib/crypto-secrets";
import {
  isMissingMetaCapiColumnError,
  isMissingMetaCapiEventsTableError,
  normalizeMetaCapiStoredConfig,
  sanitizeTestEventCode,
  toMetaCapiClientSummary,
  type MetaCapiLogRow,
} from "@/lib/meta/capi";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { parseAnalytics } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function mapLogRow(row: Record<string, unknown>): MetaCapiLogRow {
  const statusRaw = typeof row.status === "string" ? row.status : "failed";
  const status: "sent" | "failed" | "skipped" =
    statusRaw === "sent" || statusRaw === "skipped" ? statusRaw : "failed";
  return {
    id: String(row.id ?? ""),
    eventName: String(row.event_name ?? ""),
    eventId: String(row.event_id ?? ""),
    pixelId: String(row.pixel_id ?? ""),
    isTest: row.is_test === true,
    status,
    httpStatus: typeof row.http_status === "number" ? row.http_status : null,
    eventsReceived: typeof row.events_received === "number" ? row.events_received : null,
    fbtraceId: typeof row.fbtrace_id === "string" && row.fbtrace_id.trim() ? row.fbtrace_id.trim() : null,
    matchKeys: Array.isArray(row.match_keys)
      ? row.match_keys.filter((item): item is string => typeof item === "string")
      : [],
    errorMessage:
      typeof row.error_message === "string" && row.error_message.trim()
        ? row.error_message.trim()
        : null,
    createdAt: String(row.created_at ?? ""),
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return Response.json({ error: "Некорректный ID сайта." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const admin = createSupabaseAdminClient();
  const userId = gate.access.userId;

  const siteRes = await admin
    .from("landings")
    .select("id, user_id, analytics_config, meta_capi_config")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (siteRes.error) {
    if (isMissingMetaCapiColumnError(siteRes.error.message)) {
      const legacyRes = await admin
        .from("landings")
        .select("id, user_id, analytics_config")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      if (legacyRes.error) {
        return Response.json({ error: legacyRes.error.message }, { status: 500, headers: NO_STORE_HEADERS });
      }
      if (!legacyRes.data) {
        return Response.json({ error: "Сайт не найден." }, { status: 404, headers: NO_STORE_HEADERS });
      }
      const analytics = parseAnalytics(legacyRes.data.analytics_config);
      return Response.json(
        {
          migrationRequired: true,
          pixelId: analytics.metaPixelId,
          config: toMetaCapiClientSummary(null),
          events: [] as MetaCapiLogRow[],
        },
        { headers: NO_STORE_HEADERS },
      );
    }
    return Response.json({ error: siteRes.error.message }, { status: 500, headers: NO_STORE_HEADERS });
  }

  if (!siteRes.data) {
    return Response.json({ error: "Сайт не найден." }, { status: 404, headers: NO_STORE_HEADERS });
  }

  const row = siteRes.data as Record<string, unknown>;
  const analytics = parseAnalytics(row.analytics_config);
  const config = toMetaCapiClientSummary(row.meta_capi_config);

  let migrationRequired = false;
  let events: MetaCapiLogRow[] = [];

  const eventsRes = await admin
    .from("meta_capi_events")
    .select(
      "id, event_name, event_id, pixel_id, is_test, status, http_status, events_received, fbtrace_id, match_keys, error_message, created_at",
    )
    .eq("user_id", userId)
    .eq("landing_id", id)
    .order("created_at", { ascending: false })
    .limit(10);

  if (eventsRes.error) {
    if (isMissingMetaCapiEventsTableError(eventsRes.error.message)) {
      migrationRequired = true;
    } else {
      console.error("[meta-capi-get-events]", eventsRes.error.message);
    }
  } else {
    events = (eventsRes.data ?? []).map((item) => mapLogRow(item as Record<string, unknown>));
  }

  return Response.json(
    {
      migrationRequired,
      pixelId: analytics.metaPixelId,
      config,
      events,
    },
    { headers: NO_STORE_HEADERS },
  );
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return Response.json({ error: "Некорректный ID сайта." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const body = (await request.json().catch(() => null)) as {
    enabled?: boolean;
    testEventCode?: string;
    sendLead?: boolean;
    sendSchedule?: boolean;
    accessToken?: string;
    clearToken?: boolean;
    pixelId?: string;
  } | null;
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Некорректный запрос." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const admin = createSupabaseAdminClient();
  const userId = gate.access.userId;

  const siteRes = await admin
    .from("landings")
    .select("id, user_id, analytics_config, meta_capi_config")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (siteRes.error) {
    if (isMissingMetaCapiColumnError(siteRes.error.message)) {
      return Response.json(
        {
          error: "Примените SQL-миграцию 20261244_meta_capi_web_and_attribution.sql.",
          migrationRequired: true,
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json({ error: siteRes.error.message }, { status: 500, headers: NO_STORE_HEADERS });
  }

  if (!siteRes.data) {
    return Response.json({ error: "Сайт не найден." }, { status: 404, headers: NO_STORE_HEADERS });
  }

  const row = siteRes.data as Record<string, unknown>;
  const current = normalizeMetaCapiStoredConfig(row.meta_capi_config);

  let tokenEncrypted = current.tokenEncrypted;
  let tokenLast4 = current.tokenLast4;

  if (body.clearToken === true) {
    tokenEncrypted = null;
    tokenLast4 = null;
  } else if (typeof body.accessToken === "string" && body.accessToken.trim().length > 0) {
    const cleanToken = body.accessToken.trim();
    if (cleanToken.length < 10 || cleanToken.length > 2048 || /\s/.test(cleanToken)) {
      return Response.json(
        { error: "Access Token имеет неверный формат (ожидается строка без пробелов, от 10 символов)." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    tokenEncrypted = encryptSecret(cleanToken);
    tokenLast4 = cleanToken.slice(-4);
  }

  const nextConfig = {
    enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
    tokenEncrypted,
    tokenLast4,
    testEventCode:
      typeof body.testEventCode === "string"
        ? sanitizeTestEventCode(body.testEventCode)
        : current.testEventCode,
    sendLead: typeof body.sendLead === "boolean" ? body.sendLead : current.sendLead,
    sendSchedule: typeof body.sendSchedule === "boolean" ? body.sendSchedule : current.sendSchedule,
    updatedAt: new Date().toISOString(),
  };

  const currentAnalytics = parseAnalytics(row.analytics_config);
  const updatePatch: Record<string, unknown> = {
    meta_capi_config: nextConfig,
  };
  let resolvedPixelId = currentAnalytics.metaPixelId;

  if (typeof body.pixelId === "string") {
    const trimmedPixel = body.pixelId.trim();
    if (trimmedPixel.length > 0 && !sanitizeMetaPixelId(trimmedPixel)) {
      return Response.json(
        { error: "Meta Pixel ID должен содержать только цифры (5–25 цифр)." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    resolvedPixelId = trimmedPixel;
    updatePatch.analytics_config = {
      ...currentAnalytics,
      metaPixelId: trimmedPixel,
    };
  }

  const updateRes = await admin
    .from("landings")
    .update(updatePatch)
    .eq("id", id)
    .eq("user_id", userId);

  if (updateRes.error) {
    if (isMissingMetaCapiColumnError(updateRes.error.message)) {
      return Response.json(
        {
          error: "Примените SQL-миграцию 20261244_meta_capi_web_and_attribution.sql.",
          migrationRequired: true,
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json({ error: updateRes.error.message }, { status: 500, headers: NO_STORE_HEADERS });
  }

  return Response.json(
    {
      ok: true,
      migrationRequired: false,
      pixelId: resolvedPixelId,
      config: toMetaCapiClientSummary(nextConfig),
    },
    { headers: NO_STORE_HEADERS },
  );
}
