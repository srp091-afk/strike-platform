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

// ---------------------------------------------------------------------------
// Stage 1B: Campaigns, targeting, currency, UTM, lead forms & insights helpers
// ---------------------------------------------------------------------------

export type MetaAdDestinationType = "lead_form" | "website";
export type MetaAdCampaignStatus = "draft" | "publishing" | "paused_ready" | "active" | "error";
export type MetaSpecialAdCategory = "NONE" | "HOUSING" | "CREDIT" | "EMPLOYMENT";

export type MetaGeoLocation = {
  key: string;
  name: string;
  type: "country" | "region" | "city";
  country_code?: string;
  country_name?: string;
  region?: string;
  radius?: number;
};

export const META_LEAD_FORM_LOCALES = [
  "RU_RU",
  "EN_US",
  "SK_SK",
  "CS_CZ",
  "DE_DE",
  "IT_IT",
  "PL_PL",
  "ES_ES",
  "UK_UA",
] as const;

export type MetaLeadFormLocale = (typeof META_LEAD_FORM_LOCALES)[number];

export const META_LEAD_FORM_CONTACT_FIELDS = [
  "FULL_NAME",
  "PHONE",
  "EMAIL",
  "CITY",
  "COMPANY_NAME",
] as const;

export type MetaLeadFormContactField = (typeof META_LEAD_FORM_CONTACT_FIELDS)[number];

export type MetaLeadFormIntroStyle = "LIST_STYLE" | "PARAGRAPH_STYLE";
export type MetaLeadFormThankYouButtonType = "VIEW_WEBSITE" | "CALL_BUSINESS" | "DOWNLOAD";

export type MetaLeadFormCustomQuestion = {
  id: string;
  type: "multiple_choice" | "short_answer";
  label: string;
  options: string[];
};

export type MetaLeadFormQuestionConfig = {
  label: string;
  options?: string[];
};

export type MetaLeadFormConfig = {
  locale?: MetaLeadFormLocale;
  showIntro?: boolean;
  headline?: string;
  introStyle?: MetaLeadFormIntroStyle;
  introBullets?: string[];
  introParagraph?: string;
  customQuestions?: MetaLeadFormCustomQuestion[];
  /** Legacy fallback from pre-builder rows. */
  questions?: MetaLeadFormQuestionConfig[];
  contactHeadline?: string;
  contactFields?: MetaLeadFormContactField[];
  privacyPolicyText?: string;
  thankYouTitle?: string;
  thankYouBody?: string;
  thankYouButtonType?: MetaLeadFormThankYouButtonType;
  thankYouButtonText?: string;
  thankYouWebsiteUrl?: string;
  thankYouPhone?: string;
  followUpActionUrl?: string;
};

export type NormalizedMetaLeadFormConfig = {
  locale: MetaLeadFormLocale;
  showIntro: boolean;
  headline: string;
  introStyle: MetaLeadFormIntroStyle;
  introBullets: string[];
  introParagraph: string;
  customQuestions: MetaLeadFormCustomQuestion[];
  contactHeadline: string;
  contactFields: MetaLeadFormContactField[];
  privacyPolicyText: string;
  thankYouTitle: string;
  thankYouBody: string;
  thankYouButtonType: MetaLeadFormThankYouButtonType;
  thankYouButtonText: string;
  thankYouWebsiteUrl: string;
  thankYouPhone: string;
  followUpActionUrl: string;
};

