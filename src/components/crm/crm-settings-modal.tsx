"use client";

import { ArrowDown, ArrowUp, Loader2, Plus, ShieldAlert, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";

import { CrmApiError, crmFetch } from "@/components/crm/crm-api";
import { IntegrationsTab } from "@/components/crm/settings/integrations-tab";
import { TeamTab } from "@/components/crm/settings/team-tab";
import { TriggersTab } from "@/components/crm/settings/triggers-tab";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import type {
  CrmFieldDefinition,
  CrmFieldEntityType,
  CrmFieldType,
  CrmTeamMember,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import type { TeamRole } from "@/lib/team-permissions";
import {
  CRM_STAGE_COLOR_PRESETS,
  type CrmPipeline,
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
  const [savingPipeline, setSavingPipeline] = useState(false);
  const [deletingPipeline, setDeletingPipeline] = useState(false);

  // Custom fields tab state
  const [fieldEntity, setFieldEntity] = useState<CrmFieldEntityType>("deal");
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newFieldType, setNewFieldType] = useState<CrmFieldType>("text");
  const [newFieldOptions, setNewFieldOptions] = useState("");
  const [savingField, setSavingField] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function selectPipeline(pipeline: CrmPipeline) {
    setSelectedId(pipeline.id);
    setName(pipeline.name);
    setStages(toEditableStages(pipeline));
    setLostReasons([...pipeline.lostReasons]);
    setMoveDealsToStageId("");
    setNeedsMoveTarget(false);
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
            ...(moveDealsToStageId ? { moveDealsToStageId } : {}),
          }),
        },
      );
      const nextList = pipelines.map((p) => (p.id === res.pipeline.id ? res.pipeline : p));
      setNeedsMoveTarget(false);
      onPipelinesChanged(nextList, res.pipeline.id);
    } catch (err) {
      if (err instanceof CrmApiError && err.code === "MOVE_TARGET_REQUIRED") {
        setNeedsMoveTarget(true);
      }
      setError(err instanceof Error ? err.message : t("crm.settingsModal.errSavePipeline"));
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
      const res = await crmFetch<{ pipeline: CrmPipeline }>("/api/crm/pipelines", {
        method: "POST",
        body: JSON.stringify({ name: clean }),
      });
      const nextList = [...pipelines, res.pipeline];
      setCreatingNew(false);
      setNewPipelineName("");
      onPipelinesChanged(nextList, res.pipeline.id);
      selectPipeline(res.pipeline);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.settingsModal.errCreatePipeline"));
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
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.settingsModal.errDeletePipeline"));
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

  function addStage() {
    const lastActiveIndex = stages.reduce(
      (acc, s, idx) => (s.stageType === "active" ? idx : acc),
      -1,
    );
    const insertAt = lastActiveIndex >= 0 ? lastActiveIndex + 1 : stages.length;
    const copy = [...stages];
    copy.splice(insertAt, 0, {
      key: `new-${Date.now()}-${Math.random()}`,
      name: t("crm.settingsModal.newStageName"),
      color: CRM_STAGE_COLOR_PRESETS[stages.length % CRM_STAGE_COLOR_PRESETS.length] ?? "#2563eb",
      stageType: "active",
    });
    setStages(copy);
  }

  const keptExistingStages = stages.filter((s) => Boolean(s.id));
  const entityFields = fields.filter((f) => f.entityType === fieldEntity);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-950 shadow-2xl">
        <header className="flex items-center justify-between border-b border-zinc-200/80 px-6 py-4">
          <div>
            <h2 className="text-[18px] font-semibold tracking-tight text-zinc-950">
              <span>{t("crm.settingsModal.title")}</span>
            </h2>
            <div className="mt-2 flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1">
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
                  className={`rounded-[9px] px-3 py-1 text-[12.5px] transition-colors ${
                    tab === id
                      ? "bg-white font-medium text-zinc-950 shadow-xs"
                      : "text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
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
              <div className="flex flex-wrap items-center gap-2">
                {pipelines.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectPipeline(p)}
                    className={`rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                      current?.id === p.id
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
                    }`}
                  >
                    <span>{localizeDefaultCrmLabel(p.name, locale)}</span>
                  </button>
                ))}

                {canManageSettings ? (
                  creatingNew ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={newPipelineName}
                        onChange={(e) => setNewPipelineName(e.target.value)}
                        placeholder={t("crm.settingsModal.pipelineNameLabel")}
                        className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleCreatePipeline()}
                        className="h-8 rounded-lg bg-[#cf0234] px-3 text-[12px] font-medium text-white"
                      >
                        {t("common.create")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreatingNew(false)}
                        className="h-8 px-2 text-[12px] text-zinc-500"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCreatingNew(true)}
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-dashed border-zinc-300 bg-white px-3 text-[12.5px] font-medium text-zinc-600 hover:border-zinc-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("crm.settingsModal.newPipeline")}</span>
                    </button>
                  )
                ) : null}
              </div>

              {current ? (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="min-w-[240px] flex-1">
                      <label className="block text-[12px] font-medium text-zinc-600">
                        {t("crm.settingsModal.pipelineNameLabel")}
                      </label>
                      <input
                        value={name}
                        disabled={!canManageSettings}
                        onChange={(e) => setName(e.target.value)}
                        className="mt-1 h-10 w-full rounded-xl border border-zinc-200 px-3 text-[14px] font-medium outline-none disabled:bg-zinc-50"
                      />
                    </div>
                    {canManageSettings && !current.isDefault ? (
                      <button
                        type="button"
                        disabled={deletingPipeline}
                        onClick={() => void handleDeletePipeline()}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[12.5px] font-medium text-[#cf0234]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{t("crm.settingsModal.deletePipeline")}</span>
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
                        {t("crm.settingsModal.stagesTitle")}
                      </h3>
                      {canManageSettings ? (
                        <button
                          type="button"
                          onClick={addStage}
                          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#cf0234] hover:underline"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{t("crm.settingsModal.addStage")}</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="mt-3 space-y-2">
                      {stages.map((stage, index) => (
                        <div
                          key={stage.key}
                          className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/40 p-2"
                        >
                          <input
                            type="color"
                            disabled={!canManageSettings}
                            value={stage.color}
                            onChange={(e) => {
                              const val = e.target.value;
                              setStages((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, color: val } : item,
                                ),
                              );
                            }}
                            className="h-7 w-7 cursor-pointer rounded-md border border-zinc-200 bg-white p-0.5"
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
                            className="h-8 min-w-[160px] flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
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
                            className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] outline-none"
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
                                className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-600 disabled:opacity-35"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={index === stages.length - 1}
                                onClick={() => moveStage(index, 1)}
                                className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-600 disabled:opacity-35"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setStages((prev) => prev.filter((_, idx) => idx !== index));
                                  if (stage.id) setNeedsMoveTarget(true);
                                }}
                                className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-400 hover:text-[#cf0234]"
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
                          className="mt-1.5 h-9 w-full rounded-lg border border-amber-300 bg-white px-2.5 text-[13px] outline-none"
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
                    <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
                      {t("crm.settingsModal.lostReasonsTitle")}
                    </h3>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {lostReasons.map((reason) => (
                        <span
                          key={reason}
                          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-[12.5px] text-zinc-800"
                        >
                          <span>{localizeDefaultCrmLabel(reason, locale)}</span>
                          {canManageSettings ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLostReasons((prev) => prev.filter((item) => item !== reason))
                              }
                              className="text-zinc-400 hover:text-[#cf0234]"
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
                          className="h-9 flex-1 rounded-xl border border-zinc-200 px-3 text-[13px] outline-none"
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
                          className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[12.5px] font-medium text-zinc-700"
                        >
                          {t("common.add")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {tab === "fields" ? (
            <div className="space-y-5">
              <div className="inline-flex rounded-xl bg-zinc-100 p-1 text-[12.5px]">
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
                        ? "bg-white font-medium text-zinc-950 shadow-xs"
                        : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {canManageSettings ? (
                <form
                  onSubmit={(e) => void handleAddField(e)}
                  className="grid grid-cols-1 gap-2 rounded-2xl border border-zinc-200/80 bg-zinc-50/50 p-3.5 sm:grid-cols-[1fr_160px_auto]"
                >
                  <input
                    value={newFieldLabel}
                    onChange={(e) => setNewFieldLabel(e.target.value)}
                    placeholder={t("crm.settingsModal.fieldNamePlaceholder")}
                    className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none"
                  />
                  <select
                    value={newFieldType}
                    onChange={(e) => setNewFieldType(e.target.value as CrmFieldType)}
                    className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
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
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#cf0234] px-3.5 text-[12.5px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-60"
                  >
                    {savingField ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    <span>{t("common.add")}</span>
                  </button>
                  {newFieldType === "select" ? (
                    <input
                      value={newFieldOptions}
                      onChange={(e) => setNewFieldOptions(e.target.value)}
                      placeholder={t("crm.settingsModal.fieldOptionsPlaceholder")}
                      className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[12.5px] outline-none sm:col-span-3"
                    />
                  ) : null}
                </form>
              ) : null}

              <div className="space-y-2">
                {entityFields.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-zinc-200 py-8 text-center text-[13px] text-zinc-400">
                    {t("crm.settingsModal.fieldsEmpty")}
                  </p>
                ) : (
                  entityFields.map((field) => (
                    <div
                      key={field.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-2.5"
                    >
                      <div>
                        <p className="text-[13.5px] font-medium text-zinc-950">
                          <span>{field.label}</span>
                          <span className="ml-2 font-mono text-[11px] text-zinc-400">
                            {field.fieldKey}
                          </span>
                        </p>
                        <p className="text-[12px] text-zinc-500">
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
                          className="text-zinc-400 hover:text-[#cf0234]"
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

        <footer className="flex items-center justify-end gap-2 border-t border-zinc-200/80 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-700"
          >
            <span>{t("common.close")}</span>
          </button>
          {tab === "pipelines" && canManageSettings ? (
            <button
              type="button"
              disabled={savingPipeline || !current}
              onClick={() => void handleSavePipeline()}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-60"
            >
              {savingPipeline ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{t("crm.settingsModal.savePipeline")}</span>
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
