"use client";

import { Mail, Megaphone, MessageCircle, Radar, Send } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType, ReactNode } from "react";

import { MetaLoopIcon } from "@/components/leads/meta-ads/meta-loop-icon";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  LEADS_HUB_MODULES,
  resolveActiveLeadsModule,
  type LeadsHubModuleId,
} from "@/lib/leads/hub-modules";
import { cn } from "@/lib/utils";

type TabIconComponent = ComponentType<{
  className?: string;
  strokeWidth?: number | string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

const MODULE_ICONS: Record<LeadsHubModuleId, TabIconComponent> = {
  "meta-ads": MetaLoopIcon,
  whatsapp: MessageCircle,
  telegram: Send,
  email: Mail,
  "google-ads": Megaphone,
  "query-scanner": Radar,
};

export function LeadsHubShell({
  activeModule,
  action,
  whatsappCount,
  subtitle,
  children,
}: {
  activeModule?: LeadsHubModuleId;
  action?: ReactNode;
  whatsappCount?: number | null;
  subtitle?: string;
  children: ReactNode;
}) {
  const { dict } = useI18n();
  const pathname = usePathname();
  const current = activeModule ?? resolveActiveLeadsModule(pathname);

  const tabLabels: Record<LeadsHubModuleId, string> = {
    whatsapp: dict.leadsHub.tabs.whatsapp,
    telegram: dict.leadsHub.tabs.telegram,
    email: dict.leadsHub.tabs.email,
    "meta-ads": dict.leadsHub.tabs.metaAds,
    "google-ads": dict.leadsHub.tabs.googleAds,
    "query-scanner": dict.leadsHub.tabs.queryScanner,
  };

  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
            {dict.leadsHub.eyebrow}
          </p>
          <h1 className="mt-1 font-sans text-[26px] font-semibold leading-snug tracking-[-0.015em] text-neutral-900">
            {dict.leadsHub.title}
          </h1>
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </header>

      <nav
        aria-label={dict.leadsHub.tabsAria}
        className="mt-6 flex items-end gap-6 overflow-x-auto border-b border-neutral-200/80 scrollbar-none sm:gap-7"
      >
        {LEADS_HUB_MODULES.map((mod) => {
          const Icon = MODULE_ICONS[mod.icon];
          const isActive = current === mod.id;
          const isComingSoon = mod.status === "coming_soon";
          const showCount = mod.id === "whatsapp" && typeof whatsappCount === "number" && whatsappCount > 0;

          return (
            <Link
              key={mod.id}
              href={mod.href}
              prefetch
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap pb-3 text-[14.5px] font-medium tracking-[-0.01em] outline-none transition-colors focus-visible:text-neutral-900",
                isActive ? "text-neutral-900" : "text-neutral-500 hover:text-neutral-900",
              )}
            >
              <Icon
                className={cn(
                  "size-4 shrink-0 transition-colors",
                  isActive ? "text-strike" : "text-neutral-400",
                )}
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span>{tabLabels[mod.id]}</span>
              {showCount ? (
                <span
                  className={cn(
                    "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none tabular-nums transition-colors",
                    isActive ? "bg-neutral-200/80 text-neutral-800" : "bg-neutral-100 text-neutral-500",
                  )}
                >
                  {whatsappCount}
                </span>
              ) : null}
              {isComingSoon ? (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[10px] font-medium uppercase leading-none tracking-[0.04em] transition-colors",
                    isActive ? "bg-neutral-200/80 text-neutral-700" : "bg-neutral-100 text-neutral-500",
                  )}
                >
                  {dict.leadsHub.soonBadge}
                </span>
              ) : null}
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-neutral-900"
                />
              ) : null}
            </Link>
          );
        })}
      </nav>

      {subtitle ? <p className="mt-5 max-w-2xl text-sm leading-6 text-neutral-500">{subtitle}</p> : null}

      {children}
    </div>
  );
}
