import "server-only";

import { decryptSecret, encryptSecret } from "@/lib/crypto-secrets";
import {
  fetchAdAccountPixels,
  fetchMetaAdAccounts,
  fetchMetaPages,
  getMetaAdsAppConfig,
  toPublicMetaPage,
  type MetaOAuthExchangeResult,
} from "@/lib/meta/ads-client";
import {
  isMissingMetaAdsTableError,
  normalizeAdAccountId,
  toMetaAdsConnectionSummary,
  type MetaAdAccountItem,
  type MetaAdsConnectionSummary,
  type MetaPagePublicItem,
  type MetaPixelItem,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export type MetaAdsConnectionResponse = {
  migrationRequired: boolean;
  oauthConfigured: boolean;
  connection: MetaAdsConnectionSummary;
};

export type MetaAdsAssetsResponse = {
  adAccounts: MetaAdAccountItem[];
  pages: MetaPagePublicItem[];
  pixels: MetaPixelItem[];
  connection: MetaAdsConnectionSummary;
};

async function loadRawRow(userId: string): Promise<{
  row: Record<string, unknown> | null;
  migrationRequired: boolean;
}> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("meta_ads_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isMissingMetaAdsTableError(error)) {
      return { row: null, migrationRequired: true };
    }
    throw new Error(error.message);
  }

  return {
    row: data ? (data as Record<string, unknown>) : null,
    migrationRequired: false,
  };
}

export async function getMetaAdsConnection(userId: string): Promise<MetaAdsConnectionResponse> {
  const { row, migrationRequired } = await loadRawRow(userId);
  return {
    migrationRequired,
    oauthConfigured: Boolean(getMetaAdsAppConfig()),
    connection: toMetaAdsConnectionSummary(row),
  };
}

export async function saveOAuthConnectionAndAutoSelect(input: {
  userId: string;
  oauthResult: MetaOAuthExchangeResult;
}): Promise<{ migrationRequired: boolean; connection: MetaAdsConnectionSummary }> {
  const supabase = createSupabaseAdminClient();
  const existing = await loadRawRow(input.userId);
  if (existing.migrationRequired) {
    return {
      migrationRequired: true,
      connection: toMetaAdsConnectionSummary(null),
    };
  }

  const nowIso = new Date().toISOString();
  const encryptedUserToken = encryptSecret(input.oauthResult.accessToken);

  const basePayload: Record<string, unknown> = {
    user_id: input.userId,
    meta_user_id: input.oauthResult.metaUserId,
    meta_user_name: input.oauthResult.metaUserName,
    access_token_encrypted: encryptedUserToken,
    token_expires_at: input.oauthResult.tokenExpiresAt,
    granted_scopes: input.oauthResult.grantedScopes,
    assets_synced_at: nowIso,
    updated_at: nowIso,
  };

  // Best-effort auto-selection when the user has exactly 1 ad account / 1 page.
  try {
    const [accounts, pages] = await Promise.all([
      fetchMetaAdAccounts(input.oauthResult.accessToken).catch(() => []),
      fetchMetaPages(input.oauthResult.accessToken).catch(() => []),
    ]);

    const currentAccountId =
      typeof existing.row?.selected_ad_account_id === "string"
        ? normalizeAdAccountId(existing.row.selected_ad_account_id)
        : "";
    if (!currentAccountId && accounts.length === 1) {
      const acc = accounts[0]!;
      basePayload.selected_ad_account_id = acc.id;
      basePayload.selected_ad_account_name = acc.name;
      basePayload.selected_currency = acc.currency;
      basePayload.selected_timezone = acc.timezone;
      basePayload.selected_account_status = acc.accountStatus;
      basePayload.has_payment_method = acc.hasPaymentMethod;
    } else if (currentAccountId) {
      const matched = accounts.find((a) => a.id === currentAccountId);
      if (matched) {
        basePayload.selected_ad_account_name = matched.name;
        basePayload.selected_currency = matched.currency;
        basePayload.selected_timezone = matched.timezone;
        basePayload.selected_account_status = matched.accountStatus;
        basePayload.has_payment_method = matched.hasPaymentMethod;
      }
    }

    const currentPageId =
      typeof existing.row?.selected_page_id === "string" ? existing.row.selected_page_id.trim() : "";
    if (!currentPageId && pages.length === 1) {
      const page = pages[0]!;
      basePayload.selected_page_id = page.id;
      basePayload.selected_page_name = page.name;
      basePayload.selected_page_token_encrypted = page.accessToken
        ? encryptSecret(page.accessToken)
        : null;
      basePayload.leadgen_tos_accepted = page.leadgenTosAccepted;
      basePayload.selected_ig_account_id = page.igAccountId;
      basePayload.selected_ig_username = page.igUsername;
    } else if (currentPageId) {
      const matchedPage = pages.find((p) => p.id === currentPageId);
      if (matchedPage) {
        basePayload.selected_page_name = matchedPage.name;
        if (matchedPage.accessToken) {
          basePayload.selected_page_token_encrypted = encryptSecret(matchedPage.accessToken);
        }
        basePayload.leadgen_tos_accepted = matchedPage.leadgenTosAccepted;
        basePayload.selected_ig_account_id = matchedPage.igAccountId;
        basePayload.selected_ig_username = matchedPage.igUsername;
      }
    }
  } catch (err) {
    console.warn("[meta-ads] auto-select failed", redactMetaError(err, input.oauthResult.accessToken));
  }

  const { data, error } = await supabase
    .from("meta_ads_connections")
    .upsert(basePayload, { onConflict: "user_id" })
    .select("*")
    .single();

  if (error) {
    if (isMissingMetaAdsTableError(error)) {
      return {
        migrationRequired: true,
        connection: toMetaAdsConnectionSummary(null),
      };
    }
    throw new Error(error.message);
  }

  return {
    migrationRequired: false,
    connection: toMetaAdsConnectionSummary(data as Record<string, unknown>),
  };
}

