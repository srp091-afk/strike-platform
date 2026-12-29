import "server-only";

import { isIP } from "node:net";

import {
  buildMetaAdCreativePayload,
  evaluateAdAccountReadiness,
  isEuLocation,
  isMultiTextAdCopy,
  normalizeAdAccountId,
  normalizeAdCopyConfig,
  parseCampaignInsights,
  type MetaAdAccountItem,
  type MetaCampaignMetrics,
  type MetaGeoLocation,
  type MetaSpecialAdCategory,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";

export const META_ADS_GRAPH_BASE = "https://graph.facebook.com/v21.0";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024;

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
    jsonBody?: Record<string, unknown>;
  } = {},
): Promise<T> {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${META_ADS_GRAPH_BASE}${pathOrUrl}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  let body: BodyInit | undefined;
  if (options.jsonBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.jsonBody);
  } else if (options.body) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = options.body;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    throw new Error(redactMetaError(err, options.accessToken));
  }

  const rawText = await response.text().catch(() => "");
  let parsed: (T & { error?: { message?: string; error_user_msg?: string; code?: number; type?: string } }) | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T & {
        error?: { message?: string; error_user_msg?: string; code?: number; type?: string };
      };
    } catch {
      parsed = null;
    }
  }

  if (!response.ok || !parsed || parsed.error) {
    const userMsg = parsed?.error?.error_user_msg;
    const baseMsg = parsed?.error?.message ?? `Meta Graph API HTTP ${response.status}`;
    const errMsg = userMsg && userMsg !== baseMsg ? `${userMsg} (${baseMsg})` : baseMsg;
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

// ---------------------------------------------------------------------------
// Stage 1B: Geo search, Lead Forms, Ad Images, Campaigns, AdSets, Ads, Metrics
// ---------------------------------------------------------------------------

function isBlockedImageHost(rawHost: string): boolean {
  let host = rawHost.trim().toLowerCase();
  if (!host) return true;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  const ipVer = isIP(host);
  if (ipVer === 4) {
    const [a, b] = host.split(".").map((n) => Number.parseInt(n, 10));
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return true;
    }
  }
  return false;
}

export async function searchMetaGeoLocations(
  userAccessToken: string,
  query: string,
): Promise<MetaGeoLocation[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({
    type: "adgeolocation",
    location_types: JSON.stringify(["country", "region", "city"]),
    q,
    limit: "15",
  });
  const res = await graphFetchJson<{
    data?: Array<{
      key?: string;
      name?: string;
      type?: string;
      country_code?: string;
      country_name?: string;
      region?: string;
    }>;
  }>(`/search?${params.toString()}`, { accessToken: userAccessToken });

  const out: MetaGeoLocation[] = [];
  for (const raw of res.data ?? []) {
    const key = typeof raw.key === "string" ? raw.key.trim() : "";
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const type = raw.type === "country" || raw.type === "region" || raw.type === "city" ? raw.type : null;
    if (!key || !name || !type) continue;
    out.push({
      key,
      name,
      type,
      ...(typeof raw.country_code === "string" ? { country_code: raw.country_code.trim().toUpperCase() } : {}),
      ...(typeof raw.country_name === "string" ? { country_name: raw.country_name.trim() } : {}),
      ...(typeof raw.region === "string" ? { region: raw.region.trim() } : {}),
      ...(type === "city" ? { radius: 25 } : {}),
    });
  }
  return out;
}

export async function createMetaLeadForm(
  pageAccessToken: string,
  pageId: string,
  payload: Record<string, unknown>,
): Promise<{ id: string }> {
  const res = await graphFetchJson<{ id?: string }>(`/${encodeURIComponent(pageId.trim())}/leadgen_forms`, {
    accessToken: pageAccessToken,
    method: "POST",
    jsonBody: payload,
  });
  if (!res.id) throw new Error("Meta did not return a lead form ID.");
  return { id: res.id };
}

