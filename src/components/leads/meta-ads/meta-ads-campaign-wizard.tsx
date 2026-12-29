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
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  CreativeThumb,
  META_AD_CTA_OPTIONS,
} from "@/components/leads/meta-ads/creative-thumb";
import { Button } from "@/components/ui/button";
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
  type MetaAdCampaignRecord,
  type MetaAdDestinationType,
  type MetaAdsConnectionSummary,
  type MetaGeoLocation,
  type MetaSpecialAdCategory,
} from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

type SourcesResponse = {
  projects: MetaAdSourceProject[];
  sites: MetaAdSourceSite[];
  defaultPrivacyPolicyUrl: string;
};

const fieldClass =
  "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";
const textareaClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2.5 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";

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
  const [primaryText, setPrimaryText] = useState(editingCampaign?.adCopyConfig.primaryText ?? "");
  const [adHeadline, setAdHeadline] = useState(editingCampaign?.adCopyConfig.headline ?? "");
  const [adDescription, setAdDescription] = useState(
    editingCampaign?.adCopyConfig.description ?? "",
  );
  const [ctaType, setCtaType] = useState(editingCampaign?.adCopyConfig.ctaType || "LEARN_MORE");

  // Step 2
  const [destinationType, setDestinationType] = useState<MetaAdDestinationType>(
    editingCampaign?.destinationType ?? "lead_form",
  );
  const [formHeadline, setFormHeadline] = useState(editingCampaign?.leadFormConfig.headline ?? "");
  const [formBulletsText, setFormBulletsText] = useState(
    (editingCampaign?.leadFormConfig.introBullets ?? []).join("\n"),
  );
  const [customQuestions, setCustomQuestions] = useState<string[]>(
    (editingCampaign?.leadFormConfig.questions ?? []).map((q) => q.label),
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
    setPrimaryText(proj.facebookSetup.primaryTexts[0] ?? "");
    setAdHeadline(proj.facebookSetup.headlines[0] ?? proj.name);
    setAdDescription(proj.facebookSetup.descriptions[0] ?? "");
    setFormHeadline(proj.leadForm.headline || proj.name);
    setFormBulletsText(proj.leadForm.welcomeBullets.join("\n"));
    setCustomQuestions(proj.leadForm.questions.slice(0, 2).map((q) => q.question));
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
      if (!primaryText.trim() || !adHeadline.trim()) return w.validationCopy;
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
        try {
          const u = new URL(privacyPolicyUrl.trim());
          if (u.protocol !== "http:" && u.protocol !== "https:") return w.validationPrivacy;
        } catch {
          return w.validationPrivacy;
        }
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
          ? {
              headline: formHeadline.trim(),
              introBullets: formBulletsText
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean)
                .slice(0, 4),
              questions: customQuestions
                .map((q) => q.trim())
                .filter(Boolean)
                .slice(0, 3)
                .map((label) => ({ label })),
              thankYouTitle: selectedProject?.leadForm.thankYouHeadline || undefined,
              thankYouBody: selectedProject?.leadForm.thankYouDescription || undefined,
              followUpActionUrl: websiteUrl.trim() || privacyPolicyUrl.trim() || defaultPrivacyUrl,
            }
          : {},
      adCopyConfig: {
        primaryText: primaryText.trim(),
        headline: adHeadline.trim(),
        description: adDescription.trim(),
        ctaType,
      },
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
    <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 pb-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl border border-gray-200 bg-neutral-50 text-gray-800">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          <h2 className="font-sans text-[18px] font-semibold tracking-[-0.01em] text-gray-900">
            {isEditing ? dict.leadsMetaAds.editWizardTitle : w.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-gray-600 hover:bg-neutral-50 hover:text-gray-900"
        >
          <X className="size-3.5" />
          <span>{w.close}</span>
        </button>
      </div>

      {/* Step indicator */}
      <div className="mt-4 flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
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
                "inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "border-gray-900 bg-gray-900 text-[#ffffff]"
                  : done
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-gray-200 bg-neutral-50 text-gray-500",
              )}
            >
              <span className="font-semibold tabular-nums">{done ? "✓" : s.id}</span>
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      {loadingSources ? (
        <div className="flex items-center justify-center py-14 text-sm text-gray-500">
          <Loader2 className="mr-2 size-4 animate-spin" />
          {dict.leadsMetaAds.loadingAssets}
        </div>
      ) : projects.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-gray-200 bg-neutral-50/60 px-6 py-12 text-center">
          <p className="text-[16px] font-semibold text-gray-900">{w.noProjectsTitle}</p>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] text-gray-500">{w.noProjectsDesc}</p>
          <Link
            href="/ads/new"
            className="mt-5 inline-flex h-10 items-center gap-1.5 rounded-xl border border-strike bg-strike px-5 text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
          >
            <span>{w.noProjectsCta}</span>
            <ArrowUpRight className="size-4" />
          </Link>
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {/* STEP 1 */}
          {step === 1 ? (
            <div className="space-y-5">
              <div>
                <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                  {w.projectLabel}
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => {
                    const next = projects.find((p) => p.id === e.target.value);
                    if (next) applyProjectDefaults(next, defaultPrivacyUrl);
                  }}
                  className={fieldClass}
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
                  <label className="mb-2 block text-[13px] font-semibold text-gray-900">
                    {w.creativesLabel} ({selectedCreativeIds.length}/5)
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
                              ? "border-gray-900 bg-neutral-100 ring-1 ring-gray-900"
                              : "border-gray-200 bg-[#ffffff] hover:border-gray-300",
                          )}
                        >
                          <div className="relative aspect-[4/5] w-full overflow-hidden rounded-lg bg-neutral-100">
                            <CreativeThumb creative={cr} />
                            <span className="absolute top-1.5 left-1.5 z-10 rounded-md bg-[#000000]/70 px-1.5 py-0.5 text-[10px] font-semibold text-[#ffffff]">
                              {cr.aspectRatio}
                            </span>
                            <span
                              className={cn(
                                "absolute top-1.5 right-1.5 z-10 grid size-5 place-items-center rounded-full border",
                                picked
                                  ? "border-gray-900 bg-gray-900 text-[#ffffff]"
                                  : "border-gray-300 bg-[#ffffff]/90 text-transparent",
                              )}
                            >
                              <Check className="size-3" strokeWidth={3} />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                    {w.primaryTextLabel}
                  </label>
                  <textarea
                    rows={3}
                    value={primaryText}
                    onChange={(e) => setPrimaryText(e.target.value)}
                    className={textareaClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                    {w.headlineLabel}
                  </label>
                  <input
                    type="text"
                    value={adHeadline}
                    onChange={(e) => setAdHeadline(e.target.value)}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                    {w.ctaLabel}
                  </label>
                  <select
                    value={ctaType}
                    onChange={(e) => setCtaType(e.target.value)}
                    className={fieldClass}
                  >
                    {META_AD_CTA_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                    {w.descriptionLabel}
                  </label>
                  <input
                    type="text"
                    value={adDescription}
                    onChange={(e) => setAdDescription(e.target.value)}
                    className={fieldClass}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {/* STEP 2 */}
          {step === 2 ? (
            <div className="space-y-5">
              <p className="text-[14px] font-semibold text-gray-900">{w.destTitle}</p>
              <div className="grid gap-3 md:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setDestinationType("lead_form")}
                  className={cn(
                    "flex flex-col items-start rounded-2xl border p-4 text-left transition-all",
                    destinationType === "lead_form"
                      ? "border-gray-900 bg-neutral-50 ring-1 ring-gray-900"
                      : "border-gray-200 bg-[#ffffff] hover:border-gray-300",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-gray-900">
                      <FileText className="size-4 text-gray-700" />
                      {w.destLeadFormTitle}
                    </span>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                      {w.destLeadFormBadge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-gray-500">{w.destLeadFormDesc}</p>
                </button>

                <button
                  type="button"
                  onClick={() => setDestinationType("website")}
                  className={cn(
                    "flex flex-col items-start rounded-2xl border p-4 text-left transition-all",
                    destinationType === "website"
                      ? "border-gray-900 bg-neutral-50 ring-1 ring-gray-900"
                      : "border-gray-200 bg-[#ffffff] hover:border-gray-300",
                  )}
                >
                  <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-gray-900">
                    <Globe className="size-4 text-gray-700" />
                    {w.destWebsiteTitle}
                  </span>
                  <p className="mt-1.5 text-xs leading-5 text-gray-500">{w.destWebsiteDesc}</p>
                </button>
              </div>

              {destinationType === "lead_form" ? (
                <div className="space-y-4 rounded-2xl border border-gray-200 bg-neutral-50/60 p-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {w.formHeadlineLabel}
                    </label>
                    <input
                      type="text"
                      value={formHeadline}
                      onChange={(e) => setFormHeadline(e.target.value)}
                      className={fieldClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {w.formBulletsLabel}
                    </label>
                    <textarea
                      rows={3}
                      value={formBulletsText}
                      onChange={(e) => setFormBulletsText(e.target.value)}
                      className={textareaClass}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-gray-700">{w.formQuestionsLabel}</label>
                      {customQuestions.length < 3 ? (
                        <button
                          type="button"
                          onClick={() => setCustomQuestions((prev) => [...prev, ""])}
                          className="inline-flex items-center gap-1 text-xs font-medium text-gray-700 hover:text-gray-900"
                        >
                          <Plus className="size-3.5" />
                          Add
                        </button>
                      ) : null}
                    </div>
                    {customQuestions.map((q, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={q}
                          placeholder={w.formQuestionPlaceholder}
                          onChange={(e) =>
                            setCustomQuestions((prev) => prev.map((item, i) => (i === idx ? e.target.value : item)))
                          }
                          className={fieldClass}
                        />
                        <button
                          type="button"
                          onClick={() => setCustomQuestions((prev) => prev.filter((_, i) => i !== idx))}
                          className="grid size-10 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-500 hover:text-rose-600"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {w.formPrivacyLabel}
                    </label>
                    <input
                      type="url"
                      value={privacyPolicyUrl}
                      onChange={(e) => setPrivacyPolicyUrl(e.target.value)}
                      placeholder="https://www.strikeplatform.io/privacy"
                      className={fieldClass}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-4 rounded-2xl border border-gray-200 bg-neutral-50/60 p-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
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
                      className={fieldClass}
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
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {w.websiteUrlLabel}
                    </label>
                    <input
                      type="url"
                      value={websiteUrl}
                      onChange={(e) => setWebsiteUrl(e.target.value)}
                      placeholder={w.websiteUrlPlaceholder}
                      className={fieldClass}
                    />
                  </div>
                  {selectedSite?.pixelId ? (
                    <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="size-3.5" />
                      {w.pixelDetectedNote.replace("{pixel}", selectedSite.pixelId)}
                    </p>
                  ) : (
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                        {w.pixelManualLabel}
                      </label>
                      <input
                        type="text"
                        value={pixelId}
                        onChange={(e) => setPixelId(e.target.value.replace(/\D/g, ""))}
                        placeholder="123456789012345"
                        className={fieldClass}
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
                <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                  {w.geoSearchLabel}
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={geoQuery}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setGeoQuery(nextVal);
                      if (nextVal.trim().length < 2) setGeoResults([]);
                    }}
                    placeholder={w.geoSearchPlaceholder}
                    className={cn(fieldClass, "pl-9")}
                  />
                </div>
                {geoSearching ? (
                  <p className="mt-1.5 text-xs text-gray-500">{w.geoSearching}</p>
                ) : null}
                {geoResults.length > 0 ? (
                  <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-gray-200 bg-[#ffffff] py-1 shadow-lg">
                    {geoResults.map((loc) => (
                      <button
                        key={`${loc.type}-${loc.key}`}
                        type="button"
                        onClick={() => addLocation(loc)}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs hover:bg-neutral-50"
                      >
                        <span className="font-medium text-gray-900">
                          {loc.name}
                          {loc.region ? `, ${loc.region}` : ""}
                          {loc.country_name ? ` (${loc.country_name})` : ""}
                        </span>
                        <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] uppercase text-gray-500">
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
                      className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-neutral-50 px-3 py-1.5 text-xs text-gray-800"
                    >
                      <MapPin className="size-3.5 text-gray-500" />
                      <span className="font-medium">{loc.name}</span>
                      {loc.type === "city" ? (
                        <select
                          value={loc.radius ?? 25}
                          onChange={(e) => updateCityRadius(loc.key, Number(e.target.value))}
                          className="rounded-md border border-gray-200 bg-[#ffffff] px-1.5 py-0.5 text-[11px] text-gray-700"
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
                        className="text-gray-400 hover:text-rose-600"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                    {w.ageLabel} (min)
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={65}
                    disabled={specialCategory}
                    value={specialCategory ? 18 : ageMin}
                    onChange={(e) => setAgeMin(Math.max(18, Math.min(65, Number(e.target.value) || 18)))}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                    {w.ageLabel} (max)
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={65}
                    disabled={specialCategory}
                    value={specialCategory ? 65 : ageMax}
                    onChange={(e) => setAgeMax(Math.max(18, Math.min(65, Number(e.target.value) || 65)))}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                    {w.genderLabel}
                  </label>
                  <select
                    disabled={specialCategory}
                    value={specialCategory ? "all" : gender}
                    onChange={(e) => setGender(e.target.value as "all" | "female" | "male")}
                    className={fieldClass}
                  >
                    <option value="all">{w.genderAll}</option>
                    <option value="female">{w.genderFemale}</option>
                    <option value="male">{w.genderMale}</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-neutral-50/60 p-3.5 text-xs">
                <input
                  type="checkbox"
                  checked={specialCategory}
                  onChange={(e) => setSpecialCategory(e.target.checked)}
                  className="mt-0.5 size-4"
                />
                <span>
                  <span className="block font-semibold text-gray-900">{w.specialCategoryLabel}</span>
                  <span className="mt-0.5 block text-gray-500">{w.specialCategoryHint}</span>
                </span>
              </label>

              {needsEuDsa ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5">
                  <label className="mb-1.5 block text-xs font-semibold text-amber-900">
                    {w.euDsaLabel}
                  </label>
                  <input
                    type="text"
                    value={dsaCompany}
                    onChange={(e) => setDsaCompany(e.target.value)}
                    placeholder={w.euDsaPlaceholder}
                    className={fieldClass}
                  />
                  <p className="mt-1 text-[11.5px] text-amber-800">{w.euDsaHint}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* STEP 4 */}
          {step === 4 ? (
            <div className="space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                    {w.campaignNameLabel}
                  </label>
                  <input
                    type="text"
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
                    {w.dailyBudgetLabel.replace("{currency}", connection.selectedCurrency)}
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={isZeroDecimalCurrency(connection.selectedCurrency) ? 100 : 1}
                    value={dailyBudget}
                    onChange={(e) => setDailyBudget(e.target.value)}
                    className={fieldClass}
                  />
                  <p className="mt-1 text-xs text-gray-500">
                    {w.weeklyEstimate.replace("{amount}", weeklyEstimateFormatted)}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-gray-200 bg-neutral-50/70 p-4">
                <p className="text-[13px] font-semibold text-gray-900">{w.summaryTitle}</p>
                {selectedProject ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {selectedProject.creatives
                      .filter((cr) => selectedCreativeIds.includes(cr.id))
                      .map((cr) => (
                        <div
                          key={cr.id}
                          className={cn(
                            "relative h-24 shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-neutral-100",
                            cr.aspectRatio === "9:16" ? "aspect-[9/16]" : "aspect-[4/5]",
                          )}
                        >
                          <CreativeThumb creative={cr} />
                        </div>
                      ))}
                  </div>
                ) : null}
                <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-gray-500">{w.summaryProject}</dt>
                    <dd className="font-semibold text-gray-900">{selectedCreativeIds.length}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">{w.summaryDest}</dt>
                    <dd className="font-semibold text-gray-900">
                      {destinationType === "lead_form" ? dict.leadsMetaAds.destLeadForm : dict.leadsMetaAds.destWebsite}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">{w.summaryGeo}</dt>
                    <dd className="font-semibold text-gray-900">
                      {locations.map((l) => l.name).join(", ")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">{w.summaryBudget}</dt>
                    <dd className="font-semibold text-gray-900">
                      {dailyBudget} {connection.selectedCurrency} / day
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-3 text-xs leading-5 text-emerald-800">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <span>{w.pausedSafetyNote}</span>
              </div>
            </div>
          ) : null}

          {/* STEP 5 */}
          {step === 5 ? (
            <div className="py-4">
              {publishing ? (
                <div className="flex flex-col items-center rounded-2xl border border-gray-200 bg-neutral-50/70 px-6 py-12 text-center">
                  <Loader2 className="size-8 animate-spin text-gray-800" />
                  <p className="mt-4 text-[16px] font-semibold text-gray-900">{w.publishingTitle}</p>
                  <p className="mt-1.5 max-w-md text-[13px] leading-5 text-gray-500">{w.publishingDesc}</p>
                </div>
              ) : isPublishedReady ? (
                <div className="flex flex-col items-center rounded-2xl border border-emerald-200 bg-emerald-50/70 px-6 py-10 text-center">
                  <CheckCircle2 className="size-10 text-emerald-600" />
                  <p className="mt-3 text-[18px] font-semibold text-gray-900">{w.publishedTitle}</p>
                  <p className="mt-1.5 max-w-md text-[13px] leading-5 text-gray-600">{w.publishedDesc}</p>
                  <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                    <Button
                      type="button"
                      disabled={activating}
                      onClick={() => void handleLaunchNow()}
                      className="h-10 rounded-xl border border-strike bg-strike px-5 font-sans text-[13.5px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                    >
                      {activating ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Play className="mr-1.5 size-4" />}
                      {w.publishedLaunchNow}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={onCompleted}
                      className="h-10 rounded-xl border-gray-300 bg-[#ffffff] px-4 text-[13px] font-medium text-gray-800 hover:bg-neutral-50"
                    >
                      {w.publishedKeepPaused}
                    </Button>
                    <a
                      href={buildMetaAdsManagerUrl(connection.selectedAdAccountId, publishedCampaign.metaCampaignId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 items-center gap-1 rounded-xl border border-gray-300 bg-[#ffffff] px-4 text-[13px] font-medium text-gray-800 hover:bg-neutral-50"
                    >
                      <span>{dict.leadsMetaAds.openAdsManager}</span>
                      <ArrowUpRight className="size-3.5" />
                    </a>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center rounded-2xl border border-gray-200 bg-neutral-50/60 px-6 py-10 text-center">
                  {publishError ? (
                    <div className="mb-4 w-full max-w-lg rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-left text-xs leading-5 text-rose-700">
                      <p className="font-semibold">{w.publishedErrorTitle}</p>
                      <p className="mt-1">{publishError}</p>
                    </div>
                  ) : null}
                  <ShieldCheck className="size-9 text-gray-700" />
                  <p className="mt-3 text-[16px] font-semibold text-gray-900">{campaignName}</p>
                  <p className="mt-1 max-w-md text-xs leading-5 text-gray-500">{w.pausedSafetyNote}</p>
                  <Button
                    type="button"
                    onClick={() => void handlePublish()}
                    className="mt-5 h-11 rounded-xl border border-strike bg-strike px-6 font-sans text-[14px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                  >
                    {publishError ? dict.leadsMetaAds.retryPublishButton : w.publishButton}
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          {/* Footer nav */}
          {!isPublishedReady && !publishing ? (
            <div className="flex items-center justify-between border-t border-gray-200/80 pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={step === 1}
                onClick={() => setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4 | 5) : prev))}
                className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-4 text-xs font-medium text-gray-700 hover:bg-neutral-50 disabled:opacity-40"
              >
                <ArrowLeft className="mr-1.5 size-3.5" />
                {w.back}
              </Button>
              {step < 5 ? (
                <Button
                  type="button"
                  onClick={goNext}
                  className="h-9 rounded-xl border border-strike bg-strike px-5 font-sans text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                >
                  {w.next}
                  <ArrowRight className="ml-1.5 size-3.5" />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