export function mapAppLocaleToMetaLeadLocale(appLocale?: string | null): MetaLeadFormLocale {
  const norm = (appLocale ?? "").trim().toLowerCase();
  if (norm === "sk") return "SK_SK";
  if (norm === "en") return "EN_US";
  if (norm === "ru") return "RU_RU";
  return "RU_RU";
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizePhoneForMeta(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  if (!digits) return "";
  return trimmed.startsWith("+") ? `+${digits}` : `+${digits}`;
}

function isValidPhoneForMeta(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^\+?[0-9][0-9\s\-()]{5,20}$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 15;
}

export function normalizeLeadFormConfig(
  raw?: MetaLeadFormConfig | null,
  defaults?: {
    locale?: MetaLeadFormLocale;
    fallbackHeadline?: string;
    fallbackWebsiteUrl?: string;
  },
): NormalizedMetaLeadFormConfig {
  const cfg = raw ?? {};
  const validLocales = new Set<string>(META_LEAD_FORM_LOCALES);
  const locale: MetaLeadFormLocale =
    cfg.locale && validLocales.has(cfg.locale)
      ? cfg.locale
      : (defaults?.locale && validLocales.has(defaults.locale) ? defaults.locale : "RU_RU");

  const showIntro = cfg.showIntro !== false;
  const headline = (cfg.headline ?? defaults?.fallbackHeadline ?? "").trim().slice(0, 60);
  const introStyle: MetaLeadFormIntroStyle =
    cfg.introStyle === "PARAGRAPH_STYLE" ? "PARAGRAPH_STYLE" : "LIST_STYLE";
  const introBullets = Array.isArray(cfg.introBullets)
    ? cfg.introBullets
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
        .slice(0, 5)
    : [];
  const introParagraph = typeof cfg.introParagraph === "string" ? cfg.introParagraph.trim() : "";

  let customQuestions: MetaLeadFormCustomQuestion[] = [];
  if (Array.isArray(cfg.customQuestions)) {
    customQuestions = cfg.customQuestions.slice(0, 15).map((q, idx) => {
      const qType: "multiple_choice" | "short_answer" =
        q?.type === "multiple_choice" ? "multiple_choice" : "short_answer";
      const cleanOpts =
        qType === "multiple_choice" && Array.isArray(q.options)
          ? q.options
              .map((opt) => (typeof opt === "string" ? opt.trim() : ""))
              .filter(Boolean)
              .slice(0, 10)
          : [];
      return {
        id: typeof q?.id === "string" && q.id.trim() ? q.id.trim() : `q_${idx + 1}`,
        type: qType,
        label: typeof q?.label === "string" ? q.label.trim().slice(0, 200) : "",
        options: cleanOpts,
      };
    });
  } else if (Array.isArray(cfg.questions)) {
    customQuestions = cfg.questions.slice(0, 15).map((q, idx) => {
      const cleanOpts = Array.isArray(q?.options)
        ? q.options
            .map((opt) => (typeof opt === "string" ? opt.trim() : ""))
            .filter(Boolean)
            .slice(0, 10)
        : [];
      return {
        id: `q_${idx + 1}`,
        type: cleanOpts.length >= 2 ? "multiple_choice" : "short_answer",
        label: typeof q?.label === "string" ? q.label.trim().slice(0, 200) : "",
        options: cleanOpts.length >= 2 ? cleanOpts : [],
      };
    });
  }

  const validContactSet = new Set<string>(META_LEAD_FORM_CONTACT_FIELDS);
  let contactFields: MetaLeadFormContactField[];
  if (Array.isArray(cfg.contactFields)) {
    const seen = new Set<MetaLeadFormContactField>();
    contactFields = [];
    for (const item of cfg.contactFields) {
      if (typeof item === "string" && validContactSet.has(item)) {
        const typed = item as MetaLeadFormContactField;
        if (!seen.has(typed)) {
          seen.add(typed);
          contactFields.push(typed);
        }
      }
    }
  } else {
    contactFields = ["FULL_NAME", "PHONE", "EMAIL"];
  }

  const contactHeadline = (cfg.contactHeadline ?? "").trim().slice(0, 60);
  const privacyPolicyText = (cfg.privacyPolicyText ?? "").trim().slice(0, 60) || "Privacy Policy";

  const thankYouButtonType: MetaLeadFormThankYouButtonType =
    cfg.thankYouButtonType === "CALL_BUSINESS" || cfg.thankYouButtonType === "DOWNLOAD"
      ? cfg.thankYouButtonType
      : "VIEW_WEBSITE";
  const thankYouTitle = (cfg.thankYouTitle ?? "").trim().slice(0, 60);
  const thankYouBody = (cfg.thankYouBody ?? "").trim().slice(0, 300);
  const thankYouButtonText = (cfg.thankYouButtonText ?? "").trim().slice(0, 60);
  const followUpActionUrl = (cfg.followUpActionUrl ?? "").trim();
  const thankYouWebsiteUrl =
    (cfg.thankYouWebsiteUrl ?? "").trim() ||
    followUpActionUrl ||
    (defaults?.fallbackWebsiteUrl ?? "").trim();
  const thankYouPhone = (cfg.thankYouPhone ?? "").trim();

  return {
    locale,
    showIntro,
    headline,
    introStyle,
    introBullets,
    introParagraph,
    customQuestions,
    contactHeadline,
    contactFields,
    privacyPolicyText,
    thankYouTitle,
    thankYouBody,
    thankYouButtonType,
    thankYouButtonText,
    thankYouWebsiteUrl,
    thankYouPhone,
    followUpActionUrl: followUpActionUrl || thankYouWebsiteUrl,
  };
}

export function validateLeadFormConfig(input: {
  leadFormConfig?: MetaLeadFormConfig | null;
  privacyPolicyUrl?: string | null;
}): string | null {
  const privacyUrl = (input.privacyPolicyUrl ?? "").trim();
  if (!isValidHttpUrl(privacyUrl)) {
    return "Укажите корректную ссылку на политику конфиденциальности (https://...).";
  }

  const cfg = normalizeLeadFormConfig(input.leadFormConfig);
  if (cfg.contactFields.length < 1) {
    return "Выберите хотя бы одно контактное поле в лид-форме.";
  }

  for (const q of cfg.customQuestions) {
    if (!q.label.trim()) {
      return "Заполните текст всех добавленных вопросов лид-формы.";
    }
    if (q.type === "multiple_choice" && q.options.filter((o) => o.trim()).length < 2) {
      return "Для вопроса с вариантами ответа укажите минимум 2 варианта.";
    }
  }

  if (cfg.thankYouButtonType === "CALL_BUSINESS") {
    if (!isValidPhoneForMeta(cfg.thankYouPhone)) {
      return "Укажите корректный номер телефона для кнопки звонка (например, +421900123456).";
    }
  } else if (cfg.thankYouWebsiteUrl && !isValidHttpUrl(cfg.thankYouWebsiteUrl)) {
    return "Укажите корректную ссылку для кнопки на экране «Спасибо» (https://...).";
  }

  return null;
}

function leadFormFingerprint(cfg: NormalizedMetaLeadFormConfig): string {
  return JSON.stringify({
    locale: cfg.locale,
    showIntro: cfg.showIntro,
    headline: cfg.headline,
    introStyle: cfg.introStyle,
    introBullets: cfg.introBullets.map((b) => b.trim()).filter(Boolean),
    introParagraph: cfg.introParagraph,
    customQuestions: cfg.customQuestions.map((q) => ({
      type: q.type,
      label: q.label.trim(),
      options: q.type === "multiple_choice" ? q.options.map((o) => o.trim()).filter(Boolean) : [],
    })),
    contactHeadline: cfg.contactHeadline,
    contactFields: cfg.contactFields,
    privacyPolicyText: cfg.privacyPolicyText,
    thankYouTitle: cfg.thankYouTitle,
    thankYouBody: cfg.thankYouBody,
    thankYouButtonType: cfg.thankYouButtonType,
    thankYouButtonText: cfg.thankYouButtonText,
    thankYouWebsiteUrl: cfg.thankYouWebsiteUrl,
    thankYouPhone: cfg.thankYouPhone,
  });
}

export type MetaAdCopyConfig = {
  primaryText: string;
  headline: string;
  description?: string;
  primaryTexts?: string[];
  headlines?: string[];
  descriptions?: string[];
  ctaType: string;
};

export type NormalizedMetaAdCopyConfig = {
  primaryText: string;
  headline: string;
  description: string;
  primaryTexts: string[];
  headlines: string[];
  descriptions: string[];
  ctaType: string;
};

function cleanVariantList(raw: unknown, fallback?: unknown): string[] {
  const source = Array.isArray(raw)
    ? raw
    : typeof fallback === "string" && fallback.trim()
      ? [fallback]
      : [];
  const out: string[] = [];
  for (const item of source) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    out.push(trimmed);
    if (out.length >= 5) break;
  }
  return out;
}

