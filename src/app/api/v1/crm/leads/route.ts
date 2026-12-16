import { after, connection, type NextRequest } from "next/server";

import { dispatchCrmEvent, runStageTriggers } from "@/lib/crm/automation-server";
import { ingestLeadToCrmCore } from "@/lib/crm/core";
import { crmErrorResponse } from "@/lib/crm/http";
import { extractBearerOrApiKey, verifyApiKeyCore } from "@/lib/crm/phase4";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(request: NextRequest) {
  await connection();
  try {
    const ip = clientIp(request);
    if (isRateLimited("crm-v1-leads", ip, 120)) {
      return Response.json({ error: "Rate limit exceeded." }, { status: 429 });
    }

    const rawKey = extractBearerOrApiKey(request.headers);
    const admin = createSupabaseAdminClient();
    const auth = await verifyApiKeyCore(admin, rawKey);
    if (!auth) {
      return Response.json({ error: "Invalid or inactive API key." }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const name = strOrNull(body.name);
    const phone = strOrNull(body.phone);
    const email = strOrNull(body.email);
    const company = strOrNull(body.company);
    const title = strOrNull(body.title);
    const note = strOrNull(body.note) ?? strOrNull(body.notes);

    if (!name && !phone && !email && !title) {
      return Response.json(
        { error: "Provide at least one of: name, phone, email, or title." },
        { status: 400 },
      );
    }

    const pipelineId = strOrNull(body.pipelineId) ?? auth.defaultPipelineId;
    const stageId = strOrNull(body.stageId) ?? auth.defaultStageId;
    const amount =
      typeof body.amount === "number"
        ? body.amount
        : typeof body.amount === "string"
          ? Number(body.amount)
          : null;

    const ingested = await ingestLeadToCrmCore(admin, {
      userId: auth.userId,
      pipelineId,
      stageId,
      name,
      phone,
      email,
      company,
      title,
      amount: amount !== null && Number.isFinite(amount) ? amount : null,
      currency: strOrNull(body.currency),
      source: strOrNull(body.source) || "webhook",
      sourceLabel: strOrNull(body.sourceLabel) || "REST API",
      notes: note,
      tags: Array.isArray(body.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      utm: asRecord(body.utm),
      customFields: asRecord(body.customFields),
    });

    if (ingested.dealId && !ingested.updated && ingested.pipelineId && ingested.stageId) {
      after(async () => {
        await Promise.all([
          dispatchCrmEvent(auth.userId, "deal.created", {
            dealId: ingested.dealId,
            contactId: ingested.contactId,
            pipelineId: ingested.pipelineId,
            stageId: ingested.stageId,
            source: strOrNull(body.source) || "webhook",
          }),
          runStageTriggers({
            userId: auth.userId,
            dealId: ingested.dealId!,
            pipelineId: ingested.pipelineId!,
            stageId: ingested.stageId!,
            dealTitle: title || name || "REST API",
            contactId: ingested.contactId,
            contactName: name,
          }),
        ]);
      });
    }

    return Response.json(
      {
        ok: true,
        dealId: ingested.dealId,
        contactId: ingested.contactId,
        pipelineId: ingested.pipelineId,
        stageId: ingested.stageId,
      },
      { status: 201 },
    );
  } catch (error) {
    return crmErrorResponse(error, "Failed to create lead in CRM.");
  }
}
