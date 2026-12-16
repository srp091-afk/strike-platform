"use client";

import { Building2, Loader2, Mail, Phone, Plus, Search, Trash2, Users, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { crmFetch, formatMoney } from "@/components/crm/crm-api";
import type { CrmContact, CrmContactWithStats, CrmContactsPageResult, CrmDeal } from "@/lib/crm/types";

export function ContactsView() {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [contacts, setContacts] = useState<CrmContactWithStats[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const loading = loadedQuery !== debouncedQuery;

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
        setError(err instanceof Error ? err.message : "Не удалось загрузить контакты.");
        setLoadedQuery(debouncedQuery);
      });
    return () => controller.abort();
  }, [debouncedQuery]);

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
      setError(err instanceof Error ? err.message : "Не удалось загрузить контакты.");
    } finally {
      setLoadingMore(false);
    }
  }, [debouncedQuery, loadingMore, nextOffset]);

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative min-w-[260px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по имени, телефону, email или компании…"
            className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-[13.5px] text-zinc-950 outline-none placeholder:text-zinc-400"
          />
        </label>

        <button
          type="button"
          onClick={() => setDrawerContact("new")}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-900 hover:bg-zinc-50"
        >
          <Plus className="h-4 w-4" />
          <span>Новый контакт</span>
        </button>
      </div>

      {error ? <p className="mt-4 text-sm text-[#cf0234]">{error}</p> : null}

      {loading ? (
        <div className="mt-6 flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Загружаем контакты…</span>
        </div>
      ) : null}

      {!loading && contacts.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-zinc-200 bg-white px-6 py-16 text-center">
          <Users className="mx-auto h-5 w-5 text-zinc-400" />
          <p className="mt-3 text-sm text-zinc-500">
            <span>
              {debouncedQuery
                ? "Контакты по запросу не найдены."
                : "Контактов пока нет. Они создаются автоматически при входящих заявках и сделках."}
            </span>
          </p>
        </div>
      ) : null}

      {!loading && contacts.length > 0 ? (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-zinc-200/80 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-zinc-100 text-[11px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-medium">
                  <span>Имя</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>Телефон</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>Email</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>Компания</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>Сделок</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>Сумма</span>
                </th>
                <th className="px-4 py-3 font-medium">
                  <span>Теги</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((contact) => (
                <tr
                  key={contact.id}
                  onClick={() => setDrawerContact(contact)}
                  className="cursor-pointer border-t border-zinc-100 transition-colors hover:bg-zinc-50/90"
                >
                  <td className="px-4 py-3 font-medium text-zinc-950">
                    <span>{contact.name || "Без имени"}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-[13px] text-zinc-600">
                    <span>{contact.phone || "—"}</span>
                  </td>
                  <td className="px-4 py-3 text-[13px] text-zinc-600">
                    <span>{contact.email || "—"}</span>
                  </td>
                  <td className="px-4 py-3 text-[13px] text-zinc-600">
                    <span>{contact.company || "—"}</span>
                  </td>
                  <td className="px-4 py-3 text-[13px] text-zinc-700">
                    <span>{contact.dealsCount}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-zinc-950">
                    <span>{contact.totalAmount > 0 ? formatMoney(contact.totalAmount) : "—"}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {contact.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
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
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50"
          >
            {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{loadingMore ? "Загружаем…" : "Загрузить ещё"}</span>
          </button>
        </div>
      ) : null}

      {drawerContact ? (
        <ContactDrawer
          key={drawerContact === "new" ? "new" : drawerContact.id}
          contact={drawerContact === "new" ? null : drawerContact}
          onClose={() => setDrawerContact(null)}
          onSaved={(saved, isNew) => {
            if (isNew) {
              setContacts((prev) => [{ ...saved, dealsCount: 0, totalAmount: 0 }, ...prev]);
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

function ContactDrawer({
  contact,
  onClose,
  onSaved,
  onDeleted,
}: {
  contact: CrmContactWithStats | null;
  onClose: () => void;
  onSaved: (contact: CrmContact, isNew: boolean) => void;
  onDeleted: (contactId: string) => void;
}) {
  const [name, setName] = useState(contact?.name ?? "");
  const [phone, setPhone] = useState(contact?.phone ?? "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [company, setCompany] = useState(contact?.company ?? "");
  const [telegramHandle, setTelegramHandle] = useState(contact?.telegramHandle ?? "");
  const [tagsRaw, setTagsRaw] = useState((contact?.tags ?? []).join(", "));
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!contact) return;
    const controller = new AbortController();
    void crmFetch<{ contact: CrmContact; deals: CrmDeal[] }>(
      `/api/crm/contacts/${contact.id}`,
      { signal: controller.signal },
    )
      .then((res) => setDeals(res.deals))
      .catch(() => {});
    return () => controller.abort();
  }, [contact]);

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
        telegramHandle: telegramHandle.trim() || null,
        tags: tagsRaw
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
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
      setError(err instanceof Error ? err.message : "Не удалось сохранить контакт.");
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
    <div className="fixed inset-0 z-[85] flex justify-end">
      <button
        type="button"
        aria-label="Закрыть"
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="studio-ink relative flex h-full w-full max-w-[480px] flex-col overflow-y-auto bg-white p-6 text-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
          <h2 className="text-[18px] font-semibold text-zinc-950">
            <span>{contact ? contact.name || "Контакт" : "Новый контакт"}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">Имя</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Имя клиента"
              className="mt-1 h-9 w-full rounded-xl border border-zinc-200 px-3 text-[13.5px] outline-none"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">Телефон</label>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-zinc-200 px-3">
              <Phone className="h-3.5 w-3.5 text-zinc-400" />
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+7..."
                className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">Email</label>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-zinc-200 px-3">
              <Mail className="h-3.5 w-3.5 text-zinc-400" />
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">Компания</label>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-zinc-200 px-3">
              <Building2 className="h-3.5 w-3.5 text-zinc-400" />
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="ООО / бренд"
                className="h-9 w-full border-0 bg-transparent text-[13.5px] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">Telegram</label>
            <input
              value={telegramHandle}
              onChange={(e) => setTelegramHandle(e.target.value)}
              placeholder="@username"
              className="mt-1 h-9 w-full rounded-xl border border-zinc-200 px-3 text-[13.5px] outline-none"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-600">
              Теги (через запятую)
            </label>
            <input
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="VIP, Москва"
              className="mt-1 h-9 w-full rounded-xl border border-zinc-200 px-3 text-[13.5px] outline-none"
            />
          </div>

          {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}

          <div className="flex items-center justify-between pt-2">
            {contact ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    className="rounded-lg bg-[#cf0234] px-3 py-1.5 text-[12px] font-medium text-white"
                  >
                    Удалить
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-[12px] text-zinc-500"
                  >
                    Отмена
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 text-[12.5px] text-zinc-400 hover:text-[#cf0234]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Удалить</span>
                </button>
              )
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>Сохранить</span>
            </button>
          </div>
        </form>

        {contact && deals.length > 0 ? (
          <div className="mt-7 border-t border-zinc-100 pt-5">
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <span>Сделки контакта ({deals.length})</span>
            </h3>
            <div className="mt-2.5 space-y-2">
              {deals.map((deal) => (
                <div
                  key={deal.id}
                  className="flex items-center justify-between rounded-xl border border-zinc-200/80 bg-zinc-50/50 px-3 py-2 text-[13px]"
                >
                  <span className="truncate font-medium text-zinc-900">{deal.title}</span>
                  <span className="shrink-0 font-semibold text-zinc-800">
                    {deal.amount > 0 ? formatMoney(deal.amount, deal.currency) : "—"}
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
