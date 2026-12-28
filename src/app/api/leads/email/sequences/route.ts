import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { isMissingEmailMarketingTableError } from "@/lib/leads/email-marketing";
import {
  DEFAULT_EMAIL_STOP_CONFIG,
  DEFAULT_SEQUENCE_SEND_WINDOW,
  isMissingEmailSequenceTableError,
  normalizeEmailSequenceStopConfig,
  normalizeEmailSequenceTriggerConfig,
  normalizeSequenceSendWindow,
  type EmailSequenceTriggerType,
} from "@/lib/leads/email-sequences";
import {
  getOwnedEmailSequence,
  listOwnedEmailSequencesWithStats,
} from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;

    const result = await listOwnedEmailSequencesWithStats(gate.access.userId);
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
    const supabase = createSupabaseAdminClient();

    let senderId: string | null =
      typeof body.sender_id === "string" && body.sender_id.trim() ? body.sender_id.trim() : null;
    if (!senderId) {
      const { data: defaultSender } = await supabase
        .from("email_senders")
        .select("id")
        .eq("user_id", gate.access.userId)
        .eq("status", "active")
        .order("is_default", { ascending: false })
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (defaultSender?.id) senderId = String(defaultSender.id);
    }

    const triggerType: EmailSequenceTriggerType =
      body.trigger_type === "crm_stage_changed" ||
      body.trigger_type === "tag_added" ||
      body.trigger_type === "new_contact" ||
      body.trigger_type === "manual"
        ? body.trigger_type
        : "site_form";

    const name =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 140)
        : "Новая цепочка догрева";

    const { data: inserted, error } = await supabase
      .from("email_sequences")
      .insert({
        user_id: gate.access.userId,
        sender_id: senderId,
        name,
        status: "draft",
        trigger_type: triggerType,
        trigger_config: normalizeEmailSequenceTriggerConfig(body.trigger_config),
        stop_config: body.stop_config
          ? normalizeEmailSequenceStopConfig(body.stop_config)
          : DEFAULT_EMAIL_STOP_CONFIG,
        send_window: body.send_window
          ? normalizeSequenceSendWindow(body.send_window)
          : DEFAULT_SEQUENCE_SEND_WINDOW,
        allow_reentry: body.allow_reentry === true,
      })
      .select("id")
      .single();

    if (error) {
      if (isMissingEmailSequenceTableError(error) || isMissingEmailMarketingTableError(error)) {
        return Response.json(
          { error: "Примените миграцию 20261243_email_sequences.sql в Supabase SQL Editor." },
          { status: 503 },
        );
      }
      throw new Error(error.message);
    }

    const sequenceId = String(inserted.id);
    await supabase.from("email_sequence_steps").insert({
      sequence_id: sequenceId,
      position: 0,
      delay_value: 0,
      delay_unit: "days",
      subject: "",
      preheader: "",
      template_mode: "minimal",
      body_text: "",
      design_config: { accentColor: "#cf0234" },
    });

    const sequence = await getOwnedEmailSequence(gate.access.userId, sequenceId);
    return Response.json(
      { sequence },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось создать цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
