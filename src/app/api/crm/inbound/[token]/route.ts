import { after, connection, type NextRequest } from "next/server";

import {
  dispatchCrmEvent,
  runDealCreatedAutomations,
  runStageTriggers,
} from "@/lib/crm/automation-server";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  parseInboundRequestBody,
  processInboundSourcePayloadCore,
} from "@/lib/crm/phase4";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const MAX_PAYLOAD_BYTES = 128 * 1024;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  await connection();
  try {
    const { token } = await context.params;
    const ip = clientIp(request);
    if (isRateLimited(`crm-inbound:${token}`, ip, 120)) {
      return Response.json({ error: "Превышен лимит запросов." }, { status: 429 });
    }

    const contentType = request.headers.get("content-type") ?? "";
    let flatPayload: Record<string, string> = {};

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await request.formData();
      const entries: Array<[string, unknown]> = [];
      for (const [k, v] of form.entries()) entries.push([k, v]);
      flatPayload = parseInboundRequestBody("", contentType, entries);
    } else {
      const rawText = await request.text();
      if (Buffer.byteLength(rawText, "utf8") > MAX_PAYLOAD_BYTES) {
        return Response.json({ error: "Размер payload превышает 128 КБ." }, { status: 413 });
      }
      flatPayload = parseInboundRequestBody(rawText, contentType);
    }

    const admin = createSupabaseAdminClient();
    const res = await processInboundSourcePayloadCore(admin, token, {
      flatPayload,
      origin: request.headers.get("origin"),
      enforceOriginCheck: false,
    });

    if (res.ping) {
      return Response.json({ ok: true, ping: true });
    }

    if (res.dealId && !res.updated) {
      after(async () => {
        await Promise.all([
          dispatchCrmEvent(res.source.userId, "deal.created", {
            dealId: res.dealId,
            contactId: res.contactId,
            pipelineId: res.pipelineId,
            stageId: res.stageId,
            source: res.source.kind,
            sourceLabel: res.source.name,
          }),
          runStageTriggers({
            userId: res.source.userId,
            dealId: res.dealId!,
            pipelineId: res.pipelineId,
            stageId: res.stageId,
            dealTitle: flatPayload.title || flatPayload.name || res.source.name,
            contactId: res.contactId,
            contactName: flatPayload.name || null,
          }),
          runDealCreatedAutomations({
            userId: res.source.userId,
            dealId: res.dealId!,
          }),
        ]);
      });
    }

    return Response.json({
      ok: true,
      dealId: res.dealId,
      contactId: res.contactId,
      pipelineId: res.pipelineId,
      stageId: res.stageId,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обработать входящий вебхук.");
  }
}
