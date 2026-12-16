import { connection } from "next/server";

import { getAccountProfile } from "@/lib/auth-user";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { resolveQuickPrompts } from "@/lib/support/pure";
import {
  buildUserTelegramSupportLink,
  getActiveSupportThread,
  getSupportSettings,
  listUserRecentTickets,
} from "@/lib/support/server";

export async function GET(request: Request) {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const url = new URL(request.url);
    const pathname = url.searchParams.get("pathname") ?? "/";
    const lang = url.searchParams.get("lang") === "en" ? "en" : "ru";

    const [adminStatus, settings, thread, recentTickets] = await Promise.all([
      getPlatformAdminStatus(),
      getSupportSettings(),
      getActiveSupportThread(account.id),
      listUserRecentTickets(account.id, 5),
    ]);

    const telegramDeepLink = buildUserTelegramSupportLink(account.id, settings.telegramBotUsername);

    return Response.json(
      {
        enabled: settings.enabled,
        isAdmin: adminStatus.isAdmin,
        telegramBotUsername: settings.telegramBotUsername,
        telegramDeepLink,
        welcomeMessage: settings.welcomeMessage,
        responseTimeHint: settings.responseTimeHint,
        quickPrompts: resolveQuickPrompts(pathname, settings.quickPrompts, lang),
        profile: {
          name: account.displayName,
          email: account.email,
        },
        thread: {
          id: thread.threadId,
          mode: thread.mode,
          messages: thread.messages,
        },
        recentTickets,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить конфигурацию поддержки." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
