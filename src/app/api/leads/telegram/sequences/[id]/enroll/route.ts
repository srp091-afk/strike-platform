import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeAudienceFilter } from "@/lib/leads/telegram-marketing";
import { queryAudienceSubscribers } from "@/lib/leads/telegram-marketing-server";
import { enrollSubscriberInSequence, getOwnedSequence } from "@/lib/leads/telegram-sequence-server";
import { runTelegramSequenceTick } from "@/lib/leads/telegram-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const sequence = await getOwnedSequence(gate.access.userId, id);
    if (!sequence) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });
    if (sequence.steps.length === 0) {
      return Response.json({ error: "Добавьте хотя бы один шаг в цепочку." }, { status: 400 });
    }

    const body = (await request.json().catch(() => ({}))) as { audienceFilter?: unknown };
    const filter = normalizeAudienceFilter(body.audienceFilter);
    const subscribers = await queryAudienceSubscribers(gate.access.userId, sequence.agent_id, filter);
    if (subscribers.length === 0) {
      return Response.json({ enrolled: 0, skipped: 0 }, { headers: { "Cache-Control": "no-store" } });
    }

    const supabase = createSupabaseAdminClient();
    let enrolled = 0;
    let skipped = 0;
    const immediateIds: string[] = [];

    for (const sub of subscribers) {
      const res = await enrollSubscriberInSequence(supabase, {
        sequence,
        subscriber: { id: sub.id, chat_id: sub.chat_id, status: sub.status },
      });
      if (res.enrolled && res.enrollmentId) {
        enrolled += 1;
        if (res.immediate) immediateIds.push(res.enrollmentId);
      } else {
        skipped += 1;
      }
    }

    if (immediateIds.length > 0 && sequence.status === "active") {
      after(() => {
        void runTelegramSequenceTick();
      });
    }

    return Response.json({ enrolled, skipped }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить подписчиков." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
