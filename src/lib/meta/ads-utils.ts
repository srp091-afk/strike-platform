import { createHmac, timingSafeEqual } from "node:crypto";

export const META_ADS_REQUIRED_SCOPES = [
  "ads_management",
  "ads_read",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_ads",
  "leads_retrieval",
  "business_management",
] as const;

export const META_ADS_OAUTH_COOKIE = "meta_ads_oauth_nonce";
export const META_ADS_OAUTH_COOKIE_PATH = "/api/leads/meta-ads/oauth";
export const META_ADS_OAUTH_TTL_MS = 15 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;

export type MetaAdAccountReadinessStatus =
  | "ready"
  | "missing_payment"
  | "unsettled"
  | "disabled"
  | "review";

export type MetaAdAccountReadiness = {
  status: MetaAdAccountReadinessStatus;
  hasPaymentMethod: boolean;
  billingUrl: string;
};

export type MetaAdsOAuthState = {
  userId: string;
  nonce: string;
  returnTo: string;
  iat: number;
};

export type MetaAdAccountItem = {
  id: string;
  name: string;
  currency: string;
  timezone: string;
  accountStatus: number | null;
  hasPaymentMethod: boolean;
  readiness: MetaAdAccountReadinessStatus;
  billingUrl: string;
  businessName: string | null;
};

export type MetaPagePublicItem = {
  id: string;
  name: string;
  leadgenTosAccepted: boolean;
  igAccountId: string | null;
  igUsername: string | null;
  igAvatarUrl: string | null;
};

export type MetaPixelItem = {
  id: string;
  name: string;
};

export type MetaAdsConnectionSummary = {
  connected: boolean;
  metaUserId: string;
  metaUserName: string;
  tokenExpiresAt: string | null;
  grantedScopes: string[];
  missingScopes: string[];
  selectedAdAccountId: string | null;
  selectedAdAccountName: string | null;
  selectedCurrency: string;
  selectedTimezone: string;
  selectedAccountStatus: number | null;
  hasPaymentMethod: boolean;
  adAccountReadiness: MetaAdAccountReadinessStatus;
  billingUrl: string | null;
  selectedPageId: string | null;
  selectedPageName: string | null;
  hasPageToken: boolean;
  leadgenTosAccepted: boolean;
  leadgenTosUrl: string;
  selectedIgAccountId: string | null;
  selectedIgUsername: string | null;
  selectedPixelId: string | null;
  defaultDsaBeneficiary: string;
  defaultDsaPayor: string;
  assetsSyncedAt: string | null;
  updatedAt: string | null;
};

export function resolveMetaAdsScopes(envOverride?: string): string[] {
  const raw = (envOverride ?? process.env.META_ADS_SCOPES ?? "").trim();
  if (!raw) return [...META_ADS_REQUIRED_SCOPES];
  const parsed = raw
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean);
  return parsed.length > 0 ? [...new Set(parsed)] : [...META_ADS_REQUIRED_SCOPES];
}

export function sanitizeMetaAdsReturnTo(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || !trimmed.startsWith("/leads/meta-ads")) return "/leads/meta-ads";
  if (trimmed.startsWith("//") || /[\r\n\t\0\\]/.test(trimmed)) return "/leads/meta-ads";
  return trimmed;
}

function hmacSign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
}

function safeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function signMetaAdsOAuthState(
  input: { userId: string; nonce: string; returnTo?: string; iat?: number },
  secret: string,
): string {
  const payloadObj: MetaAdsOAuthState = {
    userId: input.userId,
    nonce: input.nonce,
    returnTo: sanitizeMetaAdsReturnTo(input.returnTo),
    iat: typeof input.iat === "number" && Number.isFinite(input.iat) ? input.iat : Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sig = hmacSign(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyMetaAdsOAuthState(
  state: string | null | undefined,
  expectedNonce: string | null | undefined,
  secret: string,
  nowMs: number = Date.now(),
): MetaAdsOAuthState | null {
  if (!state || !expectedNonce || !secret) return null;
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = hmacSign(encoded, secret);
  if (!safeEqualUtf8(signature, expectedSig)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const row = parsed as Record<string, unknown>;
  const userId = typeof row.userId === "string" ? row.userId.trim() : "";
  const nonce = typeof row.nonce === "string" ? row.nonce.trim() : "";
  const iat = typeof row.iat === "number" ? row.iat : Number.NaN;
  if (!userId || !nonce || !Number.isFinite(iat)) return null;

  if (!safeEqualUtf8(nonce, expectedNonce.trim())) return null;
  if (iat > nowMs + MAX_CLOCK_SKEW_MS) return null;
  if (nowMs - iat > META_ADS_OAUTH_TTL_MS) return null;

  return {
    userId,
    nonce,
    returnTo: sanitizeMetaAdsReturnTo(typeof row.returnTo === "string" ? row.returnTo : null),
    iat,
  };
}

export function normalizeAdAccountId(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const stripped = raw.trim().replace(/^act_/i, "");
  const digits = stripped.replace(/\D/g, "");
  return digits;
}

export function buildMetaBillingUrl(adAccountId: string | null | undefined): string {
  const id = normalizeAdAccountId(adAccountId);
  return id
    ? `https://adsmanager.facebook.com/ads/manager/account_settings/account_billing/?act=${id}`
    : "https://adsmanager.facebook.com/ads/manager/account_settings/account_billing/";
}

export function buildLeadgenTosUrl(pageId?: string | null): string {
  void pageId;
  return "https://www.facebook.com/ads/leadgen/tos";
}

export function evaluateAdAccountReadiness(account: {
  id?: string | null;
  account_id?: string | null;
  account_status?: number | null;
  funding_source?: string | null;
  funding_source_details?: unknown;
  has_payment_method?: boolean | null;
}): MetaAdAccountReadiness {
  const normalizedId = normalizeAdAccountId(account.account_id ?? account.id);
  const billingUrl = buildMetaBillingUrl(normalizedId);

  const hasFundingSource = typeof account.funding_source === "string" && account.funding_source.trim().length > 0;
  const hasFundingDetails =
    Boolean(account.funding_source_details) &&
    typeof account.funding_source_details === "object" &&
    Object.keys(account.funding_source_details as Record<string, unknown>).length > 0;
  const hasPaymentMethod =
    account.has_payment_method === true ? true : hasFundingSource || hasFundingDetails;

  const statusCode =
    typeof account.account_status === "number" && Number.isFinite(account.account_status)
      ? account.account_status
      : null;

  let status: MetaAdAccountReadinessStatus;
  if (statusCode === 2 || statusCode === 100 || statusCode === 101) {
    status = "disabled";
  } else if (statusCode === 3) {
    status = "unsettled";
  } else if (statusCode === 7 || statusCode === 8 || statusCode === 9) {
    status = "review";
  } else if (statusCode === 1) {
    status = hasPaymentMethod ? "ready" : "missing_payment";
  } else {
    status = hasPaymentMethod ? "review" : "missing_payment";
  }

  return { status, hasPaymentMethod, billingUrl };
}

export function computeMissingMetaAdsScopes(
  grantedScopes: readonly string[],
  requiredScopes: readonly string[] = META_ADS_REQUIRED_SCOPES,
): string[] {
  const grantedSet = new Set(grantedScopes.map((s) => s.trim().toLowerCase()).filter(Boolean));
  return requiredScopes.filter((scope) => !grantedSet.has(scope.trim().toLowerCase()));
}

function asCleanString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function toMetaAdsConnectionSummary(
  row: Record<string, unknown> | null | undefined,
): MetaAdsConnectionSummary {
  const leadgenTosUrl = buildLeadgenTosUrl();
  if (!row) {
    return {
      connected: false,
      metaUserId: "",
      metaUserName: "",
      tokenExpiresAt: null,
      grantedScopes: [],
      missingScopes: [...META_ADS_REQUIRED_SCOPES],
      selectedAdAccountId: null,
      selectedAdAccountName: null,
      selectedCurrency: "EUR",
      selectedTimezone: "Europe/Bratislava",
      selectedAccountStatus: null,
      hasPaymentMethod: false,
      adAccountReadiness: "missing_payment",
      billingUrl: null,
      selectedPageId: null,
      selectedPageName: null,
      hasPageToken: false,
      leadgenTosAccepted: false,
      leadgenTosUrl,
      selectedIgAccountId: null,
      selectedIgUsername: null,
      selectedPixelId: null,
      defaultDsaBeneficiary: "",
      defaultDsaPayor: "",
      assetsSyncedAt: null,
      updatedAt: null,
    };
  }

  const encryptedToken = asCleanString(row.access_token_encrypted ?? row.accessTokenEncrypted);
  const encryptedPageToken = asCleanString(
    row.selected_page_token_encrypted ?? row.selectedPageTokenEncrypted,
  );
  const connected = Boolean(encryptedToken);

  const rawScopes = row.granted_scopes ?? row.grantedScopes;
  const grantedScopes = Array.isArray(rawScopes)
    ? rawScopes.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
    : [];

  const selectedAdAccountId = normalizeAdAccountId(
    asCleanString(row.selected_ad_account_id ?? row.selectedAdAccountId),
  ) || null;
  const selectedAccountStatusRaw = row.selected_account_status ?? row.selectedAccountStatus;
  const selectedAccountStatus =
    typeof selectedAccountStatusRaw === "number" && Number.isFinite(selectedAccountStatusRaw)
      ? selectedAccountStatusRaw
      : null;
  const hasPaymentMethod = Boolean(row.has_payment_method ?? row.hasPaymentMethod);

  const readiness = evaluateAdAccountReadiness({
    id: selectedAdAccountId,
    account_status: selectedAccountStatus,
    has_payment_method: hasPaymentMethod,
  });

  return {
    connected,
    metaUserId: asCleanString(row.meta_user_id ?? row.metaUserId) ?? "",
    metaUserName: asCleanString(row.meta_user_name ?? row.metaUserName) ?? "",
    tokenExpiresAt: asCleanString(row.token_expires_at ?? row.tokenExpiresAt),
    grantedScopes,
    missingScopes: computeMissingMetaAdsScopes(grantedScopes),
    selectedAdAccountId,
    selectedAdAccountName: asCleanString(row.selected_ad_account_name ?? row.selectedAdAccountName),
    selectedCurrency: asCleanString(row.selected_currency ?? row.selectedCurrency) ?? "EUR",
    selectedTimezone:
      asCleanString(row.selected_timezone ?? row.selectedTimezone) ?? "Europe/Bratislava",
    selectedAccountStatus,
    hasPaymentMethod,
    adAccountReadiness: selectedAdAccountId ? readiness.status : "missing_payment",
    billingUrl: selectedAdAccountId ? readiness.billingUrl : null,
    selectedPageId: asCleanString(row.selected_page_id ?? row.selectedPageId),
    selectedPageName: asCleanString(row.selected_page_name ?? row.selectedPageName),
    hasPageToken: Boolean(encryptedPageToken),
    leadgenTosAccepted: Boolean(row.leadgen_tos_accepted ?? row.leadgenTosAccepted),
    leadgenTosUrl: buildLeadgenTosUrl(asCleanString(row.selected_page_id ?? row.selectedPageId)),
    selectedIgAccountId: asCleanString(row.selected_ig_account_id ?? row.selectedIgAccountId),
    selectedIgUsername: asCleanString(row.selected_ig_username ?? row.selectedIgUsername),
    selectedPixelId: asCleanString(row.selected_pixel_id ?? row.selectedPixelId),
    defaultDsaBeneficiary:
      asCleanString(row.default_dsa_beneficiary ?? row.defaultDsaBeneficiary) ?? "",
    defaultDsaPayor: asCleanString(row.default_dsa_payor ?? row.defaultDsaPayor) ?? "",
    assetsSyncedAt: asCleanString(row.assets_synced_at ?? row.assetsSyncedAt),
    updatedAt: asCleanString(row.updated_at ?? row.updatedAt),
  };
}

export function isMissingMetaAdsTableError(
  error: { code?: string | null; message?: string | null } | string | null | undefined,
): boolean {
  if (!error) return false;
  const code = typeof error === "object" ? (error.code ?? "") : "";
  const message = typeof error === "object" ? (error.message ?? "") : error;
  if (code === "42P01" || code === "PGRST205") return true;
  return /\bmeta_ads_connections\b/i.test(message) && /(does not exist|schema cache|could not find|42P01)/i.test(message);
}

export function isMissingRenderedImageColumnError(
  error: { code?: string | null; message?: string | null } | string | null | undefined,
): boolean {
  if (!error) return false;
  const code = typeof error === "object" ? (error.code ?? "") : "";
  const message = typeof error === "object" ? (error.message ?? "") : error;
  if (code === "42703" && /rendered_image_url/i.test(message)) return true;
  return /\brendered_image_url\b/i.test(message) && /(does not exist|schema cache|could not find|42703)/i.test(message);
}