export function normalizeAdCopyConfig(
  raw?: Partial<MetaAdCopyConfig> | null,
): NormalizedMetaAdCopyConfig {
  const primaryTexts = cleanVariantList(raw?.primaryTexts, raw?.primaryText);
  const headlines = cleanVariantList(raw?.headlines, raw?.headline);
  const descriptions = cleanVariantList(raw?.descriptions, raw?.description);
  const ctaType = (raw?.ctaType ?? "LEARN_MORE").trim() || "LEARN_MORE";

  return {
    primaryTexts,
    headlines,
    descriptions,
    ctaType,
    primaryText: primaryTexts[0] ?? "",
    headline: headlines[0] ?? "",
    description: descriptions[0] ?? "",
  };
}

export function validateAdCopyConfig(
  raw?: Partial<MetaAdCopyConfig> | null,
): string | null {
  const rawPrimaryCount = Array.isArray(raw?.primaryTexts)
    ? raw.primaryTexts.filter((s) => typeof s === "string" && s.trim()).length
    : raw?.primaryText?.trim()
      ? 1
      : 0;
  const rawHeadlineCount = Array.isArray(raw?.headlines)
    ? raw.headlines.filter((s) => typeof s === "string" && s.trim()).length
    : raw?.headline?.trim()
      ? 1
      : 0;
  const rawDescCount = Array.isArray(raw?.descriptions)
    ? raw.descriptions.filter((s) => typeof s === "string" && s.trim()).length
    : raw?.description?.trim()
      ? 1
      : 0;

  if (rawPrimaryCount < 1) {
    return "Добавьте хотя бы один основной текст объявления.";
  }
  if (rawHeadlineCount < 1) {
    return "Добавьте хотя бы один заголовок объявления.";
  }
  if (rawPrimaryCount > 5 || rawHeadlineCount > 5 || rawDescCount > 5) {
    return "Можно добавить максимум 5 вариантов каждого текста.";
  }
  return null;
}

export function isMultiTextAdCopy(copy: NormalizedMetaAdCopyConfig): boolean {
  return (
    copy.primaryTexts.length > 1 ||
    copy.headlines.length > 1 ||
    copy.descriptions.length > 1
  );
}

/**
 * Builds the Meta Graph API v21.0 AdCreative payload.
 * Uses standard object_story_spec.link_data for single-variant copy,
 * and asset_feed_spec (optimization_type: DEGREES_OF_FREEDOM) for multi-text variants.
 */
export function buildMetaAdCreativePayload(params: {
  name: string;
  pageId: string;
  instagramUserId?: string | null;
  imageHash: string;
  adCopy: Partial<MetaAdCopyConfig>;
  destinationType: "lead_form" | "website";
  leadFormId?: string | null;
  destinationUrl?: string | null;
  leadFormFallbackUrl?: string | null;
  includeInstagram?: boolean;
  forceLinkData?: boolean;
}): Record<string, unknown> {
  const copy = normalizeAdCopyConfig(params.adCopy);
  const withIg = params.includeInstagram !== false && Boolean(params.instagramUserId?.trim());
  const objectStorySpecBase: Record<string, unknown> = {
    page_id: params.pageId,
    ...(withIg ? { instagram_user_id: params.instagramUserId!.trim() } : {}),
  };

  const useAssetFeed = isMultiTextAdCopy(copy) && !params.forceLinkData;

  if (!useAssetFeed) {
    const linkData: Record<string, unknown> = {
      image_hash: params.imageHash,
      message: copy.primaryText,
      name: copy.headline,
      ...(copy.description ? { description: copy.description } : {}),
    };

    if (params.destinationType === "lead_form") {
      linkData.link = params.leadFormFallbackUrl?.trim() || "https://fb.me/";
      linkData.call_to_action = {
        type: copy.ctaType,
        value: { lead_gen_form_id: params.leadFormId },
      };
    } else {
      const url = (params.destinationUrl ?? "").trim();
      linkData.link = url;
      linkData.call_to_action = {
        type: copy.ctaType,
        value: { link: url },
      };
    }

    return {
      name: params.name.trim().slice(0, 120),
      object_story_spec: {
        ...objectStorySpecBase,
        link_data: linkData,
      },
    };
  }

  const assetFeedSpec: Record<string, unknown> = {
    ad_formats: ["SINGLE_IMAGE"],
    optimization_type: "DEGREES_OF_FREEDOM",
    images: [{ hash: params.imageHash }],
    bodies: copy.primaryTexts.map((text) => ({ text })),
    titles: copy.headlines.map((text) => ({ text })),
    ...(copy.descriptions.length > 0
      ? { descriptions: copy.descriptions.map((text) => ({ text })) }
      : {}),
    call_to_action_types: [copy.ctaType],
  };

  if (params.destinationType === "lead_form") {
    const fallbackUrl = params.leadFormFallbackUrl?.trim() || "https://fb.me/";
    assetFeedSpec.call_to_actions = [
      {
        type: copy.ctaType,
        value: { lead_gen_form_id: params.leadFormId },
      },
    ];
    assetFeedSpec.link_urls = [{ website_url: fallbackUrl }];
  } else {
    const url = (params.destinationUrl ?? "").trim();
    assetFeedSpec.link_urls = [{ website_url: url }];
  }

  return {
    name: params.name.trim().slice(0, 120),
    object_story_spec: objectStorySpecBase,
    asset_feed_spec: assetFeedSpec,
  };
}

