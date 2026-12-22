import "server-only";

import { readAccess } from "@/lib/access";
import {
  normalizeAgentModel,
  readAgentType,
  readChannelDelays,
  readSplitMessages,
  readWidgetSettings,
  type WidgetSettings,
} from "@/lib/agent-models";
import { readHumanize, type HumanizeSettings } from "@/lib/agents/humanize-text";
import {
  DEFAULT_TEXT_DEMO_ACCENT,
  normalizeSuggestedQuestions,
  normalizeTextDemoAccentColor,
  readTextDemoConfig,
  resolvePublicTextDemoConfig,
  TEXT_DEMO_MAX_GREETING_CHARS,
  TEXT_DEMO_MAX_SUBTITLE_CHARS,
  TEXT_DEMO_MAX_TITLE_CHARS,
  type PublicTextDemoPayload,
  type TextDemoConfig,
} from "@/lib/demo/text-demo-config";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { generateRandomDemoSlug, validateDemoSlug } from "@/lib/voice/types";

export class TextDemoError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "TextDemoError";
    this.status = status;
  }
}

export type LoadedTextDemoAgent = {
  id: string;
  userId: string;
  name: string;
  systemPrompt: string;
  model: string;
  temperature: number;
  isActive: boolean;
  humanize: HumanizeSettings;
  splitMessages: boolean;
  responseDelaySec: number;
  widget: WidgetSettings;
  demo: TextDemoConfig;
  allowWhiteLabel: boolean;
};

export type TextDemoAvailabilityResult =
  | {
      ok: true;
      agent: LoadedTextDemoAgent;
      publicDemo: PublicTextDemoPayload;
    }
  | {
      ok: false;
      reason: "not_found" | "disabled";
      status: number;
      error: string;
      accentColor: string;
      brandName: string;
      logoUrl: string | null;
      showPoweredBy: boolean;
    };

export type WorkspaceTextDemoResponse = {
  demo: TextDemoConfig;
  resolved: PublicTextDemoPayload;
  widgetSettings: WidgetSettings;
  agentName: string;
  allowWhiteLabel: boolean;
};

const HTTP_URL_RE = /^https?:\/\//i;

function isMissingDemoColumnsError(message: string): boolean {
  return /(demo_slug|demo_enabled|demo_config|schema cache)/i.test(message);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function serializeDemoJson(config: TextDemoConfig): Record<string, unknown> {
  return {
    title: config.title,
    subtitle: config.subtitle,
    avatarUrl: config.avatarUrl,
    avatarCleared: config.avatarCleared,
    accentColor: config.accentColor,
    greeting: config.greeting,
    suggestedQuestions: config.suggestedQuestions,
    typingAnimation: config.typingAnimation,
    showLanguagePicker: config.showLanguagePicker,
    voiceInputEnabled: config.voiceInputEnabled,
    hideBranding: config.hideBranding,
  };
}

/** Проверяет, свободен ли slug среди текстовых И голосовых агентов. */
export async function isTextDemoSlugAvailable(
  slug: string,
  excludeAgentId?: string | null,
): Promise<boolean> {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) return false;
  const admin = createSupabaseAdminClient();

  let voiceQuery = admin
    .from("voice_agent_configs")
    .select("agent_id")
    .ilike("demo_slug", normalized)
    .limit(1);
  if (excludeAgentId) voiceQuery = voiceQuery.neq("agent_id", excludeAgentId);

  let textQuery = admin
    .from("agents")
    .select("id")
    .ilike("demo_slug", normalized)
    .limit(1);
  if (excludeAgentId) textQuery = textQuery.neq("id", excludeAgentId);

  const [voiceRes, textRes] = await Promise.all([voiceQuery, textQuery]);

  if (voiceRes.error) {
    if (!isMissingDemoColumnsError(voiceRes.error.message)) return false;
  } else if (voiceRes.data && voiceRes.data.length > 0) {
    return false;
  }

  if (textRes.error) {
    if (!isMissingDemoColumnsError(textRes.error.message)) return false;
    // Fallback до применения миграции: проверяем active_channels->text_demo->>slug
    let fallbackQuery = admin
      .from("agents")
      .select("id")
      .eq("active_channels->text_demo->>slug", normalized)
      .limit(1);
    if (excludeAgentId) fallbackQuery = fallbackQuery.neq("id", excludeAgentId);
    const fallbackRes = await fallbackQuery;
    if (!fallbackRes.error && fallbackRes.data && fallbackRes.data.length > 0) {
      return false;
    }
  } else if (textRes.data && textRes.data.length > 0) {
    return false;
  }

  return true;
}

