import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { isMissingTelegramInboxSchemaError } from "@/lib/support/pure";
import {
  listSupportTicketMessages,
  mapAdminTicketRow,
  signSupportTicketAttachments,
} from "@/lib/support/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    await requirePlatformAdmin();
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return Response.json({ error: "Некорректный ID обращения." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.from("support_tickets").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return Response.json({ error: "Обращение не найдено." }, { status: 404 });

    const attachments = await signSupportTicketAttachments(data.attachments);
    const ticket = mapAdminTicketRow(data as Record<string, unknown>, attachments);
    const { messages } = await listSupportTicketMessages(ticket);

    if (ticket.unreadCount > 0) {
      const clearRes = await admin.from("support_tickets").update({ unread_count: 0 }).eq("id", id);
      if (!clearRes.error || !isMissingTelegramInboxSchemaError(clearRes.error.message)) {
        ticket.unreadCount = 0;
      }
    }

    return Response.json({ ticket, messages }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить переписку." },
      { status: error instanceof PlatformAdminError ? error.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