function adCopyFingerprint(copy: NormalizedMetaAdCopyConfig): string {
  return JSON.stringify({
    primaryTexts: copy.primaryTexts,
    headlines: copy.headlines,
    descriptions: copy.descriptions,
    ctaType: copy.ctaType,
  });
}

export type MetaTargetingConfig = {
  locations: MetaGeoLocation[];
  ageMin?: number;
  ageMax?: number;
  gender?: "all" | "male" | "female";
  specialAdCategory?: MetaSpecialAdCategory;
  dsaBeneficiary?: string;
  dsaPayor?: string;
};

export type MetaCampaignMetrics = {
  spend: number;
  leads: number;
  cpl: number | null;
  impressions: number;
  clicks: number;
  syncedAt: string | null;
};

export type MetaAdCampaignRecord = {
  id: string;
  adProjectId: string | null;
  name: string;
  destinationType: MetaAdDestinationType;
  destinationUrl: string | null;
  pixelId: string | null;
  privacyPolicyUrl: string | null;
  leadFormConfig: MetaLeadFormConfig;
  adCopyConfig: MetaAdCopyConfig;
  targetingConfig: MetaTargetingConfig;
  dailyBudgetMinor: number;
  currency: string;
  creativeIds: string[];
  status: MetaAdCampaignStatus;
  lastError: string | null;
  metaCampaignId: string | null;
  metaAdsetId: string | null;
  metaFormId: string | null;
  metaImageHashes: Record<string, string>;
  metaAdIds: string[];
  metaEffectiveStatus: string | null;
  metricsCache: MetaCampaignMetrics;
  createdAt: string;
  updatedAt: string;
};

export const EU_COUNTRY_CODES = new Set<string>([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR",
  "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK",
  "SI", "ES", "SE",
]);

export const ZERO_DECIMAL_CURRENCIES = new Set<string>([
  "BIF", "CLP", "DJF", "GNF", "HUF", "ISK", "JPY", "KMF", "KRW", "PYG",
  "RWF", "TWD", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]);

export function isEuLocation(locations: readonly MetaGeoLocation[]): boolean {
  for (const loc of locations) {
    const code = (loc.type === "country" ? loc.key : loc.country_code ?? "")
      .trim()
      .toUpperCase();
    if (code && EU_COUNTRY_CODES.has(code)) return true;
  }
  return false;
}

export function isZeroDecimalCurrency(currency: string | null | undefined): boolean {
  const code = (currency ?? "").trim().toUpperCase();
  return ZERO_DECIMAL_CURRENCIES.has(code);
}

export function toMinorCurrencyUnits(amountMajor: number, currency: string): number {
  const safe = Number.isFinite(amountMajor) && amountMajor > 0 ? amountMajor : 0;
  return isZeroDecimalCurrency(currency) ? Math.round(safe) : Math.round(safe * 100);
}

export function fromMinorCurrencyUnits(amountMinor: number, currency: string): number {
  const safe = Number.isFinite(amountMinor) ? amountMinor : 0;
  return isZeroDecimalCurrency(currency) ? Math.round(safe) : Math.round(safe) / 100;
}

export function formatMinorCurrency(
  amountMinor: number,
  currency: string,
  locale = "en-US",
): string {
  const code = (currency || "EUR").trim().toUpperCase();
  const value = fromMinorCurrencyUnits(amountMinor, code);
  const zero = isZeroDecimalCurrency(code);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: zero ? 0 : value % 1 === 0 ? 0 : 2,
      maximumFractionDigits: zero ? 0 : 2,
    }).format(value);
  } catch {
    return `${zero ? Math.round(value) : value.toFixed(2)} ${code}`;
  }
}

