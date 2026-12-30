"use client";

import { AlertTriangle, Check, FolderKanban, Loader2 } from "lucide-react";
import { useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import {
  PROJECT_PIPELINE_PRESETS,
  getProjectPipelinePreset,
  type ProjectPipelinePresetId,
} from "@/lib/crm/projects";
import type { CrmPipeline } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";

type ProjectsEmptyStateProps = {
  migrationReady: boolean;
  canManageSettings: boolean;
  onCreated: (pipeline: CrmPipeline, allPipelines: CrmPipeline[]) => void;
};

export function ProjectsEmptyState({
  migrationReady,
  canManageSettings,
  onCreated,
}: ProjectsEmptyStateProps) {
  const { locale, t } = useI18n();
  const [selectedPreset, setSelectedPreset] = useState<ProjectPipelinePresetId>("construction");
  const [enableAutoHandoff, setEnableAutoHandoff] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  async function handleCreate() {
    if (!migrationReady || !canManageSettings || creating) return;
    setError("");
    setCreating(true);
    try {
      const res = await crmFetch<{ pipeline: CrmPipeline; pipelines?: CrmPipeline[] }>(
        "/api/crm/pipelines",
        {
          method: "POST",
          body: JSON.stringify({
            presetId: selectedPreset,
            locale,
            enableAutoHandoff,
          }),
        },
      );
      onCreated(res.pipeline, res.pipelines ?? [res.pipeline]);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errCreatePipeline"));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mt-6 rounded-2xl border border-neutral-200 bg-[#ffffff] p-6 sm:p-8">
      <div className="mx-auto max-w-4xl">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-neutral-200 bg-neutral-50 text-neutral-900">
            <FolderKanban className="h-6 w-6" strokeWidth={1.7} aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-sans text-[20px] font-semibold tracking-[-0.02em] text-neutral-950">
              <span>{t("crm.projects.emptyTitle")}</span>
            </h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-neutral-500">
              <span>{t("crm.projects.emptySubtitle")}</span>
            </p>
          </div>
        </div>

        {!migrationReady ? (
          <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-[13px] text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                <span>{t("crm.projects.migrationTitle")}</span>
              </p>
              <p className="mt-1 text-amber-900">
                <span>{t("crm.projects.migrationHint")}</span>
              </p>
            </div>
          </div>
        ) : null}

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          {PROJECT_PIPELINE_PRESETS.map((presetDef) => {
            const preset = getProjectPipelinePreset(presetDef.id, locale);
            if (!preset) return null;
            const active = selectedPreset === preset.id;
            const activeStages = preset.stages.filter((s) => s.stageType === "active");

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setSelectedPreset(preset.id)}
                className={`flex h-full cursor-pointer flex-col rounded-2xl border p-4 text-left transition-all ${
                  active
                    ? "border-neutral-900 bg-neutral-50/80 ring-1 ring-neutral-900/10"
                    : "border-neutral-200 bg-[#ffffff] hover:border-neutral-300 hover:bg-neutral-50/40"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[14.5px] font-semibold text-neutral-950">
                    {preset.name}
                  </span>
                  <span
                    className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors ${
                      active
                        ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                        : "border-neutral-300 bg-[#ffffff]"
                    }`}
                  >
                    {active ? <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" /> : null}
                  </span>
                </div>

                <p className="mt-1.5 text-[12.5px] leading-snug text-neutral-500">
                  {preset.description}
                </p>

                <div className="mt-3.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
                    <span>{t("crm.projects.presetStagesLabel")}</span>
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {activeStages.map((stage) => (
                      <span
                        key={stage.name}
                        className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-neutral-700"
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: stage.color }}
                          aria-hidden="true"
                        />
                        <span>{stage.name}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-3.5 border-t border-neutral-200/70 pt-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
                    <span>{t("crm.projects.presetChecklistLabel")}</span>
                  </p>
                  <ul className="mt-1.5 space-y-1 text-[11.5px] text-neutral-600">
                    {preset.defaultChecklist.slice(0, 4).map((item) => (
                      <li key={item} className="flex items-center gap-1.5">
                        <Check className="h-3 w-3 shrink-0 text-neutral-400" aria-hidden="true" />
                        <span className="truncate">{item}</span>
                      </li>
                    ))}
                    {preset.defaultChecklist.length > 4 ? (
                      <li className="pl-4 text-[11px] text-neutral-400 tabular-nums">
                        +{preset.defaultChecklist.length - 4}
                      </li>
                    ) : null}
                  </ul>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-neutral-200 bg-neutral-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex cursor-pointer items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={enableAutoHandoff}
              onClick={() => setEnableAutoHandoff((prev) => !prev)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                enableAutoHandoff ? "bg-neutral-900" : "bg-neutral-200"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-[#ffffff] transition-transform ${
                  enableAutoHandoff ? "translate-x-[18px]" : "translate-x-[3px]"
                }`}
              />
            </button>
            <span className="text-[13px] font-medium text-neutral-800">
              {t("crm.projects.autoHandoffOnboardingToggle")}
            </span>
          </label>

          <button
            type="button"
            disabled={!migrationReady || !canManageSettings || creating}
            onClick={() => void handleCreate()}
            className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-strike px-5 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>{t("crm.projects.createPipelineButton")}</span>
          </button>
        </div>

        {!canManageSettings ? (
          <p className="mt-3 text-[12px] text-neutral-500">
            <span>{t("crm.projects.ownerOnlyHint")}</span>
          </p>
        ) : null}

        {error ? (
          <p className="mt-3 text-[12.5px] font-medium text-[#cf0234]">
            <span>{error}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
