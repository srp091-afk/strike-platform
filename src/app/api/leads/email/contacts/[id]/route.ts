import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeEmailTags, type EmailContactStatus } from "@/lib/leads/email-marketing";
import { triggerEmailSequencesForEvent } from "@/lib/leads/email-sequence-server";
import { runEmailSequenceTick } from "@/lib/leads/email-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (body.tags !== undefined) patch.tags = normalizeEmailTags(body.tags);
    if (typeof body.first_name === "string") patch.first_name = body.first_name.trim().slice(0, 120) || null;
    if (typeof body.last_name === "string") patch.last_name = body.last_name.trim().slice(0, 120) || null;
    if (typeof body.company === "string") patch.company = body.company.trim().slice(0, 160) || null;
    if (
      body.status === "active" ||
      body.status === "unsubscribed" ||
      body.status === "bounced" ||
      body.status === "complained"
    ) {
      patch.status = body.status as EmailContactStatus;
    }

    const supabase = createSupabaseAdminClient();
    const { data: before } = body.tags !== undefined
      ? await supabase
          .from("email_contacts")
          .select("tags")
          .eq("id", id)
          .eq("user_id", gate.access.userId)
          .maybeSingle()
      : { data: null };

    const { data, error } = await supabase
      .from("email_contacts")
      .update(patch)
      .eq("id", id)
      .eq("user_id", gate.access.userId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return Response.json({ error: "Контакт не найден." }, { status: 404 });

    if (body.tags !== undefined && data.status === "active") {
      const prevSet = new Set(normalizeEmailTags(before?.tags).map((t) => t.toLowerCase()));
      const addedTags = normalizeEmailTags(patch.tags).filter((t) => !prevSet.has(t.toLowerCase()));
      if (addedTags.length > 0) {
        const userId = gate.access.userId;
        after(async () => {
          const immediateIds: string[] = [];
          for (const tag of addedTags) {
            const res = await triggerEmailSequencesForEvent(supabase, {
              userId,
              contactId: id,
              event: { type: "tag_added", tag },
            });
            immediateIds.push(...res.immediateIds);
          }
          for (const enrollmentId of immediateIds) {
            await runEmailSequenceTick({ enrollmentId, maxDurationMs: 12_000 }).catch(() => {});
          }
        });
      }
    }

    return Response.json({ contact: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить контакт." },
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
      .from("email_contacts")
      .delete()
      .eq("id", id)
      .eq("user_id", gate.access.userId);
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить контакт." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
