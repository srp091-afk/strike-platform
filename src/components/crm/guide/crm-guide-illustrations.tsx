"use client";

import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Columns3,
  FileText,
  Filter,
  List,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react";

import type { CrmGuideStepId } from "@/lib/crm/crm-guide";
import { useI18n } from "@/lib/i18n/locale-provider";

export function CrmGuideIllustration({ stepId }: { stepId: CrmGuideStepId }) {
  switch (stepId) {
    case "overview":
      return <OverviewIllustration />;
    case "pipeline":
      return <PipelineIllustration />;
    case "dealCard":
      return <DealCardIllustration />;
    case "closing":
      return <ClosingIllustration />;
    case "tasks":
      return <TasksIllustration />;
    case "filtersAndRoutine":
      return <FiltersRoutineIllustration />;
  }
}

function OverviewIllustration() {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      {/* Mini CRM Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-white px-3.5 py-2.5 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="text-[13px] font-bold tracking-tight text-zinc-950">CRM</span>
          <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 text-[11px]">
            <span className="rounded-md bg-white px-2.5 py-1 font-medium text-zinc-950 shadow-2xs ring-1 ring-zinc-950/5">
              {t("crm.tabs.deals")}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-zinc-500">
              <span>{t("crm.tabs.tasks")}</span>
              <span className="inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#cf0234] px-1 text-[9px] font-semibold text-white">
                2
              </span>
            </span>
            <span className="rounded-md px-2 py-1 text-zinc-500">{t("crm.tabs.contacts")}</span>
          </div>
        </div>
        <span className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#cf0234] px-2.5 text-[11px] font-medium text-white shadow-2xs">
          <Plus className="h-3 w-3" />
          <span>{t("crm.actions.newDeal")}</span>
        </span>
      </div>

      {/* Highlighted View Switcher row */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-400">
          <Search className="h-3 w-3 shrink-0" />
          <span className="truncate">{t("crm.filters.searchDealsPlaceholder")}</span>
        </div>
        <div className="inline-flex h-8 shrink-0 items-center rounded-lg bg-zinc-100/90 p-0.5 ring-2 ring-[#D91E48]/25">
          <span className="inline-flex h-full items-center gap-1 rounded-md bg-white px-2.5 text-[11px] font-medium text-zinc-950 shadow-2xs ring-1 ring-zinc-950/[0.08]">
            <Columns3 className="h-3.5 w-3.5 text-[#D91E48]" strokeWidth={1.85} />
            <span>{t("crm.actions.viewKanban")}</span>
          </span>
          <span className="inline-flex h-full items-center gap-1 px-2.5 text-[11px] text-zinc-500">
            <List className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.85} />
            <span>{t("crm.actions.viewList")}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

function PipelineIllustration() {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-3 gap-2.5">
      {/* Stage 1 */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-200/80 bg-white">
        <div className="h-[3px] bg-sky-500" />
        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-800">
            <span className="truncate">{t("crm.guide.mock.stageNew")}</span>
            <span className="text-zinc-400 tabular-nums">2</span>
          </div>
          <div className="mt-2 rounded-lg border border-dashed border-sky-300 bg-sky-50/40 p-2 text-[10px] text-sky-700">
            <div className="flex items-center justify-between gap-1 font-medium">
              <span className="truncate">{t("crm.guide.mock.dealTitle")}</span>
              <ArrowRight className="h-3 w-3 shrink-0" />
            </div>
          </div>
          <div className="mt-1.5 rounded-lg border border-zinc-200/70 bg-zinc-50/60 p-2">
            <p className="truncate text-[10px] font-medium text-zinc-700">
              {t("crm.guide.mock.dealTitle2")}
            </p>
            <p className="mt-0.5 text-[9.5px] text-zinc-400 tabular-nums">€ 4 200</p>
          </div>
        </div>
      </div>

      {/* Stage 2 (target) */}
      <div className="overflow-hidden rounded-xl border-2 border-[#D91E48]/60 bg-white shadow-sm">
        <div className="h-[3px] bg-amber-500" />
        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-900">
            <span className="truncate">{t("crm.guide.mock.stageContacted")}</span>
            <span className="text-zinc-500 tabular-nums">1</span>
          </div>
          <div className="mt-2 rounded-lg border border-zinc-200 bg-white p-2 shadow-xs ring-1 ring-zinc-900/5">
            <p className="truncate text-[10.5px] font-semibold text-zinc-950">
              {t("crm.guide.mock.dealTitle")}
            </p>
            <p className="mt-0.5 truncate text-[9.5px] text-zinc-500">
              {t("crm.guide.mock.dealClient")}
            </p>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-[10px] font-semibold tabular-nums text-zinc-900">
                {t("crm.guide.mock.dealBudget")}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {t("crm.guide.mock.presetTomorrow")}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Stage 3 */}
      <div className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white">
        <div className="h-[3px] bg-violet-500" />
        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-800">
            <span className="truncate">{t("crm.guide.mock.stageProposal")}</span>
            <span className="text-zinc-400 tabular-nums">3</span>
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="h-10 rounded-lg border border-zinc-200/60 bg-zinc-50/70" />
            <div className="h-10 rounded-lg border border-zinc-200/60 bg-zinc-50/70" />
          </div>
        </div>
      </div>
    </div>
  );
}

