"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  FileText,
  Globe,
  Loader2,
  MapPin,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { CreativeThumb } from "@/components/leads/meta-ads/creative-thumb";
import { MetaAdsCopyVariantsEditor } from "@/components/leads/meta-ads/meta-ads-copy-variants-editor";
import { MetaAdsLeadFormBuilder } from "@/components/leads/meta-ads/meta-ads-lead-form-builder";
import {
  META_BTN_PRIMARY_MD,
  META_BTN_PRIMARY_SM,
  META_BTN_SECONDARY_MD,
  META_BTN_SECONDARY_SM,
  META_CALLOUT_CLASS,
  META_CARD_CLASS,
  META_INPUT_CLASS,
  META_LABEL_CLASS,
} from "@/components/leads/meta-ads/meta-ads-ui";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type {
  MetaAdSourceProject,
  MetaAdSourceSite,
} from "@/lib/meta/ads-campaign-server";
import {
  buildMetaAdsManagerUrl,
  fromMinorCurrencyUnits,
  isEuLocation,
  isZeroDecimalCurrency,
  mapAppLocaleToMetaLeadLocale,
  normalizeAdCopyConfig,
  normalizeLeadFormConfig,
  validateAdCopyConfig,
  validateLeadFormConfig,
  type MetaAdCampaignRecord,
  type MetaAdDestinationType,
  type MetaAdsConnectionSummary,
  type MetaGeoLocation,
  type MetaSpecialAdCategory,
  type NormalizedMetaAdCopyConfig,
  type NormalizedMetaLeadFormConfig,
} from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

type SourcesResponse = {
  projects: MetaAdSourceProject[];
  sites: MetaAdSourceSite[];
  defaultPrivacyPolicyUrl: string;
};

