"use client";

import {
  ArrowUpRight,
  BarChart3,
  Bot,
  Filter,
  GitBranch,
  Link2,
  Mail,
  Megaphone,
  Radar,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { LeadsHubShell } from "@/components/leads/leads-hub-shell";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { LeadsHubPreviewModuleId } from "@/lib/leads/hub-modules";
import { cn } from "@/lib/utils";

type PreviewFeature = {
  icon: LucideIcon;
  title: string;
  description: string;
};

type PreviewMeta = {
  icon: LucideIcon;
  inDevelopment: boolean;
  ctaHref: string;
};

const MODULE_META: Record<LeadsHubPreviewModuleId, PreviewMeta> = {
  telegram: {
    icon: Send,
    inDevelopment: true,
    ctaHref: "/agents",
  },
  email: {
    icon: Mail,
    inDevelopment: true,
    ctaHref: "/funnels",
  },
  "google-ads": {
    icon: Megaphone,
    inDevelopment: false,
    ctaHref: "/funnels",
  },
  "query-scanner": {
    icon: Radar,
    inDevelopment: false,
    ctaHref: "/crm",
  },
};

export function LeadsModulePreview({ moduleId }: { moduleId: LeadsHubPreviewModuleId }) {
  const { dict } = useI18n();
  const meta = MODULE_META[moduleId];
  const HeaderIcon = meta.icon;
  const previews = dict.leadsHub.previews;

  let title = "";
  let description = "";
  let ctaHint = "";
  let ctaLabel = "";
  let features: PreviewFeature[] = [];

  if (moduleId === "telegram") {
    const copy = previews.telegram;
    title = copy.title;
    description = copy.description;
    ctaHint = copy.ctaHint;
    ctaLabel = copy.ctaLabel;
    features = [
      { icon: Users, title: copy.f1Title, description: copy.f1Desc },
      { icon: Send, title: copy.f2Title, description: copy.f2Desc },
      { icon: GitBranch, title: copy.f3Title, description: copy.f3Desc },
      { icon: Bot, title: copy.f4Title, description: copy.f4Desc },
    ];
  } else if (moduleId === "email") {
    const copy = previews.email;
    title = copy.title;
    description = copy.description;
    ctaHint = copy.ctaHint;
    ctaLabel = copy.ctaLabel;
    features = [
      { icon: Workflow, title: copy.f1Title, description: copy.f1Desc },
      { icon: Mail, title: copy.f2Title, description: copy.f2Desc },
      { icon: ShieldCheck, title: copy.f3Title, description: copy.f3Desc },
      { icon: BarChart3, title: copy.f4Title, description: copy.f4Desc },
    ];
  } else if (moduleId === "google-ads") {
    const copy = previews.googleAds;
    title = copy.title;
    description = copy.description;
    ctaHint = copy.ctaHint;
    ctaLabel = copy.ctaLabel;
    features = [
      { icon: Sparkles, title: copy.f1Title, description: copy.f1Desc },
      { icon: Link2, title: copy.f2Title, description: copy.f2Desc },
      { icon: SlidersHorizontal, title: copy.f3Title, description: copy.f3Desc },
    ];
  } else {
    const copy = previews.queryScanner;
    title = copy.title;
    description = copy.description;
    ctaHint = copy.ctaHint;
    ctaLabel = copy.ctaLabel;
    features = [
      { icon: Radar, title: copy.f1Title, description: copy.f1Desc },
      { icon: Filter, title: copy.f2Title, description: copy.f2Desc },
      { icon: Zap, title: copy.f3Title, description: copy.f3Desc },
    ];
  }

  const statusLabel = meta.inDevelopment ? dict.leadsHub.inProgressBadge : dict.leadsHub.soonBadge;

  return (
    <LeadsHubShell activeModule={moduleId}>
      <section className="mt-6 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-8">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-neutral-50 text-neutral-800">
            <HeaderIcon className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-neutral-50 px-2.5 py-1 text-[11px] font-medium leading-none text-neutral-600">
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                meta.inDevelopment ? "bg-[#cf0234]/75" : "bg-neutral-400",
              )}
              aria-hidden="true"
            />
            {statusLabel}
          </span>
        </div>

        <h2 className="mt-4 font-sans text-[20px] font-semibold leading-snug tracking-[-0.015em] text-neutral-900 sm:text-[22px]">
          {title}
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-500">{description}</p>

        <div
          className={cn(
            "mt-7 grid grid-cols-1 gap-3.5",
            features.length === 4 ? "sm:grid-cols-2" : "md:grid-cols-3",
          )}
        >
          {features.map((feature) => {
            const FeatureIcon = feature.icon;
            return (
              <div
                key={feature.title}
                className="rounded-xl border border-gray-200/90 bg-neutral-50/50 p-4 sm:p-5"
              >
                <div className="flex size-8 items-center justify-center rounded-lg border border-gray-200/80 bg-[#ffffff] text-neutral-700">
                  <FeatureIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <h3 className="mt-3 font-sans text-[14px] font-semibold leading-snug text-neutral-900">
                  {feature.title}
                </h3>
                <p className="mt-1.5 text-[13px] leading-5 text-neutral-500">{feature.description}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-7 flex flex-col gap-3 border-t border-gray-200/80 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] leading-5 text-neutral-500">{ctaHint}</p>
          <Link
            href={meta.ctaHref}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all duration-150 hover:border-gray-300 hover:bg-neutral-50"
          >
            <span>{ctaLabel}</span>
            <ArrowUpRight className="size-3.5 shrink-0 text-neutral-500" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </LeadsHubShell>
  );
}
