import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { initiateOutboundCall } from "@/lib/crm/telephony/adapters";
import {
  getActiveRawTelephonyConfigCore,
  recordOutboundClickToCallCore,
} from "@/lib/crm/telephony/service";
import { resolveCrmAuthor } from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const dealId = typeof body?.dealId === "string" ? body.dealId : null;
    const contactId = typeof body?.contactId === "string" ? body.contactId : null;
    if (!phone) {
      return Response.json({ error: "Укажите номер телефона." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    if (dealId) {
      await assertDealScopeAccess(admin, ctx, dealId);
    }
    const config = await getActiveRawTelephonyConfigCore(admin, ctx.userId);
    if (!config) {
      return Response.json(
        { error: "Телефония не подключена.", code: "TELEPHONY_NOT_CONFIGURED" },
        { status: 400 },
      );
    }

    const userExtEntry = Object.entries(config.extensionMap).find(
      ([, target]) => target.userId === ctx.sessionUserId || target.userId === ctx.userId,
    );
    const fromExtension = userExtEntry?.[0] ?? config.credentials.callerNumber ?? null;

    const initiated = await initiateOutboundCall(
      { provider: config.provider, credentials: config.credentials },
      { toPhone: phone, fromExtension, dealId },
    );

    const author = await resolveCrmAuthor();
    const call = await recordOutboundClickToCallCore(admin, {
      userId: ctx.userId,
      config,
      externalCallId: initiated.externalCallId,
      toPhone: phone,
      fromExtension,
      dealId,
      contactId,
      ownerId: author.id,
      ownerName: author.name,
    });

    return Response.json({ ok: true, call });
  } catch (error) {
    return crmErrorResponse(
      error,
      error instanceof Error ? error.message : "Не удалось инициировать звонок.",
    );
  }
}
