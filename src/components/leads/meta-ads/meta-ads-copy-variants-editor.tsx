"use client";

import { Info, Plus, Trash2 } from "lucide-react";

import { META_AD_CTA_OPTIONS } from "@/components/leads/meta-ads/creative-thumb";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { NormalizedMetaAdCopyConfig } from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

const fieldClass =
  "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";
const textareaClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2.5 text-[13.5px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";

function syncCopy(
  current: NormalizedMetaAdCopyConfig,
  patch: Partial<Pick<NormalizedMetaAdCopyConfig, "primaryTexts" | "headlines" | "descriptions" | "ctaType">>,
): NormalizedMetaAdCopyConfig {
  const primaryTexts = patch.primaryTexts ?? current.primaryTexts;
  const headlines = patch.headlines ?? current.headlines;
  const descriptions = patch.descriptions ?? current.descriptions;
  const ctaType = patch.ctaType ?? current.ctaType;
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

export function MetaAdsCopyVariantsEditor({
  value,
  onChange,
}: {
  value: NormalizedMetaAdCopyConfig;
  onChange: (next: NormalizedMetaAdCopyConfig) => void;
}) {
  const { dict } = useI18n();
  const c = dict.leadsMetaAds.copyVariants;
  const w = dict.leadsMetaAds.wizard;

  const primaryList = value.primaryTexts.length > 0 ? value.primaryTexts : [value.primaryText ?? ""];
  const headlineList = value.headlines.length > 0 ? value.headlines : [value.headline ?? ""];
  const descriptionList = value.descriptions;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs leading-5 text-sky-900">
        <Info className="mt-0.5 size-4 shrink-0 text-sky-600" aria-hidden="true" />
        <span>{c.hint}</span>
      </div>

      {/* Primary texts (1-5) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[13px] font-semibold text-gray-900">
            {c.primaryTextsLabel} ({primaryList.length}/5)
          </label>
          {primaryList.length < 5 ? (
            <button
              type="button"
              onClick={() =>
                onChange(syncCopy(value, { primaryTexts: [...primaryList, ""] }))
              }
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-[11.5px] font-medium text-gray-700 hover:border-gray-300 hover:bg-neutral-50"
            >
              <Plus className="size-3.5" />
              <span>{c.addVariant}</span>
            </button>
          ) : null}
        </div>
        <div className="space-y-2">
          {primaryList.map((text, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <textarea
                rows={3}
                value={text}
                placeholder={c.primaryTextPlaceholder.replace("{num}", String(idx + 1))}
                onChange={(e) => {
                  const next = [...primaryList];
                  next[idx] = e.target.value;
                  onChange(syncCopy(value, { primaryTexts: next }));
                }}
                className={textareaClass}
              />
              {primaryList.length > 1 ? (
                <button
                  type="button"
                  title={c.removeVariant}
                  aria-label={c.removeVariant}
                  onClick={() => {
                    const next = primaryList.filter((_, i) => i !== idx);
                    onChange(syncCopy(value, { primaryTexts: next }));
                  }}
                  className="grid size-10 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Headlines (1-5) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[13px] font-semibold text-gray-900">
            {c.headlinesLabel} ({headlineList.length}/5)
          </label>
          {headlineList.length < 5 ? (
            <button
              type="button"
              onClick={() =>
                onChange(syncCopy(value, { headlines: [...headlineList, ""] }))
              }
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-[11.5px] font-medium text-gray-700 hover:border-gray-300 hover:bg-neutral-50"
            >
              <Plus className="size-3.5" />
              <span>{c.addVariant}</span>
            </button>
          ) : null}
        </div>
        <div className="space-y-2">
          {headlineList.map((text, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  type="text"
                  value={text}
                  placeholder={c.headlinePlaceholder.replace("{num}", String(idx + 1))}
                  onChange={(e) => {
                    const next = [...headlineList];
                    next[idx] = e.target.value;
                    onChange(syncCopy(value, { headlines: next }));
                  }}
                  className={cn(fieldClass, "pr-14")}
                />
                <span
                  className={cn(
                    "pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[11px] tabular-nums",
                    text.length > 40 ? "font-semibold text-amber-600" : "text-gray-400",
                  )}
                >
                  {text.length}/40
                </span>
              </div>
              {headlineList.length > 1 ? (
                <button
                  type="button"
                  title={c.removeVariant}
                  aria-label={c.removeVariant}
                  onClick={() => {
                    const next = headlineList.filter((_, i) => i !== idx);
                    onChange(syncCopy(value, { headlines: next }));
                  }}
                  className="grid size-10 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Descriptions (0-5) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[13px] font-semibold text-gray-900">
            {c.descriptionsLabel} ({descriptionList.length}/5)
          </label>
          {descriptionList.length < 5 ? (
            <button
              type="button"
              onClick={() =>
                onChange(syncCopy(value, { descriptions: [...descriptionList, ""] }))
              }
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-[11.5px] font-medium text-gray-700 hover:border-gray-300 hover:bg-neutral-50"
            >
              <Plus className="size-3.5" />
              <span>{c.addVariant}</span>
            </button>
          ) : null}
        </div>
        {descriptionList.length > 0 ? (
          <div className="space-y-2">
            {descriptionList.map((text, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={text}
                  placeholder={c.descriptionPlaceholder.replace("{num}", String(idx + 1))}
                  onChange={(e) => {
                    const next = [...descriptionList];
                    next[idx] = e.target.value;
                    onChange(syncCopy(value, { descriptions: next }));
                  }}
                  className={fieldClass}
                />
                <button
                  type="button"
                  title={c.removeVariant}
                  aria-label={c.removeVariant}
                  onClick={() => {
                    const next = descriptionList.filter((_, i) => i !== idx);
                    onChange(syncCopy(value, { descriptions: next }));
                  }}
                  className="grid size-10 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* CTA Button */}
      <div>
        <label className="mb-1.5 block text-[13px] font-semibold text-gray-900">
          {w.ctaLabel}
        </label>
        <select
          value={value.ctaType || "LEARN_MORE"}
          onChange={(e) => onChange(syncCopy(value, { ctaType: e.target.value }))}
          className={cn(fieldClass, "pr-8")}
        >
          {META_AD_CTA_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
