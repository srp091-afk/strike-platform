import { connection } from "next/server";

import {
  checkPublicBookingRateLimit,
  fetchNativeFreeSlots,
  findPublishedFunnelBySlugOrId,
  hashBookingIp,
} from "@/lib/funnels/calendar-booking-server";
import { parseQuizSchema } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();
  const ipHash = hashBookingIp(request.headers.get("x-forwarded-for"));
  if (!checkPublicBookingRateLimit(`slots:${ipHash}`, 40, 60_000)) {
    return Response.json({ error: "Too many requests", unavailable: true }, { status: 429 });
  }

  const { id: slugOrId } = await params;
  const admin = createSupabaseAdminClient();
  const site = await findPublishedFunnelBySlugOrId(admin, slugOrId);
  if (!site) {
    return Response.json({ error: "Funnel not found" }, { status: 404 });
  }

  const schema = parseQuizSchema(site.published_schema);
  const booking = schema.leadScreen.calendarBooking;
  if (!booking?.enabled || booking.provider !== "google_native") {
    return Response.json(
      { slots: [], durationMinutes: 30, ownerTimezone: "UTC", unavailable: true },
      { status: 404 },
    );
  }

  const result = await fetchNativeFreeSlots({
    ownerId: site.user_id,
    siteId: site.id,
    siteAgentId: site.agent_id,
    booking,
  });

  if (!result.ok) {
    return Response.json(
      { slots: [], durationMinutes: booking.durationMinutes ?? 30, ownerTimezone: booking.workingHours?.timezone ?? "UTC", unavailable: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  return Response.json(
    {
      slots: result.slots,
      durationMinutes: result.durationMinutes,
      ownerTimezone: result.ownerTimezone,
      unavailable: false,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=30, s-maxage=30",
      },
    },
  );
}
