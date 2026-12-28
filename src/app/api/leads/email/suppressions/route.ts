import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isMissingEmailMarketingTableError,
  isValidEmail,
  normalizeEmail,
} from "@/lib/leads/email-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_suppressions")
      .select("*")
      .eq("user_id", gate.access.userId)
      .order("created_at", { ascending: false })
      .range(0, 4999);
    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return Response.json({ suppressions: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }
    return Response.json({ suppressions: data ?? [], migrationPending: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить чёрный список." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; note?: unknown };
    const norm = normalizeEmail(typeof body.email === "string" ? body.email : "");
    if (!isValidEmail(norm)) return Response.json({ error: "Укажите корректный email." }, { status: 400 });

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("email_suppressions")
      .upsert(
        {
          user_id: gate.access.userId,
          email_normalized: norm,
          reason: "manual",
          note: typeof body.note === "string" ? body.note.trim().slice(0, 240) || null : null,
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

    await supabase
      .from("email_contacts")
      .update({ status: "unsubscribed", updated_at: new Date().toISOString() })
      .eq("user_id", gate.access.userId)
      .eq("email_normalized", norm);

    return Response.json({ suppression: data }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить в чёрный список." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
