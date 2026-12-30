"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  LayoutTemplate,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CrmApiError, crmFetch } from "@/components/crm/crm-api";
import { StageColorPicker } from "@/components/crm/stage-color-picker";
import { IntegrationsTab } from "@/components/crm/settings/integrations-tab";
import { TeamTab } from "@/components/crm/settings/team-tab";
import { TriggersTab } from "@/components/crm/settings/triggers-tab";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import { toast } from "@/components/ui/toaster";
import {
  formatCurrencyOptionLabel,
  getCurrencySelectCodes,
} from "@/lib/crm/normalize";
import type {
  CrmFieldDefinition,
  CrmFieldEntityType,
  CrmFieldType,
  CrmTeamMember,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import type { TeamRole } from "@/lib/team-permissions";
import {
  applyTemplateStagesPreservingIds,
  getDefaultPipelineTemplateKey,
  getPipelineTemplateByKey,
  listPipelineTemplatesByKind,
  type PipelineTemplateKey,
} from "@/lib/crm/pipeline-templates";
import { filterPipelinesByKind } from "@/lib/crm/projects";
import {
  CRM_STAGE_COLOR_PRESETS,
  type CrmHandoffMode,
  type CrmPipeline,
  type CrmPipelineKind,
  type CrmStageType,
} from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

export type CrmSettingsTab = "pipelines" | "fields" | "team" | "integrations" | "triggers";

type EditableStage = {
  key: string;
  id?: string;
  name: string;
  color: string;
  stageType: CrmStageType;
};

type CrmSettingsModalProps = {
  pipelines: CrmPipeline[];
  activePipelineId: string;
  fields: CrmFieldDefinition[];
  teamMembers: CrmTeamMember[];
  teamSettings: CrmTeamSettings;
  canManageSettings: boolean;
  canManageTeam?: boolean;
  actorRole?: TeamRole;
  isPlatformAdmin?: boolean;
  initialTab?: CrmSettingsTab;
  projectsMigrationReady?: boolean;
  onClose: () => void;
  onPipelinesChanged: (pipelines: CrmPipeline[], preferredPipelineId?: string) => void;
  onFieldsChanged: (fields: CrmFieldDefinition[]) => void;
  onTeamSettingsChanged: (settings: CrmTeamSettings) => void;
  onMembersChanged?: (members: CrmTeamMember[]) => void;
  onTelephonyChanged?: () => void;
};

const FIELD_TYPE_IDS: CrmFieldType[] = ["text", "number", "select", "date", "checkbox"];

function toEditableStages(pipeline: CrmPipeline): EditableStage[] {
  return [...pipeline.stages]
    .sort((a, b) => a.position - b.position)
    .map((stage) => ({
      key: stage.id,
      id: stage.id,
      name: stage.name,
      color: stage.color,
      stageType: stage.stageType,
    }));
}

function templateStagesToEditable(
  templateStages: ReadonlyArray<{ name: string; color: string; stageType: CrmStageType }>,
): EditableStage[] {
  const stamp = Date.now();
  return templateStages.map((stage, idx) => ({
    key: `new-tpl-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    name: stage.name,
    color: stage.color,
    stageType: stage.stageType,
  }));
}

export function CrmSettingsModal({
  pipelines,
  activePipelineId,
  fields,
  teamMembers,
  teamSettings,
  canManageSettings,
  canManageTeam = false,
  actorRole = "owner",
  isPlatformAdmin = false,
  initialTab = "pipelines",
  projectsMigrationReady = true,
  onClose,
  onPipelinesChanged,
  onFieldsChanged,
  onTeamSettingsChanged,
  onMembersChanged,
  onTelephonyChanged,
}: CrmSettingsModalProps) {
  useHideSupportWidget(true);
  const { locale, t } = useI18n();
  const fieldTypeLabel = (type: CrmFieldType): string => {
    switch (type) {
      case "text":
        return t("crm.settingsModal.fieldTypeText");
      case "number":
        return t("crm.settingsModal.fieldTypeNumber");
      case "select":
        return t("crm.settingsModal.fieldTypeSelect");
      case "date":
        return t("crm.settingsModal.fieldTypeDate");
      case "checkbox":
        return t("crm.settingsModal.fieldTypeCheckbox");
    }
  };
  const ropOnlyTeam = !canManageSettings && canManageTeam;
  const [tab, setTab] = useState<CrmSettingsTab>(ropOnlyTeam ? "team" : initialTab);

  // Pipelines tab state
  const [selectedId, setSelectedId] = useState(
    pipelines.find((p) => p.id === activePipelineId)?.id ?? pipelines[0]?.id ?? "",
  );
  const current = pipelines.find((p) => p.id === selectedId) ?? pipelines[0] ?? null;
  const [name, setName] = useState(current?.name ?? "");
  const [stages, setStages] = useState<EditableStage[]>(
    current ? toEditableStages(current) : [],
  );
  const [lostReasons, setLostReasons] = useState<string[]>(current?.lostReasons ?? []);
  const [reasonDraft, setReasonDraft] = useState("");
  const [moveDealsToStageId, setMoveDealsToStageId] = useState("");
  const [needsMoveTarget, setNeedsMoveTarget] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState("");
  const [newPipelineKind, setNewPipelineKind] = useState<CrmPipelineKind>(
    current?.kind ?? "sales",
  );
  const [newTemplateKey, setNewTemplateKey] = useState<PipelineTemplateKey>(() =>
    getDefaultPipelineTemplateKey(current?.kind ?? "sales"),
  );
  const [newStages, setNewStages] = useState<EditableStage[]>(() => {
    const tpl = getPipelineTemplateByKey(
      getDefaultPipelineTemplateKey(current?.kind ?? "sales"),
      locale,
    );
    return tpl ? templateStagesToEditable(tpl.stages) : [];
  });
  const [applyTemplateOpen, setApplyTemplateOpen] = useState(false);
  const applyTemplateRef = useRef<HTMLDivElement | null>(null);
  const [handoffEnabled, setHandoffEnabled] = useState(current?.handoffEnabled ?? false);
  const [handoffMode, setHandoffMode] = useState<CrmHandoffMode>(
    current?.handoffMode ?? "ask_if_multiple",
  );
  const [handoffTargetPipelineId, setHandoffTargetPipelineId] = useState(
    current?.handoffTargetPipelineId ?? "",
  );
  const [handoffTargetStageId, setHandoffTargetStageId] = useState(
    current?.handoffTargetStageId ?? "",
  );
  const [handoffCopyFiles, setHandoffCopyFiles] = useState(current?.handoffCopyFiles !== false);
  const [defaultChecklist, setDefaultChecklist] = useState<string[]>(
    current?.defaultChecklist ?? [],
  );
  const [checklistDraft, setChecklistDraft] = useState("");
  const [savingPipeline, setSavingPipeline] = useState(false);
  const [deletingPipeline, setDeletingPipeline] = useState(false);
  const projectPipelines = filterPipelinesByKind(pipelines, "projects");
  const selectedHandoffPipeline =
    projectPipelines.find((p) => p.id === handoffTargetPipelineId) ?? projectPipelines[0] ?? null;

  // Custom fields tab state
  const [fieldEntity, setFieldEntity] = useState<CrmFieldEntityType>("deal");
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newFieldType, setNewFieldType] = useState<CrmFieldType>("text");
  const [newFieldOptions, setNewFieldOptions] = useState("");
  const [savingField, setSavingField] = useState(false);
  const [savingCurrency, setSavingCurrency] = useState(false);
  const [error, setError] = useState("");
  const defaultCurrencyValue = teamSettings.defaultCurrency || "USD";
  const defaultCurrencyCodes = getCurrencySelectCodes(defaultCurrencyValue);

  async function handleDefaultCurrencyChange(nextCurrency: string) {
    if (!canManageSettings || savingCurrency || nextCurrency === defaultCurrencyValue) return;
    setSavingCurrency(true);
    setError("");
    try {
      const res = await crmFetch<{ settings: CrmTeamSettings }>("/api/crm/team", {
        method: "PATCH",
        body: JSON.stringify({ defaultCurrency: nextCurrency }),
      });
      onTeamSettingsChanged(res.settings);
      toast.success(
        t("crm.settingsModal.defaultCurrencySaved", { currency: nextCurrency }),
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t("crm.settingsModal.errSaveDefaultCurrency");
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingCurrency(false);
    }
  }

  useEffect(() => {
    if (!applyTemplateOpen) return;
    function onDocMouseDown(event: MouseEvent) {
      if (applyTemplateRef.current && !applyTemplateRef.current.contains(event.target as Node)) {
        setApplyTemplateOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [applyTemplateOpen]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (applyTemplateOpen) {
        event.stopPropagation();
        setApplyTemplateOpen(false);
        return;
      }
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, applyTemplateOpen]);

  function selectPipeline(pipeline: CrmPipeline) {
    setCreatingNew(false);
    setApplyTemplateOpen(false);
    setSelectedId(pipeline.id);
    setName(pipeline.name);
    setStages(toEditableStages(pipeline));
    setLostReasons([...pipeline.lostReasons]);
    setHandoffEnabled(pipeline.handoffEnabled);
    setHandoffMode(pipeline.handoffMode ?? "ask_if_multiple");
    setHandoffTargetPipelineId(pipeline.handoffTargetPipelineId ?? "");
    setHandoffTargetStageId(pipeline.handoffTargetStageId ?? "");
    setHandoffCopyFiles(pipeline.handoffCopyFiles !== false);
    setDefaultChecklist([...(pipeline.defaultChecklist ?? [])]);
    setChecklistDraft("");
    setMoveDealsToStageId("");
    setNeedsMoveTarget(false);
    setError("");
  }

  function openCreateMode(kind: CrmPipelineKind) {
    const safeKind: CrmPipelineKind = projectsMigrationReady ? kind : "sales";
    const defaultKey = getDefaultPipelineTemplateKey(safeKind);
    const tpl = getPipelineTemplateByKey(defaultKey, locale);
    setCreatingNew(true);
    setApplyTemplateOpen(false);
    setNewPipelineKind(safeKind);
    setNewTemplateKey(defaultKey);
    setNewPipelineName("");
    setNewStages(tpl ? templateStagesToEditable(tpl.stages) : []);
    setError("");
  }

  function switchCreateKind(nextKind: CrmPipelineKind) {
    const prevTpl = getPipelineTemplateByKey(newTemplateKey, locale);
    const nextKey = getDefaultPipelineTemplateKey(nextKind);
    const nextTpl = getPipelineTemplateByKey(nextKey, locale);
    setNewPipelineKind(nextKind);
    setNewTemplateKey(nextKey);
    if (nextTpl) {
      setNewStages(templateStagesToEditable(nextTpl.stages));
      if (!newPipelineName.trim() || (prevTpl && newPipelineName.trim() === prevTpl.name)) {
        setNewPipelineName(nextTpl.name);
      }
    }
    setError("");
  }

  function selectCreateTemplate(templateKey: PipelineTemplateKey) {
    const prevTpl = getPipelineTemplateByKey(newTemplateKey, locale);
    const nextTpl = getPipelineTemplateByKey(templateKey, locale);
    if (!nextTpl) return;
    setNewTemplateKey(templateKey);
    setNewStages(templateStagesToEditable(nextTpl.stages));
    if (!newPipelineName.trim() || (prevTpl && newPipelineName.trim() === prevTpl.name)) {
      setNewPipelineName(nextTpl.name);
    }
    setError("");
  }

  async function handleSavePipeline() {
    if (!current || savingPipeline || !canManageSettings) return;
    setError("");
    setSavingPipeline(true);
    try {
      const res = await crmFetch<{ pipeline: CrmPipeline }>(
        `/api/crm/pipelines/${current.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: name.trim(),
            lostReasons,
            stages: stages.map((stage) => ({
              ...(stage.id ? { id: stage.id } : {}),
              name: stage.name.trim(),
              color: stage.color,
              stageType: stage.stageType,
            })),
            ...(projectsMigrationReady
              ? current.kind === "projects"
                ? { defaultChecklist }
                : {
                    handoffEnabled,
                    handoffMode,
                    handoffTargetPipelineId: handoffTargetPipelineId || null,
                    handoffTargetStageId: handoffTargetStageId || null,
                    handoffCopyFiles,
                  }
              : {}),
            ...(moveDealsToStageId ? { moveDealsToStageId } : {}),
          }),
        },
      );
      const nextList = pipelines.map((p) => (p.id === res.pipeline.id ? res.pipeline : p));
      setNeedsMoveTarget(false);
      onPipelinesChanged(nextList, res.pipeline.id);
      selectPipeline(res.pipeline);
      toast.success(t("crm.settingsModal.pipelineSavedToast"));
    } catch (err) {
      if (err instanceof CrmApiError && err.code === "MOVE_TARGET_REQUIRED") {
        setNeedsMoveTarget(true);
      }
      const msg = err instanceof Error ? err.message : t("crm.settingsModal.errSavePipeline");
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingPipeline(false);
    }
  }

  async function handleCreatePipeline() {
    const clean = newPipelineName.trim();
    if (!clean || savingPipeline || !canManageSettings) return;
    setError("");
    setSavingPipeline(true);
    try {
      const effectiveKind: CrmPipelineKind = projectsMigrationReady ? newPipelineKind : "sales";
      const matchedTpl = getPipelineTemplateByKey(newTemplateKey, locale);
      const res = await crmFetch<{ pipeline: CrmPipeline; pipelines?: CrmPipeline[] }>(
        "/api/crm/pipelines",
        {
          method: "POST",
          body: JSON.stringify({
            name: clean,
            kind: effectiveKind,
            templateKey: newTemplateKey,
            locale,
            stages: newStages.map((stage, idx) => ({
              name: stage.name.trim(),
              color: stage.color,
              stageType: stage.stageType,
              position: idx,
            })),
            ...(matchedTpl?.kind === effectiveKind
              ? {
                  lostReasons: matchedTpl.lostReasons,
                  ...(effectiveKind === "projects" && matchedTpl.defaultChecklist.length > 0
                    ? { defaultChecklist: matchedTpl.defaultChecklist }
                    : {}),
                }
              : {}),
          }),
        },
      );
      const nextList = res.pipelines ?? [...pipelines, res.pipeline];
      setCreatingNew(false);
      setNewPipelineName("");
      onPipelinesChanged(nextList, res.pipeline.id);
      selectPipeline(res.pipeline);
      toast.success(
        t("crm.settingsModal.pipelineCreatedToast", {
          name: res.pipeline.name,
        }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("crm.settingsModal.errCreatePipeline");
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingPipeline(false);
    }
  }

  async function handleDeletePipeline() {
    if (!current || current.isDefault || deletingPipeline || !canManageSettings) return;
    setError("");
    setDeletingPipeline(true);
    try {
      const fallback = pipelines.find((p) => p.id !== current.id);
      const query = fallback ? `?moveDealsToPipelineId=${encodeURIComponent(fallback.id)}` : "";
      await crmFetch(`/api/crm/pipelines/${current.id}${query}`, { method: "DELETE" });
      const nextList = pipelines.filter((p) => p.id !== current.id);
      onPipelinesChanged(nextList, nextList[0]?.id);
      if (nextList[0]) selectPipeline(nextList[0]);
      toast.success(t("crm.settingsModal.pipelineDeletedToast"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("crm.settingsModal.errDeletePipeline");
      setError(msg);
      toast.error(msg);
    } finally {
      setDeletingPipeline(false);
    }
  }

  async function handleAddField(e: React.FormEvent) {
    e.preventDefault();
    if (!newFieldLabel.trim() || savingField || !canManageSettings) return;
    setError("");
    setSavingField(true);
    try {
      const options =
        newFieldType === "select"
          ? newFieldOptions
              .split(",")
              .map((o) => o.trim())
              .filter(Boolean)
          : [];
      const res = await crmFetch<{ field: CrmFieldDefinition }>("/api/crm/fields", {
        method: "POST",
        body: JSON.stringify({
          entityType: fieldEntity,
          label: newFieldLabel.trim(),
          fieldType: newFieldType,
          options,
        }),
      });
      onFieldsChanged([...fields, res.field]);
      setNewFieldLabel("");
      setNewFieldOptions("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.settingsModal.errCreateField"));
    } finally {
      setSavingField(false);
    }
  }

  async function handleDeleteField(fieldId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/fields/${fieldId}`, { method: "DELETE" });
      onFieldsChanged(fields.filter((f) => f.id !== fieldId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.settingsModal.errDeleteField"));
    }
  }

  function moveStage(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= stages.length) return;
    const copy = [...stages];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item!);
    setStages(copy);
  }

  function addStageToList(
    setter: React.Dispatch<React.SetStateAction<EditableStage[]>>,
    list: EditableStage[],
  ) {
    const lastActiveIndex = list.reduce(
      (acc, s, idx) => (s.stageType === "active" ? idx : acc),
      -1,
    );
    const insertAt = lastActiveIndex >= 0 ? lastActiveIndex + 1 : list.length;
    const copy = [...list];
    copy.splice(insertAt, 0, {
      key: `new-${Date.now()}-${Math.random()}`,
      name: t("crm.settingsModal.newStageName"),
      color: CRM_STAGE_COLOR_PRESETS[list.length % CRM_STAGE_COLOR_PRESETS.length] ?? "#2563EB",
      stageType: "active",
    });
    setter(copy);
  }

  function addStage() {
    addStageToList(setStages, stages);
  }

  function moveNewStage(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= newStages.length) return;
    const copy = [...newStages];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item!);
    setNewStages(copy);
  }

  const createTemplates = listPipelineTemplatesByKind(
    projectsMigrationReady ? newPipelineKind : "sales",
    locale,
  );
  const editTemplates = current ? listPipelineTemplatesByKind(current.kind, locale) : [];

  const keptExistingStages = stages.filter((s) => Boolean(s.id));
  const entityFields = fields.filter((f) => f.entityType === fieldEntity);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-[#ffffff] text-neutral-950 shadow-2xl [&_h2]:font-sans [&_h3]:font-sans [&_h4]:font-sans">
        <header className="space-y-3 border-b border-neutral-200/80 px-6 py-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-sans text-[19px] font-semibold tracking-[-0.02em] text-neutral-950">
              <span>{t("crm.settingsModal.title")}</span>
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-neutral-100/80 p-1 ring-1 ring-inset ring-neutral-200/70">
            {(ropOnlyTeam
              ? ([["team", t("crm.settingsModal.tabTeam")]] as const)
              : ([
                  ["pipelines", t("crm.settingsModal.tabPipelines")],
                  ["fields", t("crm.settingsModal.tabFields")],
                  ["team", t("crm.settingsModal.tabTeam")],
                  ["integrations", t("crm.settingsModal.tabIntegrations")],
                  ["triggers", t("crm.settingsModal.tabTriggers")],
                ] as const)
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setError("");
                  setTab(id);
                }}
                className={`cursor-pointer rounded-[9px] px-3 py-1.5 font-sans text-[12.5px] font-medium tracking-[-0.01em] transition-all ${
                  tab === id
                    ? "bg-[#ffffff] text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-950/[0.05]"
                    : "text-neutral-500 hover:text-neutral-800"
                }`}
              >
                <span>{label}</span>
              </button>
            ))}
          </div>
        </header>

        {!canManageSettings && !ropOnlyTeam ? (
          <div className="mx-6 mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{t("crm.settingsModal.delegatedWarning")}</span>
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto p-6">
          {tab === "pipelines" ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-neutral-50/50 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-sans text-[13.5px] font-semibold tracking-[-0.01em] text-neutral-900">
                    {t("crm.settingsModal.defaultCurrencyTitle")}
                  </p>
                  <p className="mt-0.5 text-[12px] text-neutral-500">
                    {t("crm.settingsModal.defaultCurrencyDesc")}
                  </p>
                </div>
                <select
                  aria-label={t("crm.settingsModal.defaultCurrencyTitle")}
                  disabled={!canManageSettings || savingCurrency}
                  value={defaultCurrencyValue}
                  onChange={(e) => void handleDefaultCurrencyChange(e.target.value)}
                  className="h-9 shrink-0 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-[13px] font-medium text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 disabled:opacity-60"
                >
                  {defaultCurrencyCodes.map((code) => (
                    <option key={code} value={code}>
                      {formatCurrencyOptionLabel(code)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {pipelines.map((p) => {
                  const selected = !creatingNew && current?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectPipeline(p)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                        selected
                          ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                          : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300"
                      }`}
                    >
                      <span>{localizeDefaultCrmLabel(p.name, locale)}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                          selected
                            ? "bg-[#ffffff]/20 text-[#ffffff]"
                            : p.kind === "projects"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-neutral-100 text-neutral-500"
                        }`}
                      >
                        {p.kind === "projects"
                          ? t("crm.projects.kindProjectsShort")
                          : t("crm.projects.kindSalesShort")}
                      </span>
                    </button>
                  );
                })}

                {canManageSettings ? (
                  <button
                    type="button"
                    onClick={() => openCreateMode(current?.kind ?? "sales")}
                    className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border px-3 text-[12.5px] font-medium transition-colors ${
                      creatingNew
                        ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                        : "border-dashed border-neutral-300 bg-[#ffffff] text-neutral-600 hover:border-neutral-400 hover:text-neutral-900"
                    }`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("crm.settingsModal.newPipeline")}</span>
                  </button>
                ) : null}
              </div>

              {creatingNew && canManageSettings ? (
                <div className="space-y-5 rounded-2xl border border-neutral-200 bg-neutral-50/40 p-5">
                  <div>
                    <h3 className="font-sans text-[15px] font-semibold tracking-[-0.01em] text-neutral-950">
                      {t("crm.settingsModal.createPipelineTitle")}
                    </h3>
                    {projectsMigrationReady ? (
                      <div className="mt-3 space-y-1.5">
                        <p className="font-sans text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                          {t("crm.settingsModal.createPipelineTypeLabel")}
                        </p>
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="inline-flex rounded-xl bg-neutral-200/70 p-1 text-[12.5px]">
                            <button
                              type="button"
                              onClick={() => switchCreateKind("sales")}
                              className={`cursor-pointer rounded-lg px-3 py-1 font-medium transition-colors ${
                                newPipelineKind === "sales"
                                  ? "bg-[#ffffff] text-neutral-950 shadow-xs"
                                  : "text-neutral-600 hover:text-neutral-900"
                              }`}
                            >
                              {t("crm.projects.kindSalesShort")}
                            </button>
                            <button
                              type="button"
                              onClick={() => switchCreateKind("projects")}
                              className={`cursor-pointer rounded-lg px-3 py-1 font-medium transition-colors ${
                                newPipelineKind === "projects"
                                  ? "bg-[#ffffff] text-neutral-950 shadow-xs"
                                  : "text-neutral-600 hover:text-neutral-900"
                              }`}
                            >
                              {t("crm.projects.kindProjectsShort")}
                            </button>
                          </div>
                          <span className="text-[12px] text-neutral-500">
                            {newPipelineKind === "projects"
                              ? t("crm.settingsModal.createKindProjectsHint")
                              : t("crm.settingsModal.createKindSalesHint")}
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Сетка из 6 нишевых шаблонов */}
                  <div>
                    <p className="font-sans text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                      {t("crm.settingsModal.templatePickerLabel")}
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {createTemplates.map((tpl) => {
                        const active = newTemplateKey === tpl.key;
                        return (
                          <button
                            key={tpl.key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectCreateTemplate(tpl.key)}
                            className={`flex cursor-pointer flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all ${
                              active
                                ? "border-neutral-900 bg-[#ffffff] ring-1 ring-neutral-900/10"
                                : "border-neutral-200 bg-[#ffffff] hover:border-neutral-300"
                            }`}
                          >
                            <span className="line-clamp-2 font-sans text-[12.5px] font-semibold leading-snug text-neutral-950">
                              {tpl.name}
                            </span>
                            <div className="flex flex-wrap items-center gap-1" aria-hidden="true">
                              {tpl.stages.map((st, idx) => (
                                <span
                                  key={`${tpl.key}-dot-${idx}`}
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: st.color }}
                                />
                              ))}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Единственное поле названия воронки */}
                  <div>
                    <label className="block text-[12px] font-medium text-neutral-600">
                      {t("crm.settingsModal.pipelineNameLabel")}
                    </label>
                    <input
                      autoFocus
                      value={newPipelineName}
                      onChange={(e) => setNewPipelineName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && newPipelineName.trim()) {
                          e.preventDefault();
                          void handleCreatePipeline();
                        }
                      }}
                      placeholder={t("crm.settingsModal.createNamePlaceholder")}
                      className="mt-1 h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-[14px] font-medium text-neutral-950 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
                    />
                  </div>

                  {/* Редактор преднастроенных этапов */}
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-sans text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                        {t("crm.settingsModal.stagesTitle")}
                      </h3>
                      <button
                        type="button"
                        onClick={() => addStageToList(setNewStages, newStages)}
                        className="inline-flex cursor-pointer items-center gap-1 font-sans text-[12.5px] font-medium text-[#cf0234] hover:underline"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t("crm.settingsModal.addStage")}</span>
                      </button>
                    </div>
                    <div className="mt-2.5 space-y-2">
                      {newStages.map((stage, index) => (
                        <div
                          key={stage.key}
                          className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200/80 bg-[#ffffff] p-2"
                        >
                          <StageColorPicker
                            value={stage.color}
                            onChange={(val) => {
                              setNewStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, color: val } : item,
                                ),
                              );
                            }}
                          />
                          <input
                            value={stage.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              setNewStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, name: val } : item,
                                ),
                              );
                            }}
                            className="h-9 min-w-[160px] flex-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[13px] outline-none"
                          />
                          <select
                            value={stage.stageType}
                            onChange={(e) => {
                              const val = e.target.value as CrmStageType;
                              setNewStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, stageType: val } : item,
                                ),
                              );
                            }}
                            className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[12.5px] outline-none"
                          >
                            <option value="active">{t("crm.settingsModal.stageTypeActive")}</option>
                            <option value="won">{t("crm.settingsModal.stageTypeWon")}</option>
                            <option value="lost">{t("crm.settingsModal.stageTypeLost")}</option>
                          </select>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={index === 0}
                              onClick={() => moveNewStage(index, -1)}
                              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={index === newStages.length - 1}
                              onClick={() => moveNewStage(index, 1)}
                              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={newStages.length <= 1}
                              onClick={() =>
                                setNewStages((prev) => prev.filter((_, idx) => idx !== index))
                              }
                              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-35"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : current ? (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="min-w-[240px] flex-1">
                      <label className="block text-[12px] font-medium text-neutral-600">
                        {t("crm.settingsModal.pipelineNameLabel")}
                      </label>
                      <input
                        value={name}
                        disabled={!canManageSettings}
                        onChange={(e) => setName(e.target.value)}
                        className="mt-1 h-10 w-full rounded-xl border border-neutral-200 px-3 text-[14px] font-medium outline-none disabled:bg-neutral-50"
                      />
                    </div>
                    {canManageSettings && !current.isDefault ? (
                      <button
                        type="button"
                        disabled={deletingPipeline}
                        onClick={() => void handleDeletePipeline()}
                        className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[12.5px] font-medium text-[#cf0234] transition-colors hover:bg-rose-100/70 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{t("crm.settingsModal.deletePipeline")}</span>
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-sans text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                        {t("crm.settingsModal.stagesTitle")}
                      </h3>
                      {canManageSettings ? (
                        <div className="flex items-center gap-3">
                          <div ref={applyTemplateRef} className="relative">
                            <button
                              type="button"
                              aria-expanded={applyTemplateOpen}
                              onClick={() => setApplyTemplateOpen((prev) => !prev)}
                              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[12px] font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50"
                            >
                              <LayoutTemplate className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                              <span>{t("crm.settingsModal.applyTemplateButton")}</span>
                              <ChevronDown className="h-3 w-3 text-neutral-400" aria-hidden="true" />
                            </button>
                            {applyTemplateOpen ? (
                              <div className="absolute right-0 z-30 mt-1.5 w-[280px] rounded-xl border border-neutral-200 bg-[#ffffff] p-1.5 shadow-xl">
                                <p className="px-2.5 py-1.5 font-sans text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
                                  {t("crm.settingsModal.applyTemplateTitle")}
                                </p>
                                <div className="max-h-[260px] space-y-0.5 overflow-y-auto">
                                  {editTemplates.map((tpl) => (
                                    <button
                                      key={tpl.key}
                                      type="button"
                                      onClick={() => {
                                        setStages(
                                          applyTemplateStagesPreservingIds(tpl.stages, stages),
                                        );
                                        setNeedsMoveTarget(false);
                                        setApplyTemplateOpen(false);
                                        toast.success(
                                          t("crm.settingsModal.templateAppliedToast", {
                                            name: tpl.name,
                                          }),
                                        );
                                      }}
                                      className="flex w-full cursor-pointer flex-col items-start gap-1 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-neutral-100"
                                    >
                                      <span className="font-sans text-[12.5px] font-medium text-neutral-900">
                                        {tpl.name}
                                      </span>
                                      <span className="flex items-center gap-1" aria-hidden="true">
                                        {tpl.stages.map((st, idx) => (
                                          <span
                                            key={`${tpl.key}-menu-dot-${idx}`}
                                            className="h-1.5 w-1.5 rounded-full"
                                            style={{ backgroundColor: st.color }}
                                          />
                                        ))}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : null}
                          </div>

                          <button
                            type="button"
                            onClick={addStage}
                            className="inline-flex cursor-pointer items-center gap-1 font-sans text-[12.5px] font-medium text-[#cf0234] hover:underline"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{t("crm.settingsModal.addStage")}</span>
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-3 space-y-2">
                      {stages.map((stage, index) => (
                        <div
                          key={stage.key}
                          className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200/80 bg-neutral-50/40 p-2"
                        >
                          <StageColorPicker
                            disabled={!canManageSettings}
                            value={stage.color}
                            onChange={(val) => {
                              setStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, color: val } : item,
                                ),
                              );
                            }}
                          />
                          <input
                            value={stage.name}
                            disabled={!canManageSettings}
                            onChange={(e) => {
                              const val = e.target.value;
                              setStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, name: val } : item,
                                ),
                              );
                            }}
                            className="h-9 min-w-[160px] flex-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[13px] outline-none"
                          />
                          <select
                            value={stage.stageType}
                            disabled={!canManageSettings}
                            onChange={(e) => {
                              const val = e.target.value as CrmStageType;
                              setStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, stageType: val } : item,
                                ),
                              );
                            }}
                            className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[12.5px] outline-none"
                          >
                            <option value="active">{t("crm.settingsModal.stageTypeActive")}</option>
                            <option value="won">{t("crm.settingsModal.stageTypeWon")}</option>
                            <option value="lost">{t("crm.settingsModal.stageTypeLost")}</option>
                          </select>

                          {canManageSettings ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={index === 0}
                                onClick={() => moveStage(index, -1)}
                                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={index === stages.length - 1}
                                onClick={() => moveStage(index, 1)}
                                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setStages((prev) => prev.filter((_, idx) => idx !== index));
                                  if (stage.id) setNeedsMoveTarget(true);
                                }}
                                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-[#ffffff] text-neutral-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>

                    {needsMoveTarget && keptExistingStages.length > 0 ? (
                      <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                        <label className="block text-[12px] font-medium text-amber-900">
                          {t("crm.settingsModal.moveDealsPrompt")}
                        </label>
                        <select
                          value={moveDealsToStageId}
                          onChange={(e) => setMoveDealsToStageId(e.target.value)}
                          className="mt-1.5 h-9 w-full rounded-lg border border-amber-300 bg-[#ffffff] px-2.5 text-[13px] outline-none"
                        >
                          <option value="">{t("crm.settingsModal.moveDealsPlaceholder")}</option>
                          {keptExistingStages.map((s) => (
                            <option key={s.key} value={s.id}>
                              {localizeDefaultCrmLabel(s.name, locale)}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <h3 className="font-sans text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                      {t("crm.settingsModal.lostReasonsTitle")}
                    </h3>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {lostReasons.map((reason) => (
                        <span
                          key={reason}
                          className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 text-[12.5px] text-neutral-800"
                        >
                          <span>{localizeDefaultCrmLabel(reason, locale)}</span>
                          {canManageSettings ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLostReasons((prev) => prev.filter((item) => item !== reason))
                              }
                              className="text-neutral-400 hover:text-[#cf0234]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                    {canManageSettings ? (
                      <div className="mt-2.5 flex gap-2">
                        <input
                          value={reasonDraft}
                          onChange={(e) => setReasonDraft(e.target.value)}
                          placeholder={t("crm.settingsModal.addReasonPlaceholder")}
                          className="h-9 flex-1 rounded-xl border border-neutral-200 px-3 text-[13px] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const clean = reasonDraft.trim();
                            if (clean && !lostReasons.includes(clean)) {
                              setLostReasons((prev) => [...prev, clean]);
                            }
                            setReasonDraft("");
                          }}
                          className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] font-medium text-neutral-700"
                        >
                          {t("common.add")}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Автопередача в реализацию (для воронок продаж) */}
                  {current.kind !== "projects" && projectsMigrationReady ? (
                    <div className="space-y-3 rounded-2xl border border-neutral-200 bg-neutral-50/50 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 className="font-sans text-[14px] font-semibold tracking-[-0.01em] text-neutral-900">
                            {t("crm.projects.settingsHandoffTitle")}
                          </h3>
                          <p className="mt-0.5 text-[12px] text-neutral-500">
                            {t("crm.projects.settingsHandoffSubtitle")}
                          </p>
                        </div>
                        {canManageSettings ? (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={handoffEnabled}
                            disabled={projectPipelines.length === 0}
                            onClick={() => {
                              const next = !handoffEnabled;
                              setHandoffEnabled(next);
                              if (next && !handoffTargetPipelineId && projectPipelines[0]) {
                                setHandoffTargetPipelineId(projectPipelines[0].id);
                                const firstActive = projectPipelines[0].stages.find(
                                  (s) => s.stageType === "active",
                                );
                                setHandoffTargetStageId(firstActive?.id ?? "");
                              }
                            }}
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-40 ${
                              handoffEnabled ? "bg-neutral-900" : "bg-neutral-200"
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 rounded-full bg-[#ffffff] transition-transform ${
                                handoffEnabled ? "translate-x-[18px]" : "translate-x-[3px]"
                              }`}
                            />
                          </button>
                        ) : null}
                      </div>

                      {projectPipelines.length === 0 ? (
                        <p className="text-[12px] text-neutral-500">
                          {t("crm.projects.settingsNoProjectPipelinesHint")}
                        </p>
                      ) : handoffEnabled ? (
                        <div className="space-y-3 border-t border-neutral-200/70 pt-3">
                          <div className="space-y-1.5">
                            <p className="text-[11.5px] font-medium text-neutral-600">
                              {t("crm.projects.settingsHandoffModeLabel")}
                            </p>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {(
                                [
                                  {
                                    value: "ask_if_multiple" as const,
                                    title: t("crm.projects.settingsHandoffModeAskTitle"),
                                    desc: t("crm.projects.settingsHandoffModeAskDesc"),
                                  },
                                  {
                                    value: "auto_default" as const,
                                    title: t("crm.projects.settingsHandoffModeAutoTitle"),
                                    desc: t("crm.projects.settingsHandoffModeAutoDesc"),
                                  },
                                ] as const
                              ).map((option) => {
                                const selected = handoffMode === option.value;
                                return (
                                  <button
                                    key={option.value}
                                    type="button"
                                    disabled={!canManageSettings}
                                    aria-pressed={selected}
                                    onClick={() => setHandoffMode(option.value)}
                                    className={`flex cursor-pointer flex-col items-start rounded-xl border p-3 text-left transition-colors disabled:opacity-50 ${
                                      selected
                                        ? "border-neutral-900 bg-[#ffffff] ring-1 ring-neutral-900/10"
                                        : "border-neutral-200 bg-[#ffffff] hover:border-neutral-300"
                                    }`}
                                  >
                                    <div className="flex w-full items-center gap-2">
                                      <span
                                        className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                                          selected ? "border-neutral-900" : "border-neutral-300"
                                        }`}
                                        aria-hidden="true"
                                      >
                                        {selected ? (
                                          <span className="h-2 w-2 rounded-full bg-neutral-900" />
                                        ) : null}
                                      </span>
                                      <span className="font-sans text-[12.5px] font-medium leading-tight text-neutral-950">
                                        {option.title}
                                      </span>
                                    </div>
                                    <p className="mt-1 pl-6 text-[11.5px] leading-snug text-neutral-500">
                                      {option.desc}
                                    </p>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <label className="grid gap-1">
                              <span className="text-[11.5px] font-medium text-neutral-600">
                                {t("crm.projects.settingsTargetPipeline")}
                              </span>
                              <select
                                disabled={!canManageSettings}
                                value={handoffTargetPipelineId || selectedHandoffPipeline?.id || ""}
                                onChange={(e) => {
                                  const nextPipeId = e.target.value;
                                  setHandoffTargetPipelineId(nextPipeId);
                                  const nextPipe = projectPipelines.find((p) => p.id === nextPipeId);
                                  const firstActive = nextPipe?.stages.find(
                                    (s) => s.stageType === "active",
                                  );
                                  setHandoffTargetStageId(firstActive?.id ?? "");
                                }}
                                className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                              >
                                {projectPipelines.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {localizeDefaultCrmLabel(p.name, locale)}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="grid gap-1">
                              <span className="text-[11.5px] font-medium text-neutral-600">
                                {t("crm.projects.settingsTargetStage")}
                              </span>
                              <select
                                disabled={!canManageSettings}
                                value={handoffTargetStageId}
                                onChange={(e) => setHandoffTargetStageId(e.target.value)}
                                className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none"
                              >
                                <option value="">{t("crm.projects.settingsFirstStage")}</option>
                                {(selectedHandoffPipeline?.stages ?? [])
                                  .filter((s) => s.stageType === "active")
                                  .map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {localizeDefaultCrmLabel(s.name, locale)}
                                    </option>
                                  ))}
                              </select>
                            </label>
                          </div>

                          <label className="flex cursor-pointer items-center justify-between gap-3">
                            <span className="text-[12.5px] font-medium text-neutral-700">
                              {t("crm.projects.settingsCopyFiles")}
                            </span>
                            <button
                              type="button"
                              role="switch"
                              disabled={!canManageSettings}
                              aria-checked={handoffCopyFiles}
                              onClick={() => setHandoffCopyFiles((prev) => !prev)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-40 ${
                                handoffCopyFiles ? "bg-neutral-900" : "bg-neutral-200"
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 rounded-full bg-[#ffffff] transition-transform ${
                                  handoffCopyFiles ? "translate-x-[18px]" : "translate-x-[3px]"
                                }`}
                              />
                            </button>
                          </label>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Базовый чек-лист нового проекта (для воронок проектов) */}
                  {current.kind === "projects" && projectsMigrationReady ? (
                    <div className="space-y-3 rounded-2xl border border-neutral-200 bg-neutral-50/50 p-4">
                      <div>
                        <h3 className="font-sans text-[14px] font-semibold tracking-[-0.01em] text-neutral-900">
                          {t("crm.projects.settingsChecklistTitle")}
                        </h3>
                        <p className="mt-0.5 text-[12px] text-neutral-500">
                          {t("crm.projects.settingsChecklistSubtitle")}
                        </p>
                      </div>

                      {defaultChecklist.length > 0 ? (
                        <div className="space-y-1.5">
                          {defaultChecklist.map((item, idx) => (
                            <div
                              key={`${item}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-800"
                            >
                              <span className="truncate">{item}</span>
                              {canManageSettings ? (
                                <button
                                  type="button"
                                  aria-label={t("common.delete")}
                                  onClick={() =>
                                    setDefaultChecklist((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="cursor-pointer text-neutral-400 hover:text-[#cf0234]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {canManageSettings ? (
                        <div className="flex gap-2">
                          <input
                            value={checklistDraft}
                            onChange={(e) => setChecklistDraft(e.target.value)}
                            placeholder={t("crm.projects.settingsChecklistPlaceholder")}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                const clean = checklistDraft.trim();
                                if (clean && !defaultChecklist.includes(clean)) {
                                  setDefaultChecklist((prev) => [...prev, clean]);
                                }
                                setChecklistDraft("");
                              }
                            }}
                            className="h-9 flex-1 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const clean = checklistDraft.trim();
                              if (clean && !defaultChecklist.includes(clean)) {
                                setDefaultChecklist((prev) => [...prev, clean]);
                              }
                              setChecklistDraft("");
                            }}
                            className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] font-medium text-neutral-700"
                          >
                            {t("common.add")}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          {tab === "fields" ? (
            <div className="space-y-5">
              <div className="inline-flex rounded-xl bg-neutral-100 p-1 text-[12.5px]">
                {(
                  [
                    ["deal", t("crm.settingsModal.dealFields")],
                    ["contact", t("crm.settingsModal.contactFields")],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFieldEntity(id)}
                    className={`rounded-lg px-3 py-1.5 transition-colors ${
                      fieldEntity === id
                        ? "bg-[#ffffff] font-medium text-neutral-950 shadow-xs"
                        : "text-neutral-500 hover:text-neutral-900"
                    }`}
                  >
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {canManageSettings ? (
                <form
                  onSubmit={(e) => void handleAddField(e)}
                  className="grid grid-cols-1 gap-2 rounded-2xl border border-neutral-200/80 bg-neutral-50/50 p-3.5 sm:grid-cols-[1fr_160px_auto]"
                >
                  <input
                    value={newFieldLabel}
                    onChange={(e) => setNewFieldLabel(e.target.value)}
                    placeholder={t("crm.settingsModal.fieldNamePlaceholder")}
                    className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] outline-none"
                  />
                  <select
                    value={newFieldType}
                    onChange={(e) => setNewFieldType(e.target.value as CrmFieldType)}
                    className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] outline-none"
                  >
                    {FIELD_TYPE_IDS.map((typeId) => (
                      <option key={typeId} value={typeId}>
                        {fieldTypeLabel(typeId)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={savingField}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-strike px-3.5 text-[12.5px] font-medium text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-60"
                  >
                    {savingField ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    <span>{t("common.add")}</span>
                  </button>
                  {newFieldType === "select" ? (
                    <input
                      value={newFieldOptions}
                      onChange={(e) => setNewFieldOptions(e.target.value)}
                      placeholder={t("crm.settingsModal.fieldOptionsPlaceholder")}
                      className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] outline-none sm:col-span-3"
                    />
                  ) : null}
                </form>
              ) : null}

              <div className="space-y-2">
                {entityFields.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-neutral-200 py-8 text-center text-[13px] text-neutral-400">
                    {t("crm.settingsModal.fieldsEmpty")}
                  </p>
                ) : (
                  entityFields.map((field) => (
                    <div
                      key={field.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200/80 bg-[#ffffff] px-4 py-2.5"
                    >
                      <div>
                        <p className="text-[13.5px] font-medium text-neutral-950">
                          <span>{field.label}</span>
                          <span className="ml-2 font-mono text-[11px] text-neutral-400">
                            {field.fieldKey}
                          </span>
                        </p>
                        <p className="text-[12px] text-neutral-500">
                          {fieldTypeLabel(field.fieldType)}
                          {field.fieldType === "select" && field.options.length > 0
                            ? ` · ${field.options.join(", ")}`
                            : ""}
                        </p>
                      </div>
                      {canManageSettings ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteField(field.id)}
                          className="text-neutral-400 hover:text-[#cf0234]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {tab === "team" ? (
            <TeamTab
              teamMembers={teamMembers}
              teamSettings={teamSettings}
              actorRole={actorRole}
              isPlatformAdmin={isPlatformAdmin}
              canManageTeam={canManageSettings || canManageTeam}
              onTeamSettingsChanged={onTeamSettingsChanged}
              onMembersChanged={onMembersChanged}
            />
          ) : null}

          {tab === "integrations" ? (
            <IntegrationsTab
              pipelines={pipelines}
              dealFields={fields.filter((f) => f.entityType === "deal")}
              teamMembers={teamMembers}
              canManageSettings={canManageSettings}
              onTelephonyChanged={onTelephonyChanged}
            />
          ) : null}

          {tab === "triggers" ? (
            <TriggersTab
              pipelines={pipelines}
              activePipelineId={activePipelineId}
              canManageSettings={canManageSettings}
            />
          ) : null}

          {error ? <p className="mt-4 text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-neutral-100 px-6 py-4">
          {tab === "pipelines" && creatingNew && canManageSettings ? (
            <>
              <button
                type="button"
                disabled={savingPipeline}
                onClick={() => {
                  setCreatingNew(false);
                  setError("");
                }}
                className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-4 font-sans text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-60"
              >
                <span>{t("common.cancel")}</span>
              </button>
              <button
                type="button"
                disabled={savingPipeline || !newPipelineName.trim()}
                onClick={() => void handleCreatePipeline()}
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-strike px-4 font-sans text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingPipeline ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>
                  {savingPipeline
                    ? t("crm.settingsModal.savingButton")
                    : t("crm.settingsModal.createPipelineSubmit")}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-4 font-sans text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
              >
                <span>{t("common.close")}</span>
              </button>
              {tab === "pipelines" && canManageSettings ? (
                <button
                  type="button"
                  disabled={savingPipeline || !current}
                  onClick={() => void handleSavePipeline()}
                  className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-strike px-4 font-sans text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:opacity-60"
                >
                  {savingPipeline ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>
                    {savingPipeline
                      ? t("crm.settingsModal.savingButton")
                      : t("crm.settingsModal.savePipeline")}
                  </span>
                </button>
              ) : null}
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
