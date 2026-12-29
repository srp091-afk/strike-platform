import { NextRequest } from "next/server";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { decryptSecret } from "@/lib/crypto-secrets";
import { searchMetaGeoLocations } from "@/lib/meta/ads-client";
import { redactMetaError } from "@/lib/meta/capi";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;

    const query = (request.nextUrl.searchParams.get("q") ?? "").trim();
    if (query.length < 2) {
      return Response.json({ locations: [] }, { headers: { "Cache-Control": "no-store" } });
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("meta_ads_connections")
      .select("access_token_encrypted")
      .eq("user_id", gate.access.userId)
      .maybeSingle();

    if (error || !data?.access_token_encrypted) {
      return Response.json(
        { error: "Сначала подключите аккаунт Meta." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const token = decryptSecret(String(data.access_token_encrypted));
    const locations = await searchMetaGeoLocations(token, query);
    return Response.json({ locations }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json(
      { error: redactMetaError(err) },
      { status: deniedStatus(err), headers: { "Cache-Control": "no-store" } },
    );
  }
}
