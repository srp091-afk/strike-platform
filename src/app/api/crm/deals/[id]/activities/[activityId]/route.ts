import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  deleteDealActivityCore,
  retranscribeVoiceActivityCore,
} from "@/lib/crm/timeline";
import {
  createCrmStorageHelpers,
  transcribeCrmVoiceAudio,
} from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; activityId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id, activityId } = await context.params;
    if (!isCrmUuid(id) || !isCrmUuid(activityId)) {
      return Response.json({ error: "Событие не найдено." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    const removed = await deleteDealActivityCore(admin, ctx.userId, id, activityId);
    if (!removed) return Response.json({ error: "Событие не найдено." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить событие.");
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; activityId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id, activityId } = await context.params;
    if (!isCrmUuid(id) || !isCrmUuid(activityId)) {
      return Response.json({ error: "Событие не найдено." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.action !== "retranscribe") {
      return Response.json({ error: "Неизвестное действие." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    const storage = createCrmStorageHelpers(admin);
    const item = await retranscribeVoiceActivityCore(admin, ctx.userId, id, activityId, {
      downloadStorage: storage.downloadStorage,
      signUrl: storage.signUrl,
      transcribe: transcribeCrmVoiceAudio,
    });
    return Response.json({ item });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось расшифровать голосовую заметку.");
  }
}
