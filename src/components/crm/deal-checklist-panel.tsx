"use client";

import { Check, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import { computeChecklistProgress } from "@/lib/crm/projects";
import type { CrmChecklistItem, CrmChecklistProgress, CrmPipeline } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";

type DealChecklistPanelProps = {
  dealId: string;
  pipeline: CrmPipeline;
  onProgressChange?: (progress: CrmChecklistProgress) => void;
};

export function DealChecklistPanel({
  dealId,
  pipeline,
  onProgressChange,
}: DealChecklistPanelProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<CrmChecklistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [draftTitle, setDraftTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [applyingTemplate, setApplyingTemplate] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }>(
      `/api/crm/deals/${dealId}/checklist`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setError("");
        onProgressChange?.(res.progress);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.projects.errLoadChecklist"));
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealId]);

  const progress = computeChecklistProgress(items);

  async function handleAdd(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = draftTitle.trim();
    if (!clean || adding) return;
    setError("");
    setAdding(true);
    try {
      const res = await crmFetch<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }>(
        `/api/crm/deals/${dealId}/checklist`,
        {
          method: "POST",
          body: JSON.stringify({ title: clean }),
        },
      );
      setItems(res.items);
      setDraftTitle("");
      onProgressChange?.(res.progress);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSaveChecklist"));
    } finally {
      setAdding(false);
    }
  }

  async function handleToggle(item: CrmChecklistItem) {
    const prev = items;
    const nextDone = !item.isDone;
    const optimistic = items.map((row) =>
      row.id === item.id
        ? { ...row, isDone: nextDone, doneAt: nextDone ? new Date().toISOString() : null }
        : row,
    );
    setItems(optimistic);
    onProgressChange?.(computeChecklistProgress(optimistic));
    setError("");

    try {
      const res = await crmFetch<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }>(
        `/api/crm/deals/${dealId}/checklist/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ isDone: nextDone }),
        },
      );
      setItems(res.items);
      onProgressChange?.(res.progress);
    } catch (err) {
      setItems(prev);
      onProgressChange?.(computeChecklistProgress(prev));
      setError(err instanceof Error ? err.message : t("crm.projects.errSaveChecklist"));
    }
  }

  async function handleDelete(itemId: string) {
    const prev = items;
    const optimistic = items.filter((row) => row.id !== itemId);
    setItems(optimistic);
    onProgressChange?.(computeChecklistProgress(optimistic));
    setError("");

    try {
      const res = await crmFetch<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }>(
        `/api/crm/deals/${dealId}/checklist/${itemId}`,
        { method: "DELETE" },
      );
      setItems(res.items);
      onProgressChange?.(res.progress);
    } catch (err) {
      setItems(prev);
      onProgressChange?.(computeChecklistProgress(prev));
      setError(err instanceof Error ? err.message : t("crm.projects.errSaveChecklist"));
    }
  }

  async function handleApplyTemplate() {
    if (applyingTemplate) return;
    setError("");
    setApplyingTemplate(true);
    try {
      const res = await crmFetch<{ items: CrmChecklistItem[]; progress: CrmChecklistProgress }>(
        `/api/crm/deals/${dealId}/checklist`,
        {
          method: "POST",
          body: JSON.stringify({ action: "apply_template" }),
        },
      );
      setItems(res.items);
      onProgressChange?.(res.progress);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSaveChecklist"));
    } finally {
      setApplyingTemplate(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
      <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4">
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span className="font-semibold text-neutral-900">
            {t("crm.projects.checklistTitle")}
          </span>
          <span className="font-medium tabular-nums text-neutral-600">
            {t("crm.projects.checklistProgress", {
              done: progress.done,
              total: progress.total,
              pct: progress.pct,
            })}
          </span>
        </div>
        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-neutral-200/80">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all duration-200"
            style={{ width: `${progress.pct}%` }}
          />
        </div>
      </div>

      {error ? (
        <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-[#cf0234]">
          <span>{error}</span>
        </p>
      ) : null}

      {loading ? (
        <div className="mt-6 flex items-center gap-2 text-[13px] text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>{t("common.loading")}</span>
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-200 bg-neutral-50/40 px-4 py-8 text-center">
              <p className="text-[13px] text-neutral-500">
                <span>{t("crm.projects.checklistEmpty")}</span>
              </p>
              {pipeline.defaultChecklist.length > 0 ? (
                <button
                  type="button"
                  disabled={applyingTemplate}
                  onClick={() => void handleApplyTemplate()}
                  className="mt-3 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[12.5px] font-medium text-neutral-900 transition-colors hover:bg-neutral-50 disabled:opacity-50"
                >
                  {applyingTemplate ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                  )}
                  <span>{t("crm.projects.applyChecklistTemplate")}</span>
                </button>
              ) : null}
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="group flex items-center gap-3 rounded-xl border border-neutral-200/80 bg-[#ffffff] px-3.5 py-2.5 transition-colors hover:border-neutral-300"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={item.isDone}
                  onClick={() => void handleToggle(item)}
                  className={`grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-md border transition-colors ${
                    item.isDone
                      ? "border-emerald-600 bg-emerald-600 text-[#ffffff]"
                      : "border-neutral-300 bg-[#ffffff] hover:border-neutral-400"
                  }`}
                >
                  {item.isDone ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" /> : null}
                </button>
                <span
                  className={`min-w-0 flex-1 text-[13.5px] leading-snug ${
                    item.isDone ? "text-neutral-400 line-through" : "text-neutral-900"
                  }`}
                >
                  {item.title}
                </span>
                <button
                  type="button"
                  aria-label={t("common.delete")}
                  onClick={() => void handleDelete(item.id)}
                  className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-400 opacity-70 transition-colors hover:bg-rose-50 hover:text-[#cf0234] group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleAdd(e);
        }}
        className="mt-4 flex gap-2"
      >
        <input
          value={draftTitle}
          maxLength={200}
          onChange={(e) => setDraftTitle(e.target.value)}
          placeholder={t("crm.projects.checklistAddPlaceholder")}
          className="h-10 flex-1 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13.5px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
        />
        <button
          type="submit"
          disabled={adding || !draftTitle.trim()}
          className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {adding ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{t("common.add")}</span>
        </button>
      </form>
    </div>
  );
}
