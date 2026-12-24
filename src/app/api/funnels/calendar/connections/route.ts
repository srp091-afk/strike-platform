import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { listCabinetGoogleConnections } from "@/lib/funnels/calendar-booking-server";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await getEffectiveUserId();
    const url = new URL(request.url);
    const funnelId = url.searchParams.get("funnelId")?.trim() ?? "";

    const accounts = await listCabinetGoogleConnections(userId);
    const active = accounts.find((a) => !a.unavailable && a.calendars.length > 0) ?? accounts[0] ?? null;

    const connectUrl = funnelId
      ? `/api/funnels/calendar/auth?funnelId=${encodeURIComponent(funnelId)}`
      : "/api/funnels/calendar/auth";

    return Response.json(
      {
        connected: Boolean(active && !active.unavailable),
        email: active?.email ?? null,
        accounts,
        calendars: active?.calendars ?? [],
        connectUrl,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось проверить подключения Google Calendar.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ connected: false, email: null, accounts: [], calendars: [], error: message }, { status });
  }
}
