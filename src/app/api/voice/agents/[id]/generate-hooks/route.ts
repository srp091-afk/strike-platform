import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { isRateLimited } from "@/lib/demo-rate-limit";
import { getOpenAI } from "@/lib/openai";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  buildHookGeneratorUserPrompt,
  generateHooksRequestSchema,
  HOOK_GENERATOR_SYSTEM_PROMPT,
  parseGeneratedHooksPayload,
} from "@/lib/voice/hook-generator";
import type { VoiceHookTone } from "@/lib/voice/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RATE_MAX_REQUESTS = 15;
const MAX_KB_CHARS = 1800;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { id: agentId } = await params;
    if (!UUID_PATTERN.test(agentId)) {
      return Response.json({ error: "Сначала сохраните голосового агента." }, { status: 400 });
    }

    const userId = await getEffectiveUserId();
    if (isRateLimited("voice-generate-hooks", userId, RATE_MAX_REQUESTS)) {
      return Response.json({ error: "Слишком много генераций. Попробуйте через несколько минут." }, { status: 429 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsedBody = generateHooksRequestSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return Response.json({ error: "Проверьте параметры запроса генерации." }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    const [agentRes, configRes, kbRes] = await Promise.all([
      supabase
        .from("agents")
        .select("id, name, system_prompt, agent_type")
        .eq("id", agentId)
        .eq("user_id", userId)
        .eq("agent_type", "voice")
        .maybeSingle(),
      supabase
        .from("voice_agent_configs")
        .select("widget_title, greeting_text")
        .eq("agent_id", agentId)
        .maybeSingle(),
      supabase.from("knowledge_chunks").select("content").eq("agent_id", agentId).limit(6),
    ]);

    if (agentRes.error || !agentRes.data) {
      return Response.json({ error: "Голосовой агент не найден." }, { status: 404 });
    }

    const kbChunks = Array.isArray(kbRes.data)
      ? kbRes.data
          .map((row) => (row && typeof row.content === "string" ? row.content.trim() : ""))
          .filter(Boolean)
      : [];
    const knowledgeExcerpt = kbChunks.join("\n\n").slice(0, MAX_KB_CHARS).trim();

    const input = parsedBody.data;
    const tone: VoiceHookTone = input.tone ?? "expert";
    const agentName = (input.draftName?.trim() || String(agentRes.data.name ?? "")).trim();
    const instructions = (input.draftInstructions?.trim() || String(agentRes.data.system_prompt ?? "")).trim();
    const widgetTitle = (input.draftTitle?.trim() || String(configRes.data?.widget_title ?? "")).trim();
    const greetingText = (input.draftGreeting?.trim() || String(configRes.data?.greeting_text ?? "")).trim();

    const userPrompt = buildHookGeneratorUserPrompt({
      tone,
      agentName,
      widgetTitle,
      greetingText,
      instructions,
      knowledgeExcerpt,
    });

    const completion = await getOpenAI().chat.completions.create({
      model: "gpt-4o",
      temperature: 0.75,
      max_tokens: 900,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: HOOK_GENERATOR_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    });

    const content = completion.choices[0]?.message?.content ?? "";
    const variants = parseGeneratedHooksPayload(content);

    return Response.json({ variants }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось сгенерировать варианты хука.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
