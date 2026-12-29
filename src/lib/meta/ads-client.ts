import "server-only";

import {
  evaluateAdAccountReadiness,
  normalizeAdAccountId,
  type MetaAdAccountItem,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";

export const META_ADS_GRAPH_BASE = "https://graph.facebook.com/v21.0";
const REQUEST_TIMEOUT_MS = 10_000;

export type MetaAdsAppConfig = {
  appId: string;
  appSecret: string;
};

export type MetaOAuthExchangeResult = {
  accessToken: string;
  tokenExpiresAt: string | null;
  metaUserId: string;
  metaUserName: string;
  grantedScopes: string[];
};

export type MetaPageInternalItem = {
  id: string;
  name: string;
  accessToken: string | null;
  leadgenTosAccepted: boolean;
  igAccountId: string | null;
  igUsername: string | null;
  igAvatarUrl: string | null;
};

export type MetaPagePublicItem = Omit<MetaPageInternalItem, "accessToken">;

export function toPublicMetaPage(page: MetaPageInternalItem): MetaPagePublicItem {
  return {
    id: page.id,
    name: page.name,
    leadgenTosAccepted: page.leadgenTosAccepted,
    igAccountId: page.igAccountId,
    igUsername: page.igUsername,
    igAvatarUrl: page.igAvatarUrl,
  };
}

export function getMetaAdsAppConfig(): MetaAdsAppConfig | null {
  const appId = process.env.META_APP_ID?.trim() ?? "";
  const appSecret = process.env.META_APP_SECRET?.trim() ?? "";
  return appId && appSecret ? { appId, appSecret } : null;
}

export function resolveMetaAdsRedirectUri(origin: string): string {
  const override = process.env.META_ADS_REDIRECT_URI?.trim();
  if (override) return override.replace(/\/$/, "");
  return `${origin.replace(/\/$/, "")}/api/leads/meta-ads/oauth/callback`;
}

async function graphFetchJson<T>(
  pathOrUrl: string,
  options: {
    accessToken?: string;
    method?: "GET" | "POST";
    body?: URLSearchParams;
  } = {},
): Promise<T> {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${META_ADS_GRAPH_BASE}${pathOrUrl}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  if (options.body) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    throw new Error(redactMetaError(err, options.accessToken));
  }

  const rawText = await response.text().catch(() => "");
  let parsed: (T & { error?: { message?: string; code?: number; type?: string } }) | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T & { error?: { message?: string; code?: number; type?: string } };
    } catch {
      parsed = null;
    }
  }

  if (!response.ok || !parsed || parsed.error) {
    const errMsg = parsed?.error?.message ?? `Meta Graph API HTTP ${response.status}`;
    throw new Error(redactMetaError(errMsg, options.accessToken));
  }

  return parsed;
}

export async function exchangeCodeForLongLivedToken(
  code: string,
  redirectUri: string,
): Promise<MetaOAuthExchangeResult> {
  const app = getMetaAdsAppConfig();
  if (!app) {
    throw new Error("Meta Ads OAuth is not configured (META_APP_ID / META_APP_SECRET).");
  }

  const shortToken = await graphFetchJson<{ access_token: string; expires_in?: number }>(
    "/oauth/access_token",
    {
      method: "POST",
      body: new URLSearchParams({
        client_id: app.appId,
        client_secret: app.appSecret,
        redirect_uri: redirectUri,
        code,
      }),
    },
  );

  const longToken = await graphFetchJson<{ access_token: string; expires_in?: number }>(
    "/oauth/access_token",
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "fb_exchange_token",
        client_id: app.appId,
        client_secret: app.appSecret,
        fb_exchange_token: shortToken.access_token,
      }),
    },
  );

  const accessToken = longToken.access_token;
  const expiresInSec =
    typeof longToken.expires_in === "number" && Number.isFinite(longToken.expires_in) && longToken.expires_in > 0
      ? longToken.expires_in
      : 60 * 24 * 60 * 60;
  const tokenExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

  const [me, perms] = await Promise.all([
    graphFetchJson<{ id?: string; name?: string }>("/me?fields=id,name", { accessToken }),
    graphFetchJson<{ data?: Array<{ permission?: string; status?: string }> }>("/me/permissions", {
      accessToken,
    }).catch(() => ({ data: [] as Array<{ permission?: string; status?: string }> })),
  ]);

  const grantedScopes = (perms.data ?? [])
    .filter((entry) => entry.status === "granted" && typeof entry.permission === "string")
    .map((entry) => entry.permission!.trim())
    .filter(Boolean);

  return {
    accessToken,
    tokenExpiresAt,
    metaUserId: typeof me.id === "string" ? me.id : "",
    metaUserName: typeof me.name === "string" ? me.name : "",
    grantedScopes: [...new Set(grantedScopes)],
  };
}

