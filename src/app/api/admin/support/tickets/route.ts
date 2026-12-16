import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import {
  SUPPORT_TICKET_STATUSES,
  isMissingSupportSchemaError,
  type SupportTicketStatus,
} from "@/lib/support/pure";
import { mapAdminTicketRow, signSupportTicketAttachments } from "@/lib/support/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();

    const statusParam = new URL(request.url).searchParams.get("status") ?? "all";
    const filterStatus = SUPPORT_TICKET_STATUSES.includes(statusParam as SupportTicketStatus)
      ? (statusParam as SupportTicketStatus)
      : null;

    const admin = createSupabaseAdminClient();

    let query = admin
      .from("support_tickets")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (filterStatus) {
      query = query.eq("status", filterStatus);
    }

    const [listRes, allRes, newRes, progressRes, resolvedRes] = await Promise.all([
      query,
      admin.from("support_tickets").select("id", { count: "exact", head: true }),
      admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "new"),
      admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "in_progress"),
      admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "resolved"),
    ]);

    if (listRes.error) {
      if (isMissingSupportSchemaError(listRes.error.message)) {
        return Response.json(
          {
            tickets: [],
            counts: { all: 0, new: 0, in_progress: 0, resolved: 0 },
            migrationMissing: true,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      throw new Error(listRes.error.message);
    }

    const tickets = await Promise.all(
      (listRes.data ?? []).map(async (row) => {
        const attachments = await signSupportTicketAttachments(row.attachments);
        return mapAdminTicketRow(row as Record<string, unknown>, attachments);
      }),
    );

    return Response.json(
      {
        tickets,
        counts: {
          all: allRes.count ?? tickets.length,
          new: newRes.count ?? 0,
          in_progress: progressRes.count ?? 0,
          resolved: resolvedRes.count ?? 0,
        },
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
