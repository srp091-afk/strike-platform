import { NextRequest } from "next/server";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { syncMetaAdsAssets } from "@/lib/meta/ads-connection-server";
import { redactMetaError } from "@/lib/meta/capi";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;

    const adAccountId = request.nextUrl.searchParams.get("adAccountId");
    const assets = await syncMetaAdsAssets(gate.access.userId, adAccountId);
    return Response.json(assets, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "MIGRATION_REQUIRED") {
      return Response.json(
        { error: "Примените миграцию 20261246_meta_ads_foundation_and_renders.sql.", migrationRequired: true },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (msg === "META_NOT_CONNECTED") {
      return Response.json(
        { error: "Аккаунт Meta не подключён." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}
