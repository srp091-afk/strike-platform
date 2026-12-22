import { connection } from "next/server";

import {
  ALLOWED_SITE_EVENT_TYPES,
  isLikelyBotUserAgent,
  isPrefetchRequest,
} from "@/lib/sites/quiz-analytics";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const TYPES = new Set<string>(ALLOWED_SITE_EVENT_TYPES.filter((t) => t !== "lead_submit"));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEDUP_EVENT_TYPES = new Set([
  "view",
  "start_view",
  "quiz_start",
  "step_view",
  "preloader_view",
  "contact_view",
]);

function sanitizeText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed || null;
}

function sanitizeMetadata(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  try {
    const json = JSON.stringify(value);
    if (json.length > 4096) return null;
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  await connection();

  if (
    isLikelyBotUserAgent(request.headers.get("user-agent")) ||
    isPrefetchRequest({
      purpose: request.headers.get("purpose"),
      secPurpose: request.headers.get("sec-purpose"),
      xPurpose: request.headers.get("x-purpose"),
      nextRouterPrefetch: request.headers.get("next-router-prefetch"),
    })
  ) {
    return Response.json({ ok: true, ignored: true });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const siteId = typeof body?.siteId === "string" ? body.siteId.trim() : "";
  const eventType = typeof body?.eventType === "string" ? body.eventType.trim() : "";
  if (!UUID_RE.test(siteId) || !TYPES.has(eventType)) {
    return Response.json({ ok: false }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  const site = await admin
    .from("landings")
    .select("id, status, views_count, starts_count")
    .eq("id", siteId)
    .maybeSingle();
  if (!site.data || site.data.status !== "published") {
    return Response.json({ ok: false }, { status: 404 });
  }

  const sessionId = sanitizeText(body?.sessionId, 80);
  const stepId = sanitizeText(body?.stepId, 64);
  const rawStepIndex = typeof body?.stepIndex === "number" ? body.stepIndex : Number(body?.stepIndex);
  const stepIndex = Number.isInteger(rawStepIndex) && rawStepIndex >= 0 && rawStepIndex < 500 ? rawStepIndex : null;
  const rawDevice = typeof body?.deviceType === "string" ? body.deviceType.trim().toLowerCase() : typeof body?.device === "string" ? body.device.trim().toLowerCase() : "";
  const deviceType = rawDevice === "mobile" || rawDevice === "desktop" ? rawDevice : null;
  const utmSource = sanitizeText(body?.utmSource, 120);
  const utmMedium = sanitizeText(body?.utmMedium, 120);
  const utmCampaign = sanitizeText(body?.utmCampaign, 120);
  const metadata = sanitizeMetadata(body?.metadata);

  const isVisitEvent = eventType === "view" || eventType === "start_view";

  // Server-side deduplication per session so reloads / Back-Next never inflate funnel counts
  if (sessionId && DEDUP_EVENT_TYPES.has(eventType)) {
    let dupQuery = admin
      .from("site_events")
      .select("id")
      .eq("site_id", siteId)
      .eq("session_id", sessionId)
      .limit(1);

    if (isVisitEvent) {
      dupQuery = dupQuery.in("event_type", ["view", "start_view"]);
    } else if (eventType === "step_view" && stepId) {
      dupQuery = dupQuery.eq("event_type", "step_view").eq("step_id", stepId);
    } else {
      dupQuery = dupQuery.eq("event_type", eventType);
    }

    const existing = await dupQuery.maybeSingle();
    if (existing.data?.id) {
      return Response.json({ ok: true, deduped: true });
    }
  }

  const fullRow = {
    site_id: siteId,
    event_type: eventType,
    step_id: stepId,
    step_index: stepIndex,
    session_id: sessionId,
    device_type: deviceType,
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    metadata,
  };

  let insertResult = await admin.from("site_events").insert(fullRow);

  // Pre-migration fallback: gracefully map to legacy schema if new columns/check constraint aren't applied yet
  if (
    insertResult.error &&
    (insertResult.error.code === "42703" ||
      insertResult.error.code === "23514" ||
      /step_index|device_type|utm_source|utm_medium|utm_campaign|metadata|site_events_type_check/i.test(
        insertResult.error.message,
      ))
  ) {
    const legacyEventType =
      eventType === "start_view"
        ? "view"
        : eventType === "step_answer"
          ? "step_complete"
          : eventType === "view" || eventType === "quiz_start" || eventType === "step_complete"
            ? eventType
            : null;
    if (legacyEventType) {
      insertResult = await admin.from("site_events").insert({
        site_id: siteId,
        event_type: legacyEventType,
        step_id: stepId ? stepId.slice(0, 40) : null,
        session_id: sessionId,
      });
    } else {
      return Response.json({ ok: true, skippedLegacy: true });
    }
  }

  if (insertResult.error) {
    console.error("[site-event]", insertResult.error.message);
    return Response.json({ ok: false }, { status: 500 });
  }

  if (isVisitEvent) {
    await admin
      .from("landings")
      .update({ views_count: Number(site.data.views_count ?? 0) + 1 })
      .eq("id", siteId);
  }
  if (eventType === "quiz_start") {
    await admin
      .from("landings")
      .update({ starts_count: Number(site.data.starts_count ?? 0) + 1 })
      .eq("id", siteId);
  }

  return Response.json({ ok: true });
}
