import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import {
  getSiteLeadWhatsAppStats,
  listSiteWhatsAppChannels,
} from "@/lib/lead-whatsapp/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const gate = await guardModuleRoute("sites", "Нужно войти.");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return Response.json(
      { error: "Некорректный ID сайта." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const admin = createSupabaseAdminClient();
  const userId = gate.access.userId;

  const siteRes = await admin
    .from("landings")
    .select("id, user_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (siteRes.error) {
    return Response.json(
      { error: siteRes.error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!siteRes.data) {
    return Response.json(
      { error: "Сайт не найден." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const [{ channels, agents, defaultTimezone }, stats] = await Promise.all([
    listSiteWhatsAppChannels(userId),
    getSiteLeadWhatsAppStats(userId, id, "funnel"),
  ]);

  return Response.json(
    {
      channels,
      agents,
      defaultTimezone,
      stats,
    },
    { headers: NO_STORE_HEADERS },
  );
}
