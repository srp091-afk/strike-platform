"use client";

import { ArrowUpRight, PhoneIncoming, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import type { CrmActiveCallItem } from "@/lib/crm/phase5-types";
import { localizeDefaultCrmLabel } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";

export function IncomingCallBanner({
  enabled,
  onOpenDeal,
}: {
  enabled: boolean;
  onOpenDeal: (dealId: string) => void;
}) {
  const { locale, t } = useI18n();
  const [calls, setCalls] = useState<CrmActiveCallItem[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;

    let stopped = false;
    let controller: AbortController | null = null;

    const poll = () => {
      if (stopped || inFlightRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;

      inFlightRef.current = true;
      controller = new AbortController();
      void crmFetch<{ telephonyEnabled: boolean; calls: CrmActiveCallItem[] }>(
        "/api/crm/telephony/active",
        { signal: controller.signal },
      )
        .then((res) => {
          if (!stopped) setCalls(res.calls ?? []);
        })
        .catch(() => {})
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    poll();
    const timer = window.setInterval(poll, 5000);
    const onVis = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
      controller?.abort();
    };
  }, [enabled]);

  if (!enabled) return null;
  const active = calls.find((c) => !dismissedIds.has(c.id));
  if (!active) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-24 right-6 z-[75] w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-zinc-800 bg-[#111113] p-4 text-white shadow-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#cf0234] opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#cf0234]" />
          </span>
          <PhoneIncoming className="h-3.5 w-3.5 text-zinc-300" />
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-zinc-300">
            {active.status === "answered"
              ? t("crm.drawer.incomingCallAnswered")
              : t("crm.drawer.incomingCallRinging")}
          </span>
        </div>

        <button
          type="button"
          aria-label={t("crm.drawer.incomingCallHide")}
          onClick={() => setDismissedIds((prev) => new Set(prev).add(active.id))}
          className="grid h-6 w-6 place-items-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2.5">
        <p className="truncate text-[15px] font-semibold text-white">
          <span>{active.contactName || active.callerNumber || t("crm.drawer.incomingCallUnknown")}</span>
        </p>
        {active.contactName && active.callerNumber ? (
          <p className="mt-0.5 text-[12.5px] text-zinc-400">{active.callerNumber}</p>
        ) : null}

        {active.dealTitle ? (
          <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5 text-[12px]">
            <p className="truncate font-medium text-zinc-200">
              <span>{active.dealTitle}</span>
            </p>
            {active.stageName ? (
              <p className="text-[11px] text-zinc-400">
                <span>
                  {t("crm.drawer.incomingCallStage", {
                    stage: localizeDefaultCrmLabel(active.stageName, locale),
                  })}
                </span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {active.dealId ? (
        <button
          type="button"
          onClick={() => onOpenDeal(active.dealId!)}
          className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[#cf0234] px-3 text-[12.5px] font-medium text-white hover:bg-[#b5022d]"
        >
          <span>{t("crm.drawer.incomingCallOpenDeal")}</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
