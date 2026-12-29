import "server-only";

import { creativeRowImages, listVisibleAdCreatives, type AdCreativeRow } from "@/lib/ad-creatives";
import { parseAdStrategy } from "@/lib/ad-strategy";
import { ensureCreativeRenderedUrl } from "@/lib/creatives/render-storage";
import { decryptSecret } from "@/lib/crypto-secrets";
import {
  createMetaAd,
  createMetaAdCreative,
  createMetaAdSet,
  createMetaCampaign,
  createMetaLeadForm,
  fetchMetaCampaignsSnapshot,
  updateMetaAdCreativeRef,
  updateMetaAdSet,
  updateMetaAdSetBudget,
  updateMetaCampaignName,
  updateMetaEntityStatus,
  uploadMetaAdImageFromUrl,
} from "@/lib/meta/ads-client";
import {
  buildLeadgenFormPayload,
  buildMetaTargetingSpec,
  buildUtmDestinationUrl,
  isEuLocation,
  isMissingMetaAdCampaignsTableError,
  isMissingMetaAdsTableError,
  mapMetaAdCampaignRow,
  normalizeAdAccountId,
  normalizeAdCopyConfig,
  normalizeLeadFormConfig,
  preparePublishedCampaignUpdate,
  toMinorCurrencyUnits,
  validateAdCopyConfig,
  validateLeadFormConfig,
  type MetaAdCampaignRecord,
  type MetaAdCopyConfig,
  type MetaAdDestinationType,
  type MetaLeadFormConfig,
  type MetaTargetingConfig,
  type PublishedCampaignEditInput,
} from "@/lib/meta/ads-utils";
import { redactMetaError } from "@/lib/meta/capi";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { getPublicSiteUrl } from "@/lib/sites/public-url";
import { parseAnalytics } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export type MetaAdSourceCreative = {
  id: string;
  imageUrl: string;
  imageUrls: string[];
  renderedImageUrl: string | null;
  aspectRatio: "4:5" | "9:16";
  styleId: string | null;
  accentColor: string;
  fontStyle: string | null;
  headline: string;
  subheadline: string;
  bullets: string[];
  antiBullets: string[];
  badge: string;
  buttonText: string;
  region: string;
  texts: {
    headline: string;
    subheadline: string;
    benefit: string;
    cta: string;
    badge?: string;
  } | null;
};

export type MetaAdSourceProject = {
  id: string;
  name: string;
  creatives: MetaAdSourceCreative[];
  facebookSetup: {
    primaryTexts: string[];
    headlines: string[];
    descriptions: string[];
  };
  leadForm: {
    headline: string;
    welcomeBullets: string[];
    questions: Array<{ question: string; options: string[] }>;
    thankYouHeadline: string;
    thankYouDescription: string;
    callToAction: string;
  };
  region: string;
};

export type MetaAdSourceSite = {
  id: string;
  name: string;
  url: string;
  pixelId: string | null;
  isPublished: boolean;
};

