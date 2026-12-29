"use client";

import {
  Check,
  Info,
  Loader2,
  MapPin,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  CreativeThumb,
  META_AD_CTA_OPTIONS,
} from "@/components/leads/meta-ads/creative-thumb";
import { MetaAdsLeadFormBuilder } from "@/components/leads/meta-ads/meta-ads-lead-form-builder";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { MetaAdSourceProject } from "@/lib/meta/ads-campaign-server";
import {
  fromMinorCurrencyUnits,
  isEuLocation,
  isZeroDecimalCurrency,
  normalizeLeadFormConfig,
  validateLeadFormConfig,
  type MetaAdCampaignRecord,
  type MetaAdsConnectionSummary,
  type MetaGeoLocation,
  type NormalizedMetaLeadFormConfig,
} from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

const fieldClass =
  "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike disabled:bg-neutral-100 disabled:text-gray-500";
const textareaClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2.5 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";

export function MetaAdsCampaignEditDialog({
  campaign,
  connection,
  onClose,
  onSaved,
}: {
  campaign: MetaAdCampaignRecord;
  connection: MetaAdsConnectionSummary;
  onClose: () => void;
  onSaved: (updated: MetaAdCampaignRecord) => void;
}) {
  const { dict } = useI18n();
  const d = dict.leadsMetaAds.editDialog;
  const w = dict.leadsMetaAds.wizard;

  const specialCategory = campaign.targetingConfig.specialAdCategory ?? "NONE";
  const hasSpecialCategory =
    specialCategory === "HOUSING" ||
    specialCategory === "CREDIT" ||
    specialCategory === "EMPLOYMENT";

  const [name, setName] = useState(campaign.name);
  const [dailyBudget, setDailyBudget] = useState(
    String(fromMinorCurrencyUnits(campaign.dailyBudgetMinor, campaign.currency)),
  );

  // Audience & Geo
  const [geoQuery, setGeoQuery] = useState("");
  const [geoResults, setGeoResults] = useState<MetaGeoLocation[]>([]);
  const [geoSearching, setGeoSearching] = useState(false);
  const [locations, setLocations] = useState<MetaGeoLocation[]>(
    campaign.targetingConfig.locations ?? [],
  );
  const [ageMin, setAgeMin] = useState(
    hasSpecialCategory ? 18 : (campaign.targetingConfig.ageMin ?? 18),
  );
  const [ageMax, setAgeMax] = useState(
    hasSpecialCategory ? 65 : (campaign.targetingConfig.ageMax ?? 65),
  );
  const [gender, setGender] = useState<"all" | "female" | "male">(
    hasSpecialCategory ? "all" : (campaign.targetingConfig.gender ?? "all"),
  );
  const [dsaCompany, setDsaCompany] = useState(
    campaign.targetingConfig.dsaBeneficiary ||
      campaign.targetingConfig.dsaPayor ||
      connection.defaultDsaBeneficiary ||
      connection.defaultDsaPayor ||
      "",
  );

  // Creative & Copy
  const [primaryText, setPrimaryText] = useState(campaign.adCopyConfig.primaryText ?? "");
  const [adHeadline, setAdHeadline] = useState(campaign.adCopyConfig.headline ?? "");
  const [adDescription, setAdDescription] = useState(campaign.adCopyConfig.description ?? "");
  const [ctaType, setCtaType] = useState(campaign.adCopyConfig.ctaType || "LEARN_MORE");
  const [websiteUrl, setWebsiteUrl] = useState(campaign.destinationUrl ?? "");
  const [selectedCreativeIds, setSelectedCreativeIds] = useState<string[]>(
    campaign.creativeIds ?? [],
  );

  // Lead Form (for destination_type === "lead_form")
  const [leadFormConfig, setLeadFormConfig] = useState<NormalizedMetaLeadFormConfig>(() =>
    normalizeLeadFormConfig(campaign.leadFormConfig),
  );
  const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState(
    campaign.privacyPolicyUrl ?? "https://www.strikeplatform.io/privacy",
  );

  const [projects, setProjects] = useState<MetaAdSourceProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const needsEuDsa = isEuLocation(locations);

  const linkedProject = useMemo(() => {
    if (campaign.adProjectId) {
      return projects.find((p) => p.id === campaign.adProjectId) ?? null;
    }
    return (
      projects.find((p) =>
        p.creatives.some((c) => campaign.creativeIds.includes(c.id)),
      ) ?? null
    );
  }, [projects, campaign.adProjectId, campaign.creativeIds]);

  useEffect(() => {
    let active = true;
    fetch("/api/leads/meta-ads/sources", { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { projects?: MetaAdSourceProject[] };
        if (active && res.ok) setProjects(json.projects ?? []);
      })
      .catch(() => {
        // Non-blocking: user can still edit copy, budget, geo, and existing selected creatives.
      })
      .finally(() => {
        if (active) setLoadingProjects(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saving, onClose]);

  const searchTimer = useRef<number | null>(null);
  useEffect(() => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    const q = geoQuery.trim();
    if (q.length < 2) return;
    searchTimer.current = window.setTimeout(() => {
      setGeoSearching(true);
      fetch(`/api/leads/meta-ads/geo?q=${encodeURIComponent(q)}`, { cache: "no-store" })
        .then(async (res) => {
          const json = (await res.json().catch(() => ({}))) as { locations?: MetaGeoLocation[] };
          if (res.ok) setGeoResults(json.locations ?? []);
        })
        .catch(() => setGeoResults([]))
        .finally(() => setGeoSearching(false));
    }, 350);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [geoQuery]);

  function addLocation(loc: MetaGeoLocation) {
    setLocations((prev) => {
      if (prev.some((item) => item.key === loc.key && item.type === loc.type)) return prev;
      return [
        ...prev,
        {
          ...loc,
          radius:
            loc.type === "city"
              ? Math.max(hasSpecialCategory ? 25 : 17, loc.radius ?? 25)
              : undefined,
        },
      ];
    });
    setGeoQuery("");
    setGeoResults([]);
  }

  function updateCityRadius(key: string, nextRadius: number) {
    const min = hasSpecialCategory ? 25 : 17;
    const clamped = Math.max(min, Math.min(80, Math.round(nextRadius)));
    setLocations((prev) =>
      prev.map((loc) =>
        loc.key === key && loc.type === "city" ? { ...loc, radius: clamped } : loc,
      ),
    );
  }

  function toggleCreative(id: string) {
    setSelectedCreativeIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 5) return prev;
      return [...prev, id];
    });
  }

  async function handleSave() {
    setSaveError(null);
    const trimmedName = name.trim();
    const budgetNum = Number(dailyBudget.replace(",", "."));
    if (!trimmedName) {
      setSaveError(d.saveError);
      return;
    }
    if (!Number.isFinite(budgetNum) || budgetNum <= 0) {
      setSaveError(w.validationBudget);
      return;
    }
    if (locations.length === 0) {
      setSaveError(w.geoEmptyError);
      return;
    }
    if (needsEuDsa && !dsaCompany.trim()) {
      setSaveError(w.validationEuDsa);
      return;
    }
    if (!primaryText.trim() || !adHeadline.trim()) {
      setSaveError(w.validationCopy);
      return;
    }
    if (selectedCreativeIds.length === 0) {
      setSaveError(w.validationCreatives);
      return;
    }
    if (campaign.destinationType === "website") {
      try {
        const u = new URL(websiteUrl.trim());
        if (u.protocol !== "http:" && u.protocol !== "https:") {
          setSaveError(w.validationWebsite);
          return;
        }
      } catch {
        setSaveError(w.validationWebsite);
        return;
      }
    } else {
      const formErr = validateLeadFormConfig({
        leadFormConfig,
        privacyPolicyUrl,
      });
      if (formErr) {
        setSaveError(formErr);
        return;
      }
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/leads/meta-ads/campaigns/${encodeURIComponent(campaign.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editPublished: true,
          name: trimmedName,
          dailyBudgetMajor: budgetNum,
          ...(campaign.destinationType === "website" ? { destinationUrl: websiteUrl.trim() } : {}),
          adCopyConfig: {
            primaryText: primaryText.trim(),
            headline: adHeadline.trim(),
            description: adDescription.trim(),
            ctaType,
          },
          targetingConfig: {
            locations,
            ageMin: hasSpecialCategory ? 18 : ageMin,
            ageMax: hasSpecialCategory ? 65 : ageMax,
            gender: hasSpecialCategory ? "all" : gender,
            specialAdCategory: specialCategory,
            ...(needsEuDsa
              ? { dsaBeneficiary: dsaCompany.trim(), dsaPayor: dsaCompany.trim() }
              : {}),
          },
          creativeIds: selectedCreativeIds,
          ...(campaign.destinationType === "lead_form"
            ? {
                leadFormConfig: normalizeLeadFormConfig({
                  ...leadFormConfig,
                  followUpActionUrl:
                    leadFormConfig.thankYouWebsiteUrl.trim() ||
                    privacyPolicyUrl.trim(),
                }),
                privacyPolicyUrl: privacyPolicyUrl.trim(),
              }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        campaign?: MetaAdCampaignRecord;
        error?: string;
      };
      if (!res.ok || !json.campaign) {
        setSaveError(json.error ?? d.saveError);
        return;
      }
      toast.success(d.savedToast);
      onSaved(json.campaign);
    } catch {
      setSaveError(d.saveError);
    } finally {
      setSaving(false);
    }
  }

  const statusCls =
    campaign.status === "active"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : "border-amber-200 bg-amber-50 text-amber-800";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meta-ads-edit-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-[#ffffff] shadow-xl">
        {/* Fixed header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-200 bg-[#ffffff] px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="meta-ads-edit-dialog-title"
                className="font-sans text-[18px] font-semibold tracking-[-0.01em] text-gray-900"
              >
                {d.title}
              </h2>
              <span
                className={cn(
                  "inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium",
                  statusCls,
                )}
              >
                {dict.leadsMetaAds.statusLabels[campaign.status]}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label={d.cancelButton}
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:bg-neutral-50 hover:text-gray-900 disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          <div className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-neutral-50/90 px-3.5 py-2.5 text-xs leading-5 text-gray-600">
            <Info className="mt-0.5 size-4 shrink-0 text-gray-500" />
            <span>{d.immutableNotice}</span>
          </div>

          <div className="mt-5 space-y-6">
          {/* Block 1: Basics & Budget */}
          <div className="space-y-3">
            <h3 className="font-sans text-[14px] font-semibold text-gray-900">
              {d.sectionBasics}
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                  {w.campaignNameLabel}
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClass}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                  {w.dailyBudgetLabel.replace("{currency}", campaign.currency)}
                </label>
                <input
                  type="number"
                  min={1}
                  step={isZeroDecimalCurrency(campaign.currency) ? 100 : 1}
                  value={dailyBudget}
                  onChange={(e) => setDailyBudget(e.target.value)}
                  className={fieldClass}
                />
              </div>
            </div>
          </div>

          {/* Block 2: Audience & Geo */}
          <div className="space-y-3 border-t border-gray-200/80 pt-5">
            <h3 className="font-sans text-[14px] font-semibold text-gray-900">
              {d.sectionAudience}
            </h3>

            <div className="relative">
              <label className="mb-1.5 block text-xs font-semibold text-gray-700">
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
                <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-gray-200 bg-[#ffffff] py-1 shadow-lg">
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
                        {(hasSpecialCategory ? [25, 35, 50, 80] : [17, 25, 35, 50, 80]).map((km) => (
                          <option key={km} value={km}>
                            {w.radiusLabel.replace("{km}", String(km))}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        setLocations((prev) =>
                          prev.filter((item) => !(item.key === loc.key && item.type === loc.type)),
                        )
                      }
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
                  disabled={hasSpecialCategory}
                  value={hasSpecialCategory ? 18 : ageMin}
                  onChange={(e) =>
                    setAgeMin(Math.max(18, Math.min(65, Number(e.target.value) || 18)))
                  }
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
                  disabled={hasSpecialCategory}
                  value={hasSpecialCategory ? 65 : ageMax}
                  onChange={(e) =>
                    setAgeMax(Math.max(18, Math.min(65, Number(e.target.value) || 65)))
                  }
                  className={fieldClass}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                  {w.genderLabel}
                </label>
                <select
                  disabled={hasSpecialCategory}
                  value={hasSpecialCategory ? "all" : gender}
                  onChange={(e) => setGender(e.target.value as "all" | "female" | "male")}
                  className={fieldClass}
                >
                  <option value="all">{w.genderAll}</option>
                  <option value="female">{w.genderFemale}</option>
                  <option value="male">{w.genderMale}</option>
                </select>
              </div>
            </div>

            {hasSpecialCategory ? (
              <p className="text-xs text-gray-500">{d.specialCategoryLockedHint}</p>
            ) : null}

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

          {/* Block 3: Copy & Creatives */}
          <div className="space-y-4 border-t border-gray-200/80 pt-5">
            <h3 className="font-sans text-[14px] font-semibold text-gray-900">
              {d.sectionCreative}
            </h3>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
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
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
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
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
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
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                  {w.descriptionLabel}
                </label>
                <input
                  type="text"
                  value={adDescription}
                  onChange={(e) => setAdDescription(e.target.value)}
                  className={fieldClass}
                />
              </div>
              {campaign.destinationType === "website" ? (
                <div className="sm:col-span-2">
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
              ) : null}
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold text-gray-700">
                {w.creativesLabel} ({selectedCreativeIds.length}/5)
              </label>
              {loadingProjects ? (
                <div className="flex items-center gap-2 py-4 text-xs text-gray-500">
                  <Loader2 className="size-3.5 animate-spin" />
                  {dict.leadsMetaAds.loadingAssets}
                </div>
              ) : linkedProject && linkedProject.creatives.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                  {linkedProject.creatives.map((cr) => {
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
              ) : (
                <p className="rounded-xl border border-dashed border-gray-200 bg-neutral-50/70 px-3.5 py-3 text-xs text-gray-500">
                  {d.noProjectCreativesNote}
                </p>
              )}
            </div>
          </div>

          {/* Block 4: Lead Form (for lead_form campaigns) */}
          {campaign.destinationType === "lead_form" ? (
            <div className="space-y-3 border-t border-gray-200/80 pt-5">
              <h3 className="font-sans text-[14px] font-semibold text-gray-900">
                {d.sectionLeadForm}
              </h3>
              <p className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                {d.leadFormVersioningNote}
              </p>
              <MetaAdsLeadFormBuilder
                value={leadFormConfig}
                privacyPolicyUrl={privacyPolicyUrl}
                onChange={setLeadFormConfig}
                onPrivacyPolicyUrlChange={setPrivacyPolicyUrl}
                pageName={connection.selectedPageName}
                defaultPrivacyPolicyUrl="https://www.strikeplatform.io/privacy"
              />
            </div>
          ) : null}
        </div>

          {saveError ? (
            <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-5 text-rose-700">
              {saveError}
            </div>
          ) : null}
        </div>

        {/* Fixed footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-gray-200 bg-[#ffffff] px-5 py-3.5 sm:px-6">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-4 text-xs font-medium text-gray-700 hover:bg-neutral-50"
          >
            {d.cancelButton}
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-9 rounded-xl border border-strike bg-strike px-5 font-sans text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d] disabled:opacity-60"
          >
            {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
            {saving ? d.savingButton : d.saveButton}
          </Button>
        </div>
      </div>
    </div>
  );
}
