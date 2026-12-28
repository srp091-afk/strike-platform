import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeEmailDesignConfig, type EmailTemplateMode } from "@/lib/leads/email-marketing";
import {
  isMissingEmailSequenceTableError,
  normalizeEmailSequenceStopConfig,
  normalizeEmailSequenceTriggerConfig,
  normalizeSequenceSendWindow,
  validateEmailSequenceSteps,
  type EmailSequenceTriggerType,
  type SequenceDelayUnit,
} from "@/lib/leads/email-sequences";
import { getOwnedEmailSequence } from "@/lib/leads/email-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type IncomingStep = {
  id?: unknown;
  delay_value?: unknown;
  delay_unit?: unknown;
  subject?: unknown;
  preheader?: unknown;
  template_mode?: unknown;
  body_text?: unknown;
  design_config?: unknown;
};

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const sequence = await getOwnedEmailSequence(gate.access.userId, id);
    if (!sequence) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });
    return Response.json({ sequence }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const existing = await getOwnedEmailSequence(gate.access.userId, id);
    if (!existing) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = { updated_at: nowIso };
    const supabase = createSupabaseAdminClient();

    if (typeof body.name === "string") {
      patch.name = body.name.trim().slice(0, 140) || "Новая цепочка";
    }
    if (body.sender_id !== undefined) {
      if (body.sender_id === null || body.sender_id === "") {
        patch.sender_id = null;
      } else if (typeof body.sender_id === "string") {
        const { data: sender } = await supabase
          .from("email_senders")
          .select("id")
          .eq("id", body.sender_id)
          .eq("user_id", gate.access.userId)
          .maybeSingle();
        if (!sender) return Response.json({ error: "Отправитель не найден." }, { status: 400 });
        patch.sender_id = String(sender.id);
      }
    }
    if (
      body.trigger_type === "site_form" ||
      body.trigger_type === "crm_stage_changed" ||
      body.trigger_type === "tag_added" ||
      body.trigger_type === "new_contact" ||
      body.trigger_type === "manual"
    ) {
      patch.trigger_type = body.trigger_type as EmailSequenceTriggerType;
    }
    if (body.trigger_config !== undefined) {
      patch.trigger_config = normalizeEmailSequenceTriggerConfig(body.trigger_config);
    }
    if (body.stop_config !== undefined) {
      patch.stop_config = normalizeEmailSequenceStopConfig(body.stop_config);
    }
    if (body.send_window !== undefined) {
      patch.send_window = normalizeSequenceSendWindow(body.send_window);
    }
    if (typeof body.allow_reentry === "boolean") {
      patch.allow_reentry = body.allow_reentry;
    }

    if (Array.isArray(body.steps)) {
      const normalizedSteps = (body.steps as IncomingStep[]).map((raw) => {
        const delayUnit: SequenceDelayUnit =
          raw.delay_unit === "minutes" || raw.delay_unit === "hours" ? raw.delay_unit : "days";
        const templateMode: EmailTemplateMode = raw.template_mode === "branded" ? "branded" : "minimal";
        return {
          id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : null,
          delay_value: Math.max(0, Math.floor(Number(raw.delay_value ?? 0) || 0)),
          delay_unit: delayUnit,
          subject: typeof raw.subject === "string" ? raw.subject.slice(0, 240) : "",
          preheader: typeof raw.preheader === "string" ? raw.preheader.slice(0, 240) : "",
          template_mode: templateMode,
          body_text: typeof raw.body_text === "string" ? raw.body_text.slice(0, 20_000) : "",
          design_config: normalizeEmailDesignConfig(raw.design_config),
        };
      });

      const validation = validateEmailSequenceSteps(normalizedSteps, {
        requireNonEmpty: existing.status === "active",
      });
      if (!validation.ok) {
        return Response.json({ error: validation.error }, { status: 400 });
      }

      const existingIds = new Set(existing.steps.map((s) => s.id));
      const keptIds = new Set(
        normalizedSteps.map((s) => s.id).filter((sid): sid is string => Boolean(sid && existingIds.has(sid))),
      );

      // 1. Delete removed steps
      const removedIds = existing.steps.map((s) => s.id).filter((sid) => !keptIds.has(sid));
      if (removedIds.length > 0) {
        await supabase.from("email_sequence_steps").delete().eq("sequence_id", id).in("id", removedIds);
      }

      // 2. Two-phase position offset to avoid unique (sequence_id, position) collision
      const keptList = normalizedSteps.filter((s) => s.id && existingIds.has(s.id));
      for (let i = 0; i < keptList.length; i += 1) {
        await supabase
          .from("email_sequence_steps")
          .update({ position: 10_000 + i })
          .eq("id", keptList[i].id!)
          .eq("sequence_id", id);
      }

      // 3. Upsert final positions 0..N-1 preserving step IDs and analytics counters
      for (let position = 0; position < normalizedSteps.length; position += 1) {
        const step = normalizedSteps[position];
        if (step.id && existingIds.has(step.id)) {
          const { error: updErr } = await supabase
            .from("email_sequence_steps")
            .update({
              position,
              delay_value: step.delay_value,
              delay_unit: step.delay_unit,
              subject: step.subject,
              preheader: step.preheader,
              template_mode: step.template_mode,
              body_text: step.body_text,
              design_config: step.design_config,
              updated_at: nowIso,
            })
            .eq("id", step.id)
            .eq("sequence_id", id);
          if (updErr) throw new Error(updErr.message);
        } else {
          const { error: insErr } = await supabase.from("email_sequence_steps").insert({
            sequence_id: id,
            position,
            delay_value: step.delay_value,
            delay_unit: step.delay_unit,
            subject: step.subject,
            preheader: step.preheader,
            template_mode: step.template_mode,
            body_text: step.body_text,
            design_config: step.design_config,
            updated_at: nowIso,
          });
          if (insErr) throw new Error(insErr.message);
        }
      }
    }

    const { error: seqErr } = await supabase
      .from("email_sequences")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (seqErr) {
      if (isMissingEmailSequenceTableError(seqErr)) {
        return Response.json({ error: "Примените миграцию 20261243_email_sequences.sql." }, { status: 503 });
      }
      throw new Error(seqErr.message);
    }

    const updated = await getOwnedEmailSequence(gate.access.userId, id);
    return Response.json({ sequence: updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("email_sequences")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
