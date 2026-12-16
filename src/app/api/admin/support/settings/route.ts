import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { sendAdminTestNotification } from "@/lib/support/notifications";
import { sanitizeQuickPromptsInput } from "@/lib/support/pure";
import { getSupportSettings, saveSupportSettings } from "@/lib/support/server";

function errorStatus(error: unknown): number {
  return error instanceof PlatformAdminError ? error.status : 500;
}

export async function GET() {
  await connection();
  try {
    await requirePlatformAdmin();
    const settings = await getSupportSettings();
    return Response.json({ settings }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить настройки." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return Response.json({ error: "Некорректный JSON." }, { status: 400 });

    const settings = await saveSupportSettings({
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      telegramBotUsername: typeof body.telegramBotUsername === "string" ? body.telegramBotUsername : undefined,
      adminNotifyTelegramChatId:
        body.adminNotifyTelegramChatId === null || typeof body.adminNotifyTelegramChatId === "string"
          ? body.adminNotifyTelegramChatId
          : undefined,
      adminNotifyEmail:
        body.adminNotifyEmail === null || typeof body.adminNotifyEmail === "string" ? body.adminNotifyEmail : undefined,
      welcomeMessage: typeof body.welcomeMessage === "string" ? body.welcomeMessage : undefined,
      responseTimeHint: typeof body.responseTimeHint === "string" ? body.responseTimeHint : undefined,
      telegramStartGreeting:
        typeof body.telegramStartGreeting === "string" ? body.telegramStartGreeting : undefined,
      quickPrompts: body.quickPrompts !== undefined ? sanitizeQuickPromptsInput(body.quickPrompts) : undefined,
    });

    return Response.json({ settings }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить настройки." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const current = await getSupportSettings();
    const telegramChatId =
      typeof body?.telegramChatId === "string" ? body.telegramChatId : current.adminNotifyTelegramChatId;
    const email = typeof body?.email === "string" ? body.email : current.adminNotifyEmail;

    const outcome = await sendAdminTestNotification({ telegramChatId, email });
    return Response.json(outcome, { status: outcome.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отправить тест." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
