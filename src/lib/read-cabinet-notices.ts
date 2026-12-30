import "server-only";

import { readActiveChannels } from "@/lib/agent-models";
import type { NotificationSettings } from "@/lib/auth-user";
import { collectCabinetNotices, type CabinetNotice, type ChannelAlert } from "@/lib/cabinet-notices";
import { buildNotificationFeed, NOTICE_WINDOW_DAYS } from "@/lib/notifications/feed";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  classifyCrmAutomationNotice,
  crmNoticeKindToPreferenceKey,
  filterNoticesByPreferences,
  isCrmAutomationNoticeEnabled,
  parseNotificationSettings,
  resolveCrmAutomationNoticeTitle,
} from "@/lib/notifications/preferences";
import { readTimeZone } from "@/lib/outreach-schedule";
import { isMissingSiteTransfersTableError } from "@/lib/sites/transfer-site";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const DEFAULTS: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS;

const RECENT_MS = 5 * 24 * 60 * 60 * 1000;
const WINDOW_MS = NOTICE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export async function readCabinetNotices(
  userId: string,
  prefsUserId?: string,
): Promise<CabinetNotice[]> {
  if (!userId) return [];
  try {
    const admin = createSupabaseAdminClient();
    const prefs = await readPrefs(admin, prefsUserId || userId);
    const [credits, subscription, recent, channels, crmNotices, transferNotices] =
      await Promise.all([
        readCredits(admin, userId),
        readSubscription(admin, userId),
        readRecentSubscription(admin, userId),
        readChannelAlerts(admin, userId),
        readCrmAutomationNotices(admin, userId, prefs.notifications),
        readSiteTransferNotices(admin, userId),
      ]);
    const raw: CabinetNotice[] = [
      ...transferNotices,
      ...crmNotices,
      ...collectCabinetNotices({
        lowBalance: prefs.notifications.lowBalance,
        subscription: prefs.notifications.subscription,
        channelAlerts: prefs.notifications.channelAlerts,
        timezone: prefs.timezone,
        credits,
        subscriptionStatus: subscription.status,
        subscriptionEndsAt: subscription.endsAt,
        recentSubscriptionAt: recent,
        channels,
      }),
    ];
    return buildNotificationFeed(filterNoticesByPreferences(raw, prefs.notifications));
  } catch (error) {
    console.error("[notices]", error instanceof Error ? error.message : error);
    return [];
  }
}

async function readPrefs(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  const row = await admin
    .from("profiles")
    .select("notification_settings, timezone")
    .eq("id", userId)
    .maybeSingle();
  if (row.error) {
    if (!/notification_settings|timezone/.test(row.error.message)) {
      console.error("[notices] prefs", row.error.message);
    }
    return { notifications: DEFAULTS, timezone: "UTC" };
  }
  return {
    notifications: readNotifications(row.data?.notification_settings),
    timezone: readTimeZone(row.data?.timezone),
  };
}

function readNotifications(value: unknown): NotificationSettings {
  return parseNotificationSettings(value);
}

async function readCredits(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  const row = await admin.from("profiles").select("strike_credits").eq("id", userId).maybeSingle();
  if (row.error || row.data == null) return 0;
  const credits = Number(row.data.strike_credits ?? 0);
  return Number.isFinite(credits) ? credits : 0;
}

async function readSubscription(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  const row = await admin
    .from("profiles")
    .select("subscription_status, subscription_ends_at")
    .eq("id", userId)
    .maybeSingle();
  if (row.error) {
    const statusOnly = await admin
      .from("profiles")
      .select("subscription_status")
      .eq("id", userId)
      .maybeSingle();
    return {
      status:
        typeof statusOnly.data?.subscription_status === "string"
          ? statusOnly.data.subscription_status
          : null,
      endsAt: null,
    };
  }
  return {
    status: typeof row.data?.subscription_status === "string" ? row.data.subscription_status : null,
    endsAt:
      typeof row.data?.subscription_ends_at === "string" ? row.data.subscription_ends_at : null,
  };
}

