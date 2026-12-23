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

const MAX_PAYLOAD_BYTES = 64 * 1024;

function buildCorsHeaders(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  await connection();
  const origin = request.headers.get("origin");
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const { token } = await context.params;
    const ip = clientIp(request);
    if (isRateLimited(`crm-collect:${token}`, ip, 60)) {
      return Response.json(
        { error: "Слишком много запросов. Повторите позже." },
        { status: 429, headers: corsHeaders },
      );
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
        return Response.json(
          { error: "Размер заявки превышает 64 КБ." },
          { status: 413, headers: corsHeaders },
        );
      }
      flatPayload = parseInboundRequestBody(rawText, contentType);
    }

    const admin = createSupabaseAdminClient();
    const res = await processInboundSourcePayloadCore(admin, token, {
      flatPayload,
      origin,
      enforceOriginCheck: true,
    });

    if (!res.ping && res.dealId && !res.updated) {
      const payload = {
        dealId: res.dealId,
        contactId: res.contactId,
        pipelineId: res.pipelineId,
        stageId: res.stageId,
        source: res.source.kind,
        sourceLabel: res.source.name,
      };
      after(async () => {
        await Promise.all([
          dispatchCrmEvent(res.source.userId, "deal.created", payload),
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

    return Response.json(
      res.ping
        ? { ok: true, ping: true }
        : { ok: true, dealId: res.dealId, contactId: res.contactId },
      { status: 200, headers: corsHeaders },
    );
  } catch (error) {
    const errRes = crmErrorResponse(error, "Не удалось принять заявку.");
    const headers = new Headers(errRes.headers);
    for (const [k, v] of Object.entries(corsHeaders)) headers.set(k, v);
    return new Response(errRes.body, { status: errRes.status, headers });
  }
}
