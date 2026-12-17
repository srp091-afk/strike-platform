import "server-only";

import { readAccess } from "@/lib/access";
import { readActiveChannels, readWidgetSettings, type WidgetSettings } from "@/lib/agent-models";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { readPublicAnalytics } from "@/lib/widget-analytics";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type WidgetConfig = WidgetSettings & {
  agentId: string;
  /** Имя агента из карточки (запасной вариант подписи, если widget_agent_name пуст). */
  agentName: string;
  /** Номер счётчика Метрики. Публичный, в конфиг виджета отдаётся. */
  ym_counter_id: string | null;
  /** Measurement ID GA4. Публичный, в конфиг виджета отдаётся. */
  ga4_measurement_id: string | null;
  /** Слать события в уже установленный на сайте gtag / dataLayer. */
  ga4_enabled: boolean;
};

/**
 * Публичная конфигурация виджета по ID агента. Возвращает только то, что можно
 * показывать посетителям сайта: без системного промпта и секретов каналов.
 */
export async function getWidgetConfig(agentId: string): Promise<WidgetConfig | null> {
  if (!UUID_PATTERN.test(agentId)) return null;
  const supabase = createSupabaseAdminClient();

  const withPosition = await supabase
    .from("agents")
    .select(
      "id, name, is_active, widget_position, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator",
    )
    .eq("id", agentId)
    .maybeSingle();

  const withSettings = withPosition.error?.message.includes("widget_position")
    ? await supabase
        .from("agents")
        .select(
          "id, name, is_active, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator",
        )
        .eq("id", agentId)
        .maybeSingle()
    : withPosition;

  // Миграция widget_* ещё не применена: отдаём виджет с дефолтными настройками.
  const row = withSettings.error?.message.includes("widget_")
    ? (
        await supabase
          .from("agents")
          .select("id, name, is_active")
          .eq("id", agentId)
          .maybeSingle()
      ).data
    : withSettings.data;

  if (!row || row.is_active !== true) return null;

  // Выключенный тумблер Web Widget в настройках агента скрывает виджет на сайтах.
  const channels = await supabase.from("agents").select("user_id, active_channels").eq("id", agentId).maybeSingle();
  if (!channels.error && !readActiveChannels(channels.data?.active_channels).widget) return null;

  const settings = readWidgetSettings({
    ...(row as Record<string, unknown>),
    active_channels: channels.error ? undefined : channels.data?.active_channels,
  });
  if (settings.widget_hide_branding && channels.data?.user_id) {
    const ownerAccess = await readAccess(String(channels.data.user_id)).catch(() => null);
    settings.widget_hide_branding = Boolean(ownerAccess?.limits.allowWhiteLabel);
  } else {
    settings.widget_hide_branding = false;
  }

  const analytics = await supabase
    .from("agents")
    .select("ym_counter_id, ga4_measurement_id, ga4_enabled")
    .eq("id", agentId)
    .maybeSingle();

  return {
    agentId: String(row.id),
    agentName: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "STRIKE",
    ...settings,
    ...readPublicAnalytics(analytics.error ? null : (analytics.data as Record<string, unknown> | null)),
  };
}
