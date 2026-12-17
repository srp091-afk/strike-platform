"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Sparkles, X } from "lucide-react";

export type SitesUpgradePrompt = {
  code: string;
  message: string;
  plan?: string;
  limit?: number;
  current?: number;
};

export function SitesUpgradeModal({
  prompt,
  onClose,
}: {
  prompt: SitesUpgradePrompt;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title =
    prompt.code === "PUBLISHED_LIMIT_REACHED"
      ? "Лимит опубликованных сайтов исчерпан"
      : prompt.code === "CUSTOM_DOMAIN_REQUIRES_PAID"
        ? "Подключение своего домена"
        : prompt.code === "TRANSFER_REQUIRES_AGENCY"
          ? "Передача сайтов по email — в Agency"
          : "Достигнут лимит сайтов на тарифе";

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 px-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sites-upgrade-title"
        className="studio-ink w-full max-w-md rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-[0_24px_64px_-24px_rgba(0,0,0,0.45)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-[#cf0234]">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <button
            type="button"
            aria-label="Закрыть"
            className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h2 id="sites-upgrade-title" className="mt-4 text-[17px] font-semibold tracking-tight text-zinc-950">
          <span>{title}</span>
        </h2>
        <p className="mt-2 text-[13.5px] leading-5 text-zinc-600">
          <span>{prompt.message}</span>
        </p>

        {typeof prompt.current === "number" && typeof prompt.limit === "number" ? (
          <div className="mt-4 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-600">
            <span>{`Использовано: ${prompt.current} из ${prompt.limit}`}</span>
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-50"
            onClick={onClose}
          >
            <span>Закрыть</span>
          </button>
          <Link
            href="/dashboard/billing?tab=sites"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#cf0234] px-4 text-[13px] font-semibold text-white transition hover:bg-[#b8022e]"
            onClick={onClose}
          >
            <span>Выбрать тариф Сайтов</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
