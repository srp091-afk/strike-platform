"use client";

import { Loader2, UserPlus, X } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  normalizeTags,
  type TelegramAudienceFilter,
  type TelegramDeepLinkRecord,
} from "@/lib/leads/telegram-marketing";
import type {
  TelegramSequenceEnrollmentRecord,
  TelegramSequenceRecord,
  TelegramSequenceStopReason,
} from "@/lib/leads/telegram-sequences";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type EnrollmentsResponse = {
  enrollments: TelegramSequenceEnrollmentRecord[];
  migrationPending: boolean;
};

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-strike";

function formatShortDate(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function TelegramSequenceEnrollmentsDrawer({
  sequence,
  deepLinks,
  onClose,
  onChanged,
}: {
  sequence: TelegramSequenceRecord;
  deepLinks: TelegramDeepLinkRecord[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { dict } = useI18n();
  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<TelegramAudienceFilter["mode"]>("all");
  const [tagsInput, setTagsInput] = useState("");
  const [deepLinkCode, setDeepLinkCode] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  const { data, isLoading, mutate } = useSWR<EnrollmentsResponse>(
    `/api/leads/telegram/sequences/${sequence.id}/enrollments`,
    jsonFetcher,
    { revalidateOnFocus: false, refreshInterval: 10_000 },
  );

  const enrollments = data?.enrollments ?? [];

  async function handleEnroll(event: React.FormEvent) {
    event.preventDefault();
    setEnrolling(true);
    try {
      const audienceFilter: TelegramAudienceFilter =
        mode === "tags"
          ? { mode: "tags", tags: normalizeTags(tagsInput) }
          : mode === "deep_link" && deepLinkCode
            ? { mode: "deep_link", deepLinkCode }
            : { mode: "all" };

      const res = await fetch(`/api/leads/telegram/sequences/${sequence.id}/enroll`, {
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
        toast.error(json.error ?? "Не удалось зачислить подписчиков.");
        return;
      }
      toast.success(
        dict.leadsTelegram.sequences.enrollments.enrolledToast
          .replace("{enrolled}", String(json.enrolled ?? 0))
          .replace("{skipped}", String(json.skipped ?? 0)),
      );
      setAddOpen(false);
      await mutate();
      onChanged();
    } finally {
      setEnrolling(false);
    }
  }

  async function handleStop(enrollmentId: string) {
    setStoppingId(enrollmentId);
    try {
      const res = await fetch(
        `/api/leads/telegram/sequences/${sequence.id}/enrollments/${enrollmentId}/stop`,
        { method: "POST" },
      );
      if (!res.ok) {
        toast.error("Не удалось остановить участника.");
        return;
      }
      toast.success(dict.leadsTelegram.sequences.enrollments.stoppedToast);
      await mutate();
      onChanged();
    } finally {
      setStoppingId(null);
    }
  }

  function stopReasonLabel(reason: string | null): string {
    if (!reason) return "";
    const map = dict.leadsTelegram.sequences.enrollments.stopReasons;
    if (reason in map) return map[reason as TelegramSequenceStopReason];
    return reason;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#000000]/40 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-gray-200 bg-[#ffffff] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-sans text-[17px] font-semibold text-neutral-900">
              {dict.leadsTelegram.sequences.enrollments.title}
            </h2>
            <p className="truncate text-xs text-neutral-500">{sequence.name}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => setAddOpen((v) => !v)}
              className="h-8 rounded-lg border border-strike bg-strike px-3 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
            >
              <UserPlus className="mr-1.5 size-3.5" aria-hidden="true" />
              <span>{dict.leadsTelegram.sequences.enrollments.addButton}</span>
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {addOpen ? (
            <form
              onSubmit={(e) => void handleEnroll(e)}
              className="mb-5 space-y-3 rounded-xl border border-gray-200 bg-neutral-50/70 p-4"
            >
              <p className="text-[13px] font-semibold text-neutral-900">
                {dict.leadsTelegram.sequences.enrollments.addTitle}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["all", dict.leadsTelegram.editor.audienceModes.all],
                    ["tags", dict.leadsTelegram.editor.audienceModes.tags],
                    ["deep_link", dict.leadsTelegram.editor.audienceModes.deepLink],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setMode(value)}
                    className={cn(
                      "h-7 rounded-full border px-2.5 text-xs font-medium",
                      mode === value
                        ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                        : "border-gray-200 bg-[#ffffff] text-neutral-600",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {mode === "tags" ? (
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder={dict.leadsTelegram.editor.audienceTagsPlaceholder}
                  className={fieldClass}
                />
              ) : null}
              {mode === "deep_link" ? (
                <select
                  value={deepLinkCode}
                  onChange={(e) => setDeepLinkCode(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">{dict.leadsTelegram.editor.audienceDeepLinkPlaceholder}</option>
                  {deepLinks.map((link) => (
                    <option key={link.id} value={link.code}>
                      {link.name} ({link.code})
                    </option>
                  ))}
                </select>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setAddOpen(false)}
                  className="border-gray-200 bg-[#ffffff] text-neutral-700"
                >
                  {dict.leadsTelegram.editor.cancel}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={enrolling}
                  className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                >
                  {enrolling ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                  {dict.leadsTelegram.sequences.enrollments.addSubmit}
                </Button>
              </div>
            </form>
          ) : null}

          {isLoading ? (
            <div className="grid gap-2">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl border border-gray-200 bg-neutral-50" />
              ))}
            </div>
          ) : enrollments.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-200 px-4 py-10 text-center text-sm text-neutral-500">
              {dict.leadsTelegram.sequences.enrollments.empty}
            </p>
          ) : (
            <ul className="divide-y divide-gray-200/80 rounded-xl border border-gray-200">
              {enrollments.map((enr) => {
                const displayName =
                  [enr.subscriber?.first_name, enr.subscriber?.last_name].filter(Boolean).join(" ").trim() ||
                  (enr.subscriber?.username ? `@${enr.subscriber.username}` : enr.chat_id);
                const statusBadgeCls =
                  enr.status === "active"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : enr.status === "completed"
                      ? "border-gray-200 bg-neutral-100 text-neutral-700"
                      : enr.status === "stopped"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-rose-200 bg-rose-50 text-rose-700";

                const statusText =
                  enr.status === "stopped" && enr.stop_reason
                    ? `${dict.leadsTelegram.sequences.enrollments.statuses.stopped}: ${stopReasonLabel(enr.stop_reason)}`
                    : dict.leadsTelegram.sequences.enrollments.statuses[enr.status];

                return (
                  <li key={enr.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium text-neutral-900">{displayName}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                        <span className={cn("inline-flex rounded-full border px-2 py-0.5 font-medium", statusBadgeCls)}>
                          {statusText}
                        </span>
                        <span>
                          {dict.leadsTelegram.sequences.editor.stepLabel.replace(
                            "{index}",
                            String(enr.current_step_position + 1),
                          )}
                        </span>
                        {enr.status === "active" && enr.next_send_at ? (
                          <span className="tabular-nums" suppressHydrationWarning>
                            {dict.leadsTelegram.sequences.enrollments.nextSendAt.replace(
                              "{date}",
                              formatShortDate(enr.next_send_at),
                            )}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {enr.status === "active" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={stoppingId === enr.id}
                        onClick={() => void handleStop(enr.id)}
                        className="h-7 shrink-0 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-[11.5px] text-neutral-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                      >
                        {stoppingId === enr.id ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          dict.leadsTelegram.sequences.enrollments.stopAction
                        )}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
