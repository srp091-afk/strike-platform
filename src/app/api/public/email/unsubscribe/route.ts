import { connection } from "next/server";

import { normalizeEmail } from "@/lib/leads/email-marketing";
import { verifyUnsubscribeToken } from "@/lib/leads/email-security";
import { stopActiveEmailEnrollmentsForEmail } from "@/lib/leads/email-sequence-server";
import { isMissingEmailSequenceTableError } from "@/lib/leads/email-sequences";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

async function processUnsubscribe(token: string | null) {
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    return { ok: false as const, status: 400, error: "Invalid or expired unsubscribe link." };
  }

  const supabase = createSupabaseAdminClient();
  const normEmail = normalizeEmail(verified.email);
  const nowIso = new Date().toISOString();

  await supabase.from("email_suppressions").upsert(
    {
      user_id: verified.userId,
      email_normalized: normEmail,
      reason: "unsubscribed",
      source_broadcast_id: verified.broadcastId,
      note: "Unsubscribed via link / RFC 8058",
    },
    { onConflict: "user_id,email_normalized" },
  );

  await supabase
    .from("email_contacts")
    .update({ status: "unsubscribed", updated_at: nowIso })
    .eq("user_id", verified.userId)
    .eq("email_normalized", normEmail);

  await stopActiveEmailEnrollmentsForEmail(supabase, {
    userId: verified.userId,
    emailNormalized: normEmail,
    reason: "unsubscribed",
  });

  if (verified.sequenceStepLogId) {
    const { error: seqLogErr } = await supabase
      .from("email_sequence_step_logs")
      .update({ unsubscribed_at: nowIso })
      .eq("id", verified.sequenceStepLogId)
      .is("unsubscribed_at", null);
    if (seqLogErr && !isMissingEmailSequenceTableError(seqLogErr)) {
      console.warn("[email-unsubscribe] step log update:", seqLogErr.message);
    }
  }

  if (verified.broadcastId) {
    const { data: marked } = await supabase
      .from("email_broadcast_recipients")
      .update({ unsubscribed_at: nowIso })
      .eq("broadcast_id", verified.broadcastId)
      .eq("email_normalized", normEmail)
      .is("unsubscribed_at", null)
      .select("id");

    if (marked && marked.length > 0) {
      const { data: bc } = await supabase
        .from("email_broadcasts")
        .select("unsubscribed_count")
        .eq("id", verified.broadcastId)
        .maybeSingle();
      if (bc) {
        await supabase
          .from("email_broadcasts")
          .update({ unsubscribed_count: Number(bc.unsubscribed_count ?? 0) + 1 })
          .eq("id", verified.broadcastId);
      }
    }
  }

  return { ok: true as const, status: 200, email: normEmail };
}

export async function GET(request: Request) {
  await connection();
  const token = new URL(request.url).searchParams.get("token");
  const result = await processUnsubscribe(token);
  if (!result.ok) {
    return Response.json({ ok: false, error: result.error }, { status: result.status });
  }
  return Response.json({ ok: true, email: result.email });
}

/** Supports RFC 8058 One-Click unsubscribe POST from Gmail / Yahoo / Apple Mail. */
export async function POST(request: Request) {
  await connection();
  const token = new URL(request.url).searchParams.get("token");
  const result = await processUnsubscribe(token);
  if (!result.ok) {
    return Response.json({ ok: false, error: result.error }, { status: result.status });
  }
  return Response.json({ ok: true, email: result.email });
}
