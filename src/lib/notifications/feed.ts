export type NoticeCategory = "support" | "crm" | "channel" | "billing" | "site" | "system";

export type CabinetNotice = {
  id: string;
  tone: "warning" | "info";
  category: NoticeCategory;
  preferenceKey?:
    | "lowBalance"
    | "subscription"
    | "channelAlerts"
    | "crmAiMeetings"
    | "crmHandoff"
    | "crmAutoMessages";
  title: string;
  detail: string;
  href: string;
  createdAt: string;
  dedupGroupKey?: string | null;
  dedupPriority?: number;
};

export const NOTICE_WINDOW_DAYS = 30;
export const NOTICE_MAX_ITEMS = 30;

const DAY_MS = 86_400_000;
const ACTION_KEY_PATTERN =
  /^(?:dismiss:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[a-z0-9:._-]{1,140}$/i;

/** Ключ прочтения включает кабинет, чтобы чтение в одном аккаунте не гасило то же событие в другом. */
export function noticeReadKey(cabinetUserId: string, noticeId: string): string {
  return `${cabinetUserId}:${noticeId}`.slice(0, 200);
}

/** Ключ скрытия конкретного уведомления для пользователя в выбранном кабинете. */
export function noticeDismissKey(cabinetUserId: string, noticeId: string): string {
  return `dismiss:${cabinetUserId}:${noticeId}`.slice(0, 200);
}

export function isNoticeActionKey(value: string): boolean {
  return value.length >= 1 && value.length <= 200 && ACTION_KEY_PATTERN.test(value);
}

export function toCompactTimestampToken(iso: string | null | undefined): string {
  if (!iso) return "0";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return "0";
  return Math.floor(ms / 1000).toString(36);
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

function compareNoticePriority(a: CabinetNotice, b: CabinetNotice): number {
  const prioA = a.dedupPriority ?? 0;
  const prioB = b.dedupPriority ?? 0;
  if (prioA !== prioB) return prioB - prioA;
  const timeA = parseTimestampMs(a.createdAt);
  const timeB = parseTimestampMs(b.createdAt);
  const validA = Number.isFinite(timeA);
  const validB = Number.isFinite(timeB);
  if (validA && validB && timeA !== timeB) return timeB - timeA;
  if (validA !== validB) return validA ? -1 : 1;
  return a.id.localeCompare(b.id);
}

/**
 * Дедупликация:
 * 1) по id (сохраняется более свежее createdAt);
 * 2) по непустому dedupGroupKey (например, пара handoff_to_project / created_from_deal):
 *    побеждает более высокий dedupPriority, при равенстве — более свежее createdAt.
 */
export function deduplicateNotices(notices: readonly CabinetNotice[]): CabinetNotice[] {
  const byId = new Map<string, CabinetNotice>();
  for (const notice of notices) {
    const existing = byId.get(notice.id);
    if (!existing || compareNoticePriority(notice, existing) < 0) {
      byId.set(notice.id, notice);
    }
  }

  const result: CabinetNotice[] = [];
  const byGroup = new Map<string, number>();

  for (const notice of byId.values()) {
    const groupKey = typeof notice.dedupGroupKey === "string" ? notice.dedupGroupKey.trim() : "";
    if (!groupKey) {
      result.push(notice);
      continue;
    }
    const existingIndex = byGroup.get(groupKey);
    if (existingIndex === undefined) {
      byGroup.set(groupKey, result.length);
      result.push(notice);
      continue;
    }
    const existing = result[existingIndex]!;
    if (compareNoticePriority(notice, existing) < 0) {
      result[existingIndex] = notice;
    }
  }

  return result;
}

export type BuildNotificationFeedOptions = {
  now?: Date;
  windowDays?: number;
  maxItems?: number;
  cabinetId?: string;
  dismissedKeys?: ReadonlySet<string>;
};

export function buildNotificationFeed(
  notices: readonly CabinetNotice[],
  options: BuildNotificationFeedOptions = {},
): CabinetNotice[] {
  const nowMs = (options.now ?? new Date()).getTime();
  const windowDays = options.windowDays ?? NOTICE_WINDOW_DAYS;
  const maxItems = options.maxItems ?? NOTICE_MAX_ITEMS;
  const cutoffMs = nowMs - windowDays * DAY_MS;
  const cabinetId = options.cabinetId ?? "";
  const dismissed = options.dismissedKeys;

  const deduped = deduplicateNotices(notices);

  const filtered = deduped.filter((notice) => {
    const ts = parseTimestampMs(notice.createdAt);
    if (!Number.isFinite(ts)) return false;
    if (ts < cutoffMs) return false;
    if (cabinetId && dismissed && dismissed.has(noticeDismissKey(cabinetId, notice.id))) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const diff = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  return maxItems >= 0 ? filtered.slice(0, maxItems) : filtered;
}

export type NotificationStateSummary = {
  visibleNotices: CabinetNotice[];
  unreadNotices: CabinetNotice[];
  unreadCount: number;
  readCount: number;
  isRead: (notice: CabinetNotice) => boolean;
};

export function computeNotificationState(
  notices: readonly CabinetNotice[],
  cabinetId: string,
  readKeys: ReadonlySet<string>,
  dismissedKeys: ReadonlySet<string>,
): NotificationStateSummary {
  const visibleNotices = cabinetId
    ? notices.filter((notice) => !dismissedKeys.has(noticeDismissKey(cabinetId, notice.id)))
    : [...notices];

  const isRead = (notice: CabinetNotice) => {
    if (!cabinetId) return true;
    return readKeys.has(noticeReadKey(cabinetId, notice.id));
  };

  const unreadNotices = visibleNotices.filter((notice) => !isRead(notice));
  const unreadCount = unreadNotices.length;
  const readCount = visibleNotices.length - unreadCount;

  return { visibleNotices, unreadNotices, unreadCount, readCount, isRead };
}

export function applyMarkRead(
  readKeys: ReadonlySet<string>,
  cabinetId: string,
  noticeIds: readonly string[],
): Set<string> {
  const next = new Set(readKeys);
  if (!cabinetId) return next;
  for (const id of noticeIds) {
    next.add(noticeReadKey(cabinetId, id));
  }
  return next;
}

export function applyMarkAllRead(
  readKeys: ReadonlySet<string>,
  cabinetId: string,
  notices: readonly CabinetNotice[],
): Set<string> {
  return applyMarkRead(
    readKeys,
    cabinetId,
    notices.map((notice) => notice.id),
  );
}

export function applyDismiss(
  readKeys: ReadonlySet<string>,
  dismissedKeys: ReadonlySet<string>,
  cabinetId: string,
  noticeIds: readonly string[],
): { readKeys: Set<string>; dismissedKeys: Set<string> } {
  const nextRead = new Set(readKeys);
  const nextDismissed = new Set(dismissedKeys);
  if (!cabinetId) return { readKeys: nextRead, dismissedKeys: nextDismissed };
  for (const id of noticeIds) {
    nextRead.add(noticeReadKey(cabinetId, id));
    nextDismissed.add(noticeDismissKey(cabinetId, id));
  }
  return { readKeys: nextRead, dismissedKeys: nextDismissed };
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatTimeHHMM(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatNoticeRelativeTime(
  iso: string,
  locale: "ru" | "en" | "sk",
  now: Date = new Date(),
): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";

  const date = new Date(ms);
  const diffSec = Math.floor((now.getTime() - ms) / 1000);

  if (diffSec < 60 && diffSec >= -60) {
    if (locale === "en") return "just now";
    if (locale === "sk") return "práve teraz";
    return "только что";
  }

  if (diffSec >= 60 && diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    if (locale === "en") return `${mins}m`;
    return `${mins} мин`.replace("мин", locale === "sk" ? "min" : "мин");
  }

  if (sameCalendarDay(date, now)) {
    const time = formatTimeHHMM(date);
    if (locale === "en") return `Today, ${time}`;
    if (locale === "sk") return `Dnes, ${time}`;
    return `Сегодня, ${time}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameCalendarDay(date, yesterday)) {
    const time = formatTimeHHMM(date);
    if (locale === "en") return `Yesterday, ${time}`;
    if (locale === "sk") return `Včera, ${time}`;
    return `Вчера, ${time}`;
  }

  const intlLocale = locale === "en" ? "en-US" : locale === "sk" ? "sk-SK" : "ru-RU";
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(intlLocale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  })
    .format(date)
    .replace(/\.$/, "");
}
