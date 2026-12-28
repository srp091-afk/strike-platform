import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isMissingTelegramMarketingTableError,
  normalizeTags,
  type TelegramSubscriberStatus,
} from "@/lib/leads/telegram-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      tags?: unknown;
      status?: unknown;
    };

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.tags !== undefined) {
      patch.tags = normalizeTags(body.tags);
    }
    if (body.status === "active" || body.status === "blocked" || body.status === "unsubscribed") {
      const nextStatus: TelegramSubscriberStatus = body.status;
      patch.status = nextStatus;
      patch.blocked_at = nextStatus === "blocked" ? new Date().toISOString() : null;
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_subscribers")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .maybeSingle();

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261240_telegram_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }
    if (!data) {
      return Response.json({ error: "Подписчик не найден." }, { status: 404 });
    }
    return Response.json({ subscriber: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить подписчика." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
