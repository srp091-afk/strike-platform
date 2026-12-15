import "server-only";

import { revalidatePath } from "next/cache";

import { assertCanCreateAgent } from "@/lib/access";
import { getEffectiveUserId } from "@/lib/account-context";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getDemoVoiceSecondsUsed, isDemoSlugAvailable } from "@/lib/voice/demo";
import { sanitizeDemoConfigForSave } from "@/lib/voice/demo-utils";
import { parseEmailRecipients } from "@/lib/voice/lead-integrations";
import {
  DEFAULT_VOICE_CONFIG,
  DEFAULT_VOICE_SYSTEM_PROMPT,
  generateRandomDemoSlug,
  normalizeVoiceModel,
  readVoiceConfig,
  validateDemoSlug,
  voiceAgentCreateSchema,
  voiceAgentUpdateSchema,
  type VoiceAgentConfig,
  type VoiceAgentRecord,
  type VoiceDemoConfig,
} from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class VoiceAgentError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function isMissingVoiceMigration(message: string) {
  return /agent_type|voice_agent_configs|schema cache/i.test(message);
}

function isMissingLeadIntegrationsMigration(message: string) {
  return /telegram_enabled|telegram_template|email_recipients|email_subject|email_template|sheets_enabled|sheets_mode|sheets_sheet_name|sheets_webhook_url/i.test(
    message,
  );
}

function isMissingAmbienceMigration(message: string) {
  return /ambience_preset|ambience_volume|foley_typing_thinking|foley_typing_notes|foley_action_click|foley_call_connect/i.test(
    message,
  );
}

function isMissingOptionalConfigColumn(message: string) {
  return (
    isMissingDemoMigration(message) ||
    isMissingLeadIntegrationsMigration(message) ||
    isMissingAmbienceMigration(message) ||
    /thinking_fillers|backchanneling|silence_reengage|visual_mode|avatar_url|show_avatar_on_launcher|dialog_mode|allow_view_switch|bubble_style|sync_text_with_speech|launcher_style|launcher_animation|hook_enabled|hook_style|hook_text|hook_subtext|hook_delay_sec|hook_show_wave|hook_typing_intro/i.test(
      message,
    )
  );
}

function isMissingAvatarChatMigration(message: string) {
  return /visual_mode|avatar_url|show_avatar_on_launcher|dialog_mode|allow_view_switch/i.test(message);
}

function isMissingLauncherHooksMigration(message: string) {
  return /launcher_style|launcher_animation|hook_enabled|hook_text|hook_subtext|hook_delay_sec|hook_show_wave|hook_typing_intro/i.test(
    message,
  );
}

