import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus, getWorkspaceContext } from "@/lib/account-context";
import { queryCrmAudience } from "@/lib/outreach-audience";
import type {
  CrmAudienceFilterInput,
  CrmAudienceStatusFilter,
  CrmRequireChannel,
} from "@/lib/outreach-audience-core";

function parseCsvList(value: string | null): string[] | null {
  if (!value) return null;
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : null;
}

function parseStatus(value: unknown): CrmAudienceStatusFilter {
  return value === "open" || value === "won" || value === "lost" ? value : "all";
}

function parseRequireChannel(value: unknown): CrmRequireChannel {
  return value === "email" || value === "any" ? value : "phone";
}

function normalizeInput(raw: Record<string, unknown>): CrmAudienceFilterInput {
  return {
    currentCampaignId: typeof raw.currentCampaignId === "string" ? raw.currentCampaignId : null,
    pipelineId: typeof raw.pipelineId === "string" ? raw.pipelineId : null,
    stageIds: Array.isArray(raw.stageIds)
      ? raw.stageIds.filter((item): item is string => typeof item === "string")
      : null,
    status: parseStatus(raw.status),
    source: typeof raw.source === "string" ? raw.source : null,
    dateFrom: typeof raw.dateFrom === "string" ? raw.dateFrom : null,
    dateTo: typeof raw.dateTo === "string" ? raw.dateTo : null,
    addressQuery: typeof raw.addressQuery === "string" ? raw.addressQuery : null,
    requireChannel: parseRequireChannel(raw.requireChannel),
    search: typeof raw.search === "string" ? raw.search : null,
    excludeCampaignIds: Array.isArray(raw.excludeCampaignIds)
      ? raw.excludeCampaignIds.filter((item): item is string => typeof item === "string")
      : null,
    excludeAllPastCampaigns: raw.excludeAllPastCampaigns === true,
  };
}

export async function GET(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const ctx = await getWorkspaceContext();
    const params = new URL(request.url).searchParams;

    const input = normalizeInput({
      currentCampaignId: params.get("currentCampaignId"),
      pipelineId: params.get("pipelineId"),
      stageIds: parseCsvList(params.get("stageIds")),
      status: params.get("status"),
      source: params.get("source"),
      dateFrom: params.get("dateFrom"),
      dateTo: params.get("dateTo"),
      addressQuery: params.get("addressQuery"),
      requireChannel: params.get("requireChannel"),
      search: params.get("search"),
      excludeCampaignIds: parseCsvList(params.get("excludeCampaignIds")),
      excludeAllPastCampaigns: params.get("excludeAllPastCampaigns") === "1" || params.get("excludeAllPastCampaigns") === "true",
    });

    const result = await queryCrmAudience(gate.access.userId, input, {
      actorId: ctx.sessionUserId,
      crmScope: ctx.permissions.crmScope,
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить аудиторию из CRM." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const ctx = await getWorkspaceContext();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const input = normalizeInput(body);

    const result = await queryCrmAudience(gate.access.userId, input, {
      actorId: ctx.sessionUserId,
      crmScope: ctx.permissions.crmScope,
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить аудиторию из CRM." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
