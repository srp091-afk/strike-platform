import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import {
  SUPPORT_TICKET_SOURCES,
  SUPPORT_TICKET_STATUSES,
  isMissingSupportSchemaError,
  isMissingTelegramInboxSchemaError,
  type SupportTicketSource,
  type SupportTicketStatus,
} from "@/lib/support/pure";
import { mapAdminTicketRow, signSupportTicketAttachments } from "@/lib/support/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();

    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status") ?? "all";
    const sourceParam = url.searchParams.get("source") ?? "all";

    const filterStatus = SUPPORT_TICKET_STATUSES.includes(statusParam as SupportTicketStatus)
      ? (statusParam as SupportTicketStatus)
      : null;
    const filterSource = SUPPORT_TICKET_SOURCES.includes(sourceParam as SupportTicketSource)
      ? (sourceParam as SupportTicketSource)
      : null;

    const admin = createSupabaseAdminClient();

    const buildListQuery = (useLastMessageAt: boolean) => {
      let q = admin
        .from("support_tickets")
        .select("*")
        .order(useLastMessageAt ? "last_message_at" : "created_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(150);
      if (filterStatus) q = q.eq("status", filterStatus);
      if (filterSource && useLastMessageAt) q = q.eq("source", filterSource);
      return q;
    };

    let listRes = await buildListQuery(true);
    let inboxMigrationMissing = false;
    if (listRes.error && isMissingTelegramInboxSchemaError(listRes.error.message)) {
      inboxMigrationMissing = true;
      listRes = await buildListQuery(false);
    }

    if (listRes.error) {
      if (isMissingSupportSchemaError(listRes.error.message)) {
        return Response.json(
          {
            tickets: [],
            counts: { all: 0, new: 0, in_progress: 0, resolved: 0 },
            sourceCounts: { all: 0, widget: 0, telegram: 0 },
            totalUnread: 0,
            migrationMissing: true,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      throw new Error(listRes.error.message);
    }

    const [allRes, newRes, progressRes, resolvedRes, widgetRes, tgRes, unreadRes] = await Promise.all([
      admin.from("support_tickets").select("id", { count: "exact", head: true }),
      admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "new"),
      admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "in_progress"),
      admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "resolved"),
      inboxMigrationMissing
        ? Promise.resolve({ count: null, error: null })
        : admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("source", "widget"),
      inboxMigrationMissing
        ? Promise.resolve({ count: null, error: null })
        : admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("source", "telegram"),
      inboxMigrationMissing
        ? Promise.resolve({ data: null, error: null })
        : admin.from("support_tickets").select("unread_count").gt("unread_count", 0),
    ]);

    const tickets = await Promise.all(
      (listRes.data ?? []).map(async (row) => {
        const attachments = await signSupportTicketAttachments(row.attachments);
        return mapAdminTicketRow(row as Record<string, unknown>, attachments);
      }),
    );

    const totalAll = allRes.count ?? tickets.length;
    const totalUnread = Array.isArray(unreadRes.data)
      ? unreadRes.data.reduce((sum, item) => sum + Math.max(0, Number((item as { unread_count?: unknown }).unread_count ?? 0)), 0)
      : 0;

    return Response.json(
      {
        tickets,
        counts: {
          all: totalAll,
          new: newRes.count ?? 0,
          in_progress: progressRes.count ?? 0,
          resolved: resolvedRes.count ?? 0,
        },
        sourceCounts: {
          all: totalAll,
          widget: widgetRes.count ?? (inboxMigrationMissing ? totalAll : 0),
          telegram: tgRes.count ?? 0,
        },
        totalUnread,
        migrationMissing: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить обращения." },
      { status: error instanceof PlatformAdminError ? error.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
