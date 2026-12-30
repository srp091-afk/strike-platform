import "server-only";

import { isNoticeActionKey, noticeDismissKey, noticeReadKey } from "@/lib/notifications/feed";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export function isNoticeReadKey(value: string) {
  return isNoticeActionKey(value);
}

/** Какие из переданных ключей этот пользователь уже открывал. Чужие строки не читаются. */
export async function readNotificationReads(userId: string, keys: string[]) {
  const wanted = keys.filter(isNoticeActionKey);
  if (!userId || wanted.length === 0) return [];
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("user_notification_reads")
    .select("notification_key")
    .eq("user_id", userId)
    .in("notification_key", wanted);
  if (error) return [];
  return (data ?? []).map((row) => String(row.notification_key));
}

/** Возвращает одновременно ключи прочитанных и скрытых уведомлений одним запросом. */
export async function readNotificationStates(
  userId: string,
  cabinetId: string,
  noticeIds: readonly string[],
): Promise<{ readKeys: string[]; dismissedKeys: string[] }> {
  if (!userId || !cabinetId || noticeIds.length === 0) {
    return { readKeys: [], dismissedKeys: [] };
  }
  const readWanted = noticeIds.map((id) => noticeReadKey(cabinetId, id)).filter(isNoticeActionKey);
  const dismissWanted = noticeIds
    .map((id) => noticeDismissKey(cabinetId, id))
    .filter(isNoticeActionKey);
  const allWanted = [...new Set([...readWanted, ...dismissWanted])];
  if (allWanted.length === 0) {
    return { readKeys: [], dismissedKeys: [] };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("user_notification_reads")
    .select("notification_key")
    .eq("user_id", userId)
    .in("notification_key", allWanted);
  if (error) return { readKeys: [], dismissedKeys: [] };

  const readKeys: string[] = [];
  const dismissedKeys: string[] = [];
  for (const row of data ?? []) {
    const key = String(row.notification_key);
    if (key.startsWith("dismiss:")) dismissedKeys.push(key);
    else readKeys.push(key);
  }
  return { readKeys, dismissedKeys };
}
