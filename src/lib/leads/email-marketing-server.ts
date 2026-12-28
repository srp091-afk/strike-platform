import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildOneClickUnsubscribeApiUrl,
  buildUnsubscribeUrl,
  defaultEmailProvider,
  sendViaSmtp,
  type SendEmailResult,
} from "@/lib/leads/email-delivery";
import {
  evaluateSenderDailyQuota,
  isMissingEmailMarketingTableError,
  mapEmailBroadcastRow,
  matchesEmailAudienceFilter,
  normalizeEmail,
  normalizeEmailTags,
  renderEmailMessage,
  type EmailAudienceFilter,
  type EmailBroadcastRecord,
  type EmailContactRecord,
  type EmailSenderPublicRecord,
  type EmailSenderStatus,
} from "@/lib/leads/email-marketing";
import { createUnsubscribeToken } from "@/lib/leads/email-security";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export type EmailSenderFullRow = {
  id: string;
  user_id: string;
  kind: "domain_api" | "smtp";
  name: string;
  from_email: string;
  reply_to: string | null;
  domain_id: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_secure: boolean;
  smtp_user: string | null;
  smtp_pass_encrypted: string | null;
  daily_limit: number;
  sent_today: number;
  sent_today_date: string;
  status: EmailSenderStatus;
  is_default: boolean;
  last_verified_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

/** Never exposes `smtp_pass_encrypted` to clients. */
export function toPublicSender(row: EmailSenderFullRow, now: Date = new Date()): EmailSenderPublicRecord {
  const quota = evaluateSenderDailyQuota(row, now);
  return {
    id: row.id,
    user_id: row.user_id,
    kind: row.kind,
    name: row.name,
    from_email: row.from_email,
    reply_to: row.reply_to,
    domain_id: row.domain_id,
    smtp_host: row.smtp_host,
    smtp_port: row.smtp_port,
    smtp_secure: row.smtp_secure !== false,
    smtp_user: row.smtp_user,
    daily_limit: Number(row.daily_limit ?? 100),
    sent_today: quota.effectiveSentToday,
    sent_today_date: quota.todayIsoDate,
    remaining_today: quota.remainingToday,
    status: row.status,
    is_default: row.is_default === true,
    last_verified_at: row.last_verified_at,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function getOwnedEmailSender(
  userId: string,
  senderId: string,
): Promise<EmailSenderFullRow | null> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("email_senders")
    .select("*")
    .eq("id", senderId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isMissingEmailMarketingTableError(error)) return null;
    throw new Error(error.message);
  }
  return data ? (data as EmailSenderFullRow) : null;
}

export async function getOwnedEmailBroadcast(
  userId: string,
  broadcastId: string,
): Promise<EmailBroadcastRecord | null> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("email_broadcasts")
    .select("*")
    .eq("id", broadcastId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isMissingEmailMarketingTableError(error)) return null;
    throw new Error(error.message);
  }
  return data ? mapEmailBroadcastRow(data as Record<string, unknown>) : null;
}

export async function queryEmailAudience(
  userId: string,
  filter: EmailAudienceFilter,
): Promise<{ matched: EmailContactRecord[]; excludedCount: number }> {
  const supabase = createSupabaseAdminClient();
  const [{ data: contactsData, error: contactsErr }, { data: suppressData, error: suppressErr }] =
    await Promise.all([
      supabase
        .from("email_contacts")
        .select("*")
        .eq("user_id", userId)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .range(0, 49_999),
      supabase
        .from("email_suppressions")
        .select("email_normalized")
        .eq("user_id", userId)
        .range(0, 49_999),
    ]);

  if (contactsErr) {
    if (isMissingEmailMarketingTableError(contactsErr)) return { matched: [], excludedCount: 0 };
    throw new Error(contactsErr.message);
  }
  if (suppressErr && !isMissingEmailMarketingTableError(suppressErr)) {
    throw new Error(suppressErr.message);
  }

  const suppressedSet = new Set(
    (suppressData ?? []).map((r) => normalizeEmail(String(r.email_normalized))),
  );

  const candidates = ((contactsData ?? []) as EmailContactRecord[]).filter((c) =>
    matchesEmailAudienceFilter(c, filter),
  );
  const matched: EmailContactRecord[] = [];
  let excludedCount = 0;

  for (const c of candidates) {
    if (suppressedSet.has(normalizeEmail(c.email_normalized))) {
      excludedCount += 1;
    } else {
      matched.push(c);
    }
  }

  return { matched, excludedCount };
}

