import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  deleteMetaAdCampaign,
  toggleMetaAdCampaignStatus,
  updateMetaAdCampaignBudget,
  updateMetaAdCampaignDraft,
} from "@/lib/meta/ads-campaign-server";
import type {
  MetaAdCopyConfig,
  MetaAdDestinationType,
  MetaLeadFormConfig,
  MetaTargetingConfig,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Некорректный ID кампании." }, { status: 400 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      status?: "ACTIVE" | "PAUSED";
      dailyBudgetMajor?: number;
      adProjectId?: string | null;
      name?: string;
      destinationType?: MetaAdDestinationType;
      destinationUrl?: string | null;
      pixelId?: string | null;
      privacyPolicyUrl?: string | null;
      leadFormConfig?: MetaLeadFormConfig;
      adCopyConfig?: MetaAdCopyConfig;
      targetingConfig?: MetaTargetingConfig;
      creativeIds?: string[];
    };

    if (body.status === "ACTIVE" || body.status === "PAUSED") {
      const campaign = await toggleMetaAdCampaignStatus({
        userId: gate.access.userId,
        campaignId: id,
        nextStatus: body.status,
      });
      return Response.json({ campaign }, { headers: { "Cache-Control": "no-store" } });
    }

    const isDraftUpdate =
      body.name !== undefined ||
      body.destinationType !== undefined ||
      body.adCopyConfig !== undefined ||
      body.targetingConfig !== undefined ||
      body.creativeIds !== undefined ||
      body.leadFormConfig !== undefined ||
      body.destinationUrl !== undefined ||
      body.privacyPolicyUrl !== undefined ||
      body.pixelId !== undefined;

    if (isDraftUpdate) {
      const campaign = await updateMetaAdCampaignDraft({
        userId: gate.access.userId,
        campaignId: id,
        adProjectId: typeof body.adProjectId === "string" ? body.adProjectId : undefined,
        name: typeof body.name === "string" ? body.name : "",
        destinationType: body.destinationType === "website" ? "website" : "lead_form",
        destinationUrl: typeof body.destinationUrl === "string" ? body.destinationUrl : null,
        pixelId: typeof body.pixelId === "string" ? body.pixelId : null,
        privacyPolicyUrl: typeof body.privacyPolicyUrl === "string" ? body.privacyPolicyUrl : null,
        leadFormConfig: body.leadFormConfig,
        adCopyConfig: body.adCopyConfig ?? { primaryText: "", headline: "", ctaType: "LEARN_MORE" },
        targetingConfig: body.targetingConfig ?? { locations: [] },
        dailyBudgetMajor: Number(body.dailyBudgetMajor ?? 0),
        creativeIds: Array.isArray(body.creativeIds) ? body.creativeIds : [],
      });
      return Response.json({ campaign }, { headers: { "Cache-Control": "no-store" } });
    }

    if (typeof body.dailyBudgetMajor === "number") {
      const campaign = await updateMetaAdCampaignBudget({
        userId: gate.access.userId,
        campaignId: id,
        dailyBudgetMajor: body.dailyBudgetMajor,
      });
      return Response.json({ campaign }, { headers: { "Cache-Control": "no-store" } });
    }

    return Response.json({ error: "Нет изменений для сохранения." }, { status: 400 });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err, 400), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await context.params;
    if (!UUID_RE.test(id)) {
      return Response.json({ error: "Некорректный ID кампании." }, { status: 400 });
    }

    await deleteMetaAdCampaign({ userId: gate.access.userId, campaignId: id });
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err, 400), headers: { "Cache-Control": "no-store" } },
    );
  }
}