export async function syncMetaAdsAssets(
  userId: string,
  pixelAccountOverride?: string | null,
): Promise<MetaAdsAssetsResponse> {
  const { row, migrationRequired } = await loadRawRow(userId);
  if (migrationRequired) {
    throw new Error("MIGRATION_REQUIRED");
  }
  const encryptedToken =
    typeof row?.access_token_encrypted === "string" ? row.access_token_encrypted.trim() : "";
  if (!row || !encryptedToken) {
    throw new Error("META_NOT_CONNECTED");
  }

  const userAccessToken = decryptSecret(encryptedToken);
  const [adAccounts, pagesInternal] = await Promise.all([
    fetchMetaAdAccounts(userAccessToken),
    fetchMetaPages(userAccessToken),
  ]);

  const overrideId = normalizeAdAccountId(pixelAccountOverride);
  const selectedAccountId =
    typeof row.selected_ad_account_id === "string"
      ? normalizeAdAccountId(row.selected_ad_account_id)
      : "";
  const pixelTargetAccountId = overrideId || selectedAccountId || adAccounts[0]?.id || "";
  const pixels = pixelTargetAccountId
    ? await fetchAdAccountPixels(userAccessToken, pixelTargetAccountId)
    : [];

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    assets_synced_at: nowIso,
    updated_at: nowIso,
  };

  if (selectedAccountId) {
    const matched = adAccounts.find((a) => a.id === selectedAccountId);
    if (matched) {
      patch.selected_ad_account_name = matched.name;
      patch.selected_currency = matched.currency;
      patch.selected_timezone = matched.timezone;
      patch.selected_account_status = matched.accountStatus;
      patch.has_payment_method = matched.hasPaymentMethod;
    }
  }

  const selectedPageId =
    typeof row.selected_page_id === "string" ? row.selected_page_id.trim() : "";
  if (selectedPageId) {
    const matchedPage = pagesInternal.find((p) => p.id === selectedPageId);
    if (matchedPage) {
      patch.selected_page_name = matchedPage.name;
      patch.leadgen_tos_accepted = matchedPage.leadgenTosAccepted;
      patch.selected_ig_account_id = matchedPage.igAccountId;
      patch.selected_ig_username = matchedPage.igUsername;
      if (matchedPage.accessToken) {
        patch.selected_page_token_encrypted = encryptSecret(matchedPage.accessToken);
      }
    }
  }

  const supabase = createSupabaseAdminClient();
  const { data: updatedRow } = await supabase
    .from("meta_ads_connections")
    .update(patch)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();

  return {
    adAccounts,
    pages: pagesInternal.map(toPublicMetaPage),
    pixels,
    connection: toMetaAdsConnectionSummary((updatedRow ?? row) as Record<string, unknown>),
  };
}

