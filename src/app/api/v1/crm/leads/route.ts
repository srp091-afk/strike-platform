import { after, connection, type NextRequest } from "next/server";

import {
  dispatchCrmEvent,
  runDealCreatedAutomations,
  runStageTriggers,
} from "@/lib/crm/automation-server";
import { ingestLeadToCrmCore } from "@/lib/crm/core";
import { crmErrorResponse } from "@/lib/crm/http";
import { extractBearerOrApiKey, verifyApiKeyCore } from "@/lib/crm/phase4";
import {
  normalizeLeadPhone,
  parseLeadFormDetails,
} from "@/lib/crm/whatsapp-lead-automation";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strOrNull(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function resolveAddress(body: Record<string, unknown>): string | null {
  const direct = strOrNull(body.address);
  if (direct) return direct.slice(0, 240);
  const parts = [
    strOrNull(body.city),
    strOrNull(body.region),
    strOrNull(body.state),
    strOrNull(body.kraj),
  ].filter((p): p is string => Boolean(p));
  if (parts.length === 0) return null;
  return [...new Set(parts)].join(", ").slice(0, 240);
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

    const name = strOrNull(body.name) ?? strOrNull(body.full_name);
    const rawPhone = strOrNull(body.phone) ?? strOrNull(body.phone_number);
    const phone = rawPhone ? (normalizeLeadPhone(rawPhone) ?? rawPhone) : null;
    const email = strOrNull(body.email);
    const company = strOrNull(body.company);
    const address = resolveAddress(body);
    const explicitTitle = strOrNull(body.title);
    const note = strOrNull(body.note) ?? strOrNull(body.notes);
    const externalId = strOrNull(body.external_id) ?? strOrNull(body.externalId);

    if (!name && !phone && !email && !explicitTitle) {
      return Response.json(
        { error: "Provide at least one of: name, phone, email, or title." },
        { status: 400 },
      );
    }

    const source = strOrNull(body.source) || "webhook";
    const sourceLower = source.toLowerCase();
    const isMetaSource =
      sourceLower === "facebook_lead_ads" ||
      sourceLower === "meta_lead_ads" ||
      sourceLower === "facebook" ||
      sourceLower === "meta";

    const formName = strOrNull(body.form_name) ?? strOrNull(body.formName);
    const campaignName = strOrNull(body.campaign_name) ?? strOrNull(body.campaignName);
    const adName = strOrNull(body.ad_name) ?? strOrNull(body.adName);

    const sourceLabel =
      strOrNull(body.sourceLabel) ??
      strOrNull(body.source_label) ??
      formName ??
      (isMetaSource ? "Facebook Lead Ads" : "REST API");

    const title =
      explicitTitle ??
      (name || phone || email
        ? `${name || phone || email} — ${formName || (isMetaSource ? "Facebook Lead Ads" : sourceLabel)}`.slice(0, 180)
        : sourceLabel);

    const utm: Record<string, unknown> = { ...asRecord(body.utm) };
    const topLevelUtm = [
      ["utm_source", strOrNull(body.utm_source)],
      ["utm_medium", strOrNull(body.utm_medium)],
      ["utm_campaign", strOrNull(body.utm_campaign)],
      ["utm_content", strOrNull(body.utm_content)],
      ["utm_term", strOrNull(body.utm_term)],
      ["form_name", formName],
      ["campaign_name", campaignName],
      ["ad_name", adName],
    ] as const;
    for (const [k, v] of topLevelUtm) {
      if (v && !(k in utm)) utm[k] = v;
    }

    const rawDetails =
      body.details ??
      body.quiz_answers ??
      body.quizAnswers ??
      body.form_answers ??
      body.formAnswers ??
      body.answers ??
      body.field_data;
    const answerItems = parseLeadFormDetails(rawDetails);

    const pipelineId =
      strOrNull(body.pipelineId) ??
      strOrNull(body.pipeline_id) ??
      auth.defaultPipelineId;
    const stageId =
      strOrNull(body.stageId) ??
      strOrNull(body.stage_id) ??
      auth.defaultStageId;
    const amount =
      typeof body.amount === "number"
        ? body.amount
        : typeof body.amount === "string"
          ? Number(body.amount)
          : null;

    const ingested = await ingestLeadToCrmCore(admin, {
      userId: auth.userId,
      externalId,
      pipelineId,
      stageId,
      name,
      phone,
      email,
      company,
      address,
      title,
      amount: amount !== null && Number.isFinite(amount) ? amount : null,
      currency: strOrNull(body.currency),
      source,
      sourceLabel,
      notes: note,
      tags: Array.isArray(body.tags)
        ? body.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      utm,
      answers: answerItems.length > 0 ? { items: answerItems } : undefined,
      customFields: asRecord(body.customFields ?? body.custom_fields),
    });

    if (ingested.deduplicated) {
      return Response.json(
        {
          ok: true,
          deal_id: ingested.dealId,
          dealId: ingested.dealId,
          contact_id: ingested.contactId,
          contactId: ingested.contactId,
          pipeline_id: ingested.pipelineId,
          pipelineId: ingested.pipelineId,
          stage_id: ingested.stageId,
          stageId: ingested.stageId,
          deduplicated: true,
        },
        { status: 200 },
      );
    }

    if (ingested.dealId && !ingested.updated && ingested.pipelineId && ingested.stageId) {
      after(async () => {
        await Promise.all([
          dispatchCrmEvent(auth.userId, "deal.created", {
            dealId: ingested.dealId,
            contactId: ingested.contactId,
            pipelineId: ingested.pipelineId,
            stageId: ingested.stageId,
            source,
            sourceLabel,
            externalId,
          }),
          runStageTriggers({
            userId: auth.userId,
            dealId: ingested.dealId!,
            pipelineId: ingested.pipelineId!,
            stageId: ingested.stageId!,
            dealTitle: title,
            contactId: ingested.contactId,
            contactName: name,
          }),
          runDealCreatedAutomations({
            userId: auth.userId,
            dealId: ingested.dealId!,
          }),
        ]);
      });
    }

    return Response.json(
      {
        ok: true,
        deal_id: ingested.dealId,
        dealId: ingested.dealId,
        contact_id: ingested.contactId,
        contactId: ingested.contactId,
        pipeline_id: ingested.pipelineId,
        pipelineId: ingested.pipelineId,
        stage_id: ingested.stageId,
        stageId: ingested.stageId,
        deduplicated: false,
      },
      { status: 201 },
    );
  } catch (error) {
    return crmErrorResponse(error, "Failed to create lead in CRM.");
  }
}
