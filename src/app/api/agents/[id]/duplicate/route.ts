import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { AGENT_LIMIT_MESSAGE, assertCanCreateAgent } from "@/lib/access";
import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { DEFAULT_ACTIVE_CHANNELS, normalizeAgentModel, readAgentType } from "@/lib/agent-models";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { DEFAULT_VOICE_CONFIG, normalizeVoiceModel, readVoiceConfig } from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWLEDGE_BUCKET = "knowledge_bases";
const MAX_NAME_LENGTH = 120;
const CHUNK_PAGE_SIZE = 200;
const CHUNK_INSERT_BATCH = 50;

/** Поведенческие и виджет-поля текстового агента (канальные токены и CRM-секреты не копируются). */
const TEXT_AGENT_COPY_COLUMNS = [
  "channel_delays",
  "human_handoff_duration",
  "limit_agent_messages",
  "limit_client_messages",
  "limit_total_messages",
  "split_messages",
  "split_pause_min_sec",
  "split_pause_max_sec",
  "followup_enabled",
  "followup_interval_hours",
  "followup_max_count",
  "followup_template",
  "humanize",
  "anti_bot",
  "read_links_in_chat",
  "widget_position",
  "widget_agent_name",
  "widget_operator_name",
  "widget_auto_open",
  "widget_open_delay",
  "widget_color_header_bg",
  "widget_color_header_text",
  "widget_greeting",
  "widget_avatar_agent",
  "widget_avatar_operator",
] as const;

const COMMON_OPTIONAL_COLUMNS = [
  "agent_type",
  "telegram_chat_id",
  "notify_email_enabled",
  "notify_email_address",
  "crm_config",
] as const;

const EXCLUDED_VOICE_CONFIG_KEYS = new Set(["agent_id", "created_at", "updated_at"]);

function errorStatus(error: unknown): number {
  if (error instanceof Error) {
    if (error.message.includes("Нужно войти")) return 401;
    if (error.message === AGENT_LIMIT_MESSAGE) return 403;
  }
  return deniedStatus(error);
}

function buildDuplicateName(rawName: unknown): string {
  const base = typeof rawName === "string" && rawName.trim() ? rawName.trim() : "Агент";
  const suffix = " (копия)";
  const trimmedBase = base.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd();
  return `${trimmedBase}${suffix}`;
}

function extractStoragePath(fileUrl: string): string {
  if (!fileUrl) return "";
  if (!fileUrl.includes("://")) return fileUrl.replace(/^\/+/, "");
  const marker = `/${KNOWLEDGE_BUCKET}/`;
  const index = fileUrl.indexOf(marker);
  if (index === -1) return "";
  return decodeURIComponent(fileUrl.slice(index + marker.length).split("?")[0] ?? "");
}

function safeCopySuffix(pathOrName: string): string {
  const base = pathOrName.split("/").pop() || "file";
  const withoutTimestamp = base.replace(/^\d+_/, "");
  const ascii = withoutTimestamp.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return ascii.slice(0, 96) || "file";
}

function buildClonedAgentPayload(
  source: Record<string, unknown>,
  userId: string,
): Record<string, unknown> {
  const agentType = readAgentType(source.agent_type);
  const payload: Record<string, unknown> = {
    user_id: userId,
    name: buildDuplicateName(source.name),
    system_prompt: typeof source.system_prompt === "string" ? source.system_prompt : "",
    model: agentType === "voice" ? normalizeVoiceModel(source.model) : normalizeAgentModel(source.model),
    temperature: Number.isFinite(Number(source.temperature)) ? Number(source.temperature) : 0.7,
    is_active: source.is_active !== false,
    active_channels: { ...DEFAULT_ACTIVE_CHANNELS },
  };

  for (const key of COMMON_OPTIONAL_COLUMNS) {
    if (key in source) payload[key] = source[key];
  }

  if (agentType === "text") {
    for (const key of TEXT_AGENT_COPY_COLUMNS) {
      if (key in source) payload[key] = source[key];
    }
  }

  return payload;
}

function buildClonedVoiceConfigPayload(
  sourceConfig: Record<string, unknown> | null,
  newAgentId: string,
): Record<string, unknown> {
  if (!sourceConfig) {
    const defaults = readVoiceConfig(DEFAULT_VOICE_CONFIG);
    const { demo, ...rest } = defaults;
    return {
      agent_id: newAgentId,
      ...rest,
      demo_enabled: false,
      demo_slug: null,
      demo_config: {
        theme: demo.theme,
        accentColor: demo.accentColor,
        brandName: demo.brandName,
        logoUrl: demo.logoUrl,
        suggestedQuestions: demo.suggestedQuestions,
        expiresAt: demo.expiresAt,
        maxTotalMinutes: demo.maxTotalMinutes,
        maxSessionMinutes: demo.maxSessionMinutes,
        showPoweredBy: demo.showPoweredBy,
        usageResetAt: null,
      },
    };
  }

  const next: Record<string, unknown> = { agent_id: newAgentId };
  for (const [key, value] of Object.entries(sourceConfig)) {
    if (EXCLUDED_VOICE_CONFIG_KEYS.has(key)) continue;
    next[key] = value;
  }

  if ("demo_enabled" in next) next.demo_enabled = false;
  if ("demo_slug" in next) next.demo_slug = null;
  if ("demo_config" in next && next.demo_config && typeof next.demo_config === "object" && !Array.isArray(next.demo_config)) {
    next.demo_config = {
      ...(next.demo_config as Record<string, unknown>),
      expiresAt: null,
      usageResetAt: null,
    };
  }

  return next;
}

