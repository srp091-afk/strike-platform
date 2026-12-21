"use client";

import { ChevronDown, ChevronUp, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";

import type { CrmAiSummarySections } from "@/lib/crm/timeline-types";
import { getIntlLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type AiSummaryCardProps = {
  summary: {
    id: string;
    createdAt: string;
    authorName: string | null;
    sections: CrmAiSummarySections;
  };
  generating: boolean;
  onRegenerate: () => void;
};

export function AiSummaryCard({ summary, generating, onRegenerate }: AiSummaryCardProps) {
  const { locale, t } = useI18n();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <section className="mx-5 mt-3 rounded-2xl border border-zinc-200 bg-zinc-50/70">
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="flex min-w-0 items-center gap-2 text-left"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-zinc-700" />
          <span className="text-[12.5px] font-semibold text-zinc-900">{t("crm.drawer.aiSummaryTitle")}</span>
          <span className="text-[11px] text-zinc-400">
            {new Date(summary.createdAt).toLocaleString(getIntlLocale(locale), {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {collapsed ? (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
          )}
        </button>

        <button
          type="button"
          disabled={generating}
          onClick={onRegenerate}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-60"
        >
          {generating ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <RefreshCw className="h-3 w-3" />
          )}
          <span>{t("crm.drawer.aiSummaryRefresh")}</span>
        </button>
      </div>

      {!collapsed ? (
        <div className="grid grid-cols-1 gap-2.5 border-t border-zinc-200/80 px-4 py-3 sm:grid-cols-2">
          <SummaryCell title={t("crm.drawer.aiNeed")} text={summary.sections.need} />
          <SummaryCell title={t("crm.drawer.aiObjections")} text={summary.sections.objections} />
          <SummaryCell title={t("crm.drawer.aiAgreements")} text={summary.sections.agreements} />
          <SummaryCell title={t("crm.drawer.aiNextStep")} text={summary.sections.nextStep} highlight />
        </div>
      ) : null}
    </section>
  );
}

function SummaryCell({
  title,
  text,
  highlight = false,
}: {
  title: string;
  text: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 ${
        highlight
          ? "border-zinc-300 bg-white"
          : "border-zinc-200/70 bg-white/80"
      }`}
    >
      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
        <span>{title}</span>
      </p>
      <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-800">
        <span>{text}</span>
      </p>
    </div>
  );
}
