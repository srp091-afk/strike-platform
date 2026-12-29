import { NextResponse, type NextRequest } from "next/server";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { resolveAuthOrigin } from "@/lib/auth-redirect";
import {
  exchangeCodeForLongLivedToken,
  getMetaAdsAppConfig,
  resolveMetaAdsRedirectUri,
} from "@/lib/meta/ads-client";
import { saveOAuthConnectionAndAutoSelect } from "@/lib/meta/ads-connection-server";
import {
  META_ADS_OAUTH_COOKIE,
  META_ADS_OAUTH_COOKIE_PATH,
  verifyMetaAdsOAuthState,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";

export async function GET(request: NextRequest) {
  await connection();
  const origin = resolveAuthOrigin(request);
  const params = request.nextUrl.searchParams;

  const finish = (query: string) => {
    const response = NextResponse.redirect(new URL(`/leads/meta-ads?${query}`, origin));
    response.cookies.set(META_ADS_OAUTH_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 0,
      path: META_ADS_OAUTH_COOKIE_PATH,
    });
    return response;
  };

  const gate = await guardModuleRoute("leads");
  if (!gate.ok) {
    if (gate.response.status === 401) {
      const response = NextResponse.redirect(new URL("/login", origin));
      response.cookies.set(META_ADS_OAUTH_COOKIE, "", { maxAge: 0, path: META_ADS_OAUTH_COOKIE_PATH });
      return response;
    }
    return finish("error=forbidden");
  }

  const app = getMetaAdsAppConfig();
  if (!app) {
    return finish("error=oauth_not_configured");
  }

  const rawState = params.get("state");
  const cookieNonce = request.cookies.get(META_ADS_OAUTH_COOKIE)?.value;
  const verified = verifyMetaAdsOAuthState(rawState, cookieNonce, app.appSecret);
  if (!verified || verified.userId !== gate.access.userId) {
    return finish("error=session_expired");
  }

  if (params.get("error")) {
    return finish("error=access_denied");
  }

  const code = params.get("code")?.trim();
  if (!code) {
    return finish("error=missing_code");
  }

  try {
    const oauthResult = await exchangeCodeForLongLivedToken(code, resolveMetaAdsRedirectUri(origin));
    const saved = await saveOAuthConnectionAndAutoSelect({
      userId: gate.access.userId,
      oauthResult,
    });
    if (saved.migrationRequired) {
      return finish("error=migration_required");
    }
    return finish("connected=1");
  } catch (err) {
    console.error("[meta-ads oauth callback]", redactMetaError(err));
    return finish("error=oauth_failed");
  }
}
