"use client";

import { Copy, Loader2, Mail, Pause, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { ProgressBar } from "@/components/outreach/outreach-ui";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { EmailBroadcastRecord } from "@/lib/leads/email-marketing";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type BroadcastsResponse = {
  broadcasts: EmailBroadcastRecord[];
  migrationPending: boolean;
};

export function EmailBroadcastsTab({
  onCreate,
  onOpen,
}: {
  onCreate: () => void;
  onOpen: (bc: EmailBroadcastRecord) => void;
}) {
  const { dict } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);
  const { data, isLoading, mutate } = useSWR<BroadcastsResponse>(
    "/api/leads/email/broadcasts",
    jsonFetcher,
    {
      revalidateOnFocus: false,
      refreshInterval: (latest) =>
        latest?.broadcasts.some((b) => b.status === "sending" || b.status === "scheduled") ? 5_000 : 0,
    },
  );

  const broadcasts = data?.broadcasts ?? [];

  async function runAction(id: string, action: "pause" | "resume" | "duplicate" | "delete") {
    setBusyId(id);
    try {
      const res = await fetch(
        action === "delete"
          ? `/api/leads/email/broadcasts/${id}`
          : `/api/leads/email/broadcasts/${id}/${action}`,
        { method: action === "delete" ? "DELETE" : "POST" },
      );
      if (!res.ok) {
        toast.error("Ошибка выполнения действия.");
        return;
      }
      if (action === "pause") toast.success(dict.leadsEmail.broadcasts.pausedToast);
      if (action === "resume") toast.success(dict.leadsEmail.broadcasts.resumedToast);
      if (action === "duplicate") toast.success(dict.leadsEmail.broadcasts.duplicatedToast);
      if (action === "delete") toast.success(dict.leadsEmail.broadcasts.deletedToast);
      await mutate();
    } finally {
      setBusyId(null);
    }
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

  if (broadcasts.length === 0) {
    return (
      <div className="grid place-items-center py-6">
        <div className="grid max-w-md justify-items-center rounded-2xl border border-gray-200 bg-[#ffffff] px-8 py-12 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex size-11 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500">
            <Mail className="size-5" strokeWidth={1.75} />
          </div>
          <h3 className="mt-4 text-[16px] font-semibold text-neutral-900">{dict.leadsEmail.broadcasts.emptyTitle}</h3>
          <p className="mt-1.5 text-sm leading-6 text-neutral-500">{dict.leadsEmail.broadcasts.emptyDesc}</p>
          <Button
            type="button"
            onClick={onCreate}
            className="mt-5 h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
          >
            {dict.leadsEmail.broadcasts.newButton}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ul className="grid gap-2.5">
      {broadcasts.map((bc) => {
        const busy = busyId === bc.id;
        const baseDenom = Math.max(bc.delivered_count, bc.sent_count, 0);
        const openPct = baseDenom > 0 ? Math.min(100, Math.round((bc.opened_count / baseDenom) * 100)) : 0;
        const clickPct = baseDenom > 0 ? Math.min(100, Math.round((bc.clicked_count / baseDenom) * 100)) : 0;
        const statusCls =
          bc.status === "sending"
            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
            : bc.status === "scheduled"
              ? "border-indigo-200 bg-indigo-50 text-indigo-700"
              : bc.status === "paused"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : bc.status === "failed"
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : "border-gray-200 bg-neutral-100 text-neutral-600";

        return (
          <li
            key={bc.id}
            className="rounded-2xl border border-gray-200 bg-[#ffffff] px-4 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-gray-300 sm:px-5"
          >
            <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium", statusCls)}>
                    {dict.leadsEmail.broadcasts.statuses[bc.status]}
                  </span>
                  <span className="rounded-full border border-gray-200 bg-neutral-50 px-2 py-0.5 text-[10.5px] font-medium text-neutral-600">
                    {bc.template_mode === "branded" ? dict.leadsEmail.editor.modeBranded : dict.leadsEmail.editor.modeMinimal}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpen(bc)}
                  className="mt-1.5 block max-w-full truncate text-left font-sans text-[15.5px] font-semibold text-neutral-900 hover:text-strike"
                >
                  {bc.name}
                </button>
                {bc.subject ? <p className="mt-0.5 truncate text-[13px] text-neutral-500">{bc.subject}</p> : null}
                {bc.last_error ? <p className="mt-1 text-xs text-amber-700">{bc.last_error}</p> : null}
              </div>

              <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
                <div className="w-full sm:w-[270px]">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-semibold text-neutral-900">
                      {dict.leadsEmail.broadcasts.metricSent
                        .replace("{sent}", String(bc.sent_count))
                        .replace("{total}", String(bc.total_recipients))}
                    </span>
                    <span className="text-neutral-500">
                      {dict.leadsEmail.broadcasts.metricDelivered.replace("{count}", String(bc.delivered_count))}
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <ProgressBar
                      sent={bc.sent_count}
                      failed={bc.failed_count + bc.bounced_count}
                      total={bc.total_recipients}
                      barClassName={bc.status === "sending" ? "bg-emerald-500" : "bg-strike"}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] tabular-nums text-neutral-500">
                    <span>{dict.leadsEmail.broadcasts.metricOpenRate.replace("{pct}", String(openPct))}</span>
                    <span>{dict.leadsEmail.broadcasts.metricClickRate.replace("{pct}", String(clickPct))}</span>
                    <span>
                      {dict.leadsEmail.broadcasts.metricIssues.replace(
                        "{count}",
                        String(bc.bounced_count + bc.unsubscribed_count),
                      )}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {bc.status === "sending" || bc.status === "scheduled" ? (
                    <Button type="button" size="icon" variant="outline" disabled={busy} onClick={() => void runAction(bc.id, "pause")} className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-700">
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Pause className="size-3.5" />}
                    </Button>
                  ) : null}
                  {bc.status === "paused" ? (
                    <Button type="button" size="icon" disabled={busy} onClick={() => void runAction(bc.id, "resume")} className="size-8 rounded-lg border border-strike bg-strike text-[#ffffff]">
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                    </Button>
                  ) : null}
                  <Button type="button" variant="outline" onClick={() => onOpen(bc)} className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700">
                    {dict.leadsEmail.broadcasts.open}
                  </Button>
                  <Button type="button" size="icon" variant="outline" disabled={busy} onClick={() => void runAction(bc.id, "duplicate")} className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500">
                    <Copy className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(dict.leadsEmail.broadcasts.deleteConfirm.replace("{name}", bc.name))) return;
                      void runAction(bc.id, "delete");
                    }}
                    className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
