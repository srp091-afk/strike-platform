"use client";

import { Loader2, Plus, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import useSWR from "swr";
import * as XLSX from "xlsx";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  normalizeEmailTags,
  parseContactsCsvText,
  type EmailContactRecord,
  type EmailSuppressionRecord,
} from "@/lib/leads/email-marketing";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type ContactsResponse = {
  contacts: EmailContactRecord[];
  availableTags: string[];
  counts: { total: number; active: number; unsubscribed: number; bounced: number };
  migrationPending: boolean;
};

type SuppressionsResponse = {
  suppressions: EmailSuppressionRecord[];
};

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike";

export function EmailContactsTab({ onChanged }: { onChanged: () => void }) {
  const { dict } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [view, setView] = useState<"contacts" | "suppressions">("contacts");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "unsubscribed" | "bounced">("all");
  const [tagFilter, setTagFilter] = useState("");
  const [syncing, setSyncing] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addEmail, setAddEmail] = useState("");
  const [addFirstName, setAddFirstName] = useState("");
  const [addCompany, setAddCompany] = useState("");
  const [addTags, setAddTags] = useState("");
  const [savingAdd, setSavingAdd] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importRows, setImportRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapEmail, setMapEmail] = useState("");
  const [mapFirstName, setMapFirstName] = useState("");
  const [mapLastName, setMapLastName] = useState("");
  const [mapCompany, setMapCompany] = useState("");
  const [mapTags, setMapTags] = useState("");
  const [importExtraTags, setImportExtraTags] = useState("");
  const [importing, setImporting] = useState(false);

  const [suppressEmail, setSuppressEmail] = useState("");
  const [addingSuppress, setAddingSuppress] = useState(false);
  const [addingTagFor, setAddingTagFor] = useState<string | null>(null);
  const [newTagText, setNewTagText] = useState("");

  const query = new URLSearchParams({
    status: statusFilter,
    ...(tagFilter ? { tag: tagFilter } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  }).toString();

  const { data: contactsData, mutate: mutateContacts } = useSWR<ContactsResponse>(
    `/api/leads/email/contacts?${query}`,
    jsonFetcher,
    { revalidateOnFocus: false, keepPreviousData: true },
  );
  const { data: suppressData, mutate: mutateSuppress } = useSWR<SuppressionsResponse>(
    "/api/leads/email/suppressions",
    jsonFetcher,
    { revalidateOnFocus: false },
  );

  const contacts = contactsData?.contacts ?? [];
  const availableTags = contactsData?.availableTags ?? [];
  const counts = contactsData?.counts ?? { total: 0, active: 0, unsubscribed: 0, bounced: 0 };
  const suppressions = suppressData?.suppressions ?? [];

  async function handleSyncCrm() {
    setSyncing(true);
    try {
      const res = await fetch("/api/leads/email/contacts/sync-crm", { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as {
        synced?: number;
        totalActive?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "Ошибка синхронизации.");
        return;
      }
      toast.success(
        dict.leadsEmail.contacts.syncedToast
          .replace("{synced}", String(json.synced ?? 0))
          .replace("{total}", String(json.totalActive ?? 0)),
      );
      await mutateContacts();
      onChanged();
    } finally {
      setSyncing(false);
    }
  }

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault();
    setSavingAdd(true);
    try {
      const res = await fetch("/api/leads/email/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: addEmail,
          first_name: addFirstName,
          company: addCompany,
          tags: normalizeEmailTags(addTags),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось добавить контакт.");
        return;
      }
      setAddOpen(false);
      setAddEmail("");
      setAddFirstName("");
      setAddCompany("");
      setAddTags("");
      await mutateContacts();
      onChanged();
    } finally {
      setSavingAdd(false);
    }
  }

  async function handleParseFile(file: File) {
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    let headers: string[] = [];
    let rows: Array<Record<string, unknown>> = [];
    if (ext === "csv" || ext === "txt") {
      const text = await file.text();
      const parsed = parseContactsCsvText(text);
      headers = parsed.headers;
      rows = parsed.rows;
    } else {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });
      const firstSheet = wb.SheetNames[0];
      if (firstSheet) {
        rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: "" });
        headers = rows.length > 0 ? Object.keys(rows[0]) : [];
      }
    }
    setImportHeaders(headers);
    setImportRows(rows);
    const guess = (re: RegExp) => headers.find((h) => re.test(h)) ?? "";
    setMapEmail(guess(/mail|почт/i) || headers[0] || "");
    setMapFirstName(guess(/first|имя|name/i));
    setMapLastName(guess(/last|фамил|surname/i));
    setMapCompany(guess(/comp|компан|org|фирм/i));
    setMapTags(guess(/tag|тег|label/i));
  }

  async function handleImportSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!mapEmail || importRows.length === 0) return;
    setImporting(true);
    try {
      const res = await fetch("/api/leads/email/contacts/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: importRows,
          mapping: {
            email: mapEmail,
            first_name: mapFirstName || null,
            last_name: mapLastName || null,
            company: mapCompany || null,
            tags: mapTags || null,
          },
          extraTags: normalizeEmailTags(importExtraTags),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        imported?: number;
        duplicates?: number;
        invalid?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "Ошибка импорта.");
        return;
      }
      toast.success(
        dict.leadsEmail.contacts.importDoneToast
          .replace("{imported}", String(json.imported ?? 0))
          .replace("{duplicates}", String(json.duplicates ?? 0))
          .replace("{invalid}", String(json.invalid ?? 0)),
      );
      setImportOpen(false);
      setImportHeaders([]);
      setImportRows([]);
      await mutateContacts();
      onChanged();
    } finally {
      setImporting(false);
    }
  }

  async function handleUpdateTags(contact: EmailContactRecord, nextTags: string[]) {
    const res = await fetch(`/api/leads/email/contacts/${contact.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: nextTags }),
    });
    if (res.ok) await mutateContacts();
  }

  async function handleAddSuppression(e: React.FormEvent) {
    e.preventDefault();
    if (!suppressEmail.trim()) return;
    setAddingSuppress(true);
    try {
      const res = await fetch("/api/leads/email/suppressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: suppressEmail.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Ошибка добавления.");
        return;
      }
      setSuppressEmail("");
      await Promise.all([mutateSuppress(), mutateContacts()]);
      onChanged();
    } finally {
      setAddingSuppress(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex w-fit items-center gap-1 rounded-xl border border-gray-200 bg-neutral-100/80 p-1">
          <button
            type="button"
            onClick={() => setView("contacts")}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium",
              view === "contacts"
                ? "bg-[#ffffff] text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                : "text-neutral-600",
            )}
          >
            {dict.leadsEmail.contacts.viewContacts} ({counts.total})
          </button>
          <button
            type="button"
            onClick={() => setView("suppressions")}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium",
              view === "suppressions"
                ? "bg-[#ffffff] text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                : "text-neutral-600",
            )}
          >
            {dict.leadsEmail.contacts.viewSuppressions} ({suppressions.length})
          </button>
        </div>

        {view === "contacts" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={syncing}
              onClick={() => void handleSyncCrm()}
              className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
            >
              {syncing ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 size-3.5" />}
              {syncing ? dict.leadsEmail.contacts.syncing : dict.leadsEmail.contacts.syncCrmButton}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setImportOpen(true)}
              className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
            >
              <Upload className="mr-1.5 size-3.5" />
              {dict.leadsEmail.contacts.importButton}
            </Button>
            <Button
              type="button"
              onClick={() => setAddOpen(true)}
              className="h-9 rounded-xl border border-strike bg-strike px-3.5 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
            >
              {dict.leadsEmail.contacts.addContactButton}
            </Button>
          </div>
        ) : null}
      </div>

      {view === "contacts" ? (
        <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={dict.leadsEmail.contacts.searchPlaceholder}
                className={cn(fieldClass, "pl-9")}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", dict.leadsEmail.contacts.filterAll, counts.total],
                  ["active", dict.leadsEmail.contacts.filterActive, counts.active],
                  ["unsubscribed", dict.leadsEmail.contacts.filterUnsubscribed, counts.unsubscribed],
                  ["bounced", dict.leadsEmail.contacts.filterBounced, counts.bounced],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStatusFilter(value)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs font-medium",
                    statusFilter === value
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600",
                  )}
                >
                  <span>{label}</span>
                  <span className="tabular-nums opacity-75">{count}</span>
                </button>
              ))}
              {availableTags.length > 0 ? (
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  className="h-8 rounded-full border border-gray-200 bg-[#ffffff] px-3 text-xs text-neutral-700"
                >
                  <option value="">{dict.leadsEmail.contacts.filterTagAll}</option>
                  {availableTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          </div>

          {contacts.length === 0 ? (
            <p className="mt-6 rounded-xl border border-dashed border-gray-200 px-4 py-10 text-center text-sm text-neutral-500">
              {dict.leadsEmail.contacts.empty}
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-gray-200 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                    <th className="py-2.5 pr-4">{dict.leadsEmail.contacts.colContact}</th>
                    <th className="py-2.5 pr-4">{dict.leadsEmail.contacts.colCompany}</th>
                    <th className="py-2.5 pr-4">{dict.leadsEmail.contacts.colStatus}</th>
                    <th className="py-2.5 pr-4">{dict.leadsEmail.contacts.colSource}</th>
                    <th className="py-2.5">{dict.leadsEmail.contacts.colTags}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200/70">
                  {contacts.map((c) => {
                    const name = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
                    const badgeCls =
                      c.status === "active"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : c.status === "unsubscribed"
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-rose-200 bg-rose-50 text-rose-700";
                    return (
                      <tr key={c.id} className="align-top">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-neutral-900">{name || c.email}</p>
                          {name ? <p className="font-mono text-xs text-neutral-500">{c.email}</p> : null}
                        </td>
                        <td className="py-3 pr-4 text-xs text-neutral-600">{c.company || "—"}</td>
                        <td className="py-3 pr-4">
                          <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium", badgeCls)}>
                            {dict.leadsEmail.contacts.statuses[c.status]}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-xs text-neutral-600">
                          {dict.leadsEmail.contacts.sources[c.source]}
                        </td>
                        <td className="py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(c.tags ?? []).map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700"
                              >
                                {tag}
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateTags(c, c.tags.filter((t) => t !== tag))}
                                  className="text-neutral-400 hover:text-rose-600"
                                >
                                  <X className="size-3" />
                                </button>
                              </span>
                            ))}
                            {addingTagFor === c.id ? (
                              <form
                                className="inline-flex items-center gap-1"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const next = normalizeEmailTags([...c.tags, newTagText]);
                                  setAddingTagFor(null);
                                  setNewTagText("");
                                  if (next.length !== c.tags.length) void handleUpdateTags(c, next);
                                }}
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={newTagText}
                                  onChange={(e) => setNewTagText(e.target.value)}
                                  onBlur={() => {
                                    if (!newTagText.trim()) setAddingTagFor(null);
                                  }}
                                  className="h-6 w-24 rounded-full border border-gray-300 bg-[#ffffff] px-2 text-[11px]"
                                />
                                <button type="submit" className="rounded-full bg-neutral-900 px-1.5 py-0.5 text-[#ffffff]">
                                  <Plus className="size-3" />
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingTagFor(c.id);
                                  setNewTagText("");
                                }}
                                className="rounded-full border border-dashed border-gray-300 px-2 py-0.5 text-[11px] text-neutral-500"
                              >
                                {dict.leadsEmail.contacts.addTagPlaceholder}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <form onSubmit={(e) => void handleAddSuppression(e)} className="flex flex-wrap gap-2">
            <input
              type="email"
              required
              value={suppressEmail}
              onChange={(e) => setSuppressEmail(e.target.value)}
              placeholder={dict.leadsEmail.contacts.suppressPlaceholder}
              className={cn(fieldClass, "min-w-[240px] flex-1")}
            />
            <Button
              type="submit"
              disabled={addingSuppress}
              className="h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
            >
              {addingSuppress ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
              {dict.leadsEmail.contacts.suppressAddButton}
            </Button>
          </form>

          {suppressions.length === 0 ? (
            <p className="mt-5 text-[13px] text-neutral-500">{dict.leadsEmail.contacts.suppressEmpty}</p>
          ) : (
            <ul className="mt-4 divide-y divide-gray-200/80 rounded-xl border border-gray-200">
              {suppressions.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <div>
                    <p className="font-mono text-neutral-900">{s.email_normalized}</p>
                    <p className="text-xs text-neutral-500">{dict.leadsEmail.contacts.suppressReasons[s.reason]}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(dict.leadsEmail.contacts.removeConfirm)) return;
                      await fetch(`/api/leads/email/suppressions/${s.id}`, { method: "DELETE" });
                      await mutateSuppress();
                    }}
                    className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Add contact modal */}
      {addOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleAddContact(e)}
            className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl"
          >
            <h3 className="text-[17px] font-semibold text-neutral-900">{dict.leadsEmail.contacts.addModalTitle}</h3>
            <div>
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.contacts.emailLabel}</label>
              <input type="email" required value={addEmail} onChange={(e) => setAddEmail(e.target.value)} className={cn(fieldClass, "mt-1")} />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.contacts.firstNameLabel}</label>
              <input type="text" value={addFirstName} onChange={(e) => setAddFirstName(e.target.value)} className={cn(fieldClass, "mt-1")} />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.contacts.companyLabel}</label>
              <input type="text" value={addCompany} onChange={(e) => setAddCompany(e.target.value)} className={cn(fieldClass, "mt-1")} />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.contacts.tagsLabel}</label>
              <input type="text" value={addTags} onChange={(e) => setAddTags(e.target.value)} className={cn(fieldClass, "mt-1")} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)} className="border-gray-200 bg-[#ffffff] text-neutral-700">
                {dict.leadsEmail.contacts.cancel}
              </Button>
              <Button type="submit" disabled={savingAdd} className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]">
                {savingAdd ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsEmail.contacts.save}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* CSV/XLSX Import Modal */}
      {importOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleImportSubmit(e)}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl"
          >
            <h3 className="text-[17px] font-semibold text-neutral-900">{dict.leadsEmail.contacts.importModalTitle}</h3>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleParseFile(f);
              }}
              className="block w-full text-xs text-neutral-600"
            />
            {importHeaders.length > 0 ? (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {[
                  [dict.leadsEmail.contacts.importMapEmail, mapEmail, setMapEmail, true],
                  [dict.leadsEmail.contacts.importMapFirstName, mapFirstName, setMapFirstName, false],
                  [dict.leadsEmail.contacts.importMapLastName, mapLastName, setMapLastName, false],
                  [dict.leadsEmail.contacts.importMapCompany, mapCompany, setMapCompany, false],
                  [dict.leadsEmail.contacts.importMapTags, mapTags, setMapTags, false],
                ].map(([label, val, setter, req]) => (
                  <div key={String(label)}>
                    <label className="block text-xs font-medium text-neutral-600">{String(label)}</label>
                    <select
                      required={Boolean(req)}
                      value={String(val)}
                      onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                      className={cn(fieldClass, "mt-1")}
                    >
                      {!req ? <option value="">{dict.leadsEmail.contacts.importNoneOption}</option> : null}
                      {importHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.contacts.importExtraTags}</label>
                  <input
                    type="text"
                    value={importExtraTags}
                    onChange={(e) => setImportExtraTags(e.target.value)}
                    className={cn(fieldClass, "mt-1")}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setImportOpen(false)} className="border-gray-200 bg-[#ffffff] text-neutral-700">
                {dict.leadsEmail.contacts.cancel}
              </Button>
              <Button
                type="submit"
                disabled={importing || importRows.length === 0 || !mapEmail}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {importing ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsEmail.contacts.importSubmit.replace("{count}", String(importRows.length))}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
