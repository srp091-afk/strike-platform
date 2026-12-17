"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, ArrowRightLeft, CheckCircle2, Lock, Loader2, Mail, ShieldCheck, X } from "lucide-react";

import { settingsInputClass, settingsLabelClass } from "@/components/sites/settings-accordion";
import { IconSwitch } from "@/components/sites/studio-controls";
import type { LandingListItem } from "@/lib/landing-types";

export type SiteTransferHistoryItem = {
  id: string;
  toEmail: string;
  includeIntegrations: boolean;
  createdAt: string;
  clonedSiteId: string | null;
};

export function TransferSiteForm({
  siteId,
  showHistory = false,
  canTransfer = true,
  onTransferred,
}: {
  siteId: string;
  siteTitle?: string;
  showHistory?: boolean;
  canTransfer?: boolean;
  onTransferred?: (item: SiteTransferHistoryItem) => void;
}) {
  const [email, setEmail] = useState("");
  const [includeIntegrations, setIncludeIntegrations] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [successEmail, setSuccessEmail] = useState("");
  const [history, setHistory] = useState<SiteTransferHistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  useEffect(() => {
    if (!showHistory || !canTransfer) return;
    let cancelled = false;
    async function loadHistory() {
      try {
        const res = await fetch(`/api/sites/${siteId}/transfer`, { cache: "no-store" });
        const payload = (await res.json().catch(() => null)) as { ok?: boolean; transfers?: SiteTransferHistoryItem[] } | null;
        if (!cancelled && res.ok && payload?.ok && Array.isArray(payload.transfers)) {
          setHistory(payload.transfers);
        }
      } catch {
        // Ignore non-critical history load failure
      } finally {
        if (!cancelled) setHistoryLoaded(true);
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [canTransfer, showHistory, siteId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const trimmed = email.trim().toLowerCase();
    if (!trimmed) {
      setError("Укажите email получателя.");
      return;
    }

    setBusy(true);
    setError("");
    setSuccessEmail("");

    try {
      const response = await fetch(`/api/sites/${siteId}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientEmail: trimmed,
          includeIntegrations,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        toEmail?: string;
        clonedSiteId?: string;
        includeIntegrations?: boolean;
        createdAt?: string;
      } | null;

      if (!response.ok || !payload?.ok) {
        setError(payload?.error || "Не удалось передать копию сайта.");
        return;
      }

      const deliveredTo = payload.toEmail || trimmed;
      const entry: SiteTransferHistoryItem = {
        id: `transfer-${Date.now()}`,
        toEmail: deliveredTo,
        includeIntegrations: payload.includeIntegrations === true,
        createdAt: payload.createdAt || new Date().toISOString(),
        clonedSiteId: payload.clonedSiteId ?? null,
      };
      setSuccessEmail(deliveredTo);
      setEmail("");
      setHistory((prev) => [entry, ...prev]);
      onTransferred?.(entry);
    } catch {
      setError("Ошибка сети. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  if (!canTransfer) {
    return (
      <div className="studio-ink space-y-3 rounded-xl border border-zinc-200/90 bg-white p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-700">
            <Lock className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-[13px] font-semibold text-zinc-950">
              <span>Передача копий сайтов клиентам по email</span>
            </p>
            <p className="text-xs leading-5 text-zinc-600">
              <span>
                Отправляйте полную независимую копию сайта (сценарий, дизайн, калькулятор, медиа и SEO) на аккаунт клиента в 1 клик. Доступно на тарифе Agency.
              </span>
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <Link
            href="/dashboard/billing?tab=sites"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 text-xs font-semibold text-white transition hover:bg-zinc-800"
          >
            <span>Перейти на Agency</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-ink space-y-4">
      <p className="text-[12.5px] leading-5 text-neutral-600">
        <span>
          У получателя появится полная независимая копия сайта (сценарий, дизайн, калькулятор, медиа, SEO и подвал) в статусе черновика. Ваш оригинал и заявки останутся нетронутыми.
        </span>
      </p>

      <form className="space-y-3.5" onSubmit={(event) => void handleSubmit(event)}>
        <div>
          <label className="block">
            <span className={settingsLabelClass}>Email получателя в STRIKE</span>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative min-w-0 flex-1">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" aria-hidden />
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="client@example.com"
                  value={email}
                  disabled={busy}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (error) setError("");
                  }}
                  className={`${settingsInputClass} pl-9`}
                />
              </div>
              <button
                type="submit"
                disabled={busy || !email.trim()}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRightLeft className="h-3.5 w-3.5" />}
                <span>{busy ? "Передаём…" : "Передать копию"}</span>
              </button>
            </div>
          </label>
        </div>

        <div className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium leading-5 text-neutral-900">
                <span>Также перенести пиксели аналитики и уведомления (Telegram, Email)</span>
              </p>
              <p className="mt-1 flex items-start gap-1.5 text-[11.5px] leading-4 text-neutral-500">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden />
                <span>Привязка AI-агента и Google Таблиц всегда сбрасывается ради безопасности.</span>
              </p>
            </div>
            <div className="shrink-0 pt-0.5">
              <IconSwitch
                checked={includeIntegrations}
                label="Также перенести пиксели аналитики и уведомления"
                onChange={setIncludeIntegrations}
              />
            </div>
          </div>
        </div>

        {error ? (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            <span>{error}</span>
          </p>
        ) : null}

        {successEmail ? (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
            <span>{`Копия сайта передана пользователю ${successEmail}`}</span>
          </p>
        ) : null}
      </form>

      {showHistory && historyLoaded && history.length > 0 ? (
        <div className="border-t border-neutral-200/70 pt-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
            <span>История передач</span>
          </p>
          <ul className="space-y-1.5">
            {history.slice(0, 6).map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200/70 bg-white px-3 py-1.5 text-xs text-neutral-600"
              >
                <span className="min-w-0 truncate font-medium text-neutral-800">{item.toEmail}</span>
                <span className="shrink-0 text-[11px] text-neutral-400">
                  {item.includeIntegrations ? "с аналитикой · " : ""}
                  {formatTransferDate(item.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function TransferSiteModal({
  site,
  canTransfer = true,
  onClose,
}: {
  site: LandingListItem;
  canTransfer?: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 px-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-site-title"
        className="studio-ink w-full max-w-lg rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-[0_24px_64px_-24px_rgba(0,0,0,0.45)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600">
              <ArrowRightLeft className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 id="transfer-site-title" className="text-[17px] font-semibold tracking-tight text-zinc-950">
                <span>Передать копию сайта</span>
              </h2>
              <p className="truncate text-[13px] text-zinc-500">
                <span>{site.title}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Закрыть"
            className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">
          <TransferSiteForm siteId={site.id} siteTitle={site.title} canTransfer={canTransfer} />
        </div>
      </div>
    </div>
  );
}

function formatTransferDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
