import { after, connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  extractContactsFromRows,
  isMissingEmailMarketingTableError,
  normalizeEmailTags,
} from "@/lib/leads/email-marketing";
import { triggerEmailSequencesForEvent } from "@/lib/leads/email-sequence-server";
import { runEmailSequenceTick } from "@/lib/leads/email-sequence-worker";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as {
      rows?: unknown;
      mapping?: {
        email?: string;
        first_name?: string | null;
        last_name?: string | null;
        company?: string | null;
        tags?: string | null;
      };
      extraTags?: unknown;
    };

    const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
    const emailCol = typeof body.mapping?.email === "string" ? body.mapping.email : "";
    if (!emailCol) return Response.json({ error: "Укажите колонку с email." }, { status: 400 });
    if (rows.length === 0) return Response.json({ error: "Нет строк для импорта." }, { status: 400 });
    if (rows.length > 10_000) return Response.json({ error: "Максимум 10 000 строк за один импорт." }, { status: 400 });

    const extracted = extractContactsFromRows(
      rows,
      {
        email: emailCol,
        first_name: body.mapping?.first_name ?? null,
        last_name: body.mapping?.last_name ?? null,
        company: body.mapping?.company ?? null,
        tags: body.mapping?.tags ?? null,
      },
      normalizeEmailTags(body.extraTags),
    );

    if (extracted.contacts.length === 0) {
      return Response.json({
        imported: 0,
        invalid: extracted.invalidCount,
        duplicates: extracted.duplicateCount,
      });
    }

    const supabase = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const records = extracted.contacts.map((c) => ({
      user_id: gate.access.userId,
      email: c.email,
      email_normalized: c.email_normalized,
      first_name: c.first_name,
      last_name: c.last_name,
      company: c.company,
      tags: c.tags,
      source: "csv",
      status: "active",
      updated_at: nowIso,
    }));

    let imported = 0;
    const insertedContacts: Array<{ id: string; tags: string[] }> = [];
    for (let i = 0; i < records.length; i += 200) {
      const chunk = records.slice(i, i + 200);
      const { data, error } = await supabase
        .from("email_contacts")
        .upsert(chunk, { onConflict: "user_id,email_normalized", ignoreDuplicates: true })
        .select("id, tags");
      if (error) {
        if (isMissingEmailMarketingTableError(error)) {
          return Response.json({ error: "Примените миграцию 20261242_email_marketing_core.sql." }, { status: 503 });
        }
        throw new Error(error.message);
      }
      imported += (data ?? []).length;
      for (const row of data ?? []) {
        if (insertedContacts.length < 200) {
          insertedContacts.push({ id: String(row.id), tags: normalizeEmailTags(row.tags) });
        }
      }
    }

    if (insertedContacts.length > 0) {
      const userId = gate.access.userId;
      after(async () => {
        const immediateIds: string[] = [];
        for (const item of insertedContacts) {
          const res = await triggerEmailSequencesForEvent(supabase, {
            userId,
            contactId: item.id,
            event: { type: "new_contact" },
          });
          immediateIds.push(...res.immediateIds);
          for (const tag of item.tags) {
            const tagRes = await triggerEmailSequencesForEvent(supabase, {
              userId,
              contactId: item.id,
              event: { type: "tag_added", tag },
            });
            immediateIds.push(...tagRes.immediateIds);
          }
        }
        if (immediateIds.length > 0) {
          await runEmailSequenceTick({ maxDurationMs: 15_000 }).catch(() => {});
        }
      });
    }

    return Response.json(
      {
        imported,
        invalid: extracted.invalidCount,
        duplicates: extracted.duplicateCount + (extracted.contacts.length - imported),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось импортировать контакты." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