export async function uploadMetaAdImageFromUrl(
  userAccessToken: string,
  adAccountId: string,
  imageUrl: string,
  filename: string,
): Promise<{ hash: string; url: string | null }> {
  const normalizedId = normalizeAdAccountId(adAccountId);
  if (!normalizedId) throw new Error("Invalid ad account ID.");

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(imageUrl.trim());
  } catch {
    throw new Error("Invalid rendered image URL.");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("Unsupported image URL protocol.");
  }
  if (isBlockedImageHost(parsedUrl.hostname)) {
    throw new Error("Image URL host is not allowed.");
  }

  const downloadRes = await fetch(parsedUrl.toString(), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { Accept: "image/*" },
  });
  if (!downloadRes.ok) {
    throw new Error(`Failed to download creative PNG: HTTP ${downloadRes.status}`);
  }
  const contentLen = Number.parseInt(downloadRes.headers.get("content-length") ?? "0", 10);
  if (Number.isFinite(contentLen) && contentLen > MAX_UPLOAD_IMAGE_BYTES) {
    throw new Error("Creative image exceeds 15 MB limit.");
  }
  const buffer = Buffer.from(await downloadRes.arrayBuffer());
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_IMAGE_BYTES) {
    throw new Error("Creative image buffer is empty or too large.");
  }

  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "creative.png";
  const body = new URLSearchParams({
    bytes: buffer.toString("base64"),
    name: safeName,
  });
  const res = await graphFetchJson<{
    images?: Record<string, { hash?: string; url?: string }>;
  }>(`/act_${normalizedId}/adimages`, {
    accessToken: userAccessToken,
    method: "POST",
    body,
  });

  const first = Object.values(res.images ?? {})[0];
  if (!first?.hash) {
    throw new Error("Meta did not return an image hash.");
  }
  return { hash: first.hash, url: typeof first.url === "string" ? first.url : null };
}

export async function createMetaCampaign(
  userAccessToken: string,
  adAccountId: string,
  params: {
    name: string;
    specialAdCategory?: MetaSpecialAdCategory;
  },
): Promise<{ id: string }> {
  const normalizedId = normalizeAdAccountId(adAccountId);
  const specialCategories =
    params.specialAdCategory && params.specialAdCategory !== "NONE"
      ? [params.specialAdCategory]
      : [];

  const res = await graphFetchJson<{ id?: string }>(`/act_${normalizedId}/campaigns`, {
    accessToken: userAccessToken,
    method: "POST",
    jsonBody: {
      name: params.name.trim().slice(0, 120),
      objective: "OUTCOME_LEADS",
      status: "PAUSED",
      special_ad_categories: specialCategories,
      is_adset_budget_sharing_enabled: false,
    },
  });
  if (!res.id) throw new Error("Meta did not return a campaign ID.");
  return { id: res.id };
}

export async function createMetaAdSet(
  userAccessToken: string,
  adAccountId: string,
  params: {
    campaignId: string;
    name: string;
    dailyBudgetMinor: number;
    targeting: Record<string, unknown>;
    locations: readonly MetaGeoLocation[];
    destinationType: "lead_form" | "website";
    pageId: string;
    pixelId?: string | null;
    dsaBeneficiary?: string | null;
    dsaPayor?: string | null;
  },
): Promise<{ id: string }> {
  const normalizedId = normalizeAdAccountId(adAccountId);
  const payload: Record<string, unknown> = {
    name: params.name.trim().slice(0, 120),
    campaign_id: params.campaignId,
    status: "PAUSED",
    billing_event: "IMPRESSIONS",
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    daily_budget: String(Math.max(100, Math.round(params.dailyBudgetMinor))),
    targeting: params.targeting,
  };

  if (params.destinationType === "lead_form") {
    payload.optimization_goal = "LEAD_GENERATION";
    payload.destination_type = "ON_AD";
    payload.promoted_object = { page_id: params.pageId };
  } else if (params.pixelId?.trim()) {
    payload.optimization_goal = "OFFSITE_CONVERSIONS";
    payload.destination_type = "WEBSITE";
    payload.promoted_object = {
      pixel_id: params.pixelId.trim(),
      custom_event_type: "LEAD",
    };
  } else {
    payload.optimization_goal = "LANDING_PAGE_VIEWS";
    payload.destination_type = "WEBSITE";
  }

  if (isEuLocation(params.locations)) {
    const beneficiary = (params.dsaBeneficiary ?? "").trim();
    const payor = (params.dsaPayor ?? beneficiary).trim();
    if (beneficiary) payload.dsa_beneficiary = beneficiary;
    if (payor) payload.dsa_payor = payor;
  }

  const res = await graphFetchJson<{ id?: string }>(`/act_${normalizedId}/adsets`, {
    accessToken: userAccessToken,
    method: "POST",
    jsonBody: payload,
  });
  if (!res.id) throw new Error("Meta did not return an ad set ID.");
  return { id: res.id };
}

