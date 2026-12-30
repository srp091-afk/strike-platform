"use client";

import { FolderKanban, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { CrmTeamMember } from "@/lib/crm/phase3-types";
import type { CrmDeal, CrmPipeline } from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

export type HandoffModalConfirmPayload = {
  targetPipelineId: string;
  targetStageId: string | null;
  amount: number;
  ownerId: string | null;
  ownerName: string | null;
};

type HandoffDealModalProps = {
  mode: "win" | "manual";
  deal: CrmDeal;
  sourcePipeline: CrmPipeline;
  projectPipelines: CrmPipeline[];
  teamMembers: CrmTeamMember[];
  defaultOwnerId?: string | null;
  submitting?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: (payload: HandoffModalConfirmPayload) => void | Promise<void>;
  onSkipHandoff?: () => void | Promise<void>;
};

export function HandoffDealModal({
  mode,
  deal,
  sourcePipeline,
  projectPipelines,
  teamMembers,
  defaultOwnerId = null,
  submitting = false,
  error = "",
  onCancel,
  onConfirm,
  onSkipHandoff,
}: HandoffDealModalProps) {
  const { locale, t } = useI18n();

  const initialPipeline = useMemo(() => {
    const preferred = sourcePipeline.handoffTargetPipelineId;
    if (preferred) {
      const found = projectPipelines.find((p) => p.id === preferred);
      if (found) return found;
    }
    return projectPipelines[0] ?? null;
  }, [projectPipelines, sourcePipeline.handoffTargetPipelineId]);

  const [targetPipelineId, setTargetPipelineId] = useState(initialPipeline?.id ?? "");
  const selectedPipeline = useMemo(
    () => projectPipelines.find((p) => p.id === targetPipelineId) ?? initialPipeline,
    [projectPipelines, targetPipelineId, initialPipeline],
  );
  const activeStages = useMemo(
    () => (selectedPipeline?.stages ?? []).filter((s) => s.stageType === "active"),
    [selectedPipeline],
  );

  const [targetStageId, setTargetStageId] = useState(() => {
    if (!initialPipeline) return "";
    const stages = initialPipeline.stages.filter((s) => s.stageType === "active");
    const preferredStage = sourcePipeline.handoffTargetStageId;
    if (preferredStage && stages.some((s) => s.id === preferredStage)) {
      return preferredStage;
    }
    return stages[0]?.id ?? initialPipeline.stages[0]?.id ?? "";
  });

  const [amountDraft, setAmountDraft] = useState(() =>
    deal.amount > 0 ? String(deal.amount) : "",
  );
  const [ownerId, setOwnerId] = useState(() => deal.ownerId ?? defaultOwnerId ?? "");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (submitting) return;
      event.stopPropagation();
      onCancel();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel, submitting]);

  function handleSelectPipeline(nextId: string) {
    setTargetPipelineId(nextId);
    const nextPipe = projectPipelines.find((p) => p.id === nextId);
    const firstActive = nextPipe?.stages.find((s) => s.stageType === "active");
    setTargetStageId(firstActive?.id ?? nextPipe?.stages[0]?.id ?? "");
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting || !selectedPipeline) return;
    const parsed = amountDraft.trim()
      ? Number(amountDraft.replace(/\s+/g, "").replace(",", "."))
      : 0;
    const amount = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0;
    const cleanOwnerId = ownerId.trim() || null;
    const ownerMember = cleanOwnerId
      ? teamMembers.find((m) => m.userId === cleanOwnerId) ?? null
      : null;

    void onConfirm({
      targetPipelineId: selectedPipeline.id,
      targetStageId: targetStageId || activeStages[0]?.id || null,
      amount,
      ownerId: cleanOwnerId,
      ownerName: ownerMember?.name ?? (cleanOwnerId === deal.ownerId ? deal.ownerName : null),
    });
  }

  const isWinMode = mode === "win";

  return (
    <div className="fixed inset-0 z-[105] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        disabled={submitting}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={() => {
          if (!submitting) onCancel();
        }}
      />

      <form
        onSubmit={handleSubmit}
        className="studio-ink relative w-full max-w-[460px] rounded-2xl border border-neutral-200 bg-[#ffffff] p-5 font-sans text-neutral-950 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="flex items-center gap-2 font-sans text-[16px] font-semibold tracking-[-0.015em] text-neutral-950">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-neutral-100 text-neutral-700">
                <FolderKanban className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="truncate">
                {isWinMode
                  ? t("crm.projects.handoffModalWinTitle")
                  : t("crm.projects.handoffModalManualTitle")}
              </span>
            </h3>
            <p className="mt-1 truncate text-[12.5px] text-neutral-500" title={deal.title}>
              <span>{deal.title}</span>
            </p>
          </div>
          <button
            type="button"
            aria-label={t("common.close")}
            disabled={submitting}
            onClick={onCancel}
            className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3.5">
          <label className="grid gap-1">
            <span className="text-[11.5px] font-medium text-neutral-600">
              {t("crm.projects.handoffModalPipelineLabel")}
            </span>
            <select
              autoFocus
              required
              disabled={submitting}
              value={selectedPipeline?.id ?? ""}
              onChange={(e) => handleSelectPipeline(e.target.value)}
              className="h-9 w-full cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] font-medium text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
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
              {t("crm.projects.handoffModalStageLabel")}
            </span>
            <select
              disabled={submitting}
              value={targetStageId}
              onChange={(e) => setTargetStageId(e.target.value)}
              className="h-9 w-full cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
            >
              {activeStages.map((s) => (
                <option key={s.id} value={s.id}>
                  {localizeDefaultCrmLabel(s.name, locale)}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="text-[11.5px] font-medium text-neutral-600">
                {t("crm.projects.handoffModalAmountLabel")}
              </span>
              <div className="relative flex items-center">
                <input
                  inputMode="decimal"
                  disabled={submitting}
                  value={amountDraft}
                  placeholder="0"
                  onChange={(e) => setAmountDraft(e.target.value)}
                  className="h-9 w-full rounded-xl border border-neutral-200 bg-[#ffffff] pl-3 pr-12 text-[13px] font-medium tabular-nums text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                />
                <span className="pointer-events-none absolute right-3 text-[11.5px] font-medium text-neutral-400">
                  {deal.currency || "USD"}
                </span>
              </div>
            </label>

            <label className="grid gap-1">
              <span className="text-[11.5px] font-medium text-neutral-600">
                {t("crm.projects.handoffModalOwnerLabel")}
              </span>
              <select
                disabled={submitting}
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                className="h-9 w-full cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
              >
                <option value="">{t("crm.drawer.unassigned")}</option>
                {teamMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {error ? (
          <p className="mt-3 text-[12.5px] font-medium text-[#cf0234]">{error}</p>
        ) : null}

        <div className="mt-5 flex flex-col gap-2 border-t border-neutral-100 pt-4">
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50"
            >
              <span>{t("common.cancel")}</span>
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedPipeline}
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-strike px-4 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              <span>
                {isWinMode
                  ? t("crm.projects.handoffModalConfirmWin")
                  : t("crm.projects.handoffModalConfirmManual")}
              </span>
            </button>
          </div>

          {isWinMode && onSkipHandoff ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void onSkipHandoff()}
              className="self-center cursor-pointer py-1 text-[12px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 hover:underline disabled:opacity-50"
            >
              <span>{t("crm.projects.handoffModalSkip")}</span>
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
