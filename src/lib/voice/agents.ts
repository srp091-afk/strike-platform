import "server-only";

import { revalidatePath } from "next/cache";

import { assertCanCreateAgent } from "@/lib/access";
import { getEffectiveUserId } from "@/lib/account-context";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  DEFAULT_VOICE_CONFIG,
  DEFAULT_VOICE_SYSTEM_PROMPT,
  normalizeVoiceModel,
  readVoiceConfig,
  voiceAgentCreateSchema,
  voiceAgentUpdateSchema,
  type VoiceAgentConfig,
  type VoiceAgentRecord,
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

function mapVoiceAgentRow(
  agentRow: Record<string, unknown>,
  configRow: Record<string, unknown> | null,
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

  return mapVoiceAgentRow(
    agentResult.data as Record<string, unknown>,
    (configResult.data as Record<string, unknown> | null) ?? null,
  );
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
  const mergedConfig: VoiceAgentConfig = readVoiceConfig({
    ...DEFAULT_VOICE_CONFIG,
    ...(input.config ?? {}),
    sc_per_minute: DEFAULT_VOICE_CONFIG.sc_per_minute,
  });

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
  let insertConfig = await admin
    .from("voice_agent_configs")
    .insert({ agent_id: agentId, ...mergedConfig })
    .select("*")
    .single();

  if (insertConfig.error && /thinking_fillers/i.test(insertConfig.error.message)) {
    if (mergedConfig.thinking_fillers.enabled) {
      await admin.from("agents").delete().eq("id", agentId).eq("user_id", userId);
      throw new VoiceAgentError(
        "Примените миграцию 20261204_voice_thinking_fillers.sql, чтобы сохранять настройки заполнения пауз.",
        503,
      );
    }
    const configWithoutFillers = { ...mergedConfig } as Record<string, unknown>;
    delete configWithoutFillers.thinking_fillers;
    insertConfig = await admin
      .from("voice_agent_configs")
      .insert({ agent_id: agentId, ...configWithoutFillers })
      .select("*")
      .single();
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

  return mapVoiceAgentRow(
    insertAgent.data as Record<string, unknown>,
    insertConfig.data as Record<string, unknown>,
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

  const nextConfig = readVoiceConfig({
    ...existing.config,
    ...(input.config ?? {}),
    sc_per_minute: existing.config.sc_per_minute,
  });

  let upsertedConfig = await admin
    .from("voice_agent_configs")
    .upsert({ agent_id: agentId, ...nextConfig }, { onConflict: "agent_id" })
    .select("*")
    .single();

  if (upsertedConfig.error && /thinking_fillers/i.test(upsertedConfig.error.message)) {
    if (nextConfig.thinking_fillers.enabled) {
      throw new VoiceAgentError(
        "Примените миграцию 20261204_voice_thinking_fillers.sql, чтобы сохранять настройки заполнения пауз.",
        503,
      );
    }
    const configWithoutFillers = { ...nextConfig } as Record<string, unknown>;
    delete configWithoutFillers.thinking_fillers;
    upsertedConfig = await admin
      .from("voice_agent_configs")
      .upsert({ agent_id: agentId, ...configWithoutFillers }, { onConflict: "agent_id" })
      .select("*")
      .single();
  }

  if (upsertedConfig.error || !upsertedConfig.data) {
    throw new VoiceAgentError(upsertedConfig.error?.message ?? "Не удалось обновить конфигурацию.", 500);
  }

  revalidatePath("/agents");
  revalidatePath(`/agents/${agentId}`);

  if (!agentRow) {
    const reloaded = await getVoiceAgentById(agentId);
    if (!reloaded) throw new VoiceAgentError("Голосовой агент не найден.", 404);
    return reloaded;
  }

  return mapVoiceAgentRow(agentRow, upsertedConfig.data as Record<string, unknown>);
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