export function buildUtmDestinationUrl(baseUrl: string, campaignName: string): string {
  const trimmed = baseUrl.trim();
  const slug = campaignName
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\p{L}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "strike-meta";

  try {
    const parsed = new URL(trimmed);
    parsed.searchParams.set("utm_source", "meta");
    parsed.searchParams.set("utm_medium", "paid");
    parsed.searchParams.set("utm_campaign", slug);
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function buildLeadgenFormPayload(input: {
  name: string;
  privacyPolicyUrl: string;
  followUpActionUrl?: string | null;
  leadFormConfig?: MetaLeadFormConfig | null;
}): Record<string, unknown> {
  const privacyUrl = input.privacyPolicyUrl.trim();
  const cfg = normalizeLeadFormConfig(input.leadFormConfig);
  const validationError = validateLeadFormConfig({
    leadFormConfig: cfg,
    privacyPolicyUrl: privacyUrl,
  });
  if (validationError) {
    throw new Error(validationError);
  }

  const candidateUrls = [
    cfg.thankYouWebsiteUrl,
    input.followUpActionUrl ?? "",
    cfg.followUpActionUrl,
    privacyUrl,
  ];
  const followUpUrl = candidateUrls.find((u) => u && isValidHttpUrl(u))?.trim() ?? privacyUrl;

  // Meta Graph API v21.0 requires PHONE (NOT PHONE_NUMBER) for leadgen_forms questions.
  const questions: Array<Record<string, unknown>> = cfg.contactFields.map((field) => ({
    type: field,
  }));

  cfg.customQuestions.slice(0, 15).forEach((q, idx) => {
    const label = q.label.trim().slice(0, 200);
    if (!label) return;
    if (q.type === "multiple_choice") {
      const validOptions = q.options.map((opt) => opt.trim()).filter(Boolean).slice(0, 10);
      questions.push({
        type: "CUSTOM",
        key: `q_${idx + 1}`,
        label,
        options: validOptions.map((value, optIdx) => ({
          value: value.slice(0, 100),
          key: `opt_${idx + 1}_${optIdx + 1}`,
        })),
      });
    } else {
      questions.push({
        type: "CUSTOM",
        key: `q_${idx + 1}`,
        label,
      });
    }
  });

  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 120) || "STRIKE Lead Form",
    locale: cfg.locale,
    questions,
    privacy_policy: {
      url: privacyUrl,
      link_text: cfg.privacyPolicyText.slice(0, 60) || "Privacy Policy",
    },
    follow_up_action_url: followUpUrl,
  };

  if (cfg.contactHeadline) {
    payload.question_page_custom_headline = cfg.contactHeadline.slice(0, 60);
  }

  if (cfg.showIntro && cfg.headline) {
    const introContent =
      cfg.introStyle === "PARAGRAPH_STYLE"
        ? cfg.introParagraph
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
        : cfg.introBullets.map((b) => b.trim()).filter(Boolean).slice(0, 5);

    if (introContent.length > 0) {
      payload.context_card = {
        title: cfg.headline.slice(0, 60),
        style: cfg.introStyle,
        content: introContent,
      };
    }
  }

  const defaultButtonText =
    cfg.thankYouButtonType === "CALL_BUSINESS"
      ? "Call us"
      : cfg.thankYouButtonType === "DOWNLOAD"
        ? "Download"
        : "Visit website";

  const thankYouPage: Record<string, unknown> = {
    title: (cfg.thankYouTitle || "Thank you!").slice(0, 60),
    body: (cfg.thankYouBody || "We will contact you shortly.").slice(0, 300),
    button_type: cfg.thankYouButtonType,
    button_text: (cfg.thankYouButtonText || defaultButtonText).slice(0, 60),
  };

  if (cfg.thankYouButtonType === "CALL_BUSINESS") {
    thankYouPage.business_phone_number = normalizePhoneForMeta(cfg.thankYouPhone);
  } else {
    thankYouPage.website_url = followUpUrl;
  }

  payload.thank_you_page = thankYouPage;

  return payload;
}

export function buildMetaTargetingSpec(
  targetingConfig: MetaTargetingConfig,
): Record<string, unknown> {
  const category = targetingConfig.specialAdCategory ?? "NONE";
  const hasSpecialCategory = category === "HOUSING" || category === "CREDIT" || category === "EMPLOYMENT";

  const countries: string[] = [];
  const regions: Array<{ key: string }> = [];
  const cities: Array<{ key: string; radius: number; distance_unit: "kilometer" }> = [];

  for (const loc of targetingConfig.locations ?? []) {
    const key = loc.key?.trim();
    if (!key) continue;
    if (loc.type === "country") {
      countries.push(key.toUpperCase());
    } else if (loc.type === "region") {
      regions.push({ key });
    } else if (loc.type === "city") {
      const requestedRadius = typeof loc.radius === "number" && Number.isFinite(loc.radius) ? loc.radius : 25;
      const radius = hasSpecialCategory
        ? Math.max(25, Math.min(80, Math.round(requestedRadius)))
        : Math.max(17, Math.min(80, Math.round(requestedRadius)));
      cities.push({ key, radius, distance_unit: "kilometer" });
    }
  }

  const geoLocations: Record<string, unknown> = {};
  if (countries.length > 0) geoLocations.countries = [...new Set(countries)];
  if (regions.length > 0) geoLocations.regions = regions;
  if (cities.length > 0) geoLocations.cities = cities;
  if (Object.keys(geoLocations).length === 0) {
    geoLocations.countries = ["SK"];
  }

  if (hasSpecialCategory) {
    return {
      geo_locations: geoLocations,
      age_min: 18,
      age_max: 65,
      targeting_automation: { advantage_audience: 0 },
    };
  }

  const rawMin = typeof targetingConfig.ageMin === "number" && Number.isFinite(targetingConfig.ageMin)
    ? targetingConfig.ageMin
    : 18;
  const rawMax = typeof targetingConfig.ageMax === "number" && Number.isFinite(targetingConfig.ageMax)
    ? targetingConfig.ageMax
    : 65;
  const ageMin = Math.max(18, Math.min(65, Math.round(rawMin)));
  const ageMax = Math.max(ageMin, Math.min(65, Math.round(rawMax)));
  const gender = targetingConfig.gender ?? "all";
  const isBroad = ageMin <= 25 && ageMax >= 65 && gender === "all";

  if (isBroad) {
    return {
      geo_locations: geoLocations,
      age_min: ageMin,
      age_max: 65,
      targeting_automation: { advantage_audience: 1 },
    };
  }

  const spec: Record<string, unknown> = {
    geo_locations: geoLocations,
    age_min: ageMin,
    age_max: ageMax,
    targeting_automation: { advantage_audience: 0 },
  };

  if (gender === "male") {
    spec.genders = [1];
  } else if (gender === "female") {
    spec.genders = [2];
  }

  return spec;
}