function DealCardIllustration() {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-zinc-200/90 bg-white p-3 shadow-sm sm:grid-cols-[1.05fr_1fr]">
      {/* Left column mini */}
      <div className="space-y-2.5 rounded-lg bg-zinc-50/80 p-3 ring-1 ring-zinc-200/60">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-wider text-zinc-400">
            {t("crm.drawer.budgetLabel")}
          </p>
          <p className="text-[18px] font-semibold tabular-nums leading-tight text-zinc-950">
            {t("crm.guide.mock.dealBudget")}
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-zinc-600">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate">{t("crm.guide.mock.dealAddress")}</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <span className="flex flex-col items-center gap-1 rounded-lg border border-zinc-200/90 bg-white py-1.5 text-[9.5px] font-medium text-zinc-700">
            <Phone className="h-3.5 w-3.5 text-zinc-700" />
            <span>{t("crm.drawer.callShort")}</span>
          </span>
          <span className="flex flex-col items-center gap-1 rounded-lg border border-zinc-200/90 bg-white py-1.5 text-[9.5px] font-medium text-zinc-700">
            <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
            <span>WhatsApp</span>
          </span>
          <span className="flex flex-col items-center gap-1 rounded-lg border border-zinc-200/90 bg-white py-1.5 text-[9.5px] font-medium text-zinc-700">
            <Send className="h-3.5 w-3.5 text-sky-600" />
            <span>Telegram</span>
          </span>
        </div>
        <div className="rounded-lg border border-zinc-200/80 bg-white p-2">
          <p className="text-[9.5px] font-semibold uppercase tracking-wider text-zinc-400">
            {t("crm.guide.mock.quizLabel")}
          </p>
          <p className="mt-1 text-[10px] text-zinc-500">{t("crm.guide.mock.quizQ")}</p>
          <p className="text-[10.5px] font-medium text-zinc-900">{t("crm.guide.mock.quizA")}</p>
        </div>
      </div>

      {/* Right timeline mini */}
      <div className="flex flex-col justify-between gap-2.5 p-1">
        <div className="flex items-center justify-between gap-1.5 border-b border-zinc-200/70 pb-2">
          <div className="flex items-center gap-1 text-[10px]">
            <span className="rounded-md bg-zinc-900 px-2 py-0.5 font-medium text-white">
              {t("crm.drawer.filterFeed")}
            </span>
            <span className="px-1.5 py-0.5 text-zinc-500">{t("crm.drawer.filterNotes")}</span>
            <span className="px-1.5 py-0.5 text-zinc-500">{t("crm.drawer.filterCalls")}</span>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-200 bg-rose-50/70 px-2 py-0.5 text-[10px] font-medium text-rose-700">
            <Sparkles className="h-3 w-3 text-rose-600" />
            <span>{t("crm.drawer.aiSummaryTitle")}</span>
          </span>
        </div>
        <div className="flex-1 rounded-lg border border-zinc-200/80 bg-amber-50/40 p-2.5">
          <div className="flex items-center gap-1 text-[9.5px] font-medium text-zinc-500">
            <FileText className="h-3 w-3 text-amber-600" />
            <span>{t("crm.drawer.composerNote")}</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-zinc-800">
            {t("crm.guide.mock.noteBody")}
          </p>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-zinc-200/70 bg-zinc-50 px-2.5 py-1.5 text-[10px] text-zinc-400">
          <span>{t("crm.drawer.composerNote")}…</span>
          <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[9px] text-zinc-600">
            Enter
          </span>
        </div>
      </div>
    </div>
  );
}

