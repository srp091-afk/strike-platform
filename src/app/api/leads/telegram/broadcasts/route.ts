import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  buildBroadcastPreviewRow,
  isMissingTelegramMarketingTableError,
  normalizeAudienceFilter,
  normalizeBroadcastButtons,
  type TelegramBroadcastMediaType,
} from "@/lib/leads/telegram-marketing";
import { getOwnedTelegramBot } from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const agentId = new URL(request.url).searchParams.get("agentId")?.trim() ?? "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .select("*")
      .eq("user_id", gate.access.userId)
      .eq("agent_id", agentId)
      .order("created_at", { ascending: false });

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ broadcasts: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }

    return Response.json(
      {
        broadcasts: (data ?? []).map((row) => buildBroadcastPreviewRow(row as Record<string, unknown>)),
        migrationPending: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить рассылки." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const bot = await getOwnedTelegramBot(gate.access.userId, agentId);
    if (!bot) return Response.json({ error: "Telegram-бот не найден." }, { status: 404 });

    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 140) : "Новая рассылка";
    const messageText = typeof body.message_text === "string" ? body.message_text.slice(0, 4096) : "";
    const mediaType: TelegramBroadcastMediaType =
      body.media_type === "photo" || body.media_type === "document" ? body.media_type : "none";
    const mediaUrl =
      mediaType !== "none" && typeof body.media_url === "string" && body.media_url.trim()
        ? body.media_url.trim().slice(0, 1000)
        : null;
    const buttons = normalizeBroadcastButtons(body.buttons);
    const audienceFilter = normalizeAudienceFilter(body.audience_filter);
    const injectToAgentContext = body.inject_to_agent_context !== false;
    const scheduledAt =
      typeof body.scheduled_at === "string" && body.scheduled_at.trim()
        ? new Date(body.scheduled_at).toISOString()
        : null;

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .insert({
        user_id: gate.access.userId,
        agent_id: agentId,
        name,
        status: "draft",
        message_text: messageText,
        media_type: mediaType,
        media_url: mediaUrl,
        buttons,
        audience_filter: audienceFilter,
        inject_to_agent_context: injectToAgentContext,
        scheduled_at: scheduledAt,
      })
      .select("*")
      .single();

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261240_telegram_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }

    return Response.json(
      { broadcast: buildBroadcastPreviewRow(data as Record<string, unknown>) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось создать рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
