"use client";

import { CheckCircle2, Clock, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { crmFetch, formatMoney } from "@/components/crm/crm-api";
import { computePaymentSummary, todayIsoDate } from "@/lib/crm/projects";
import type { CrmDealPayment, CrmPaymentSummary } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";

type DealPaymentsPanelProps = {
  dealId: string;
  contractAmount: number;
  currency: string;
  onSummaryChange?: (summary: CrmPaymentSummary) => void;
};

export function DealPaymentsPanel({
  dealId,
  contractAmount,
  currency,
  onSummaryChange,
}: DealPaymentsPanelProps) {
  const { t } = useI18n();
  const [payments, setPayments] = useState<CrmDealPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [amountDraft, setAmountDraft] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
      `/api/crm/deals/${dealId}/payments`,
    )
      .then((res) => {
        if (cancelled) return;
        setPayments(res.payments);
        setError("");
        onSummaryChange?.(res.summary);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : t("crm.projects.errLoadPayments"));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealId]);

  const todayIso = useMemo(() => todayIsoDate(), []);
  const summary = useMemo(
    () => computePaymentSummary(contractAmount, payments, todayIso),
    [contractAmount, payments, todayIso],
  );

  useEffect(() => {
    if (!loading) {
      onSummaryChange?.(summary);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractAmount]);

  async function handleAddPayment(e: React.FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    const parsedAmount = Number(amountDraft.replace(/\s+/g, "").replace(",", "."));
    if (!cleanTitle || !Number.isFinite(parsedAmount) || parsedAmount < 0 || saving) return;

    setError("");
    setSaving(true);
    try {
      const res = await crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
        `/api/crm/deals/${dealId}/payments`,
        {
          method: "POST",
          body: JSON.stringify({
            title: cleanTitle,
            amount: parsedAmount,
            dueDate: dueDate || null,
            status: "planned",
          }),
        },
      );
      setPayments(res.payments);
      onSummaryChange?.(res.summary);
      setTitle("");
      setAmountDraft("");
      setDueDate("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSavePayment"));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(payment: CrmDealPayment) {
    if (busyId) return;
    const nextStatus = payment.status === "paid" ? "planned" : "paid";
    setBusyId(payment.id);
    setError("");
    try {
      const res = await crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
        `/api/crm/deals/${dealId}/payments/${payment.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      setPayments(res.payments);
      onSummaryChange?.(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSavePayment"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(paymentId: string) {
    if (busyId) return;
    setBusyId(paymentId);
    setError("");
    try {
      const res = await crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
        `/api/crm/deals/${dealId}/payments/${paymentId}`,
        { method: "DELETE" },
      );
      setPayments(res.payments);
      onSummaryChange?.(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSavePayment"));
    } finally {
      setBusyId(null);
    }
  }

  function applyQuickAmount(kind: "30" | "50" | "rest") {
    if (kind === "rest") {
      const target =
        summary.unallocatedAmount > 0 ? summary.unallocatedAmount : summary.remainingAmount;
      if (target > 0) setAmountDraft(String(target));
      if (!title.trim()) setTitle(t("crm.projects.paymentPresetFinalTitle"));
      return;
    }
    const pct = kind === "30" ? 0.3 : 0.5;
    if (contractAmount > 0) {
      const val = Math.round(contractAmount * pct * 100) / 100;
      setAmountDraft(String(val));
    }
    if (!title.trim()) {
      setTitle(t("crm.projects.paymentPresetAdvanceTitle", { pct: kind }));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
      {/* Сводка 3 метрики */}
      <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4">
        <div className="grid grid-cols-3 gap-3">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
              <span>{t("crm.projects.contractAmount")}</span>
            </p>
            <p className="mt-1 text-[16px] font-semibold tabular-nums text-neutral-950">
              {formatMoney(summary.contractAmount, currency)}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
              <span>{t("crm.projects.paidAmount")}</span>
            </p>
            <p className="mt-1 text-[16px] font-semibold tabular-nums text-emerald-700">
              {formatMoney(summary.paidTotal, currency)}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
              <span>{t("crm.projects.remainingAmount")}</span>
            </p>
            <p className="mt-1 text-[16px] font-semibold tabular-nums text-neutral-900">
              {formatMoney(summary.remainingAmount, currency)}
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-200/80">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-200"
              style={{ width: `${summary.paidPct}%` }}
            />
          </div>
          <span className="shrink-0 text-[12px] font-semibold tabular-nums text-neutral-700">
            {summary.paidPct}%
          </span>
        </div>
      </div>

      {error ? (
        <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-[#cf0234]">
          <span>{error}</span>
        </p>
      ) : null}

      {/* Список траншей */}
      {loading ? (
        <div className="mt-6 flex items-center gap-2 text-[13px] text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>{t("common.loading")}</span>
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {payments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-200 bg-neutral-50/40 px-4 py-8 text-center text-[13px] text-neutral-500">
              <span>{t("crm.projects.paymentsEmpty")}</span>
            </div>
          ) : (
            payments.map((payment) => {
              const isPaid = payment.status === "paid";
              const isOverdue = !isPaid && Boolean(payment.dueDate && payment.dueDate < todayIso);
              return (
                <div
                  key={payment.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
                    isOverdue
                      ? "border-rose-200 bg-rose-50/40"
                      : "border-neutral-200/80 bg-[#ffffff]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-medium text-neutral-950">
                      {payment.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-neutral-500">
                      {payment.dueDate ? (
                        <span
                          className={`tabular-nums ${
                            isOverdue ? "font-medium text-[#cf0234]" : ""
                          }`}
                        >
                          {t("crm.projects.paymentDueDatePrefix")} {payment.dueDate}
                        </span>
                      ) : null}
                      {isPaid && payment.paidAt ? (
                        <span className="tabular-nums text-emerald-700">
                          {t("crm.projects.paymentPaidAtPrefix")} {payment.paidAt}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold tabular-nums text-neutral-950">
                      {formatMoney(payment.amount, currency)}
                    </span>

                    <button
                      type="button"
                      disabled={busyId === payment.id}
                      onClick={() => void handleToggleStatus(payment)}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                        isPaid
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/70"
                          : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                      }`}
                    >
                      {isPaid ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Clock className="h-3.5 w-3.5 text-neutral-400" aria-hidden="true" />
                      )}
                      <span>
                        {isPaid
                          ? t("crm.projects.paymentStatusPaid")
                          : t("crm.projects.paymentStatusPlanned")}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-label={t("common.delete")}
                      disabled={busyId === payment.id}
                      onClick={() => void handleDelete(payment.id)}
                      className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-rose-50 hover:text-[#cf0234] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Компактная форма добавления платежа */}
      <form
        onSubmit={(e) => void handleAddPayment(e)}
        className="mt-4 space-y-2.5 rounded-2xl border border-neutral-200 bg-neutral-50/50 p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-neutral-700">
            {t("crm.projects.addPaymentTitle")}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={contractAmount <= 0}
              onClick={() => applyQuickAmount("30")}
              className="cursor-pointer rounded-full border border-neutral-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-neutral-700 transition-colors hover:border-neutral-300 disabled:opacity-40"
            >
              30%
            </button>
            <button
              type="button"
              disabled={contractAmount <= 0}
              onClick={() => applyQuickAmount("50")}
              className="cursor-pointer rounded-full border border-neutral-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-neutral-700 transition-colors hover:border-neutral-300 disabled:opacity-40"
            >
              50%
            </button>
            <button
              type="button"
              disabled={summary.unallocatedAmount <= 0 && summary.remainingAmount <= 0}
              onClick={() => applyQuickAmount("rest")}
              className="cursor-pointer rounded-full border border-neutral-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium text-neutral-700 transition-colors hover:border-neutral-300 disabled:opacity-40"
            >
              {t("crm.projects.quickAmountRest")}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_130px_140px_auto]">
          <input
            value={title}
            maxLength={160}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("crm.projects.paymentTitlePlaceholder")}
            className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
          />
          <input
            value={amountDraft}
            inputMode="decimal"
            onChange={(e) => setAmountDraft(e.target.value)}
            placeholder={t("crm.projects.paymentAmountPlaceholder")}
            className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] tabular-nums text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
          />
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            aria-label={t("crm.projects.paymentDueDatePrefix")}
            className="h-9 rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] tabular-nums text-neutral-900 outline-none focus:border-neutral-400"
          />
          <button
            type="submit"
            disabled={saving || !title.trim() || !amountDraft.trim()}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-neutral-900 px-3.5 text-[12.5px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{t("common.add")}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
