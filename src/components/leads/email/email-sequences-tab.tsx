"use client";

import {
  AlertTriangle,
  Copy,
  GitBranch,
  Loader2,
  Pause,
  Play,
  Trash2,
  Users,
} from "lucide-react";
import { useState } from "react";

import { EmailSequenceEnrollmentsDrawer } from "@/components/leads/email/email-sequence-enrollments-drawer";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { EmailSenderPublicRecord } from "@/lib/leads/email-marketing";
import type {
  EmailSequenceCrmPipelineOption,
  EmailSequenceRecord,
  EmailSequenceSiteOption,
} from "@/lib/leads/email-sequences";
import { cn } from "@/lib/utils";

export function EmailSequencesTab({
  sequences,
  senders,
  sites,
  crmPipelines,
  loading,
  migrationPending,
  onCreate,
  onOpen,
  onMutate,
}: {
  sequences: EmailSequenceRecord[];
  senders: EmailSenderPublicRecord[];
  sites: EmailSequenceSiteOption[];
  crmPipelines: EmailSequenceCrmPipelineOption[];
  loading: boolean;
  migrationPending: boolean;
  onCreate: () => void;
  onOpen: (seq: EmailSequenceRecord) => void;
  onMutate: () => void;
}) {
  const { dict } = useI18n();
  const s = dict.leadsEmail.sequences;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [drawerSeq, setDrawerSeq] = useState<EmailSequenceRecord | null>(null);

  function describeTrigger(seq: EmailSequenceRecord): string {
    if (seq.trigger_type === "site_form") {
      const site = sites.find((item) => item.id === seq.trigger_config.landingId);
      return site ? `${s.triggers.site_form}: ${site.title}` : `${s.triggers.site_form}: ${s.anySite}`;
    }
    if (seq.trigger_type === "crm_stage_changed") {
      const pipe = crmPipelines.find((p) => p.id === seq.trigger_config.pipelineId);
      const stage = pipe?.stages.find((st) => st.id === seq.trigger_config.stageId);
      return stage ? `${s.triggers.crm_stage_changed}: ${stage.name}` : s.triggers.crm_stage_changed;
    }
    if (seq.trigger_type === "tag_added" && seq.trigger_config.tag) {
      return `${s.triggers.tag_added}: ${seq.trigger_config.tag}`;
    }
    return s.triggers[seq.trigger_type];
  }

  async function toggleStatus(seq: EmailSequenceRecord) {
    setBusyId(seq.id);
    try {
      const next = seq.status === "active" ? "paused" : "active";
      const res = await fetch(`/api/leads/email/sequences/${seq.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось изменить статус.");
        return;
      }
      toast.success(s.statusUpdatedToast);
      onMutate();
    } finally {
      setBusyId(null);
    }
  }

  async function duplicateSeq(seq: EmailSequenceRecord) {
    setBusyId(seq.id);
    try {
      const res = await fetch(`/api/leads/email/sequences/${seq.id}/duplicate`, { method: "POST" });
      if (!res.ok) {
        toast.error("Не удалось дублировать цепочку.");
        return;
      }
      toast.success(s.duplicatedToast);
      onMutate();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteSeq(seq: EmailSequenceRecord) {
    if (!window.confirm(s.deleteConfirm.replace("{name}", seq.name))) return;
    setBusyId(seq.id);
    try {
      const res = await fetch(`/api/leads/email/sequences/${seq.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Не удалось удалить цепочку.");
        return;
      }
      toast.success(s.deletedToast);
      onMutate();
    } finally {
      setBusyId(null);
    }
  }

  if (migrationPending) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <div>
          <p className="font-semibold">{s.migrationTitle}</p>
          <p className="mt-0.5 text-[13px] text-amber-800">{s.migrationText}</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-gray-200 bg-[#ffffff] py-16 text-neutral-400">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (sequences.length === 0) {
    return (
      <section className="flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-[#ffffff] px-6 py-16 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex size-12 items-center justify-center rounded-2xl border border-gray-200 bg-neutral-50 text-neutral-700">
          <GitBranch className="size-5" strokeWidth={1.75} />
        </div>
        <h2 className="mt-4 font-sans text-[18px] font-semibold text-neutral-900">{s.emptyTitle}</h2>
        <p className="mt-1.5 max-w-md text-sm leading-6 text-neutral-500">{s.emptyDesc}</p>
        <Button
          type="button"
          onClick={onCreate}
          className="mt-5 h-10 rounded-xl border border-strike bg-strike px-4 text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
        >
          {s.createFirst}
        </Button>
      </section>
    );
  }

  return (
    <div className="space-y-3">
      {sequences.map((seq) => {
        const sender = senders.find((item) => item.id === seq.sender_id);
        const isBusy = busyId === seq.id;
        return (
          <div
            key={seq.id}
            className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-gray-300 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpen(seq)}
                  className="truncate text-left font-sans text-[15.5px] font-semibold text-neutral-900 hover:text-strike"
                >
                  {seq.name}
                </button>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
                    seq.status === "active"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : seq.status === "paused"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-gray-200 bg-neutral-100 text-neutral-600",
                  )}
                >
                  {s.statuses[seq.status]}
                </span>
                <span className="inline-flex items-center rounded-full border border-rose-200/80 bg-rose-50/70 px-2.5 py-0.5 text-[11px] font-medium text-rose-700">
                  {describeTrigger(seq)}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-neutral-500">
                <span>{s.kpiSteps.replace("{count}", String(seq.steps.length))}</span>
                <span>{s.kpiActive.replace("{count}", String(seq.active_count ?? 0))}</span>
                <span>{s.kpiCompleted.replace("{count}", String(seq.completed_count))}</span>
                <span>{s.kpiStopped.replace("{count}", String(seq.stopped_count))}</span>
                {sender ? <span className="text-neutral-400">{sender.from_email}</span> : null}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void toggleStatus(seq)}
                className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-700"
              >
                {seq.status === "active" ? (
                  <>
                    <Pause className="mr-1 size-3" />
                    {s.pause}
                  </>
                ) : (
                  <>
                    <Play className="mr-1 size-3" />
                    {s.activate}
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpen(seq)}
                className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-700"
              >
                {s.open}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDrawerSeq(seq)}
                className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-700"
                title={s.participants}
              >
                <Users className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void duplicateSeq(seq)}
                className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-700"
                title={s.duplicate}
              >
                <Copy className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => void deleteSeq(seq)}
                className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                title={s.delete}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          </div>
        );
      })}

      {drawerSeq ? (
        <EmailSequenceEnrollmentsDrawer
          sequenceId={drawerSeq.id}
          sequenceName={drawerSeq.name}
          onClose={() => setDrawerSeq(null)}
          onChanged={onMutate}
        />
      ) : null}
    </div>
  );
}
