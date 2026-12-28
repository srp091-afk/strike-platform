import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOwnedTelegramBot } from "@/lib/leads/telegram-marketing-server";
import {
  DEFAULT_SEND_WINDOW,
  DEFAULT_STOP_CONFIG,
  isMissingTelegramSequenceTableError,
  mapSequenceRow,
  mapSequenceStepRow,
} from "@/lib/leads/telegram-sequences";
import { listOwnedSequencesWithStats } from "@/lib/leads/telegram-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const agentId = new URL(request.url).searchParams.get("agentId")?.trim() ?? "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const result = await listOwnedSequencesWithStats(gate.access.userId, agentId);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить цепочки." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const bot = await getOwnedTelegramBot(gate.access.userId, agentId);
    if (!bot) return Response.json({ error: "Telegram-бот не найден." }, { status: 404 });

    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 140) : "Новая цепочка";
    const supabase = createSupabaseAdminClient();

    const { data: seqRow, error: seqError } = await supabase
      .from("tg_sequences")
      .insert({
        user_id: gate.access.userId,
        agent_id: agentId,
        name,
        status: "draft",
        trigger_type: "deep_link",
        trigger_config: {},
        stop_config: DEFAULT_STOP_CONFIG,
        send_window: DEFAULT_SEND_WINDOW,
        inject_to_agent_context: true,
        allow_reentry: false,
      })
      .select("*")
      .single();

    if (seqError) {
      if (isMissingTelegramSequenceTableError(seqError)) {
        return Response.json(
          { error: "Примените миграцию 20261241_telegram_sequences.sql." },
          { status: 503 },
        );
      }
      throw new Error(seqError.message);
    }

    const { data: stepRow, error: stepError } = await supabase
      .from("tg_sequence_steps")
      .insert({
        sequence_id: seqRow.id,
        position: 0,
        delay_value: 0,
        delay_unit: "days",
        message_text: "Привет, {{first_name}}! Рад знакомству. Чем могу помочь?",
        media_type: "none",
        buttons: [],
      })
      .select("*")
      .single();
    if (stepError) throw new Error(stepError.message);

    const sequence = mapSequenceRow(
      seqRow as Record<string, unknown>,
      [mapSequenceStepRow(stepRow as Record<string, unknown>)],
    );
    return Response.json({ sequence }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось создать цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
