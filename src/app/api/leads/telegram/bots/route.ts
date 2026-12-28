import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { listUserTelegramBots } from "@/lib/leads/telegram-marketing-server";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const result = await listUserTelegramBots(gate.access.userId);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить Telegram-ботов." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