export function MetaAdsCampaignWizard({
  connection,
  initialProjectId,
  editingCampaign,
  onClose,
  onCompleted,
}: {
  connection: MetaAdsConnectionSummary;
  initialProjectId?: string | null;
  editingCampaign?: MetaAdCampaignRecord | null;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const { dict, locale } = useI18n();
  const w = dict.leadsMetaAds.wizard;

  const isEditing = Boolean(editingCampaign);
  const editSpecialCat = editingCampaign?.targetingConfig.specialAdCategory;
  const editHasSpecial =
    editSpecialCat === "HOUSING" ||
    editSpecialCat === "CREDIT" ||
    editSpecialCat === "EMPLOYMENT";

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [loadingSources, setLoadingSources] = useState(true);
  const [projects, setProjects] = useState<MetaAdSourceProject[]>([]);
  const [sites, setSites] = useState<MetaAdSourceSite[]>([]);
  const [defaultPrivacyUrl, setDefaultPrivacyUrl] = useState("https://www.strikeplatform.io/privacy");

  // Step 1
  const [selectedProjectId, setSelectedProjectId] = useState(editingCampaign?.adProjectId ?? "");
  const [selectedCreativeIds, setSelectedCreativeIds] = useState<string[]>(
    editingCampaign?.creativeIds ?? [],
  );
  const [adCopyConfig, setAdCopyConfig] = useState<NormalizedMetaAdCopyConfig>(() =>
    editingCampaign
      ? normalizeAdCopyConfig(editingCampaign.adCopyConfig)
      : {
          primaryText: "",
          headline: "",
          description: "",
          primaryTexts: [""],
          headlines: [""],
          descriptions: [],
          ctaType: "LEARN_MORE",
        },
  );

  // Step 2
  const [destinationType, setDestinationType] = useState<MetaAdDestinationType>(
    editingCampaign?.destinationType ?? "lead_form",
  );
  const [leadFormConfig, setLeadFormConfig] = useState<NormalizedMetaLeadFormConfig>(() =>
    editingCampaign
      ? normalizeLeadFormConfig(editingCampaign.leadFormConfig, {
          locale: mapAppLocaleToMetaLeadLocale(locale),
        })
      : normalizeLeadFormConfig(undefined, {
          locale: mapAppLocaleToMetaLeadLocale(locale),
        }),
  );
  const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState(editingCampaign?.privacyPolicyUrl ?? "");
  const [selectedSiteId, setSelectedSiteId] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState(editingCampaign?.destinationUrl ?? "");
  const [pixelId, setPixelId] = useState(
    editingCampaign?.pixelId ?? connection.selectedPixelId ?? "",
  );

  // Step 3
  const [geoQuery, setGeoQuery] = useState("");
  const [geoResults, setGeoResults] = useState<MetaGeoLocation[]>([]);
  const [geoSearching, setGeoSearching] = useState(false);
  const [locations, setLocations] = useState<MetaGeoLocation[]>(
    editingCampaign?.targetingConfig.locations ?? [],
  );
  const [ageMin, setAgeMin] = useState(editingCampaign?.targetingConfig.ageMin ?? 21);
  const [ageMax, setAgeMax] = useState(editingCampaign?.targetingConfig.ageMax ?? 55);
  const [gender, setGender] = useState<"all" | "female" | "male">(
    editingCampaign?.targetingConfig.gender ?? "all",
  );
  const [specialCategory, setSpecialCategory] = useState(editHasSpecial);
  const [dsaCompany, setDsaCompany] = useState(
    editingCampaign?.targetingConfig.dsaBeneficiary ||
      editingCampaign?.targetingConfig.dsaPayor ||
      connection.defaultDsaBeneficiary ||
      connection.defaultDsaPayor ||
      "",
  );

  // Step 4
  const [campaignName, setCampaignName] = useState(editingCampaign?.name ?? "");
  const [dailyBudget, setDailyBudget] = useState(
    editingCampaign
      ? String(fromMinorCurrencyUnits(editingCampaign.dailyBudgetMinor, editingCampaign.currency))
      : isZeroDecimalCurrency(connection.selectedCurrency)
        ? "2000"
        : "15",
  );

  // Step 5
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(editingCampaign?.lastError ?? null);
  const [publishedCampaign, setPublishedCampaign] = useState<MetaAdCampaignRecord | null>(
    editingCampaign ?? null,
  );
  const [activating, setActivating] = useState(false);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? null,
    [sites, selectedSiteId],
  );
  const needsEuDsa = isEuLocation(locations);

  const applyProjectDefaults = (proj: MetaAdSourceProject, privacyFallback: string) => {
    setSelectedProjectId(proj.id);
    setSelectedCreativeIds(proj.creatives.slice(0, 3).map((c) => c.id));
    const loadedPrimary = proj.facebookSetup.primaryTexts.slice(0, 5);
    const loadedHeadlines = proj.facebookSetup.headlines.slice(0, 5);
    const loadedDescriptions = proj.facebookSetup.descriptions.slice(0, 5);
    setAdCopyConfig({
      primaryTexts: loadedPrimary.length > 0 ? loadedPrimary : [""],
      headlines: loadedHeadlines.length > 0 ? loadedHeadlines : [proj.name],
      descriptions: loadedDescriptions,
      primaryText: loadedPrimary[0] ?? "",
      headline: loadedHeadlines[0] ?? proj.name,
      description: loadedDescriptions[0] ?? "",
      ctaType: "LEARN_MORE",
    });
    const mappedQuestions = proj.leadForm.questions.slice(0, 15).map((q, idx) => {
      const cleanOpts = (q.options ?? []).map((opt) => opt.trim()).filter(Boolean).slice(0, 10);
      return {
        id: `q_${idx + 1}`,
        type: (cleanOpts.length >= 2 ? "multiple_choice" : "short_answer") as
          | "multiple_choice"
          | "short_answer",
        label: q.question.trim(),
        options: cleanOpts.length >= 2 ? cleanOpts : [],
      };
    });
    const appMetaLocale = mapAppLocaleToMetaLeadLocale(locale);
    setLeadFormConfig(
      normalizeLeadFormConfig(
        {
          locale: appMetaLocale,
          showIntro: true,
          headline: proj.leadForm.headline || proj.name,
          introStyle: proj.leadForm.welcomeBullets.length > 0 ? "LIST_STYLE" : "PARAGRAPH_STYLE",
          introBullets: proj.leadForm.welcomeBullets.slice(0, 5),
          introParagraph: "",
          customQuestions: mappedQuestions,
          contactFields: ["FULL_NAME", "PHONE", "EMAIL"],
          thankYouTitle: proj.leadForm.thankYouHeadline || "",
          thankYouBody: proj.leadForm.thankYouDescription || "",
          thankYouButtonType: "VIEW_WEBSITE",
          thankYouButtonText: proj.leadForm.callToAction || "",
          thankYouWebsiteUrl: privacyFallback,
        },
        { locale: appMetaLocale },
      ),
    );
    setPrivacyPolicyUrl((prev) => prev || privacyFallback);
    setCampaignName(`${proj.name} — Meta Ads`);
  };

  useEffect(() => {
    let active = true;
    fetch("/api/leads/meta-ads/sources", { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as Partial<SourcesResponse> & { error?: string };
        if (!active) return;
        if (!res.ok) {
          toast.error(json.error ?? dict.leadsMetaAds.assetsLoadError);
          return;
        }
        const loadedProjects = json.projects ?? [];
        const loadedSites = json.sites ?? [];
        const privacy = json.defaultPrivacyPolicyUrl || "https://www.strikeplatform.io/privacy";
        setProjects(loadedProjects);
        setSites(loadedSites);
        setDefaultPrivacyUrl(privacy);

        if (editingCampaign) {
          if (!editingCampaign.privacyPolicyUrl) {
            setPrivacyPolicyUrl(privacy);
          }
          if (!editingCampaign.adProjectId) {
            const matchedProject = loadedProjects.find((p) =>
              p.creatives.some((c) => editingCampaign.creativeIds.includes(c.id)),
            );
            if (matchedProject) setSelectedProjectId(matchedProject.id);
          }
          if (editingCampaign.destinationType === "website" && editingCampaign.destinationUrl) {
            const matchedSite = loadedSites.find((s) => s.url === editingCampaign.destinationUrl);
            if (matchedSite) setSelectedSiteId(matchedSite.id);
          }
          return;
        }

        setPrivacyPolicyUrl(privacy);

        const targetProject =
          (initialProjectId ? loadedProjects.find((p) => p.id === initialProjectId) : null) ??
          loadedProjects[0] ??
          null;
        if (targetProject) {
          applyProjectDefaults(targetProject, privacy);
        }

        const firstPublishedSite = loadedSites.find((s) => s.isPublished) ?? null;
        if (firstPublishedSite) {
          setSelectedSiteId(firstPublishedSite.id);
          setWebsiteUrl(firstPublishedSite.url);
          if (firstPublishedSite.pixelId) setPixelId(firstPublishedSite.pixelId);
        }
      })
      .catch(() => {
        if (active) toast.error(dict.leadsMetaAds.assetsLoadError);
      })
      .finally(() => {
        if (active) setLoadingSources(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searchTimer = useRef<number | null>(null);
  useEffect(() => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    const q = geoQuery.trim();
    if (q.length < 2) {
      return;
    }
    searchTimer.current = window.setTimeout(() => {
      setGeoSearching(true);
      fetch(`/api/leads/meta-ads/geo?q=${encodeURIComponent(q)}`, { cache: "no-store" })
        .then(async (res) => {
          const json = (await res.json().catch(() => ({}))) as { locations?: MetaGeoLocation[] };
          if (res.ok) setGeoResults(json.locations ?? []);
        })
        .catch(() => {
          setGeoResults([]);
        })
        .finally(() => setGeoSearching(false));
    }, 350);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [geoQuery]);

  function toggleCreative(id: string) {
    setSelectedCreativeIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 5) return prev;
      return [...prev, id];
    });
  }

  function addLocation(loc: MetaGeoLocation) {
    setLocations((prev) => {
      if (prev.some((item) => item.key === loc.key && item.type === loc.type)) return prev;
      return [...prev, { ...loc, radius: loc.type === "city" ? Math.max(specialCategory ? 25 : 17, loc.radius ?? 25) : undefined }];
    });
    setGeoQuery("");
    setGeoResults([]);
  }

  function updateCityRadius(key: string, nextRadius: number) {
    const min = specialCategory ? 25 : 17;
    const clamped = Math.max(min, Math.min(80, Math.round(nextRadius)));
    setLocations((prev) => prev.map((loc) => (loc.key === key && loc.type === "city" ? { ...loc, radius: clamped } : loc)));
  }

  function validateStep(current: number): string | null {
    if (current === 1) {
      if (selectedCreativeIds.length === 0) return w.validationCreatives;
      const copyErr = validateAdCopyConfig(adCopyConfig);
      if (copyErr) return copyErr;
    }
    if (current === 2) {
      if (destinationType === "website") {
        try {
          const u = new URL(websiteUrl.trim());
          if (u.protocol !== "http:" && u.protocol !== "https:") return w.validationWebsite;
        } catch {
          return w.validationWebsite;
        }
      } else {
        const formErr = validateLeadFormConfig({
          leadFormConfig,
          privacyPolicyUrl,
        });
        if (formErr) return formErr;
      }
    }
    if (current === 3) {
      if (locations.length === 0) return w.geoEmptyError;
      if (needsEuDsa && !dsaCompany.trim()) return w.validationEuDsa;
    }
    if (current === 4) {
      const budgetNum = Number(dailyBudget.replace(",", "."));
      if (!Number.isFinite(budgetNum) || budgetNum <= 0) return w.validationBudget;
    }
    return null;
  }

  function goNext() {
    const err = validateStep(step);
    if (err) {
      toast.error(err);
      return;
    }
    setStep((prev) => (prev < 5 ? ((prev + 1) as 1 | 2 | 3 | 4 | 5) : prev));
  }

  function buildCampaignPayload() {
    const budgetNum = Number(dailyBudget.replace(",", "."));
    const specialAdCategory: MetaSpecialAdCategory = specialCategory ? "HOUSING" : "NONE";
    return {
      adProjectId: selectedProjectId || null,
      name: campaignName.trim() || selectedProject?.name || "Meta Ads Campaign",
      destinationType,
      destinationUrl: destinationType === "website" ? websiteUrl.trim() : null,
      pixelId: destinationType === "website" ? pixelId.trim() || null : null,
      privacyPolicyUrl: destinationType === "lead_form" ? privacyPolicyUrl.trim() : null,
      leadFormConfig:
        destinationType === "lead_form"
          ? normalizeLeadFormConfig({
              ...leadFormConfig,
              followUpActionUrl:
                leadFormConfig.thankYouWebsiteUrl.trim() ||
                websiteUrl.trim() ||
                privacyPolicyUrl.trim() ||
                defaultPrivacyUrl,
            })
          : {},
      adCopyConfig: normalizeAdCopyConfig(adCopyConfig),
      targetingConfig: {
        locations,
        ageMin,
        ageMax,
        gender,
        specialAdCategory,
        dsaBeneficiary: needsEuDsa ? dsaCompany.trim() : undefined,
        dsaPayor: needsEuDsa ? dsaCompany.trim() : undefined,
      },
      dailyBudgetMajor: budgetNum,
      creativeIds: selectedCreativeIds,
    };
  }

  async function handlePublish() {
    if (publishing) return;
    setPublishError(null);
    setPublishing(true);

    try {
      const payload = buildCampaignPayload();
      let campaignId = publishedCampaign?.id ?? "";

      if (!campaignId) {
        const draftRes = await fetch("/api/leads/meta-ads/campaigns", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const draftJson = (await draftRes.json().catch(() => ({}))) as {
          campaign?: MetaAdCampaignRecord;
          error?: string;
        };
        if (!draftRes.ok || !draftJson.campaign) {
          setPublishError(draftJson.error ?? w.publishedErrorTitle);
          return;
        }
        campaignId = draftJson.campaign.id;
        setPublishedCampaign(draftJson.campaign);
      } else if (
        (publishedCampaign?.status === "draft" || publishedCampaign?.status === "error") &&
        !publishedCampaign.metaAdsetId
      ) {
        const patchRes = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(campaignId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const patchJson = (await patchRes.json().catch(() => ({}))) as {
          campaign?: MetaAdCampaignRecord;
          error?: string;
        };
        if (!patchRes.ok || !patchJson.campaign) {
          setPublishError(patchJson.error ?? w.publishedErrorTitle);
          return;
        }
        setPublishedCampaign(patchJson.campaign);
      }

      const pubRes = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(campaignId)}/publish`, {
        method: "POST",
      });
      const pubJson = (await pubRes.json().catch(() => ({}))) as {
        campaign?: MetaAdCampaignRecord;
        error?: string;
      };
      if (!pubRes.ok || !pubJson.campaign) {
        setPublishedCampaign((prev) => (prev ? { ...prev, status: "error" } : prev));
        setPublishError(pubJson.error ?? w.publishedErrorTitle);
        return;
      }
      setPublishedCampaign(pubJson.campaign);
    } catch {
      setPublishError(w.publishedErrorTitle);
    } finally {
      setPublishing(false);
    }
  }

  async function handleLaunchNow() {
    if (!publishedCampaign) return;
    setActivating(true);
    try {
      const res = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(publishedCampaign.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? w.publishedErrorTitle);
        return;
      }
      toast.success(dict.leadsMetaAds.campaignActivatedToast);
      onCompleted();
    } finally {
      setActivating(false);
    }
  }

  const budgetNumber = Number(dailyBudget.replace(",", "."));
  const intlLocale = locale === "sk" ? "sk-SK" : locale === "en" ? "en-US" : "ru-RU";
  const weeklyEstimateFormatted = (() => {
    if (!Number.isFinite(budgetNumber) || budgetNumber <= 0) return "—";
    try {
      return new Intl.NumberFormat(intlLocale, {
        style: "currency",
        currency: connection.selectedCurrency || "EUR",
        maximumFractionDigits: isZeroDecimalCurrency(connection.selectedCurrency) ? 0 : 2,
      }).format(budgetNumber * 7);
    } catch {
      return `${(budgetNumber * 7).toFixed(0)} ${connection.selectedCurrency}`;
    }
  })();

  const stepsMeta = [
    { id: 1 as const, label: w.step1 },
    { id: 2 as const, label: w.step2 },
    { id: 3 as const, label: w.step3 },
    { id: 4 as const, label: w.step4 },
    { id: 5 as const, label: w.step5 },
  ];

  const isPublishedReady = publishedCampaign?.status === "paused_ready";

  return (
    <section className={cn(META_CARD_CLASS, "p-5 font-sans sm:p-6")}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 pb-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-neutral-100 text-neutral-900">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          <h2 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">
            {isEditing ? dict.leadsMetaAds.editWizardTitle : w.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={META_BTN_SECONDARY_SM}
        >
          <X className="size-3.5 text-neutral-500" aria-hidden="true" />
          <span>{w.close}</span>
        </button>
      </div>

      {/* Segmented step indicator */}
      <div className="mt-4 flex items-center gap-1 overflow-x-auto rounded-xl bg-neutral-100/80 p-1 scrollbar-none">
        {stepsMeta.map((s) => {
          const active = step === s.id;
          const done = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              disabled={publishing || isPublishedReady || s.id > step}
              onClick={() => setStep(s.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 font-sans text-xs transition-all",
                active
                  ? "bg-[#ffffff] font-semibold text-neutral-900 shadow-xs"
                  : done
                    ? "font-medium text-neutral-700 hover:text-neutral-900"
                    : "font-medium text-neutral-400",
              )}
            >
              <span
                className={cn(
                  "inline-flex size-4 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums",
                  active
                    ? "bg-neutral-900 text-[#ffffff]"
                    : done
                      ? "bg-neutral-200 text-neutral-700"
                      : "bg-neutral-200/70 text-neutral-400",
                )}
              >
                {done ? <Check className="size-2.5" strokeWidth={3} aria-hidden="true" /> : s.id}
              </span>
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      {loadingSources ? (
        <div className="flex items-center justify-center py-14 font-sans text-sm text-neutral-500">
          <Loader2 className="mr-2 size-4 animate-spin text-neutral-400" aria-hidden="true" />
          {dict.leadsMetaAds.loadingAssets}
        </div>
      ) : projects.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-neutral-200 bg-neutral-50/60 px-6 py-12 text-center">
          <p className="font-sans text-sm font-semibold text-neutral-900">{w.noProjectsTitle}</p>
          <p className="mx-auto mt-1.5 max-w-md font-sans text-xs leading-5 text-neutral-500">{w.noProjectsDesc}</p>
          <Link href="/ads/new" className={cn(META_BTN_PRIMARY_MD, "mt-5")}>
            <span>{w.noProjectsCta}</span>
            <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {/* STEP 1 */}
          {step === 1 ? (
            <div className="space-y-5">
              <div>
                <label className={META_LABEL_CLASS}>
                  {w.projectLabel}
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => {
                    const next = projects.find((p) => p.id === e.target.value);
                    if (next) applyProjectDefaults(next, defaultPrivacyUrl);
                  }}
                  className={META_INPUT_CLASS}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.creatives.length})
                    </option>
                  ))}
                </select>
              </div>

              {selectedProject ? (
                <div>
                  <label className={cn(META_LABEL_CLASS, "mb-2")}>
                    {w.creativesLabel}{" "}
                    <span className="tabular-nums text-neutral-500">({selectedCreativeIds.length}/5)</span>
                  </label>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                    {selectedProject.creatives.map((cr) => {
                      const picked = selectedCreativeIds.includes(cr.id);
                      return (
                        <button
                          key={cr.id}
                          type="button"
                          onClick={() => toggleCreative(cr.id)}
                          className={cn(
                            "group relative overflow-hidden rounded-xl border p-1.5 text-left transition-all",
                            picked
                              ? "border-neutral-900 bg-neutral-100 ring-1 ring-neutral-900"
                              : "border-neutral-200 bg-[#ffffff] hover:border-neutral-300",
                          )}
                        >
                          <div className="relative aspect-[4/5] w-full overflow-hidden rounded-lg bg-neutral-100">
                            <CreativeThumb creative={cr} />
                            <span className="absolute top-1.5 left-1.5 z-10 rounded-md bg-[#000000]/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#ffffff]">
                              {cr.aspectRatio}
                            </span>
                            <span
                              className={cn(
                                "absolute top-1.5 right-1.5 z-10 grid size-5 place-items-center rounded-full border",
                                picked
                                  ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                                  : "border-neutral-300 bg-[#ffffff]/90 text-transparent",
                              )}
                            >
                              <Check className="size-3" strokeWidth={3} aria-hidden="true" />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <MetaAdsCopyVariantsEditor value={adCopyConfig} onChange={setAdCopyConfig} />
            </div>
          ) : null}

          {/* STEP 2 */}
          {step === 2 ? (
            <div className="space-y-5">
              <p className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                {w.destTitle}
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setDestinationType("lead_form")}
                  className={cn(
                    "flex flex-col items-start rounded-2xl border p-4 text-left transition-all",
                    destinationType === "lead_form"
                      ? "border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900"
                      : "border-neutral-200 bg-[#ffffff] hover:border-neutral-300",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-sans text-sm font-semibold text-neutral-900">
                      <FileText className="size-4 text-neutral-700" strokeWidth={1.8} aria-hidden="true" />
                      {w.destLeadFormTitle}
                    </span>
                    <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5 font-sans text-[11px] font-medium text-neutral-700">
                      {w.destLeadFormBadge}
                    </span>
                  </div>
                  <p className="mt-1.5 font-sans text-xs leading-5 text-neutral-500">{w.destLeadFormDesc}</p>
                </button>

                <button
                  type="button"
                  onClick={() => setDestinationType("website")}
                  className={cn(
                    "flex flex-col items-start rounded-2xl border p-4 text-left transition-all",
                    destinationType === "website"
                      ? "border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900"
                      : "border-neutral-200 bg-[#ffffff] hover:border-neutral-300",
                  )}
                >
                  <span className="inline-flex items-center gap-2 font-sans text-sm font-semibold text-neutral-900">
                    <Globe className="size-4 text-neutral-700" strokeWidth={1.8} aria-hidden="true" />
                    {w.destWebsiteTitle}
                  </span>
                  <p className="mt-1.5 font-sans text-xs leading-5 text-neutral-500">{w.destWebsiteDesc}</p>
                </button>
              </div>

              {destinationType === "lead_form" ? (
                <MetaAdsLeadFormBuilder
                  value={leadFormConfig}
                  privacyPolicyUrl={privacyPolicyUrl}
                  onChange={setLeadFormConfig}
                  onPrivacyPolicyUrlChange={setPrivacyPolicyUrl}
                  pageName={connection.selectedPageName}
                  defaultPrivacyPolicyUrl={defaultPrivacyUrl}
                />
              ) : (
                <div className="space-y-4 rounded-2xl border border-neutral-200 bg-neutral-50/60 p-4 sm:p-5">
                  <div>
                    <label className={META_LABEL_CLASS}>
                      {w.siteSelectLabel}
                    </label>
                    <select
                      value={selectedSiteId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedSiteId(val);
                        const site = sites.find((s) => s.id === val);
                        if (site) {
                          setWebsiteUrl(site.url);
                          setPixelId(site.pixelId ?? connection.selectedPixelId ?? "");
                        }
                      }}
                      className={META_INPUT_CLASS}
                    >
                      <option value="">{w.siteManualOption}</option>
                      {sites.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.isPublished ? s.url : "draft"})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={META_LABEL_CLASS}>
                      {w.websiteUrlLabel}
                    </label>
                    <input
                      type="url"
                      value={websiteUrl}
                      onChange={(e) => setWebsiteUrl(e.target.value)}
                      placeholder={w.websiteUrlPlaceholder}
                      className={META_INPUT_CLASS}
                    />
                  </div>
                  {selectedSite?.pixelId ? (
                    <p className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-[#ffffff] px-3 py-1 font-sans text-xs font-medium text-neutral-700">
                      <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                      {w.pixelDetectedNote.replace("{pixel}", selectedSite.pixelId)}
                    </p>
                  ) : (
                    <div>
                      <label className={META_LABEL_CLASS}>
                        {w.pixelManualLabel}
                      </label>
                      <input
                        type="text"
                        value={pixelId}
                        onChange={(e) => setPixelId(e.target.value.replace(/\D/g, ""))}
                        placeholder="123456789012345"
                        className={cn(META_INPUT_CLASS, "tabular-nums")}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}

          {/* STEP 3 */}
          {step === 3 ? (
            <div className="space-y-5">
              <div className="relative">
                <label className={META_LABEL_CLASS}>
                  {w.geoSearchLabel}
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
                  <input
                    type="text"
                    value={geoQuery}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setGeoQuery(nextVal);
                      if (nextVal.trim().length < 2) setGeoResults([]);
                    }}
                    placeholder={w.geoSearchPlaceholder}
                    className={cn(META_INPUT_CLASS, "pl-10")}
                  />
                </div>
                {geoSearching ? (
                  <p className="mt-1.5 font-sans text-xs text-neutral-500">{w.geoSearching}</p>
                ) : null}
                {geoResults.length > 0 ? (
                  <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-neutral-200 bg-[#ffffff] py-1 shadow-lg">
                    {geoResults.map((loc) => (
                      <button
                        key={`${loc.type}-${loc.key}`}
                        type="button"
                        onClick={() => addLocation(loc)}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left font-sans text-xs transition-colors hover:bg-neutral-50"
                      >
                        <span className="font-medium text-neutral-900">
                          {loc.name}
                          {loc.region ? `, ${loc.region}` : ""}
                          {loc.country_name ? ` (${loc.country_name})` : ""}
                        </span>
                        <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] uppercase text-neutral-500">
                          {loc.type}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {locations.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {locations.map((loc) => (
                    <div
                      key={`${loc.type}-${loc.key}`}
                      className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-1.5 font-sans text-xs text-neutral-800"
                    >
                      <MapPin className="size-3.5 text-neutral-500" aria-hidden="true" />
                      <span className="font-medium">{loc.name}</span>
                      {loc.type === "city" ? (
                        <select
                          value={loc.radius ?? 25}
                          onChange={(e) => updateCityRadius(loc.key, Number(e.target.value))}
                          className="rounded-md border border-neutral-200 bg-[#ffffff] px-1.5 py-0.5 text-[11px] tabular-nums text-neutral-700"
                        >
                          {[25, 35, 50, 80].map((km) => (
                            <option key={km} value={km}>
                              {w.radiusLabel.replace("{km}", String(km))}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setLocations((prev) => prev.filter((item) => !(item.key === loc.key && item.type === loc.type)))}
                        className="text-neutral-400 transition-colors hover:text-rose-600"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.ageLabel} (min)
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={65}
                    disabled={specialCategory}
                    value={specialCategory ? 18 : ageMin}
                    onChange={(e) => setAgeMin(Math.max(18, Math.min(65, Number(e.target.value) || 18)))}
                    className={cn(META_INPUT_CLASS, "tabular-nums")}
                  />
                </div>
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.ageLabel} (max)
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={65}
                    disabled={specialCategory}
                    value={specialCategory ? 65 : ageMax}
                    onChange={(e) => setAgeMax(Math.max(18, Math.min(65, Number(e.target.value) || 65)))}
                    className={cn(META_INPUT_CLASS, "tabular-nums")}
                  />
                </div>
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.genderLabel}
                  </label>
                  <select
                    disabled={specialCategory}
                    value={specialCategory ? "all" : gender}
                    onChange={(e) => setGender(e.target.value as "all" | "female" | "male")}
                    className={META_INPUT_CLASS}
                  >
                    <option value="all">{w.genderAll}</option>
                    <option value="female">{w.genderFemale}</option>
                    <option value="male">{w.genderMale}</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-3 rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 font-sans text-xs">
                <input
                  type="checkbox"
                  checked={specialCategory}
                  onChange={(e) => setSpecialCategory(e.target.checked)}
                  className="mt-0.5 size-4 accent-neutral-900"
                />
                <span>
                  <span className="block font-medium text-neutral-900">{w.specialCategoryLabel}</span>
                  <span className="mt-0.5 block leading-5 text-neutral-500">{w.specialCategoryHint}</span>
                </span>
              </label>

              {needsEuDsa ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5">
                  <label className="mb-1.5 block font-sans text-xs font-medium text-amber-900">
                    {w.euDsaLabel}
                  </label>
                  <input
                    type="text"
                    value={dsaCompany}
                    onChange={(e) => setDsaCompany(e.target.value)}
                    placeholder={w.euDsaPlaceholder}
                    className={META_INPUT_CLASS}
                  />
                  <p className="mt-1.5 font-sans text-xs text-amber-800">{w.euDsaHint}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* STEP 4 */}
          {step === 4 ? (
            <div className="space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.campaignNameLabel}
                  </label>
                  <input
                    type="text"
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    className={META_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.dailyBudgetLabel.replace("{currency}", connection.selectedCurrency)}
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={isZeroDecimalCurrency(connection.selectedCurrency) ? 100 : 1}
                    value={dailyBudget}
                    onChange={(e) => setDailyBudget(e.target.value)}
                    className={cn(META_INPUT_CLASS, "tabular-nums")}
                  />
                  <p className="mt-1.5 font-sans text-xs tabular-nums text-neutral-500">
                    {w.weeklyEstimate.replace("{amount}", weeklyEstimateFormatted)}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4 sm:p-5">
                <p className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                  {w.summaryTitle}
                </p>
                {selectedProject ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {selectedProject.creatives
                      .filter((cr) => selectedCreativeIds.includes(cr.id))
                      .map((cr) => (
                        <div
                          key={cr.id}
                          className={cn(
                            "relative h-24 shrink-0 overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100",
                            cr.aspectRatio === "9:16" ? "aspect-[9/16]" : "aspect-[4/5]",
                          )}
                        >
                          <CreativeThumb creative={cr} />
                        </div>
                      ))}
                  </div>
                ) : null}
                <dl className="mt-4 grid gap-3 border-t border-neutral-200/70 pt-4 font-sans text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-neutral-500">{w.summaryProject}</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-neutral-900">
                      {selectedCreativeIds.length}
                    </dd>
                  </div>
                  {(() => {
                    const pCount = adCopyConfig.primaryTexts.filter((s) => s.trim()).length;
                    const hCount = adCopyConfig.headlines.filter((s) => s.trim()).length;
                    if (pCount <= 1 && hCount <= 1) return null;
                    return (
                      <div>
                        <dt className="text-neutral-500">{dict.leadsMetaAds.copyVariants.summaryLabel}</dt>
                        <dd className="mt-0.5 font-semibold text-neutral-900">
                          {dict.leadsMetaAds.copyVariants.summaryVariants
                            .replace("{texts}", String(pCount))
                            .replace("{headlines}", String(hCount))}
                        </dd>
                      </div>
                    );
                  })()}
                  <div>
                    <dt className="text-neutral-500">{w.summaryDest}</dt>
                    <dd className="mt-0.5 font-semibold text-neutral-900">
                      {destinationType === "lead_form" ? dict.leadsMetaAds.destLeadForm : dict.leadsMetaAds.destWebsite}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">{w.summaryGeo}</dt>
                    <dd className="mt-0.5 font-semibold text-neutral-900">
                      {locations.map((l) => l.name).join(", ")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">{w.summaryBudget}</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-neutral-900">
                      {dailyBudget} {connection.selectedCurrency} / day
                    </dd>
                  </div>
                </dl>
              </div>

              <div className={META_CALLOUT_CLASS}>
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-neutral-500" aria-hidden="true" />
                <span>{w.pausedSafetyNote}</span>
              </div>
            </div>
          ) : null}

          {/* STEP 5 */}
          {step === 5 ? (
            <div className="py-4">
              {publishing ? (
                <div className="flex flex-col items-center rounded-2xl border border-neutral-200 bg-neutral-50/70 px-6 py-12 text-center">
                  <Loader2 className="size-8 animate-spin text-neutral-800" aria-hidden="true" />
                  <p className="mt-4 font-sans text-base font-semibold tracking-tight text-neutral-900">
                    {w.publishingTitle}
                  </p>
                  <p className="mt-1.5 max-w-md font-sans text-xs leading-5 text-neutral-500">
                    {w.publishingDesc}
                  </p>
                </div>
              ) : isPublishedReady ? (
                <div className="flex flex-col items-center rounded-2xl border border-neutral-200 bg-neutral-50/60 px-6 py-10 text-center">
                  <span className="grid size-12 place-items-center rounded-2xl border border-neutral-200 bg-[#ffffff] text-neutral-900 shadow-xs">
                    <CheckCircle2 className="size-6" strokeWidth={1.9} aria-hidden="true" />
                  </span>
                  <p className="mt-4 font-sans text-lg font-semibold tracking-tight text-neutral-900">
                    {w.publishedTitle}
                  </p>
                  <p className="mt-1.5 max-w-md font-sans text-xs leading-5 text-neutral-500">
                    {w.publishedDesc}
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                    <button
                      type="button"
                      disabled={activating}
                      onClick={() => void handleLaunchNow()}
                      className={META_BTN_PRIMARY_MD}
                    >
                      {activating ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{w.publishedLaunchNow}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onCompleted}
                      className={META_BTN_SECONDARY_MD}
                    >
                      {w.publishedKeepPaused}
                    </button>
                    <a
                      href={buildMetaAdsManagerUrl(connection.selectedAdAccountId, publishedCampaign.metaCampaignId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={META_BTN_SECONDARY_MD}
                    >
                      <span>{dict.leadsMetaAds.openAdsManager}</span>
                      <ArrowUpRight className="size-3.5 text-neutral-500" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center rounded-2xl border border-neutral-200 bg-neutral-50/60 px-6 py-10 text-center">
                  {publishError ? (
                    <div className="mb-4 w-full max-w-lg rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-left font-sans text-xs leading-5 text-rose-700">
                      <p className="font-semibold">{w.publishedErrorTitle}</p>
                      <p className="mt-1">{publishError}</p>
                    </div>
                  ) : null}
                  <ShieldCheck className="size-9 text-neutral-700" strokeWidth={1.7} aria-hidden="true" />
                  <p className="mt-3 font-sans text-base font-semibold tracking-tight text-neutral-900">
                    {campaignName}
                  </p>
                  <p className="mt-1 max-w-md font-sans text-xs leading-5 text-neutral-500">
                    {w.pausedSafetyNote}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handlePublish()}
                    className={cn(META_BTN_PRIMARY_MD, "mt-5 px-6")}
                  >
                    {publishError ? dict.leadsMetaAds.retryPublishButton : w.publishButton}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {/* Footer nav */}
          {!isPublishedReady && !publishing ? (
            <div className="flex items-center justify-between border-t border-neutral-100 pt-4">
              <button
                type="button"
                disabled={step === 1}
                onClick={() => setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4 | 5) : prev))}
                className={META_BTN_SECONDARY_SM}
              >
                <ArrowLeft className="size-3.5 text-neutral-500" aria-hidden="true" />
                <span>{w.back}</span>
              </button>
              {step < 5 ? (
                <button
                  type="button"
                  onClick={goNext}
                  className={cn(META_BTN_PRIMARY_SM, "px-5")}
                >
                  <span>{w.next}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
