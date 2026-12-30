"use client";

import { GitMerge, Loader2, Users, X } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import type { CrmDuplicateGroup, CrmMergeContactsResult } from "@/lib/crm/phase3-types";
import { formatMultiCurrencyAmounts } from "@/lib/crm/projects";
import { useI18n } from "@/lib/i18n/locale-provider";

type ContactMergeModalProps = {
  groups: CrmDuplicateGroup[];
  defaultCurrency?: string;
  onClose: () => void;
  onMerged: () => void;
};

export function ContactMergeModal({
  groups: initialGroups,
  defaultCurrency = "USD",
  onClose,
  onMerged,
}: ContactMergeModalProps) {
  const { t } = useI18n();
  const reasonLabel = (reason: CrmDuplicateGroup["reason"]): string => {
    switch (reason) {
      case "phone":
        return t("crm.contacts.mergeReasonPhone");
      case "email":
        return t("crm.contacts.mergeReasonEmail");
      case "telegram":
        return t("crm.contacts.mergeReasonTelegram");
      case "instagram":
        return t("crm.contacts.mergeReasonInstagram");
    }
  };
  const [groups, setGroups] = useState<CrmDuplicateGroup[]>(initialGroups);
  const [primaryByGroup, setPrimaryByGroup] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initialGroups.map((g) => [g.key, g.contacts[0]?.id ?? ""]),
    ),
  );
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [lastInfo, setLastInfo] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleMerge(group: CrmDuplicateGroup) {
    if (mergingKey) return;
    const primaryContactId = primaryByGroup[group.key] ?? group.contacts[0]?.id;
    if (!primaryContactId) return;
    const duplicateContactIds = group.contacts
      .map((c) => c.id)
      .filter((id) => id !== primaryContactId);

    setMergingKey(group.key);
    setError("");
    setLastInfo("");
    try {
      const res = await crmFetch<CrmMergeContactsResult>("/api/crm/contacts/merge", {
        method: "POST",
        body: JSON.stringify({ primaryContactId, duplicateContactIds }),
      });
      setGroups((prev) => prev.filter((g) => g.key !== group.key));
      setLastInfo(
        t("crm.contacts.mergeDone", { deals: res.movedDeals, tasks: res.movedTasks }),
      );
      onMerged();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.contacts.errMerge"));
    } finally {
      setMergingKey(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 font-sans">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative flex max-h-[88vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-[#ffffff] text-neutral-950 shadow-2xl">
        <header className="flex items-center justify-between border-b border-neutral-200/80 px-6 py-4">
          <div>
            <h2 className="text-[18px] font-semibold text-neutral-950">
              <span>{t("crm.contacts.mergeTitle")}</span>
            </h2>
            <p className="mt-0.5 text-[12.5px] text-neutral-500">
              <span>{t("crm.contacts.mergeDescription")}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {lastInfo ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-[12.5px] text-emerald-800">
              {lastInfo}
            </div>
          ) : null}
          {error ? <p className="text-[12.5px] text-[#cf0234]">{error}</p> : null}

          {groups.length === 0 ? (
            <div className="py-12 text-center text-[13.5px] text-neutral-500">
              <Users className="mx-auto h-6 w-6 text-neutral-400" />
              <p className="mt-2">{t("crm.contacts.noDuplicates")}</p>
            </div>
          ) : null}

          {groups.map((group) => {
            const selectedId = primaryByGroup[group.key] ?? group.contacts[0]?.id ?? "";
            const busy = mergingKey === group.key;

            return (
              <section
                key={group.key}
                className="rounded-2xl border border-neutral-200/80 bg-neutral-50/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <span className="rounded-full bg-neutral-200/70 px-2.5 py-0.5 font-medium text-neutral-800">
                      {reasonLabel(group.reason)}
                    </span>
                    <span className="font-mono text-neutral-600">{group.matchValue}</span>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleMerge(group)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-strike px-3 text-[12px] font-medium text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-60"
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <GitMerge className="h-3.5 w-3.5" />
                    )}
                    <span>{t("crm.contacts.mergeButton")}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {group.contacts.map((contact) => {
                    const isPrimary = selectedId === contact.id;
                    const hasAmount =
                      contact.totalAmount > 0 ||
                      Object.values(contact.totalByCurrency ?? {}).some((v) => v > 0);
                    return (
                      <label
                        key={contact.id}
                        className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                          isPrimary
                            ? "border-neutral-900 bg-[#ffffff]"
                            : "border-neutral-200/80 bg-[#ffffff]/60 hover:bg-[#ffffff]"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <input
                            type="radio"
                            name={`primary-${group.key}`}
                            checked={isPrimary}
                            onChange={() =>
                              setPrimaryByGroup((prev) => ({
                                ...prev,
                                [group.key]: contact.id,
                              }))
                            }
                            className="h-4 w-4 accent-[#cf0234]"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-[13.5px] font-medium text-neutral-950">
                              <span>{contact.name || t("crm.deals.noName")}</span>
                              {isPrimary ? (
                                <span className="ml-2 rounded-md bg-neutral-900 px-1.5 py-0.5 text-[10px] text-[#ffffff]">
                                  {t("crm.contacts.mergePrimaryBadge")}
                                </span>
                              ) : null}
                            </p>
                            <p className="truncate text-[12px] text-neutral-500">
                              {[contact.phone, contact.email, contact.company]
                                .filter(Boolean)
                                .join(" · ") || t("crm.contacts.mergeNoDetails")}
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right text-[12px] text-neutral-600">
                          <p>{t("crm.contacts.mergeDealsCount", { count: contact.dealsCount })}</p>
                          {hasAmount ? (
                            <p className="font-semibold tabular-nums text-neutral-900">
                              {formatMultiCurrencyAmounts(
                                contact.totalByCurrency,
                                contact.totalAmount,
                                defaultCurrency,
                              )}
                            </p>
                          ) : null}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        <footer className="flex justify-end border-t border-neutral-200/80 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-[#ffffff]"
          >
            <span>{t("common.close")}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
