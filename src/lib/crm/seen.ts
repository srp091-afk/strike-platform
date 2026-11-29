/** Событие для сайдбара: отметка просмотра CRM обновилась в этой вкладке. */
export const CRM_LEADS_SEEN_EVENT = "crm:leads-seen";

export function crmLastSeenKey(userId: string) {
  return `crm_last_seen_at:${userId}`;
}

export function readCrmLastSeen(userId: string) {
  if (!userId || typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(crmLastSeenKey(userId)) ?? "";
  } catch {
    return "";
  }
}

/** Запоминает визит. Более ранняя отметка не затирает позднюю. */
export function markCrmLeadsSeen(userId: string, at: string) {
  if (!userId || typeof window === "undefined") return;
  const nextMs = Date.parse(at);
  if (!Number.isFinite(nextMs)) return;
  const previousMs = Date.parse(readCrmLastSeen(userId));
  const stamp = new Date(Number.isFinite(previousMs) ? Math.max(previousMs, nextMs) : nextMs).toISOString();
  try {
    window.localStorage.setItem(crmLastSeenKey(userId), stamp);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(CRM_LEADS_SEEN_EVENT));
}

/** Непросмотренные новые заявки: созданы строго после последнего визита в /crm. */
export function countUnseenCrmLeads(createdAt: readonly string[], seenAt: string) {
  const seen = Date.parse(seenAt);
  if (!Number.isFinite(seen)) return createdAt.length;
  return createdAt.filter((value) => {
    const time = Date.parse(value);
    return Number.isFinite(time) && time > seen;
  }).length;
}
