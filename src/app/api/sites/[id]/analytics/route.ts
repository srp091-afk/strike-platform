import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  aggregateQuizAnalytics,
  resolveAnalyticsDateRange,
  type RawSiteEvent,
} from "@/lib/sites/quiz-analytics";
import { getOwnedSite } from "@/lib/sites/store";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const MAX_EVENTS = 25_000;
const PAGE_SIZE = 1000;

async function fetchEventsPage(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  siteId: string,
  offset: number,
  range: { startIso: string | null; endIso: string | null },
  legacy: boolean,
): Promise<{ data: RawSiteEvent[] | null; error: { code?: string; message: string } | null }> {
  const baseQuery = legacy
    ? admin
        .from("site_events")
        .select("id, event_type, step_id, session_id, created_at")
    : admin
        .from("site_events")
        .select(
          "id, event_type, step_id, step_index, session_id, device_type, utm_source, utm_medium, utm_campaign, metadata, created_at",
        );

  let query = baseQuery
    .eq("site_id", siteId)
    .order("created_at", { ascending: true })
    .range(offset, offset + PAGE_SIZE - 1);

  if (range.startIso) query = query.gte("created_at", range.startIso);
  if (range.endIso) query = query.lt("created_at", range.endIso);

  const res = await query;
  if (res.error) return { data: null, error: res.error };
  return { data: (res.data ?? []) as unknown as RawSiteEvent[], error: null };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites", "Нужно войти.");
    if (!gate.ok) return gate.response;

    const { id } = await context.params;
    const site = await getOwnedSite(id);
    if (!site || site.siteType !== "quiz") {
      return Response.json({ error: "Квиз не найден." }, { status: 404 });
    }

    const url = new URL(request.url);
    const period = url.searchParams.get("period");
    const date = url.searchParams.get("date");
    const tz = url.searchParams.get("tz");
    const device = url.searchParams.get("device");
    const utmSource = url.searchParams.get("utmSource");

    const range = resolveAnalyticsDateRange({ period, date, tz });
    const admin = createSupabaseAdminClient();

    let migrationPending = false;
    const events: RawSiteEvent[] = [];

    for (let offset = 0; offset < MAX_EVENTS; offset += PAGE_SIZE) {
      let result = await fetchEventsPage(admin, site.id, offset, range, migrationPending);

      if (
        result.error &&
        !migrationPending &&
        (result.error.code === "42703" ||
          /step_index|device_type|utm_source|utm_medium|utm_campaign|metadata/i.test(
            result.error.message,
          ))
      ) {
        migrationPending = true;
        result = await fetchEventsPage(admin, site.id, offset, range, true);
      }

      if (result.error) {
        console.error("[site-analytics]", result.error.message);
        return Response.json(
          { error: "Не удалось загрузить аналитику." },
          { status: 500 },
        );
      }

      const rows = result.data ?? [];
      events.push(...rows);
      if (rows.length < PAGE_SIZE) break;
    }

    const report = aggregateQuizAnalytics({
      schema: site.draft,
      events,
      period: range.period,
      date: range.date,
      tz: range.tz,
      device,
      utmSource,
    });

    return Response.json({ ...report, migrationPending });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось загрузить аналитику.";
    return Response.json(
      { error: message },
      { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) },
    );
  }
}