export async function generateUniqueDemoSlug(excludeAgentId?: string | null): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = generateRandomDemoSlug(9);
    if (await isTextDemoSlugAvailable(candidate, excludeAgentId)) {
      return candidate;
    }
  }
  return `${generateRandomDemoSlug(6)}${Date.now().toString(36).slice(-3)}`;
}

async function fetchAgentRowById(
  agentId: string,
  effectiveUserId: string,
): Promise<{ row: Record<string, unknown> | null; hasDemoColumns: boolean }> {
  const admin = createSupabaseAdminClient();
  const baseFields =
    "id, user_id, name, system_prompt, model, temperature, is_active, agent_type, active_channels, channel_delays, split_messages, widget_position, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator";

  const full = await admin
    .from("agents")
    .select(`${baseFields}, demo_enabled, demo_slug, demo_config`)
    .eq("id", agentId)
    .eq("user_id", effectiveUserId)
    .maybeSingle();

  if (!full.error) {
    return { row: full.data as Record<string, unknown> | null, hasDemoColumns: true };
  }

  if (!isMissingDemoColumnsError(full.error.message)) {
    throw new TextDemoError(full.error.message, 500);
  }

  const fallback = await admin
    .from("agents")
    .select(baseFields)
    .eq("id", agentId)
    .eq("user_id", effectiveUserId)
    .maybeSingle();

  if (fallback.error) {
    throw new TextDemoError(fallback.error.message, 500);
  }
  return { row: fallback.data as Record<string, unknown> | null, hasDemoColumns: false };
}

export async function loadWorkspaceTextAgentDemo(
  agentId: string,
  effectiveUserId: string,
): Promise<WorkspaceTextDemoResponse> {
  const [{ row }, access] = await Promise.all([
    fetchAgentRowById(agentId, effectiveUserId),
    readAccess(effectiveUserId),
  ]);

  if (!row) {
    throw new TextDemoError("Агент не найден.", 404);
  }
  if (readAgentType(row.agent_type) === "voice") {
    throw new TextDemoError("Для голосового агента демо настраивается в редакторе голоса.", 400);
  }

  const widgetSettings = readWidgetSettings(row);
  const demo = readTextDemoConfig(row);
  const agentName = typeof row.name === "string" ? row.name : "";
  const allowWhiteLabel = access.limits.allowWhiteLabel;
  const responseDelaySec = readChannelDelays(row.channel_delays).web_widget;

  return {
    demo,
    resolved: resolvePublicTextDemoConfig({
      agentName,
      widget: widgetSettings,
      demo,
      allowWhiteLabel,
      responseDelaySec,
    }),
    widgetSettings,
    agentName,
    allowWhiteLabel,
  };
}

