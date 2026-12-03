"use client";

import { Check, Copy, Download, FileText, Inbox, MessageCircle, Phone, Search, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";

import type { CrmLead, CrmStatus } from "@/lib/crm/leads";
import { markCrmLeadsSeen } from "@/lib/crm/seen";
import { channelAppearance } from "@/lib/sites/contact-channels";
import type { LandingListItem } from "@/lib/landing-types";
import { jsonFetcher } from "@/lib/swr";

const STATUSES: Array<{ id: CrmStatus; label: string; dot: string; pill: string }> = [
  { id: "new", label: "Новая", dot: "#2563eb", pill: "bg-blue-50 text-blue-700" },
  { id: "in_progress", label: "В работе", dot: "#d97706", pill: "bg-amber-50 text-amber-800" },
  { id: "qualified", label: "Квалифицирован", dot: "#7c3aed", pill: "bg-violet-50 text-violet-700" },
  { id: "won", label: "Сделка", dot: "#059669", pill: "bg-emerald-50 text-emerald-700" },
  { id: "lost", label: "Отказ", dot: "#71717a", pill: "bg-zinc-100 text-zinc-600" },
];

const PERIODS = [
  { id: "all", label: "За всё время" },
  { id: "today", label: "Сегодня" },
  { id: "7d", label: "7 дней" },
  { id: "30d", label: "30 дней" },
];

export function CrmView({ viewerId }: { viewerId: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const siteId = params.get("siteId") ?? "";
  const [period, setPeriod] = useState("all");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [view, setView] = useState<"table" | "board">("table");
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [over, setOver] = useState<CrmStatus | null>(null);
  const [from, setFrom] = useState("");
  const [nowMs, setNowMs] = useState<number | null>(null);
  const listKey = `/api/crm/leads?siteId=${encodeURIComponent(siteId)}&from=${encodeURIComponent(from)}`;
  const leadsQuery = useSWR<{ leads: CrmLead[] }>(listKey, jsonFetcher);
  const sitesQuery = useSWR<{ landings: LandingListItem[] }>("/api/landings", jsonFetcher);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (leadsQuery.data) setLeads(leadsQuery.data.leads);
  }, [leadsQuery.data]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowMs(Date.now());
  }, [leadsQuery.data]);
  useEffect(() => {
    if (!viewerId) return;
    const newest = (leadsQuery.data?.leads ?? []).reduce((max, lead) => Math.max(max, Date.parse(lead.createdAt) || 0), 0);
    markCrmLeadsSeen(viewerId, new Date(Math.max(Date.now(), newest)).toISOString());
  }, [viewerId, leadsQuery.data]);
  const sites = sitesQuery.data?.landings ?? [];
  const needle = query.trim().toLowerCase();
  const matched = leads.filter((lead) => {
    if (status !== "all" && lead.status !== status) return false;
    if (!needle) return true;
    const haystack = `${lead.name} ${lead.phone} ${lead.email} ${lead.sourceTitle} ${lead.answers.map((item) => `${item.questionTitle} ${item.answerText} ${item.fileName ?? ""}`).join(" ")}`.toLowerCase();
    return haystack.includes(needle);
  });
  const stats = {
    total: leads.length,
    fresh: leads.filter((lead) => lead.status === "new").length,
    progress: leads.filter((lead) => lead.status === "in_progress").length,
    won: leads.filter((lead) => lead.status === "won").length,
    amount: leads.filter((lead) => lead.status === "won").reduce((sum, lead) => sum + (lead.dealAmount ?? 0), 0),
  };
  const open = leads.find((lead) => lead.id === openId) ?? null;

  async function save(id: string, patch: Record<string, unknown>, optimistic: (lead: CrmLead) => CrmLead) {
    const previous = leads;
    setLeads((current) => current.map((lead) => (lead.id === id ? optimistic(lead) : lead)));
    const response = await fetch(`/api/crm/leads/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
    if (!response.ok) {
      setLeads(previous);
      return null;
    }
    const body = (await response.json()) as { lead?: CrmLead };
    if (body.lead) setLeads((current) => current.map((lead) => (lead.id === id ? body.lead! : lead)));
    return body.lead ?? null;
  }

  async function remove(id: string) {
    const previous = leads;
    setLeads((current) => current.filter((lead) => lead.id !== id));
    setOpenId(null);
    const response = await fetch(`/api/crm/leads/${id}`, { method: "DELETE" });
    if (!response.ok) setLeads(previous);
  }

  function move(id: string, next: CrmStatus) {
    const lead = leads.find((item) => item.id === id);
    if (!lead || lead.status === next) return;
    void save(id, { status: next }, (item) => ({ ...item, status: next }));
  }

  return (
    <div className="studio-ink mx-auto w-full max-w-[1280px] px-6 pb-16 pt-8 text-zinc-950">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-zinc-950"><span>CRM</span></h1>
          <p className="mt-1 text-sm text-zinc-500"><span>Входящие заявки с сайтов и квизов</span></p>
        </div>
        <button type="button" className="inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.03)]" onClick={() => downloadCsv(matched)}>
          <Download className="h-4 w-4" />
          <span>Скачать Excel (CSV)</span>
        </button>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Всего заявок" value={String(stats.total)} />
        <Metric label="Новые" value={String(stats.fresh)} />
        <Metric label="В работе" value={String(stats.progress)} />
        <Metric label="Сделки" value={String(stats.won)} hint={stats.amount > 0 ? formatMoney(stats.amount) : ""} />
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <label className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input value={query} placeholder="Поиск по имени, телефону, email или ответу…" className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-sm text-zinc-950 outline-none placeholder:text-zinc-400" onChange={(event) => setQuery(event.target.value)} />
        </label>
        <select className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900" value={siteId} aria-label="Сайт" onChange={(event) => {
          const next = new URLSearchParams(params.toString());
          if (event.target.value) next.set("siteId", event.target.value);
          else next.delete("siteId");
          router.replace(next.size ? `/crm?${next}` : "/crm");
        }}>
          <option value="">Все сайты</option>
          {sites.map((site) => <option key={site.id} value={site.id}>{site.title}</option>)}
        </select>
        <select
          className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900"
          value={period}
          aria-label="Период"
          onChange={(event) => {
            const next = event.target.value;
            setPeriod(next);
            setFrom(periodStart(next));
          }}
        >
          {PERIODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <div className="inline-flex rounded-xl bg-zinc-100 p-0.5 text-[13px]">
          {([["table", "Таблица"], ["board", "Канбан"]] as const).map(([id, label]) => (
            <button key={id} type="button" className={`rounded-[10px] px-3 py-1.5 ${view === id ? "bg-white font-medium text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.05)]" : "text-zinc-500"}`} onClick={() => setView(id)}>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      {siteId ? (
        <button type="button" className="mt-2 text-[12px] font-medium text-[#cf0234]" onClick={() => router.replace("/crm")}>
          <span>Сбросить фильтр сайта</span>
        </button>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <FilterChip active={status === "all"} label="Все" onClick={() => setStatus("all")} />
        {STATUSES.map((item) => <FilterChip key={item.id} active={status === item.id} label={item.label} onClick={() => setStatus(item.id)} />)}
      </div>

      {leadsQuery.error ? <p className="mt-6 text-sm text-[#cf0234]"><span>{leadsQuery.error.message}</span></p> : null}
      {!leadsQuery.data && !leadsQuery.error ? <p className="mt-8 text-sm text-zinc-500"><span>Загружаем заявки…</span></p> : null}
      {leadsQuery.data && matched.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-zinc-200 bg-white px-6 py-16 text-center">
          <Inbox className="mx-auto h-5 w-5 text-zinc-400" />
          <p className="mt-3 text-sm text-zinc-500"><span>{leads.length === 0 ? "Заявок пока нет." : "Ничего не нашлось по этим фильтрам."}</span></p>
        </div>
      ) : null}

      {view === "table" && matched.length > 0 ? (
        <div className="mt-4 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-medium">Клиент</th>
                <th className="px-4 py-3 font-medium">Сайт</th>
                <th className="px-4 py-3 font-medium">Ответы</th>
                <th className="px-4 py-3 font-medium">Статус</th>
                <th className="px-4 py-3 font-medium">Дата</th>
              </tr>
            </thead>
            <tbody>
              {matched.map((lead) => (
                <tr key={lead.id} className="cursor-pointer border-t border-zinc-100 transition-colors hover:bg-zinc-50/90" onClick={() => setOpenId(lead.id)}>
                  <td className="px-4 py-3 align-top">
                    <p className="font-medium text-zinc-950"><span>{lead.name || "Без имени"}</span></p>
                    <p className="mt-0.5 text-[12px] text-zinc-500"><span>{[lead.phone, lead.email].filter(Boolean).join(" · ")}</span></p>
                    <MessengerBadge messenger={lead.messenger} />
                  </td>
                  <td className="px-4 py-3 align-top" onClick={(event) => event.stopPropagation()}>
                    {lead.siteId ? <Link href={`/funnels/${lead.siteId}`} className="text-zinc-800 hover:text-zinc-950"><span>{lead.sourceTitle}</span></Link> : <span>{lead.sourceTitle}</span>}
                  </td>
                  <td className="max-w-[320px] px-4 py-3 align-top text-[13px] text-zinc-600">
                    {lead.answers.slice(0, 2).map((item) => (
                      <p key={item.questionId || item.questionTitle} className="truncate"><span className="text-zinc-400">{item.questionTitle}: </span><span>{item.answerText || item.fileName || "Файл"}</span></p>
                    ))}
                    {lead.answers.some((item) => item.fileUrl) ? <span className="mt-1 inline-flex rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600">📎 Файл</span> : null}
                  </td>
                  <td className="px-4 py-3 align-top" onClick={(event) => event.stopPropagation()}>
                    <StatusMenu status={lead.status} onChange={(next) => move(lead.id, next)} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top text-[13px] text-zinc-500"><span>{formatWhen(lead.createdAt, nowMs)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {view === "board" && (leadsQuery.data || leads.length > 0) ? (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          {STATUSES.map((column) => {
            const cards = matched.filter((lead) => lead.status === column.id);
            return (
              <section
                key={column.id}
                className={`rounded-2xl border bg-zinc-50/80 p-2 ${over === column.id ? "border-[#cf0234]" : "border-zinc-200/80"}`}
                onDragOver={(event) => { event.preventDefault(); setOver(column.id); }}
                onDragLeave={() => setOver((current) => current === column.id ? null : current)}
                onDrop={(event) => {
                  event.preventDefault();
                  setOver(null);
                  move(event.dataTransfer.getData("text/plain"), column.id);
                }}
              >
                <header className="flex items-center gap-2 px-2 py-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: column.dot }} />
                  <p className="text-[13px] font-medium text-zinc-800"><span>{column.label}</span></p>
                  <span className="text-[12px] text-zinc-400">{cards.length}</span>
                </header>
                <div className="grid gap-2">
                  {cards.map((lead) => (
                    <article key={lead.id} draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", lead.id)} className="cursor-pointer rounded-xl border border-zinc-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]" onClick={() => setOpenId(lead.id)}>
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium text-zinc-950"><span>{lead.name || "Без имени"}</span></p>
                        <span onClick={(event) => event.stopPropagation()}><StatusMenu status={lead.status} compact onChange={(next) => move(lead.id, next)} /></span>
                      </div>
                      {lead.phone ? <p className="mt-1 text-[12px] text-zinc-500"><span>{lead.phone}</span></p> : null}
                      <p className="mt-1 truncate text-[12px] text-zinc-400"><span>{lead.sourceTitle}</span></p>
                      {lead.answers.slice(0, 2).map((item) => (
                        <p key={item.questionId || item.questionTitle} className="mt-1 truncate text-[12px] text-zinc-600"><span>{item.answerText || item.fileName}</span></p>
                      ))}
                      <div className="mt-2 flex items-center justify-between">
                        <MessengerBadge messenger={lead.messenger} />
                        <span className="text-[11px] text-zinc-400">{formatWhen(lead.createdAt, nowMs)}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}

      {open ? <Drawer lead={open} onClose={() => setOpenId(null)} onSave={save} onDelete={remove} /> : null}
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-white px-4 py-3">
      <p className="text-[12px] text-zinc-500"><span>{label}</span></p>
      <p className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-950"><span>{value}</span></p>
      {hint ? <p className="text-[12px] text-zinc-500"><span>{hint}</span></p> : null}
    </div>
  );
}

function FilterChip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className={`rounded-full px-3 py-1 text-[12.5px] font-medium ${active ? "bg-zinc-900 text-white" : "border border-zinc-200 bg-white text-zinc-600"}`} onClick={onClick}>
      <span>{label}</span>
    </button>
  );
}

function StatusMenu({ status, onChange, compact = false }: { status: CrmStatus; onChange: (status: CrmStatus) => void; compact?: boolean }) {
  const current = STATUSES.find((item) => item.id === status) ?? STATUSES[0];
  return (
    <select aria-label="Статус" value={status} className={`cursor-pointer rounded-full border-0 font-medium outline-none ${current.pill} ${compact ? "h-6 px-2 text-[11px]" : "h-8 px-2.5 text-[12px]"}`} onChange={(event) => onChange(event.target.value as CrmStatus)}>
      {STATUSES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
  );
}

function MessengerBadge({ messenger }: { messenger: string }) {
  if (!messenger) return null;
  const channel = channelAppearance(messenger);
  return <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${channel.tone}`}>{channel.label}</span>;
}

