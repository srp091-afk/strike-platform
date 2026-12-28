import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOwnedTelegramBot, syncSubscribersFromConversations } from "@/lib/leads/telegram-marketing-server";

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as { agentId?: unknown };
    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const bot = await getOwnedTelegramBot(gate.access.userId, agentId);
    if (!bot) return Response.json({ error: "Telegram-бот не найден." }, { status: 404 });

    const result = await syncSubscribersFromConversations(gate.access.userId, agentId);
    if (result.migrationPending) {
      return Response.json(
        { error: "Примените миграцию 20261240_telegram_marketing_core.sql.", migrationPending: true },
        { status: 503 },
      );
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось синхронизировать базу." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
