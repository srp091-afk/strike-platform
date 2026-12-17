import type {
  CrmTimelineCounts,
  CrmTimelineFilter,
  CrmTimelineItem,
} from "@/lib/crm/timeline-types";

export type CrmFeedChatSummary = {
  count: number;
  conversationId: string;
  provider: string;
  lastMessageBody: string;
  lastMessageRole: "user" | "assistant" | "system";
  lastMessageAt: string;
};

export function matchesTimelineFilter(
  item: CrmTimelineItem,
  filter: CrmTimelineFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "feed") return item.kind !== "chat_message";
  if (filter === "chats") return item.kind === "chat_message";
  if (filter === "calls") return item.kind === "call";
  if (filter === "notes") {
    return (
      item.kind === "activity" &&
      (item.activityType === "note_text" || item.activityType === "note_voice")
    );
  }
  if (filter === "files") {
    return item.kind === "activity" && item.activityType === "file";
  }
  if (filter === "events" || filter === "system") {
    return (
      item.kind === "activity" &&
      (item.activityType === "stage_change" ||
        item.activityType === "deal_created" ||
        item.activityType === "task_created" ||
        item.activityType === "task_done" ||
        item.activityType === "automation_notice")
    );
  }
  return true;
}

export function filterTimelineItems(
  items: CrmTimelineItem[],
  filter: CrmTimelineFilter,
): CrmTimelineItem[] {
  if (filter === "all") return items;
  return items.filter((item) => matchesTimelineFilter(item, filter));
}

export function computeTimelineCounts(items: CrmTimelineItem[]): CrmTimelineCounts {
  const counts: CrmTimelineCounts = {
    all: items.length,
    feed: 0,
    chats: 0,
    calls: 0,
    notes: 0,
    files: 0,
    events: 0,
    system: 0,
  };

  for (const item of items) {
    if (item.kind === "chat_message") {
      counts.chats += 1;
      continue;
    }
    counts.feed += 1;
    if (item.kind === "call") {
      counts.calls += 1;
      continue;
    }
    if (item.activityType === "note_text" || item.activityType === "note_voice") {
      counts.notes += 1;
    } else if (item.activityType === "file") {
      counts.files += 1;
    } else if (
      item.activityType === "stage_change" ||
      item.activityType === "deal_created" ||
      item.activityType === "task_created" ||
      item.activityType === "task_done" ||
      item.activityType === "automation_notice"
    ) {
      counts.events += 1;
      counts.system += 1;
    }
  }

  return counts;
}

export function getChatSummaryForFeed(
  items: CrmTimelineItem[],
): CrmFeedChatSummary | null {
  let count = 0;
  let last: Extract<CrmTimelineItem, { kind: "chat_message" }> | null = null;

  for (const item of items) {
    if (item.kind !== "chat_message") continue;
    count += 1;
    last = item;
  }

  if (!last || count === 0) return null;

  return {
    count,
    conversationId: last.conversationId,
    provider: last.provider,
    lastMessageBody: last.body,
    lastMessageRole: last.role,
    lastMessageAt: last.createdAt,
  };
}
