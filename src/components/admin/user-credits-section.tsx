"use client";

import { History, Loader2, Minus, Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { toast } from "@/components/ui/toaster";
import {
  ADMIN_CREDIT_PRESETS,
  MAX_ADMIN_CREDIT_REASON_LENGTH,
  computeNextCreditsBalance,
  parseAdminCreditAmount,
  type AdminCreditMode,
  type AdminCreditTransaction,
} from "@/lib/admin-credits";
import { formatSc } from "@/lib/billing-catalog";
import { cn } from "@/lib/utils";

const TX_DATE_FMT = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function formatTxDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  return TX_DATE_FMT.format(new Date(parsed));
}

export function UserCreditsSection({
  userId,
  currentBalance,
  onBalanceUpdated,
}: {
  userId: string;
  currentBalance: number;
  onBalanceUpdated: (userId: string, nextBalance: number) => void;
}) {
  const [mode, setMode] = useState<AdminCreditMode>("add");
  const [amountInput, setAmountInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [transactions, setTransactions] = useState<AdminCreditTransaction[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function loadHistory() {
      setHistoryLoading(true);
      try {
        const res = await fetch(
          `/api/admin/support/users/credits?userId=${encodeURIComponent(userId)}`,
          { credentials: "same-origin", cache: "no-store" },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          creditsBalance?: number;
          transactions?: AdminCreditTransaction[];
        } | null;
        if (cancelled) return;
        if (res.ok && data?.ok) {
          setTransactions(data.transactions ?? []);
        }
      } catch {
        // History load error must not block manual SC controls
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const trimmedAmount = amountInput.trim();
  const parsedAmount = trimmedAmount ? parseAdminCreditAmount(trimmedAmount) : null;
  const preview =
    parsedAmount && parsedAmount.ok
      ? computeNextCreditsBalance({
          currentBalance,
          mode,
          amount: parsedAmount.value,
        })
      : null;

  const canSubmit = Boolean(parsedAmount?.ok && preview?.ok && !submitting);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsedAmount?.ok) {
      toast.error(parsedAmount ? parsedAmount.error : "Введите сумму в SC.");
      return;
    }
    if (!preview?.ok) {
      toast.error(preview ? preview.error : "Недостаточно SC для списания.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/support/users/credits", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          mode,
          amount: parsedAmount.value,
          reason: reasonInput.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        creditsBalance?: number;
        delta?: number;
        transactions?: AdminCreditTransaction[];
        error?: string;
      };
      if (!res.ok || !data.ok || typeof data.creditsBalance !== "number") {
        toast.error(data.error || "Не удалось обновить баланс SC.");
        return;
      }

      onBalanceUpdated(userId, data.creditsBalance);
      if (Array.isArray(data.transactions)) {
        setTransactions(data.transactions);
      }
      setAmountInput("");
      setReasonInput("");

      const sign = mode === "add" ? "+" : "−";
      toast.success(
        `${sign}${formatSc(parsedAmount.value)} SC · Новый баланс: ${formatSc(data.creditsBalance)} SC`,
      );
    } catch {
      toast.error("Ошибка сети при обновлении баланса SC.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 border-t border-[#f0f0f2] pt-4">
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-[13px] font-semibold text-[#111113]">
              <span>STRIKE-кредиты (SC)</span>
            </h4>
            <p className="mt-0.5 text-xs text-[#71717a]">
              <span>
                Ручное начисление или списание SC с атомарным обновлением баланса и записью в историю биллинга.
              </span>
            </p>
          </div>
        </div>

        {/* Mode toggle */}
        <div
          role="radiogroup"
          aria-label="Режим операции со STRIKE-кредитами"
          className="inline-flex rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-1"
        >
          <button
            type="button"
            role="radio"
            aria-checked={mode === "add"}
            onClick={() => setMode("add")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition",
              mode === "add"
                ? "bg-[#111113] text-[#ffffff] shadow-xs"
                : "text-[#52525b] hover:text-[#111113]",
            )}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Начислить (+)</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "deduct"}
            onClick={() => setMode("deduct")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition",
              mode === "deduct"
                ? "bg-[#cf0234] text-[#ffffff] shadow-xs"
                : "text-[#52525b] hover:text-[#111113]",
            )}
          >
            <Minus className="size-3.5" aria-hidden="true" />
            <span>Списать (−)</span>
          </button>
        </div>

        {/* Amount + Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={amountInput}
            onChange={(event) => setAmountInput(event.target.value)}
            placeholder="Сумма SC"
            className="h-10 w-44 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm tabular-nums text-[#111113] outline-none placeholder:text-[#a1a1aa] focus:border-[#111113]"
          />
          <div className="flex flex-wrap gap-1.5">
            {ADMIN_CREDIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmountInput(String(preset))}
                className="cursor-pointer rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium tabular-nums text-[#3f3f46] transition hover:border-[#d4d4d8] hover:bg-[#fafafa]"
              >
                <span>{formatSc(preset)}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Reason */}
        <input
          type="text"
          maxLength={MAX_ADMIN_CREDIT_REASON_LENGTH}
          value={reasonInput}
          onChange={(event) => setReasonInput(event.target.value)}
          placeholder="Комментарий (опционально) — бонус, тест, компенсация"
          className="h-10 w-full rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] outline-none placeholder:text-[#a1a1aa] focus:border-[#111113]"
        />

        {/* Live balance preview */}
        {trimmedAmount ? (
          parsedAmount && !parsedAmount.ok ? (
            <p className="text-xs font-medium text-rose-700">
              <span>{parsedAmount.error}</span>
            </p>
          ) : preview && !preview.ok ? (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 tabular-nums">
              <span>{preview.error}</span>
            </p>
          ) : preview && preview.ok ? (
            <p className="text-xs text-[#52525b] tabular-nums">
              <span>Баланс после операции: </span>
              <span className="font-medium text-[#111113]">{`${formatSc(currentBalance)} SC`}</span>
              <span> → </span>
              <span
                className={cn(
                  "font-semibold",
                  mode === "add" ? "text-emerald-700" : "text-[#cf0234]",
                )}
              >
                {`${formatSc(preview.nextBalance)} SC`}
              </span>
            </p>
          ) : null
        ) : null}

        {/* Action button */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={!canSubmit}
            className={cn(
              "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-[#ffffff] transition disabled:cursor-not-allowed disabled:opacity-45",
              mode === "add"
                ? "bg-[#111113] hover:bg-[#27272a]"
                : "bg-[#cf0234] hover:bg-[#a30128]",
            )}
          >
            {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{mode === "add" ? "Начислить SC" : "Списать SC"}</span>
          </button>
        </div>
      </form>

      {/* Recent SC history */}
      <div className="rounded-xl border border-[#f0f0f2] bg-[#fafafa]/80 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#71717a]">
            <History className="size-3.5" aria-hidden="true" />
            <span>Последние операции SC</span>
          </p>
          {historyLoading ? <Loader2 className="size-3 animate-spin text-[#a1a1aa]" aria-hidden="true" /> : null}
        </div>

        {!historyLoading && transactions.length === 0 ? (
          <p className="mt-2 text-xs text-[#a1a1aa]">
            <span>Ручных или кредитных операций пока нет.</span>
          </p>
        ) : transactions.length > 0 ? (
          <ul className="mt-2 divide-y divide-[#ececef]">
            {transactions.map((tx) => {
              const positive = tx.delta > 0;
              return (
                <li
                  key={tx.id}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 first:pt-1 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-[#111113]">
                        {tx.description || (positive ? "Начисление SC" : "Списание SC")}
                      </span>
                      {tx.isManualAdmin ? (
                        <span className="rounded bg-[#e4e4e7]/80 px-1.5 py-0.5 text-[10px] font-medium text-[#3f3f46]">
                          <span>Admin</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] tabular-nums text-[#71717a]">
                      <span>{formatTxDate(tx.createdAt)}</span>
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                      positive
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-rose-200 bg-rose-50 text-[#cf0234]",
                    )}
                  >
                    <span>{`${positive ? "+" : "−"}${formatSc(Math.abs(tx.delta))} SC`}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