function ClosingIllustration() {
  const { t } = useI18n();
  return (
    <div className="space-y-3 rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-sm">
      {/* Header with Won / Lost */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-semibold text-zinc-950">
            {t("crm.guide.mock.dealTitle")}
          </p>
          <p className="text-[11px] text-zinc-500">{t("crm.guide.mock.dealClient")}</p>
        </div>
        <div className="flex items-center gap-1.5 rounded-xl bg-zinc-50 p-1 ring-2 ring-emerald-200/80">
          <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{t("crm.guide.mock.stageWon")}</span>
          </span>
          <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-600">
            <XCircle className="h-3.5 w-3.5 text-rose-500" />
            <span>{t("crm.guide.mock.stageLost")}</span>
          </span>
        </div>
      </div>

      {/* Connected single-row Progress Track */}
      <div className="flex w-full items-stretch gap-1 rounded-xl bg-zinc-100/90 p-1 ring-1 ring-inset ring-zinc-200/80">
        <div className="relative flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg bg-zinc-900/[0.06] px-2 text-[11px] font-medium text-zinc-700">
          <Check className="h-3 w-3 shrink-0 text-emerald-600" strokeWidth={2.5} />
          <span className="truncate">{t("crm.guide.mock.stageNew")}</span>
          <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-sky-500/70" />
        </div>
        <div className="relative flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg bg-zinc-900/[0.06] px-2 text-[11px] font-medium text-zinc-700">
          <Check className="h-3 w-3 shrink-0 text-emerald-600" strokeWidth={2.5} />
          <span className="truncate">{t("crm.guide.mock.stageContacted")}</span>
          <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-amber-500/70" />
        </div>
        <div className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-2 text-[11px] font-medium text-white shadow-xs">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-400" />
          <span className="truncate">{t("crm.guide.mock.stageProposal")}</span>
        </div>
      </div>
    </div>
  );
}

function TasksIllustration() {
  const { t } = useI18n();
  return (
    <div className="space-y-2.5">
      {/* Mini overdue task row */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200/90 bg-white px-3.5 py-2.5 shadow-sm">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 border-[#cf0234]" />
          <div className="min-w-0">
            <p className="truncate text-[12px] font-semibold text-zinc-950">
              {t("crm.guide.mock.taskItemTitle")}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span>{t("crm.guide.mock.dealTitle")}</span>
              </span>
              <span className="text-[10px] text-zinc-400">{t("crm.guide.mock.dealClient")}</span>
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-medium text-[#cf0234] ring-1 ring-inset ring-rose-200/80">
          <Clock className="h-3 w-3" />
          <span>{t("crm.guide.mock.taskOverdue")}</span>
        </span>
      </div>

      {/* Mini search + quick presets */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3 py-2">
        <div className="flex min-w-[160px] flex-1 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[10.5px] text-zinc-500">
          <Search className="h-3 w-3 shrink-0 text-zinc-400" />
          <span className="truncate">{t("crm.guide.mock.taskSearchHint")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              t("crm.guide.mock.preset2h"),
              t("crm.guide.mock.presetTomorrow"),
              t("crm.guide.mock.preset3d"),
            ] as const
          ).map((label) => (
            <span
              key={label}
              className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-700"
            >
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function FiltersRoutineIllustration() {
  const { t } = useI18n();
  return (
    <div className="space-y-2.5">
      {/* Toolbar preview */}
      <div className="space-y-2 rounded-xl border border-zinc-200/90 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex min-w-[150px] flex-1 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-400">
            <Search className="h-3 w-3 shrink-0" />
            <span className="truncate">{t("crm.filters.searchDealsPlaceholder")}</span>
          </div>
          <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-[10.5px] font-medium text-white">
            <Filter className="h-3 w-3" />
            <span>{t("crm.guide.mock.filterBadge")}</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-medium text-[#cf0234]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#cf0234]" />
            <span>{t("crm.guide.mock.chipOverdue")}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-medium text-amber-800">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <span>{t("crm.guide.mock.chipNoTask")}</span>
          </span>
        </div>
      </div>

      {/* 3-step Daily Routine */}
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            {
              title: t("crm.guide.mock.routineMorning"),
              text: t("crm.guide.mock.routineMorningText"),
              tone: "bg-sky-50 border-sky-200/70 text-sky-900",
            },
            {
              title: t("crm.guide.mock.routineDay"),
              text: t("crm.guide.mock.routineDayText"),
              tone: "bg-amber-50 border-amber-200/70 text-amber-900",
            },
            {
              title: t("crm.guide.mock.routineEvening"),
              text: t("crm.guide.mock.routineEveningText"),
              tone: "bg-emerald-50 border-emerald-200/70 text-emerald-900",
            },
          ] as const
        ).map((item) => (
          <div key={item.title} className={`rounded-xl border px-2.5 py-2 ${item.tone}`}>
            <p className="text-[10.5px] font-semibold">{item.title}</p>
            <p className="mt-0.5 text-[10px] leading-snug opacity-80">{item.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