export async function fetchMetaAdAccounts(userAccessToken: string): Promise<MetaAdAccountItem[]> {
  const fields =
    "id,account_id,name,currency,account_status,timezone_name,funding_source,funding_source_details,business{id,name}";
  const res = await graphFetchJson<{
    data?: Array<{
      id?: string;
      account_id?: string;
      name?: string;
      currency?: string;
      account_status?: number;
      timezone_name?: string;
      funding_source?: string;
      funding_source_details?: unknown;
      business?: { id?: string; name?: string };
    }>;
  }>(`/me/adaccounts?${new URLSearchParams({ fields, limit: "100" })}`, {
    accessToken: userAccessToken,
  });

  const out: MetaAdAccountItem[] = [];
  for (const raw of res.data ?? []) {
    const id = normalizeAdAccountId(raw.account_id ?? raw.id);
    if (!id) continue;
    const readiness = evaluateAdAccountReadiness({
      id,
      account_id: raw.account_id,
      account_status: typeof raw.account_status === "number" ? raw.account_status : null,
      funding_source: typeof raw.funding_source === "string" ? raw.funding_source : null,
      funding_source_details: raw.funding_source_details,
    });
    out.push({
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `act_${id}`,
      currency:
        typeof raw.currency === "string" && /^[A-Za-z]{3}$/.test(raw.currency.trim())
          ? raw.currency.trim().toUpperCase()
          : "EUR",
      timezone:
        typeof raw.timezone_name === "string" && raw.timezone_name.trim()
          ? raw.timezone_name.trim()
          : "Europe/Bratislava",
      accountStatus: typeof raw.account_status === "number" ? raw.account_status : null,
      hasPaymentMethod: readiness.hasPaymentMethod,
      readiness: readiness.status,
      billingUrl: readiness.billingUrl,
      businessName: typeof raw.business?.name === "string" && raw.business.name.trim() ? raw.business.name.trim() : null,
    });
  }
  return out;
}

export async function fetchMetaPages(userAccessToken: string): Promise<MetaPageInternalItem[]> {
  const fields =
    "id,name,access_token,leadgen_tos_accepted,instagram_business_account{id,username,profile_picture_url}";
  const res = await graphFetchJson<{
    data?: Array<{
      id?: string;
      name?: string;
      access_token?: string;
      leadgen_tos_accepted?: boolean;
      instagram_business_account?: {
        id?: string;
        username?: string;
        profile_picture_url?: string;
      };
    }>;
  }>(`/me/accounts?${new URLSearchParams({ fields, limit: "100" })}`, {
    accessToken: userAccessToken,
  });

  const out: MetaPageInternalItem[] = [];
  for (const raw of res.data ?? []) {
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id) continue;
    out.push({
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id,
      accessToken: typeof raw.access_token === "string" && raw.access_token.trim() ? raw.access_token.trim() : null,
      leadgenTosAccepted: raw.leadgen_tos_accepted === true,
      igAccountId:
        typeof raw.instagram_business_account?.id === "string"
          ? raw.instagram_business_account.id.trim() || null
          : null,
      igUsername:
        typeof raw.instagram_business_account?.username === "string"
          ? raw.instagram_business_account.username.trim() || null
          : null,
      igAvatarUrl:
        typeof raw.instagram_business_account?.profile_picture_url === "string"
          ? raw.instagram_business_account.profile_picture_url.trim() || null
          : null,
    });
  }
  return out;
}

export async function fetchAdAccountPixels(
  userAccessToken: string,
  adAccountId: string,
): Promise<Array<{ id: string; name: string }>> {
  const normalized = normalizeAdAccountId(adAccountId);
  if (!normalized) return [];
  try {
    const res = await graphFetchJson<{
      data?: Array<{ id?: string; name?: string }>;
    }>(`/act_${normalized}/adspixels?${new URLSearchParams({ fields: "id,name", limit: "50" })}`, {
      accessToken: userAccessToken,
    });
    return (res.data ?? [])
      .filter((p) => typeof p.id === "string" && p.id.trim().length > 0)
      .map((p) => ({
        id: p.id!.trim(),
        name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : p.id!.trim(),
      }));
  } catch (err) {
    console.warn("[meta-ads] fetchAdAccountPixels failed", redactMetaError(err, userAccessToken));
    return [];
  }
}
