import { after, connection, type NextRequest } from "next/server";

import { dispatchCrmEvent, runStageTriggers } from "@/lib/crm/automation-server";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  normalizeTelephonyWebhook,
  verifyZadarmaWebhookSignature,
} from "@/lib/crm/telephony/adapters";
import { processCallRecordingAndAiSummary } from "@/lib/crm/telephony/recording-server";
import {
  getRawTelephonyConfigByTokenCore,
  processTelephonyEventCore,
} from "@/lib/crm/telephony/service";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

async function parseTelephonyBody(request: NextRequest): Promise<Record<string, unknown>> {
  const ct = (request.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    const out: Record<string, unknown> = {};
    for (const [k, v] of form.entries()) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }

  const rawText = await request.text();
  if (!rawText.trim()) return {};
  if (ct.includes("application/json") || rawText.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fallback below
    }
  }
  const params = new URLSearchParams(rawText);
  const out: Record<string, unknown> = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  await connection();
  const url = new URL(request.url);
  const zdEcho = url.searchParams.get("zd_echo");
  if (zdEcho !== null) {
    return new Response(zdEcho, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  await context.params;
  return Response.json({ ok: true });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  await connection();
  try {
    const { token } = await context.params;
    const ip = clientIp(request);
    if (isRateLimited(`crm-telephony:${token}`, ip, 180)) {
      return Response.json({ error: "Rate limit exceeded." }, { status: 429 });
    }

    const admin = createSupabaseAdminClient();
    const config = await getRawTelephonyConfigByTokenCore(admin, token);
    if (!config || !config.isActive) {
      return Response.json({ error: "Telephony endpoint not found or disabled." }, { status: 404 });
    }

    const payload = await parseTelephonyBody(request);
    if (
      config.provider === "zadarma" &&
      config.credentials.webhookSecret &&
      !verifyZadarmaWebhookSignature(
        payload,
        config.credentials.webhookSecret,
        request.headers.get("signature"),
      )
    ) {
      return Response.json({ error: "Invalid signature." }, { status: 403 });
    }

    if (
      config.provider !== "zadarma" &&
      config.credentials.webhookSecret &&
      request.headers.get("x-strike-secret") !== config.credentials.webhookSecret &&
      request.headers.get("x-webhook-secret") !== config.credentials.webhookSecret
    ) {
      // Only enforce if the caller explicitly sent a mismatched secret OR provider expects custom header
      const sent =
        request.headers.get("x-strike-secret") ?? request.headers.get("x-webhook-secret");
      if (sent !== null && sent !== config.credentials.webhookSecret) {
        return Response.json({ error: "Invalid webhook secret." }, { status: 403 });
      }
    }

    const normalized = normalizeTelephonyWebhook(config.provider, payload);
    if (!normalized) {
      return Response.json({ ok: true, ignored: true });
    }

    const result = await processTelephonyEventCore(admin, config, normalized);

    after(async () => {
      const jobs: Promise<void>[] = [];
      if (result.createdDeal) {
        jobs.push(
          dispatchCrmEvent(config.userId, "deal.created", {
            dealId: result.createdDeal.dealId,
            contactId: result.createdDeal.contactId,
            pipelineId: result.createdDeal.pipelineId,
            stageId: result.createdDeal.stageId,
            source: "telephony",
            provider: config.provider,
          }),
          runStageTriggers({
            userId: config.userId,
            dealId: result.createdDeal.dealId,
            pipelineId: result.createdDeal.pipelineId,
            stageId: result.createdDeal.stageId,
            dealTitle: `Звонок ${normalized.callerNumber}`,
            contactId: result.createdDeal.contactId,
          }),
        );
      }

      if (
        result.call.status === "completed" &&
        result.call.recordingUrl &&
        config.autoTranscribe
      ) {
        jobs.push(processCallRecordingAndAiSummary({ call: result.call, config }));
      }
      if (jobs.length > 0) await Promise.all(jobs);
    });

    return Response.json({
      ok: true,
      callId: result.call.id,
      dealId: result.call.dealId,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обработать webhook телефонии.");
  }
}