export async function materializeEmailBroadcastRecipients(
  supabase: SupabaseClient,
  broadcast: EmailBroadcastRecord,
): Promise<number> {
  const { matched } = await queryEmailAudience(broadcast.user_id, broadcast.audience_filter);
  if (matched.length === 0) return 0;

  const rows = matched.map((c) => ({
    broadcast_id: broadcast.id,
    contact_id: c.id,
    email_normalized: c.email_normalized,
    status: "pending",
  }));

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error } = await supabase
      .from("email_broadcast_recipients")
      .upsert(chunk, { onConflict: "broadcast_id,contact_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
  return matched.length;
}

export async function syncEmailContactsFromCrm(
  userId: string,
): Promise<{ synced: number; totalActive: number; migrationPending: boolean }> {
  const supabase = createSupabaseAdminClient();
  const { data: crmRows, error: crmErr } = await supabase
    .from("crm_contacts")
    .select("id, name, email, email_normalized, company, tags")
    .eq("user_id", userId)
    .not("email_normalized", "is", null)
    .neq("email_normalized", "")
    .range(0, 19_999);

  if (crmErr) throw new Error(crmErr.message);

  const uniqueByEmail = new Map<
    string,
    {
      user_id: string;
      email: string;
      email_normalized: string;
      first_name: string | null;
      last_name: string | null;
      company: string | null;
      status: "active";
      tags: string[];
      source: "crm_sync";
      crm_contact_id: string;
    }
  >();

  for (const row of crmRows ?? []) {
    const norm = normalizeEmail(String(row.email_normalized ?? row.email ?? ""));
    if (!norm || !norm.includes("@")) continue;
    const rawName = typeof row.name === "string" ? row.name.trim() : "";
    const parts = rawName ? rawName.split(/\s+/) : [];
    const firstName = parts[0] ? parts[0].slice(0, 120) : null;
    const lastName = parts.length > 1 ? parts.slice(1).join(" ").slice(0, 120) : null;

    if (!uniqueByEmail.has(norm)) {
      uniqueByEmail.set(norm, {
        user_id: userId,
        email: typeof row.email === "string" && row.email.trim() ? row.email.trim() : norm,
        email_normalized: norm,
        first_name: firstName,
        last_name: lastName,
        company: typeof row.company === "string" && row.company.trim() ? row.company.trim().slice(0, 160) : null,
        status: "active",
        tags: normalizeEmailTags(row.tags),
        source: "crm_sync",
        crm_contact_id: String(row.id),
      });
    }
  }

  const rows = [...uniqueByEmail.values()];
  let synced = 0;

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { data, error } = await supabase
      .from("email_contacts")
      .upsert(chunk, { onConflict: "user_id,email_normalized", ignoreDuplicates: true })
      .select("id");
    if (error) {
      if (isMissingEmailMarketingTableError(error)) {
        return { synced: 0, totalActive: 0, migrationPending: true };
      }
      throw new Error(error.message);
    }
    synced += (data ?? []).length;
  }

  const { count } = await supabase
    .from("email_contacts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "active");

  return { synced, totalActive: count ?? 0, migrationPending: false };
}

export async function sendEmailViaSender(
  sender: EmailSenderFullRow,
  input: {
    to: string;
    subject: string;
    html: string;
    text: string;
    unsubscribeUrl?: string;
    tags?: Array<{ name: string; value: string }>;
  },
): Promise<SendEmailResult> {
  const fromHeader = sender.name.trim()
    ? `${sender.name.trim().replace(/[<>"]/g, "")} <${sender.from_email}>`
    : sender.from_email;

  if (sender.kind === "smtp") {
    if (!sender.smtp_host || !sender.smtp_port || !sender.smtp_user || !sender.smtp_pass_encrypted) {
      return { ok: false as const, error: "SMTP-настройки отправителя неполные." };
    }
    return sendViaSmtp(
      {
        smtp_host: sender.smtp_host,
        smtp_port: sender.smtp_port,
        smtp_secure: sender.smtp_secure !== false,
        smtp_user: sender.smtp_user,
        smtp_pass_encrypted: sender.smtp_pass_encrypted,
      },
      {
        from: fromHeader,
        to: input.to,
        replyTo: sender.reply_to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        unsubscribeUrl: input.unsubscribeUrl,
      },
    );
  }

  return defaultEmailProvider.sendEmail({
    from: fromHeader,
    to: input.to,
    replyTo: sender.reply_to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    unsubscribeUrl: input.unsubscribeUrl,
    tags: input.tags,
  });
}

export async function sendBroadcastEmailToRecipient(
  sender: EmailSenderFullRow,
  broadcast: Pick<
    EmailBroadcastRecord,
    "id" | "user_id" | "subject" | "preheader" | "template_mode" | "body_text" | "design_config"
  >,
  contact: {
    email: string;
    first_name?: string | null;
    last_name?: string | null;
    company?: string | null;
  },
  recipientId?: string,
) {
  const token = createUnsubscribeToken({
    userId: broadcast.user_id,
    email: contact.email,
    broadcastId: broadcast.id,
  });
  const unsubPageUrl = buildUnsubscribeUrl(token);
  const oneClickApiUrl = buildOneClickUnsubscribeApiUrl(token);

  const rendered = renderEmailMessage({
    templateMode: broadcast.template_mode,
    subject: broadcast.subject,
    preheader: broadcast.preheader,
    bodyText: broadcast.body_text,
    designConfig: broadcast.design_config,
    contact,
    unsubscribeUrl: unsubPageUrl,
  });

  return sendEmailViaSender(sender, {
    to: contact.email,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    unsubscribeUrl: oneClickApiUrl,
    tags: [
      { name: "broadcast_id", value: broadcast.id },
      ...(recipientId ? [{ name: "recipient_id", value: recipientId }] : []),
    ],
  });
}
