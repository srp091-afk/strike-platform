import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus, getWorkspaceContext } from "@/lib/account-context";
import { queryChatAudience } from "@/lib/outreach-audience";
import type { ChatAudienceFilterInput, ChatDateField, ChatInitiatorFilter } from "@/lib/outreach-audience-core";

function parseCsvList(value: string | null): string[] | null {
  if (!value) return null;
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : null;
}

function parseInitiator(value: unknown): ChatInitiatorFilter {
  return value === "inbound" || value === "outbound" ? value : "all";
}

function parseDateField(value: unknown): ChatDateField {
  return value === "lastMessageAt" ? "lastMessageAt" : "firstMessageAt";
}

function normalizeInput(raw: Record<string, unknown>): ChatAudienceFilterInput {
  const inactiveNum =
    raw.inactiveDays !== undefined && raw.inactiveDays !== null && raw.inactiveDays !== ""
      ? Number(raw.inactiveDays)
      : null;

  return {
    currentCampaignId: typeof raw.currentCampaignId === "string" ? raw.currentCampaignId : null,
    agentId: typeof raw.agentId === "string" ? raw.agentId : null,
    channel: typeof raw.channel === "string" ? raw.channel : null,
    initiator: parseInitiator(raw.initiator),
    dateField: parseDateField(raw.dateField),
    dateFrom: typeof raw.dateFrom === "string" ? raw.dateFrom : null,
    dateTo: typeof raw.dateTo === "string" ? raw.dateTo : null,
    inactiveDays: inactiveNum !== null && Number.isFinite(inactiveNum) && inactiveNum > 0 ? inactiveNum : null,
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
      agentId: params.get("agentId"),
      channel: params.get("channel"),
      initiator: params.get("initiator"),
      dateField: params.get("dateField"),
      dateFrom: params.get("dateFrom"),
      dateTo: params.get("dateTo"),
      inactiveDays: params.get("inactiveDays"),
      search: params.get("search"),
      excludeCampaignIds: parseCsvList(params.get("excludeCampaignIds")),
      excludeAllPastCampaigns: params.get("excludeAllPastCampaigns") === "1" || params.get("excludeAllPastCampaigns") === "true",
    });

    const result = await queryChatAudience(gate.access.userId, input, {
      actorId: ctx.sessionUserId,
      crmScope: ctx.permissions.crmScope,
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить аудиторию из Чатов." },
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

    const result = await queryChatAudience(gate.access.userId, input, {
      actorId: ctx.sessionUserId,
      crmScope: ctx.permissions.crmScope,
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить аудиторию из Чатов." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
