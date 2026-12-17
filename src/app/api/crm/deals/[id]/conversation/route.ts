import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  linkDealConversationCore,
  searchConversationsForDealCore,
} from "@/lib/crm/timeline";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const q = new URL(request.url).searchParams.get("q");
    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }
    const conversations = await searchConversationsForDealCore(admin, ctx.userId, q);
    return Response.json({ conversations });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось найти диалоги.");
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const conversationId =
      body?.conversationId === null
        ? null
        : typeof body?.conversationId === "string"
          ? body.conversationId.trim()
          : undefined;

    if (conversationId === undefined) {
      return Response.json({ error: "Укажите conversationId или null." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(admin, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }
    const result = await linkDealConversationCore(admin, ctx.userId, id, conversationId);
    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось привязать диалог к сделке.");
  }
}
