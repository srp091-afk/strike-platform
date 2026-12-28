"use client";

import { Loader2, Plus, StopCircle, Users, X } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  normalizeEmailTags,
  type EmailAudienceFilter,
} from "@/lib/leads/email-marketing";
import type { EmailSequenceEnrollmentRecord } from "@/lib/leads/email-sequences";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike";

export function EmailSequenceEnrollmentsDrawer({
  sequenceId,
  sequenceName,
  onClose,
  onChanged,
}: {
  sequenceId: string;
  sequenceName: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { dict } = useI18n();
  const s = dict.leadsEmail.sequences;

  const { data, isLoading, mutate } = useSWR<{
    enrollments: EmailSequenceEnrollmentRecord[];
  }>(`/api/leads/email/sequences/${sequenceId}/enrollments`, jsonFetcher, {
    revalidateOnFocus: false,
  });

  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [audienceMode, setAudienceMode] = useState<EmailAudienceFilter["mode"]>("all");
  const [tagsInput, setTagsInput] = useState("");
  const [sourceFilter, setSourceFilter] = useState<string>("csv");
  const [enrolling, setEnrolling] = useState(false);

  const enrollments = data?.enrollments ?? [];

  async function handleStop(enrollmentId: string) {
    setStoppingId(enrollmentId);
    try {
      const res = await fetch(
        `/api/leads/email/sequences/${sequenceId}/enrollments/${enrollmentId}/stop`,
        { method: "POST" },
      );
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(json.error ?? "Не удалось остановить участника.");
        return;
      }
      toast.success(s.enrollStoppedToast);
      await mutate();
      onChanged();
    } finally {
      setStoppingId(null);
    }
  }

  async function handleEnroll() {
    setEnrolling(true);
    try {
      const audienceFilter: EmailAudienceFilter =
        audienceMode === "tags"
          ? { mode: "tags", tags: normalizeEmailTags(tagsInput) }
          : audienceMode === "source"
            ? { mode: "source", source: sourceFilter as EmailAudienceFilter["source"] }
            : { mode: "all" };

      const res = await fetch(`/api/leads/email/sequences/${sequenceId}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audienceFilter }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        enrolled?: number;
        skipped?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось зачислить контакты.");
        return;
      }
      toast.success(
        s.enrollSuccessToast
          .replace("{enrolled}", String(json.enrolled ?? 0))
          .replace("{skipped}", String(json.skipped ?? 0)),
      );
      setEnrollOpen(false);
      await mutate();
      onChanged();
    } finally {
      setEnrolling(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#000000]/40 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-gray-200 bg-[#ffffff] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
          <div className="min-w-0">
            <h3 className="truncate font-sans text-[17px] font-semibold text-neutral-900">
              {s.enrollTitle}
            </h3>
            <p className="truncate text-xs text-neutral-500">{sequenceName}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              onClick={() => setEnrollOpen((v) => !v)}
              className="h-9 rounded-xl border border-strike bg-strike px-3.5 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
            >
              <Plus className="mr-1 size-3.5" />
              {s.enrollAddButton}
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-9 items-center justify-center rounded-xl border border-gray-200 bg-[#ffffff] text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {enrollOpen ? (
          <div className="space-y-3 border-b border-gray-200 bg-neutral-50/70 px-6 py-4">
            <p className="text-xs font-semibold text-neutral-800">{s.enrollModalTitle}</p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", dict.leadsEmail.editor.audienceModes.all],
                  ["tags", dict.leadsEmail.editor.audienceModes.tags],
                  ["source", dict.leadsEmail.editor.audienceModes.source],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAudienceMode(m)}
                  className={cn(
                    "h-8 rounded-full border px-3 text-xs font-medium",
                    audienceMode === m
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {audienceMode === "tags" ? (
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="hot, quiz"
                className={fieldClass}
              />
            ) : null}
            {audienceMode === "source" ? (
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className={fieldClass}
              >
                <option value="site_form">Site / Quiz</option>
                <option value="csv">CSV / XLSX</option>
                <option value="crm_sync">CRM</option>
                <option value="manual">Manual</option>
                <option value="backfill">Backfill</option>
              </select>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEnrollOpen(false)}
                className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-3 text-xs text-neutral-700"
              >
                {dict.leadsEmail.editor.cancel}
              </Button>
              <Button
                type="button"
                disabled={enrolling}
                onClick={() => void handleEnroll()}
                className="h-8 rounded-lg border border-strike bg-strike px-3 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {enrolling ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {s.enrollModalAction}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {isLoading ? (
            <div className="flex items-center justify-center py-12 text-neutral-400">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : enrollments.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 py-14 text-center">
              <Users className="size-7 text-neutral-300" />
              <p className="mt-3 text-sm text-neutral-500">{s.enrollEmpty}</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-200/80 rounded-2xl border border-gray-200">
              {enrollments.map((enr) => {
                const contactName = [enr.contact?.first_name, enr.contact?.last_name]
                  .filter(Boolean)
                  .join(" ")
                  .trim();
                const statusLabel = s.enrollStatuses[enr.status] ?? enr.status;
                const reasonLabel = enr.stop_reason
                  ? (s.stopReasons[enr.stop_reason as keyof typeof s.stopReasons] ?? enr.stop_reason)
                  : null;
                return (
                  <div key={enr.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-medium text-neutral-900">
                        {enr.contact?.email ?? enr.email_normalized}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-neutral-500">
                        {contactName ? `${contactName} · ` : ""}
                        {s.stepLabel.replace("{n}", String(enr.current_step_position + 1))}
                        {enr.next_send_at && enr.status === "active"
                          ? ` · ${new Date(enr.next_send_at).toLocaleString()}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                          enr.status === "active"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : enr.status === "completed"
                              ? "border-sky-200 bg-sky-50 text-sky-700"
                              : enr.status === "stopped"
                                ? "border-amber-200 bg-amber-50 text-amber-800"
                                : "border-gray-200 bg-neutral-100 text-neutral-600",
                        )}
                      >
                        {statusLabel}
                        {reasonLabel ? ` · ${reasonLabel}` : ""}
                      </span>
                      {enr.status === "active" ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={stoppingId === enr.id}
                          onClick={() => void handleStop(enr.id)}
                          className="h-7 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-[11px] text-neutral-700 hover:bg-neutral-50"
                        >
                          {stoppingId === enr.id ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <>
                              <StopCircle className="mr-1 size-3" />
                              {s.enrollStop}
                            </>
                          )}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