function buildFallbackConfigPayload(
  payload: Record<string, unknown>,
  config: VoiceAgentConfig,
  errorMessage: string,
): Record<string, unknown> {
  if (isMissingDemoMigration(errorMessage) && config.demo.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_agent_demo_links.sql, чтобы включать публичные демо-ссылки.",
      503,
    );
  }
  if (/thinking_fillers/i.test(errorMessage) && config.thinking_fillers.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_thinking_fillers.sql, чтобы сохранять настройки заполнения пауз.",
      503,
    );
  }
  if (/backchanneling/i.test(errorMessage) && config.backchanneling.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_backchanneling.sql, чтобы сохранять настройки поддакивания.",
      503,
    );
  }
  if (/silence_reengage/i.test(errorMessage) && config.silence_reengage.enabled) {
    throw new VoiceAgentError(
      "Примените миграцию 20261204_voice_silence_reengage.sql, чтобы сохранять настройки напоминаний при тишине.",
      503,
    );
  }
  if (
    isMissingAvatarChatMigration(errorMessage) &&
    (config.visual_mode === "avatar" || config.dialog_mode === "hybrid" || Boolean(config.avatar_url))
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_avatar_and_chat.sql, чтобы сохранять аватар и режим «Голос + Чат».",
      503,
    );
  }
  if (/bubble_style/i.test(errorMessage) && config.bubble_style !== "soft") {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_bubble_style.sql, чтобы сохранять стиль сообщений.",
      503,
    );
  }
  if (/sync_text_with_speech/i.test(errorMessage) && config.sync_text_with_speech === false) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_sync_text.sql, чтобы сохранять настройку синхронного появления текста.",
      503,
    );
  }
  if (
    isMissingLauncherHooksMigration(errorMessage) &&
    (config.launcher_style !== "accent" ||
      config.launcher_animation !== "none" ||
      config.hook_enabled ||
      Boolean(config.hook_text.trim()) ||
      Boolean(config.hook_subtext.trim()))
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_launcher_hooks.sql, чтобы сохранять стили кнопки и визуальный хук.",
      503,
    );
  }
  if (/hook_style/i.test(errorMessage) && config.hook_style !== "classic") {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_widget_hook_style.sql, чтобы сохранять стиль облачка хука.",
      503,
    );
  }
  if (
    isMissingLeadIntegrationsMigration(errorMessage) &&
    (Boolean(config.telegram_template.trim()) ||
      Boolean(config.email_subject.trim()) ||
      Boolean(config.email_template.trim()) ||
      config.sheets_enabled ||
      Boolean(config.sheets_webhook_url.trim()) ||
      parseEmailRecipients(config.email_recipients).valid.length > 1)
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_agent_lead_integrations.sql, чтобы сохранять шаблоны уведомлений, несколько Email и Google Таблицы.",
      503,
    );
  }

  if (
    isMissingAmbienceMigration(errorMessage) &&
    (config.ambience_preset !== "none" ||
      config.foley_typing_thinking ||
      config.foley_typing_notes ||
      config.foley_action_click ||
      config.foley_call_connect)
  ) {
    throw new VoiceAgentError(
      "Примените миграцию 20261212_voice_ambience_and_active_backchannel.sql, чтобы сохранять атмосферу помещения и звуки присутствия.",
      503,
    );
  }

  const next = { ...payload };
  if (isMissingAmbienceMigration(errorMessage)) {
    delete next.ambience_preset;
    delete next.ambience_volume;
    delete next.foley_typing_thinking;
    delete next.foley_typing_notes;
    delete next.foley_action_click;
    delete next.foley_call_connect;
  }
  if (/thinking_fillers/i.test(errorMessage)) delete next.thinking_fillers;
  if (/backchanneling/i.test(errorMessage)) delete next.backchanneling;
  if (/silence_reengage/i.test(errorMessage)) delete next.silence_reengage;
  if (/bubble_style/i.test(errorMessage)) delete next.bubble_style;
  if (/sync_text_with_speech/i.test(errorMessage)) delete next.sync_text_with_speech;
  if (/hook_style/i.test(errorMessage)) delete next.hook_style;
  if (isMissingLeadIntegrationsMigration(errorMessage)) {
    delete next.telegram_enabled;
    delete next.telegram_template;
    delete next.email_recipients;
    delete next.email_subject;
    delete next.email_template;
    delete next.sheets_enabled;
    delete next.sheets_mode;
    delete next.sheets_sheet_name;
    delete next.sheets_webhook_url;
  }
  if (isMissingLauncherHooksMigration(errorMessage)) {
    delete next.launcher_style;
    delete next.launcher_animation;
    delete next.hook_enabled;
    delete next.hook_text;
    delete next.hook_subtext;
    delete next.hook_delay_sec;
    delete next.hook_show_wave;
    delete next.hook_typing_intro;
  }
  if (isMissingAvatarChatMigration(errorMessage)) {
    delete next.visual_mode;
    delete next.avatar_url;
    delete next.show_avatar_on_launcher;
    delete next.dialog_mode;
    delete next.allow_view_switch;
  }
  if (isMissingDemoMigration(errorMessage)) {
    delete next.demo_enabled;
    delete next.demo_slug;
    delete next.demo_config;
  }
  return next;
}

function isMissingDemoMigration(message: string) {
  return /demo_slug|demo_enabled|demo_config/i.test(message);
}

function isDuplicateDemoSlugError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "23505" || /demo_slug/i.test(error.message ?? "");
}

function toVoiceConfigDbPayload(config: VoiceAgentConfig): Record<string, unknown> {
  const { demo, ...rest } = config;
  const demoJson = {
    theme: demo.theme,
    accentColor: demo.accentColor,
    brandName: demo.brandName,
    logoUrl: demo.logoUrl,
    suggestedQuestions: demo.suggestedQuestions,
    expiresAt: demo.expiresAt,
    maxTotalMinutes: demo.maxTotalMinutes,
    maxSessionMinutes: demo.maxSessionMinutes,
    showPoweredBy: demo.showPoweredBy,
    usageResetAt: demo.usageResetAt,
  };
  return {
    ...rest,
    demo_enabled: demo.enabled,
    demo_slug: demo.slug || null,
    demo_config: demoJson,
  };
}

