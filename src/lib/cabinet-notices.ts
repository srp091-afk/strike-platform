import {
  noticeDismissKey,
  noticeReadKey,
  toCompactTimestampToken,
  type CabinetNotice,
  type NoticeCategory,
} from "@/lib/notifications/feed";

export { noticeDismissKey, noticeReadKey, type CabinetNotice, type NoticeCategory };

export type ChannelAlert = {
  agentId: string;
  agentName: string;
  provider: "whatsapp" | "instagram" | "widget";
  state: "error" | "disconnected";
  updatedAt?: string | null;
  channelId?: string | null;
};

const LOW_BALANCE_SC = 100;
const SUBSCRIPTION_WINDOW_DAYS = 5;

const PROVIDER_LABEL = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  widget: "Виджет",
} as const;

export function collectCabinetNotices(input: {
  lowBalance: boolean;
  subscription: boolean;
  channelAlerts: boolean;
  timezone: string;
  credits: number;
  subscriptionStatus: string | null;
  subscriptionEndsAt: string | null;
  recentSubscriptionAt: string | null;
  balanceUpdatedAt?: string | null;
  subscriptionUpdatedAt?: string | null;
  channels: ChannelAlert[];
  now?: Date;
}): CabinetNotice[] {
  const now = input.now ?? new Date();
  const zone = input.timezone || "UTC";
  const notices: CabinetNotice[] = [];

  if (input.lowBalance && input.credits > 0 && input.credits < LOW_BALANCE_SC) {
    notices.push({
      id: "low-balance",
      tone: "warning",
      category: "billing",
      preferenceKey: "lowBalance",
      title: "Низкий баланс",
      detail: `На счёте ${Math.floor(input.credits)} SC. Пополните баланс, пока агенты ещё отвечают.`,
      href: "/billing",
      createdAt: validIsoOrFallback(input.balanceUpdatedAt, now),
    });
  }

  if (input.subscription) {
    const subscription = subscriptionNotice(input, zone, now);
    if (subscription) notices.push(subscription);
  }

  if (input.channelAlerts) {
    const channels = input.channels.slice(0, 5).map((channel) => channelNotice(channel, now));
    notices.push(...channels);
    const rest = input.channels.length - channels.length;
    if (rest > 0) {
      const latestChannelTs = latestValidIso(
        input.channels.map((ch) => ch.updatedAt),
        now,
      );
      notices.push({
        id: "channels-more",
        tone: "warning",
        category: "channel",
        preferenceKey: "channelAlerts",
        title: "Ещё каналы",
        detail: `Ещё ${rest} требуют внимания.`,
        href: "/agents",
        createdAt: latestChannelTs,
      });
    }
  }

  return notices;
}

function subscriptionNotice(
  input: {
    subscriptionStatus: string | null;
    subscriptionEndsAt: string | null;
    recentSubscriptionAt: string | null;
    subscriptionUpdatedAt?: string | null;
  },
  zone: string,
  now: Date,
): CabinetNotice | null {
  const status = (input.subscriptionStatus ?? "").toLowerCase();
  const ends = formatWhen(input.subscriptionEndsAt, zone);
  const days = input.subscriptionEndsAt ? daysUntil(input.subscriptionEndsAt, zone, now) : null;
  const endingSoon = days != null && days >= 0 && days <= SUBSCRIPTION_WINDOW_DAYS;
  const expired = days != null && days < 0;
  const createdAt = validIsoOrFallback(
    input.recentSubscriptionAt ?? input.subscriptionUpdatedAt ?? input.subscriptionEndsAt,
    now,
  );

  if (status === "past_due") {
    return {
      id: "subscription-past-due",
      tone: "warning",
      category: "billing",
      preferenceKey: "subscription",
      title: "Оплата не прошла",
      detail: ends ? `Платёж не прошёл. Оплаченный период до ${ends}.` : "Платёж по подписке не прошёл.",
      href: "/billing",
      createdAt,
    };
  }

  if (status === "canceled" || status === "cancelled") {
    return {
      id: "subscription-canceled",
      tone: "warning",
      category: "billing",
      preferenceKey: "subscription",
      title: "Подписка отменена",
      detail: ends ? `Доступ по текущему периоду до ${ends}.` : "Автопродление выключено.",
      href: "/billing",
      createdAt,
    };
  }

  if (endingSoon || expired) {
    return {
      id: "subscription-ending",
      tone: "warning",
      category: "billing",
      preferenceKey: "subscription",
      title: expired ? "Подписка закончилась" : "Подписка скоро закончится",
      detail: ends ? `Дата в вашем часовом поясе: ${ends}.` : "Проверьте дату в биллинге.",
      href: "/billing",
      createdAt,
    };
  }

  if (status === "active" && input.recentSubscriptionAt && (days == null || days > SUBSCRIPTION_WINDOW_DAYS)) {
    const paid = formatWhen(input.recentSubscriptionAt, zone);
    return {
      id: "subscription-active",
      tone: "info",
      category: "billing",
      preferenceKey: "subscription",
      title: "Подписка активна",
      detail: paid ? `Оплата прошла ${paid}. Продление или активация уже в кабинете.` : "Подписка активирована или продлена.",
      href: "/billing",
      createdAt: validIsoOrFallback(input.recentSubscriptionAt, now),
    };
  }

  return null;
}

function channelNotice(channel: ChannelAlert, now: Date): CabinetNotice {
  const label = PROVIDER_LABEL[channel.provider];
  const broken = channel.state === "error";
  const tsToken = toCompactTimestampToken(channel.updatedAt);
  const idBase =
    channel.provider === "whatsapp" && channel.state === "disconnected"
      ? `wa_disconnected-${channel.channelId || channel.agentId}`
      : `channel-${channel.provider}-${channel.channelId || channel.agentId}`;

  return {
    id: `${idBase}-${tsToken}`.slice(0, 130),
    tone: "warning",
    category: "channel",
    preferenceKey: "channelAlerts",
    title: broken ? `${label}: ошибка` : `${label} отключён`,
    detail: `Агент «${channel.agentName}». Откройте канал и подключите его снова.`,
    href: `/agents/${channel.agentId}`,
    createdAt: validIsoOrFallback(channel.updatedAt, now),
  };
}

function validIsoOrFallback(iso: string | null | undefined, fallback: Date): string {
  if (iso) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return fallback.toISOString();
}

function latestValidIso(isos: Array<string | null | undefined>, fallback: Date): string {
  let maxMs = Number.NEGATIVE_INFINITY;
  for (const iso of isos) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return Number.isFinite(maxMs) ? new Date(maxMs).toISOString() : fallback.toISOString();
}

function formatWhen(iso: string | null, zone: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("ru-RU", { timeZone: zone, day: "numeric", month: "long", year: "numeric" }).format(date);
}

function daysUntil(iso: string, zone: string, now: Date) {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return null;
  const start = calendarDay(now, zone);
  const end = calendarDay(target, zone);
  if (start == null || end == null) return null;
  return Math.round((end - start) / 86_400_000);
}

function calendarDay(date: Date, zone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = Number(parts.find((part) => part.type === "year")?.value);
    const month = Number(parts.find((part) => part.type === "month")?.value);
    const day = Number(parts.find((part) => part.type === "day")?.value);
    if (!year || !month || !day) return null;
    return Date.UTC(year, month - 1, day);
  } catch {
    return null;
  }
}
