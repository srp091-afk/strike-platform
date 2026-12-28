"use client";

import { Check, Copy, Link2, Loader2, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  normalizeTags,
  slugifyDeepLinkCode,
  type TelegramBotOption,
  type TelegramDeepLinkRecord,
  type TelegramSubscriberRecord,
} from "@/lib/leads/telegram-marketing";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type SubscribersResponse = {
  subscribers: TelegramSubscriberRecord[];
  availableTags: string[];
  counts: { total: number; active: number; blocked: number };
  migrationPending: boolean;
};

type DeepLinksResponse = {
  links: TelegramDeepLinkRecord[];
  migrationPending: boolean;
};

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike";

function formatShortDate(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function TelegramSubscribersTab({
  bot,
  onCountsChanged,
}: {
  bot: TelegramBotOption;
  onCountsChanged: () => void;
}) {
  const { dict } = useI18n();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "blocked">("all");
  const [tagFilter, setTagFilter] = useState("");
  const [syncing, setSyncing] = useState(false);

  const [linkFormOpen, setLinkFormOpen] = useState(false);
  const [linkName, setLinkName] = useState("");
  const [linkCode, setLinkCode] = useState("");
  const [linkTags, setLinkTags] = useState("");
  const [linkWelcome, setLinkWelcome] = useState("");
  const [creatingLink, setCreatingLink] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [addingTagFor, setAddingTagFor] = useState<string | null>(null);
  const [newTagText, setNewTagText] = useState("");

  const subQuery = new URLSearchParams({
    agentId: bot.id,
    status: statusFilter,
    ...(tagFilter ? { tag: tagFilter } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  }).toString();

  const { data: subsData, mutate: mutateSubs } = useSWR<SubscribersResponse>(
    `/api/leads/telegram/subscribers?${subQuery}`,
    jsonFetcher,
    { revalidateOnFocus: false, keepPreviousData: true },
  );

  const { data: linksData, mutate: mutateLinks } = useSWR<DeepLinksResponse>(
    `/api/leads/telegram/deep-links?agentId=${encodeURIComponent(bot.id)}`,
    jsonFetcher,
    { revalidateOnFocus: false, keepPreviousData: true },
  );

  const subscribers = subsData?.subscribers ?? [];
  const availableTags = subsData?.availableTags ?? [];
  const counts = subsData?.counts ?? { total: 0, active: 0, blocked: 0 };
  const links = linksData?.links ?? [];

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/leads/telegram/subscribers/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: bot.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        synced?: number;
        totalActive?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось синхронизировать.");
        return;
      }
      toast.success(
        dict.leadsTelegram.subscribers.syncedToast
          .replace("{synced}", String(json.synced ?? 0))
          .replace("{total}", String(json.totalActive ?? 0)),
      );
      await mutateSubs();
      onCountsChanged();
    } finally {
      setSyncing(false);
    }
  }

  async function handleCreateLink(event: React.FormEvent) {
    event.preventDefault();
    if (!linkName.trim()) return;
    setCreatingLink(true);
    try {
      const res = await fetch("/api/leads/telegram/deep-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId: bot.id,
          name: linkName.trim(),
          code: linkCode.trim() || slugifyDeepLinkCode(linkName),
          assignTags: normalizeTags(linkTags),
          welcomeText: linkWelcome.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось создать ссылку.");
        return;
      }
      setLinkName("");
      setLinkCode("");
      setLinkTags("");
      setLinkWelcome("");
      setLinkFormOpen(false);
      await mutateLinks();
    } finally {
      setCreatingLink(false);
    }
  }

  async function handleDeleteLink(link: TelegramDeepLinkRecord) {
    if (!window.confirm(dict.leadsTelegram.deepLinks.deleteConfirm.replace("{name}", link.name))) return;
    const res = await fetch(`/api/leads/telegram/deep-links/${link.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Не удалось удалить ссылку.");
      return;
    }
    await mutateLinks();
  }

  async function updateSubscriberTags(sub: TelegramSubscriberRecord, nextTags: string[]) {
    const res = await fetch(`/api/leads/telegram/subscribers/${sub.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: nextTags }),
    });
    if (!res.ok) {
      toast.error("Не удалось обновить теги.");
      return;
    }
    await mutateSubs();
  }

  return (
    <div className="space-y-5">
      {/* Deep Links block */}
      <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-sans text-[16px] font-semibold text-neutral-900">
              {dict.leadsTelegram.deepLinks.title}
            </h2>
            <p className="mt-1 text-[13px] text-neutral-500">
              {dict.leadsTelegram.deepLinks.subtitle.replace("{bot}", bot.username ?? "bot")}
            </p>
            {!bot.username ? (
              <p className="mt-1 text-xs font-medium text-amber-700">
                {dict.leadsTelegram.deepLinks.missingUsernameNote}
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setLinkFormOpen((v) => !v)}
            className="h-9 shrink-0 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50"
          >
            {dict.leadsTelegram.deepLinks.createButton}
          </Button>
        </div>

        {linkFormOpen ? (
          <form onSubmit={(e) => void handleCreateLink(e)} className="mt-4 grid gap-3 rounded-xl border border-gray-200 bg-neutral-50/60 p-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-neutral-600">
                {dict.leadsTelegram.deepLinks.nameLabel}
              </label>
              <input
                type="text"
                required
                value={linkName}
                onChange={(e) => {
                  const val = e.target.value;
                  setLinkName(val);
                  if (!linkCode) setLinkCode(slugifyDeepLinkCode(val));
                }}
                placeholder={dict.leadsTelegram.deepLinks.namePlaceholder}
                className={cn(fieldClass, "mt-1")}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-600">
                {dict.leadsTelegram.deepLinks.codeLabel}
              </label>
              <input
                type="text"
                required
                value={linkCode}
                onChange={(e) => setLinkCode(e.target.value)}
                placeholder={dict.leadsTelegram.deepLinks.codePlaceholder}
                className={cn(fieldClass, "mt-1 font-mono")}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-neutral-600">
                {dict.leadsTelegram.deepLinks.tagsLabel}
              </label>
              <input
                type="text"
                value={linkTags}
                onChange={(e) => setLinkTags(e.target.value)}
                placeholder={dict.leadsTelegram.deepLinks.tagsPlaceholder}
                className={cn(fieldClass, "mt-1")}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-neutral-600">
                {dict.leadsTelegram.deepLinks.welcomeLabel}
              </label>
              <textarea
                rows={2}
                value={linkWelcome}
                onChange={(e) => setLinkWelcome(e.target.value)}
                placeholder={dict.leadsTelegram.deepLinks.welcomePlaceholder}
                className={cn(fieldClass, "mt-1")}
              />
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setLinkFormOpen(false)}
                className="border-gray-200 bg-[#ffffff] text-neutral-700"
              >
                {dict.leadsTelegram.deepLinks.cancel}
              </Button>
              <Button
                type="submit"
                disabled={creatingLink}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {creatingLink ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsTelegram.deepLinks.save}
              </Button>
            </div>
          </form>
        ) : null}

        {links.length === 0 ? (
          <p className="mt-4 text-[13px] text-neutral-500">{dict.leadsTelegram.deepLinks.empty}</p>
        ) : (
          <div className="mt-4 divide-y divide-gray-200/80 rounded-xl border border-gray-200">
            {links.map((link) => (
              <div
                key={link.id}
                className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link2 className="size-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
                    <span className="text-[13.5px] font-semibold text-neutral-900">{link.name}</span>
                    {link.assign_tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-xs text-neutral-500">
                    {link.url ?? `start=${link.code}`}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs font-medium tabular-nums text-neutral-500">
                    {dict.leadsTelegram.deepLinks.clicks.replace("{count}", String(link.clicks_count))}
                  </span>
                  {link.url ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-700"
                      onClick={() => {
                        void navigator.clipboard?.writeText(link.url ?? "");
                        setCopiedId(link.id);
                        toast.success(dict.leadsTelegram.deepLinks.copied);
                        window.setTimeout(() => setCopiedId((prev) => (prev === link.id ? null : prev)), 1500);
                      }}
                    >
                      {copiedId === link.id ? (
                        <Check className="mr-1 size-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="mr-1 size-3.5" />
                      )}
                      {dict.leadsTelegram.deepLinks.copy}
                    </Button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleDeleteLink(link)}
                    className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Subscribers table */}
      <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-sans text-[16px] font-semibold text-neutral-900">
            {dict.leadsTelegram.subscribers.title}
          </h2>
          <Button
            type="button"
            variant="outline"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="h-9 shrink-0 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50"
          >
            {syncing ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 size-3.5" />
            )}
            {syncing ? dict.leadsTelegram.subscribers.syncing : dict.leadsTelegram.subscribers.syncButton}
          </Button>
        </div>

        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={dict.leadsTelegram.subscribers.searchPlaceholder}
              className={cn(fieldClass, "pl-9")}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", dict.leadsTelegram.subscribers.filterAll, counts.total],
                ["active", dict.leadsTelegram.subscribers.filterActive, counts.active],
                ["blocked", dict.leadsTelegram.subscribers.filterBlocked, counts.blocked],
              ] as const
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFilter(value)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium",
                  statusFilter === value
                    ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                    : "border-gray-200 bg-[#ffffff] text-neutral-600 hover:bg-neutral-50",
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
                className="h-8 rounded-full border border-gray-200 bg-[#ffffff] px-3 text-xs text-neutral-700 outline-none focus:border-strike"
              >
                <option value="">{dict.leadsTelegram.subscribers.filterTagAll}</option>
                {availableTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        </div>

        {subscribers.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-gray-200 px-4 py-10 text-center text-sm text-neutral-500">
            {dict.leadsTelegram.subscribers.empty}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-gray-200 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                  <th className="py-2.5 pr-4">{dict.leadsTelegram.subscribers.colSubscriber}</th>
                  <th className="py-2.5 pr-4">{dict.leadsTelegram.subscribers.colStatus}</th>
                  <th className="py-2.5 pr-4">{dict.leadsTelegram.subscribers.colSource}</th>
                  <th className="py-2.5 pr-4">{dict.leadsTelegram.subscribers.colTags}</th>
                  <th className="py-2.5 text-right">{dict.leadsTelegram.subscribers.colLastActive}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200/70">
                {subscribers.map((sub) => {
                  const fullName =
                    [sub.first_name, sub.last_name].filter(Boolean).join(" ").trim() ||
                    (sub.username ? `@${sub.username}` : sub.chat_id);
                  const statusBadge =
                    sub.status === "active"
                      ? { label: dict.leadsTelegram.subscribers.statusActive, cls: "border-emerald-200 bg-emerald-50 text-emerald-700" }
                      : sub.status === "blocked"
                        ? { label: dict.leadsTelegram.subscribers.statusBlocked, cls: "border-rose-200 bg-rose-50 text-rose-700" }
                        : { label: dict.leadsTelegram.subscribers.statusUnsubscribed, cls: "border-gray-200 bg-neutral-100 text-neutral-600" };
                  return (
                    <tr key={sub.id} className="align-top">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-neutral-900">{fullName}</p>
                        <p className="text-xs text-neutral-500">
                          {sub.username ? `@${sub.username} · ` : ""}
                          <span className="font-mono">{sub.chat_id}</span>
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium", statusBadge.cls)}>
                          {statusBadge.label}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-xs text-neutral-600">
                        <p>{dict.leadsTelegram.subscribers.sourceLabels[sub.source]}</p>
                        {sub.deep_link_code ? (
                          <p className="font-mono text-[11px] text-neutral-400">{sub.deep_link_code}</p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(sub.tags ?? []).map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700"
                            >
                              {tag}
                              <button
                                type="button"
                                aria-label={dict.leadsTelegram.subscribers.removeTagAria.replace("{tag}", tag)}
                                onClick={() =>
                                  void updateSubscriberTags(
                                    sub,
                                    sub.tags.filter((t) => t !== tag),
                                  )
                                }
                                className="text-neutral-400 hover:text-rose-600"
                              >
                                <X className="size-3" />
                              </button>
                            </span>
                          ))}
                          {addingTagFor === sub.id ? (
                            <form
                              className="inline-flex items-center gap-1"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const next = normalizeTags([...sub.tags, newTagText]);
                                setAddingTagFor(null);
                                setNewTagText("");
                                if (next.length !== sub.tags.length) {
                                  void updateSubscriberTags(sub, next);
                                }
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
                                placeholder={dict.leadsTelegram.subscribers.addTagPlaceholder}
                                className="h-6 w-24 rounded-full border border-gray-300 bg-[#ffffff] px-2 text-[11px] outline-none focus:border-strike"
                              />
                              <button
                                type="submit"
                                className="rounded-full bg-neutral-900 px-2 py-0.5 text-[10.5px] font-medium text-[#ffffff]"
                              >
                                <Plus className="size-3" />
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setAddingTagFor(sub.id);
                                setNewTagText("");
                              }}
                              className="rounded-full border border-dashed border-gray-300 px-2 py-0.5 text-[11px] text-neutral-500 hover:border-gray-400 hover:text-neutral-800"
                            >
                              {dict.leadsTelegram.subscribers.addTagPlaceholder}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 text-right text-xs tabular-nums text-neutral-500" suppressHydrationWarning>
                        {formatShortDate(sub.last_interaction_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
