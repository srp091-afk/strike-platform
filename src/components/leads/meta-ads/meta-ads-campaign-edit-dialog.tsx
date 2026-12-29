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

import { CreativeThumb } from "@/components/leads/meta-ads/creative-thumb";
import { MetaAdsCopyVariantsEditor } from "@/components/leads/meta-ads/meta-ads-copy-variants-editor";
import { MetaAdsLeadFormBuilder } from "@/components/leads/meta-ads/meta-ads-lead-form-builder";
import {
  META_BTN_PRIMARY_MD,
  META_BTN_SECONDARY_MD,
  META_CALLOUT_CLASS,
  META_INPUT_CLASS,
  META_LABEL_CLASS,
} from "@/components/leads/meta-ads/meta-ads-ui";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { MetaAdSourceProject } from "@/lib/meta/ads-campaign-server";
import {
  fromMinorCurrencyUnits,
  isEuLocation,
  isZeroDecimalCurrency,
  normalizeAdCopyConfig,
  normalizeLeadFormConfig,
  validateAdCopyConfig,
  validateLeadFormConfig,
  type MetaAdCampaignRecord,
  type MetaAdsConnectionSummary,
  type MetaGeoLocation,
  type NormalizedMetaAdCopyConfig,
  type NormalizedMetaLeadFormConfig,
} from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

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
  const [adCopyConfig, setAdCopyConfig] = useState<NormalizedMetaAdCopyConfig>(() =>
    normalizeAdCopyConfig(campaign.adCopyConfig),
  );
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
    const copyErr = validateAdCopyConfig(adCopyConfig);
    if (copyErr) {
      setSaveError(copyErr);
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
          adCopyConfig: normalizeAdCopyConfig(adCopyConfig),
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

  const statusStyle =
    campaign.status === "active"
      ? {
          pill: "border-neutral-200 bg-neutral-50 text-neutral-800",
          dot: "bg-emerald-500",
        }
      : {
          pill: "border-amber-200/90 bg-amber-50/80 text-amber-800",
          dot: "bg-amber-500",
        };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/45 p-4 font-sans backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meta-ads-edit-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-[#ffffff] shadow-xl">
        {/* Fixed header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-100 bg-[#ffffff] px-5 py-4 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <h2
              id="meta-ads-edit-dialog-title"
              className="font-sans text-lg font-semibold tracking-tight text-neutral-900"
            >
              {d.title}
            </h2>
            <span
              className={cn(
                "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 font-sans text-[11.5px] font-medium leading-none",
                statusStyle.pill,
              )}
            >
              <span
                className={cn("size-1.5 shrink-0 rounded-full", statusStyle.dot)}
                aria-hidden="true"
              />
              {dict.leadsMetaAds.statusLabels[campaign.status]}
            </span>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label={d.cancelButton}
            className="grid size-9 shrink-0 place-items-center rounded-xl border border-neutral-200 bg-[#ffffff] text-neutral-500 transition-colors hover:bg-neutral-50 hover:text-neutral-900 disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          <div className={META_CALLOUT_CLASS}>
            <Info className="mt-0.5 size-4 shrink-0 text-neutral-500" aria-hidden="true" />
            <span>{d.immutableNotice}</span>
          </div>

          <div className="mt-6 space-y-6">
            {/* Block 1: Basics & Budget */}
            <div className="space-y-3">
              <h3 className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                {d.sectionBasics}
              </h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.campaignNameLabel}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={META_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.dailyBudgetLabel.replace("{currency}", campaign.currency)}
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={isZeroDecimalCurrency(campaign.currency) ? 100 : 1}
                    value={dailyBudget}
                    onChange={(e) => setDailyBudget(e.target.value)}
                    className={cn(META_INPUT_CLASS, "tabular-nums")}
                  />
                </div>
              </div>
            </div>

            {/* Block 2: Audience & Geo */}
            <div className="space-y-3 border-t border-neutral-100 pt-6">
              <h3 className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                {d.sectionAudience}
              </h3>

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
                  <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-neutral-200 bg-[#ffffff] py-1 shadow-lg">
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
                    disabled={hasSpecialCategory}
                    value={hasSpecialCategory ? 18 : ageMin}
                    onChange={(e) =>
                      setAgeMin(Math.max(18, Math.min(65, Number(e.target.value) || 18)))
                    }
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
                    disabled={hasSpecialCategory}
                    value={hasSpecialCategory ? 65 : ageMax}
                    onChange={(e) =>
                      setAgeMax(Math.max(18, Math.min(65, Number(e.target.value) || 65)))
                    }
                    className={cn(META_INPUT_CLASS, "tabular-nums")}
                  />
                </div>
                <div>
                  <label className={META_LABEL_CLASS}>
                    {w.genderLabel}
                  </label>
                  <select
                    disabled={hasSpecialCategory}
                    value={hasSpecialCategory ? "all" : gender}
                    onChange={(e) => setGender(e.target.value as "all" | "female" | "male")}
                    className={META_INPUT_CLASS}
                  >
                    <option value="all">{w.genderAll}</option>
                    <option value="female">{w.genderFemale}</option>
                    <option value="male">{w.genderMale}</option>
                  </select>
                </div>
              </div>

              {hasSpecialCategory ? (
                <p className="font-sans text-xs text-neutral-500">{d.specialCategoryLockedHint}</p>
              ) : null}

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

            {/* Block 3: Copy & Creatives */}
            <div className="space-y-4 border-t border-neutral-100 pt-6">
              <h3 className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                {d.sectionCreative}
              </h3>

              <MetaAdsCopyVariantsEditor value={adCopyConfig} onChange={setAdCopyConfig} />

              {campaign.destinationType === "website" ? (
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
              ) : null}

              <div>
                <label className={cn(META_LABEL_CLASS, "mb-2")}>
                  {w.creativesLabel}{" "}
                  <span className="tabular-nums text-neutral-500">({selectedCreativeIds.length}/5)</span>
                </label>
                {loadingProjects ? (
                  <div className="flex items-center gap-2 py-4 font-sans text-xs text-neutral-500">
                    <Loader2 className="size-3.5 animate-spin text-neutral-400" aria-hidden="true" />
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
                ) : (
                  <p className="rounded-xl border border-dashed border-neutral-200 bg-neutral-50/70 px-3.5 py-3 font-sans text-xs text-neutral-500">
                    {d.noProjectCreativesNote}
                  </p>
                )}
              </div>
            </div>

            {/* Block 4: Lead Form (for lead_form campaigns) */}
            {campaign.destinationType === "lead_form" ? (
              <div className="space-y-3 border-t border-neutral-100 pt-6">
                <h3 className="font-sans text-sm font-semibold tracking-tight text-neutral-900">
                  {d.sectionLeadForm}
                </h3>
                <div className={META_CALLOUT_CLASS}>
                  <Info className="mt-0.5 size-4 shrink-0 text-neutral-500" aria-hidden="true" />
                  <span>{d.leadFormVersioningNote}</span>
                </div>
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
            <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 font-sans text-xs leading-5 text-rose-700">
              {saveError}
            </div>
          ) : null}
        </div>

        {/* Fixed footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-neutral-100 bg-[#ffffff] px-5 py-3.5 sm:px-6">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className={META_BTN_SECONDARY_MD}
          >
            {d.cancelButton}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className={META_BTN_PRIMARY_MD}
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{saving ? d.savingButton : d.saveButton}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
