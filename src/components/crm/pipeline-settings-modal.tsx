"use client";

import { ArrowDown, ArrowUp, Loader2, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";

import { CrmApiError, crmFetch } from "@/components/crm/crm-api";
import { StageColorPicker } from "@/components/crm/stage-color-picker";
import {
  CRM_STAGE_COLOR_PRESETS,
  type CrmPipeline,
  type CrmStageType,
} from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type EditableStage = {
  key: string;
  id?: string;
  name: string;
  color: string;
  stageType: CrmStageType;
};

type PipelineSettingsModalProps = {
  pipelines: CrmPipeline[];
  activePipelineId: string;
  onClose: () => void;
  onPipelinesChanged: (pipelines: CrmPipeline[], preferredPipelineId?: string) => void;
};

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

export function PipelineSettingsModal({
  pipelines,
  activePipelineId,
  onClose,
  onPipelinesChanged,
}: PipelineSettingsModalProps) {
  const { locale, t } = useI18n();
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
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  function selectPipeline(pipeline: CrmPipeline) {
    setSelectedId(pipeline.id);
    setName(pipeline.name);
    setStages(toEditableStages(pipeline));
    setLostReasons([...pipeline.lostReasons]);
    setMoveDealsToStageId("");
    setNeedsMoveTarget(false);
    setError("");
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleSave() {
    if (!current || saving) return;
    setError("");
    setSaving(true);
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
      setSaving(false);
    }
  }

  async function handleCreatePipeline() {
    const clean = newPipelineName.trim();
    if (!clean || saving) return;
    setError("");
    setSaving(true);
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
      setSaving(false);
    }
  }

  async function handleDeletePipeline() {
    if (!current || current.isDefault || deleting) return;
    setError("");
    setDeleting(true);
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
      setDeleting(false);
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
    const nextStage: EditableStage = {
      key: `new-${Date.now()}-${Math.random()}`,
      name: t("crm.settingsModal.newStageName"),
      color: CRM_STAGE_COLOR_PRESETS[stages.length % CRM_STAGE_COLOR_PRESETS.length] ?? "#2563eb",
      stageType: "active",
    };
    const copy = [...stages];
    copy.splice(insertAt, 0, nextStage);
    setStages(copy);
  }

  const keptExistingStages = stages.filter((s) => Boolean(s.id));

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative flex max-h-[90vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-[#ffffff] text-neutral-950 shadow-2xl [&_h2]:font-sans [&_h3]:font-sans [&_h4]:font-sans">
        <header className="flex items-center justify-between border-b border-neutral-200/80 px-6 py-4">
          <div>
            <h2 className="font-sans text-[19px] font-semibold tracking-[-0.02em] text-neutral-950">
              <span>{t("crm.settingsModal.tabPipelines")}</span>
            </h2>
            <p className="mt-0.5 font-sans text-[12.5px] text-neutral-500">
              <span>{t("crm.settingsModal.pipelinesSubtitle")}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200/80 bg-neutral-50/70 px-6 py-3">
          {pipelines.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => selectPipeline(p)}
              className={`cursor-pointer rounded-xl border px-3 py-1.5 font-sans text-[12.5px] font-medium transition-colors ${
                current?.id === p.id
                  ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                  : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300"
              }`}
            >
              <span>{localizeDefaultCrmLabel(p.name, locale)}</span>
            </button>
          ))}

          {creatingNew ? (
            <div className="flex items-center gap-1.5">
              <input
                value={newPipelineName}
                onChange={(e) => setNewPipelineName(e.target.value)}
                placeholder={t("crm.settingsModal.newPipelinePlaceholder")}
                className="h-8 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[12.5px] outline-none"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreatePipeline();
                }}
              />
              <button
                type="button"
                onClick={() => void handleCreatePipeline()}
                className="h-8 cursor-pointer rounded-lg bg-strike px-3 font-sans text-[12px] font-medium text-[#ffffff] hover:bg-[#b5022d]"
              >
                <span>{t("common.create")}</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatingNew(false)}
                className="h-8 cursor-pointer px-2 font-sans text-[12px] text-neutral-500"
              >
                <span>{t("common.cancel")}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingNew(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-dashed border-neutral-300 bg-[#ffffff] px-3 font-sans text-[12.5px] font-medium text-neutral-600 hover:border-neutral-400 hover:text-neutral-900"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("crm.settingsModal.newPipeline")}</span>
            </button>
          )}
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {current ? (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[240px] flex-1">
                  <label className="block font-sans text-[12px] font-medium text-neutral-600">
                    <span>{t("crm.settingsModal.pipelineNameLabel")}</span>
                  </label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-[14px] font-medium text-neutral-950 outline-none"
                  />
                </div>
                {!current.isDefault ? (
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeletePipeline()}
                    className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 font-sans text-[12.5px] font-medium text-[#cf0234] hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t("crm.settingsModal.deletePipeline")}</span>
                  </button>
                ) : null}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <h3 className="font-sans text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                    <span>{t("crm.settingsModal.stagesTitle")}</span>
                  </h3>
                  <button
                    type="button"
                    onClick={addStage}
                    className="inline-flex cursor-pointer items-center gap-1 font-sans text-[12.5px] font-medium text-[#cf0234] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("crm.settingsModal.addStage")}</span>
                  </button>
                </div>

                <div className="mt-3 space-y-2">
                  {stages.map((stage, index) => (
                    <div
                      key={stage.key}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200/80 bg-neutral-50/40 p-2"
                    >
                      <StageColorPicker
                        value={stage.color}
                        onChange={(val) => {
                          setStages((prev) =>
                            prev.map((item, idx) => (idx === index ? { ...item, color: val } : item)),
                          );
                        }}
                      />
                      <input
                        value={stage.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStages((prev) =>
                            prev.map((item, idx) => (idx === index ? { ...item, name: val } : item)),
                          );
                        }}
                        className="h-9 min-w-[160px] flex-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[13px] outline-none"
                      />
                      <select
                        value={stage.stageType}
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
                    </div>
                  ))}
                </div>

                {needsMoveTarget && keptExistingStages.length > 0 ? (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                    <label className="block font-sans text-[12px] font-medium text-amber-900">
                      <span>{t("crm.settingsModal.moveDealsPrompt")}</span>
                    </label>
                    <select
                      value={moveDealsToStageId}
                      onChange={(e) => setMoveDealsToStageId(e.target.value)}
                      className="mt-1.5 h-9 w-full rounded-lg border border-amber-300 bg-[#ffffff] px-2.5 font-sans text-[13px] outline-none"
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
                  <span>{t("crm.settingsModal.lostReasonsTitle")}</span>
                </h3>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {lostReasons.map((reason) => (
                    <span
                      key={reason}
                      className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 font-sans text-[12.5px] text-neutral-800"
                    >
                      <span>{localizeDefaultCrmLabel(reason, locale)}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setLostReasons((prev) => prev.filter((item) => item !== reason))
                        }
                        className="cursor-pointer text-neutral-400 hover:text-[#cf0234]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="mt-2.5 flex gap-2">
                  <input
                    value={reasonDraft}
                    onChange={(e) => setReasonDraft(e.target.value)}
                    placeholder={t("crm.settingsModal.addReasonPlaceholder")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const clean = reasonDraft.trim();
                        if (clean && !lostReasons.includes(clean)) {
                          setLostReasons((prev) => [...prev, clean]);
                        }
                        setReasonDraft("");
                      }
                    }}
                    className="h-9 flex-1 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-[13px] outline-none"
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
                    className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 font-sans text-[12.5px] font-medium text-neutral-700 hover:bg-neutral-50"
                  >
                    <span>{t("common.add")}</span>
                  </button>
                </div>
              </div>
            </>
          ) : null}

          {error ? <p className="font-sans text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-neutral-100 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-4 font-sans text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
          >
            <span>{t("common.close")}</span>
          </button>
          <button
            type="button"
            disabled={saving || !current}
            onClick={() => void handleSave()}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-strike px-4 font-sans text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{t("crm.settingsModal.saveChanges")}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
