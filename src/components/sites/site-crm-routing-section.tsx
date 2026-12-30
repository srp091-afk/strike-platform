"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import { StudioSelect, StudioToggle } from "@/components/sites/studio-controls";
import { SelectField } from "@/components/ui/select-field";
import type { SiteCrmConfig } from "@/lib/crm/site-routing";
import { filterPipelinesByKind } from "@/lib/crm/projects";
import type { CrmPipeline } from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type EmailSequenceOption = {
  id: string;
  name: string;
  status: "draft" | "active" | "paused" | "archived";
};

type Props = {
  siteId: string;
  value: SiteCrmConfig;
  onChange: (next: SiteCrmConfig) => void;
  variant?: "light" | "dark";
};

export function SiteCrmRoutingSection({
  siteId,
  value,
  onChange,
  variant = "light",
}: Props) {
  const { locale, t } = useI18n();
  const [pipelines, setPipelines] = useState<CrmPipeline[]>([]);
  const [emailSequences, setEmailSequences] = useState<EmailSequenceOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void crmFetch<{ pipelines: CrmPipeline[] }>("/api/crm/pipelines")
      .then((res) => {
        if (cancelled) return;
        setPipelines(Array.isArray(res.pipelines) ? res.pipelines : []);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
      });

    void fetch("/api/leads/email/sequences", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { sequences?: EmailSequenceOption[]; migrationPending?: boolean } | null) => {
        if (cancelled || !json || json.migrationPending || !Array.isArray(json.sequences)) return;
        setEmailSequences(
          json.sequences.filter((seq) => seq.status !== "archived"),
        );
      })
      .catch(() => {
        // Silent fallback if leads module is disabled or migration is pending
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const selectablePipelines = useMemo(() => {
    const sales = filterPipelinesByKind(pipelines, "sales");
    if (value.pipelineId && !sales.some((p) => p.id === value.pipelineId)) {
      const explicit = pipelines.find((p) => p.id === value.pipelineId);
      if (explicit) return [...sales, explicit];
    }
    return sales.length > 0 ? sales : pipelines;
  }, [pipelines, value.pipelineId]);

  const defaultPipeline = useMemo(
    () => selectablePipelines.find((p) => p.isDefault) ?? selectablePipelines[0] ?? null,
    [selectablePipelines],
  );

  const selectedPipeline = useMemo(
    () =>
      value.pipelineId
        ? selectablePipelines.find((p) => p.id === value.pipelineId) ?? defaultPipeline
        : defaultPipeline,
    [selectablePipelines, value.pipelineId, defaultPipeline],
  );

  const activeStages = useMemo(
    () => (selectedPipeline?.stages ?? []).filter((s) => s.stageType === "active"),
    [selectedPipeline],
  );

  const pipelineOptions = useMemo(
    () => [
      { value: "", label: t("sites.crmRouting.defaultPipeline") },
      ...selectablePipelines.map((p) => ({
        value: p.id,
        label: localizeDefaultCrmLabel(p.name, locale),
      })),
    ],
    [selectablePipelines, locale, t],
  );

  const stageOptions = useMemo(
    () => [
      { value: "", label: t("sites.crmRouting.defaultStage") },
      ...activeStages.map((s) => ({
        value: s.id,
        label: localizeDefaultCrmLabel(s.name, locale),
      })),
    ],
    [activeStages, locale, t],
  );

  const emailSequenceOptions = useMemo(
    () => [
      { value: "", label: t("sites.crmRouting.emailSequenceNone") },
      ...emailSequences.map((seq) => ({
        value: seq.id,
        label:
          seq.status === "draft"
            ? `${seq.name} ${t("sites.crmRouting.emailSequenceDraftSuffix")}`
            : seq.status === "paused"
              ? `${seq.name} ${t("sites.crmRouting.emailSequencePausedSuffix")}`
              : seq.name,
      })),
    ],
    [emailSequences, t],
  );

  function update(patch: Partial<SiteCrmConfig>) {
    onChange({ ...value, ...patch });
  }

  if (variant === "dark") {
    return (
      <div className="grid gap-3 rounded-xl border border-neutral-800 bg-neutral-950/70 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-neutral-200">
            {t("sites.crmRouting.title")}
          </span>
          <Link
            href={`/crm?siteId=${siteId}`}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-rose-400 hover:underline"
          >
            <span>{t("sites.crmRouting.openCrm")}</span>
            <ExternalLink className="size-3" />
          </Link>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span className="text-xs text-neutral-300">{t("sites.crmRouting.enableToggle")}</span>
          <button
            type="button"
            role="switch"
            aria-checked={value.enabled}
            onClick={() => update({ enabled: !value.enabled })}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              value.enabled ? "bg-rose-600" : "bg-neutral-700"
            }`}
          >
            <span
              className={`inline-block size-3.5 rounded-full bg-[#ffffff] transition-transform ${
                value.enabled ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </label>

        {value.enabled ? (
          <div className="grid gap-2.5 pt-1">
            {loading ? (
              <div className="flex items-center gap-2 text-[11.5px] text-neutral-400">
                <Loader2 className="size-3 animate-spin" />
                <span>{t("crm.loading")}</span>
              </div>
            ) : (
              <>
                <label className="grid gap-1">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                    {t("sites.crmRouting.pipelineLabel")}
                  </span>
                  <SelectField
                    value={value.pipelineId ?? ""}
                    options={pipelineOptions}
                    onChange={(next) =>
                      update({
                        pipelineId: next || null,
                        stageId: null,
                      })
                    }
                  />
                </label>

                <label className="grid gap-1">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                    {t("sites.crmRouting.stageLabel")}
                  </span>
                  <SelectField
                    value={value.stageId ?? ""}
                    options={stageOptions}
                    onChange={(next) => update({ stageId: next || null })}
                  />
                </label>
              </>
            )}

            <div className="grid gap-1 border-t border-neutral-800/80 pt-2.5">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="text-xs text-neutral-300">
                  {t("sites.crmRouting.dedupeToggle")}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={value.dedupeOpenDeal}
                  onClick={() => update({ dedupeOpenDeal: !value.dedupeOpenDeal })}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    value.dedupeOpenDeal ? "bg-rose-600" : "bg-neutral-700"
                  }`}
                >
                  <span
                    className={`inline-block size-3.5 rounded-full bg-[#ffffff] transition-transform ${
                      value.dedupeOpenDeal ? "translate-x-4.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </label>
              <p className="text-[11px] leading-snug text-neutral-500">
                {t("sites.crmRouting.dedupeHint")}
              </p>
            </div>
          </div>
        ) : null}

        {emailSequences.length > 0 || value.emailSequenceId ? (
          <div className="grid gap-1 border-t border-neutral-800/80 pt-2.5">
            <label className="grid gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                {t("sites.crmRouting.emailSequenceLabel")}
              </span>
              <SelectField
                value={value.emailSequenceId ?? ""}
                options={emailSequenceOptions}
                onChange={(next) => update({ emailSequenceId: next || null })}
              />
            </label>
            <p className="text-[11px] leading-snug text-neutral-500">
              {t("sites.crmRouting.emailSequenceHint")}
            </p>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3.5 rounded-xl border border-neutral-200/80 bg-[#ffffff] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-neutral-900">
          {t("sites.crmRouting.title")}
        </span>
        <Link
          href={`/crm?siteId=${siteId}`}
          className="inline-flex shrink-0 items-center text-xs font-medium text-[#cf0234] hover:underline"
        >
          <span>{t("sites.crmRouting.openCrm")} →</span>
        </Link>
      </div>

      <StudioToggle
        checked={value.enabled}
        label={t("sites.crmRouting.enableToggle")}
        onChange={(enabled) => update({ enabled })}
      />

      {value.enabled ? (
        <div className="space-y-3 border-t border-neutral-100 pt-3">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-neutral-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{t("crm.loading")}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-neutral-600">
                  {t("sites.crmRouting.pipelineLabel")}
                </span>
                <StudioSelect
                  ariaLabel={t("sites.crmRouting.pipelineLabel")}
                  value={value.pipelineId ?? ""}
                  options={pipelineOptions}
                  onChange={(next) =>
                    update({
                      pipelineId: next || null,
                      stageId: null,
                    })
                  }
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-neutral-600">
                  {t("sites.crmRouting.stageLabel")}
                </span>
                <StudioSelect
                  ariaLabel={t("sites.crmRouting.stageLabel")}
                  value={value.stageId ?? ""}
                  options={stageOptions}
                  onChange={(next) => update({ stageId: next || null })}
                />
              </label>
            </div>
          )}

          <div className="space-y-1 border-t border-neutral-100 pt-3">
            <StudioToggle
              checked={value.dedupeOpenDeal}
              label={t("sites.crmRouting.dedupeToggle")}
              onChange={(dedupeOpenDeal) => update({ dedupeOpenDeal })}
            />
            <p className="text-xs leading-snug text-neutral-400">
              {t("sites.crmRouting.dedupeHint")}
            </p>
          </div>
        </div>
      ) : null}

      {emailSequences.length > 0 || value.emailSequenceId ? (
        <div className="space-y-1.5 border-t border-neutral-100 pt-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-neutral-600">
              {t("sites.crmRouting.emailSequenceLabel")}
            </span>
            <StudioSelect
              ariaLabel={t("sites.crmRouting.emailSequenceLabel")}
              value={value.emailSequenceId ?? ""}
              options={emailSequenceOptions}
              onChange={(next) => update({ emailSequenceId: next || null })}
            />
          </label>
          <p className="text-xs leading-snug text-neutral-400">
            {t("sites.crmRouting.emailSequenceHint")}
          </p>
        </div>
      ) : null}
    </div>
  );
}
