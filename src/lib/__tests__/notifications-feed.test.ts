import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyDismiss,
  applyMarkAllRead,
  applyMarkRead,
  buildNotificationFeed,
  computeNotificationState,
  formatNoticeRelativeTime,
  isNoticeActionKey,
  noticeDismissKey,
  noticeReadKey,
  type CabinetNotice,
} from "../notifications/feed";

const CABINET_ID = "11111111-1111-4111-8111-111111111111";

function makeNotice(overrides: Partial<CabinetNotice> & Pick<CabinetNotice, "id" | "createdAt">): CabinetNotice {
  return {
    tone: "info",
    category: "crm",
    title: overrides.id,
    detail: "Detail",
    href: "/crm",
    ...overrides,
  };
}

describe("notifications feed", () => {
  it("sorts mixed sources strictly by createdAt DESC", () => {
    const now = new Date("2026-12-30T12:00:00Z");
    const items: CabinetNotice[] = [
      makeNotice({
        id: "wa_disconnected-old",
        category: "channel",
        tone: "warning",
        createdAt: "2026-12-20T09:00:00Z",
      }),
      makeNotice({
        id: "crm-activity-mid",
        category: "crm",
        createdAt: "2026-12-29T18:30:00Z",
      }),
      makeNotice({
        id: "ticket-newest",
        category: "support",
        tone: "warning",
        createdAt: "2026-12-30T11:55:00Z",
      }),
      makeNotice({
        id: "billing-older",
        category: "billing",
        createdAt: "2026-12-25T10:00:00Z",
      }),
    ];

    const feed = buildNotificationFeed(items, { now });
    assert.deepEqual(
      feed.map((n) => n.id),
      ["ticket-newest", "crm-activity-mid", "billing-older", "wa_disconnected-old"],
    );
  });

  it("filters out notices older than windowDays and enforces maxItems", () => {
    const now = new Date("2026-12-30T12:00:00Z");
    const items: CabinetNotice[] = [
      makeNotice({ id: "expired-31d", createdAt: "2026-11-28T11:59:59Z" }),
      makeNotice({ id: "invalid-date", createdAt: "not-a-date" }),
      makeNotice({ id: "fresh-1", createdAt: "2026-12-30T11:00:00Z" }),
      makeNotice({ id: "fresh-2", createdAt: "2026-12-30T10:00:00Z" }),
      makeNotice({ id: "fresh-3", createdAt: "2026-12-30T09:00:00Z" }),
    ];

    const feed = buildNotificationFeed(items, { now, windowDays: 30, maxItems: 2 });
    assert.deepEqual(
      feed.map((n) => n.id),
      ["fresh-1", "fresh-2"],
    );
  });

  it("deduplicates paired handoff notices in favor of handoff_to_project", () => {
    const now = new Date("2026-12-30T12:00:00Z");
    const projectId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const items: CabinetNotice[] = [
      makeNotice({
        id: "crm-activity-project-side",
        title: "Создан проект",
        href: `/crm?tab=projects&deal=${projectId}`,
        createdAt: "2026-12-30T11:17:01Z",
        dedupGroupKey: `handoff:${projectId}`,
        dedupPriority: 1,
      }),
      makeNotice({
        id: `crm-handoff-${projectId}`,
        title: "Передано в реализацию",
        href: `/crm?tab=projects&deal=${projectId}`,
        createdAt: "2026-12-30T11:17:00Z",
        dedupGroupKey: `handoff:${projectId}`,
        dedupPriority: 2,
      }),
      makeNotice({
        id: "crm-activity-other",
        title: "Автоматизация CRM",
        createdAt: "2026-12-30T10:00:00Z",
      }),
    ];

    const feed = buildNotificationFeed(items, { now });
    assert.equal(feed.length, 2);
    assert.equal(feed[0]?.id, `crm-handoff-${projectId}`);
    assert.equal(feed[0]?.title, "Передано в реализацию");
    assert.equal(feed[1]?.id, "crm-activity-other");
  });

  it("tracks unreadCount accurately across markRead, markAllRead, and dismiss", () => {
    const items: CabinetNotice[] = [
      makeNotice({ id: "n1", createdAt: "2026-12-30T11:00:00Z" }),
      makeNotice({ id: "n2", createdAt: "2026-12-30T10:00:00Z" }),
      makeNotice({ id: "n3", createdAt: "2026-12-30T09:00:00Z" }),
    ];

    let readKeys = new Set<string>();
    let dismissedKeys = new Set<string>();

    let state = computeNotificationState(items, CABINET_ID, readKeys, dismissedKeys);
    assert.equal(state.unreadCount, 3);
    assert.equal(state.readCount, 0);

    readKeys = applyMarkRead(readKeys, CABINET_ID, ["n1"]);
    state = computeNotificationState(items, CABINET_ID, readKeys, dismissedKeys);
    assert.equal(state.unreadCount, 2);
    assert.equal(state.readCount, 1);

    // Dismissing an unread notice reduces unreadCount and removes it from visibleNotices.
    const dismissed = applyDismiss(readKeys, dismissedKeys, CABINET_ID, ["n2"]);
    readKeys = dismissed.readKeys;
    dismissedKeys = dismissed.dismissedKeys;
    state = computeNotificationState(items, CABINET_ID, readKeys, dismissedKeys);
    assert.equal(state.visibleNotices.length, 2);
    assert.equal(state.unreadCount, 1);
    assert.equal(state.readCount, 1);

    readKeys = applyMarkAllRead(readKeys, CABINET_ID, state.visibleNotices);
    state = computeNotificationState(items, CABINET_ID, readKeys, dismissedKeys);
    assert.equal(state.unreadCount, 0);
    assert.equal(state.readCount, 2);
  });

  it("validates read and dismiss keys cleanly", () => {
    const rKey = noticeReadKey(CABINET_ID, "wa_disconnected-agent-1-t9z");
    const dKey = noticeDismissKey(CABINET_ID, "wa_disconnected-agent-1-t9z");
    assert.equal(isNoticeActionKey(rKey), true);
    assert.equal(isNoticeActionKey(dKey), true);
    assert.equal(isNoticeActionKey("invalid-key"), false);
    assert.equal(isNoticeActionKey(`dismiss:${CABINET_ID}:`), false);
  });

  it("formats relative timestamps cleanly across ru/en/sk", () => {
    const now = new Date(2026, 11, 30, 12, 0, 0);
    const tenSecAgo = new Date(2026, 11, 30, 11, 59, 50).toISOString();
    const fiveMinAgo = new Date(2026, 11, 30, 11, 55, 0).toISOString();
    const earlierToday = new Date(2026, 11, 30, 8, 17, 0).toISOString();
    const yesterday = new Date(2026, 11, 29, 21, 5, 0).toISOString();
    const older = new Date(2026, 11, 20, 14, 0, 0).toISOString();

    assert.equal(formatNoticeRelativeTime(tenSecAgo, "ru", now), "только что");
    assert.equal(formatNoticeRelativeTime(tenSecAgo, "en", now), "just now");
    assert.equal(formatNoticeRelativeTime(tenSecAgo, "sk", now), "práve teraz");

    assert.equal(formatNoticeRelativeTime(fiveMinAgo, "ru", now), "5 мин");
    assert.equal(formatNoticeRelativeTime(fiveMinAgo, "en", now), "5m");
    assert.equal(formatNoticeRelativeTime(fiveMinAgo, "sk", now), "5 min");

    assert.equal(formatNoticeRelativeTime(earlierToday, "ru", now), "Сегодня, 08:17");
    assert.equal(formatNoticeRelativeTime(earlierToday, "en", now), "Today, 08:17");
    assert.equal(formatNoticeRelativeTime(earlierToday, "sk", now), "Dnes, 08:17");

    assert.equal(formatNoticeRelativeTime(yesterday, "ru", now), "Вчера, 21:05");
    assert.equal(formatNoticeRelativeTime(yesterday, "en", now), "Yesterday, 21:05");
    assert.equal(formatNoticeRelativeTime(yesterday, "sk", now), "Včera, 21:05");

    assert.match(formatNoticeRelativeTime(older, "ru", now), /20/);
  });
});
