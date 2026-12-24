import { connection } from "next/server";

import { getEffectiveUserId } from "@/lib/account-context";
import { resolveAuthOrigin } from "@/lib/auth-redirect";
import { googleAuthUrl } from "@/lib/google-calendar";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  await connection();
  const origin = resolveAuthOrigin(request);
  const url = new URL(request.url);
  const funnelId = url.searchParams.get("funnelId")?.trim() ?? "";
  const backPath = funnelId && UUID_RE.test(funnelId) ? `/funnels/${funnelId}` : "/funnels";
  const back = new URL(backPath, origin);

  try {
    const userId = await getEffectiveUserId();
    if (funnelId && UUID_RE.test(funnelId)) {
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

    const state = funnelId && UUID_RE.test(funnelId) ? `funnel:${funnelId}` : "funnel:hub";
    return Response.redirect(googleAuthUrl(request, state));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось начать подключение Google Calendar.";
    if (message.includes("Нужно войти")) return Response.redirect(new URL("/login", origin));
    back.searchParams.set("calendar", "error");
    back.searchParams.set("message", message);
    return Response.redirect(back);
  }
}
