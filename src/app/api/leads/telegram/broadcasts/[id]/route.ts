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
import { getOwnedBroadcast } from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const broadcast = await getOwnedBroadcast(gate.access.userId, id);
    if (!broadcast) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    return Response.json({ broadcast }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const existing = await getOwnedBroadcast(gate.access.userId, id);
    if (!existing) return Response.json({ error: "Рассылка не найдена." }, { status: 404 });
    if (existing.status === "sending") {
      return Response.json({ error: "Поставьте рассылку на паузу перед редактированием." }, { status: 409 });
    }
    if (existing.status === "completed") {
      return Response.json({ error: "Завершённую рассылку нельзя редактировать. Дублируйте её." }, { status: 409 });
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (typeof body.name === "string") patch.name = body.name.trim().slice(0, 140) || "Новая рассылка";
    if (typeof body.message_text === "string") patch.message_text = body.message_text.slice(0, 4096);
    if (body.media_type === "none" || body.media_type === "photo" || body.media_type === "document") {
      const mediaType: TelegramBroadcastMediaType = body.media_type;
      patch.media_type = mediaType;
      if (mediaType === "none") patch.media_url = null;
    }
    if (typeof body.media_url === "string") {
      patch.media_url = body.media_url.trim().slice(0, 1000) || null;
    } else if (body.media_url === null) {
      patch.media_url = null;
    }
    if (body.buttons !== undefined) patch.buttons = normalizeBroadcastButtons(body.buttons);
    if (body.audience_filter !== undefined) patch.audience_filter = normalizeAudienceFilter(body.audience_filter);
    if (typeof body.inject_to_agent_context === "boolean") {
      patch.inject_to_agent_context = body.inject_to_agent_context;
    }
    if (body.scheduled_at === null) {
      patch.scheduled_at = null;
    } else if (typeof body.scheduled_at === "string" && body.scheduled_at.trim()) {
      const parsed = new Date(body.scheduled_at);
      if (!Number.isNaN(parsed.getTime())) patch.scheduled_at = parsed.toISOString();
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_broadcasts")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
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
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("tg_broadcasts")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261240_telegram_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить рассылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
