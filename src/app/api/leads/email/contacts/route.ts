import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isMissingEmailMarketingTableError,
  isValidEmail,
  normalizeEmail,
  normalizeEmailTags,
  type EmailContactRecord,
} from "@/lib/leads/email-marketing";
import { triggerEmailSequencesForEvent } from "@/lib/leads/email-sequence-server";
import { runEmailSequenceTick } from "@/lib/leads/email-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const params = new URL(request.url).searchParams;
    const statusFilter = params.get("status")?.trim() ?? "all";
    const tagFilter = params.get("tag")?.trim().toLowerCase() ?? "";
    const search = params.get("search")?.trim().toLowerCase() ?? "";
    const limit = Math.min(200, Math.max(20, Number(params.get("limit") ?? 100) || 100));

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_contacts")
      .select("*")
      .eq("user_id", gate.access.userId)
      .order("created_at", { ascending: false })
      .range(0, 9_999);

    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json(
          {
            contacts: [],
            availableTags: [],
            counts: { total: 0, active: 0, unsubscribed: 0, bounced: 0 },
            migrationPending: true,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      throw new Error(error.message);
    }

    const all = (data ?? []) as EmailContactRecord[];
    const tagsSet = new Set<string>();
    const counts = { total: all.length, active: 0, unsubscribed: 0, bounced: 0 };

    for (const c of all) {
      if (c.status === "active") counts.active += 1;
      else if (c.status === "unsubscribed") counts.unsubscribed += 1;
      else counts.bounced += 1;
      for (const t of normalizeEmailTags(c.tags)) tagsSet.add(t);
    }

    const filtered = all.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (tagFilter && !normalizeEmailTags(c.tags).some((t) => t.toLowerCase() === tagFilter)) return false;
      if (search) {
        const hay = [c.email, c.first_name, c.last_name, c.company, ...(c.tags ?? [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return Response.json(
      {
        contacts: filtered.slice(0, limit),
        totalFiltered: filtered.length,
        availableTags: [...tagsSet].sort((a, b) => a.localeCompare(b)),
        counts,
        migrationPending: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить контакты." },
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
    const rawEmail = typeof body.email === "string" ? body.email.trim() : "";
    const norm = normalizeEmail(rawEmail);
    if (!isValidEmail(norm)) return Response.json({ error: "Укажите корректный email." }, { status: 400 });

    const supabase = createSupabaseAdminClient();
    const { data: existingBefore } = await supabase
      .from("email_contacts")
      .select("id, tags")
      .eq("user_id", gate.access.userId)
      .eq("email_normalized", norm)
      .maybeSingle();

    const nextTags = normalizeEmailTags(body.tags);
    const { data, error } = await supabase
      .from("email_contacts")
      .upsert(
        {
          user_id: gate.access.userId,
          email: rawEmail,
          email_normalized: norm,
          first_name: typeof body.first_name === "string" ? body.first_name.trim().slice(0, 120) || null : null,
          last_name: typeof body.last_name === "string" ? body.last_name.trim().slice(0, 120) || null : null,
          company: typeof body.company === "string" ? body.company.trim().slice(0, 160) || null : null,
          tags: nextTags,
          source: "manual",
          status: "active",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,email_normalized" },
      )
      .select("*")
      .single();

    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261242_email_marketing_core.sql." }, { status: 503 });
      }
      throw new Error(error.message);
    }

    const isNew = !existingBefore?.id;
    const prevTags = new Set(normalizeEmailTags(existingBefore?.tags).map((t) => t.toLowerCase()));
    const addedTags = nextTags.filter((t) => !prevTags.has(t.toLowerCase()));
    const contactId = String(data.id);
    const userId = gate.access.userId;

    if (isNew || addedTags.length > 0) {
      after(async () => {
        const immediateIds: string[] = [];
        if (isNew) {
          const res = await triggerEmailSequencesForEvent(supabase, {
            userId,
            contactId,
            event: { type: "new_contact" },
          });
          immediateIds.push(...res.immediateIds);
        }
        for (const tag of addedTags) {
          const res = await triggerEmailSequencesForEvent(supabase, {
            userId,
            contactId,
            event: { type: "tag_added", tag },
          });
          immediateIds.push(...res.immediateIds);
        }
        for (const enrollmentId of immediateIds) {
          await runEmailSequenceTick({ enrollmentId, maxDurationMs: 12_000 }).catch(() => {});
        }
      });
    }

    return Response.json({ contact: data }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить контакт." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
