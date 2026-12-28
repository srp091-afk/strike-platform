import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { isMissingTelegramMarketingTableError } from "@/lib/leads/telegram-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("tg_deep_links")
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
      { error: error instanceof Error ? error.message : "Не удалось удалить ссылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
