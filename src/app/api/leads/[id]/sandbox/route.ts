import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getCampaign, getRandomLog } from "@/lib/outreach";
import { generateOutreachMessage } from "@/lib/outreach-generate";
import { normalizeExactTextVariants } from "@/lib/outreach/exact-text-variants";
import { OUTREACH_CHANNELS } from "@/lib/outreach-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 60;

/** Песочница: берёт СЛУЧАЙНУЮ строку базы, парсит сайт (Jina), генерирует текст. Ничего не отправляет и не пишет в БД. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;
    const { id } = await params;
    let excludeVariantIndex: number | null = null;
    try {
      const body = (await request.json()) as { excludeVariantIndex?: unknown };
      if (typeof body?.excludeVariantIndex === "number" && Number.isInteger(body.excludeVariantIndex)) {
        excludeVariantIndex = body.excludeVariantIndex;
      }
    } catch {
      // Optional JSON body
    }
    const campaign = await getCampaign(userId, id);
    if (!campaign) return Response.json({ error: "Кампания не найдена." }, { status: 404 });
    if (!campaign.agent_id || !campaign.channel_type) return Response.json({ error: "Сначала выберите агента и канал." }, { status: 400 });
    const exactTextVariants = normalizeExactTextVariants(campaign.exact_text_variants, campaign.fixed_message);
    if (campaign.message_type === "fixed" ? exactTextVariants.length === 0 : !campaign.outreach_prompt.trim()) {
      return Response.json({ error: campaign.message_type === "fixed" ? "Заполните текст сообщения." : "Заполните инструкцию для первого сообщения." }, { status: 400 });
    }

    const first = await getRandomLog(id);
    if (!first) return Response.json({ error: "Сначала загрузите базу контактов." }, { status: 400 });

    const { data: agent } = await createSupabaseAdminClient()
      .from("agents")
      .select("name, system_prompt, model")
      .eq("id", campaign.agent_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!agent) return Response.json({ error: "Агент не найден." }, { status: 400 });

    const result = await generateOutreachMessage({
      outreachPrompt: campaign.outreach_prompt,
      agentName: String(agent.name),
      agentPrompt: String(agent.system_prompt ?? ""),
      channelLabel: OUTREACH_CHANNELS.find((item) => item.value === campaign.channel_type)?.label ?? campaign.channel_type,
      contact: first.contact_data,
      messageType: campaign.message_type,
      fixedMessage: campaign.fixed_message,
      exactTextVariants,
      excludeVariantIndex,
      fallbackMessage: campaign.fallback_message,
      language: campaign.language,
      mapping: { contact: campaign.contact_column, website: campaign.website_column, name: campaign.name_column, social: campaign.social_column },
      model: agent.model,
    });
    return Response.json({ contact: first.contact_data, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось сгенерировать тест." }, { status: deniedStatus(error) });
  }
}
