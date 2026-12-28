import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isMissingTelegramMarketingTableError,
  normalizeTags,
  type TelegramSubscriberStatus,
} from "@/lib/leads/telegram-marketing";
import { triggerTelegramSequencesForEvent } from "@/lib/leads/telegram-sequence-server";
import { runTelegramSequenceTick } from "@/lib/leads/telegram-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      tags?: unknown;
      status?: unknown;
    };

    const supabase = createSupabaseAdminClient();
    const { data: existing } = await supabase
      .from("tg_subscribers")
      .select("id, agent_id, tags, status")
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .maybeSingle();

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    let addedTags: string[] = [];
    if (body.tags !== undefined) {
      const nextTags = normalizeTags(body.tags);
      patch.tags = nextTags;
      const prevSet = new Set(normalizeTags(existing?.tags ?? []).map((t) => t.toLowerCase()));
      addedTags = nextTags.filter((t) => !prevSet.has(t.toLowerCase()));
    }
    if (body.status === "active" || body.status === "blocked" || body.status === "unsubscribed") {
      const nextStatus: TelegramSubscriberStatus = body.status;
      patch.status = nextStatus;
      patch.blocked_at = nextStatus === "blocked" ? new Date().toISOString() : null;
    }

    const { data, error } = await supabase
      .from("tg_subscribers")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .maybeSingle();

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261240_telegram_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }
    if (!data) {
      return Response.json({ error: "Подписчик не найден." }, { status: 404 });
    }

    if (addedTags.length > 0 && data.status === "active" && data.agent_id) {
      const immediateIds: string[] = [];
      for (const tag of addedTags) {
        const triggered = await triggerTelegramSequencesForEvent(supabase, {
          userId: gate.access.userId,
          agentId: String(data.agent_id),
          subscriberId: String(data.id),
          event: { type: "tag_added", tag },
        });
        immediateIds.push(...triggered.immediateIds);
      }
      if (immediateIds.length > 0) {
        after(() => {
          for (const enrollmentId of new Set(immediateIds)) {
            void runTelegramSequenceTick({ enrollmentId });
          }
        });
      }
    }

    return Response.json({ subscriber: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить подписчика." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
