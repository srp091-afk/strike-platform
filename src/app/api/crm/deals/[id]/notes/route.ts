import { connection } from "next/server";

import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createTextNoteCore } from "@/lib/crm/timeline";
import { resolveCrmAuthor } from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const body = typeof payload?.body === "string" ? payload.body : "";

    const [admin, author] = [createSupabaseAdminClient(), await resolveCrmAuthor()];
    const item = await createTextNoteCore(admin, userId, id, { body, author });
    return Response.json({ item }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось сохранить заметку.");
  }
}
