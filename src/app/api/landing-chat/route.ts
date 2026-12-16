import type { NextRequest } from "next/server";

import { normalizeAgentModel } from "@/lib/agent-models";
import { getLanding } from "@/lib/landings";
import { completeWithCalendar } from "@/lib/notify-manager";
import { getSiteDictionary, getSiteLanguageConfig, normalizeSiteLanguage } from "@/lib/sites/i18n";
import { interpolatePrompt } from "@/lib/utils/prompt-parser";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      landingId?: string;
      messages?: { role?: string; content?: string }[];
    };
    if (!body.landingId) return Response.json({ error: "Воронка не найдена." }, { status: 404 });

    const landing = await getLanding(body.landingId);
    if (!landing) return Response.json({ error: "Воронка не найдена." }, { status: 404 });

    const dialogue = (body.messages ?? [])
      .filter((item) => (item.role === "user" || item.role === "assistant") && item.content?.trim())
      .slice(-12)
      .map((item) => ({
        role: item.role as "user" | "assistant",
        content: item.content!.trim().slice(0, 4000),
      }));

    const language = normalizeSiteLanguage(landing.document.language);
    const langConfig = getSiteLanguageConfig(language);
    const dict = getSiteDictionary(language);
    const agent = landing.agentId ? await loadAgent(landing.agentId) : null;
    const model = normalizeAgentModel(agent?.model);
    const defaultPrompt = language === "ru"
      ? `Ты консультант лендинга «${landing.title}». ${landing.welcomeMessage} Веди к следующему шагу коротко и по делу.`
      : `You are the consultant for landing page "${landing.title}". ${landing.welcomeMessage} Reply naturally in ${langConfig.englishName} (${langConfig.nativeName}), concisely guiding the visitor to the next step.`;
    const completion = await completeWithCalendar({
      model,
      temperature: model.includes("gpt-6") ? 1 : clamp(agent?.temperature),
      agentId: landing.agentId || "",
      delivery: { channel: "web", chatId: landing.id },
      messages: [
        {
          role: "system",
          content: interpolatePrompt(
            agent?.system_prompt
              ? `${agent.system_prompt}\n\nAlways reply in ${langConfig.englishName} (${langConfig.nativeName}).`
              : defaultPrompt,
            { source: "web" },
          ),
        },
        ...dialogue,
      ],
    });

    const reply = completion.text || dict.landingChatRetry;
    return Response.json({ reply });
  } catch (error) {
    console.error("[landing-chat]", error instanceof Error ? error.message : error);
    return Response.json({ error: "Не удалось ответить." }, { status: 500 });
  }
}

async function loadAgent(agentId: string) {
  const supabase = createSupabaseAdminClient();
  let query = await supabase
    .from("agents")
    .select("system_prompt, model, temperature, is_active")
    .eq("id", agentId)
    .is("system_role", null)
    .maybeSingle();
  if (query.error && isMissingSystemRoleColumnError(query.error.message)) {
    query = await supabase
      .from("agents")
      .select("system_prompt, model, temperature, is_active")
      .eq("id", agentId)
      .maybeSingle();
  }
  const { data, error } = query;
  if (error || !data || data.is_active === false) return null;
  return {
    system_prompt: String(data.system_prompt ?? ""),
    model: normalizeAgentModel(data.model),
    temperature: Number(data.temperature),
  };
}

function clamp(value: number | undefined) {
  if (!Number.isFinite(value)) return 0.7;
  return Math.min(2, Math.max(0, value ?? 0.7));
}
