import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  disconnectMetaAds,
  getMetaAdsConnection,
  updateMetaAdsSelection,
} from "@/lib/meta/ads-connection-server";
import { redactMetaError } from "@/lib/meta/capi";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const data = await getMetaAdsConnection(gate.access.userId);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PUT(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;

    const body = (await request.json().catch(() => ({}))) as {
      selectedAdAccountId?: string | null;
      selectedPageId?: string | null;
      selectedPixelId?: string | null;
      defaultDsaBeneficiary?: string | null;
      defaultDsaPayor?: string | null;
    };

    const updated = await updateMetaAdsSelection(gate.access.userId, {
      selectedAdAccountId: body.selectedAdAccountId,
      selectedPageId: body.selectedPageId,
      selectedPixelId: body.selectedPixelId,
      defaultDsaBeneficiary: body.defaultDsaBeneficiary,
      defaultDsaPayor: body.defaultDsaPayor,
    });

    return Response.json({ connection: updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "MIGRATION_REQUIRED") {
      return Response.json(
        { error: "Примените миграцию 20261246_meta_ads_foundation_and_renders.sql." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (msg === "META_NOT_CONNECTED") {
      return Response.json(
        { error: "Сначала подключите аккаунт Meta." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (msg === "AD_ACCOUNT_NOT_FOUND") {
      return Response.json(
        { error: "Выбранный рекламный кабинет недоступен для этого аккаунта Meta." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (msg === "PAGE_NOT_FOUND") {
      return Response.json(
        { error: "Выбранная Страница Facebook недоступна для этого аккаунта Meta." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const res = await disconnectMetaAds(gate.access.userId);
    return Response.json({ ok: true, migrationRequired: res.migrationRequired }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}