export async function saveWorkspaceTextAgentDemo(
  agentId: string,
  effectiveUserId: string,
  patchInput: unknown,
): Promise<WorkspaceTextDemoResponse> {
  const patch = asRecord(patchInput);
  const [{ row, hasDemoColumns }, access] = await Promise.all([
    fetchAgentRowById(agentId, effectiveUserId),
    readAccess(effectiveUserId),
  ]);

  if (!row) {
    throw new TextDemoError("Агент не найден.", 404);
  }
  if (readAgentType(row.agent_type) === "voice") {
    throw new TextDemoError("Для голосового агента демо настраивается в редакторе голоса.", 400);
  }

  const existing = readTextDemoConfig(row);
  const allowWhiteLabel = access.limits.allowWhiteLabel;

  const nextEnabled = typeof patch.enabled === "boolean" ? patch.enabled : existing.enabled;
  const regenerateSlug = patch.regenerateSlug === true;

  let nextSlug = existing.slug;
  if (regenerateSlug) {
    nextSlug = await generateUniqueDemoSlug(agentId);
  } else if (typeof patch.slug === "string") {
    const rawSlug = patch.slug.trim();
    if (rawSlug) {
      const validated = validateDemoSlug(rawSlug);
      if (!validated.ok) {
        throw new TextDemoError(validated.error, 400);
      }
      if (validated.slug !== existing.slug) {
        const available = await isTextDemoSlugAvailable(validated.slug, agentId);
        if (!available) {
          throw new TextDemoError("Этот адрес уже занят другим агентом.", 409);
        }
      }
      nextSlug = validated.slug;
    } else if (nextEnabled) {
      nextSlug = await generateUniqueDemoSlug(agentId);
    } else {
      nextSlug = "";
    }
  } else if (nextEnabled && !nextSlug) {
    nextSlug = await generateUniqueDemoSlug(agentId);
  }

  let nextAvatarUrl = existing.avatarUrl;
  let nextAvatarCleared = existing.avatarCleared;
  if ("avatarCleared" in patch && typeof patch.avatarCleared === "boolean") {
    nextAvatarCleared = patch.avatarCleared;
    if (nextAvatarCleared) nextAvatarUrl = null;
  }
  if ("avatarUrl" in patch) {
    if (patch.avatarUrl === null || patch.avatarUrl === "") {
      nextAvatarUrl = null;
    } else if (typeof patch.avatarUrl === "string") {
      const trimmed = patch.avatarUrl.trim();
      if (!HTTP_URL_RE.test(trimmed)) {
        throw new TextDemoError("URL аватара должен начинаться с http:// или https://.", 400);
      }
      nextAvatarUrl = trimmed.slice(0, 1000);
      nextAvatarCleared = false;
    }
  }

  let nextHideBranding = existing.hideBranding;
  if ("hideBranding" in patch) {
    if (patch.hideBranding === null) {
      nextHideBranding = null;
    } else if (typeof patch.hideBranding === "boolean") {
      if (patch.hideBranding && !allowWhiteLabel) {
        throw new TextDemoError("Скрытие брендинга STRIKE (White-label) доступно на тарифе Agency.", 403);
      }
      nextHideBranding = patch.hideBranding;
    }
  }

  const nextDemo: TextDemoConfig = {
    enabled: nextEnabled,
    slug: nextSlug,
    title:
      typeof patch.title === "string"
        ? patch.title.trim().slice(0, TEXT_DEMO_MAX_TITLE_CHARS)
        : existing.title,
    subtitle:
      typeof patch.subtitle === "string"
        ? patch.subtitle.trim().slice(0, TEXT_DEMO_MAX_SUBTITLE_CHARS)
        : existing.subtitle,
    avatarUrl: nextAvatarUrl,
    avatarCleared: nextAvatarCleared,
    accentColor:
      typeof patch.accentColor === "string"
        ? normalizeTextDemoAccentColor(patch.accentColor, "")
        : existing.accentColor,
    greeting:
      typeof patch.greeting === "string"
        ? patch.greeting.trim().slice(0, TEXT_DEMO_MAX_GREETING_CHARS)
        : existing.greeting,
    suggestedQuestions:
      "suggestedQuestions" in patch
        ? normalizeSuggestedQuestions(patch.suggestedQuestions)
        : existing.suggestedQuestions,
    typingAnimation:
      typeof patch.typingAnimation === "boolean" ? patch.typingAnimation : existing.typingAnimation,
    showLanguagePicker:
      typeof patch.showLanguagePicker === "boolean"
        ? patch.showLanguagePicker
        : existing.showLanguagePicker,
    voiceInputEnabled:
      typeof patch.voiceInputEnabled === "boolean"
        ? patch.voiceInputEnabled
        : existing.voiceInputEnabled,
    hideBranding: nextHideBranding,
  };

  const admin = createSupabaseAdminClient();
  const demoJson = serializeDemoJson(nextDemo);

  const persistFallback = async () => {
    const activeChannels = asRecord(row.active_channels);
    const nextChannels = {
      ...activeChannels,
      text_demo: {
        enabled: nextDemo.enabled,
        slug: nextDemo.slug,
        config: demoJson,
      },
    };
    const { error } = await admin
      .from("agents")
      .update({ active_channels: nextChannels })
      .eq("id", agentId)
      .eq("user_id", effectiveUserId);
    if (error) throw new TextDemoError(error.message, 500);
  };

  if (hasDemoColumns) {
    const { error } = await admin
      .from("agents")
      .update({
        demo_enabled: nextDemo.enabled,
        demo_slug: nextDemo.slug || null,
        demo_config: demoJson,
      })
      .eq("id", agentId)
      .eq("user_id", effectiveUserId);

    if (error) {
      if (error.code === "23505") {
        throw new TextDemoError("Этот адрес уже занят другим агентом.", 409);
      }
      if (isMissingDemoColumnsError(error.message)) {
        await persistFallback();
      } else {
        throw new TextDemoError(error.message, 500);
      }
    }
  } else {
    await persistFallback();
  }

  const widgetSettings = readWidgetSettings(row);
  const agentName = typeof row.name === "string" ? row.name : "";
  const responseDelaySec = readChannelDelays(row.channel_delays).web_widget;

  return {
    demo: nextDemo,
    resolved: resolvePublicTextDemoConfig({
      agentName,
      widget: widgetSettings,
      demo: nextDemo,
      allowWhiteLabel,
      responseDelaySec,
    }),
    widgetSettings,
    agentName,
    allowWhiteLabel,
  };
}

