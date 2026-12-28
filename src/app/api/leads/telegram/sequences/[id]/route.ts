import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeBroadcastButtons, type TelegramBroadcastMediaType } from "@/lib/leads/telegram-marketing";
import {
  isMissingTelegramSequenceTableError,
  normalizeSequenceSendWindow,
  normalizeSequenceStopConfig,
  normalizeSequenceTriggerConfig,
  validateSequenceSteps,
  type TelegramSequenceDelayUnit,
  type TelegramSequenceTriggerType,
} from "@/lib/leads/telegram-sequences";
import { getOwnedSequence } from "@/lib/leads/telegram-sequence-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type IncomingStep = {
  id?: unknown;
  delay_value?: unknown;
  delay_unit?: unknown;
  message_text?: unknown;
  media_type?: unknown;
  media_url?: unknown;
  buttons?: unknown;
};

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const sequence = await getOwnedSequence(gate.access.userId, id);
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
    const existing = await getOwnedSequence(gate.access.userId, id);
    if (!existing) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = { updated_at: nowIso };

    if (typeof body.name === "string") {
      patch.name = body.name.trim().slice(0, 140) || "Новая цепочка";
    }
    if (
      body.trigger_type === "new_subscriber" ||
      body.trigger_type === "deep_link" ||
      body.trigger_type === "tag_added" ||
      body.trigger_type === "crm_stage_changed" ||
      body.trigger_type === "manual"
    ) {
      patch.trigger_type = body.trigger_type as TelegramSequenceTriggerType;
    }
    if (body.trigger_config !== undefined) {
      patch.trigger_config = normalizeSequenceTriggerConfig(body.trigger_config);
    }
    if (body.stop_config !== undefined) {
      patch.stop_config = normalizeSequenceStopConfig(body.stop_config);
    }
    if (body.send_window !== undefined) {
      patch.send_window = normalizeSequenceSendWindow(body.send_window);
    }
    if (typeof body.inject_to_agent_context === "boolean") {
      patch.inject_to_agent_context = body.inject_to_agent_context;
    }
    if (typeof body.allow_reentry === "boolean") {
      patch.allow_reentry = body.allow_reentry;
    }

    const supabase = createSupabaseAdminClient();

    if (Array.isArray(body.steps)) {
      const normalizedSteps = (body.steps as IncomingStep[]).map((raw) => {
        const delayUnit: TelegramSequenceDelayUnit =
          raw.delay_unit === "minutes" || raw.delay_unit === "hours" ? raw.delay_unit : "days";
        const mediaType: TelegramBroadcastMediaType =
          raw.media_type === "photo" || raw.media_type === "document" ? raw.media_type : "none";
        return {
          id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : null,
          delay_value: Math.max(0, Math.floor(Number(raw.delay_value ?? 0) || 0)),
          delay_unit: delayUnit,
          message_text: typeof raw.message_text === "string" ? raw.message_text.slice(0, 4096) : "",
          media_type: mediaType,
          media_url:
            mediaType !== "none" && typeof raw.media_url === "string" && raw.media_url.trim()
              ? raw.media_url.trim().slice(0, 1000)
              : null,
          buttons: normalizeBroadcastButtons(raw.buttons),
        };
      });

      const validation = validateSequenceSteps(normalizedSteps, {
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
        await supabase.from("tg_sequence_steps").delete().eq("sequence_id", id).in("id", removedIds);
      }

      // 2. Offset kept steps to avoid unique (sequence_id, position) collision during reorder
      const keptList = normalizedSteps.filter((s) => s.id && existingIds.has(s.id));
      for (let i = 0; i < keptList.length; i += 1) {
        await supabase
          .from("tg_sequence_steps")
          .update({ position: 10_000 + i })
          .eq("id", keptList[i].id!)
          .eq("sequence_id", id);
      }

      // 3. Upsert final positions 0..N-1 preserving step stats on kept steps
      for (let position = 0; position < normalizedSteps.length; position += 1) {
        const step = normalizedSteps[position];
        if (step.id && existingIds.has(step.id)) {
          const { error: updErr } = await supabase
            .from("tg_sequence_steps")
            .update({
              position,
              delay_value: step.delay_value,
              delay_unit: step.delay_unit,
              message_text: step.message_text,
              media_type: step.media_type,
              media_url: step.media_url,
              buttons: step.buttons,
              updated_at: nowIso,
            })
            .eq("id", step.id)
            .eq("sequence_id", id);
          if (updErr) throw new Error(updErr.message);
        } else {
          const { error: insErr } = await supabase.from("tg_sequence_steps").insert({
            sequence_id: id,
            position,
            delay_value: step.delay_value,
            delay_unit: step.delay_unit,
            message_text: step.message_text,
            media_type: step.media_type,
            media_url: step.media_url,
            buttons: step.buttons,
            updated_at: nowIso,
          });
          if (insErr) throw new Error(insErr.message);
        }
      }
    }

    const { error: seqErr } = await supabase
      .from("tg_sequences")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (seqErr) {
      if (isMissingTelegramSequenceTableError(seqErr)) {
        return Response.json(
          { error: "Примените миграцию 20261241_telegram_sequences.sql." },
          { status: 503 },
        );
      }
      throw new Error(seqErr.message);
    }

    const updated = await getOwnedSequence(gate.access.userId, id);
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
      .from("tg_sequences")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) {
      if (isMissingTelegramSequenceTableError(error)) {
        return Response.json(
          { error: "Примените миграцию 20261241_telegram_sequences.sql." },
          { status: 503 },
        );
      }
      throw new Error(error.message);
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