export async function listMetaAdCampaignSources(
  userId: string,
  appOrigin: string,
): Promise<{
  projects: MetaAdSourceProject[];
  sites: MetaAdSourceSite[];
  defaultPrivacyPolicyUrl: string;
}> {
  const supabase = createSupabaseAdminClient();
  const loadProjects = async () => {
    const full = await supabase
      .from("ad_projects")
      .select("id, name, strategy_data, accent_color, font_style, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (!full.error) return full;
    if (/accent_color|font_style/i.test(full.error.message)) {
      return supabase
        .from("ad_projects")
        .select("id, name, strategy_data, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50);
    }
    return full;
  };
  const [projectsRes, sitesRes] = await Promise.all([
    loadProjects(),
    supabase
      .from("landings")
      .select("id, title, slug, subdomain, custom_domain, domain_status, status, analytics_config, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const projectRows = (projectsRes.data ?? []) as Array<Record<string, unknown>>;
  const projectIds = projectRows.map((row) => String(row.id));

  const activeGenIdsByProject = new Map<string, string>();
  if (projectIds.length > 0) {
    const gensRes = await supabase
      .from("ad_generations")
      .select("id, project_id, is_active")
      .in("project_id", projectIds)
      .eq("is_active", true);
    for (const row of gensRes.data ?? []) {
      const pid = String(row.project_id ?? "");
      if (pid && !activeGenIdsByProject.has(pid)) {
        activeGenIdsByProject.set(pid, String(row.id));
      }
    }
  }

  const visibleCreatives = projectIds.length > 0
    ? await listVisibleAdCreatives(supabase, projectIds)
    : { rows: [] as AdCreativeRow[], extended: true };

  const creativesByProject = new Map<string, AdCreativeRow[]>();
  for (const row of visibleCreatives.rows) {
    const list = creativesByProject.get(row.project_id) ?? [];
    list.push(row);
    creativesByProject.set(row.project_id, list);
  }

  const projects: MetaAdSourceProject[] = projectRows.map((row) => {
    const pid = String(row.id);
    const activeGenId = activeGenIdsByProject.get(pid);
    const allCreatives = creativesByProject.get(pid) ?? [];
    const activeOnly = activeGenId
      ? allCreatives.filter((c) => c.generation_id === activeGenId)
      : allCreatives;
    const chosen = (activeOnly.length > 0 ? activeOnly : allCreatives)
      .sort((a, b) => a.sort_index - b.sort_index)
      .slice(0, 10);

    const strategy = parseAdStrategy(row.strategy_data);
    const strategyBenefits = (strategy?.creatives.benefits ?? []).filter((b) => b.trim().length > 0);
    const strategyAntiBenefits = (strategy?.creatives.anti_benefits ?? []).filter((b) => b.trim().length > 0);
    const projectAccent = typeof row.accent_color === "string" && row.accent_color.trim() ? row.accent_color.trim() : "#FFE600";
    const projectFontStyle = typeof row.font_style === "string" && row.font_style.trim() ? row.font_style.trim() : null;
    const projectRegion = strategy?.strategy.region ?? "";

    return {
      id: pid,
      name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Без названия",
      creatives: chosen.map((c) => {
        const imgs = creativeRowImages(c);
        const benefitFallback = c.texts?.benefit?.trim() ? [c.texts.benefit.trim()] : [];
        return {
          id: c.id,
          imageUrl: imgs[0] ?? c.image_url,
          imageUrls: imgs.length > 0 ? imgs : [c.image_url].filter(Boolean),
          renderedImageUrl: c.rendered_image_url ?? null,
          aspectRatio: c.aspect_ratio === "9:16" ? "9:16" : "4:5",
          styleId: c.style_id,
          accentColor: c.accent_color?.trim() || projectAccent,
          fontStyle: projectFontStyle,
          headline: c.texts?.headline?.trim() || c.headline?.trim() || "",
          subheadline: c.texts?.subheadline?.trim() || c.body_text?.trim() || "",
          bullets: strategyBenefits.length > 0 ? strategyBenefits.slice(0, 4) : benefitFallback,
          antiBullets: strategyAntiBenefits.slice(0, 4),
          badge: c.texts?.badge?.trim() || "",
          buttonText: c.texts?.cta?.trim() || "Узнать подробнее",
          region: projectRegion,
          texts: c.texts,
        };
      }),
      facebookSetup: {
        primaryTexts: (strategy?.facebook_setup.primary_texts ?? []).slice(0, 5),
        headlines: (strategy?.facebook_setup.headlines ?? []).slice(0, 5),
        descriptions: (strategy?.facebook_setup.descriptions ?? []).slice(0, 5),
      },
      leadForm: {
        headline: strategy?.lead_form.headline ?? "",
        welcomeBullets: strategy?.lead_form.welcome_screen_bullets ?? [],
        questions: strategy?.lead_form.questions ?? [],
        thankYouHeadline: strategy?.lead_form.thank_you_screen.headline ?? "",
        thankYouDescription: strategy?.lead_form.thank_you_screen.description ?? "",
        callToAction: strategy?.lead_form.call_to_action ?? "",
      },
      region: strategy?.strategy.region ?? "",
    };
  });

  const sites: MetaAdSourceSite[] = ((sitesRes.data ?? []) as Array<Record<string, unknown>>).map((row) => {
    const customDomain = typeof row.custom_domain === "string" ? row.custom_domain.trim() : "";
    const domainStatus = typeof row.domain_status === "string" ? row.domain_status.trim().toLowerCase() : "";
    const subdomain = typeof row.subdomain === "string" ? row.subdomain.trim() : "";
    const slug = typeof row.slug === "string" ? row.slug.trim() : "";
    const url =
      customDomain && (domainStatus === "verified" || domainStatus === "active")
        ? `https://${customDomain}`
        : getPublicSiteUrl(subdomain || slug);
    const analytics = parseAnalytics(row.analytics_config);
    const pixelId = sanitizeMetaPixelId(analytics.metaPixelId) || null;
    return {
      id: String(row.id),
      name: typeof row.title === "string" && row.title.trim() ? row.title.trim() : slug || "Site",
      url,
      pixelId,
      isPublished: row.status === "published",
    };
  });

  const cleanOrigin = appOrigin.replace(/\/$/, "");
  return {
    projects,
    sites,
    defaultPrivacyPolicyUrl: `${cleanOrigin}/privacy`,
  };
}

export async function listMetaAdCampaigns(input: {
  userId: string;
  sync?: boolean;
}): Promise<{ migrationRequired: boolean; campaigns: MetaAdCampaignRecord[] }> {
  const supabase = createSupabaseAdminClient();
  if (input.sync) {
    try {
      await syncMetaAdCampaignsMetrics({ userId: input.userId });
    } catch (err) {
      console.warn("[meta-ads] metrics sync skipped", redactMetaError(err));
    }
  }

  const { data, error } = await supabase
    .from("meta_ad_campaigns")
    .select("*")
    .eq("user_id", input.userId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    if (isMissingMetaAdCampaignsTableError(error)) {
      return { migrationRequired: true, campaigns: [] };
    }
    throw new Error(error.message);
  }

  return {
    migrationRequired: false,
    campaigns: ((data ?? []) as Array<Record<string, unknown>>).map(mapMetaAdCampaignRow),
  };
}

export async function createMetaAdCampaignDraft(input: {
  userId: string;
  adProjectId?: string | null;
  name: string;
  destinationType: MetaAdDestinationType;
  destinationUrl?: string | null;
  pixelId?: string | null;
  privacyPolicyUrl?: string | null;
  leadFormConfig?: MetaLeadFormConfig;
  adCopyConfig: MetaAdCopyConfig;
  targetingConfig: MetaTargetingConfig;
  dailyBudgetMajor: number;
  creativeIds: string[];
}): Promise<{ migrationRequired: boolean; campaign?: MetaAdCampaignRecord; error?: string }> {
  const supabase = createSupabaseAdminClient();
  const cleanName = input.name.trim().slice(0, 120);
  if (!cleanName) return { migrationRequired: false, error: "Укажите название кампании." };

  const uniqueCreativeIds = [...new Set(input.creativeIds.map((id) => id.trim()).filter(Boolean))].slice(0, 5);
  if (uniqueCreativeIds.length === 0) {
    return { migrationRequired: false, error: "Выберите хотя бы 1 креатив." };
  }

  if (!Number.isFinite(input.dailyBudgetMajor) || input.dailyBudgetMajor <= 0) {
    return { migrationRequired: false, error: "Укажите дневной бюджет больше нуля." };
  }

  let normalizedCreateLeadForm: MetaLeadFormConfig = {};
  if (input.destinationType === "website") {
    const dest = (input.destinationUrl ?? "").trim();
    try {
      const parsed = new URL(dest);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { migrationRequired: false, error: "Некорректная ссылка на сайт." };
      }
    } catch {
      return { migrationRequired: false, error: "Укажите корректную ссылку на сайт (https://...)." };
    }
  } else {
    normalizedCreateLeadForm = normalizeLeadFormConfig(input.leadFormConfig);
    const formErr = validateLeadFormConfig({
      leadFormConfig: normalizedCreateLeadForm,
      privacyPolicyUrl: input.privacyPolicyUrl,
    });
    if (formErr) {
      return { migrationRequired: false, error: formErr };
    }
  }

  // Verify ownership of project and creatives
  if (input.adProjectId) {
    const { data: project, error: projErr } = await supabase
      .from("ad_projects")
      .select("id")
      .eq("id", input.adProjectId)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (projErr) return { migrationRequired: false, error: projErr.message };
    if (!project) return { migrationRequired: false, error: "Проект креативов не найден." };
  }

  const { data: creativeRows, error: crErr } = await supabase
    .from("ad_creatives")
    .select("id, project_id")
    .in("id", uniqueCreativeIds)
    .is("deleted_at", null);
  if (crErr) return { migrationRequired: false, error: crErr.message };

  const foundRows = (creativeRows ?? []) as Array<{ id: string; project_id: string }>;
  if (foundRows.length !== uniqueCreativeIds.length) {
    return { migrationRequired: false, error: "Часть выбранных креативов не найдена." };
  }
  const projectIdsToCheck = [...new Set(foundRows.map((r) => r.project_id))];
  const { data: ownedProjects } = await supabase
    .from("ad_projects")
    .select("id")
    .in("id", projectIdsToCheck)
    .eq("user_id", input.userId);
  const ownedSet = new Set((ownedProjects ?? []).map((p) => String(p.id)));
  if (foundRows.some((r) => !ownedSet.has(r.project_id))) {
    return { migrationRequired: false, error: "Нет доступа к выбранным креативам." };
  }

  // Load cabinet currency (fallback EUR)
  let currency = "EUR";
  const connRes = await supabase
    .from("meta_ads_connections")
    .select("selected_currency")
    .eq("user_id", input.userId)
    .maybeSingle();
  if (!connRes.error && typeof connRes.data?.selected_currency === "string" && connRes.data.selected_currency.trim()) {
    currency = connRes.data.selected_currency.trim().toUpperCase();
  }

  const normalizedCreateCopy = normalizeAdCopyConfig(input.adCopyConfig);
  const createCopyErr = validateAdCopyConfig(input.adCopyConfig);
  if (createCopyErr) {
    return { migrationRequired: false, error: createCopyErr };
  }

  const dailyBudgetMinor = toMinorCurrencyUnits(input.dailyBudgetMajor, currency);
  const cleanPixel = sanitizeMetaPixelId(input.pixelId) || null;
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from("meta_ad_campaigns")
    .insert({
      user_id: input.userId,
      ad_project_id: input.adProjectId || null,
      name: cleanName,
      destination_type: input.destinationType,
      destination_url: input.destinationType === "website" ? (input.destinationUrl ?? "").trim() : null,
      pixel_id: input.destinationType === "website" ? cleanPixel : null,
      privacy_policy_url: input.destinationType === "lead_form" ? (input.privacyPolicyUrl ?? "").trim() : null,
      lead_form_config: input.destinationType === "lead_form" ? normalizedCreateLeadForm : {},
      ad_copy_config: normalizedCreateCopy,
      targeting_config: input.targetingConfig,
      daily_budget_minor: dailyBudgetMinor,
      currency,
      creative_ids: uniqueCreativeIds,
      status: "draft",
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();

  if (error) {
    if (isMissingMetaAdCampaignsTableError(error)) {
      return { migrationRequired: true };
    }
    throw new Error(error.message);
  }

  return { migrationRequired: false, campaign: mapMetaAdCampaignRow(data as Record<string, unknown>) };
}

async function loadConnectionForPublish(userId: string) {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("meta_ads_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isMissingMetaAdsTableError(error)) {
      throw new Error("Примените миграцию 20261246_meta_ads_foundation_and_renders.sql.");
    }
    throw new Error(error.message);
  }
  if (!data || typeof data.access_token_encrypted !== "string" || !data.access_token_encrypted.trim()) {
    throw new Error("Сначала подключите аккаунт Meta.");
  }
  return data as Record<string, unknown>;
}

/**
 * Strictly idempotent step-by-step publishing state machine.
 * Always creates Meta entities in PAUSED status and persists every returned ID
 * immediately so retries continue from the failed step without duplicates.
 */
export async function publishMetaAdCampaign(input: {
  userId: string;
  campaignId: string;
}): Promise<MetaAdCampaignRecord> {
  const supabase = createSupabaseAdminClient();

  const { data: rawCampaign, error: campErr } = await supabase
    .from("meta_ad_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (campErr) {
    if (isMissingMetaAdCampaignsTableError(campErr)) {
      throw new Error("Примените миграцию 20261247_meta_ads_campaigns.sql.");
    }
    throw new Error(campErr.message);
  }
  if (!rawCampaign) throw new Error("Кампания не найдена.");

  const campaign = mapMetaAdCampaignRow(rawCampaign as Record<string, unknown>);
  const conn = await loadConnectionForPublish(input.userId);

  const adAccountId = normalizeAdAccountId(
    typeof conn.selected_ad_account_id === "string" ? conn.selected_ad_account_id : "",
  );
  const pageId = typeof conn.selected_page_id === "string" ? conn.selected_page_id.trim() : "";
  const hasPayment = conn.has_payment_method === true;
  const leadgenTosAccepted = conn.leadgen_tos_accepted === true;
  const igUserId =
    typeof conn.selected_ig_account_id === "string" ? conn.selected_ig_account_id.trim() || null : null;

  if (!adAccountId) throw new Error("Выберите рекламный кабинет в настройках Meta Ads.");
  if (!hasPayment) throw new Error("В рекламном кабинете Meta не привязана карта для оплаты.");
  if (!pageId) throw new Error("Выберите Страницу Facebook в настройках Meta Ads.");

  const userAccessToken = decryptSecret(String(conn.access_token_encrypted));
  let pageAccessToken: string | null = null;
  if (typeof conn.selected_page_token_encrypted === "string" && conn.selected_page_token_encrypted.trim()) {
    pageAccessToken = decryptSecret(conn.selected_page_token_encrypted);
  }

  if (campaign.destinationType === "lead_form") {
    if (!leadgenTosAccepted) {
      throw new Error("Сначала примите правила лид-форм Meta для выбранной Страницы Facebook.");
    }
    if (!pageAccessToken) {
      throw new Error("Нет токена Страницы Facebook. Пересохраните страницу в настройках Meta Ads.");
    }
  }

  const dsaBeneficiary = (
    campaign.targetingConfig.dsaBeneficiary?.trim() ||
    (typeof conn.default_dsa_beneficiary === "string" ? conn.default_dsa_beneficiary.trim() : "")
  );
  const dsaPayor = (
    campaign.targetingConfig.dsaPayor?.trim() ||
    (typeof conn.default_dsa_payor === "string" ? conn.default_dsa_payor.trim() : "") ||
    dsaBeneficiary
  );

  if (isEuLocation(campaign.targetingConfig.locations) && (!dsaBeneficiary || !dsaPayor)) {
    throw new Error("Для показа рекламы в странах ЕС укажите название компании (EU DSA).");
  }

  const saveProgress = async (patch: Record<string, unknown>) => {
    await supabase
      .from("meta_ad_campaigns")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", campaign.id)
      .eq("user_id", input.userId);
  };

  await saveProgress({ status: "publishing", last_error: null });

  let metaFormId = campaign.metaFormId;
  let metaCampaignId = campaign.metaCampaignId;
  let metaAdsetId = campaign.metaAdsetId;
  const metaImageHashes: Record<string, string> = { ...campaign.metaImageHashes };
  const metaAdIds: string[] = [...campaign.metaAdIds];

  try {
    // Step 1: Lead Gen Form (for lead_form destination)
    if (campaign.destinationType === "lead_form" && !metaFormId) {
      const privacyUrl = campaign.privacyPolicyUrl || "https://www.strikeplatform.io/privacy";
      const formPayload = buildLeadgenFormPayload({
        name: `${campaign.name} — Form`,
        privacyPolicyUrl: privacyUrl,
        followUpActionUrl:
          campaign.leadFormConfig.thankYouWebsiteUrl ||
          campaign.leadFormConfig.followUpActionUrl ||
          privacyUrl,
        leadFormConfig: campaign.leadFormConfig,
      });
      const createdForm = await createMetaLeadForm(pageAccessToken!, pageId, formPayload);
      metaFormId = createdForm.id;
      await saveProgress({ meta_form_id: metaFormId });
    }

    // Step 2: Campaign (PAUSED)
    if (!metaCampaignId) {
      const createdCampaign = await createMetaCampaign(userAccessToken, adAccountId, {
        name: campaign.name,
        specialAdCategory: campaign.targetingConfig.specialAdCategory,
      });
      metaCampaignId = createdCampaign.id;
      await saveProgress({ meta_campaign_id: metaCampaignId });
    }

    // Step 3: AdSet (PAUSED)
    if (!metaAdsetId) {
      const targeting = buildMetaTargetingSpec(campaign.targetingConfig);
      const createdAdSet = await createMetaAdSet(userAccessToken, adAccountId, {
        campaignId: metaCampaignId,
        name: `${campaign.name} — AdSet`,
        dailyBudgetMinor: campaign.dailyBudgetMinor,
        targeting,
        locations: campaign.targetingConfig.locations,
        destinationType: campaign.destinationType,
        pageId,
        pixelId: campaign.pixelId,
        dsaBeneficiary,
        dsaPayor,
      });
      metaAdsetId = createdAdSet.id;
      await saveProgress({ meta_adset_id: metaAdsetId });
    }

    // Step 4: Render server PNGs, upload images, create AdCreatives & Ads (PAUSED)
    const utmUrl =
      campaign.destinationType === "website" && campaign.destinationUrl
        ? buildUtmDestinationUrl(campaign.destinationUrl, campaign.name)
        : null;

    for (let i = 0; i < campaign.creativeIds.length; i += 1) {
      const creativeId = campaign.creativeIds[i]!;
      let imageHash = metaImageHashes[creativeId];

      if (!imageHash) {
        const rendered = await ensureCreativeRenderedUrl({ creativeId, userId: input.userId });
        const uploaded = await uploadMetaAdImageFromUrl(
          userAccessToken,
          adAccountId,
          rendered.renderedUrl,
          `${creativeId}.png`,
        );
        imageHash = uploaded.hash;
        metaImageHashes[creativeId] = imageHash;
        await saveProgress({ meta_image_hashes: metaImageHashes });
      }

      if (!metaAdIds[i]) {
        const normalizedCopy = normalizeAdCopyConfig({
          ...campaign.adCopyConfig,
          primaryTexts:
            campaign.adCopyConfig.primaryTexts && campaign.adCopyConfig.primaryTexts.length > 0
              ? campaign.adCopyConfig.primaryTexts
              : [campaign.adCopyConfig.primaryText || campaign.name],
          headlines:
            campaign.adCopyConfig.headlines && campaign.adCopyConfig.headlines.length > 0
              ? campaign.adCopyConfig.headlines
              : [campaign.adCopyConfig.headline || campaign.name],
        });
        const leadFormFallbackUrl =
          campaign.leadFormConfig.thankYouWebsiteUrl ||
          campaign.leadFormConfig.followUpActionUrl ||
          campaign.privacyPolicyUrl ||
          "https://www.strikeplatform.io/privacy";
        const adCreative = await createMetaAdCreative(userAccessToken, adAccountId, {
          name: `${campaign.name} — Creative ${i + 1}`,
          pageId,
          instagramUserId: igUserId,
          imageHash,
          primaryText: normalizedCopy.primaryText,
          headline: normalizedCopy.headline,
          description: normalizedCopy.description || null,
          primaryTexts: normalizedCopy.primaryTexts,
          headlines: normalizedCopy.headlines,
          descriptions: normalizedCopy.descriptions,
          ctaType: normalizedCopy.ctaType || "LEARN_MORE",
          destinationType: campaign.destinationType,
          leadFormId: metaFormId,
          destinationUrl: utmUrl,
          leadFormFallbackUrl,
        });

        const ad = await createMetaAd(userAccessToken, adAccountId, {
          name: `${campaign.name} — Ad ${i + 1}`,
          adSetId: metaAdsetId,
          creativeId: adCreative.id,
        });
        metaAdIds[i] = ad.id;
        await saveProgress({ meta_ad_ids: metaAdIds });
      }
    }

    const { data: finalRow } = await supabase
      .from("meta_ad_campaigns")
      .update({
        status: "paused_ready",
        meta_effective_status: "PAUSED",
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaign.id)
      .eq("user_id", input.userId)
      .select("*")
      .single();

    return mapMetaAdCampaignRow(finalRow as Record<string, unknown>);
  } catch (err) {
    const safeError = redactMetaError(err, userAccessToken);
    await saveProgress({ status: "error", last_error: safeError });
    throw new Error(safeError);
  }
}

export async function toggleMetaAdCampaignStatus(input: {
  userId: string;
  campaignId: string;
  nextStatus: "ACTIVE" | "PAUSED";
}): Promise<MetaAdCampaignRecord> {
  const supabase = createSupabaseAdminClient();
  const { data: rawCampaign, error } = await supabase
    .from("meta_ad_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!rawCampaign) throw new Error("Кампания не найдена.");

  const campaign = mapMetaAdCampaignRow(rawCampaign as Record<string, unknown>);
  if (!campaign.metaCampaignId) {
    throw new Error("Кампания ещё не опубликована в Meta.");
  }

  const conn = await loadConnectionForPublish(input.userId);
  const userAccessToken = decryptSecret(String(conn.access_token_encrypted));

  if (input.nextStatus === "ACTIVE") {
    await updateMetaEntityStatus(userAccessToken, campaign.metaCampaignId, "ACTIVE");
    if (campaign.metaAdsetId) {
      await updateMetaEntityStatus(userAccessToken, campaign.metaAdsetId, "ACTIVE");
    }
    for (const adId of campaign.metaAdIds) {
      await updateMetaEntityStatus(userAccessToken, adId, "ACTIVE");
    }
  } else {
    await updateMetaEntityStatus(userAccessToken, campaign.metaCampaignId, "PAUSED");
  }

  const { data: updated, error: updErr } = await supabase
    .from("meta_ad_campaigns")
    .update({
      status: input.nextStatus === "ACTIVE" ? "active" : "paused_ready",
      meta_effective_status: input.nextStatus,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", campaign.id)
    .eq("user_id", input.userId)
    .select("*")
    .single();

  if (updErr) throw new Error(updErr.message);
  return mapMetaAdCampaignRow(updated as Record<string, unknown>);
}

export async function updateMetaAdCampaignDraft(input: {
  userId: string;
  campaignId: string;
  adProjectId?: string | null;
  name: string;
  destinationType: MetaAdDestinationType;
  destinationUrl?: string | null;
  pixelId?: string | null;
  privacyPolicyUrl?: string | null;
  leadFormConfig?: MetaLeadFormConfig;
  adCopyConfig: MetaAdCopyConfig;
  targetingConfig: MetaTargetingConfig;
  dailyBudgetMajor: number;
  creativeIds: string[];
}): Promise<MetaAdCampaignRecord> {
  const supabase = createSupabaseAdminClient();
  const { data: rawExisting, error: loadErr } = await supabase
    .from("meta_ad_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (loadErr) throw new Error(loadErr.message);
  if (!rawExisting) throw new Error("Кампания не найдена.");

  const existing = mapMetaAdCampaignRow(rawExisting as Record<string, unknown>);
  if ((existing.status !== "draft" && existing.status !== "error") || existing.metaAdsetId) {
    throw new Error("Нельзя перезаписать параметры после создания группы объявлений в Meta.");
  }

  const cleanName = input.name.trim().slice(0, 120);
  if (!cleanName) throw new Error("Укажите название кампании.");

  const uniqueCreativeIds = [...new Set(input.creativeIds.map((id) => id.trim()).filter(Boolean))].slice(0, 5);
  if (uniqueCreativeIds.length === 0) throw new Error("Выберите хотя бы 1 креатив.");

  if (!Number.isFinite(input.dailyBudgetMajor) || input.dailyBudgetMajor <= 0) {
    throw new Error("Укажите дневной бюджет больше нуля.");
  }

  let normalizedDraftLeadForm: MetaLeadFormConfig = {};
  if (input.destinationType === "website") {
    const dest = (input.destinationUrl ?? "").trim();
    try {
      const parsed = new URL(dest);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Некорректная ссылка на сайт.");
      }
    } catch {
      throw new Error("Укажите корректную ссылку на сайт (https://...).");
    }
  } else {
    normalizedDraftLeadForm = normalizeLeadFormConfig(input.leadFormConfig);
    const formErr = validateLeadFormConfig({
      leadFormConfig: normalizedDraftLeadForm,
      privacyPolicyUrl: input.privacyPolicyUrl,
    });
    if (formErr) {
      throw new Error(formErr);
    }
  }

  const { data: creativeRows, error: crErr } = await supabase
    .from("ad_creatives")
    .select("id, project_id")
    .in("id", uniqueCreativeIds)
    .is("deleted_at", null);
  if (crErr) throw new Error(crErr.message);

  const foundRows = (creativeRows ?? []) as Array<{ id: string; project_id: string }>;
  if (foundRows.length !== uniqueCreativeIds.length) {
    throw new Error("Часть выбранных креативов не найдена.");
  }
  const projectIdsToCheck = [...new Set(foundRows.map((r) => r.project_id))];
  const { data: ownedProjects } = await supabase
    .from("ad_projects")
    .select("id")
    .in("id", projectIdsToCheck)
    .eq("user_id", input.userId);
  const ownedSet = new Set((ownedProjects ?? []).map((p) => String(p.id)));
  if (foundRows.some((r) => !ownedSet.has(r.project_id))) {
    throw new Error("Нет доступа к выбранным креативам.");
  }

  const normalizedDraftCopy = normalizeAdCopyConfig(input.adCopyConfig);
  const draftCopyErr = validateAdCopyConfig(input.adCopyConfig);
  if (draftCopyErr) {
    throw new Error(draftCopyErr);
  }

  const dailyBudgetMinor = toMinorCurrencyUnits(input.dailyBudgetMajor, existing.currency);
  const cleanPixel = sanitizeMetaPixelId(input.pixelId) || null;

  const { data: updated, error: updErr } = await supabase
    .from("meta_ad_campaigns")
    .update({
      ad_project_id: input.adProjectId !== undefined ? input.adProjectId || null : existing.adProjectId,
      name: cleanName,
      destination_type: input.destinationType,
      destination_url: input.destinationType === "website" ? (input.destinationUrl ?? "").trim() : null,
      pixel_id: input.destinationType === "website" ? cleanPixel : null,
      privacy_policy_url: input.destinationType === "lead_form" ? (input.privacyPolicyUrl ?? "").trim() : null,
      lead_form_config: input.destinationType === "lead_form" ? normalizedDraftLeadForm : {},
      ad_copy_config: normalizedDraftCopy,
      targeting_config: input.targetingConfig,
      daily_budget_minor: dailyBudgetMinor,
      creative_ids: uniqueCreativeIds,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id)
    .eq("user_id", input.userId)
    .select("*")
    .single();

  if (updErr) throw new Error(updErr.message);
  return mapMetaAdCampaignRow(updated as Record<string, unknown>);
}

export async function updatePublishedMetaAdCampaign(input: {
  userId: string;
  campaignId: string;
  edit: PublishedCampaignEditInput;
}): Promise<MetaAdCampaignRecord> {
  const supabase = createSupabaseAdminClient();
  const { data: rawExisting, error: loadErr } = await supabase
    .from("meta_ad_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (loadErr) throw new Error(loadErr.message);
  if (!rawExisting) throw new Error("Кампания не найдена.");

  const existing = mapMetaAdCampaignRow(rawExisting as Record<string, unknown>);
  if (!existing.metaCampaignId || !existing.metaAdsetId) {
    throw new Error("Кампания ещё не опубликована в Meta.");
  }

  const conn = await loadConnectionForPublish(input.userId);
  const adAccountId = normalizeAdAccountId(
    typeof conn.selected_ad_account_id === "string" ? conn.selected_ad_account_id : "",
  );
  const pageId = typeof conn.selected_page_id === "string" ? conn.selected_page_id.trim() : "";
  const igUserId =
    typeof conn.selected_ig_account_id === "string" ? conn.selected_ig_account_id.trim() || null : null;

  if (!adAccountId) throw new Error("Выберите рекламный кабинет в настройках Meta Ads.");
  if (!pageId) throw new Error("Выберите Страницу Facebook в настройках Meta Ads.");

  const fallbackDsa = {
    beneficiary: typeof conn.default_dsa_beneficiary === "string" ? conn.default_dsa_beneficiary : "",
    payor: typeof conn.default_dsa_payor === "string" ? conn.default_dsa_payor : "",
  };

  const plan = preparePublishedCampaignUpdate({
    existing,
    input: input.edit,
    fallbackDsa,
  });

  // Verify ownership of creatives when the list changed
  const creativesListChanged =
    plan.creativeIds.length !== existing.creativeIds.length ||
    plan.creativeIds.some((id, idx) => id !== existing.creativeIds[idx]);
  if (creativesListChanged) {
    const { data: creativeRows, error: crErr } = await supabase
      .from("ad_creatives")
      .select("id, project_id")
      .in("id", plan.creativeIds)
      .is("deleted_at", null);
    if (crErr) throw new Error(crErr.message);

    const foundRows = (creativeRows ?? []) as Array<{ id: string; project_id: string }>;
    if (foundRows.length !== plan.creativeIds.length) {
      throw new Error("Часть выбранных креативов не найдена.");
    }
    const projectIdsToCheck = [...new Set(foundRows.map((r) => r.project_id))];
    const { data: ownedProjects } = await supabase
      .from("ad_projects")
      .select("id")
      .in("id", projectIdsToCheck)
      .eq("user_id", input.userId);
    const ownedSet = new Set((ownedProjects ?? []).map((p) => String(p.id)));
    if (foundRows.some((r) => !ownedSet.has(r.project_id))) {
      throw new Error("Нет доступа к выбранным креативам.");
    }
  }

  const userAccessToken = decryptSecret(String(conn.access_token_encrypted));
  const nextImageHashes: Record<string, string> = { ...existing.metaImageHashes };
  const nextAdIds: string[] = [...existing.metaAdIds];
  let nextMetaFormId = existing.metaFormId;

  try {
    // Meta Graph API forbids editing leadgen forms in place — create a versioned form and rebind ads.
    if (existing.destinationType === "lead_form" && plan.leadFormChanged) {
      if (conn.leadgen_tos_accepted !== true) {
        throw new Error("Сначала примите правила лид-форм Meta для выбранной Страницы Facebook.");
      }
      if (
        typeof conn.selected_page_token_encrypted !== "string" ||
        !conn.selected_page_token_encrypted.trim()
      ) {
        throw new Error("Нет токена Страницы Facebook. Пересохраните страницу в настройках Meta Ads.");
      }
      const pageAccessToken = decryptSecret(conn.selected_page_token_encrypted);
      const versionStamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(2, 14);
      const privacyUrl = plan.privacyPolicyUrl || "https://www.strikeplatform.io/privacy";
      const formPayload = buildLeadgenFormPayload({
        name: `${plan.name.slice(0, 95)} · v${versionStamp}`,
        privacyPolicyUrl: privacyUrl,
        followUpActionUrl:
          plan.leadFormConfig.thankYouWebsiteUrl ||
          plan.leadFormConfig.followUpActionUrl ||
          privacyUrl,
        leadFormConfig: plan.leadFormConfig,
      });
      const createdForm = await createMetaLeadForm(pageAccessToken, pageId, formPayload);
      nextMetaFormId = createdForm.id;
    }

    if (plan.nameChanged) {
      await updateMetaCampaignName(userAccessToken, existing.metaCampaignId, plan.name);
    }

    if (plan.adSetNeedsUpdate) {
      await updateMetaAdSet(userAccessToken, existing.metaAdsetId, {
        ...(plan.nameChanged ? { name: `${plan.name} — AdSet` } : {}),
        ...(plan.budgetChanged ? { dailyBudgetMinor: plan.dailyBudgetMinor } : {}),
        ...(plan.targetingChanged ? { targeting: plan.targetingSpec } : {}),
        ...(plan.targetingChanged && plan.isEu
          ? { dsaBeneficiary: plan.dsaBeneficiary, dsaPayor: plan.dsaPayor }
          : {}),
      });
    }

    if (plan.creativesNeedUpdate) {
      const utmUrl =
        existing.destinationType === "website" && plan.destinationUrl
          ? buildUtmDestinationUrl(plan.destinationUrl, plan.name)
          : null;
      const targetAdStatus: "ACTIVE" | "PAUSED" =
        existing.status === "active" ? "ACTIVE" : "PAUSED";
      const updatedActiveAdIds: string[] = [];

      for (let i = 0; i < plan.creativeIds.length; i += 1) {
        const creativeId = plan.creativeIds[i]!;
        let imageHash = nextImageHashes[creativeId];

        if (!imageHash) {
          const rendered = await ensureCreativeRenderedUrl({ creativeId, userId: input.userId });
          const uploaded = await uploadMetaAdImageFromUrl(
            userAccessToken,
            adAccountId,
            rendered.renderedUrl,
            `${creativeId}.png`,
          );
          imageHash = uploaded.hash;
          nextImageHashes[creativeId] = imageHash;
        }

        const normalizedPlanCopy = normalizeAdCopyConfig(plan.adCopyConfig);
        const leadFormFallbackUrl =
          plan.leadFormConfig.thankYouWebsiteUrl ||
          plan.leadFormConfig.followUpActionUrl ||
          plan.privacyPolicyUrl ||
          "https://www.strikeplatform.io/privacy";
        const adCreative = await createMetaAdCreative(userAccessToken, adAccountId, {
          name: `${plan.name} — Creative ${i + 1}`,
          pageId,
          instagramUserId: igUserId,
          imageHash,
          primaryText: normalizedPlanCopy.primaryText,
          headline: normalizedPlanCopy.headline,
          description: normalizedPlanCopy.description || null,
          primaryTexts: normalizedPlanCopy.primaryTexts,
          headlines: normalizedPlanCopy.headlines,
          descriptions: normalizedPlanCopy.descriptions,
          ctaType: normalizedPlanCopy.ctaType || "LEARN_MORE",
          destinationType: existing.destinationType,
          leadFormId: nextMetaFormId,
          destinationUrl: utmUrl,
          leadFormFallbackUrl,
        });

        const existingAdId = existing.metaAdIds[i];
        if (existingAdId) {
          await updateMetaAdCreativeRef(userAccessToken, existingAdId, adCreative.id);
          updatedActiveAdIds.push(existingAdId);
        } else {
          const ad = await createMetaAd(userAccessToken, adAccountId, {
            name: `${plan.name} — Ad ${i + 1}`,
            adSetId: existing.metaAdsetId,
            creativeId: adCreative.id,
            status: targetAdStatus,
          });
          updatedActiveAdIds.push(ad.id);
        }
      }

      // Pause surplus ads removed from the selected creative list
      const surplusAdIds = existing.metaAdIds.slice(plan.creativeIds.length);
      for (const surplusId of surplusAdIds) {
        try {
          await updateMetaEntityStatus(userAccessToken, surplusId, "PAUSED");
        } catch (err) {
          console.warn("[meta-ads] pause surplus ad skipped", surplusId, redactMetaError(err, userAccessToken));
        }
      }

      nextAdIds.length = 0;
      nextAdIds.push(...updatedActiveAdIds);
    }
  } catch (err) {
    throw new Error(redactMetaError(err, userAccessToken));
  }

  const { data: updated, error: updErr } = await supabase
    .from("meta_ad_campaigns")
    .update({
      name: plan.name,
      daily_budget_minor: plan.dailyBudgetMinor,
      destination_url: existing.destinationType === "website" ? plan.destinationUrl : null,
      privacy_policy_url: existing.destinationType === "lead_form" ? plan.privacyPolicyUrl : null,
      lead_form_config:
        existing.destinationType === "lead_form" ? plan.leadFormConfig : existing.leadFormConfig,
      meta_form_id: nextMetaFormId,
      ad_copy_config: plan.adCopyConfig,
      targeting_config: plan.targetingConfig,
      creative_ids: plan.creativeIds,
      meta_image_hashes: nextImageHashes,
      meta_ad_ids: nextAdIds,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id)
    .eq("user_id", input.userId)
    .select("*")
    .single();

  if (updErr) throw new Error(updErr.message);
  return mapMetaAdCampaignRow(updated as Record<string, unknown>);
}

export async function updateMetaAdCampaignBudget(input: {
  userId: string;
  campaignId: string;
  dailyBudgetMajor: number;
}): Promise<MetaAdCampaignRecord> {
  if (!Number.isFinite(input.dailyBudgetMajor) || input.dailyBudgetMajor <= 0) {
    throw new Error("Укажите дневной бюджет больше нуля.");
  }

  const supabase = createSupabaseAdminClient();
  const { data: rawCampaign, error } = await supabase
    .from("meta_ad_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!rawCampaign) throw new Error("Кампания не найдена.");

  const campaign = mapMetaAdCampaignRow(rawCampaign as Record<string, unknown>);
  const nextMinor = toMinorCurrencyUnits(input.dailyBudgetMajor, campaign.currency);

  if (campaign.metaAdsetId) {
    const conn = await loadConnectionForPublish(input.userId);
    const userAccessToken = decryptSecret(String(conn.access_token_encrypted));
    await updateMetaAdSetBudget(userAccessToken, campaign.metaAdsetId, nextMinor);
  }

  const { data: updated, error: updErr } = await supabase
    .from("meta_ad_campaigns")
    .update({
      daily_budget_minor: nextMinor,
      updated_at: new Date().toISOString(),
    })
    .eq("id", campaign.id)
    .eq("user_id", input.userId)
    .select("*")
    .single();

  if (updErr) throw new Error(updErr.message);
  return mapMetaAdCampaignRow(updated as Record<string, unknown>);
}

export async function deleteMetaAdCampaign(input: {
  userId: string;
  campaignId: string;
}): Promise<void> {
  const supabase = createSupabaseAdminClient();
  const { data: rawCampaign, error } = await supabase
    .from("meta_ad_campaigns")
    .select("id, meta_campaign_id")
    .eq("id", input.campaignId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!rawCampaign) throw new Error("Кампания не найдена.");

  const metaCampaignId =
    typeof rawCampaign.meta_campaign_id === "string" ? rawCampaign.meta_campaign_id.trim() : "";
  if (metaCampaignId) {
    try {
      const conn = await loadConnectionForPublish(input.userId);
      const userAccessToken = decryptSecret(String(conn.access_token_encrypted));
      await updateMetaEntityStatus(userAccessToken, metaCampaignId, "PAUSED");
    } catch (err) {
      console.warn("[meta-ads] pause on delete skipped", redactMetaError(err));
    }
  }

  const { error: delErr } = await supabase
    .from("meta_ad_campaigns")
    .delete()
    .eq("id", input.campaignId)
    .eq("user_id", input.userId);
  if (delErr) throw new Error(delErr.message);
}

export async function syncMetaAdCampaignsMetrics(input: { userId: string }): Promise<void> {
  const supabase = createSupabaseAdminClient();
  const { data: rows, error } = await supabase
    .from("meta_ad_campaigns")
    .select("id, meta_campaign_id, status")
    .eq("user_id", input.userId)
    .not("meta_campaign_id", "is", null);

  if (error || !rows || rows.length === 0) return;

  const conn = await loadConnectionForPublish(input.userId);
  const userAccessToken = decryptSecret(String(conn.access_token_encrypted));

  const metaIds = rows
    .map((r) => (typeof r.meta_campaign_id === "string" ? r.meta_campaign_id : ""))
    .filter(Boolean);
  const snapshots = await fetchMetaCampaignsSnapshot(userAccessToken, metaIds);

  for (const row of rows) {
    const metaId = typeof row.meta_campaign_id === "string" ? row.meta_campaign_id : "";
    const snap = snapshots.get(metaId);
    if (!snap) continue;
    const nextStatus =
      snap.status === "ACTIVE" ? "active" : snap.status === "PAUSED" ? "paused_ready" : row.status;
    await supabase
      .from("meta_ad_campaigns")
      .update({
        status: nextStatus,
        meta_effective_status: snap.effectiveStatus,
        metrics_cache: snap.metrics,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("user_id", input.userId);
  }
}
