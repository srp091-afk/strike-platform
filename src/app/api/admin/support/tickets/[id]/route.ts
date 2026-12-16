import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { SUPPORT_TICKET_STATUSES, type SupportTicketStatus } from "@/lib/support/pure";
import { mapAdminTicketRow, signSupportTicketAttachments } from "@/lib/support/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    await requirePlatformAdmin();
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return Response.json({ error: "Некорректный ID обращения." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as { status?: unknown } | null;
    const status = typeof body?.status === "string" ? body.status.trim() : "";
    if (!SUPPORT_TICKET_STATUSES.includes(status as SupportTicketStatus)) {
      return Response.json({ error: "Некорректный статус." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("support_tickets")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return Response.json({ error: "Обращение не найдено." }, { status: 404 });

    const attachments = await signSupportTicketAttachments(data.attachments);
    return Response.json(
      { ticket: mapAdminTicketRow(data as Record<string, unknown>, attachments) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось обновить статус обращения." },
      { status: error instanceof PlatformAdminError ? error.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
