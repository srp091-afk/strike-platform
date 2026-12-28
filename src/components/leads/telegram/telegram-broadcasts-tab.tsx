"use client";

import { Copy, Loader2, Pause, Play, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { ProgressBar } from "@/components/outreach/outreach-ui";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type {
  TelegramBotOption,
  TelegramBroadcastRecord,
  TelegramBroadcastStatus,
} from "@/lib/leads/telegram-marketing";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type BroadcastsResponse = {
  broadcasts: TelegramBroadcastRecord[];
  migrationPending: boolean;
};

const STATUS_STYLES: Record<TelegramBroadcastStatus, { tone: string; dot: string }> = {
  draft: { tone: "border-gray-200 bg-neutral-100 text-neutral-600", dot: "bg-neutral-400" },
  scheduled: { tone: "border-indigo-200 bg-indigo-50 text-indigo-700", dot: "bg-indigo-500" },
  sending: { tone: "border-emerald-200 bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  paused: { tone: "border-amber-200 bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  completed: { tone: "border-gray-200 bg-neutral-100 text-neutral-700", dot: "bg-neutral-500" },
  failed: { tone: "border-rose-200 bg-rose-50 text-rose-700", dot: "bg-rose-500" },
};

function formatDateTime(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TelegramBroadcastsTab({
  bot,
  migrationPending,
  onCreate,
  onOpen,
}: {
  bot: TelegramBotOption;
  migrationPending: boolean;
  onCreate: () => void;
  onOpen: (broadcast: TelegramBroadcastRecord) => void;
}) {
  const { dict } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data, error, isLoading, mutate } = useSWR<BroadcastsResponse>(
    `/api/leads/telegram/broadcasts?agentId=${encodeURIComponent(bot.id)}`,
    jsonFetcher,
    {
      revalidateOnFocus: false,
      keepPreviousData: true,
      refreshInterval: (latest) =>
        latest?.broadcasts.some((item) => item.status === "sending" || item.status === "scheduled") ? 5_000 : 0,
    },
  );

  const broadcasts = data?.broadcasts ?? [];

  async function runAction(id: string, action: "pause" | "resume" | "duplicate" | "delete") {
    setBusyId(id);
    try {
      const endpoint =
        action === "delete"
          ? `/api/leads/telegram/broadcasts/${id}`
          : `/api/leads/telegram/broadcasts/${id}/${action}`;
      const response = await fetch(endpoint, { method: action === "delete" ? "DELETE" : "POST" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Ошибка выполнения действия.");
        return;
      }
      if (action === "pause") toast.success(dict.leadsTelegram.broadcasts.pausedToast);
      if (action === "resume") toast.success(dict.leadsTelegram.broadcasts.resumedToast);
      if (action === "duplicate") toast.success(dict.leadsTelegram.broadcasts.duplicatedToast);
      if (action === "delete") toast.success(dict.leadsTelegram.broadcasts.deletedToast);
      await mutate();
    } catch {
      toast.error("Сетевая ошибка.");
    } finally {
      setBusyId(null);
    }
  }

  if (error) {
    return (
      <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
        {error.message}
      </p>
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

  if (broadcasts.length === 0) {
    return (
      <div className="grid place-items-center py-6">
        <div className="grid max-w-md justify-items-center rounded-2xl border border-gray-200 bg-[#ffffff] px-8 py-12 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex size-11 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500">
            <Send className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-[16px] font-semibold text-neutral-900">
            {dict.leadsTelegram.broadcasts.emptyTitle}
          </h3>
          <p className="mt-1.5 text-sm leading-6 text-neutral-500">
            {dict.leadsTelegram.broadcasts.emptyDesc}
          </p>
          {!migrationPending ? (
            <Button
              type="button"
              className="mt-5 h-9 rounded-xl border border-strike bg-strike px-4 text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              onClick={onCreate}
            >
              {dict.leadsTelegram.broadcasts.newButton}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <ul className="grid gap-2.5">
      {broadcasts.map((bc) => {
        const style = STATUS_STYLES[bc.status];
        const statusLabel = dict.leadsTelegram.broadcasts.statuses[bc.status];
        const doneCount = bc.sent_count + bc.blocked_count + bc.failed_count;
        const pct = bc.total_recipients > 0 ? Math.min(100, Math.round((doneCount / bc.total_recipients) * 100)) : 0;
        const busy = busyId === bc.id;

        return (
          <li
            key={bc.id}
            className="rounded-2xl border border-gray-200 bg-[#ffffff] px-4 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-gray-300 sm:px-5"
          >
            <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={cn(
                      "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium leading-none",
                      style.tone,
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        style.dot,
                        bc.status === "sending" && "animate-pulse",
                      )}
                      aria-hidden="true"
                    />
                    {statusLabel}
                  </span>
                  {bc.scheduled_at && bc.status === "scheduled" ? (
                    <span className="text-neutral-500">
                      {dict.leadsTelegram.broadcasts.scheduledFor.replace("{date}", formatDateTime(bc.scheduled_at))}
                    </span>
                  ) : bc.created_at ? (
                    <span className="tabular-nums text-neutral-400" suppressHydrationWarning>
                      {formatDateTime(bc.created_at)}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => onOpen(bc)}
                  className="mt-1.5 block max-w-full truncate text-left font-sans text-[15.5px] font-semibold text-neutral-900 transition-colors hover:text-strike"
                >
                  {bc.name}
                </button>
                {bc.message_text ? (
                  <p className="mt-0.5 line-clamp-1 text-[13px] text-neutral-500">{bc.message_text}</p>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
                <div className="w-full sm:w-[232px]">
                  <div className="flex items-baseline justify-between text-[12px]">
                    <span className="font-semibold tabular-nums text-neutral-900">
                      {dict.leadsTelegram.broadcasts.sentOfTotal
                        .replace("{sent}", String(bc.sent_count))
                        .replace("{total}", String(bc.total_recipients))}
                    </span>
                    <span className="tabular-nums text-neutral-500">{pct}%</span>
                  </div>
                  <div className="mt-1.5">
                    <ProgressBar
                      sent={bc.sent_count}
                      failed={bc.blocked_count + bc.failed_count}
                      total={bc.total_recipients}
                      barClassName={bc.status === "sending" ? "bg-emerald-500" : bc.status === "completed" ? "bg-neutral-500" : "bg-strike"}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 text-[11px] tabular-nums text-neutral-500">
                    <span>{dict.leadsTelegram.broadcasts.blockedStat.replace("{count}", String(bc.blocked_count))}</span>
                    {bc.failed_count > 0 ? (
                      <span className="text-rose-600">
                        {dict.leadsTelegram.broadcasts.failedStat.replace("{count}", String(bc.failed_count))}
                      </span>
                    ) : null}
                    <span>{dict.leadsTelegram.broadcasts.clicksStat.replace("{count}", String(bc.clicks_count))}</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {bc.status === "sending" || bc.status === "scheduled" ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      disabled={busy}
                      title={dict.leadsTelegram.broadcasts.pause}
                      aria-label={dict.leadsTelegram.broadcasts.pause}
                      className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-700 hover:bg-amber-50 hover:text-amber-700"
                      onClick={() => void runAction(bc.id, "pause")}
                    >
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Pause className="size-3.5" />}
                    </Button>
                  ) : null}
                  {bc.status === "paused" ? (
                    <Button
                      type="button"
                      size="icon"
                      disabled={busy}
                      title={dict.leadsTelegram.broadcasts.resume}
                      aria-label={dict.leadsTelegram.broadcasts.resume}
                      className="size-8 rounded-lg border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                      onClick={() => void runAction(bc.id, "resume")}
                    >
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50 hover:text-neutral-900"
                    onClick={() => onOpen(bc)}
                  >
                    {dict.leadsTelegram.broadcasts.open}
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    title={dict.leadsTelegram.broadcasts.duplicate}
                    aria-label={dict.leadsTelegram.broadcasts.duplicate}
                    className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
                    onClick={() => void runAction(bc.id, "duplicate")}
                  >
                    <Copy className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    title={dict.leadsTelegram.broadcasts.delete}
                    aria-label={dict.leadsTelegram.broadcasts.delete}
                    className="size-8 rounded-lg border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                    onClick={() => {
                      if (!window.confirm(dict.leadsTelegram.broadcasts.deleteConfirm.replace("{name}", bc.name))) return;
                      void runAction(bc.id, "delete");
                    }}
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
