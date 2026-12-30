import { connection } from "next/server";

import { readAccountSwitcher } from "@/lib/account-context";
import { getAccountProfile } from "@/lib/auth-user";
import { isNoticeReadKey, readNotificationStates } from "@/lib/notification-reads";
import { buildNotificationFeed } from "@/lib/notifications/feed";
import { readCabinetNotices } from "@/lib/read-cabinet-notices";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { readPlatformAdminSupportNotices } from "@/lib/support/notifications";

export async function GET() {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json(
      { error: "Требуется авторизация." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const [access, adminStatus] = await Promise.all([
      readAccountSwitcher().catch(() => ({ activeAccountId: account.id, accounts: [] })),
      getPlatformAdminStatus().catch(() => null),
    ]);
    const walletUserId = access.activeAccountId || account.id;

    const [cabinetNotices, supportNotices] = await Promise.all([
      readCabinetNotices(walletUserId, account.id),
      adminStatus?.isAdmin ? readPlatformAdminSupportNotices(20) : Promise.resolve([]),
    ]);

    const feed = buildNotificationFeed([...supportNotices, ...cabinetNotices]);
    const { readKeys, dismissedKeys } = await readNotificationStates(
      account.id,
      walletUserId,
      feed.map((notice) => notice.id),
    );
    const notices = buildNotificationFeed(feed, {
      cabinetId: walletUserId,
      dismissedKeys: new Set(dismissedKeys),
    });

    return Response.json(
      { notices, readKeys, dismissedKeys, cabinetId: walletUserId },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить уведомления." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json(
      { error: "Требуется авторизация." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as { keys?: unknown } | null;
    const rawKeys = Array.isArray(body?.keys)
      ? body.keys.filter((item): item is string => typeof item === "string")
      : [];
    const unique = [...new Set(rawKeys.filter(isNoticeReadKey))].slice(0, 60);
    if (unique.length === 0) {
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    }

    const admin = createSupabaseAdminClient();
    const readAt = new Date().toISOString();
    const { error } = await admin.from("user_notification_reads").upsert(
      unique.map((notification_key) => ({
        user_id: account.id,
        notification_key,
        read_at: readAt,
      })),
      { onConflict: "user_id,notification_key" },
    );
    if (error) {
      return Response.json(
        { ok: false, error: error.message },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Не удалось сохранить состояние уведомлений.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
