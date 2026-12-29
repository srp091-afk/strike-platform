import { NextRequest } from "next/server";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  createMetaAdCampaignDraft,
  listMetaAdCampaigns,
} from "@/lib/meta/ads-campaign-server";
import type {
  MetaAdCopyConfig,
  MetaAdDestinationType,
  MetaLeadFormConfig,
  MetaTargetingConfig,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const sync = request.nextUrl.searchParams.get("sync") === "1";
    const result = await listMetaAdCampaigns({ userId: gate.access.userId, sync });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: NextRequest) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;

    const body = (await request.json().catch(() => ({}))) as {
      adProjectId?: string | null;
      name?: string;
      destinationType?: MetaAdDestinationType;
      destinationUrl?: string | null;
      pixelId?: string | null;
      privacyPolicyUrl?: string | null;
      leadFormConfig?: MetaLeadFormConfig;
      adCopyConfig?: MetaAdCopyConfig;
      targetingConfig?: MetaTargetingConfig;
      dailyBudgetMajor?: number;
      creativeIds?: string[];
    };

    const result = await createMetaAdCampaignDraft({
      userId: gate.access.userId,
      adProjectId: typeof body.adProjectId === "string" ? body.adProjectId : null,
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

    if (result.migrationRequired) {
      return Response.json(
        { error: "Примените миграцию 20261247_meta_ads_campaigns.sql.", migrationRequired: true },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (result.error || !result.campaign) {
      return Response.json(
        { error: result.error ?? "Не удалось создать кампанию." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json({ campaign: result.campaign }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}
