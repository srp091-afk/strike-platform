"use client";

import { AlertTriangle, Copy, GitBranch, Loader2, Pause, Play, Trash2, Users } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { TelegramSequenceEditor } from "@/components/leads/telegram/telegram-sequence-editor";
import { TelegramSequenceEnrollmentsDrawer } from "@/components/leads/telegram/telegram-sequence-enrollments-drawer";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { TelegramBotOption, TelegramDeepLinkRecord } from "@/lib/leads/telegram-marketing";
import type {
  TelegramSequenceCrmPipelineOption,
  TelegramSequenceRecord,
} from "@/lib/leads/telegram-sequences";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type SequencesResponse = {
  sequences: TelegramSequenceRecord[];
  crmPipelines: TelegramSequenceCrmPipelineOption[];
  migrationPending: boolean;
};

export function TelegramSequencesTab({
  bot,
  editing,
  onSetEditing,
}: {
  bot: TelegramBotOption;
  editing: TelegramSequenceRecord | null;
  onSetEditing: (seq: TelegramSequenceRecord | null) => void;
}) {
  const { dict } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [enrollmentsSeq, setEnrollmentsSeq] = useState<TelegramSequenceRecord | null>(null);

  const { data, error, isLoading, mutate } = useSWR<SequencesResponse>(
    `/api/leads/telegram/sequences?agentId=${encodeURIComponent(bot.id)}`,
    jsonFetcher,
    { revalidateOnFocus: false, keepPreviousData: true, refreshInterval: 15_000 },
  );

  const { data: linksData } = useSWR<{ links: TelegramDeepLinkRecord[] }>(
    `/api/leads/telegram/deep-links?agentId=${encodeURIComponent(bot.id)}`,
    jsonFetcher,
    { revalidateOnFocus: false },
  );

  const sequences = data?.sequences ?? [];
  const crmPipelines = data?.crmPipelines ?? [];
  const deepLinks = linksData?.links ?? [];

  async function handleCreate() {
    setCreating(true);
    try {
      const res = await fetch("/api/leads/telegram/sequences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: bot.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        sequence?: TelegramSequenceRecord;
        error?: string;
      };
      if (!res.ok || !json.sequence) {
        toast.error(json.error ?? "Не удалось создать цепочку.");
        return;
      }
      await mutate();
      onSetEditing(json.sequence);
    } finally {
      setCreating(false);
    }
  }

  async function handleStatusToggle(seq: TelegramSequenceRecord) {
    setBusyId(seq.id);
    try {
      const nextStatus = seq.status === "active" ? "paused" : "active";
      const res = await fetch(`/api/leads/telegram/sequences/${seq.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось изменить статус.");
        return;
      }
      toast.success(
        nextStatus === "active"
          ? dict.leadsTelegram.sequences.editor.statusActivatedToast
          : dict.leadsTelegram.sequences.editor.statusPausedToast,
      );
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(seq: TelegramSequenceRecord) {
    setBusyId(seq.id);
    try {
      const res = await fetch(`/api/leads/telegram/sequences/${seq.id}/duplicate`, { method: "POST" });
      if (!res.ok) {
        toast.error("Не удалось дублировать цепочку.");
        return;
      }
      toast.success(dict.leadsTelegram.sequences.editor.duplicatedToast);
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(seq: TelegramSequenceRecord) {
    if (!window.confirm(dict.leadsTelegram.sequences.deleteConfirm.replace("{name}", seq.name))) return;
    setBusyId(seq.id);
    try {
      const res = await fetch(`/api/leads/telegram/sequences/${seq.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Не удалось удалить цепочку.");
        return;
      }
      toast.success(dict.leadsTelegram.sequences.editor.deletedToast);
      await mutate();
    } finally {
      setBusyId(null);
    }
  }

  function triggerLabel(seq: TelegramSequenceRecord): string {
    const base = dict.leadsTelegram.sequences.triggers[seq.trigger_type];
    if (seq.trigger_type === "deep_link") {
      return `${base}: ${seq.trigger_config.deepLinkCode || dict.leadsTelegram.sequences.triggerAnyDeepLink}`;
    }
    if (seq.trigger_type === "tag_added" && seq.trigger_config.tag) {
      return `${base}: ${seq.trigger_config.tag}`;
    }
    if (seq.trigger_type === "crm_stage_changed" && seq.trigger_config.stageId) {
      const pipe = crmPipelines.find((p) => p.id === seq.trigger_config.pipelineId);
      const st = pipe?.stages.find((s) => s.id === seq.trigger_config.stageId);
      if (st) return `${base}: ${st.name}`;
    }
    return base;
  }

  if (editing) {
    return (
      <TelegramSequenceEditor
        bot={bot}
        initial={editing}
        crmPipelines={crmPipelines}
        onBack={() => {
          onSetEditing(null);
          void mutate();
        }}
        onSaved={(updated) => {
          onSetEditing(updated);
          void mutate();
        }}
      />
    );
  }

  if (error) {
    return (
      <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
        {error.message}
      </p>
    );
  }

  if (data?.migrationPending) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
        <div>
          <p className="font-semibold text-amber-900">{dict.leadsTelegram.sequences.migrationBannerTitle}</p>
          <p className="mt-0.5 text-[13px] text-amber-800">{dict.leadsTelegram.sequences.migrationBannerText}</p>
        </div>
      </div>
    );
  }

  if (isLoading && !data) {
    return (
      <div className="grid gap-2.5">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-2xl border border-gray-200 bg-[#ffffff]" />
        ))}
      </div>
    );
  }

  if (sequences.length === 0) {
    return (
      <div className="grid place-items-center py-6">
        <div className="grid max-w-md justify-items-center rounded-2xl border border-gray-200 bg-[#ffffff] px-8 py-12 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex size-11 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500">
            <GitBranch className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-[16px] font-semibold text-neutral-900">
            {dict.leadsTelegram.sequences.emptyTitle}
          </h3>
          <p className="mt-1.5 text-sm leading-6 text-neutral-500">
            {dict.leadsTelegram.sequences.emptyDesc}
          </p>
          <Button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate()}
            className="mt-5 h-9 rounded-xl border border-strike bg-strike px-4 text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
          >
            {creating ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
            {dict.leadsTelegram.sequences.newButton}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <ul className="grid gap-2.5">
        {sequences.map((seq) => {
          const busy = busyId === seq.id;
          return (
            <li
              key={seq.id}
              className="rounded-2xl border border-gray-200 bg-[#ffffff] px-4 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-gray-300 sm:px-5"
            >
              <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={cn(
                        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium leading-none",
                        seq.status === "active"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : seq.status === "paused"
                            ? "border-amber-200 bg-amber-50 text-amber-800"
                            : "border-gray-200 bg-neutral-100 text-neutral-600",
                      )}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          seq.status === "active"
                            ? "bg-emerald-500"
                            : seq.status === "paused"
                              ? "bg-amber-500"
                              : "bg-neutral-400",
                        )}
                      />
                      {dict.leadsTelegram.sequences.statuses[seq.status]}
                    </span>
                    <span className="inline-flex h-6 items-center rounded-full border border-gray-200 bg-neutral-50 px-2.5 text-[11px] font-medium text-neutral-600">
                      {triggerLabel(seq)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSetEditing(seq)}
                    className="mt-1.5 block max-w-full truncate text-left font-sans text-[15.5px] font-semibold text-neutral-900 transition-colors hover:text-strike"
                  >
                    {seq.name}
                  </button>
                  <p className="mt-1 text-xs tabular-nums text-neutral-500">
                    {dict.leadsTelegram.sequences.kpiSteps.replace("{count}", String(seq.steps.length))} ·{" "}
                    {dict.leadsTelegram.sequences.kpiActive.replace("{count}", String(seq.active_count ?? 0))} ·{" "}
                    {dict.leadsTelegram.sequences.kpiCompleted.replace("{count}", String(seq.completed_count))} ·{" "}
                    {dict.leadsTelegram.sequences.kpiStopped.replace("{count}", String(seq.stopped_count))}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    title={
                      seq.status === "active"
                        ? dict.leadsTelegram.sequences.pause
                        : dict.leadsTelegram.sequences.activate
                    }
                    className={cn(
                      "size-8 rounded-lg",
                      seq.status === "active"
                        ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
                    )}
                    onClick={() => void handleStatusToggle(seq)}
                  >
                    {busy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : seq.status === "active" ? (
                      <Pause className="size-3.5" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                    onClick={() => onSetEditing(seq)}
                  >
                    {dict.leadsTelegram.sequences.open}
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    title={dict.leadsTelegram.sequences.participants}
                    className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
                    onClick={() => setEnrollmentsSeq(seq)}
                  >
                    <Users className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    title={dict.leadsTelegram.sequences.duplicate}
                    className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
                    onClick={() => void handleDuplicate(seq)}
                  >
                    <Copy className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    title={dict.leadsTelegram.sequences.delete}
                    className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                    onClick={() => void handleDelete(seq)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {enrollmentsSeq ? (
        <TelegramSequenceEnrollmentsDrawer
          sequence={enrollmentsSeq}
          deepLinks={deepLinks}
          onClose={() => setEnrollmentsSeq(null)}
          onChanged={() => void mutate()}
        />
      ) : null}
    </>
  );
}
