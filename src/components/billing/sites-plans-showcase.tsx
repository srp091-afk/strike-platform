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
} from "@/lib/billing/sites-plans";
import { cn } from "@/lib/utils";

export type SitesBillingStatus = {
  plan: SitesPlanId;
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

  return (
    <div className="space-y-6">
      {currentStatus && statusSpec ? (
        <div
          className={cn(
            "rounded-2xl border p-4 sm:px-5",
            isDark
              ? "border-white/10 bg-white/[0.04] text-zinc-200"
              : "studio-ink border-zinc-200/90 bg-white text-zinc-900 shadow-xs",
          )}
        >
          {currentStatus.plan === "free" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("text-sm font-semibold", isDark ? "text-white" : "text-zinc-950")}>
                    <span>Бесплатный старт</span>
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-medium",
                      isDark ? "bg-white/10 text-zinc-300" : "bg-zinc-100 text-zinc-600",
                    )}
                  >
                    <span>Текущий план</span>
                  </span>
                </div>
                <p className={cn("text-xs", isDark ? "text-zinc-400" : "text-zinc-500")}>
                  <span>
                    {`Бесплатный старт · Сайтов: ${currentStatus.totalSites}/${currentStatus.maxSites} · Бесплатных заявок: ${freeLeadsCount}/${freeLeadLimit}`}
                  </span>
                </p>
              </div>
              <div className="grid w-full gap-2.5 sm:w-80 sm:grid-cols-2">
                <div>
                  <div className={cn("mb-1 flex justify-between text-[11px]", isDark ? "text-zinc-400" : "text-zinc-500")}>
                    <span>Сайты</span>
                    <span className="tabular-nums">{`${currentStatus.totalSites}/${currentStatus.maxSites}`}</span>
                  </div>
                  <div className={cn("h-1.5 overflow-hidden rounded-full", isDark ? "bg-white/10" : "bg-zinc-100")}>
                    <div className="h-full rounded-full bg-zinc-900 transition-all" style={{ width: `${freeSitesPct}%` }} />
                  </div>
                </div>
                <div>
                  <div className={cn("mb-1 flex justify-between text-[11px]", isDark ? "text-zinc-400" : "text-zinc-500")}>
                    <span>Заявки Free</span>
                    <span className="tabular-nums">{`${freeLeadsCount}/${freeLeadLimit}`}</span>
                  </div>
                  <div className={cn("h-1.5 overflow-hidden rounded-full", isDark ? "bg-white/10" : "bg-zinc-100")}>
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
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  <span>{`План: ${statusSpec.name}`}</span>
                </span>
                {currentStatus.isBundleActive ? (
                  <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-[#cf0234]">
                    <span>Включено в STRIKE Business</span>
                  </span>
                ) : null}
                <span className={cn("text-xs", isDark ? "text-zinc-400" : "text-zinc-600")}>
                  <span>{`Сайтов: ${currentStatus.totalSites}/${currentStatus.maxSites} · Заявки: безлимит`}</span>
                </span>
              </div>
              {formattedRenew ? (
                <span className={cn("text-xs", isDark ? "text-zinc-400" : "text-zinc-500")}>
                  <span>{`Продление: ${formattedRenew}`}</span>
                </span>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      <div className="flex justify-center">
        <div
          role="radiogroup"
          aria-label="Период оплаты"
          className={cn(
            "inline-flex items-center gap-1 rounded-full border p-1",
            isDark ? "border-white/10 bg-white/[0.05]" : "border-zinc-200 bg-zinc-100/90",
          )}
        >
          <button
            type="button"
            role="radio"
            aria-checked={interval === "monthly"}
            onClick={() => setInterval("monthly")}
            className={cn(
              "cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold transition-all",
              interval === "monthly"
                ? isDark
                  ? "bg-white text-black shadow-xs"
                  : "bg-white text-zinc-950 shadow-xs"
                : isDark
                  ? "text-zinc-400 hover:text-white"
                  : "text-zinc-600 hover:text-zinc-950",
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
              "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all",
              interval === "yearly"
                ? isDark
                  ? "bg-white text-black shadow-xs"
                  : "bg-white text-zinc-950 shadow-xs"
                : isDark
                  ? "text-zinc-400 hover:text-white"
                  : "text-zinc-600 hover:text-zinc-950",
            )}
          >
            <span>{lang === "ru" ? "Ежегодно" : "Yearly"}</span>
            <span className="rounded-full bg-[#cf0234] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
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
                ? "border-white/10 bg-[#0b0b0f] text-zinc-100"
                : "studio-ink border-zinc-200 bg-white text-zinc-900 shadow-xs",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className={cn("text-lg font-semibold", isDark ? "text-white" : "text-zinc-950")}>
                <span>Free (Старт)</span>
              </h3>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                  isDark ? "bg-white/10 text-zinc-300" : "bg-zinc-100 text-zinc-600",
                )}
              >
                <span>Без карты</span>
              </span>
            </div>
            <p className={cn("mt-2 min-h-[38px] text-xs leading-5", isDark ? "text-zinc-400" : "text-zinc-500")}>
              <span>{SITES_PLANS.free.tagline[lang]}</span>
            </p>
            <div className="mt-5 flex items-baseline gap-1.5">
              <span className={cn("text-4xl font-semibold tracking-tight tabular-nums", isDark ? "text-white" : "text-zinc-950")}>
                $0
              </span>
              <span className={cn("text-xs", isDark ? "text-zinc-400" : "text-zinc-400")}>/ навсегда</span>
            </div>
            <p className={cn("mt-1.5 min-h-[18px] text-xs", isDark ? "text-zinc-400" : "text-zinc-400")}>
              <span>10 бесплатных заявок включены</span>
            </p>
            <button
              type="button"
              onClick={onSelectFree}
              className={cn(
                "mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition",
                isDark
                  ? "border-white/15 bg-white/[0.04] text-white hover:border-white/30 hover:bg-white/10"
                  : "border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-50",
              )}
            >
              <span>Начать бесплатно</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <ul className={cn("mt-6 grid gap-2.5 border-t pt-5 text-[13px]", isDark ? "border-white/10" : "border-zinc-100")}>
              {SITES_PLANS.free.features.map((feature) => (
                <li key={feature.ru} className={cn("flex items-start gap-2.5", isDark ? "text-zinc-300" : "text-zinc-700")}>
                  <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full", isDark ? "bg-white/10 text-zinc-200" : "bg-zinc-100 text-zinc-600")}>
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
          const isCurrent = Boolean(currentStatus && !currentStatus.isBundleActive && currentStatus.plan === planId);
          const pending = pendingKey === checkoutKey;

          return (
            <div
              key={planId}
              className={cn(
                "relative flex h-full flex-col rounded-2xl p-px transition-transform duration-300 hover:-translate-y-0.5",
                hot
                  ? isDark
                    ? "bg-gradient-to-b from-[#cf0234]/80 via-[#cf0234]/35 to-white/10 shadow-[0_0_64px_-22px_rgba(207,2,52,0.5)]"
                    : "bg-[#cf0234] shadow-[0_18px_40px_-24px_rgba(207,2,52,0.45)]"
                  : isDark
                    ? "bg-white/10"
                    : "bg-zinc-200/90",
              )}
            >
              <div
                className={cn(
                  "flex h-full flex-col rounded-[15px] p-6",
                  isDark ? "bg-[#0a0a0d] text-zinc-100" : "studio-ink bg-white text-zinc-900",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className={cn("text-lg font-semibold", isDark ? "text-white" : "text-zinc-950")}>
                    <span>{spec.name}</span>
                  </h3>
                  {spec.badge ? (
                    <span className="shrink-0 rounded-full bg-[#cf0234] px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-white">
                      <span>{spec.badge[lang]}</span>
                    </span>
                  ) : null}
                </div>

                <p className={cn("mt-2 min-h-[38px] text-xs leading-5", isDark ? "text-zinc-400" : "text-zinc-500")}>
                  <span>{spec.tagline[lang]}</span>
                </p>

                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className={cn("text-4xl font-semibold tracking-tight tabular-nums", isDark ? "text-white" : "text-zinc-950")}>
                    ${price.monthlyEquivalentUsd}
                  </span>
                  <span className={cn("text-xs", isDark ? "text-zinc-400" : "text-zinc-500")}>
                    <span>{lang === "ru" ? "/ мес" : "/ mo"}</span>
                  </span>
                </div>

                <p className={cn("mt-1.5 min-h-[18px] text-xs", isDark ? "text-zinc-400" : "text-zinc-500")}>
                  <span>
                    {interval === "yearly"
                      ? `$${price.billedTotalUsd} / год · экономия 20%`
                      : "При оплате раз в месяц, отмена в любой момент"}
                  </span>
                </p>

                <button
                  type="button"
                  disabled={isCurrent || pending}
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={() => onSelect(checkoutKey)}
                  className={cn(
                    "mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed",
                    isCurrent
                      ? isDark
                        ? "border border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                        : "border border-emerald-200 bg-emerald-50 text-emerald-700"
                      : hot
                        ? "bg-[#cf0234] text-white shadow-[0_6px_22px_-8px_rgba(207,2,52,0.7)] hover:brightness-110"
                        : isDark
                          ? "border border-white/15 bg-white/[0.04] text-white hover:border-white/30 hover:bg-white/10"
                          : "bg-zinc-900 text-white hover:bg-zinc-800",
                    !isCurrent && "disabled:opacity-60",
                  )}
                >
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : isCurrent ? <Check className="h-4 w-4" /> : null}
                  <span>
                    {isCurrent
                      ? "Текущий тариф"
                      : `Выбрать ${spec.name}`}
                  </span>
                  {!isCurrent && !pending ? <ArrowRight className="h-4 w-4" /> : null}
                </button>

                <ul className={cn("mt-6 grid gap-2.5 border-t pt-5 text-[13px]", isDark ? "border-white/10" : "border-zinc-100")}>
                  {spec.features.map((feature) => (
                    <li key={feature.ru} className={cn("flex items-start gap-2.5", isDark ? "text-zinc-300" : "text-zinc-700")}>
                      <span
                        className={cn(
                          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full",
                          hot
                            ? isDark
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-rose-50 text-[#cf0234]"
                            : isDark
                              ? "bg-white/10 text-zinc-300"
                              : "bg-zinc-100 text-zinc-600",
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
          "flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-center text-xs",
          isDark
            ? "border-white/10 bg-white/[0.03] text-zinc-300"
            : "border-zinc-200/80 bg-zinc-50 text-zinc-600",
        )}
      >
        <ShieldCheck className={cn("h-4 w-4 shrink-0", isDark ? "text-zinc-300" : "text-zinc-500")} />
        <span>{SITES_SHARED_BASE_FEATURES[lang]}</span>
      </div>

      {onSwitchToBundle ? (
        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-5 text-white sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#cf0234]/20 text-[#ff4d79]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-semibold text-white">
                <span>Хотите, чтобы AI-агент сам писал каждому лиду с сайта в WhatsApp через 10 секунд?</span>
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                <span>Подключите все модули на одном общем балансе STRIKE Credits со скидкой.</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSwitchToBundle}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-4 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
          >
            <span>Бандл STRIKE Business</span>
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
