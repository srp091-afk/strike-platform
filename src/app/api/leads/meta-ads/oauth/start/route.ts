import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { resolveAuthOrigin } from "@/lib/auth-redirect";
import { getMetaAdsAppConfig, META_ADS_GRAPH_BASE, resolveMetaAdsRedirectUri } from "@/lib/meta/ads-client";
import {
  META_ADS_OAUTH_COOKIE,
  META_ADS_OAUTH_COOKIE_PATH,
  resolveMetaAdsScopes,
  signMetaAdsOAuthState,
} from "@/lib/meta/ads-utils";

export async function GET(request: NextRequest) {
  await connection();
  const origin = resolveAuthOrigin(request);
  const backWithError = (code: string) =>
    NextResponse.redirect(new URL(`/leads/meta-ads?error=${encodeURIComponent(code)}`, origin));

  const gate = await guardModuleRoute("leads");
  if (!gate.ok) {
    if (gate.response.status === 401) {
      return NextResponse.redirect(new URL("/login", origin));
    }
    return backWithError("forbidden");
  }

  const app = getMetaAdsAppConfig();
  if (!app) {
    return backWithError("oauth_not_configured");
  }

  const nonce = randomBytes(16).toString("hex");
  const state = signMetaAdsOAuthState(
    {
      userId: gate.access.userId,
      nonce,
      returnTo: "/leads/meta-ads",
    },
    app.appSecret,
  );

  const authUrl = new URL("https://www.facebook.com/v21.0/dialog/oauth");
  authUrl.searchParams.set("client_id", app.appId);
  authUrl.searchParams.set("redirect_uri", resolveMetaAdsRedirectUri(origin));
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", resolveMetaAdsScopes().join(","));
  authUrl.searchParams.set("auth_type", "rerequest");
  void META_ADS_GRAPH_BASE;

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(META_ADS_OAUTH_COOKIE, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 900,
    path: META_ADS_OAUTH_COOKIE_PATH,
  });
  return response;
}