const LEAD_ACTION_PRIORITY = [
  "lead",
  "onsite_conversion.lead_grouped",
  "offsite_conversion.fb_pixel_lead",
] as const;

export function parseCampaignInsights(
  rawInsights: unknown,
  nowIso: string | null = new Date().toISOString(),
): MetaCampaignMetrics {
  const obj = rawInsights && typeof rawInsights === "object"
    ? (rawInsights as Record<string, unknown>)
    : null;
  const row = obj && Array.isArray(obj.data)
    ? (obj.data[0] as Record<string, unknown> | undefined)
    : obj ?? undefined;

  if (!row) {
    return { spend: 0, leads: 0, cpl: null, impressions: 0, clicks: 0, syncedAt: nowIso };
  }

  const toNum = (v: unknown): number => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const spend = Math.round(toNum(row.spend) * 100) / 100;
  const impressions = Math.round(toNum(row.impressions));
  const clicks = Math.round(toNum(row.clicks));

  let leads = 0;
  if (Array.isArray(row.actions)) {
    const actionMap = new Map<string, number>();
    for (const entry of row.actions) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as { action_type?: unknown; value?: unknown };
      if (typeof rec.action_type === "string") {
        actionMap.set(rec.action_type, Math.round(toNum(rec.value)));
      }
    }
    for (const key of LEAD_ACTION_PRIORITY) {
      const val = actionMap.get(key);
      if (typeof val === "number" && val > 0) {
        leads = val;
        break;
      }
    }
  }

  const cpl = leads > 0 ? Math.round((spend / leads) * 100) / 100 : null;
  return { spend, leads, cpl, impressions, clicks, syncedAt: nowIso };
}

export function isMissingMetaAdCampaignsTableError(
  error: { code?: string | null; message?: string | null } | string | null | undefined,
): boolean {
  if (!error) return false;
  const code = typeof error === "object" ? (error.code ?? "") : "";
  const message = typeof error === "object" ? (error.message ?? "") : error;
  if (code === "42P01" || code === "PGRST205") return true;
  return /\bmeta_ad_campaigns\b/i.test(message) && /(does not exist|schema cache|could not find|42P01)/i.test(message);
}

export function buildMetaAdsManagerUrl(
  adAccountId: string | null | undefined,
  metaCampaignId?: string | null,
): string {
  const id = normalizeAdAccountId(adAccountId);
  if (!id) return "https://adsmanager.facebook.com/adsmanager/manage/campaigns";
  const base = `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${id}`;
  return metaCampaignId ? `${base}&selected_campaign_ids=${encodeURIComponent(metaCampaignId)}` : base;
}

export function mapMetaAdCampaignRow(row: Record<string, unknown>): MetaAdCampaignRecord {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const rawMetrics = row.metrics_cache && typeof row.metrics_cache === "object"
    ? (row.metrics_cache as Record<string, unknown>)
    : {};
  const toNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

  const destinationRaw = str(row.destination_type);
  const destinationType: MetaAdDestinationType = destinationRaw === "website" ? "website" : "lead_form";

  const statusRaw = str(row.status);
  const status: MetaAdCampaignStatus =
    statusRaw === "publishing" || statusRaw === "paused_ready" || statusRaw === "active" || statusRaw === "error"
      ? statusRaw
      : "draft";

  const rawHashes = row.meta_image_hashes && typeof row.meta_image_hashes === "object"
    ? (row.meta_image_hashes as Record<string, unknown>)
    : {};
  const metaImageHashes: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHashes)) {
    if (typeof v === "string" && v.trim()) metaImageHashes[k] = v.trim();
  }

  return {
    id: String(row.id ?? ""),
    adProjectId: str(row.ad_project_id),
    name: str(row.name) ?? "Meta Ads Campaign",
    destinationType,
    destinationUrl: str(row.destination_url),
    pixelId: str(row.pixel_id),
    privacyPolicyUrl: str(row.privacy_policy_url),
    leadFormConfig:
      row.lead_form_config && typeof row.lead_form_config === "object"
        ? (row.lead_form_config as MetaLeadFormConfig)
        : {},
    adCopyConfig: normalizeAdCopyConfig(
      row.ad_copy_config && typeof row.ad_copy_config === "object"
        ? (row.ad_copy_config as Partial<MetaAdCopyConfig>)
        : undefined,
    ),
    targetingConfig:
      row.targeting_config && typeof row.targeting_config === "object"
        ? (row.targeting_config as MetaTargetingConfig)
        : { locations: [] },
    dailyBudgetMinor: typeof row.daily_budget_minor === "number" ? row.daily_budget_minor : 0,
    currency: str(row.currency) ?? "EUR",
    creativeIds: Array.isArray(row.creative_ids)
      ? row.creative_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [],
    status,
    lastError: str(row.last_error),
    metaCampaignId: str(row.meta_campaign_id),
    metaAdsetId: str(row.meta_adset_id),
    metaFormId: str(row.meta_form_id),
    metaImageHashes,
    metaAdIds: Array.isArray(row.meta_ad_ids)
      ? row.meta_ad_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [],
    metaEffectiveStatus: str(row.meta_effective_status),
    metricsCache: {
      spend: toNum(rawMetrics.spend),
      leads: Math.round(toNum(rawMetrics.leads)),
      cpl: typeof rawMetrics.cpl === "number" && Number.isFinite(rawMetrics.cpl) ? rawMetrics.cpl : null,
      impressions: Math.round(toNum(rawMetrics.impressions)),
      clicks: Math.round(toNum(rawMetrics.clicks)),
      syncedAt: str(rawMetrics.syncedAt ?? rawMetrics.synced_at),
    },
    createdAt: str(row.created_at) ?? new Date().toISOString(),
    updatedAt: str(row.updated_at) ?? new Date().toISOString(),
  };
}

