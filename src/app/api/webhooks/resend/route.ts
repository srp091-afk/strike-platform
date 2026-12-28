import { connection } from "next/server";

import { isMissingEmailMarketingTableError, normalizeEmail } from "@/lib/leads/email-marketing";
import { verifyResendSvixSignature } from "@/lib/leads/email-security";
import { stopActiveEmailEnrollmentsForEmail } from "@/lib/leads/email-sequence-server";
import { isMissingEmailSequenceTableError } from "@/lib/leads/email-sequences";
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
  const stepLogTagId = readTag(event.data?.tags, "step_log_id");

  if (!emailId && !recipientTagId && !stepLogTagId) {
    return Response.json({ ok: true, ignored: true });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    // 1. Try broadcast recipient first (unless explicitly tagged as a sequence step log)
    if (!stepLogTagId) {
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

      if (rec?.id) {
        const { data: bc } = await supabase
          .from("email_broadcasts")
          .select("id, user_id, delivered_count, opened_count, clicked_count, bounced_count")
          .eq("id", rec.broadcast_id)
          .maybeSingle();
        if (!bc?.id) return Response.json({ ok: true, matched: false });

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
            stopActiveEmailEnrollmentsForEmail(supabase, {
              userId: String(bc.user_id),
              emailNormalized: normEmail,
              reason: isComplaint ? "complained" : "bounced",
            }),
          ]);
        }

        return Response.json({ ok: true, scope: "broadcast" });
      }
    }

    // 2. Fallback to email sequence step logs
    let logQuery = supabase.from("email_sequence_step_logs").select("*");
    if (stepLogTagId) {
      logQuery = logQuery.eq("id", stepLogTagId);
    } else if (emailId) {
      logQuery = logQuery.eq("provider_message_id", emailId);
    } else {
      return Response.json({ ok: true, matched: false });
    }

    const { data: logRow, error: logErr } = await logQuery.limit(1).maybeSingle();
    if (logErr) {
      if (isMissingEmailSequenceTableError(logErr) || isMissingEmailMarketingTableError(logErr)) {
        return Response.json({ ok: true, skipped: true });
      }
      throw new Error(logErr.message);
    }
    if (!logRow?.id) return Response.json({ ok: true, matched: false });

    const { data: seqRow } = await supabase
      .from("email_sequences")
      .select("id, user_id")
      .eq("id", logRow.sequence_id)
      .maybeSingle();
    if (!seqRow?.user_id) return Response.json({ ok: true, matched: false });

    const incrementStepCounter = async (
      field: "delivered_count" | "opened_count" | "clicked_count" | "bounced_count",
    ) => {
      if (!logRow.step_id) return;
      const { data: stepRow } = await supabase
        .from("email_sequence_steps")
        .select(field)
        .eq("id", logRow.step_id)
        .maybeSingle();
      if (stepRow) {
        await supabase
          .from("email_sequence_steps")
          .update({ [field]: Number((stepRow as Record<string, unknown>)[field] ?? 0) + 1, updated_at: nowIso })
          .eq("id", logRow.step_id);
      }
    };

    if (type === "email.delivered" && !logRow.delivered_at) {
      const { data: marked } = await supabase
        .from("email_sequence_step_logs")
        .update({ status: "delivered", delivered_at: nowIso })
        .eq("id", logRow.id)
        .is("delivered_at", null)
        .select("id");
      if (marked && marked.length > 0) await incrementStepCounter("delivered_count");
    } else if (type === "email.opened" && !logRow.opened_at) {
      const { data: marked } = await supabase
        .from("email_sequence_step_logs")
        .update({ opened_at: nowIso })
        .eq("id", logRow.id)
        .is("opened_at", null)
        .select("id");
      if (marked && marked.length > 0) await incrementStepCounter("opened_count");
    } else if (type === "email.clicked" && !logRow.clicked_at) {
      const { data: marked } = await supabase
        .from("email_sequence_step_logs")
        .update({ clicked_at: nowIso })
        .eq("id", logRow.id)
        .is("clicked_at", null)
        .select("id");
      if (marked && marked.length > 0) await incrementStepCounter("clicked_count");
    } else if (type === "email.bounced" || type === "email.complained") {
      const isComplaint = type === "email.complained";
      const normEmail = normalizeEmail(String(logRow.email_normalized));
      if (!logRow.bounced_at) {
        const { data: marked } = await supabase
          .from("email_sequence_step_logs")
          .update({
            status: isComplaint ? "complained" : "bounced",
            bounced_at: nowIso,
          })
          .eq("id", logRow.id)
          .is("bounced_at", null)
          .select("id");
        if (marked && marked.length > 0) await incrementStepCounter("bounced_count");
      }

      await Promise.all([
        supabase.from("email_suppressions").upsert(
          {
            user_id: seqRow.user_id,
            email_normalized: normEmail,
            reason: isComplaint ? "spam_complaint" : "hard_bounce",
            note: `Auto-added via Resend sequence webhook (${type})`,
          },
          { onConflict: "user_id,email_normalized" },
        ),
        supabase
          .from("email_contacts")
          .update({
            status: isComplaint ? "complained" : "bounced",
            updated_at: nowIso,
          })
          .eq("user_id", seqRow.user_id)
          .eq("email_normalized", normEmail),
        stopActiveEmailEnrollmentsForEmail(supabase, {
          userId: String(seqRow.user_id),
          emailNormalized: normEmail,
          reason: isComplaint ? "complained" : "bounced",
        }),
      ]);
    }

    return Response.json({ ok: true, scope: "sequence" });
  } catch (error) {
    console.error("[resend webhook]", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "Webhook processing failed" }, { status: 500 });
  }
}