export async function updateMetaAdsSelection(
  userId: string,
  input: {
    selectedAdAccountId?: string | null;
    selectedPageId?: string | null;
    selectedPixelId?: string | null;
    defaultDsaBeneficiary?: string | null;
    defaultDsaPayor?: string | null;
  },
): Promise<MetaAdsConnectionSummary> {
  const { row, migrationRequired } = await loadRawRow(userId);
  if (migrationRequired) throw new Error("MIGRATION_REQUIRED");

  const encryptedToken =
    typeof row?.access_token_encrypted === "string" ? row.access_token_encrypted.trim() : "";
  if (!row || !encryptedToken) {
    throw new Error("META_NOT_CONNECTED");
  }

  const userAccessToken = decryptSecret(encryptedToken);
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    updated_at: nowIso,
    assets_synced_at: nowIso,
  };

  if (input.selectedAdAccountId !== undefined) {
    const cleanId = normalizeAdAccountId(input.selectedAdAccountId);
    if (!cleanId) {
      patch.selected_ad_account_id = null;
      patch.selected_ad_account_name = null;
      patch.selected_account_status = null;
      patch.has_payment_method = false;
    } else {
      const accounts = await fetchMetaAdAccounts(userAccessToken);
      const matched = accounts.find((a) => a.id === cleanId);
      if (!matched) {
        throw new Error("AD_ACCOUNT_NOT_FOUND");
      }
      patch.selected_ad_account_id = matched.id;
      patch.selected_ad_account_name = matched.name;
      patch.selected_currency = matched.currency;
      patch.selected_timezone = matched.timezone;
      patch.selected_account_status = matched.accountStatus;
      patch.has_payment_method = matched.hasPaymentMethod;
    }
  }

  if (input.selectedPageId !== undefined) {
    const cleanPageId = (input.selectedPageId ?? "").trim();
    if (!cleanPageId) {
      patch.selected_page_id = null;
      patch.selected_page_name = null;
      patch.selected_page_token_encrypted = null;
      patch.leadgen_tos_accepted = false;
      patch.selected_ig_account_id = null;
      patch.selected_ig_username = null;
    } else {
      const pages = await fetchMetaPages(userAccessToken);
      const matchedPage = pages.find((p) => p.id === cleanPageId);
      if (!matchedPage) {
        throw new Error("PAGE_NOT_FOUND");
      }
      patch.selected_page_id = matchedPage.id;
      patch.selected_page_name = matchedPage.name;
      patch.selected_page_token_encrypted = matchedPage.accessToken
        ? encryptSecret(matchedPage.accessToken)
        : null;
      patch.leadgen_tos_accepted = matchedPage.leadgenTosAccepted;
      patch.selected_ig_account_id = matchedPage.igAccountId;
      patch.selected_ig_username = matchedPage.igUsername;
    }
  }

  if (input.selectedPixelId !== undefined) {
    const cleanPixel = (input.selectedPixelId ?? "").replace(/\D/g, "").slice(0, 32);
    patch.selected_pixel_id = cleanPixel || null;
  }

  if (input.defaultDsaBeneficiary !== undefined) {
    const cleanBeneficiary = (input.defaultDsaBeneficiary ?? "").trim().slice(0, 200);
    patch.default_dsa_beneficiary = cleanBeneficiary;
    if (input.defaultDsaPayor === undefined) {
      patch.default_dsa_payor = cleanBeneficiary;
    }
  }

  if (input.defaultDsaPayor !== undefined) {
    patch.default_dsa_payor = (input.defaultDsaPayor ?? "").trim().slice(0, 200);
  }

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("meta_ads_connections")
    .update(patch)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error) {
    if (isMissingMetaAdsTableError(error)) throw new Error("MIGRATION_REQUIRED");
    throw new Error(error.message);
  }

  return toMetaAdsConnectionSummary(data as Record<string, unknown>);
}

export async function disconnectMetaAds(userId: string): Promise<{ migrationRequired: boolean }> {
  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from("meta_ads_connections").delete().eq("user_id", userId);
  if (error) {
    if (isMissingMetaAdsTableError(error)) return { migrationRequired: true };
    throw new Error(error.message);
  }
  return { migrationRequired: false };
}
