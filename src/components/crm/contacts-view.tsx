"use client";

import {
  ArrowUpRight,
  Building2,
  GitMerge,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { ContactMergeModal } from "@/components/crm/contact-merge-modal";
import { crmFetch, formatMoney, formatTaskDueShort, taskTypeLabel } from "@/components/crm/crm-api";
import { CustomFieldsEditor } from "@/components/crm/custom-fields-editor";
import type {
  CrmDuplicateGroup,
  CrmFieldDefinition,
  CrmTask,
} from "@/lib/crm/phase3-types";
import { applyCurrencyAmountDelta, formatMultiCurrencyAmounts } from "@/lib/crm/projects";
import type {
  CrmContact,
  CrmContactWithStats,
  CrmContactsPageResult,
  CrmDeal,
  CrmStageType,
} from "@/lib/crm/types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

type ContactsViewProps = {
  defaultCurrency?: string;
  contactFieldDefinitions?: CrmFieldDefinition[];
  telephonyEnabled?: boolean;
  onOpenDeal?: (dealId: string) => void;
};

export function ContactsView({
  defaultCurrency = "USD",
  contactFieldDefinitions = [],
  telephonyEnabled = false,
  onOpenDeal,
}: ContactsViewProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [contacts, setContacts] = useState<CrmContactWithStats[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const loading = loadedQuery !== debouncedQuery;

  const [duplicateGroups, setDuplicateGroups] = useState<CrmDuplicateGroup[]>([]);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [drawerContact, setDrawerContact] = useState<CrmContactWithStats | "new" | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 280);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<CrmContactsPageResult>(
      `/api/crm/contacts?q=${encodeURIComponent(debouncedQuery)}&limit=40&offset=0`,
      { signal: controller.signal },
    )
      .then((res) => {
        setContacts(res.contacts);
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setError("");
        setLoadedQuery(debouncedQuery);
      })
      .catch((err) => {
        if ((err as { name?: string }).name === "AbortError") return;
        setError(err instanceof Error ? err.message : t("crm.errors.loadContacts"));
        setLoadedQuery(debouncedQuery);
      });
    return () => controller.abort();
  }, [debouncedQuery, refreshNonce, t]);

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<{ groups: CrmDuplicateGroup[] }>("/api/crm/contacts/duplicates", {
      signal: controller.signal,
    })
      .then((res) => setDuplicateGroups(res.groups))
      .catch(() => {});
    return () => controller.abort();
  }, [refreshNonce]);

  const loadMore = useCallback(async () => {
    if (nextOffset === null || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const res = await crmFetch<CrmContactsPageResult>(
        `/api/crm/contacts?q=${encodeURIComponent(debouncedQuery)}&limit=40&offset=${nextOffset}`,
      );
      setContacts((prev) => [...prev, ...res.contacts]);
      setHasMore(res.hasMore);
      setNextOffset(res.nextOffset);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.errors.loadContacts"));
    } finally {
      setLoadingMore(false);
    }
  }, [debouncedQuery, loadingMore, nextOffset, t]);

  return (
    <div className="mt-5 font-sans">
      {duplicateGroups.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-[13px] text-amber-950">
          <div className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-amber-700" />
            <span>
              {t("crm.contacts.duplicatesFound", { count: duplicateGroups.length })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMergeModalOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-neutral-900 px-3 text-[12px] font-medium text-[#ffffff] hover:bg-[#b5022d]"
          >
            <span>{t("crm.contacts.duplicatesReview")}</span>
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative min-w-[260px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("crm.contacts.searchPlaceholder")}
            className="h-10 w-full rounded-xl border border-neutral-200 bg-[#ffffff] pl-9 pr-3 text-[13.5px] text-neutral-950 outline-none placeholder:text-neutral-400"
          />
        </label>

        <button
          type="button"
          onClick={() => setDrawerContact("new")}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-900 hover:bg-neutral-50"
        >
          <Plus className="h-4 w-4" />
          <span>{t("crm.contacts.newContact")}</span>
        </button>
      </div>

      {error ? <p className="mt-4 text-sm text-[#cf0234]">{error}</p> : null}

      {loading ? (
        <div className="mt-6 flex items-center gap-2 text-sm text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      ) : null}

      {!loading && contacts.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-neutral-200 bg-[#ffffff] px-6 py-16 text-center">
          <Users className="mx-auto h-5 w-5 text-neutral-400" />
          <p className="mt-3 text-sm text-neutral-500">
            <span>
              {debouncedQuery ? t("crm.contacts.emptySearch") : t("crm.contacts.empty")}
            </span>
          </p>
        </div>
      ) : null}

      {!loading && contacts.length > 0 ? (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-neutral-200/80 bg-[#ffffff]">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-neutral-100 text-[11px] uppercase tracking-wider text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colContact")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colPhone")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colEmail")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colCompany")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colAddress")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colDeals")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colTotal")}</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>{t("crm.contacts.colTags")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((contact) => {
                const hasAmount =
                  contact.totalAmount > 0 ||
                  Object.values(contact.totalByCurrency ?? {}).some((v) => v > 0);
                return (
                <tr
                  key={contact.id}
                  onClick={() => setDrawerContact(contact)}
                  className="cursor-pointer border-t border-neutral-100 transition-colors hover:bg-neutral-50/90"
                >
                  <td className="px-4 py-3 font-medium text-neutral-950">
                    <span className="inline-flex items-center gap-1.5">
                      <span>{contact.name || t("crm.deals.noName")}</span>
                      {contact.isLockedByPlan ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#cf0234]">
                          <Lock className="h-2.5 w-2.5" />
                          <span>{t("crm.contacts.lockedShort")}</span>
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-[13px] text-neutral-600">
                    {contact.isLockedByPlan ? (
                      <span className="select-none blur-[3px]" aria-hidden="true">+7 (999) 555-35-35</span>
                    ) : (
                      <span>{contact.phone || "—"}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[13px] text-neutral-600">
                    {contact.isLockedByPlan ? (
                      <Link
                        href="/dashboard/billing?tab=sites"
                        onClick={(event) => event.stopPropagation()}
                        className="text-[12px] font-semibold text-[#cf0234] hover:underline"
                      >
                        <span>{t("crm.deals.unlockContactsCta")}</span>
                      </Link>
                    ) : (
                      <span>{contact.email || "—"}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[13px] text-neutral-600">
                    <span>{contact.company || "—"}</span>
                  </td>
                  <td className="max-w-[220px] truncate px-4 py-3 text-[13px] text-neutral-600">
                    <span>{contact.isLockedByPlan ? "—" : contact.address || "—"}</span>
                  </td>
                  <td className="px-4 py-3 text-[13px] tabular-nums text-neutral-700">
                    <span>{contact.dealsCount}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums text-neutral-950">
                    <span>
                      {hasAmount
                        ? formatMultiCurrencyAmounts(
                            contact.totalByCurrency,
                            contact.totalAmount,
                            defaultCurrency,
                          )
                        : "—"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {contact.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-600"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {hasMore && nextOffset !== null ? (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-neutral-200 bg-[#ffffff] px-4 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50"
          >
            {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{loadingMore ? t("common.loading") : t("crm.deals.loadMore")}</span>
          </button>
        </div>
      ) : null}

      {mergeModalOpen ? (
        <ContactMergeModal
          groups={duplicateGroups}
          defaultCurrency={defaultCurrency}
          onClose={() => setMergeModalOpen(false)}
          onMerged={() => setRefreshNonce((n) => n + 1)}
        />
      ) : null}

      {drawerContact ? (
        <ContactDrawer
          key={drawerContact === "new" ? "new" : drawerContact.id}
          contact={drawerContact === "new" ? null : drawerContact}
          defaultCurrency={defaultCurrency}
          contactFieldDefinitions={contactFieldDefinitions}
          telephonyEnabled={telephonyEnabled}
          onClose={() => setDrawerContact(null)}
          onOpenDeal={(dealId) => {
            setDrawerContact(null);
            onOpenDeal?.(dealId);
          }}
          onSaved={(saved, isNew) => {
            if (isNew) {
              setContacts((prev) => [
                { ...saved, dealsCount: 0, totalAmount: 0, totalByCurrency: {} },
                ...prev,
              ]);
            } else {
              setContacts((prev) =>
                prev.map((c) => (c.id === saved.id ? { ...c, ...saved } : c)),
              );
            }
            setDrawerContact(null);
          }}
          onDeleted={(deletedId) => {
            setContacts((prev) => prev.filter((c) => c.id !== deletedId));
            setDrawerContact(null);
          }}
        />
      ) : null}
    </div>
  );
}

type ContactDetailDeal = CrmDeal & {
  stageName?: string | null;
  stageColor?: string | null;
  stageType?: CrmStageType;
};

function ContactDrawer({
  contact,
  defaultCurrency = "USD",
  contactFieldDefinitions,
  telephonyEnabled = false,
  onClose,
  onOpenDeal,
  onSaved,
  onDeleted,
}: {
  contact: CrmContactWithStats | null;
  defaultCurrency?: string;
  contactFieldDefinitions: CrmFieldDefinition[];
  telephonyEnabled?: boolean;
  onClose: () => void;
  onOpenDeal: (dealId: string) => void;
  onSaved: (contact: CrmContact, isNew: boolean) => void;
  onDeleted: (contactId: string) => void;
}) {
  const { locale, t } = useI18n();
  const [name, setName] = useState(contact?.name ?? "");
  const [phone, setPhone] = useState(contact?.phone ?? "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [company, setCompany] = useState(contact?.company ?? "");
  const [address, setAddress] = useState(contact?.address ?? "");
  const [telegramHandle, setTelegramHandle] = useState(contact?.telegramHandle ?? "");
  const [tagsRaw, setTagsRaw] = useState((contact?.tags ?? []).join(", "));
  const [customFields, setCustomFields] = useState<Record<string, unknown>>(
    contact?.customFields ?? {},
  );
  const [deals, setDeals] = useState<ContactDetailDeal[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [ltvWon, setLtvWon] = useState(0);
  const [ltvTotal, setLtvTotal] = useState(0);
  const [ltvWonByCurrency, setLtvWonByCurrency] = useState<Record<string, number>>({});
  const [ltvTotalByCurrency, setLtvTotalByCurrency] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [calling, setCalling] = useState(false);
  const [callNote, setCallNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!contact) return;
    const controller = new AbortController();
    void crmFetch<{
      contact: CrmContact;
      deals: ContactDetailDeal[];
      tasks?: CrmTask[];
      ltvWon?: number;
      ltvTotal?: number;
      ltvWonByCurrency?: Record<string, number>;
      ltvTotalByCurrency?: Record<string, number>;
    }>(`/api/crm/contacts/${contact.id}`, { signal: controller.signal })
      .then((res) => {
        setDeals(res.deals);
        setTasks(res.tasks ?? []);
        setLtvWon(res.ltvWon ?? 0);
        setLtvTotal(res.ltvTotal ?? 0);
        if (res.ltvWonByCurrency) {
          setLtvWonByCurrency(res.ltvWonByCurrency);
        } else {
          let fallbackWon: Record<string, number> = {};
          for (const d of res.deals) {
            if (d.stageType === "won") {
              fallbackWon = applyCurrencyAmountDelta(fallbackWon, d.currency || defaultCurrency, d.amount);
            }
          }
          setLtvWonByCurrency(fallbackWon);
        }
        if (res.ltvTotalByCurrency) {
          setLtvTotalByCurrency(res.ltvTotalByCurrency);
        } else {
          let fallbackTotal: Record<string, number> = {};
          for (const d of res.deals) {
            fallbackTotal = applyCurrencyAmountDelta(fallbackTotal, d.currency || defaultCurrency, d.amount);
          }
          setLtvTotalByCurrency(fallbackTotal);
        }
        setAddress(res.contact.address ?? "");
        setCustomFields(res.contact.customFields ?? {});
      })
      .catch(() => {});
    return () => controller.abort();
  }, [contact, defaultCurrency]);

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
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        company: company.trim() || null,
        address: address.trim() || null,
        telegramHandle: telegramHandle.trim() || null,
        tags: tagsRaw
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        customFields,
      };

      if (contact) {
        const res = await crmFetch<{ contact: CrmContact }>(`/api/crm/contacts/${contact.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        onSaved(res.contact, false);
      } else {
        const res = await crmFetch<{ contact: CrmContact }>("/api/crm/contacts", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        onSaved(res.contact, true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.contacts.errSave"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!contact) return;
    await crmFetch(`/api/crm/contacts/${contact.id}`, { method: "DELETE" });
    onDeleted(contact.id);
  }

  return (
    <div className="fixed inset-0 z-[85] flex justify-end font-sans">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="studio-ink relative flex h-full w-full max-w-[520px] flex-col overflow-y-auto bg-[#ffffff] p-6 text-neutral-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-100 pb-4">
          <h2 className="text-[18px] font-semibold text-neutral-950">
            <span>{contact ? contact.name || t("crm.drawer.sectionContact") : t("crm.contacts.newContact")}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {contact ? (
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-neutral-200/80 bg-neutral-50/60 p-3.5">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-neutral-400">
                <span>{t("crm.contacts.ltvWon")}</span>
              </p>
              <p className="mt-0.5 text-[17px] font-semibold tabular-nums text-emerald-700">
                {formatMultiCurrencyAmounts(ltvWonByCurrency, ltvWon, defaultCurrency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-neutral-400">
                <span>{t("crm.contacts.ltvTotal")}</span>
              </p>
              <p className="mt-0.5 text-[17px] font-semibold tabular-nums text-neutral-950">
                {formatMultiCurrencyAmounts(ltvTotalByCurrency, ltvTotal, defaultCurrency)}
              </p>
            </div>
          </div>
        ) : null}

        {contact?.isLockedByPlan ? (
          <div className="mt-5 space-y-3 rounded-2xl border border-rose-200/90 bg-rose-50/50 p-4">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#cf0234]">
              <Lock className="h-3 w-3" />
              <span>{t("crm.deals.lockedLimitBadge")}</span>
            </span>
            <p className="select-none text-xs text-neutral-500 blur-[3px]" aria-hidden="true">
              +7 (999) 555-35-35 · client@example.com
            </p>
            <p className="text-xs leading-5 text-neutral-600">
              <span>{t("crm.contacts.lockedBannerHint")}</span>
            </p>
            <Link
              href="/dashboard/billing?tab=sites"
              className="inline-flex h-9 items-center justify-center rounded-xl bg-strike px-4 text-xs font-semibold text-[#ffffff] transition hover:bg-[#b5022d]"
            >
              <span>{t("crm.deals.unlockContactsCta")}</span>
            </Link>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">{t("crm.contacts.colContact")}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("crm.drawer.fieldName")}
              className="mt-1 h-9 w-full rounded-xl border border-neutral-200 px-3 text-[13.5px] outline-none"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">{t("crm.contacts.colPhone")}</label>
            <div className="mt-1 flex items-center gap-2">
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-neutral-200 px-3">
                <Phone className="h-3.5 w-3.5 text-neutral-400" />
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+421..."
                  className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
                />
              </div>
              {phone.trim() ? (
                telephonyEnabled ? (
                  <button
                    type="button"
                    disabled={calling}
                    onClick={() => {
                      setCallNote("");
                      setCalling(true);
                      void crmFetch("/api/crm/telephony/call", {
                        method: "POST",
                        body: JSON.stringify({
                          phone: phone.trim(),
                          contactId: contact?.id ?? null,
                        }),
                      })
                        .then(() => setCallNote(t("crm.contacts.contactCallSent")))
                        .catch((err) =>
                          setCallNote(err instanceof Error ? err.message : t("crm.contacts.contactCallErr")),
                        )
                        .finally(() => setCalling(false));
                    }}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-strike px-3 text-[12.5px] font-medium text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-50"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>{calling ? t("crm.drawer.dialing") : t("crm.drawer.call")}</span>
                  </button>
                ) : (
                  <a
                    href={`tel:${phone.trim().replace(/\s+/g, "")}`}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12.5px] font-medium text-neutral-800 hover:bg-neutral-50"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>{t("crm.drawer.call")}</span>
                  </a>
                )
              ) : null}
            </div>
            {callNote ? (
              <p className="mt-1 text-[11.5px] text-neutral-600">
                <span>{callNote}</span>
              </p>
            ) : null}
          </div>
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">{t("crm.contacts.colEmail")}</label>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-neutral-200 px-3">
              <Mail className="h-3.5 w-3.5 text-neutral-400" />
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">{t("crm.contacts.colCompany")}</label>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-neutral-200 px-3">
              <Building2 className="h-3.5 w-3.5 text-neutral-400" />
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder={t("crm.contacts.colCompany")}
                className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">{t("crm.contacts.colAddress")}</label>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-neutral-200 px-3">
              <MapPin className="h-3.5 w-3.5 text-neutral-400" />
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={t("crm.contacts.colAddress")}
                className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">Telegram</label>
            <input
              value={telegramHandle}
              onChange={(e) => setTelegramHandle(e.target.value)}
              placeholder="@username"
              className="mt-1 h-9 w-full rounded-xl border border-neutral-200 px-3 text-[13.5px] outline-none"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-neutral-600">
              {t("crm.contacts.tagsCommaLabel")}
            </label>
            <input
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder={t("crm.contacts.tagsPlaceholder")}
              className="mt-1 h-9 w-full rounded-xl border border-neutral-200 px-3 text-[13.5px] outline-none"
            />
          </div>

          <CustomFieldsEditor
            definitions={contactFieldDefinitions}
            values={customFields}
            onSavePatch={async (patch) => {
              const next = { ...customFields, ...patch };
              setCustomFields(next);
              if (contact) {
                const res = await crmFetch<{ contact: CrmContact }>(
                  `/api/crm/contacts/${contact.id}`,
                  {
                    method: "PATCH",
                    body: JSON.stringify({ customFields: patch }),
                  },
                );
                onSaved(res.contact, false);
              }
            }}
          />

          {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}

          <div className="flex items-center justify-between pt-2">
            {contact ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    className="rounded-lg bg-strike px-3 py-1.5 text-[12px] font-medium text-[#ffffff] hover:bg-[#b5022d]"
                  >
                    {t("common.delete")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-[12px] text-neutral-500"
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 text-[12.5px] text-neutral-400 hover:text-[#cf0234]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t("common.delete")}</span>
                </button>
              )
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-strike px-4 text-[13px] font-medium text-[#ffffff] hover:bg-[#b5022d] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{t("common.save")}</span>
            </button>
          </div>
        </form>
        )}

        {contact && deals.length > 0 ? (
          <div className="mt-7 border-t border-neutral-100 pt-5">
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-neutral-400">
              <span>{t("crm.contacts.contactDealsTitle", { count: deals.length })}</span>
            </h3>
            <div className="mt-2.5 space-y-2">
              {deals.map((deal) => (
                <button
                  key={deal.id}
                  type="button"
                  onClick={() => onOpenDeal(deal.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-neutral-200/80 bg-neutral-50/50 px-3 py-2 text-left text-[13px] transition-colors hover:border-neutral-300 hover:bg-[#ffffff]"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-neutral-900">{deal.title}</p>
                    {deal.stageName ? (
                      <p className="text-[11px] text-neutral-500">
                        {localizeDefaultCrmLabel(deal.stageName, locale)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-semibold tabular-nums text-neutral-800">
                    <span>{deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-neutral-400" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {contact && tasks.length > 0 ? (
          <div className="mt-6 border-t border-neutral-100 pt-5">
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-neutral-400">
              <span>{t("crm.contacts.contactTasksTitle", { count: tasks.length })}</span>
            </h3>
            <div className="mt-2.5 space-y-1.5">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200/80 bg-[#ffffff] px-3 py-2 text-[12.5px]"
                >
                  <span className="truncate font-medium text-neutral-900">
                    {taskTypeLabel(task.type, locale)}: {task.title}
                  </span>
                  <span className="shrink-0 text-[11.5px] tabular-nums text-neutral-500">
                    {formatTaskDueShort(task.dueAt, null, locale)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
