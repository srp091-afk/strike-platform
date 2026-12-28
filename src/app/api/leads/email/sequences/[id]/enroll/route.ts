import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeEmailAudienceFilter } from "@/lib/leads/email-marketing";
import { queryEmailAudience } from "@/lib/leads/email-marketing-server";
import {
  enrollContactInEmailSequence,
  getOwnedEmailSequence,
} from "@/lib/leads/email-sequence-server";
import { runEmailSequenceTick } from "@/lib/leads/email-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const seq = await getOwnedEmailSequence(gate.access.userId, id);
    if (!seq) return Response.json({ error: "Цепочка не найдена." }, { status: 404 });
    if (seq.steps.length === 0) {
      return Response.json({ error: "Добавьте хотя бы один шаг в цепочку." }, { status: 400 });
    }

    const body = (await request.json().catch(() => ({}))) as { audienceFilter?: unknown };
    const filter = normalizeEmailAudienceFilter(body.audienceFilter);
    const { matched } = await queryEmailAudience(gate.access.userId, filter);

    if (matched.length === 0) {
      return Response.json({ enrolled: 0, skipped: 0 }, { headers: { "Cache-Control": "no-store" } });
    }

    const supabase = createSupabaseAdminClient();
    let enrolled = 0;
    let skipped = 0;
    let hasImmediate = false;

    for (const contact of matched) {
      const res = await enrollContactInEmailSequence(supabase, {
        sequence: seq,
        contact: {
          id: contact.id,
          email_normalized: contact.email_normalized,
          status: contact.status,
        },
      });
      if (res.enrolled) {
        enrolled += 1;
        if (res.immediate) hasImmediate = true;
      } else {
        skipped += 1;
      }
    }

    if (hasImmediate && seq.status === "active") {
      after(async () => {
        await runEmailSequenceTick({ maxDurationMs: 18_000 }).catch(() => {});
      });
    }

    return Response.json(
      { enrolled, skipped },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить контакты в цепочку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
