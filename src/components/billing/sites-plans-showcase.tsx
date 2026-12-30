"use client";

import { ArrowRight, Check, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";

import type { Lang } from "@/lib/billing-catalog";
import {
  PAID_SITES_PLAN_IDS,
  resolveFreeSitesLeadLimit,
  SITES_PLANS,
  SITES_SHARED_BASE_FEATURES,
  sitesCheckoutKey,
  sitesPlanPrice,
  type BillingInterval,
  type PaidSitesPlanId,
  type SitesPlanId,
  type SitesTierSource,
} from "@/lib/billing/sites-plans";
import { cn } from "@/lib/utils";

export type SitesBillingStatus = {
  plan: SitesPlanId;
  sitesTierSource?: SitesTierSource;
  purchasedPlan?: SitesPlanId;
  isBundleActive: boolean;
  renewsAt: string | null;
  totalSites: number;
  maxSites: number;
  totalLeads: number;
  freeLeadLimit?: number;
};

export function SitesPlansShowcase({
  theme,
  lang = "ru",
  currentStatus,
  showFreeCard = false,
  pendingKey,
  onSelect,
  onSelectFree,
  onSwitchToBundle,
}: {
  theme: "light" | "dark";
  lang?: Lang;
  currentStatus?: SitesBillingStatus;
  showFreeCard?: boolean;
  pendingKey?: string | null;
  onSelect: (checkoutKey: string) => void;
  onSelectFree?: () => void;
  onSwitchToBundle?: () => void;
}) {
  const [interval, setInterval] = useState<BillingInterval>("monthly");
  const isDark = theme === "dark";

  const statusSpec = currentStatus ? SITES_PLANS[currentStatus.plan] : null;
  const freeLeadLimit = resolveFreeSitesLeadLimit(currentStatus?.freeLeadLimit);
  const freeLeadsCount = currentStatus ? Math.min(freeLeadLimit, currentStatus.totalLeads) : 0;
  const freeSitesPct = currentStatus
    ? Math.min(100, Math.round((currentStatus.totalSites / Math.max(1, currentStatus.maxSites)) * 100))
    : 0;
  const freeLeadsPct = currentStatus
    ? freeLeadLimit === 0
      ? 100
      : Math.min(100, Math.round((freeLeadsCount / freeLeadLimit) * 100))
    : 0;
  const formattedRenew = currentStatus?.renewsAt ? formatShortDate(currentStatus.renewsAt) : "";
  const includedInAgents = currentStatus?.sitesTierSource === "included_in_agents";

  return (
    <div className="space-y-6">
      {currentStatus && statusSpec ? (
        <div
          className={cn(
            "rounded-2xl border p-4 sm:px-5",
            isDark
              ? "border-[#ffffff]/10 bg-[#ffffff]/[0.04] text-neutral-200"
              : "studio-ink border-neutral-200/90 bg-[#ffffff] text-neutral-900 shadow-xs",
          )}
        >
          {currentStatus.plan === "free" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("font-sans text-sm font-semibold", isDark ? "text-[#ffffff]" : "text-neutral-950")}>
                    <span>{lang === "ru" ? "Бесплатный старт" : "Free start"}</span>
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 font-sans text-[11px] font-medium",
                      isDark ? "bg-[#ffffff]/10 text-neutral-300" : "bg-neutral-100 text-neutral-600",
                    )}
                  >
                    <span>{lang === "ru" ? "Текущий план" : "Current plan"}</span>
                  </span>
                </div>
                <p className={cn("font-sans text-xs", isDark ? "text-neutral-400" : "text-neutral-500")}>
                  <span>
                    {lang === "ru"
                      ? `Бесплатный старт · Сайтов: ${currentStatus.totalSites}/${currentStatus.maxSites} · Бесплатных заявок: ${freeLeadsCount}/${freeLeadLimit}`
                      : `Free start · Sites: ${currentStatus.totalSites}/${currentStatus.maxSites} · Free leads: ${freeLeadsCount}/${freeLeadLimit}`}
                  </span>
                </p>
              </div>
              <div className="grid w-full gap-2.5 sm:w-80 sm:grid-cols-2">
                <div>
                  <div className={cn("mb-1 flex justify-between font-sans text-[11px]", isDark ? "text-neutral-400" : "text-neutral-500")}>
                    <span>{lang === "ru" ? "Сайты" : "Sites"}</span>
                    <span className="tabular-nums">{`${currentStatus.totalSites}/${currentStatus.maxSites}`}</span>
                  </div>
                  <div className={cn("h-1.5 overflow-hidden rounded-full", isDark ? "bg-[#ffffff]/10" : "bg-neutral-100")}>
                    <div className="h-full rounded-full bg-neutral-900 transition-all" style={{ width: `${freeSitesPct}%` }} />
                  </div>
                </div>
                <div>
                  <div className={cn("mb-1 flex justify-between font-sans text-[11px]", isDark ? "text-neutral-400" : "text-neutral-500")}>
                    <span>{lang === "ru" ? "Заявки Free" : "Free leads"}</span>
                    <span className="tabular-nums">{`${freeLeadsCount}/${freeLeadLimit}`}</span>
                  </div>
                  <div className={cn("h-1.5 overflow-hidden rounded-full", isDark ? "bg-[#ffffff]/10" : "bg-neutral-100")}>
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        currentStatus.totalLeads >= freeLeadLimit ? "bg-[#cf0234]" : "bg-emerald-600",
                      )}
                      style={{ width: `${freeLeadsPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-sans text-xs font-semibold text-emerald-700">
                  <span>{lang === "ru" ? `План: ${statusSpec.name}` : `Plan: ${statusSpec.name}`}</span>
                </span>
                {includedInAgents ? (
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 font-sans text-xs font-medium",
                      isDark
                        ? "border-[#ffffff]/15 bg-[#ffffff]/10 text-neutral-200"
                        : "border-neutral-200 bg-neutral-50 text-neutral-700",
                    )}
                  >
                    <span>
                      {lang === "ru"
                        ? "Включено в тариф AI-Агентов"
                        : "Included in AI Agents plan"}
                    </span>
                  </span>
                ) : null}
                {currentStatus.isBundleActive ? (
                  <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 font-sans text-xs font-medium text-[#cf0234]">
                    <span>{lang === "ru" ? "Включено в STRIKE Business" : "Included in STRIKE Business"}</span>
                  </span>
                ) : null}
                <span className={cn("font-sans text-xs tabular-nums", isDark ? "text-neutral-400" : "text-neutral-600")}>
                  <span>
                    {lang === "ru"
                      ? `Сайтов: ${currentStatus.totalSites}/${currentStatus.maxSites} · Заявки: безлимит`
                      : `Sites: ${currentStatus.totalSites}/${currentStatus.maxSites} · Leads: unlimited`}
                  </span>
                </span>
              </div>
              {formattedRenew ? (
                <span className={cn("font-sans text-xs tabular-nums", isDark ? "text-neutral-400" : "text-neutral-500")}>
                  <span>{lang === "ru" ? `Продление: ${formattedRenew}` : `Renews: ${formattedRenew}`}</span>
                </span>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      <div className="flex justify-center">
        <div
          role="radiogroup"
          aria-label={lang === "ru" ? "Период оплаты" : "Billing interval"}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border p-1",
            isDark ? "border-[#ffffff]/10 bg-[#ffffff]/[0.05]" : "border-neutral-200 bg-neutral-100/90",
          )}
        >
          <button
            type="button"
            role="radio"
            aria-checked={interval === "monthly"}
            onClick={() => setInterval("monthly")}
            className={cn(
              "cursor-pointer rounded-full px-4 py-1.5 font-sans text-xs font-semibold transition-all",
              interval === "monthly"
                ? isDark
                  ? "bg-[#ffffff] text-[#000000] shadow-xs"
                  : "bg-[#ffffff] text-neutral-950 shadow-xs"
                : isDark
                  ? "text-neutral-400 hover:text-[#ffffff]"
                  : "text-neutral-600 hover:text-neutral-950",
            )}
          >
            <span>{lang === "ru" ? "Ежемесячно" : "Monthly"}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={interval === "yearly"}
            onClick={() => setInterval("yearly")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 font-sans text-xs font-semibold transition-all",
              interval === "yearly"
                ? isDark
                  ? "bg-[#ffffff] text-[#000000] shadow-xs"
                  : "bg-[#ffffff] text-neutral-950 shadow-xs"
                : isDark
                  ? "text-neutral-400 hover:text-[#ffffff]"
                  : "text-neutral-600 hover:text-neutral-950",
            )}
          >
            <span>{lang === "ru" ? "Ежегодно" : "Yearly"}</span>
            <span className="rounded-full bg-[#cf0234] px-1.5 py-0.5 font-sans text-[10px] font-bold leading-none text-[#ffffff]">
              <span>-20%</span>
            </span>
          </button>
        </div>
      </div>

      <div
        className={cn(
          "grid items-stretch gap-5",
          showFreeCard ? "md:grid-cols-2 xl:grid-cols-4" : "lg:grid-cols-3",
        )}
      >
        {showFreeCard ? (
          <div
            className={cn(
              "flex h-full flex-col rounded-2xl border p-6 transition-transform duration-300 hover:-translate-y-0.5",
              isDark
                ? "border-[#ffffff]/10 bg-[#0b0b0f] text-neutral-100"
                : "studio-ink border-neutral-200 bg-[#ffffff] text-neutral-900 shadow-xs",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className={cn("font-sans text-lg font-semibold tracking-[-0.015em]", isDark ? "text-[#ffffff]" : "text-neutral-950")}>
                <span>Free (Старт)</span>
              </h3>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 font-sans text-[11px] font-medium",
                  isDark ? "bg-[#ffffff]/10 text-neutral-300" : "bg-neutral-100 text-neutral-600",
                )}
              >
                <span>{lang === "ru" ? "Без карты" : "No card"}</span>
              </span>
            </div>
            <p className={cn("mt-2 min-h-[38px] font-sans text-xs leading-5", isDark ? "text-neutral-400" : "text-neutral-500")}>
              <span>{SITES_PLANS.free.tagline[lang]}</span>
            </p>
            <div className="mt-5 flex items-baseline gap-1.5">
              <span className={cn("font-sans text-[36px] font-semibold leading-none tracking-[-0.035em] tabular-nums", isDark ? "text-[#ffffff]" : "text-neutral-950")}>
                $0
              </span>
              <span className="font-sans text-xs text-neutral-400">
                <span>{lang === "ru" ? "/ навсегда" : "/ forever"}</span>
              </span>
            </div>
            <p className="mt-2 min-h-[18px] font-sans text-xs text-neutral-400">
              <span>{lang === "ru" ? "10 бесплатных заявок включены" : "10 free leads included"}</span>
            </p>
            <button
              type="button"
              onClick={onSelectFree}
              className={cn(
                "mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-2.5 font-sans text-sm font-semibold transition",
                isDark
                  ? "border-[#ffffff]/15 bg-[#ffffff]/[0.04] text-[#ffffff] hover:border-[#ffffff]/30 hover:bg-[#ffffff]/10"
                  : "border-neutral-200 bg-[#ffffff] text-neutral-900 hover:bg-neutral-50",
              )}
            >
              <span>{lang === "ru" ? "Начать бесплатно" : "Start free"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <ul className={cn("mt-6 grid gap-2.5 border-t pt-5 font-sans text-[13px]", isDark ? "border-[#ffffff]/10" : "border-neutral-100")}>
              {SITES_PLANS.free.features.map((feature) => (
                <li key={feature.ru} className={cn("flex items-start gap-2.5", isDark ? "text-neutral-300" : "text-neutral-700")}>
                  <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full", isDark ? "bg-[#ffffff]/10 text-neutral-200" : "bg-neutral-100 text-neutral-600")}>
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                  <span>{feature[lang]}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {PAID_SITES_PLAN_IDS.map((planId: PaidSitesPlanId) => {
          const spec = SITES_PLANS[planId];
          const price = sitesPlanPrice(planId, interval);
          const checkoutKey = sitesCheckoutKey(planId, interval);
          const hot = Boolean(spec.popular);
          const isIncludedStarter = Boolean(
            planId === "starter" && currentStatus?.sitesTierSource === "included_in_agents",
          );
          const isCurrent = Boolean(
            currentStatus &&
              !currentStatus.isBundleActive &&
              !isIncludedStarter &&
              currentStatus.plan === planId,
          );
          const pending = pendingKey === checkoutKey;

          return (
            <div
              key={planId}
              className={cn(
                "relative flex h-full flex-col rounded-2xl p-px transition-transform duration-300 hover:-translate-y-0.5",
                hot
                  ? isDark
                    ? "bg-gradient-to-b from-[#cf0234]/80 via-[#cf0234]/35 to-[#ffffff]/10 shadow-[0_0_64px_-22px_rgba(207,2,52,0.5)]"
                    : "bg-[#cf0234] shadow-[0_18px_40px_-24px_rgba(207,2,52,0.45)]"
                  : isDark
                    ? "bg-[#ffffff]/10"
                    : "bg-neutral-200/90",
              )}
            >
              <div
                className={cn(
                  "flex h-full flex-col rounded-[15px] p-6",
                  isDark ? "bg-[#0a0a0d] text-neutral-100" : "studio-ink bg-[#ffffff] text-neutral-900",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className={cn("font-sans text-lg font-semibold tracking-[-0.015em]", isDark ? "text-[#ffffff]" : "text-neutral-950")}>
                    <span>{spec.name}</span>
                  </h3>
                  {spec.badge ? (
                    <span className="shrink-0 rounded-full bg-[#cf0234] px-2.5 py-0.5 font-sans text-[11px] font-semibold tracking-wide text-[#ffffff]">
                      <span>{spec.badge[lang]}</span>
                    </span>
                  ) : null}
                </div>

                <p className={cn("mt-2 min-h-[38px] font-sans text-xs leading-5", isDark ? "text-neutral-400" : "text-neutral-500")}>
                  <span>{spec.tagline[lang]}</span>
                </p>

                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className={cn("font-sans text-[36px] font-semibold leading-none tracking-[-0.035em] tabular-nums", isDark ? "text-[#ffffff]" : "text-neutral-950")}>
                    ${price.monthlyEquivalentUsd}
                  </span>
                  <span className={cn("font-sans text-xs", isDark ? "text-neutral-400" : "text-neutral-500")}>
                    <span>{lang === "ru" ? "/ мес" : "/ mo"}</span>
                  </span>
                </div>

                <p className={cn("mt-2 min-h-[18px] font-sans text-xs", isDark ? "text-neutral-400" : "text-neutral-500")}>
                  <span>
                    {interval === "yearly"
                      ? lang === "ru"
                        ? `$${price.billedTotalUsd} / год · экономия 20%`
                        : `$${price.billedTotalUsd} / year · save 20%`
                      : lang === "ru"
                        ? "Ежемесячно · отмена в любой момент"
                        : "Monthly · cancel any time"}
                  </span>
                </p>

                {isIncludedStarter ? (
                  <div
                    role="status"
                    className={cn(
                      "mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 font-sans text-[13px] font-semibold",
                      isDark
                        ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800",
                    )}
                  >
                    <Check className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                    <span>
                      {lang === "ru"
                        ? "Включено в тариф AI-Агентов"
                        : "Included in AI Agents plan"}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isCurrent || pending}
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => onSelect(checkoutKey)}
                    className={cn(
                      "mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-sans text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed",
                      isCurrent
                        ? isDark
                          ? "border border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                          : "border border-emerald-200 bg-emerald-50 text-emerald-700"
                        : hot
                          ? "bg-[#cf0234] text-[#ffffff] shadow-[0_6px_22px_-8px_rgba(207,2,52,0.7)] hover:bg-[#b5022d]"
                          : isDark
                            ? "border border-[#ffffff]/15 bg-[#ffffff]/[0.04] text-[#ffffff] hover:border-[#ffffff]/30 hover:bg-[#ffffff]/10"
                            : "bg-neutral-950 text-[#ffffff] hover:bg-neutral-800",
                      !isCurrent && "disabled:opacity-60",
                    )}
                  >
                    {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : isCurrent ? <Check className="h-4 w-4" /> : null}
                    <span>
                      {isCurrent
                        ? lang === "ru"
                          ? "Текущий тариф"
                          : "Current plan"
                        : lang === "ru"
                          ? `Выбрать ${spec.name}`
                          : `Choose ${spec.name}`}
                    </span>
                    {!isCurrent && !pending ? <ArrowRight className="h-4 w-4" /> : null}
                  </button>
                )}

                {!currentStatus && planId === "starter" ? (
                  <p className={cn("mt-2.5 text-center font-sans text-[11.5px]", isDark ? "text-neutral-400" : "text-neutral-500")}>
                    <span>
                      {lang === "ru"
                        ? "Уже включено в любой платный тариф AI-Агентов"
                        : "Already included in any paid AI Agents plan"}
                    </span>
                  </p>
                ) : null}

                <ul className={cn("mt-6 grid gap-2.5 border-t pt-5 font-sans text-[13px]", isDark ? "border-[#ffffff]/10" : "border-neutral-100")}>
                  {spec.features.map((feature) => (
                    <li key={feature.ru} className={cn("flex items-start gap-2.5", isDark ? "text-neutral-300" : "text-neutral-700")}>
                      <span
                        className={cn(
                          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full",
                          hot
                            ? isDark
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-rose-50 text-[#cf0234]"
                            : isDark
                              ? "bg-[#ffffff]/10 text-neutral-300"
                              : "bg-neutral-100 text-neutral-600",
                        )}
                      >
                        <Check className="size-2.5" strokeWidth={3} />
                      </span>
                      <span>{feature[lang]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </div>

      <div
        className={cn(
          "flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-center font-sans text-xs",
          isDark
            ? "border-[#ffffff]/10 bg-[#ffffff]/[0.03] text-neutral-300"
            : "border-neutral-200/80 bg-neutral-50 text-neutral-600",
        )}
      >
        <ShieldCheck className={cn("h-4 w-4 shrink-0", isDark ? "text-neutral-300" : "text-neutral-500")} />
        <span>{SITES_SHARED_BASE_FEATURES[lang]}</span>
      </div>

      {onSwitchToBundle ? (
        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-neutral-800 bg-neutral-950 p-5 text-[#ffffff] sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#cf0234]/20 text-[#ff4d79]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <p className="font-sans text-sm font-semibold text-[#ffffff]">
                <span>
                  {lang === "ru"
                    ? "Хотите, чтобы AI-агент сам писал каждому лиду с сайта в WhatsApp через 10 секунд?"
                    : "Want an AI agent to message every website lead on WhatsApp in 10 seconds?"}
                </span>
              </p>
              <p className="mt-0.5 font-sans text-xs text-neutral-400">
                <span>
                  {lang === "ru"
                    ? "Подключите все модули на одном общем балансе STRIKE Credits со скидкой."
                    : "Get every module on one shared STRIKE Credits balance with a discount."}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSwitchToBundle}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#ffffff] px-4 font-sans text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
          >
            <span>{lang === "ru" ? "Бандл STRIKE Business" : "STRIKE Business Bundle"}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}