function Drawer({ lead, onClose, onSave, onDelete }: { lead: CrmLead; onClose: () => void; onSave: (id: string, patch: Record<string, unknown>, optimistic: (lead: CrmLead) => CrmLead) => Promise<CrmLead | null>; onDelete: (id: string) => Promise<void> }) {
  const [notes, setNotes] = useState(lead.notes);
  const [amount, setAmount] = useState(lead.dealAmount === null ? "" : String(lead.dealAmount));
  const [noteState, setNoteState] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotes(lead.notes);
    setAmount(lead.dealAmount === null ? "" : String(lead.dealAmount));
    setNoteState("");
    setConfirmDelete(false);
  }, [lead.id, lead.notes, lead.dealAmount]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const digits = lead.phone.replace(/\D/g, "");
  const username = `${lead.name} ${lead.email} ${lead.answers.map((item) => item.answerText).join(" ")}`.match(/@([a-zA-Z0-9_]{4,})/);
  const channelKey = lead.messenger.trim().toLowerCase();
  const telegram = username ? `https://t.me/${username[1]}` : channelKey === "telegram" && digits ? `https://t.me/+${digits}` : "";
  const utm = Object.entries(lead.utm).filter(([, value]) => value);
  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <button type="button" aria-label="Закрыть" className="absolute inset-0 bg-zinc-950/30" onClick={onClose} />
      <aside className="studio-ink relative flex h-full w-full max-w-[540px] flex-col overflow-y-auto bg-white text-zinc-950 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[22px] font-semibold tracking-tight text-zinc-950"><span>{lead.name || "Без имени"}</span></h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <StatusMenu status={lead.status} onChange={(next) => void onSave(lead.id, { status: next }, (item) => ({ ...item, status: next }))} />
              <label className="flex items-center gap-1.5 text-[12px] text-zinc-500">
                <span>Сумма</span>
                <input value={amount} inputMode="decimal" placeholder="0" className="h-8 w-28 rounded-lg border border-zinc-200 px-2 text-sm text-zinc-950 outline-none" onChange={(event) => setAmount(event.target.value)} onBlur={() => {
                  const parsed = amount.trim() ? Number(amount.replace(/\s/g, "").replace(",", ".")) : null;
                  const dealAmount = parsed !== null && Number.isFinite(parsed) ? parsed : null;
                  void onSave(lead.id, { dealAmount }, (item) => ({ ...item, dealAmount }));
                }} />
              </label>
            </div>
          </div>
          <button type="button" aria-label="Закрыть" className="grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-6 px-5 py-5">
          <div className="flex flex-wrap gap-2">
            {digits ? <a href={`https://wa.me/${digits}?text=${encodeURIComponent(`Здравствуйте! Пишем по вашей заявке с сайта ${lead.sourceTitle}.`)}`} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#25D366] px-3 text-[13px] font-medium text-[#fff]"><MessageCircle className="h-3.5 w-3.5" /><span>WhatsApp</span></a> : null}
            {telegram ? <a href={telegram} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#229ED9] px-3 text-[13px] font-medium text-[#fff]"><SendIcon /><span>Telegram</span></a> : null}
            {lead.phone ? (
              <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 px-3 text-[13px] font-medium text-zinc-800" onClick={() => { void navigator.clipboard.writeText(lead.phone).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }); }}>
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? "Скопировано ✓" : "Скопировать телефон"}</span>
              </button>
            ) : null}
            {lead.phone && (channelKey === "phone" || channelKey === "звонок") ? <span className="inline-flex h-9 items-center gap-1.5 text-[13px] text-zinc-500"><Phone className="h-3.5 w-3.5" /><span>{lead.phone}</span></span> : null}
          </div>
          <section>
            <h3 className="text-[13px] font-semibold text-zinc-950"><span>Ответы квиза</span></h3>
            <div className="mt-3 grid gap-3">
              {lead.answers.map((item, index) => (
                <div key={`${item.questionId}-${index}`}>
                  <p className="text-[12px] text-zinc-400"><span>{item.questionTitle || "Вопрос"}</span></p>
                  <p className="mt-0.5 text-[15px] text-zinc-950"><span>{item.answerText || "—"}</span></p>
                  {item.fileUrl ? (
                    <a href={item.fileUrl} target="_blank" rel="noreferrer" className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-3 py-2.5">
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium text-zinc-900">{item.fileName || "Файл"}</span>
                          {item.fileSize ? <span className="block text-[11px] text-zinc-400">{formatBytes(item.fileSize)}</span> : null}
                        </span>
                      </span>
                      <span className="shrink-0 text-[12px] font-medium text-[#cf0234]">Открыть / Скачать файл</span>
                    </a>
                  ) : null}
                </div>
              ))}
              {lead.answers.length === 0 ? <p className="text-sm text-zinc-500"><span>Ответов нет.</span></p> : null}
            </div>
          </section>
          <section>
            <h3 className="text-[13px] font-semibold text-zinc-950"><span>Заметка менеджера</span></h3>
            <textarea value={notes} rows={4} className="mt-2 w-full resize-none rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-950 outline-none" placeholder="Комментарий по заявке" onChange={(event) => setNotes(event.target.value)} onBlur={() => {
              if (notes === lead.notes) return;
              setNoteState("Сохраняем…");
              void onSave(lead.id, { notes }, (item) => ({ ...item, notes })).then((saved) => setNoteState(saved ? "Сохранено ✓" : ""));
            }} />
            {noteState ? <p className="mt-1 text-[12px] text-zinc-500"><span>{noteState}</span></p> : null}
          </section>
          <section className="text-[13px] text-zinc-600">
            <h3 className="text-[13px] font-semibold text-zinc-950"><span>Источник и аналитика</span></h3>
            <p className="mt-2"><span>{lead.siteId ? <Link href={`/funnels/${lead.siteId}`} className="font-medium text-zinc-900">{lead.sourceTitle}</Link> : lead.sourceTitle}</span></p>
            <p className="mt-1"><span>{new Date(lead.createdAt).toLocaleString("ru-RU")}</span></p>
            {lead.bonusTitle ? <p className="mt-1"><span>{`Бонус: ${lead.bonusTitle}`}</span></p> : null}
            {lead.resultText ? <p className="mt-2 whitespace-pre-wrap text-zinc-800"><span>{lead.resultText}</span></p> : null}
            {utm.length > 0 ? (
              <div className="mt-2 grid gap-1">
                {utm.map(([key, value]) => <p key={key}><span className="text-zinc-400">{key}: </span><span>{value}</span></p>)}
              </div>
            ) : null}
          </section>
          <div>
            {confirmDelete ? (
              <div className="flex items-center gap-3">
                <button type="button" className="text-[13px] font-medium text-[#cf0234]" onClick={() => void onDelete(lead.id)}><span>Удалить заявку</span></button>
                <button type="button" className="text-[13px] text-zinc-500" onClick={() => setConfirmDelete(false)}><span>Отмена</span></button>
              </div>
            ) : (
              <button type="button" className="inline-flex items-center gap-1.5 text-[13px] text-zinc-400 hover:text-[#cf0234]" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5" />
                <span>Удалить заявку</span>
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

function SendIcon() {
  return <MessageCircle className="h-3.5 w-3.5" />;
}

function periodStart(period: string) {
  if (period === "all") return "";
  const now = new Date();
  if (period === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.toISOString();
  }
  if (period === "7d") return new Date(now.getTime() - 7 * 86400000).toISOString();
  if (period === "30d") return new Date(now.getTime() - 30 * 86400000).toISOString();
  return "";
}

function formatWhen(iso: string, nowMs: number | null) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (nowMs !== null) {
    const now = new Date(nowMs);
    if (date.toDateString() === now.toDateString()) return `Сегодня, ${time}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return `Вчера, ${time}`;
  }
  const day = date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(".", "");
  return `${day}, ${time}`;
}

function formatMoney(amount: number) {
  return `${amount.toLocaleString("ru-RU")} ₽`;
}

function formatBytes(size: number) {
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} КБ`;
  return `${(size / (1024 * 1024)).toFixed(1).replace(".0", "")} МБ`;
}

function downloadCsv(rows: CrmLead[]) {
  const questions: string[] = [];
  for (const lead of rows) {
    for (const answer of lead.answers) {
      const title = answer.questionTitle || "Ответ";
      if (!questions.includes(title)) questions.push(title);
    }
  }
  const header = ["Дата", "Сайт", "Статус", "Имя", "Телефон", "Email", "Мессенджер", "Сумма", "Заметка", ...questions, "Файлы"];
  const lines = [header, ...rows.map((lead) => {
    const files = lead.answers.filter((item) => item.fileUrl).map((item) => item.fileUrl).join(" ");
    const answers = questions.map((title) => lead.answers.find((item) => (item.questionTitle || "Ответ") === title)?.answerText ?? "");
    const status = STATUSES.find((item) => item.id === lead.status)?.label ?? lead.status;
    return [new Date(lead.createdAt).toLocaleString("ru-RU"), lead.sourceTitle, status, lead.name, lead.phone, lead.email, channelAppearance(lead.messenger).label, lead.dealAmount ?? "", lead.notes, ...answers, files];
  })];
  const csv = `\uFEFF${lines.map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";")).join("\n")}`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "strike-crm.csv";
  link.click();
  URL.revokeObjectURL(url);
}

