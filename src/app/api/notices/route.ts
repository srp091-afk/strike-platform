import { connection } from "next/server";

import { readAccountSwitcher } from "@/lib/account-context";
import { getAccountProfile } from "@/lib/auth-user";
import { noticeReadKey } from "@/lib/cabinet-notices";
import { readNotificationReads } from "@/lib/notification-reads";
import { readCabinetNotices } from "@/lib/read-cabinet-notices";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { readPlatformAdminSupportNotices } from "@/lib/support/notifications";

export async function GET() {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const [access, adminStatus] = await Promise.all([
      readAccountSwitcher().catch(() => ({ activeAccountId: account.id, accounts: [] })),
      getPlatformAdminStatus().catch(() => null),
    ]);
    const walletUserId = access.activeAccountId || account.id;

    const [cabinetNotices, supportNotices] = await Promise.all([
      readCabinetNotices(walletUserId),
      adminStatus?.isAdmin ? readPlatformAdminSupportNotices(15) : Promise.resolve([]),
    ]);

    const notices = [...supportNotices, ...cabinetNotices];
    const readKeys = await readNotificationReads(
      account.id,
      notices.map((notice) => noticeReadKey(walletUserId, notice.id)),
    );

    return Response.json(
      { notices, readKeys, cabinetId: walletUserId },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить уведомления." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