export async function createMetaAdCreative(
  userAccessToken: string,
  adAccountId: string,
  params: {
    name: string;
    pageId: string;
    instagramUserId?: string | null;
    imageHash: string;
    primaryText: string;
    headline: string;
    description?: string | null;
    primaryTexts?: string[];
    headlines?: string[];
    descriptions?: string[];
    ctaType: string;
    destinationType: "lead_form" | "website";
    leadFormId?: string | null;
    destinationUrl?: string | null;
    leadFormFallbackUrl?: string | null;
  },
): Promise<{ id: string }> {
  const normalizedId = normalizeAdAccountId(adAccountId);
  const hasIg = Boolean(params.instagramUserId?.trim());
  const normalizedCopy = normalizeAdCopyConfig({
    primaryText: params.primaryText,
    headline: params.headline,
    description: params.description ?? "",
    primaryTexts: params.primaryTexts,
    headlines: params.headlines,
    descriptions: params.descriptions,
    ctaType: params.ctaType,
  });
  const isMulti = isMultiTextAdCopy(normalizedCopy);

  const sendCreative = async (includeInstagram: boolean, forceLinkData: boolean) => {
    const jsonBody = buildMetaAdCreativePayload({
      name: params.name,
      pageId: params.pageId,
      instagramUserId: params.instagramUserId,
      imageHash: params.imageHash,
      adCopy: normalizedCopy,
      destinationType: params.destinationType,
      leadFormId: params.leadFormId,
      destinationUrl: params.destinationUrl,
      leadFormFallbackUrl: params.leadFormFallbackUrl,
      includeInstagram,
      forceLinkData,
    });
    const res = await graphFetchJson<{ id?: string }>(`/act_${normalizedId}/adcreatives`, {
      accessToken: userAccessToken,
      method: "POST",
      jsonBody,
    });
    if (!res.id) throw new Error("Meta did not return an ad creative ID.");
    return { id: res.id };
  };

  try {
    return await sendCreative(hasIg, false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const shouldRetryNoIg = hasIg && /instagram/i.test(msg);
    let lastErr: unknown = err;

    if (shouldRetryNoIg) {
      try {
        return await sendCreative(false, false);
      } catch (igRetryErr) {
        lastErr = igRetryErr;
      }
    }

    const retryMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    if (isMulti && /asset_feed_spec|degrees_of_freedom|1815316|2446|dynamic creative/i.test(retryMsg)) {
      console.warn("[meta-ads] asset_feed_spec rejected, falling back to link_data:", redactMetaError(retryMsg, userAccessToken));
      try {
        return await sendCreative(hasIg && !shouldRetryNoIg, true);
      } catch (fallbackErr) {
        if (hasIg && /instagram/i.test(fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr))) {
          return await sendCreative(false, true);
        }
        throw fallbackErr;
      }
    }

    throw lastErr;
  }
}

export async function createMetaAd(
  userAccessToken: string,
  adAccountId: string,
  params: {
    name: string;
    adSetId: string;
    creativeId: string;
    status?: "PAUSED" | "ACTIVE";
  },
): Promise<{ id: string }> {
  const normalizedId = normalizeAdAccountId(adAccountId);
  const res = await graphFetchJson<{ id?: string }>(`/act_${normalizedId}/ads`, {
    accessToken: userAccessToken,
    method: "POST",
    jsonBody: {
      name: params.name.trim().slice(0, 120),
      adset_id: params.adSetId,
      creative: { creative_id: params.creativeId },
      status: params.status ?? "PAUSED",
    },
  });
  if (!res.id) throw new Error("Meta did not return an ad ID.");
  return { id: res.id };
}

export async function updateMetaCampaignName(
  userAccessToken: string,
  metaCampaignId: string,
  name: string,
): Promise<void> {
  await graphFetchJson<{ success?: boolean }>(`/${encodeURIComponent(metaCampaignId.trim())}`, {
    accessToken: userAccessToken,
    method: "POST",
    body: new URLSearchParams({ name: name.trim().slice(0, 120) }),
  });
}

