"use client";

import { Loader2, Search, X } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import {
  formatCurrencyOptionLabel,
  getCurrencySelectCodes,
} from "@/lib/crm/normalize";
import {
  type CrmContactWithStats,
  type CrmDeal,
  type CrmPipeline,
} from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type NewDealModalProps = {
  pipelines: CrmPipeline[];
  initialPipelineId: string;
  initialStageId?: string | null;
  defaultCurrency?: string;
  mode?: "sales" | "projects";
  onClose: () => void;
  onCreated: (deal: CrmDeal) => void;
};

export function NewDealModal({
  pipelines,
  initialPipelineId,
  initialStageId,
  defaultCurrency = "USD",
  mode = "sales",
  onClose,
  onCreated,
}: NewDealModalProps) {
  const { locale, t } = useI18n();
  const [pipelineId, setPipelineId] = useState(initialPipelineId);
  const activePipeline =
    pipelines.find((p) => p.id === pipelineId) ?? pipelines[0] ?? null;
  const isProject = mode === "projects" || activePipeline?.kind === "projects";

  const defaultStageId =
    (initialStageId && activePipeline?.stages.some((s) => s.id === initialStageId)
      ? initialStageId
      : activePipeline?.stages.find((s) => s.stageType === "active")?.id) ??
    activePipeline?.stages[0]?.id ??
    "";

  const [stageId, setStageId] = useState(defaultStageId);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency || "USD");
  const currencyCodes = getCurrencySelectCodes(currency);
  const [notes, setNotes] = useState("");
  const [projectDueDate, setProjectDueDate] = useState("");

  const [contactMode, setContactMode] = useState<"new" | "existing">("new");
  const [contactSearch, setContactSearch] = useState("");
  const [contactOptions, setContactOptions] = useState<CrmContactWithStats[]>([]);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactCompany, setContactCompany] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (contactMode !== "existing") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void crmFetch<{ contacts: CrmContactWithStats[] }>(
        `/api/crm/contacts?q=${encodeURIComponent(contactSearch.trim())}&limit=20`,
        { signal: controller.signal },
      )
        .then((res) => setContactOptions(res.contacts))
        .catch(() => {});
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [contactMode, contactSearch]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError("");

    const parsedAmount = amount.trim()
      ? Number(amount.replace(/\s+/g, "").replace(",", "."))
      : 0;

    if (contactMode === "existing" && !selectedContactId) {
      setError(t("crm.newDealModal.errSelectContact"));
      return;
    }

    if (
      contactMode === "new" &&
      !title.trim() &&
      !contactName.trim() &&
      !contactPhone.trim() &&
      !contactEmail.trim()
    ) {
      setError(t("crm.newDealModal.errRequired"));
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        pipelineId,
        stageId,
        title: title.trim() || undefined,
        amount: Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0,
        currency,
        source: "manual",
        notes: notes.trim() || undefined,
        ...(isProject && projectDueDate ? { projectDueDate } : {}),
      };

      if (contactMode === "existing") {
        payload.contactId = selectedContactId;
      } else if (contactName.trim() || contactPhone.trim() || contactEmail.trim() || contactCompany.trim()) {
        payload.contact = {
          name: contactName.trim(),
          phone: contactPhone.trim(),
          email: contactEmail.trim(),
          company: contactCompany.trim(),
        };
      }

      const res = await crmFetch<{ deal: CrmDeal }>("/api/crm/deals", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onCreated(res.deal);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.newDealModal.errCreate"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative w-full max-w-[540px] rounded-2xl border border-neutral-200 bg-[#ffffff] p-6 text-neutral-950 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-semibold tracking-tight text-neutral-950">
            <span>{isProject ? t("crm.projects.newProject") : t("crm.newDealModal.title")}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">
              <span>{t("crm.newDealModal.titleLabel")}</span>
            </label>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("crm.newDealModal.titlePlaceholder")}
              className="mt-1 h-10 w-full rounded-xl border border-neutral-200 px-3 text-[14px] text-neutral-950 outline-none"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.filters.pipelineLabel")}</span>
              </label>
              <select
                value={pipelineId}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setPipelineId(nextId);
                  const nextPipe = pipelines.find((p) => p.id === nextId);
                  const nextStage =
                    nextPipe?.stages.find((s) => s.stageType === "active") ?? nextPipe?.stages[0];
                  setStageId(nextStage?.id ?? "");
                }}
                className="mt-1 h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13.5px] text-neutral-950 outline-none"
              >
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {localizeDefaultCrmLabel(p.name, locale)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.newDealModal.stageLabel")}</span>
              </label>
              <select
                value={stageId}
                onChange={(event) => setStageId(event.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13.5px] text-neutral-950 outline-none"
              >
                {(activePipeline?.stages ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {localizeDefaultCrmLabel(s.name, locale)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className={`grid gap-3 ${isProject ? "grid-cols-1 sm:grid-cols-[1fr_100px_150px]" : "grid-cols-[1fr_110px]"}`}>
            <div>
              <label className="block text-[12px] font-medium text-neutral-600">
                <span>{isProject ? t("crm.projects.contractAmount") : t("crm.newDealModal.amountLabel")}</span>
              </label>
              <input
                value={amount}
                inputMode="decimal"
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0"
                className="mt-1 h-10 w-full rounded-xl border border-neutral-200 px-3 text-[14px] tabular-nums text-neutral-950 outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-neutral-600">
                <span>{t("crm.newDealModal.currencyLabel")}</span>
              </label>
              <select
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13.5px] text-neutral-950 outline-none"
              >
                {currencyCodes.map((code) => (
                  <option key={code} value={code}>
                    {formatCurrencyOptionLabel(code)}
                  </option>
                ))}
              </select>
            </div>
            {isProject ? (
              <div>
                <label className="block text-[12px] font-medium text-neutral-600">
                  <span>{t("crm.projects.dueDateLabel")}</span>
                </label>
                <input
                  type="date"
                  value={projectDueDate}
                  onChange={(event) => setProjectDueDate(event.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] tabular-nums text-neutral-950 outline-none"
                />
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-neutral-200/80 bg-neutral-50/60 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-neutral-700">{t("crm.newDealModal.contactSection")}</span>
              <div className="inline-flex rounded-lg bg-neutral-200/70 p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setContactMode("new")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium ${
                    contactMode === "new" ? "bg-[#ffffff] text-neutral-950 shadow-xs" : "text-neutral-600"
                  }`}
                >
                  <span>{t("crm.newDealModal.contactModeNew")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setContactMode("existing")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium ${
                    contactMode === "existing" ? "bg-[#ffffff] text-neutral-950 shadow-xs" : "text-neutral-600"
                  }`}
                >
                  <span>{t("crm.newDealModal.contactModeExisting")}</span>
                </button>
              </div>
            </div>

            {contactMode === "new" ? (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder={t("crm.newDealModal.contactNameLabel")}
                  className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] outline-none"
                />
                <input
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder={t("crm.newDealModal.contactPhoneLabel")}
                  className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] outline-none"
                />
                <input
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder={t("crm.newDealModal.contactEmailLabel")}
                  className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] outline-none"
                />
                <input
                  value={contactCompany}
                  onChange={(e) => setContactCompany(e.target.value)}
                  placeholder={t("crm.newDealModal.companyLabel")}
                  className="h-9 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] outline-none"
                />
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                <label className="relative block">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                  <input
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder={t("crm.newDealModal.searchContactPlaceholder")}
                    className="h-9 w-full rounded-lg border border-neutral-200 bg-[#ffffff] pl-8 pr-2.5 text-[13px] outline-none"
                  />
                </label>
                <select
                  value={selectedContactId}
                  onChange={(e) => setSelectedContactId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[13px] outline-none"
                >
                  <option value="">{t("crm.newDealModal.selectContactPlaceholder")}</option>
                  {contactOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {[c.name, c.phone || c.email, c.company].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-medium text-neutral-600">
              <span>{t("crm.newDealModal.notesLabel")}</span>
            </label>
            <textarea
              value={notes}
              rows={2}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={t("crm.newDealModal.notesPlaceholder")}
              className="mt-1 w-full resize-none rounded-xl border border-neutral-200 px-3 py-2 text-[13px] text-neutral-950 outline-none"
            />
          </div>

          {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 cursor-pointer rounded-xl border border-neutral-200 bg-[#ffffff] px-4 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50"
            >
              <span>{t("common.cancel")}</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-strike px-4 text-[13px] font-medium text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>
                {saving
                  ? t("crm.newDealModal.submitting")
                  : isProject
                    ? t("crm.projects.newProjectSubmit")
                    : t("crm.newDealModal.submit")}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
