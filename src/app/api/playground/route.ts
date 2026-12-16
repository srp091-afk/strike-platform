import type { NextRequest } from "next/server";

import { normalizeAgentModel, readChannelDelays, WIDGET_DELAY_CAP_SECONDS, type ChannelDelayKey } from "@/lib/agent-models";
import { withKnowledge } from "@/lib/knowledge";
import { completeWithCalendar } from "@/lib/notify-manager";
import { interpolatePrompt } from "@/lib/utils/prompt-parser";
import { loadAgentHumanize } from "@/lib/agents/humanize";
import { attachSiteContext, readLinkMemory } from "@/lib/agents/link-chat";
import { replyChunks, sleep, splitPauseMs, systemPromptWithSplit } from "@/lib/reply";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 120;

type HistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Некорректный JSON." }, { status: 400 });
  }

  const record = asRecord(body);
  const agentId = stringValue(record.agent_id);
  const text = stringValue(record.text);
  const history = sanitizeHistory(record.history);
  // Какой канал симулируем: по умолчанию веб-виджет (самый близкий по формату).
  const channel = readSimulatedChannel(record.channel);
  // Ручная задержка из окна симулятора (только для этого запроса, настройки агента не меняются).
  const manualDelay = typeof record.delay_seconds === "number" && Number.isFinite(record.delay_seconds) ? record.delay_seconds : null;

  if (!agentId) {
    return Response.json({ error: "Выбери агента." }, { status: 400 });
  }

  if (!text) {
    return Response.json({ error: "Пустое сообщение." }, { status: 400 });
  }

  if (text.length > 8000) {
    return Response.json({ error: "Сообщение слишком длинное." }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { data: agent, error } = await loadPlaygroundAgent(supabase, agentId);

  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }

  if (!agent || !agent.is_active) {
    return Response.json({ error: "Агент не найден или выключен." }, { status: 404 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      try {
        const model = normalizeAgentModel(agent.model);
        const humanize = await loadAgentHumanize(supabase, agentId);
        const linked = await attachSiteContext(supabase, {
          agentId,
          userText: text,
          stored: readLinkMemory(record.link_context),
          system: await withKnowledge(
            systemPromptWithSplit(
              interpolatePrompt((agent.system_prompt as string) || "You are a STRIKE agent.", {
                source: channel === "web_widget" ? "web" : channel,
              }),
              agent.split_messages,
              humanize,
            ),
            agentId,
            text,
          ),
        });
        const completion = await completeWithCalendar({
          model,
          temperature: model.includes("gpt-6") ? 1 : clampTemperature(agent.temperature),
          agentId,
          delivery: { channel: "sandbox", chatId: agentId },
          messages: [
            {
              role: "system",
              content: linked.system,
            },
            ...history,
            { role: "user", content: text },
          ],
        });

        const reply = completion.text;
        const chunks = replyChunks(reply, agent.split_messages, humanize);
        // Задержка выбранного канала, потолок 30 с: симулятор отвечает в рамках одного запроса.
        const configuredDelay = manualDelay ?? readChannelDelays(agent.channel_delays)[channel];
        const responseDelayMs = Math.min(WIDGET_DELAY_CAP_SECONDS, Math.max(0, Math.round(configuredDelay))) * 1000;
        if (chunks.length === 0) {
          send({ type: "error", message: "Модель вернула пустой ответ." });
          return;
        }

        for (const [index, content] of chunks.entries()) {
          // Та же пауза «на печать», что и в боевых каналах.
          // Как в боевых каналах: одна пауза перед ответом, дальше — пауза «на печать» между частями.
          if (index > 0) await sleep(splitPauseMs(agent));
          else if (responseDelayMs > 0) await sleep(responseDelayMs);
          send({ type: "chunk", index, content });
        }
        send({ type: "done", link_context: linked.memory });
      } catch (failure) {
        send({
          type: "error",
          message: failure instanceof Error ? failure.message : "Не удалось получить ответ.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

async function loadPlaygroundAgent(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  agentId: string,
) {
  let withDelay = await supabase
    .from("agents")
    .select("id, name, system_prompt, model, temperature, is_active, split_messages, split_pause_min_sec, split_pause_max_sec, channel_delays")
    .eq("id", agentId)
    .is("system_role", null)
    .maybeSingle();
  if (withDelay.error && isMissingSystemRoleColumnError(withDelay.error.message)) {
    withDelay = await supabase
      .from("agents")
      .select("id, name, system_prompt, model, temperature, is_active, split_messages, split_pause_min_sec, split_pause_max_sec, channel_delays")
      .eq("id", agentId)
      .maybeSingle();
  }
  if (!withDelay.error) return withDelay;

  const withSplit = await supabase
    .from("agents")
    .select("id, name, system_prompt, model, temperature, is_active, split_messages, split_pause_min_sec, split_pause_max_sec")
    .eq("id", agentId)
    .is("system_role", null)
    .maybeSingle()
    .then(async (res) =>
      res.error && isMissingSystemRoleColumnError(res.error.message)
        ? supabase
            .from("agents")
            .select("id, name, system_prompt, model, temperature, is_active, split_messages, split_pause_min_sec, split_pause_max_sec")
            .eq("id", agentId)
            .maybeSingle()
        : res,
    );

  if (!withSplit.error || !withSplit.error.message.includes("split_messages")) {
    return { data: withSplit.data ? { ...withSplit.data, channel_delays: null } : null, error: withSplit.error };
  }

  const fallback = await supabase
    .from("agents")
    .select("id, name, system_prompt, model, temperature, is_active")
    .eq("id", agentId)
    .is("system_role", null)
    .maybeSingle()
    .then(async (res) =>
      res.error && isMissingSystemRoleColumnError(res.error.message)
        ? supabase.from("agents").select("id, name, system_prompt, model, temperature, is_active").eq("id", agentId).maybeSingle()
        : res,
    );

  return {
    data: fallback.data ? { ...fallback.data, split_messages: null, channel_delays: null } : null,
    error: fallback.error,
  };
}

function sanitizeHistory(value: unknown): HistoryMessage[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      const record = asRecord(item);
      const role = record.role === "assistant" ? "assistant" : record.role === "user" ? "user" : null;
      const content = stringValue(record.content);
      if (!role || !content) return null;
      return { role, content: content.slice(0, 8000) } satisfies HistoryMessage;
    })
    .filter((item): item is HistoryMessage => item !== null)
    .slice(-40);
}

function clampTemperature(value: unknown) {
  const temperature = Number(value);
  if (!Number.isFinite(temperature)) return 0.7;
  return Math.min(2, Math.max(0, temperature));
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function stringValue(value: unknown) {
  if (typeof value === "string") return value.trim();
  return "";
}

function readSimulatedChannel(value: unknown): ChannelDelayKey {
  return value === "whatsapp" || value === "telegram" || value === "instagram" ? value : "web_widget";
}