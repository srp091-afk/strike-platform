import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  deleteMetaAdCampaign,
  toggleMetaAdCampaignStatus,
  updateMetaAdCampaignBudget,
} from "@/lib/meta/ads-campaign-server";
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
    };

    if (body.status === "ACTIVE" || body.status === "PAUSED") {
      const campaign = await toggleMetaAdCampaignStatus({
        userId: gate.access.userId,
        campaignId: id,
        nextStatus: body.status,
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
