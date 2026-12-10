/** Чистая группировка, сортировка и перестановка карточек кампаний по секциям без серверных/DOM-зависимостей. */

export type CampaignSectionKey = "active" | "paused" | "completed";
export type CampaignFilterKey = "all" | CampaignSectionKey;

export type CampaignSortableItem = {
  id: string;
  status: string;
  sent_today?: number;
  daily_limit?: number;
};

export type GroupedCampaigns<T extends CampaignSortableItem> = {
  active: T[];
  paused: T[];
  completed: T[];
  ordered: T[];
  counts: {
    all: number;
    active: number;
    paused: number;
    completed: number;
  };
};

export function isDailyLimitCampaign(campaign: CampaignSortableItem): boolean {
  if (campaign.status === "daily_limit") return true;
  if (campaign.status !== "active" && campaign.status !== "running") return false;
  const limit = campaign.daily_limit ?? 0;
  const sentToday = campaign.sent_today ?? 0;
  return limit > 0 && sentToday >= limit;
}

export function classifyCampaignSection(campaign: CampaignSortableItem): CampaignSectionKey {
  if (campaign.status === "active" || campaign.status === "running" || campaign.status === "daily_limit") {
    return "active";
  }
  if (campaign.status === "completed" || campaign.status === "finished" || campaign.status === "stopped") {
    return "completed";
  }
  return "paused";
}

export function groupAndSortCampaigns<T extends CampaignSortableItem>(
  campaigns: readonly T[],
): GroupedCampaigns<T> {
  const running: T[] = [];
  const dailyLimited: T[] = [];
  const paused: T[] = [];
  const completed: T[] = [];

  for (const campaign of campaigns) {
    const section = classifyCampaignSection(campaign);
    if (section === "active") {
      if (isDailyLimitCampaign(campaign)) {
        dailyLimited.push(campaign);
      } else {
        running.push(campaign);
      }
    } else if (section === "completed") {
      completed.push(campaign);
    } else {
      paused.push(campaign);
    }
  }

  const active = [...running, ...dailyLimited];
  return {
    active,
    paused,
    completed,
    ordered: [...active, ...paused, ...completed],
    counts: {
      all: campaigns.length,
      active: active.length,
      paused: paused.length,
      completed: completed.length,
    },
  };
}

export function reorderCampaignIdsWithinSection<T extends CampaignSortableItem>(
  grouped: GroupedCampaigns<T>,
  section: CampaignSectionKey,
  activeId: string,
  overId: string,
): string[] | null {
  if (!activeId || !overId || activeId === overId) return null;
  const sectionItems = grouped[section];
  const from = sectionItems.findIndex((item) => item.id === activeId);
  const to = sectionItems.findIndex((item) => item.id === overId);
  if (from < 0 || to < 0 || from === to) return null;

  const moved = [...sectionItems];
  const [picked] = moved.splice(from, 1);
  moved.splice(to, 0, picked);

  const normalizedIds = groupAndSortCampaigns(moved)[section].map((item) => item.id);
  const previousIds = sectionItems.map((item) => item.id);
  if (normalizedIds.every((id, index) => id === previousIds[index])) {
    return null;
  }

  const activeIds = section === "active" ? normalizedIds : grouped.active.map((item) => item.id);
  const pausedIds = section === "paused" ? normalizedIds : grouped.paused.map((item) => item.id);
  const completedIds = section === "completed" ? normalizedIds : grouped.completed.map((item) => item.id);
  return [...activeIds, ...pausedIds, ...completedIds];
}