async function readRecentSubscription(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
) {
  const since = new Date(Date.now() - RECENT_MS).toISOString();
  const row = await admin
    .from("billing_transactions")
    .select("created_at")
    .eq("user_id", userId)
    .eq("kind", "subscription")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (row.error || typeof row.data?.created_at !== "string") return null;
  return row.data.created_at;
}

function pickLatestIso(...values: unknown[]): string | null {
  let maxMs = Number.NEGATIVE_INFINITY;
  for (const val of values) {
    if (typeof val !== "string" || !val.trim()) continue;
    const ms = Date.parse(val);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return Number.isFinite(maxMs) ? new Date(maxMs).toISOString() : null;
}

async function selectAgentsForNotices(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  withInstagram: boolean,
  withUpdatedAt: boolean,
) {
  const cols = [
    "id",
    "name",
    "is_active",
    "active_channels",
    "wa_instance_id",
    "wa_phone_number",
    "wa_is_active",
    "created_at",
    ...(withUpdatedAt ? ["updated_at"] : []),
    ...(withInstagram ? ["instagram_account_id", "instagram_access_token"] : []),
  ].join(", ");

  let res = await admin.from("agents").select(cols).eq("user_id", userId).is("system_role", null);
  if (res.error && isMissingSystemRoleColumnError(res.error.message)) {
    res = await admin.from("agents").select(cols).eq("user_id", userId);
  }
  return res;
}

async function readChannelAlerts(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<ChannelAlert[]> {
  let res = await selectAgentsForNotices(admin, userId, true, true);
  if (res.error && /updated_at/.test(res.error.message)) {
    res = await selectAgentsForNotices(admin, userId, true, false);
  }
  if (res.error && /instagram_/.test(res.error.message)) {
    res = await selectAgentsForNotices(admin, userId, false, true);
    if (res.error && /updated_at/.test(res.error.message)) {
      res = await selectAgentsForNotices(admin, userId, false, false);
    }
  }
  if (res.error) {
    console.error("[notices] agents", res.error.message);
  }

  const rows = (res.error ? [] : (res.data ?? [])) as unknown as Array<Record<string, unknown>>;
  const integrations = await readIntegrationsForNotices(admin, userId);

  const integrationByAgentProvider = new Map<string, Record<string, unknown>>();
  for (const row of integrations) {
    const provider = typeof row.provider === "string" ? row.provider : "";
    const agentId = typeof row.agent_id === "string" ? row.agent_id : "";
    if (!agentId || !provider) continue;
    const key = `${agentId}:${provider}`;
    const prev = integrationByAgentProvider.get(key);
    const prevTs = pickLatestIso(prev?.updated_at, prev?.created_at);
    const curTs = pickLatestIso(row.updated_at, row.created_at);
    if (!prev || (curTs && (!prevTs || Date.parse(curTs) >= Date.parse(prevTs)))) {
      integrationByAgentProvider.set(key, row);
    }
  }

  const problems: ChannelAlert[] = [];
  for (const record of rows) {
    const agentId = typeof record.id === "string" ? record.id : "";
    if (!agentId) continue;
    const name =
      typeof record.name === "string" && record.name.trim() ? record.name.trim() : "Агент";
    const channels = readActiveChannels(record.active_channels);
    const instance = typeof record.wa_instance_id === "string" ? record.wa_instance_id.trim() : "";
    const phone = typeof record.wa_phone_number === "string" ? record.wa_phone_number.trim() : "";
    const agentTs = pickLatestIso(record.updated_at, record.created_at);

    if (instance && phone && record.wa_is_active !== true) {
      const waInt = integrationByAgentProvider.get(`${agentId}:whatsapp`);
      const channelId = typeof waInt?.id === "string" ? waInt.id : instance;
      const updatedAt = pickLatestIso(waInt?.updated_at, agentTs, waInt?.created_at);
      problems.push({
        agentId,
        agentName: name,
        provider: "whatsapp",
        state: "disconnected",
        channelId,
        updatedAt,
      });
    }

    const hasInstagram = "instagram_account_id" in record;
    const instagramId =
      typeof record.instagram_account_id === "string" ? record.instagram_account_id.trim() : "";
    const instagramToken =
      typeof record.instagram_access_token === "string"
        ? record.instagram_access_token.trim()
        : "";
    if (hasInstagram && channels.instagram && (!instagramId || !instagramToken)) {
      const igInt = integrationByAgentProvider.get(`${agentId}:instagram`);
      const updatedAt = pickLatestIso(igInt?.updated_at, agentTs, igInt?.created_at);
      problems.push({
        agentId,
        agentName: name,
        provider: "instagram",
        state: "error",
        channelId: typeof igInt?.id === "string" ? igInt.id : null,
        updatedAt,
      });
    }

    if (channels.widget && record.is_active !== true) {
      const wInt = integrationByAgentProvider.get(`${agentId}:widget`);
      const updatedAt = pickLatestIso(wInt?.updated_at, agentTs, wInt?.created_at);
      problems.push({
        agentId,
        agentName: name,
        provider: "widget",
        state: "disconnected",
        channelId: typeof wInt?.id === "string" ? wInt.id : null,
        updatedAt,
      });
    }
  }

  for (const row of integrations) {
    const provider = row.provider;
    if (provider !== "whatsapp" && provider !== "instagram" && provider !== "widget") continue;
    const agentId = typeof row.agent_id === "string" ? row.agent_id : "";
    if (
      !agentId ||
      problems.some((item) => item.agentId === agentId && item.provider === provider)
    ) {
      continue;
    }
    if (row.status !== "error") continue;
    const agent = rows.find((item) => String(item.id) === agentId);
    const name =
      typeof agent?.name === "string" && agent.name.trim() ? agent.name.trim() : "Агент";
    const updatedAt = pickLatestIso(
      row.updated_at,
      agent?.updated_at,
      row.created_at,
      agent?.created_at,
    );
    problems.push({
      agentId,
      agentName: name,
      provider,
      state: "error",
      channelId: typeof row.id === "string" ? row.id : null,
      updatedAt,
    });
  }

  return problems;
}

async function readIntegrationsForNotices(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<Array<Record<string, unknown>>> {
  const full = await admin
    .from("integrations")
    .select("id, agent_id, provider, status, updated_at, created_at")
    .eq("user_id", userId)
    .in("provider", ["whatsapp", "instagram", "widget"])
    .in("status", ["error", "disconnected"]);

  if (full.error && /updated_at/.test(full.error.message)) {
    const basic = await admin
      .from("integrations")
      .select("id, agent_id, provider, status, created_at")
      .eq("user_id", userId)
      .in("provider", ["whatsapp", "instagram", "widget"])
      .in("status", ["error", "disconnected"]);
    if (basic.error || !basic.data) return [];
    return basic.data as unknown as Array<Record<string, unknown>>;
  }

  if (full.error || !full.data) return [];
  return full.data as unknown as Array<Record<string, unknown>>;
}

async function readCrmAutomationNotices(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  notifications: NotificationSettings,
): Promise<CabinetNotice[]> {
  if (
    !notifications.crmAiMeetings &&
    !notifications.crmHandoff &&
    !notifications.crmAutoMessages
  ) {
    return [];
  }
  try {
    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const res = await admin
      .from("crm_activities")
      .select("id, deal_id, body, metadata, created_at")
      .eq("user_id", userId)
      .eq("type", "automation_notice")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(60);
    if (res.error || !res.data) return [];

    const notices: CabinetNotice[] = [];
    for (const row of res.data) {
      const record = row as Record<string, unknown>;
      const id = String(record.id);
      const dealId = typeof record.deal_id === "string" ? record.deal_id : "";
      const meta =
        record.metadata && typeof record.metadata === "object" && !Array.isArray(record.metadata)
          ? (record.metadata as Record<string, unknown>)
          : {};
      const kind = typeof meta.kind === "string" ? meta.kind : "";
      const body = typeof record.body === "string" ? record.body.trim() : "";
      const createdAt =
        typeof record.created_at === "string" && record.created_at
          ? record.created_at
          : new Date().toISOString();

      const noticeKind = classifyCrmAutomationNotice({ metadata: meta, body });
      if (!isCrmAutomationNoticeEnabled(noticeKind, notifications)) continue;

      const preferenceKey = crmNoticeKindToPreferenceKey(noticeKind);
      const title = resolveCrmAutomationNoticeTitle(noticeKind, { metadata: meta, body });

      if (kind === "handoff_to_project") {
        const projectId = typeof meta.projectId === "string" ? meta.projectId : "";
        notices.push({
          id: projectId ? `crm-handoff-${projectId}` : `crm-activity-${id}`,
          tone: "info",
          category: "crm",
          preferenceKey,
          title,
          detail: body || "Сделка передана в воронку проектов.",
          href: projectId
            ? `/crm?tab=projects&deal=${encodeURIComponent(projectId)}`
            : "/crm?tab=projects",
          createdAt,
          dedupGroupKey: projectId ? `handoff:${projectId}` : null,
          dedupPriority: 2,
        });
        continue;
      }

      if (kind === "created_from_deal") {
        notices.push({
          id: `crm-activity-${id}`,
          tone: "info",
          category: "crm",
          preferenceKey,
          title,
          detail: body || "Создан новый проект из выигранной сделки.",
          href: dealId
            ? `/crm?tab=projects&deal=${encodeURIComponent(dealId)}`
            : "/crm?tab=projects",
          createdAt,
          dedupGroupKey: dealId ? `handoff:${dealId}` : null,
          dedupPriority: 1,
        });
        continue;
      }

      notices.push({
        id: `crm-activity-${id}`,
        tone:
          typeof meta.status === "string" && meta.status === "failed_no_whatsapp"
            ? "warning"
            : "info",
        category: "crm",
        preferenceKey,
        title,
        detail: body || "Сработал триггер этапа воронки.",
        href: dealId ? `/crm?deal=${encodeURIComponent(dealId)}` : "/crm",
        createdAt,
      });
    }
    return notices;
  } catch {
    return [];
  }
}

async function readSiteTransferNotices(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<CabinetNotice[]> {
  try {
    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const res = await admin
      .from("site_transfers")
      .select("id, cloned_site_id, from_name, from_email, site_title, site_type, created_at")
      .eq("to_user_id", userId)
      .not("cloned_site_id", "is", null)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(10);

    if (res.error) {
      if (!isMissingSiteTransfersTableError(res.error)) {
        console.error("[notices] site_transfers", res.error.message);
      }
      return [];
    }

    return (res.data ?? []).map((row) => {
      const record = row as Record<string, unknown>;
      const fromName = typeof record.from_name === "string" ? record.from_name.trim() : "";
      const fromEmail = typeof record.from_email === "string" ? record.from_email.trim() : "";
      const sender = fromName || fromEmail || "Пользователь STRIKE";
      const siteTitle =
        typeof record.site_title === "string" && record.site_title.trim()
          ? record.site_title.trim()
          : "Без названия";
      const clonedSiteId = typeof record.cloned_site_id === "string" ? record.cloned_site_id : "";
      const siteType = typeof record.site_type === "string" ? record.site_type : "quiz";
      const href =
        siteType === "quiz"
          ? `/funnels/${clonedSiteId}`
          : `/funnels/builder?id=${clonedSiteId}`;
      const createdAt =
        typeof record.created_at === "string" && record.created_at
          ? record.created_at
          : new Date().toISOString();

      return {
        id: `site-transfer-${String(record.id)}`,
        tone: "info",
        category: "site",
        title: "Получена копия сайта",
        detail: `${sender} передал вам копию сайта «${siteTitle}»`,
        href,
        createdAt,
      };
    });
  } catch {
    return [];
  }
}
