"use client";

import { ArrowRight, Check, Globe, Loader2, Sparkles } from "lucide-react";
import { useState, type CSSProperties, type MouseEvent } from "react";

import { SitesPlansShowcase, type SitesBillingStatus } from "@/components/billing/sites-plans-showcase";
import {
  AGENTS_INCLUDED_SITES_BONUS,
  BUNDLE,
  BUNDLE_SAVING,
  MODULE_BLURBS,
  MODULE_LABELS,
  MODULE_ORDER,
  TIERS,
  planKey,
  type Lang,
  type ModuleId,
  type Tier,
} from "@/lib/billing-catalog";
import { cn } from "@/lib/utils";

export type PlansTheme = "dark" | "light";

export type CurrentPlans = { agents: string; smm: string; ads: string; sites: string; bundle: boolean };

const UI = {
  perMonth: { ru: "/мес", en: "/mo" },
  popular: { ru: "Популярный", en: "Most popular" },
  choose: { ru: "Выбрать", en: "Choose" },
  soon: { ru: "Скоро", en: "Soon" },
  beta: {
    ru: "Этот модуль сейчас в закрытом бета-тестировании и скоро станет доступен для подключения.",
    en: "This module is in closed beta and will be available to subscribe soon.",
  },
  current: { ru: "Текущий тариф", en: "Current plan" },
  billed: { ru: "Ежемесячно · отмена в любой момент", en: "Monthly · cancel any time" },
  promo: { ru: "Есть промокод? Его можно ввести на этапе оплаты.", en: "Have a promo code? You can enter it at checkout." },
} as const;

/**
 * Токены оформления: тёмный лендинг и светлый портал.
 * Используются явные `#ffffff` и шкала `neutral-*` (без инвертируемых утилит портала),
 * поэтому тёмная тема `/pricing` и светлый портал `/dashboard/billing` выглядят предсказуемо.
 */
const THEMES = {
  dark: {
    tabsWrap: "border-[#ffffff]/10 bg-[#ffffff]/5",
    tabActive: "bg-[#ffffff] text-[#000000]",
    tabIdle: "text-neutral-400 hover:text-[#ffffff]",
    card: "bg-[#0a0a0a]/90",
    cardRing: "bg-[#ffffff]/10",
    cardRingHot: "bg-gradient-to-b from-[#ffffff]/50 via-indigo-300/30 to-[#ffffff]/5 shadow-[0_0_80px_-20px_rgba(129,140,248,0.65)]",
    title: "text-[#ffffff]",
    muted: "text-neutral-400",
    faint: "text-neutral-500",
    divider: "border-[#ffffff]/[0.08]",
    feature: "text-neutral-300",
    check: "bg-[#ffffff]/10 text-neutral-200",
    checkHot: "bg-indigo-400/20 text-indigo-200",
    badge: "bg-[#ffffff] text-[#000000]",
    btnPrimary: "bg-strike text-[#ffffff] shadow-[0_0_30px_-6px_rgba(207,2,52,0.45)] hover:bg-[#b5022d]",
    btnSecondary: "border border-[#ffffff]/15 bg-[#ffffff]/5 text-[#ffffff] hover:border-[#ffffff]/30 hover:bg-[#ffffff]/10",
    btnCurrent: "border border-rose-400/30 bg-rose-500/10 text-rose-300",
    btnSoon: "cursor-not-allowed border border-[#ffffff]/10 bg-[#ffffff]/5 text-neutral-500",
    notice: "border-[#ffffff]/10 bg-[#ffffff]/5 text-neutral-300",
    bonusEyebrow: "text-[#ffffff]/45",
    bonusTitle: "text-[#ffffff]",
    bonusDetail: "text-[#ffffff]/55",
    bonusIcon: "text-[#ffffff]",
    bonusIconHot: "text-strike",
  },
  light: {
    tabsWrap: "border-neutral-200 bg-neutral-100/80",
    tabActive: "bg-[#ffffff] text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-950/[0.05]",
    tabIdle: "text-neutral-500 hover:text-neutral-900",
    card: "bg-[#ffffff]",
    cardRing: "bg-neutral-200",
    cardRingHot: "bg-strike",
    title: "text-neutral-950",
    muted: "text-neutral-500",
    faint: "text-neutral-400",
    divider: "border-neutral-100",
    feature: "text-neutral-700",
    check: "bg-neutral-100 text-neutral-600",
    checkHot: "bg-rose-50 text-strike",
    badge: "bg-strike text-[#ffffff]",
    btnPrimary: "bg-strike text-[#ffffff] hover:bg-[#b5022d]",
    btnSecondary: "bg-neutral-950 text-[#ffffff] hover:bg-neutral-800",
    btnCurrent: "border border-rose-200 bg-rose-50 text-strike",
    btnSoon: "cursor-not-allowed border border-neutral-200 bg-neutral-100 text-neutral-400",
    notice: "border-neutral-200 bg-neutral-50 text-neutral-600",
    bonusEyebrow: "text-neutral-400",
    bonusTitle: "text-neutral-900",
    bonusDetail: "text-neutral-500",
    bonusIcon: "text-neutral-900",
    bonusIconHot: "text-strike",
  },
} as const;