async function resolveDemoSlugForSave(
  demo: VoiceDemoConfig,
  excludeAgentId?: string | null,
): Promise<VoiceDemoConfig> {
  if (demo.slug) {
    const checked = validateDemoSlug(demo.slug);
    if (!checked.ok) {
      throw new VoiceAgentError(checked.error, 400);
    }
    const available = await isDemoSlugAvailable(checked.slug, excludeAgentId);
    if (!available) {
      throw new VoiceAgentError("Эта демо-ссылка уже занята другим агентом. Выберите другое имя.", 409);
    }
    return { ...demo, slug: checked.slug };
  }

  if (!demo.enabled) {
    return demo;
  }

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = generateRandomDemoSlug(9);
    const available = await isDemoSlugAvailable(candidate, excludeAgentId);
    if (available) {
      return { ...demo, slug: candidate };
    }
  }
  throw new VoiceAgentError("Не удалось подобрать уникальную демо-ссылку. Попробуйте ещё раз.", 500);
}

function mapVoiceAgentRow(
  agentRow: Record<string, unknown>,
  configRow: Record<string, unknown> | null,
  demoUsedSeconds = 0,
): VoiceAgentRecord {
  return {
    id: String(agentRow.id),
    agent_type: "voice",
    name: typeof agentRow.name === "string" && agentRow.name ? agentRow.name : "Голосовой агент",
    system_prompt: typeof agentRow.system_prompt === "string" ? agentRow.system_prompt : "",
    model: normalizeVoiceModel(agentRow.model),
    temperature: Number.isFinite(Number(agentRow.temperature)) ? Number(agentRow.temperature) : 0.7,
    is_active: agentRow.is_active !== false,
    telegram_chat_id: typeof agentRow.telegram_chat_id === "string" && agentRow.telegram_chat_id ? agentRow.telegram_chat_id : null,
    notify_email_enabled: agentRow.notify_email_enabled === true,
    notify_email_address:
      typeof agentRow.notify_email_address === "string" && agentRow.notify_email_address ? agentRow.notify_email_address : null,
    created_at: typeof agentRow.created_at === "string" ? agentRow.created_at : new Date().toISOString(),
    config: readVoiceConfig(configRow),
    demo_used_seconds: demoUsedSeconds,
  };
}

