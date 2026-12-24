"use client";

import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Filter,
  Kanban,
  Lightbulb,
  ListChecks,
  UserRound,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { CrmGuideIllustration } from "@/components/crm/guide/crm-guide-illustrations";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import {
  CRM_GUIDE_STEPS,
  type CrmGuideStepId,
  clampGuideStepIndex,
  getNextGuideStepIndex,
  getPrevGuideStepIndex,
  isFirstGuideStep,
  isLastGuideStep,
} from "@/lib/crm/crm-guide";
import { useI18n } from "@/lib/i18n/locale-provider";

function StepIcon({ id, className = "h-4 w-4" }: { id: CrmGuideStepId; className?: string }) {
  switch (id) {
    case "overview":
      return <Compass className={className} strokeWidth={1.75} aria-hidden="true" />;
    case "pipeline":
      return <Kanban className={className} strokeWidth={1.75} aria-hidden="true" />;
    case "dealCard":
      return <UserRound className={className} strokeWidth={1.75} aria-hidden="true" />;
    case "closing":
      return <CheckCircle2 className={className} strokeWidth={1.75} aria-hidden="true" />;
    case "tasks":
      return <ListChecks className={className} strokeWidth={1.75} aria-hidden="true" />;
    case "filtersAndRoutine":
      return <Filter className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
}

export function CrmGuideModal({
  onClose,
  onNavigateTab,
}: {
  onClose: () => void;
  onNavigateTab?: (tab: "deals" | "tasks") => void;
}) {
  useHideSupportWidget(true);
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = useState(0);
  const [visited, setVisited] = useState<Set<number>>(() => new Set([0]));

  const goToIndex = useCallback((nextRaw: number) => {
    const next = clampGuideStepIndex(nextRaw);
    setActiveIndex(next);
    setVisited((prev) => {
      if (prev.has(next)) return prev;
      const copy = new Set(prev);
      copy.add(next);
      return copy;
    });
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goToIndex(getNextGuideStepIndex(activeIndex));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goToIndex(getPrevGuideStepIndex(activeIndex));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, goToIndex, onClose]);

  const currentStep = CRM_GUIDE_STEPS[activeIndex] ?? CRM_GUIDE_STEPS[0]!;
  const totalSteps = CRM_GUIDE_STEPS.length;
  const progressPercent = Math.round((visited.size / totalSteps) * 100);
  const isFirst = isFirstGuideStep(activeIndex);
  const isLast = isLastGuideStep(activeIndex);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crm-guide-title"
    >
      <button
        type="button"
        aria-label={t("crm.guide.closeAria")}
        className="absolute inset-0 bg-zinc-950/45 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div className="studio-ink relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white text-zinc-950 shadow-2xl">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-zinc-100 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-zinc-950 text-white shadow-sm">
              <BookOpen className="h-4 w-4" strokeWidth={1.85} />
            </span>
            <div className="min-w-0">
              <h2 id="crm-guide-title" className="truncate text-[16px] font-semibold text-zinc-950">
                {t("crm.guide.modalTitle")}
              </h2>
              <p className="truncate text-[12.5px] text-zinc-500">
                {t("crm.guide.modalSubtitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t("crm.guide.closeAria")}
            onClick={onClose}
            className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Mobile horizontal step pills */}
        <div className="scrollbar-crm flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-zinc-100 bg-zinc-50/70 px-4 py-2.5 md:hidden">
          {CRM_GUIDE_STEPS.map((step, index) => {
            const active = index === activeIndex;
            const seen = visited.has(index);
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => goToIndex(index)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-200 bg-white text-zinc-600"
                }`}
              >
                {seen && !active ? (
                  <Check className="h-3 w-3 text-emerald-600" strokeWidth={2.5} />
                ) : (
                  <span className="tabular-nums opacity-70">{index + 1}</span>
                )}
                <span className="whitespace-nowrap">{t(step.navTitleKey)}</span>
              </button>
            );
          })}
        </div>

        {/* Two-column body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Desktop left sidebar */}
          <nav
            aria-label={t("crm.guide.modalTitle")}
            className="hidden w-64 shrink-0 flex-col justify-between border-r border-zinc-100 bg-zinc-50/70 p-4 md:flex"
          >
            <ol className="space-y-1">
              {CRM_GUIDE_STEPS.map((step, index) => {
                const active = index === activeIndex;
                const seen = visited.has(index);
                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      onClick={() => goToIndex(index)}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] transition-all ${
                        active
                          ? "bg-white font-semibold text-zinc-950 shadow-xs ring-1 ring-zinc-200/80"
                          : "text-zinc-600 hover:bg-white/70 hover:text-zinc-950"
                      }`}
                    >
                      <span
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[11px] font-semibold transition-colors ${
                          active
                            ? "bg-[#D91E48] text-white"
                            : seen
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                              : "bg-zinc-200/70 text-zinc-500"
                        }`}
                      >
                        {seen && !active ? (
                          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                        ) : (
                          <StepIcon id={step.id} className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="truncate">{t(step.navTitleKey)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>

            <div className="mt-6 rounded-xl border border-zinc-200/80 bg-white p-3">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-zinc-500">{t("crm.guide.progressLabel")}</span>
                <span className="font-semibold tabular-nums text-zinc-900">
                  {visited.size} / {totalSteps}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                <div
                  className="h-full rounded-full bg-[#D91E48] transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          </nav>

          {/* Right content area */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6">
            {/* Visual UI stage */}
            <div className="rounded-xl border border-zinc-200/80 bg-[radial-gradient(#e4e4e7_1px,transparent_1px)] bg-zinc-50/80 p-4 [background-size:14px_14px] sm:p-5">
              <CrmGuideIllustration stepId={currentStep.id} />
            </div>

            {/* Step text */}
            <div className="mt-5">
              <h3 className="text-[19px] font-semibold tracking-tight text-zinc-950">
                {t(currentStep.titleKey)}
              </h3>
              <p className="mt-1 text-[13.5px] leading-relaxed text-zinc-500">
                {t(currentStep.subtitleKey)}
              </p>

              <ul className="mt-4 space-y-2.5">
                {currentStep.pointKeys.map((key, idx) => (
                  <li key={key} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-zinc-700">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-zinc-100 text-[11px] font-semibold tabular-nums text-zinc-700">
                      {idx + 1}
                    </span>
                    <span>{t(key)}</span>
                  </li>
                ))}
              </ul>

              {/* Tip callout */}
              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200/75 bg-rose-50/55 px-3.5 py-3 text-[13px] leading-relaxed text-zinc-800">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[#D91E48]" strokeWidth={1.9} />
                <div>
                  <span className="font-semibold text-zinc-950">{t("crm.guide.tipLabel")}: </span>
                  <span>{t(currentStep.tipKey)}</span>
                </div>
              </div>

              {/* Optional quick navigation action */}
              {currentStep.actionTab && currentStep.actionLabelKey && onNavigateTab ? (
                <button
                  type="button"
                  onClick={() => onNavigateTab(currentStep.actionTab!)}
                  className="mt-4 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 text-[12.5px] font-medium text-zinc-800 transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"
                >
                  <span>{t(currentStep.actionLabelKey)}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-zinc-100 bg-zinc-50/50 px-5 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 text-[12px] text-zinc-500">
            <span className="font-medium tabular-nums text-zinc-700">
              {t("crm.guide.stepCounter", { current: activeIndex + 1, total: totalSteps })}
            </span>
            <span className="hidden text-zinc-400 sm:inline">{t("crm.guide.keyboardHint")}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => goToIndex(getPrevGuideStepIndex(activeIndex))}
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>{t("crm.guide.prevButton")}</span>
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#D91E48] px-4 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-[#e12550]"
              >
                <Check className="h-4 w-4" strokeWidth={2.25} />
                <span>{t("crm.guide.finishButton")}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToIndex(getNextGuideStepIndex(activeIndex))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl bg-zinc-900 px-4 text-[13px] font-medium text-white transition-colors hover:bg-zinc-800"
              >
                <span>{t("crm.guide.nextButton")}</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