async function cloneKnowledgeBase(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  sourceAgentId: string,
  targetAgentId: string,
): Promise<number> {
  const filesResult = await admin
    .from("agent_knowledge_files")
    .select("id, file_name, file_size, file_url")
    .eq("agent_id", sourceAgentId)
    .order("created_at", { ascending: true });

  if (filesResult.error) {
    if (/agent_knowledge_files|schema cache/i.test(filesResult.error.message)) {
      return 0;
    }
    throw new Error(filesResult.error.message);
  }

  const files = filesResult.data ?? [];
  let copiedCount = 0;

  for (const file of files) {
    const oldFileId = String(file.id);
    const rawUrl = String(file.file_url ?? "");
    const srcPath = extractStoragePath(rawUrl);
    let nextFileUrl = rawUrl;

    if (srcPath) {
      const dstPath = `${targetAgentId}/${Date.now()}_${copiedCount}_${safeCopySuffix(srcPath)}`;
      const copied = await admin.storage.from(KNOWLEDGE_BUCKET).copy(srcPath, dstPath);
      if (!copied.error) {
        nextFileUrl = dstPath;
      }
    }

    const insertedFile = await admin
      .from("agent_knowledge_files")
      .insert({
        agent_id: targetAgentId,
        file_name: String(file.file_name),
        file_size: Number(file.file_size),
        file_url: nextFileUrl,
      })
      .select("id")
      .single();

    if (insertedFile.error || !insertedFile.data) {
      if (nextFileUrl.startsWith(`${targetAgentId}/`)) {
        await admin.storage.from(KNOWLEDGE_BUCKET).remove([nextFileUrl]);
      }
      throw new Error(insertedFile.error?.message ?? "Не удалось скопировать файл базы знаний.");
    }

    const newFileId = String(insertedFile.data.id);
    copiedCount += 1;

    for (let offset = 0; ; offset += CHUNK_PAGE_SIZE) {
      const chunksResult = await admin
        .from("knowledge_chunks")
        .select("content, embedding")
        .eq("agent_id", sourceAgentId)
        .eq("file_id", oldFileId)
        .range(offset, offset + CHUNK_PAGE_SIZE - 1);

      if (chunksResult.error) {
        if (/knowledge_chunks|schema cache/i.test(chunksResult.error.message)) {
          break;
        }
        throw new Error(chunksResult.error.message);
      }

      const chunks = chunksResult.data ?? [];
      if (chunks.length === 0) break;

      const cloneRows = chunks.map((chunk) => ({
        agent_id: targetAgentId,
        file_id: newFileId,
        content: String(chunk.content ?? ""),
        embedding: chunk.embedding,
      }));

      for (let i = 0; i < cloneRows.length; i += CHUNK_INSERT_BATCH) {
        const { error: insertChunksError } = await admin
          .from("knowledge_chunks")
          .insert(cloneRows.slice(i, i + CHUNK_INSERT_BATCH));
        if (insertChunksError) {
          throw new Error(insertChunksError.message);
        }
      }

      if (chunks.length < CHUNK_PAGE_SIZE) break;
    }
  }

  return copiedCount;
}

/** Дублирует текстового или голосового агента с настройками и базой знаний, без привязок живых каналов. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();

  try {
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return Response.json({ error: "Некорректный ID агента." }, { status: 400 });
    }

    const userId = await getEffectiveUserId();
    await assertCanCreateAgent(userId);

    const admin = createSupabaseAdminClient();
    let sourceQuery = await admin
      .from("agents")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .is("system_role", null)
      .maybeSingle();
    if (sourceQuery.error && isMissingSystemRoleColumnError(sourceQuery.error.message)) {
      sourceQuery = await admin
        .from("agents")
        .select("*")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
    }
    const { data: source, error: sourceError } = sourceQuery;

    if (sourceError) {
      throw new Error(sourceError.message);
    }
    if (!source) {
      return Response.json({ error: "Агент не найден." }, { status: 404 });
    }

    const sourceRow = source as Record<string, unknown>;
    const agentType = readAgentType(sourceRow.agent_type);
    const agentPayload = buildClonedAgentPayload(sourceRow, userId);

    const { data: insertedAgent, error: insertAgentError } = await admin
      .from("agents")
      .insert(agentPayload)
      .select("id, name, agent_type")
      .single();

    if (insertAgentError || !insertedAgent) {
      throw new Error(insertAgentError?.message ?? "Не удалось дублировать агента.");
    }

    const newAgentId = String(insertedAgent.id);

    try {
      if (agentType === "voice") {
        const configResult = await admin
          .from("voice_agent_configs")
          .select("*")
          .eq("agent_id", id)
          .maybeSingle();

        if (configResult.error) {
          throw new Error(configResult.error.message);
        }

        const voiceConfigPayload = buildClonedVoiceConfigPayload(
          (configResult.data as Record<string, unknown> | null) ?? null,
          newAgentId,
        );
        const insertConfig = await admin
          .from("voice_agent_configs")
          .insert(voiceConfigPayload);

        if (insertConfig.error) {
          throw new Error(insertConfig.error.message);
        }
      }

      const knowledgeFilesCopied = await cloneKnowledgeBase(admin, id, newAgentId);

      revalidatePath("/agents");
      revalidatePath("/dashboard");

      return Response.json(
        {
          agent: {
            id: newAgentId,
            name: String(insertedAgent.name),
            agent_type: agentType,
          },
          knowledgeFilesCopied,
        },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    } catch (cloneError) {
      await admin.from("agents").delete().eq("id", newAgentId).eq("user_id", userId);
      throw cloneError;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось дублировать агента.";
    return Response.json({ error: message }, { status: errorStatus(error), headers: { "Cache-Control": "no-store" } });
  }
}