function trackPointer(event: MouseEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--mx", `${event.clientX - box.left}px`);
  event.currentTarget.style.setProperty("--my", `${event.clientY - box.top}px`);
}

/**
 * Модульная витрина тарифов с табами: AI-Агенты, SMM-Студия, Ads, Сайты, Бандл.
 * Одинаковые данные для тёмного лендинга и светлого кабинета, отличаются только токены цвета.
 */
export function ModularPlans({
  theme,
  lang = "ru",
  current,
  sitesStatus,
  initialModule = "agents",
  onActiveChange,
  onSelect,
  pendingKey,
  unavailableModules = [],
}: {
  theme: PlansTheme;
  lang?: Lang;
  current?: CurrentPlans;
  sitesStatus?: SitesBillingStatus;
  initialModule?: ModuleId;
  onActiveChange?: (id: ModuleId) => void;
  onSelect: (key: string) => void;
  pendingKey?: string | null;
  unavailableModules?: readonly ModuleId[];
}) {
  const [active, setActive] = useState<ModuleId>(initialModule);
  const th = THEMES[theme];
  const unavailable = active !== "sites" && unavailableModules.includes(active);

  function switchTab(id: ModuleId) {
    setActive(id);
    onActiveChange?.(id);
  }

  return (
    <div>
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label={lang === "ru" ? "Модули" : "Modules"}
          className={cn("flex max-w-full flex-wrap justify-center gap-1 rounded-2xl border p-1", th.tabsWrap)}
        >
          {MODULE_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active === id}
              onClick={() => switchTab(id)}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 font-sans text-sm font-medium transition-all",
                active === id ? th.tabActive : th.tabIdle,
              )}
            >
              {id === "bundle" ? <Sparkles className="size-3.5 text-strike" strokeWidth={2.25} /> : null}
              <span>{MODULE_LABELS[id][lang]}</span>
            </button>
          ))}
        </div>
      </div>

      {active === "sites" ? (
        <div className="mt-7">
          <SitesPlansShowcase
            theme={theme}
            lang={lang}
            currentStatus={sitesStatus}
            pendingKey={pendingKey}
            onSelect={onSelect}
          />
        </div>
      ) : (
        <>
          <p className={cn("mx-auto mt-5 max-w-xl text-center font-sans text-sm leading-relaxed", th.muted)}>
            <span>{MODULE_BLURBS[active][lang]}</span>
          </p>
          {unavailable ? (
            <p className={cn("mx-auto mt-4 max-w-2xl rounded-xl border px-4 py-3 text-center font-sans text-sm", th.notice)}>
              <span>{UI.beta[lang]}</span>
            </p>
          ) : null}

          {active === "bundle" ? (
            <div className="mx-auto mt-8 max-w-md">
              <PlanCard
                module="bundle"
                tier={BUNDLE}
                theme={theme}
                lang={lang}
                hot
                badge={BUNDLE_SAVING[lang]}
                isCurrent={Boolean(current?.bundle)}
                pending={pendingKey === "bundle"}
                comingSoon={unavailable}
                onSelect={onSelect}
              />
            </div>
          ) : (
            <div
              className={cn(
                "mt-8 grid items-stretch gap-5",
                TIERS[active].length === 2 ? "mx-auto max-w-3xl md:grid-cols-2" : "lg:grid-cols-3",
              )}
            >
              {TIERS[active].map((tier) => (
                <PlanCard
                  key={tier.id}
                  module={active}
                  tier={tier}
                  theme={theme}
                  lang={lang}
                  hot={Boolean(tier.popular)}
                  badge={tier.popular ? UI.popular[lang] : undefined}
                  isCurrent={current ? !current.bundle && current[active] === tier.id : false}
                  pending={pendingKey === planKey(active, tier.id)}
                  comingSoon={unavailable}
                  onSelect={onSelect}
                />
              ))}
            </div>
          )}

          {!unavailable ? (
            <p className={cn("mt-5 text-center font-sans text-xs", th.faint)}>
              <span>{UI.promo[lang]}</span>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function PlanCard({
  module,
  tier,
  theme,
  lang,
  hot,
  badge,
  isCurrent,
  pending,
  comingSoon = false,
  onSelect,
}: {
  module: ModuleId;
  tier: Tier;
  theme: PlansTheme;
  lang: Lang;
  hot: boolean;
  badge?: string;
  isCurrent: boolean;
  pending: boolean;
  comingSoon?: boolean;
  onSelect: (key: string) => void;
}) {
  const th = THEMES[theme];
  const key = planKey(module, tier.id);
  const showIncludedSitesBonus = module === "agents";

  return (
    <div
      onMouseMove={theme === "dark" ? trackPointer : undefined}
      style={{ "--mx": "50%", "--my": "0%" } as CSSProperties}
      className={cn(
        "group relative h-full rounded-2xl p-px transition-transform duration-300 ease-out hover:-translate-y-0.5",
        hot ? th.cardRingHot : th.cardRing,
      )}
    >
      {theme === "dark" ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-300 group-hover:opacity-100"
          style={{ background: "radial-gradient(320px circle at var(--mx) var(--my), rgba(165,180,252,0.7), transparent 70%)" }}
        />
      ) : null}
      <div className={cn("relative flex h-full flex-col rounded-[15px] p-6 sm:p-7", th.card, theme === "light" && "shadow-xs")}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={cn("font-sans text-lg font-semibold tracking-[-0.015em]", th.title)}>
            <span>{tier.name}</span>
          </h3>
          {badge ? (
            <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 font-sans text-[11px] font-semibold tracking-wide", th.badge)}>
              <span>{badge}</span>
            </span>
          ) : null}
        </div>

        {tier.tagline ? (
          <p className={cn("mt-2 min-h-[38px] font-sans text-xs leading-5", th.muted)}>
            <span>{tier.tagline[lang]}</span>
          </p>
        ) : null}

        <div className="mt-5 flex items-baseline gap-1.5">
          <span className={cn("font-sans text-[36px] font-semibold leading-none tracking-[-0.035em] tabular-nums", th.title)}>
            ${tier.price}
          </span>
          <span className={cn("font-sans text-sm", th.faint)}>
            <span>{UI.perMonth[lang]}</span>
          </span>
        </div>
        <p className={cn("mt-2 font-sans text-xs", th.faint)}>
          <span>{UI.billed[lang]}</span>
        </p>

        <button
          type="button"
          disabled={comingSoon || isCurrent || pending}
          aria-current={isCurrent ? "true" : undefined}
          onClick={() => {
            if (!comingSoon) onSelect(key);
          }}
          className={cn(
            "mt-6 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-sans text-sm font-semibold transition-all duration-200 active:scale-[0.98] disabled:cursor-not-allowed",
            comingSoon ? th.btnSoon : isCurrent ? th.btnCurrent : hot ? th.btnPrimary : th.btnSecondary,
            !isCurrent && !comingSoon && "disabled:opacity-60",
          )}
        >
          {comingSoon ? null : pending ? <Loader2 className="size-4 animate-spin" /> : isCurrent ? <Check className="size-4" strokeWidth={2.5} /> : null}
          <span>
            {comingSoon ? UI.soon[lang] : isCurrent ? UI.current[lang] : `${UI.choose[lang]} ${tier.name}`}
          </span>
          {!comingSoon && !isCurrent && !pending ? <ArrowRight className="size-4" strokeWidth={2} /> : null}
        </button>

        <ul className={cn("mt-6 flex-1 space-y-3 border-t pt-5 font-sans text-sm", th.divider)}>
          {tier.features.map((feature) => (
            <li key={feature.ru} className={cn("flex items-start gap-3", th.feature)}>
              <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full", hot ? th.checkHot : th.check)}>
                <Check className="size-3" strokeWidth={3} />
              </span>
              <span className="leading-snug">{feature[lang]}</span>
            </li>
          ))}
        </ul>

        {showIncludedSitesBonus ? (
          <div className={cn("mt-5 border-t pt-4", th.divider)}>
            <p className={cn("font-sans text-[11px] font-medium uppercase tracking-[0.06em]", th.bonusEyebrow)}>
              <span>{AGENTS_INCLUDED_SITES_BONUS.eyebrow[lang]}</span>
            </p>
            <div className="mt-2.5 flex items-start gap-3">
              <span className="mt-0.5 grid size-5 shrink-0 place-items-center">
                <Globe
                  className={cn("size-[15px]", hot ? th.bonusIconHot : th.bonusIcon)}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </span>
              <div className="min-w-0">
                <p className={cn("font-sans text-sm font-medium leading-snug", th.bonusTitle)}>
                  <span>{AGENTS_INCLUDED_SITES_BONUS.title[lang]}</span>
                </p>
                <p className={cn("mt-0.5 font-sans text-xs leading-snug", th.bonusDetail)}>
                  <span>{AGENTS_INCLUDED_SITES_BONUS.detail[lang]}</span>
                </p>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