export async function updateMetaAdSet(
  userAccessToken: string,
  metaAdSetId: string,
  params: {
    name?: string;
    dailyBudgetMinor?: number;
    targeting?: Record<string, unknown>;
    dsaBeneficiary?: string;
    dsaPayor?: string;
  },
): Promise<void> {
  const jsonBody: Record<string, unknown> = {};
  if (typeof params.name === "string" && params.name.trim()) {
    jsonBody.name = params.name.trim().slice(0, 120);
  }
  if (typeof params.dailyBudgetMinor === "number" && Number.isFinite(params.dailyBudgetMinor)) {
    jsonBody.daily_budget = String(Math.max(100, Math.round(params.dailyBudgetMinor)));
  }
  if (params.targeting) {
    jsonBody.targeting = params.targeting;
  }
  if (params.dsaBeneficiary?.trim()) {
    jsonBody.dsa_beneficiary = params.dsaBeneficiary.trim();
  }
  if (params.dsaPayor?.trim()) {
    jsonBody.dsa_payor = params.dsaPayor.trim();
  }
  if (Object.keys(jsonBody).length === 0) return;

  await graphFetchJson<{ success?: boolean }>(`/${encodeURIComponent(metaAdSetId.trim())}`, {
    accessToken: userAccessToken,
    method: "POST",
    jsonBody,
  });
}

export async function updateMetaAdCreativeRef(
  userAccessToken: string,
  metaAdId: string,
  metaCreativeId: string,
): Promise<void> {
  await graphFetchJson<{ success?: boolean }>(`/${encodeURIComponent(metaAdId.trim())}`, {
    accessToken: userAccessToken,
    method: "POST",
    body: new URLSearchParams({
      creative: JSON.stringify({ creative_id: metaCreativeId.trim() }),
    }),
  });
}

export async function updateMetaEntityStatus(
  userAccessToken: string,
  entityId: string,
  status: "ACTIVE" | "PAUSED",
): Promise<void> {
  await graphFetchJson<{ success?: boolean }>(`/${encodeURIComponent(entityId.trim())}`, {
    accessToken: userAccessToken,
    method: "POST",
    body: new URLSearchParams({ status }),
  });
}

export async function updateMetaAdSetBudget(
  userAccessToken: string,
  adSetId: string,
  dailyBudgetMinor: number,
): Promise<void> {
  await graphFetchJson<{ success?: boolean }>(`/${encodeURIComponent(adSetId.trim())}`, {
    accessToken: userAccessToken,
    method: "POST",
    body: new URLSearchParams({ daily_budget: String(Math.max(100, Math.round(dailyBudgetMinor))) }),
  });
}

export async function fetchMetaCampaignsSnapshot(
  userAccessToken: string,
  metaCampaignIds: readonly string[],
): Promise<Map<string, { effectiveStatus: string | null; status: string | null; metrics: MetaCampaignMetrics }>> {
  const out = new Map<string, { effectiveStatus: string | null; status: string | null; metrics: MetaCampaignMetrics }>();
  const uniqueIds = [...new Set(metaCampaignIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return out;

  const fields = "status,effective_status,insights.date_preset(last_30d){spend,impressions,clicks,actions}";
  let cursor = 0;
  async function worker() {
    while (cursor < uniqueIds.length) {
      const idx = cursor;
      cursor += 1;
      const cid = uniqueIds[idx]!;
      try {
        const res = await graphFetchJson<{
          status?: string;
          effective_status?: string;
          insights?: unknown;
        }>(`/${encodeURIComponent(cid)}?${new URLSearchParams({ fields })}`, {
          accessToken: userAccessToken,
        });
        out.set(cid, {
          status: typeof res.status === "string" ? res.status : null,
          effectiveStatus: typeof res.effective_status === "string" ? res.effective_status : null,
          metrics: parseCampaignInsights(res.insights),
        });
      } catch (err) {
        console.warn("[meta-ads] snapshot failed for", cid, redactMetaError(err, userAccessToken));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, uniqueIds.length) }, () => worker()));
  return out;
}