export type PublishedCampaignEditInput = {
  name?: string;
  dailyBudgetMajor?: number;
  destinationUrl?: string | null;
  adCopyConfig?: Partial<MetaAdCopyConfig>;
  targetingConfig?: MetaTargetingConfig;
  creativeIds?: string[];
  leadFormConfig?: MetaLeadFormConfig;
  privacyPolicyUrl?: string | null;
};

export type PreparedPublishedCampaignUpdate = {
  name: string;
  dailyBudgetMinor: number;
  destinationUrl: string | null;
  adCopyConfig: MetaAdCopyConfig;
  targetingConfig: MetaTargetingConfig;
  targetingSpec: Record<string, unknown>;
  creativeIds: string[];
  leadFormConfig: NormalizedMetaLeadFormConfig | MetaLeadFormConfig;
  privacyPolicyUrl: string | null;
  isEu: boolean;
  dsaBeneficiary: string;
  dsaPayor: string;
  nameChanged: boolean;
  budgetChanged: boolean;
  targetingChanged: boolean;
  leadFormChanged: boolean;
  adSetNeedsUpdate: boolean;
  creativesNeedUpdate: boolean;
};

/**
 * Validates and builds the update plan for an already-published Meta Ads campaign.
 * Strictly preserves specialAdCategory and destinationType (immutable in Meta after creation).
 */
