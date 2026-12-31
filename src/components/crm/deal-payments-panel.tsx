"use client";

import { Check, CheckCircle2, Clock, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { crmFetch, formatMoney } from "@/components/crm/crm-api";
import {
  formatCurrencyOptionLabel,
  getCurrencySelectCodes,
} from "@/lib/crm/normalize";
import {
  computePaymentSummary,
  getLocalIsoDate,
  isFutureIsoDate,
} from "@/lib/crm/projects";
import type { CrmDealPayment, CrmPaymentStatus, CrmPaymentSummary } from "@/lib/crm/types";
import { getIntlLocale, type AppLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type DealPaymentsPanelProps = {
  dealId: string;
  contractAmount: number;
  currency: string;
  onCurrencyChange?: (currency: string) => void | Promise<void>;
  onSummaryChange?: (summary: CrmPaymentSummary) => void;
};

function formatPaymentIsoDate(isoDate: string, locale: AppLocale): string {
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return isoDate;
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(parsed));
}

function parseAmountDraft(raw: string): number {
  const parsed = Number(raw.replace(/\s+/g, "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return Math.round(parsed * 100) / 100;
}

export function DealPaymentsPanel({
  dealId,
  contractAmount,
  currency,
  onCurrencyChange,
  onSummaryChange,
}: DealPaymentsPanelProps) {
  const { locale, t } = useI18n();
  const [payments, setPayments] = useState<CrmDealPayment[]>([]);
  const [loading, setLoading] = useState(true);

  // Add form state
  const [title, setTitle] = useState("");
  const [amountDraft, setAmountDraft] = useState("");
  const [dateDraft, setDateDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [createStatus, setCreateStatus] = useState<CrmPaymentStatus>("planned");
  const [saving, setSaving] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editNote, setEditNote] = useState("");

  const [busyId, setBusyId] = useState<string | null>(null);
  const [currencyBusy, setCurrencyBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
      `/api/crm/deals/${dealId}/payments`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setPayments(res.payments);
        setError("");
        onSummaryChange?.(res.summary);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.projects.errLoadPayments"));
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealId]);

  const todayIso = useMemo(() => getLocalIsoDate(), []);
  const isAddDateFuture = isFutureIsoDate(dateDraft, todayIso);
  const summary = useMemo(
    () => computePaymentSummary(contractAmount, payments, todayIso),
    [contractAmount, payments, todayIso],
  );
  const currencyCodes = useMemo(() => getCurrencySelectCodes(currency), [currency]);

  useEffect(() => {
    if (!loading) {
      onSummaryChange?.(summary);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractAmount]);

  async function handleCurrencySelect(nextCurrency: string) {
    if (!onCurrencyChange || nextCurrency === currency || currencyBusy) return;
    setCurrencyBusy(true);
    try {
      await onCurrencyChange(nextCurrency);
    } finally {
      setCurrencyBusy(false);
    }
  }

  function handleSelectCreateStatus(next: CrmPaymentStatus) {
    if (next === "paid" && isFutureIsoDate(dateDraft, todayIso)) {
      return;
    }
    setCreateStatus(next);
    if (next === "paid" && !dateDraft) {
      setDateDraft(todayIso);
    }
  }

  function handleAddDateChange(nextDate: string) {
    setDateDraft(nextDate);
    if (isFutureIsoDate(nextDate, todayIso) && createStatus === "paid") {
      setCreateStatus("planned");
    }
  }

  async function handleAddPayment(e: React.FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    const parsedAmount = parseAmountDraft(amountDraft);
    if (!cleanTitle || !Number.isFinite(parsedAmount) || saving) return;

    if (createStatus === "paid" && isFutureIsoDate(dateDraft, todayIso)) {
      setError(t("crm.projects.paidFutureDateError"));
      return;
    }

    setError("");
    setSaving(true);
    try {
      const payload =
        createStatus === "paid"
          ? {
              title: cleanTitle,
              amount: parsedAmount,
              status: "paid" as const,
              dueDate: null,
              paidAt: dateDraft || todayIso,
              note: noteDraft.trim() || null,
              clientToday: todayIso,
            }
          : {
              title: cleanTitle,
              amount: parsedAmount,
              status: "planned" as const,
              dueDate: dateDraft || null,
              note: noteDraft.trim() || null,
              clientToday: todayIso,
            };

      const res = await crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
        `/api/crm/deals/${dealId}/payments`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      setPayments(res.payments);
      onSummaryChange?.(res.summary);
      setTitle("");
      setAmountDraft("");
      setDateDraft(createStatus === "paid" ? todayIso : "");
      setNoteDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSavePayment"));
    } finally {
      setSaving(false);
    }
  }

  function startEdit(payment: CrmDealPayment) {
    setEditingId(payment.id);
    setEditTitle(payment.title);
    setEditAmount(payment.amount > 0 ? String(payment.amount) : "0");
    setEditDate(payment.status === "paid" ? payment.paidAt ?? "" : payment.dueDate ?? "");
    setEditNote(payment.note ?? "");
    setError("");
  }

  function cancelEdit() {
    setEditingId(null);
    setEditTitle("");
    setEditAmount("");
    setEditDate("");
    setEditNote("");
  }

  async function handleSaveEdit(e: React.FormEvent, payment: CrmDealPayment) {
    e.preventDefault();
    const cleanTitle = editTitle.trim();
    const parsedAmount = parseAmountDraft(editAmount);
    if (!cleanTitle || !Number.isFinite(parsedAmount) || busyId) return;

    if (payment.status === "paid" && isFutureIsoDate(editDate, todayIso)) {
      setError(t("crm.projects.paidFutureDateError"));
      return;
    }

    setBusyId(payment.id);
    setError("");
    try {
      const patch =
        payment.status === "paid"
          ? {
              title: cleanTitle,
              amount: parsedAmount,
              paidAt: editDate || null,
              note: editNote.trim() || null,
              clientToday: todayIso,
            }
          : {
              title: cleanTitle,
              amount: parsedAmount,
              dueDate: editDate || null,
              note: editNote.trim() || null,
              clientToday: todayIso,
            };

      const res = await crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
        `/api/crm/deals/${dealId}/payments/${payment.id}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      );
      setPayments(res.payments);
      onSummaryChange?.(res.summary);
      cancelEdit();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.projects.errSavePayment"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleStatus(payment: CrmDealPayment) {
    if (busyId) return;
    const nextStatus: CrmPaymentStatus = payment.status === "paid" ? "planned" : "paid";
    setBusyId(payment.id);
    setError("");
    try {
      const res = await crmFetch<{ payments: CrmDealPayment[]; summary: CrmPaymentSummary }>(
        `/api/crm/deals/${dealId}/payments/${payment.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
          status: nextStatus,
          ...(nextStatus === "paid" ? { paidAt: todayIso } : {}),
          clientToday: todayIso,
        }),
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
      if (editingId === paymentId) cancelEdit();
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
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4 font-sans">
      {/* Сводка взаиморасчётов + переключение валюты */}
      <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-neutral-400">
            {t("crm.projects.paymentsSummaryTitle")}
          </span>
          {onCurrencyChange ? (
            <label className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-neutral-500">
              <span>{t("crm.projects.paymentsCurrencyLabel")}</span>
              <select
                aria-label={t("crm.projects.paymentsCurrencyLabel")}
                disabled={currencyBusy}
                value={currency}
                onChange={(e) => void handleCurrencySelect(e.target.value)}
                className="h-7 cursor-pointer rounded-lg border border-neutral-200 bg-[#ffffff] px-2 font-sans text-[12px] font-medium text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 disabled:opacity-60"
              >
                {currencyCodes.map((code) => (
                  <option key={code} value={code}>
                    {formatCurrencyOptionLabel(code)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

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
            <p
              className={`mt-1 text-[16px] font-semibold tabular-nums ${
                summary.paidTotal > 0 ? "text-emerald-700" : "text-neutral-950"
              }`}
            >
              {formatMoney(summary.paidTotal, currency)}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-neutral-400">
              <span>{t("crm.projects.remainingAmount")}</span>
            </p>
            <p className="mt-1 text-[16px] font-semibold tabular-nums text-neutral-900">
              {summary.hasContractAmount ? formatMoney(summary.remainingAmount, currency) : "—"}
            </p>
          </div>
        </div>

        {summary.hasContractAmount && summary.paidPct !== null ? (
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
        ) : (
          <div className="mt-3 space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-200/80" />
            <p className="text-[11.5px] text-neutral-500">
              <span>{t("crm.projects.paymentsNoContractHint")}</span>
            </p>
          </div>
        )}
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
              const isEditing = editingId === payment.id;

              if (isEditing) {
                const isEditPaidDateFuture = isPaid && isFutureIsoDate(editDate, todayIso);
                return (
                  <form
                    key={payment.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveEdit(e, payment);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        cancelEdit();
                      }
                    }}
                    className="space-y-2 rounded-xl border border-neutral-300 bg-[#ffffff] p-3 shadow-xs"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px_140px]">
                      <input
                        autoFocus
                        value={editTitle}
                        maxLength={160}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder={t("crm.projects.paymentTitlePlaceholder")}
                        className="h-8 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] text-neutral-900 outline-none focus:border-neutral-400"
                      />
                      <input
                        value={editAmount}
                        inputMode="decimal"
                        onChange={(e) => setEditAmount(e.target.value)}
                        placeholder={t("crm.projects.paymentAmountPlaceholder")}
                        className="h-8 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] tabular-nums text-neutral-900 outline-none focus:border-neutral-400"
                      />
                      <input
                        type="date"
                        value={editDate}
                        max={isPaid ? todayIso : undefined}
                        onChange={(e) => setEditDate(e.target.value)}
                        aria-label={
                          isPaid
                            ? t("crm.projects.paymentPaidAtPrefix")
                            : t("crm.projects.paymentDueDatePrefix")
                        }
                        className="h-8 rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[12px] tabular-nums text-neutral-900 outline-none focus:border-neutral-400"
                      />
                    </div>
                    {isEditPaidDateFuture ? (
                      <p className="text-[11.5px] text-[#cf0234]">
                        <span>{t("crm.projects.paidFutureDateError")}</span>
                      </p>
                    ) : null}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        value={editNote}
                        maxLength={500}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder={t("crm.projects.paymentNotePlaceholder")}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
                      />
                      <div className="flex shrink-0 items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={cancelEdit}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12px] font-medium text-neutral-600 transition-colors hover:bg-neutral-50"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t("common.cancel")}</span>
                        </button>
                        <button
                          type="submit"
                          disabled={busyId === payment.id || !editTitle.trim() || isEditPaidDateFuture}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-neutral-900 px-3 text-[12px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800 disabled:opacity-50"
                        >
                          {busyId === payment.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{t("common.save")}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={payment.id}
                  className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
                    isOverdue
                      ? "border-rose-200 bg-rose-50/40"
                      : "border-neutral-200/80 bg-[#ffffff]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-medium text-neutral-950">
                      {payment.title}
                    </p>
                    {payment.dueDate || (isPaid && payment.paidAt) || isOverdue ? (
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-neutral-500">
                        {payment.dueDate ? (
                          <span
                            className={`tabular-nums ${
                              isOverdue ? "font-medium text-[#cf0234]" : ""
                            }`}
                          >
                            {t("crm.projects.paymentDueDatePrefix")}{" "}
                            {formatPaymentIsoDate(payment.dueDate, locale)}
                          </span>
                        ) : null}
                        {isPaid && payment.paidAt ? (
                          <span className="tabular-nums text-emerald-700">
                            {t("crm.projects.paymentPaidAtPrefix")}{" "}
                            {formatPaymentIsoDate(payment.paidAt, locale)}
                          </span>
                        ) : null}
                        {isOverdue ? (
                          <span className="inline-flex rounded-full bg-rose-100/90 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#cf0234]">
                            {t("crm.projects.paymentOverdueBadge")}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {payment.note ? (
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs text-neutral-500">
                        {payment.note}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="mr-0.5 text-[13.5px] font-semibold tabular-nums text-neutral-950">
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
                      aria-label={t("crm.projects.paymentEditAria")}
                      title={t("crm.projects.paymentEditAria")}
                      disabled={busyId === payment.id}
                      onClick={() => startEdit(payment)}
                      className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-50"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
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
        onSubmit={(e) => {
          e.preventDefault();
          void handleAddPayment(e);
        }}
        className="mt-4 space-y-2.5 rounded-2xl border border-neutral-200 bg-neutral-50/50 p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-[12px] font-semibold text-neutral-700">
              {t("crm.projects.addPaymentTitle")}
            </span>
            <div
              role="group"
              className="inline-flex items-center rounded-lg bg-neutral-200/70 p-0.5 text-[11px]"
            >
              <button
                type="button"
                aria-pressed={createStatus === "planned"}
                onClick={() => handleSelectCreateStatus("planned")}
                className={`cursor-pointer rounded-md px-2.5 py-0.5 font-medium transition-colors ${
                  createStatus === "planned"
                    ? "bg-[#ffffff] text-neutral-950 shadow-xs"
                    : "text-neutral-600 hover:text-neutral-900"
                }`}
              >
                <span>{t("crm.projects.paymentModePlanned")}</span>
              </button>
              <button
                type="button"
                aria-pressed={createStatus === "paid"}
                disabled={isAddDateFuture}
                title={isAddDateFuture ? t("crm.projects.paidFutureDateHint") : undefined}
                onClick={() => handleSelectCreateStatus("paid")}
                className={`cursor-pointer rounded-md px-2.5 py-0.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  createStatus === "paid"
                    ? "bg-[#ffffff] text-emerald-700 shadow-xs"
                    : "text-neutral-600 hover:text-neutral-900"
                }`}
              >
                <span>{t("crm.projects.paymentModePaid")}</span>
              </button>
            </div>
          </div>

          {contractAmount > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyQuickAmount("30")}
                className="cursor-pointer rounded-full border border-neutral-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-neutral-700 transition-colors hover:border-neutral-300"
              >
                30%
              </button>
              <button
                type="button"
                onClick={() => applyQuickAmount("50")}
                className="cursor-pointer rounded-full border border-neutral-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-neutral-700 transition-colors hover:border-neutral-300"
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
          ) : null}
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
            value={dateDraft}
            max={createStatus === "paid" ? todayIso : undefined}
            onChange={(e) => handleAddDateChange(e.target.value)}
            aria-label={
              createStatus === "paid"
                ? t("crm.projects.paymentPaidAtPrefix")
                : t("crm.projects.paymentDueDatePrefix")
            }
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

        {isAddDateFuture ? (
          <p className="text-[11.5px] text-neutral-500">
            <span>{t("crm.projects.paidFutureDateHint")}</span>
          </p>
        ) : null}

        <input
          value={noteDraft}
          maxLength={500}
          onChange={(e) => setNoteDraft(e.target.value)}
          placeholder={t("crm.projects.paymentNotePlaceholder")}
          className="h-9 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
        />
      </form>
    </div>
  );
}