/**
 * Загружает текстового агента по публичному `demo_slug` и проверяет доступность.
 * Возвращает СТРОГО безопасный `publicDemo` без промптов, ключей и email владельца.
 */
export async function loadPublicTextAgentByDemoSlug(
  rawSlug: string,
): Promise<TextDemoAvailabilityResult> {
  const checked = validateDemoSlug(rawSlug);
  if (!checked.ok) {
    return {
      ok: false,
      reason: "not_found",
      status: 404,
      error: "Демо-страница не найдена.",
      accentColor: DEFAULT_TEXT_DEMO_ACCENT,
      brandName: "",
      logoUrl: null,
      showPoweredBy: true,
    };
  }

  const admin = createSupabaseAdminClient();
  const baseSelect =
    "id, user_id, name, system_prompt, model, temperature, is_active, agent_type, active_channels, channel_delays, split_messages, widget_position, widget_agent_name, widget_operator_name, widget_auto_open, widget_open_delay, widget_color_header_bg, widget_color_header_text, widget_greeting, widget_avatar_agent, widget_avatar_operator";

  const lookup = async (withDemoCols: boolean, withSystemRole: boolean) => {
    const selectCols = withDemoCols ? `${baseSelect}, demo_enabled, demo_slug, demo_config` : baseSelect;
    let query = admin.from("agents").select(selectCols);
    query = withDemoCols
      ? query.ilike("demo_slug", checked.slug)
      : query.eq("active_channels->text_demo->>slug", checked.slug);
    if (withSystemRole) query = query.is("system_role", null);
    return query.maybeSingle();
  };

  let res = await lookup(true, true);
  if (res.error && isMissingSystemRoleColumnError(res.error.message)) {
    res = await lookup(true, false);
  }
  if (res.error && isMissingDemoColumnsError(res.error.message)) {
    res = await lookup(false, true);
    if (res.error && isMissingSystemRoleColumnError(res.error.message)) {
      res = await lookup(false, false);
    }
  }

  const row = res.data as unknown as Record<string, unknown> | null;
  if (res.error || !row || typeof row.id !== "string" || typeof row.user_id !== "string") {
    return {
      ok: false,
      reason: "not_found",
      status: 404,
      error: "Демо-страница не найдена.",
      accentColor: DEFAULT_TEXT_DEMO_ACCENT,
      brandName: "",
      logoUrl: null,
      showPoweredBy: true,
    };
  }

  if (readAgentType(row.agent_type) === "voice") {
    return {
      ok: false,
      reason: "not_found",
      status: 404,
      error: "Демо-страница не найдена.",
      accentColor: DEFAULT_TEXT_DEMO_ACCENT,
      brandName: "",
      logoUrl: null,
      showPoweredBy: true,
    };
  }

  const demo = readTextDemoConfig(row);
  const widget = readWidgetSettings(row);
  const agentName = typeof row.name === "string" ? row.name : "";
  const access = await readAccess(row.user_id);
  const allowWhiteLabel = access.limits.allowWhiteLabel;
  const responseDelaySec = readChannelDelays(row.channel_delays).web_widget;

  const publicDemo = resolvePublicTextDemoConfig({
    agentName,
    widget,
    demo,
    allowWhiteLabel,
    responseDelaySec,
  });

  if (row.is_active !== true || !demo.enabled || demo.slug !== checked.slug) {
    return {
      ok: false,
      reason: "disabled",
      status: 404,
      error: "Публичное демо отключено владельцем.",
      accentColor: publicDemo.accentColor,
      brandName: publicDemo.displayName,
      logoUrl: publicDemo.avatarUrl,
      showPoweredBy: publicDemo.showPoweredBy,
    };
  }

  // Читаем humanize отдельным безопасным запросом (колонка опциональна).
  let humanizeRaw: unknown = null;
  const humRes = await admin.from("agents").select("humanize").eq("id", row.id).maybeSingle();
  if (!humRes.error && humRes.data) {
    humanizeRaw = (humRes.data as Record<string, unknown>).humanize;
  }

  const loadedAgent: LoadedTextDemoAgent = {
    id: row.id,
    userId: row.user_id,
    name: agentName,
    systemPrompt: typeof row.system_prompt === "string" ? row.system_prompt : "",
    model: normalizeAgentModel(row.model),
    temperature: Number.isFinite(Number(row.temperature))
      ? Math.min(2, Math.max(0, Number(row.temperature)))
      : 0.7,
    isActive: true,
    humanize: readHumanize(humanizeRaw),
    splitMessages: readSplitMessages(row.split_messages),
    responseDelaySec,
    widget,
    demo,
    allowWhiteLabel,
  };

  return {
    ok: true,
    agent: loadedAgent,
    publicDemo,
  };
}