export function preparePublishedCampaignUpdate(params: {
  existing: Pick<
    MetaAdCampaignRecord,
    | "name"
    | "currency"
    | "dailyBudgetMinor"
    | "destinationType"
    | "destinationUrl"
    | "adCopyConfig"
    | "targetingConfig"
    | "creativeIds"
  > & {
    leadFormConfig?: MetaLeadFormConfig;
    privacyPolicyUrl?: string | null;
  };
  input: PublishedCampaignEditInput;
  fallbackDsa?: { beneficiary?: string | null; payor?: string | null };
}): PreparedPublishedCampaignUpdate {
  const { existing, input, fallbackDsa } = params;

  const rawName = input.name !== undefined ? input.name : existing.name;
  const name = rawName.trim().slice(0, 120);
  if (!name) {
    throw new Error("Укажите название кампании.");
  }

  let dailyBudgetMinor = existing.dailyBudgetMinor;
  if (input.dailyBudgetMajor !== undefined) {
    if (!Number.isFinite(input.dailyBudgetMajor) || input.dailyBudgetMajor <= 0) {
      throw new Error("Укажите дневной бюджет больше нуля.");
    }
    dailyBudgetMinor = toMinorCurrencyUnits(input.dailyBudgetMajor, existing.currency);
  }

  const preservedCategory: MetaSpecialAdCategory =
    existing.targetingConfig.specialAdCategory ?? "NONE";
  const baseTargeting = input.targetingConfig ?? existing.targetingConfig;
  const locations = Array.isArray(baseTargeting.locations) ? baseTargeting.locations : [];
  if (locations.length === 0) {
    throw new Error("Добавьте хотя бы одну локацию показа.");
  }

  const isEu = isEuLocation(locations);
  const dsaBeneficiary =
    baseTargeting.dsaBeneficiary?.trim() ||
    existing.targetingConfig.dsaBeneficiary?.trim() ||
    fallbackDsa?.beneficiary?.trim() ||
    "";
  const dsaPayor =
    baseTargeting.dsaPayor?.trim() ||
    existing.targetingConfig.dsaPayor?.trim() ||
    fallbackDsa?.payor?.trim() ||
    dsaBeneficiary;

  if (isEu && (!dsaBeneficiary || !dsaPayor)) {
    throw new Error("Для показа рекламы в странах ЕС укажите название компании (EU DSA).");
  }

  const targetingConfig: MetaTargetingConfig = {
    ...baseTargeting,
    locations,
    specialAdCategory: preservedCategory,
    ...(isEu
      ? { dsaBeneficiary, dsaPayor }
      : { dsaBeneficiary: undefined, dsaPayor: undefined }),
  };
  const targetingSpec = buildMetaTargetingSpec(targetingConfig);

  const prevCopy = normalizeAdCopyConfig(existing.adCopyConfig);
  const copyErr = input.adCopyConfig ? validateAdCopyConfig({
    primaryTexts: input.adCopyConfig.primaryTexts ?? (input.adCopyConfig.primaryText !== undefined ? [input.adCopyConfig.primaryText] : prevCopy.primaryTexts),
    headlines: input.adCopyConfig.headlines ?? (input.adCopyConfig.headline !== undefined ? [input.adCopyConfig.headline] : prevCopy.headlines),
    descriptions: input.adCopyConfig.descriptions ?? (input.adCopyConfig.description !== undefined ? (input.adCopyConfig.description ? [input.adCopyConfig.description] : []) : prevCopy.descriptions),
    ctaType: input.adCopyConfig.ctaType ?? prevCopy.ctaType,
  }) : null;
  if (copyErr) {
    throw new Error(copyErr);
  }
  const mergedCopy: NormalizedMetaAdCopyConfig = normalizeAdCopyConfig(
    input.adCopyConfig
      ? {
          primaryTexts:
            input.adCopyConfig.primaryTexts ??
            (input.adCopyConfig.primaryText !== undefined
              ? [input.adCopyConfig.primaryText]
              : prevCopy.primaryTexts),
          headlines:
            input.adCopyConfig.headlines ??
            (input.adCopyConfig.headline !== undefined
              ? [input.adCopyConfig.headline]
              : prevCopy.headlines),
          descriptions:
            input.adCopyConfig.descriptions ??
            (input.adCopyConfig.description !== undefined
              ? input.adCopyConfig.description
                ? [input.adCopyConfig.description]
                : []
              : prevCopy.descriptions),
          ctaType: input.adCopyConfig.ctaType ?? prevCopy.ctaType,
        }
      : prevCopy,
  );
  if (mergedCopy.primaryTexts.length === 0 || mergedCopy.headlines.length === 0) {
    throw new Error("Заполните текст поста и заголовок объявления.");
  }

  let destinationUrl: string | null = null;
  if (existing.destinationType === "website") {
    const rawUrl =
      input.destinationUrl !== undefined
        ? (input.destinationUrl ?? "")
        : (existing.destinationUrl ?? "");
    const trimmedUrl = rawUrl.trim();
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Invalid protocol");
      }
    } catch {
      throw new Error("Укажите корректную ссылку на сайт (https://...).");
    }
    destinationUrl = trimmedUrl;
  }

  const creativeIds =
    input.creativeIds !== undefined
      ? [...new Set(input.creativeIds.map((id) => id.trim()).filter(Boolean))].slice(0, 5)
      : [...existing.creativeIds];
  if (creativeIds.length === 0) {
    throw new Error("Выберите хотя бы 1 креатив.");
  }

  let leadFormConfig: NormalizedMetaLeadFormConfig | MetaLeadFormConfig = existing.leadFormConfig ?? {};
  let privacyPolicyUrl: string | null = null;
  let leadFormChanged = false;

  if (existing.destinationType === "lead_form") {
    const prevPrivacy = (existing.privacyPolicyUrl ?? "").trim();
    const nextPrivacy = (
      input.privacyPolicyUrl !== undefined
        ? (input.privacyPolicyUrl ?? "")
        : prevPrivacy
    ).trim();
    privacyPolicyUrl = nextPrivacy || null;

    const prevForm = normalizeLeadFormConfig(existing.leadFormConfig);
    const nextForm =
      input.leadFormConfig !== undefined
        ? normalizeLeadFormConfig(input.leadFormConfig, { locale: prevForm.locale })
        : prevForm;
    leadFormConfig = nextForm;

    leadFormChanged =
      leadFormFingerprint(nextForm) !== leadFormFingerprint(prevForm) ||
      nextPrivacy !== prevPrivacy;

    if (
      leadFormChanged ||
      input.leadFormConfig !== undefined ||
      input.privacyPolicyUrl !== undefined
    ) {
      const formErr = validateLeadFormConfig({
        leadFormConfig: nextForm,
        privacyPolicyUrl: nextPrivacy,
      });
      if (formErr) {
        throw new Error(formErr);
      }
    }
  }

  const nameChanged = name !== existing.name;
  const budgetChanged = dailyBudgetMinor !== existing.dailyBudgetMinor;

  const prevTargetingSpec = buildMetaTargetingSpec(existing.targetingConfig);
  const prevDsaBeneficiary = existing.targetingConfig.dsaBeneficiary?.trim() || "";
  const prevDsaPayor = existing.targetingConfig.dsaPayor?.trim() || "";
  const targetingChanged =
    JSON.stringify(targetingSpec) !== JSON.stringify(prevTargetingSpec) ||
    (isEu && (dsaBeneficiary !== prevDsaBeneficiary || dsaPayor !== prevDsaPayor));

  const adSetNeedsUpdate = nameChanged || budgetChanged || targetingChanged;

  const copyChanged = adCopyFingerprint(mergedCopy) !== adCopyFingerprint(prevCopy);
  const urlChanged =
    existing.destinationType === "website" &&
    destinationUrl !== (existing.destinationUrl ?? "").trim();
  const creativesListChanged =
    creativeIds.length !== existing.creativeIds.length ||
    creativeIds.some((id, idx) => id !== existing.creativeIds[idx]);
  const creativesNeedUpdate = copyChanged || urlChanged || creativesListChanged || leadFormChanged;

  return {
    name,
    dailyBudgetMinor,
    destinationUrl,
    adCopyConfig: mergedCopy,
    targetingConfig,
    targetingSpec,
    creativeIds,
    leadFormConfig,
    privacyPolicyUrl,
    isEu,
    dsaBeneficiary,
    dsaPayor,
    nameChanged,
    budgetChanged,
    targetingChanged,
    leadFormChanged,
    adSetNeedsUpdate,
    creativesNeedUpdate,
  };
}


