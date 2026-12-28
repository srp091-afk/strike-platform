import { connection } from "next/server";

import { isMissingEmailMarketingTableError, normalizeEmail } from "@/lib/leads/email-marketing";
import { verifyResendSvixSignature } from "@/lib/leads/email-security";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type ResendWebhookEvent = {
  type?: string;
  data?: {
    email_id?: string;
    to?: string[] | string;
    tags?: Record<string, string> | Array<{ name?: string; value?: string }>;
  };
};

function readTag(
  tags: NonNullable<ResendWebhookEvent["data"]>["tags"],
  key: string,
): string | null {
  if (!tags) return null;
  if (Array.isArray(tags)) {
    const found = tags.find((t) => t.name === key);
    return found?.value ? String(found.value) : null;
  }
  const val = tags[key];
  return typeof val === "string" && val ? val : null;
}

export async function POST(request: Request) {
  await connection();
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() ?? "";
  if (!secret) {
    return Response.json({ error: "RESEND_WEBHOOK_SECRET is not configured" }, { status: 503 });
  }

  const rawBody = await request.text();
  const valid = verifyResendSvixSignature({
    rawBody,
    svixId: request.headers.get("svix-id"),
    svixTimestamp: request.headers.get("svix-timestamp"),
    svixSignature: request.headers.get("svix-signature"),
    secret,
  });
  if (!valid) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: ResendWebhookEvent;
  try {
    event = JSON.parse(rawBody) as ResendWebhookEvent;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const type = event.type ?? "";
  const emailId = event.data?.email_id?.trim() ?? "";
  const recipientTagId = readTag(event.data?.tags, "recipient_id");

  if (!emailId && !recipientTagId) {
    return Response.json({ ok: true, ignored: true });
  }

  try {
    const supabase = createSupabaseAdminClient();
    let recQuery = supabase.from("email_broadcast_recipients").select("*");
    if (recipientTagId) {
      recQuery = recQuery.eq("id", recipientTagId);
    } else {
      recQuery = recQuery.eq("provider_message_id", emailId);
    }

    const { data: rec, error: recErr } = await recQuery.limit(1).maybeSingle();
    if (recErr) {
      if (isMissingEmailMarketingTableError(recErr)) return Response.json({ ok: true, skipped: true });
      throw new Error(recErr.message);
    }
    if (!rec?.id) return Response.json({ ok: true, matched: false });

    const { data: bc } = await supabase
      .from("email_broadcasts")
      .select("id, user_id, delivered_count, opened_count, clicked_count, bounced_count")
      .eq("id", rec.broadcast_id)
      .maybeSingle();
    if (!bc?.id) return Response.json({ ok: true, matched: false });

    const nowIso = new Date().toISOString();
    const incrementCounter = async (field: "delivered_count" | "opened_count" | "clicked_count" | "bounced_count") => {
      await supabase
        .from("email_broadcasts")
        .update({ [field]: Number(bc[field] ?? 0) + 1, updated_at: nowIso })
        .eq("id", bc.id);
    };

    if (type === "email.delivered" && !rec.delivered_at) {
      await supabase
        .from("email_broadcast_recipients")
        .update({ status: "delivered", delivered_at: nowIso })
        .eq("id", rec.id)
        .is("delivered_at", null);
      await incrementCounter("delivered_count");
    } else if (type === "email.opened" && !rec.opened_at) {
      await supabase
        .from("email_broadcast_recipients")
        .update({ opened_at: nowIso })
        .eq("id", rec.id)
        .is("opened_at", null);
      await incrementCounter("opened_count");
    } else if (type === "email.clicked" && !rec.clicked_at) {
      await supabase
        .from("email_broadcast_recipients")
        .update({ clicked_at: nowIso })
        .eq("id", rec.id)
        .is("clicked_at", null);
      await incrementCounter("clicked_count");
    } else if (type === "email.bounced" || type === "email.complained") {
      const isComplaint = type === "email.complained";
      const normEmail = normalizeEmail(String(rec.email_normalized));
      if (!rec.bounced_at) {
        await supabase
          .from("email_broadcast_recipients")
          .update({
            status: isComplaint ? "complained" : "bounced",
            bounced_at: nowIso,
          })
          .eq("id", rec.id)
          .is("bounced_at", null);
        await incrementCounter("bounced_count");
      }

      await Promise.all([
        supabase.from("email_suppressions").upsert(
          {
            user_id: bc.user_id,
            email_normalized: normEmail,
            reason: isComplaint ? "spam_complaint" : "hard_bounce",
            source_broadcast_id: bc.id,
            note: `Auto-added via Resend webhook (${type})`,
          },
          { onConflict: "user_id,email_normalized" },
        ),
        supabase
          .from("email_contacts")
          .update({
            status: isComplaint ? "complained" : "bounced",
            updated_at: nowIso,
          })
          .eq("user_id", bc.user_id)
          .eq("email_normalized", normEmail),
      ]);
    }

    return Response.json({ ok: true });
  } catch (error) {
    console.error("[resend webhook]", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "Webhook processing failed" }, { status: 500 });
  }
}