/** Читает голосового агента с проверкой прав владельца. */
export async function getVoiceAgentById(agentId: string): Promise<VoiceAgentRecord | null> {
  if (!UUID_PATTERN.test(agentId)) return null;
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();

  const agentResult = await admin
    .from("agents")
    .select(
      "id, agent_type, name, system_prompt, model, temperature, is_active, telegram_chat_id, notify_email_enabled, notify_email_address, created_at",
    )
    .eq("id", agentId)
    .eq("user_id", userId)
    .maybeSingle();

  if (agentResult.error) {
    if (isMissingVoiceMigration(agentResult.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(agentResult.error.message, 500);
  }

  if (!agentResult.data || agentResult.data.agent_type !== "voice") {
    return null;
  }

  const configResult = await admin.from("voice_agent_configs").select("*").eq("agent_id", agentId).maybeSingle();
  if (configResult.error) {
    if (isMissingVoiceMigration(configResult.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(configResult.error.message, 500);
  }

  const mapped = mapVoiceAgentRow(
    agentResult.data as Record<string, unknown>,
    (configResult.data as Record<string, unknown> | null) ?? null,
  );
  const demoUsedSeconds = mapped.config.demo.slug
    ? await getDemoVoiceSecondsUsed(agentId, mapped.config.demo)
    : 0;
  return { ...mapped, demo_used_seconds: demoUsedSeconds };
}

/** Создаёт нового голосового агента в agents + voice_agent_configs. */
export async function createVoiceAgent(rawInput: unknown): Promise<VoiceAgentRecord> {
  const parsed = voiceAgentCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new VoiceAgentError(parsed.error.issues[0]?.message ?? "Проверьте параметры голосового агента.", 400);
  }

  const userId = await getEffectiveUserId();
  await assertCanCreateAgent(userId);

  const input = parsed.data;
  const admin = createSupabaseAdminClient();
  const rawMerged = readVoiceConfig({
    ...DEFAULT_VOICE_CONFIG,
    ...(input.config ?? {}),
    sc_per_minute: DEFAULT_VOICE_CONFIG.sc_per_minute,
  });
  const resolvedDemo = await resolveDemoSlugForSave(rawMerged.demo);
  const mergedConfig: VoiceAgentConfig = {
    ...rawMerged,
    demo: sanitizeDemoConfigForSave(null, resolvedDemo),
  };

  const insertAgent = await admin
    .from("agents")
    .insert({
      user_id: userId,
      agent_type: "voice",
      name: input.name.trim(),
      system_prompt: input.system_prompt ?? DEFAULT_VOICE_SYSTEM_PROMPT,
      model: normalizeVoiceModel(input.model),
      temperature: input.temperature ?? 0.7,
      is_active: input.is_active ?? true,
      active_channels: { whatsapp: false, telegram: false, instagram: false, widget: false },
      ...(input.telegram_chat_id !== undefined ? { telegram_chat_id: input.telegram_chat_id || null } : {}),
      ...(input.notify_email_enabled !== undefined ? { notify_email_enabled: input.notify_email_enabled } : {}),
      ...(input.notify_email_address !== undefined ? { notify_email_address: input.notify_email_address || null } : {}),
    })
    .select(
      "id, agent_type, name, system_prompt, model, temperature, is_active, telegram_chat_id, notify_email_enabled, notify_email_address, created_at",
    )
    .single();

  if (insertAgent.error || !insertAgent.data) {
    if (insertAgent.error && isMissingVoiceMigration(insertAgent.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(insertAgent.error?.message ?? "Не удалось создать голосового агента.", 500);
  }

  const agentId = String(insertAgent.data.id);
  let insertPayload = toVoiceConfigDbPayload(mergedConfig);
  let insertConfig = await admin
    .from("voice_agent_configs")
    .insert({ agent_id: agentId, ...insertPayload })
    .select("*")
    .single();

  for (let pass = 0; pass < 12 && insertConfig.error && isMissingOptionalConfigColumn(insertConfig.error.message); pass += 1) {
    try {
      insertPayload = buildFallbackConfigPayload(insertPayload, mergedConfig, insertConfig.error.message);
    } catch (error) {
      await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
      throw error;
    }
    insertConfig = await admin
      .from("voice_agent_configs")
      .insert({ agent_id: agentId, ...insertPayload })
      .select("*")
      .single();
  }

  if (insertConfig.error && isDuplicateDemoSlugError(insertConfig.error)) {
    await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
    throw new VoiceAgentError("Эта демо-ссылка уже занята другим агентом. Выберите другое имя.", 409);
  }

  if (insertConfig.error || !insertConfig.data) {
    // Откатываем строку агента, если не удалось создать конфигурацию.
    await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
    if (insertConfig.error && isMissingVoiceMigration(insertConfig.error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(insertConfig.error?.message ?? "Не удалось сохранить конфигурацию голосового агента.", 500);
  }

  revalidatePath("/agents");
  revalidatePath("/dashboard");
  if (mergedConfig.demo.slug) {
    revalidatePath(`/demo/${mergedConfig.demo.slug}`);
  }

  return mapVoiceAgentRow(
    insertAgent.data as Record<string, unknown>,
    insertConfig.data as Record<string, unknown>,
    0,
  );
}

/** Обновляет параметры голосового агента и его конфигурацию в voice_agent_configs. */
export async function updateVoiceAgent(agentId: string, rawInput: unknown): Promise<VoiceAgentRecord> {
  if (!UUID_PATTERN.test(agentId)) {
    throw new VoiceAgentError("Некорректный ID агента.", 400);
  }

  const parsed = voiceAgentUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new VoiceAgentError(parsed.error.issues[0]?.message ?? "Проверьте параметры голосового агента.", 400);
  }

  const existing = await getVoiceAgentById(agentId);
  if (!existing) {
    throw new VoiceAgentError("Голосовой агент не найден.", 404);
  }

  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();
  const input = parsed.data;

  const agentPatch: Record<string, unknown> = {};
  if (input.name !== undefined) agentPatch.name = input.name.trim();
  if (input.system_prompt !== undefined) agentPatch.system_prompt = input.system_prompt;
  if (input.model !== undefined) agentPatch.model = normalizeVoiceModel(input.model);
  if (input.temperature !== undefined) agentPatch.temperature = input.temperature;
  if (input.is_active !== undefined) agentPatch.is_active = input.is_active;
  if (input.telegram_chat_id !== undefined) agentPatch.telegram_chat_id = input.telegram_chat_id || null;
  if (input.notify_email_enabled !== undefined) agentPatch.notify_email_enabled = input.notify_email_enabled;
  if (input.notify_email_address !== undefined) agentPatch.notify_email_address = input.notify_email_address || null;

  let agentRow: Record<string, unknown> | null = null;
  if (Object.keys(agentPatch).length > 0) {
    const updated = await admin
      .from("agents")
      .update(agentPatch)
      .eq("id", agentId)
      .eq("user_id", userId)
      .eq("agent_type", "voice")
      .select(
        "id, agent_type, name, system_prompt, model, temperature, is_active, telegram_chat_id, notify_email_enabled, notify_email_address, created_at",
      )
      .maybeSingle();

    if (updated.error) {
      throw new VoiceAgentError(updated.error.message, 500);
    }
    if (!updated.data) {
      throw new VoiceAgentError("Голосовой агент не найден.", 404);
    }
    agentRow = updated.data as Record<string, unknown>;
  }

  const rawNextConfig = readVoiceConfig({
    ...existing.config,
    ...(input.config ?? {}),
    demo: input.config?.demo ? { ...existing.config.demo, ...input.config.demo } : existing.config.demo,
    sc_per_minute: existing.config.sc_per_minute,
  });
  const resolvedDemo = await resolveDemoSlugForSave(rawNextConfig.demo, agentId);
  const nextConfig: VoiceAgentConfig = {
    ...rawNextConfig,
    demo: sanitizeDemoConfigForSave(existing.config.demo, resolvedDemo),
  };

  let upsertPayload = toVoiceConfigDbPayload(nextConfig);
  let upsertedConfig = await admin
    .from("voice_agent_configs")
    .upsert({ agent_id: agentId, ...upsertPayload }, { onConflict: "agent_id" })
    .select("*")
    .single();

  for (let pass = 0; pass < 12 && upsertedConfig.error && isMissingOptionalConfigColumn(upsertedConfig.error.message); pass += 1) {
    upsertPayload = buildFallbackConfigPayload(upsertPayload, nextConfig, upsertedConfig.error.message);
    upsertedConfig = await admin
      .from("voice_agent_configs")
      .upsert({ agent_id: agentId, ...upsertPayload }, { onConflict: "agent_id" })
      .select("*")
      .single();
  }

  if (upsertedConfig.error && isDuplicateDemoSlugError(upsertedConfig.error)) {
    throw new VoiceAgentError("Эта демо-ссылка уже занята другим агентом. Выберите другое имя.", 409);
  }

  if (upsertedConfig.error || !upsertedConfig.data) {
    throw new VoiceAgentError(upsertedConfig.error?.message ?? "Не удалось обновить конфигурацию.", 500);
  }

  revalidatePath("/agents");
  revalidatePath(`/agents/${agentId}`);
  if (existing.config.demo.slug) {
    revalidatePath(`/demo/${existing.config.demo.slug}`);
  }
  if (nextConfig.demo.slug && nextConfig.demo.slug !== existing.config.demo.slug) {
    revalidatePath(`/demo/${nextConfig.demo.slug}`);
  }

  const demoUsedSeconds = nextConfig.demo.slug
    ? await getDemoVoiceSecondsUsed(agentId, nextConfig.demo)
    : 0;

  if (!agentRow) {
    const reloaded = await getVoiceAgentById(agentId);
    if (!reloaded) throw new VoiceAgentError("Голосовой агент не найден.", 404);
    return reloaded;
  }

  return mapVoiceAgentRow(agentRow, upsertedConfig.data as Record<string, unknown>, demoUsedSeconds);
}

/** Удаляет голосового агента (каскадно удалятся voice_agent_configs, voice_sessions и файлы БЗ). */
export async function deleteVoiceAgent(agentId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(agentId)) {
    throw new VoiceAgentError("Некорректный ID агента.", 400);
  }
  const userId = await getEffectiveUserId();
  const admin = createSupabaseAdminClient();

  const { data, error } = await admin
    .from("agents")
    .delete()
    .eq("id", agentId)
    .eq("user_id", userId)
    .eq("agent_type", "voice")
    .select("id")
    .maybeSingle();

  if (error) {
    if (isMissingVoiceMigration(error.message)) {
      throw new VoiceAgentError("Примените миграцию 20261203_voice_agents.sql.", 503);
    }
    throw new VoiceAgentError(error.message, 500);
  }

  revalidatePath("/agents");
  revalidatePath("/dashboard");
  return Boolean(data);
}
