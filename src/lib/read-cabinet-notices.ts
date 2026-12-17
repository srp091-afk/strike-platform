import "server-only";

import { readActiveChannels } from "@/lib/agent-models";
import type { NotificationSettings } from "@/lib/auth-user";
import { collectCabinetNotices, type CabinetNotice, type ChannelAlert } from "@/lib/cabinet-notices";
import { readTimeZone } from "@/lib/outreach-schedule";
import { isMissingSiteTransfersTableError } from "@/lib/sites/transfer-site";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const DEFAULTS: NotificationSettings = {
  lowBalance: true,
  subscription: true,
  channelAlerts: true,
};

const RECENT_MS = 5 * 24 * 60 * 60 * 1000;

export async function readCabinetNotices(userId: string) {
  if (!userId) return [];
  try {
    const admin = createSupabaseAdminClient();
    const [prefs, credits, subscription, recent, channels, crmNotices, transferNotices] = await Promise.all([
      readPrefs(admin, userId),
      readCredits(admin, userId),
      readSubscription(admin, userId),
      readRecentSubscription(admin, userId),
      readChannelAlerts(admin, userId),
      readCrmAutomationNotices(admin, userId),
      readSiteTransferNotices(admin, userId),
    ]);
    return [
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
  } catch (error) {
    console.error("[notices]", error instanceof Error ? error.message : error);
    return [];
  }
}

async function readPrefs(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  const row = await admin.from("profiles").select("notification_settings, timezone").eq("id", userId).maybeSingle();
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
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    lowBalance: record.low_balance !== false,
    subscription: record.subscription !== false,
    channelAlerts: record.channel_alerts !== false,
  };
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
    const statusOnly = await admin.from("profiles").select("subscription_status").eq("id", userId).maybeSingle();
    return {
      status: typeof statusOnly.data?.subscription_status === "string" ? statusOnly.data.subscription_status : null,
      endsAt: null,
    };
  }
  return {
    status: typeof row.data?.subscription_status === "string" ? row.data.subscription_status : null,
    endsAt: typeof row.data?.subscription_ends_at === "string" ? row.data.subscription_ends_at : null,
  };
}

async function readRecentSubscription(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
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

async function readChannelAlerts(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  let full = await admin
    .from("agents")
    .select("id, name, is_active, active_channels, wa_instance_id, wa_phone_number, wa_is_active, instagram_account_id, instagram_access_token")
    .eq("user_id", userId)
    .is("system_role", null);
  if (full.error && isMissingSystemRoleColumnError(full.error.message)) {
    full = await admin
      .from("agents")
      .select("id, name, is_active, active_channels, wa_instance_id, wa_phone_number, wa_is_active, instagram_account_id, instagram_access_token")
      .eq("user_id", userId);
  }
  const rows = full.error ? await readAgentsWithoutInstagram(admin, userId, full.error.message) : (full.data ?? []);
  const problems: ChannelAlert[] = [];
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const agentId = typeof record.id === "string" ? record.id : "";
    if (!agentId) continue;
    const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : "Агент";
    const channels = readActiveChannels(record.active_channels);
    const instance = typeof record.wa_instance_id === "string" ? record.wa_instance_id.trim() : "";
    const phone = typeof record.wa_phone_number === "string" ? record.wa_phone_number.trim() : "";
    if (instance && phone && record.wa_is_active !== true) {
      problems.push({ agentId, agentName: name, provider: "whatsapp", state: "disconnected" });
    }
    const hasInstagram = "instagram_account_id" in record;
    const instagramId = typeof record.instagram_account_id === "string" ? record.instagram_account_id.trim() : "";
    const instagramToken = typeof record.instagram_access_token === "string" ? record.instagram_access_token.trim() : "";
    if (hasInstagram && channels.instagram && (!instagramId || !instagramToken)) {
      problems.push({ agentId, agentName: name, provider: "instagram", state: "error" });
    }
    if (channels.widget && record.is_active !== true) {
      problems.push({ agentId, agentName: name, provider: "widget", state: "disconnected" });
    }
  }

  const integrations = await admin
    .from("integrations")
    .select("agent_id, provider, status")
    .eq("user_id", userId)
    .in("provider", ["whatsapp", "instagram", "widget"])
    .in("status", ["error", "disconnected"]);
  if (integrations.error || !integrations.data) return problems;

  for (const row of integrations.data) {
    const provider = row.provider;
    if (provider !== "whatsapp" && provider !== "instagram" && provider !== "widget") continue;
    const agentId = typeof row.agent_id === "string" ? row.agent_id : "";
    if (!agentId || problems.some((item) => item.agentId === agentId && item.provider === provider)) continue;
    if (row.status !== "error") continue;
    const agent = rows.find((item) => String((item as { id?: unknown }).id) === agentId) as { name?: unknown } | undefined;
    const name = typeof agent?.name === "string" && agent.name.trim() ? agent.name.trim() : "Агент";
    problems.push({ agentId, agentName: name, provider, state: "error" });
  }
  return problems;
}

async function readAgentsWithoutInstagram(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  message: string,
) {
  if (!/instagram_/.test(message)) {
    console.error("[notices] agents", message);
    return [];
  }
  let basic = await admin
    .from("agents")
    .select("id, name, is_active, active_channels, wa_instance_id, wa_phone_number, wa_is_active")
    .eq("user_id", userId)
    .is("system_role", null);
  if (basic.error && isMissingSystemRoleColumnError(basic.error.message)) {
    basic = await admin
      .from("agents")
      .select("id, name, is_active, active_channels, wa_instance_id, wa_phone_number, wa_is_active")
      .eq("user_id", userId);
  }
  if (basic.error) {
    console.error("[notices] agents", basic.error.message);
    return [];
  }
  return basic.data ?? [];
}

async function readCrmAutomationNotices(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<CabinetNotice[]> {
  try {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const res = await admin
      .from("crm_activities")
      .select("id, body, metadata, created_at")
      .eq("user_id", userId)
      .eq("type", "automation_notice")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5);
    if (res.error || !res.data) return [];
    return res.data.map((row) => {
      const record = row as Record<string, unknown>;
      const meta =
        record.metadata && typeof record.metadata === "object" && !Array.isArray(record.metadata)
          ? (record.metadata as Record<string, unknown>)
          : {};
      const stageName = typeof meta.stageName === "string" ? meta.stageName : "";
      const body = typeof record.body === "string" ? record.body.trim() : "";
      return {
        id: `crm-auto-${String(record.id)}`,
        tone: "info",
        title: stageName ? `CRM: ${stageName}` : "Автоматизация CRM",
        detail: body || "Сработал триггер этапа воронки.",
        href: "/crm",
      };
    });
  } catch {
    return [];
  }
}

async function readSiteTransferNotices(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<CabinetNotice[]> {
  try {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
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
      const href = siteType === "quiz" ? `/funnels/${clonedSiteId}` : `/funnels/builder?id=${clonedSiteId}`;

      return {
        id: `site-transfer-${String(record.id)}`,
        tone: "info",
        title: "Получена копия сайта",
        detail: `${sender} передал вам копию сайта «${siteTitle}»`,
        href,
      };
    });
  } catch {
    return [];
  }
}
