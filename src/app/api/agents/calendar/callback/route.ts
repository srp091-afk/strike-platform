import { connection } from "next/server";

import { getEffectiveUserId } from "@/lib/account-context";
import { resolveAuthOrigin } from "@/lib/auth-redirect";
import { fetchGoogleAccountPrimaryEmail, saveCabinetCalendarToken } from "@/lib/funnels/calendar-booking-server";
import { exchangeCalendarCode, ownedAgent, saveCalendarToken } from "@/lib/google-calendar";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  await connection();
  const origin = resolveAuthOrigin(request);
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";

  if (state.startsWith("funnel:")) {
    const rawTarget = state.slice("funnel:".length);
    const funnelId = rawTarget && rawTarget !== "hub" && UUID_RE.test(rawTarget) ? rawTarget : "";
    const back = new URL(funnelId ? `/funnels/${funnelId}` : "/funnels", origin);
    if (funnelId) back.searchParams.set("tab", "flow");

    const googleError = url.searchParams.get("error");
    if (googleError) {
      back.searchParams.set("calendar", "error");
      back.searchParams.set("message", "Google не подтвердил доступ к календарю.");
      return Response.redirect(back);
    }
    const code = url.searchParams.get("code") ?? "";
    if (!code) {
      back.searchParams.set("calendar", "error");
      back.searchParams.set("message", "Google не вернул код авторизации.");
      return Response.redirect(back);
    }
    try {
      const userId = await getEffectiveUserId();
      if (funnelId) {
        const admin = createSupabaseAdminClient();
        const { data: owned } = await admin
          .from("landings")
          .select("id")
          .eq("id", funnelId)
          .eq("user_id", userId)
          .maybeSingle();
        if (!owned) {
          back.searchParams.set("calendar", "error");
          back.searchParams.set("message", "Воронка не найдена.");
          return Response.redirect(back);
        }
      }
      const refreshToken = await exchangeCalendarCode(request, code);
      if (!refreshToken) {
        back.searchParams.set("calendar", "error");
        back.searchParams.set("message", "Google не выдал постоянный доступ. Отключите приложение в аккаунте Google и подключите снова.");
        return Response.redirect(back);
      }
      const email = await fetchGoogleAccountPrimaryEmail(refreshToken);
      await saveCabinetCalendarToken(userId, refreshToken, email);
      back.searchParams.set("calendar", "connected");
      return Response.redirect(back);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось сохранить календарь.";
      if (message.includes("Нужно войти")) return Response.redirect(new URL("/login", origin));
      back.searchParams.set("calendar", "error");
      back.searchParams.set("message", message);
      return Response.redirect(back);
    }
  }

  const agentId = state;
  const back = new URL(agentId ? `/agents/${agentId}` : "/agents", origin);
  const googleError = url.searchParams.get("error");
  if (googleError) {
    back.searchParams.set("calendar", "error");
    back.searchParams.set("message", "Google не подтвердил доступ к календарю.");
    return Response.redirect(back);
  }
  const code = url.searchParams.get("code") ?? "";
  if (!code || !agentId) {
    back.searchParams.set("calendar", "error");
    back.searchParams.set("message", "Google не вернул код авторизации.");
    return Response.redirect(back);
  }
  try {
    const owned = await ownedAgent(agentId);
    if (!owned) {
      back.searchParams.set("calendar", "error");
      back.searchParams.set("message", "Агент не найден.");
      return Response.redirect(back);
    }
    const refreshToken = await exchangeCalendarCode(request, code);
    if (!refreshToken) {
      back.searchParams.set("calendar", "error");
      back.searchParams.set("message", "Google не выдал постоянный доступ. Отключите приложение в аккаунте Google и подключите снова.");
      return Response.redirect(back);
    }
    await saveCalendarToken(agentId, owned.userId, refreshToken);
    back.searchParams.set("calendar", "connected");
    return Response.redirect(back);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось сохранить календарь.";
    if (message.includes("Нужно войти")) return Response.redirect(new URL("/login", origin));
    back.searchParams.set("calendar", "error");
    back.searchParams.set(
      "message",
      /gcal_refresh_token|schema cache/i.test(message) ? "Примените миграцию 20261120_agent_google_calendar.sql." : "Не удалось подключить Google Calendar.",
    );
    return Response.redirect(back);
  }
}
