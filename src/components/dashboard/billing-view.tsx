"use client";

import { ArrowDown, Bitcoin, Check, Copy, CreditCard, Loader2, QrCode, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useRouter } from "next/navigation";

import { ConsentCheckbox } from "@/components/consent-checkbox";
import { BillingPlans } from "@/components/dashboard/billing-plans";
import type { SitesBillingStatus } from "@/components/billing/sites-plans-showcase";
import { toast } from "@/components/ui/toaster";
import { formatSc, TOP_UPS, tierLabel, type ModuleId, type TopUp } from "@/lib/billing-catalog";
import { TIER_LIMITS, normalizeAgentTier } from "@/lib/config/pricing";
import { AGENT_REPLY_MIN_SC, CREDITS_EMPTY_MESSAGE } from "@/lib/credits-policy";
import { PADDLE_CREDIT_PRICE_IDS } from "@/lib/paddle-catalog";
import { loadPaddle, onPaddleCheckoutCompleted, openPaddleCheckout } from "@/lib/paddle-client";
import { cn } from "@/lib/utils";

const WALLET_ADDRESS = "TКошелекЗаглушка123456789";
const DEFAULT_TOPUP_INDEX = 0;
/** На время модерации крипто-оплата скрыта. Верните true, чтобы снова показать USDT / BTC. */
const CRYPTO_CHECKOUT_ENABLED = false;

type Method = "card" | "crypto";

export type BillingData = {
  status: string | null;
  renewsAt: string | null;
  subscriptionEndsAt: string | null;
  strikeCredits: number;
  tiers: { agents: string; smm: string; ads: string; sites: string };
  sitesStatus?: SitesBillingStatus;
  initialTab?: ModuleId;
  isBundleActive: boolean;
  isAdmin: boolean;
  hasSubscription: boolean;
  transactions: {
    id: string;
    createdAt: string;
    description: string;
    method: string;
    amountUsd: number;
    credits: number | null;
    status: string;
  }[];
};

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric" });

function formatSubscriptionEnd(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

function formatDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : DATE_FORMAT.format(date);
}

function formatUsd(value: number) {
  return `$${value.toFixed(2)}`;
}

function paymentLabel(method: string) {
  if (method === "crypto") return "Crypto";
  if (!method || method === "card") return "Card";
  return method;
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "h-full rounded-2xl border border-neutral-200 bg-[#ffffff] p-6 shadow-xs sm:p-7",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function BillingView({ data }: { data: BillingData }) {
  const [method, setMethod] = useState<Method>("card");
  const [topUpIndex, setTopUpIndex] = useState(DEFAULT_TOPUP_INDEX);
  const [copied, setCopied] = useState(false);
  const [paying, setPaying] = useState(false);
  const [managing, setManaging] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [consentMissing, setConsentMissing] = useState(false);
  const router = useRouter();
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void loadPaddle();
    return onPaddleCheckoutCompleted(() => {
      setTimeout(() => router.refresh(), 3000);
      setTimeout(() => router.refresh(), 8000);
    });
  }, [router]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const selected = TOP_UPS[topUpIndex];
  const agentTier = normalizeAgentTier(data.tiers.agents);
  const agentLimit = TIER_LIMITS[agentTier].maxAgents;
  const endsOn =
    agentTier !== "trial" && data.subscriptionEndsAt ? formatSubscriptionEnd(data.subscriptionEndsAt) : "";
  const agentValue = data.isBundleActive
    ? "Business"
    : agentTier === "trial"
      ? "Trial"
      : agentTier === "agency" || !Number.isFinite(agentLimit)
        ? tierLabel(agentTier)
        : `${tierLabel(agentTier)} · до ${agentLimit}`;
  const isAgentsPaid = data.isBundleActive || agentTier !== "trial";

  const sitesEffectivePlan = data.sitesStatus?.plan ?? (data.tiers.sites === "trial" ? "free" : data.tiers.sites);
  const isSitesPaid = sitesEffectivePlan !== "free";
  const isSitesIncludedInAgents = data.sitesStatus?.sitesTierSource === "included_in_agents";
  const sitesValue = sitesEffectivePlan === "free" ? "Free" : tierLabel(sitesEffectivePlan);

  const extraTiers = data.isAdmin
    ? [
        { label: "SMM", tier: data.tiers.smm, paid: data.tiers.smm !== "trial" && data.tiers.smm !== "free" },
        { label: "Ads", tier: data.tiers.ads, paid: data.tiers.ads !== "trial" && data.tiers.ads !== "free" },
      ]
    : [];

  /** Оверлей Paddle на Price ID пакета. userId уходит в customData вебхука. */
  async function payByCard(pack: TopUp = selected) {
    if (paying) return;
    if (!agreed) {
      setConsentMissing(true);
      return;
    }
    const priceId = PADDLE_CREDIT_PRICE_IDS[pack.credits];
    if (!priceId || !priceId.startsWith("pri_")) {
      toast.error("Для этого пакета не задан Price ID Paddle.");
      return;
    }
    setPaying(true);
    try {
      const result = await openPaddleCheckout(priceId);
      if (result === "login") router.push("/login");
      else if (result === "missing") toast.error("Чекаут Paddle пока не настроен. Добавьте NEXT_PUBLIC_PADDLE_CLIENT_TOKEN.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось открыть чекаут.");
    } finally {
      setPaying(false);
    }
  }

  function choosePlan() {
    document.getElementById("plans")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Портал Paddle. Вкладка открывается сразу, иначе браузер блокирует window.open после запроса. */
  async function manageSubscription() {
    if (managing) return;
    const tab = window.open("", "_blank");
    setManaging(true);
    try {
      const response = await fetch("/api/billing/portal", { method: "POST" });
      const body = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!response.ok || !body?.url) {
        throw new Error(body?.error ?? "Не удалось открыть портал управления.");
      }
      if (tab) {
        tab.opener = null;
        tab.location.href = body.url;
      } else {
        window.open(body.url, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      tab?.close();
      toast.error(error instanceof Error ? error.message : "Не удалось открыть портал управления.");
    } finally {
      setManaging(false);
    }
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(WALLET_ADDRESS);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Не удалось скопировать адрес.");
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 text-neutral-900 sm:px-6 sm:py-10">
      <header>
        <p className="font-sans text-[11px] font-medium uppercase tracking-[0.14em] text-neutral-400">
          <span>Биллинг</span>
        </p>
        <h1 className="mt-1.5 font-sans text-[26px] font-semibold tracking-[-0.025em] text-neutral-950">
          <span>Тариф и баланс</span>
        </h1>
        <p className="mt-1.5 max-w-2xl font-sans text-sm leading-relaxed text-neutral-500">
          <span>Единый баланс STRIKE Credits (100 SC = $1) работает во всех модулях платформы.</span>
        </p>
        {data.strikeCredits < AGENT_REPLY_MIN_SC ? (
          <p
            className="mt-4 max-w-2xl rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 font-sans text-sm leading-6 text-rose-800"
            role="status"
          >
            {CREDITS_EMPTY_MESSAGE}
          </p>
        ) : null}
      </header>

      <div className="mt-7 grid items-stretch gap-5 lg:grid-cols-2">
        {/* Баланс и активные тарифы */}
        <Card className="flex flex-col">
          <p className="font-sans text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-400">
            <span>Текущий баланс</span>
          </p>
          <p className="mt-2.5 flex items-baseline gap-2">
            <span className="font-sans text-[40px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-neutral-950">
              {formatSc(data.strikeCredits)}
            </span>
            <span className="font-sans text-lg font-semibold text-strike">SC</span>
          </p>
          <p className="mt-1.5 font-sans text-xs tabular-nums text-neutral-500">
            ≈ {formatUsd(data.strikeCredits / 100)} · STRIKE Credits
          </p>

          <div className="mt-6 flex-1 border-t border-neutral-100 pt-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-sans text-[13px] font-semibold text-neutral-900">
                <span>Активные тарифы</span>
              </h3>
              {endsOn ? (
                <span className="font-sans text-[11.5px] tabular-nums text-neutral-400">
                  {`до ${endsOn}`}
                </span>
              ) : null}
            </div>

            {data.isBundleActive ? (
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 font-sans text-xs font-semibold text-strike">
                <Check className="size-3.5" strokeWidth={2.5} />
                <span>Бандл STRIKE Business активен</span>
              </p>
            ) : null}

            <ul className="mt-3 flex flex-wrap gap-2">
              <li
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-sans text-[13px]",
                  isAgentsPaid
                    ? "border-neutral-300 bg-neutral-50 text-neutral-900"
                    : "border-neutral-200/80 bg-[#ffffff] text-neutral-500",
                )}
              >
                <span className={isAgentsPaid ? "text-neutral-500" : "text-neutral-400"}>AI-Агенты:</span>
                <span className={cn("font-semibold", isAgentsPaid ? "text-neutral-950" : "text-neutral-600")}>
                  {agentValue}
                </span>
              </li>

              <li
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-sans text-[13px]",
                  isSitesPaid
                    ? "border-neutral-300 bg-neutral-50 text-neutral-900"
                    : "border-neutral-200/80 bg-[#ffffff] text-neutral-500",
                )}
              >
                <span className={isSitesPaid ? "text-neutral-500" : "text-neutral-400"}>Сайты:</span>
                <span className={cn("font-semibold", isSitesPaid ? "text-neutral-950" : "text-neutral-600")}>
                  {sitesValue}
                </span>
                {isSitesIncludedInAgents ? (
                  <span className="rounded-full border border-neutral-200 bg-[#ffffff] px-1.5 py-0.5 font-sans text-[10px] font-medium leading-none text-neutral-600">
                    включено
                  </span>
                ) : null}
              </li>

              {extraTiers.map((item) => (
                <li
                  key={item.label}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-sans text-[13px]",
                    item.paid
                      ? "border-neutral-300 bg-neutral-50 text-neutral-900"
                      : "border-neutral-200/80 bg-[#ffffff] text-neutral-500",
                  )}
                >
                  <span className={item.paid ? "text-neutral-500" : "text-neutral-400"}>{`${item.label}:`}</span>
                  <span className={cn("font-semibold", item.paid ? "text-neutral-950" : "text-neutral-600")}>
                    {tierLabel(item.tier)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-6">
            {data.hasSubscription ? (
              <button
                type="button"
                onClick={() => void manageSubscription()}
                className="inline-flex w-full cursor-pointer items-center justify-center rounded-xl border border-neutral-200 bg-[#ffffff] px-4 py-2.5 font-sans text-sm font-medium text-neutral-900 transition-colors hover:border-neutral-300 hover:bg-neutral-50 active:scale-[0.98] sm:w-auto"
              >
                {managing ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                <span>Управлять подпиской</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={choosePlan}
                className="inline-flex cursor-pointer items-center gap-1 font-sans text-sm font-medium text-neutral-600 transition-colors hover:text-neutral-950"
              >
                <span>К тарифам</span>
                <ArrowDown className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
        </Card>

        {/* Пополнение баланса */}
        <Card className="flex flex-col">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-rose-200/70 bg-rose-50 text-strike">
              <Zap className="size-4" strokeWidth={2} />
            </span>
            <div>
              <h2 className="font-sans text-[17px] font-semibold tracking-[-0.015em] text-neutral-950">
                <span>Пополнение баланса</span>
              </h2>
              <p className="font-sans text-xs text-neutral-500">
                <span>Пакеты STRIKE Credits — кредиты не сгорают.</span>
              </p>
            </div>
          </div>

          <div role="radiogroup" aria-label="Пакет пополнения" className="mt-5 grid gap-3 sm:grid-cols-3">
            {TOP_UPS.map((pack, index) => {
              const active = index === topUpIndex;
              const isDiscount = Boolean(pack.benefit && pack.benefit.startsWith("−"));
              return (
                <button
                  key={pack.usd}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setTopUpIndex(index);
                    void payByCard(pack);
                  }}
                  className={cn(
                    "flex cursor-pointer flex-col justify-between rounded-xl border bg-[#ffffff] p-4 text-left transition-colors",
                    active
                      ? "border-strike ring-1 ring-strike"
                      : "border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50/70",
                  )}
                >
                  <div>
                    <span className="block font-sans text-[16px] font-semibold tracking-[-0.02em] tabular-nums text-neutral-950">
                      {`+${formatSc(pack.credits)} SC`}
                    </span>
                    <span className="mt-1 block font-sans text-sm font-medium tabular-nums text-neutral-500">
                      {`$${pack.usd}`}
                    </span>
                  </div>
                  {pack.benefit ? (
                    <span
                      className={cn(
                        "mt-3 inline-flex w-fit items-center rounded-full px-2 py-0.5 font-sans text-[11px] font-semibold tabular-nums",
                        isDiscount ? "bg-rose-50 text-strike" : "bg-neutral-100 text-neutral-600",
                      )}
                    >
                      {pack.benefit}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {CRYPTO_CHECKOUT_ENABLED ? (
            <div role="radiogroup" aria-label="Метод оплаты" className="mt-5 grid gap-3 sm:grid-cols-2">
              <MethodButton
                active={method === "card"}
                onClick={() => setMethod("card")}
                icon={<CreditCard className="size-5" strokeWidth={1.75} />}
                title="Bank Card"
                hint={<span className="text-xs text-neutral-500">Visa · Mastercard</span>}
              />
              <MethodButton
                active={method === "crypto"}
                onClick={() => setMethod("crypto")}
                icon={<Bitcoin className="size-5" strokeWidth={1.75} />}
                title="Crypto (USDT / BTC)"
                hint={<span className="text-xs text-neutral-500">TRC-20 · BTC</span>}
              />
            </div>
          ) : null}

          {method === "card" ? (
            <ConsentCheckbox
              className="mt-5"
              checked={agreed}
              invalid={consentMissing}
              onChange={(value) => {
                setAgreed(value);
                if (value) setConsentMissing(false);
              }}
            />
          ) : null}

          {method === "card" ? (
            <button
              type="button"
              disabled={paying}
              onClick={() => void payByCard()}
              className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-strike px-4 py-2.5 font-sans text-sm font-semibold text-[#ffffff] transition-colors hover:bg-[#b5022d] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {paying ? <Loader2 className="size-4 animate-spin" /> : null}
              <span className="tabular-nums">{`Оплатить картой · $${selected.usd}`}</span>
            </button>
          ) : null}

          {CRYPTO_CHECKOUT_ENABLED ? (
            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
                method === "crypto" ? "mt-6 grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
              aria-hidden={method !== "crypto"}
            >
              <div className="overflow-hidden">
                <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-5">
                  <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
                    <div
                      aria-hidden
                      className="grid size-32 shrink-0 place-items-center rounded-xl border border-neutral-200 bg-[#ffffff] text-neutral-900"
                    >
                      <QrCode className="size-20" strokeWidth={1.25} />
                    </div>
                    <div className="min-w-0 flex-1 text-center sm:text-left">
                      <p className="font-sans text-sm leading-6 text-neutral-700">
                        Отправьте точно{" "}
                        <span className="font-semibold tabular-nums text-neutral-950">{selected.usd} USDT</span> (сеть TRC-20)
                        на этот адрес
                      </p>
                      <div className="mt-3 flex items-center gap-2 rounded-lg border border-neutral-200 bg-[#ffffff] p-1.5 pl-3">
                        <code className="min-w-0 flex-1 truncate text-left text-xs text-neutral-700">{WALLET_ADDRESS}</code>
                        <button
                          type="button"
                          tabIndex={method === "crypto" ? 0 : -1}
                          onClick={() => void copyAddress()}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-1.5 font-sans text-xs font-semibold text-neutral-900 transition-colors hover:bg-neutral-100"
                        >
                          {copied ? <Check className="size-3.5 text-emerald-700" strokeWidth={2.5} /> : <Copy className="size-3.5" />}
                          {copied ? "Скопировано" : "Скопировать"}
                        </button>
                      </div>
                      <p className="mt-4 inline-flex items-center gap-2 font-sans text-sm text-amber-700" role="status">
                        <Loader2 className="size-4 animate-spin" />
                        Ожидание оплаты...
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </Card>
      </div>

      <BillingPlans
        current={{ ...data.tiers, bundle: data.isBundleActive }}
        sitesStatus={data.sitesStatus}
        initialModule={data.initialTab}
      />

      {/* История транзакций */}
      <section className="mt-8">
        <Card>
          <h2 className="font-sans text-[17px] font-semibold tracking-[-0.015em] text-neutral-950">
            <span>История транзакций</span>
          </h2>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left font-sans text-sm">
              <thead>
                <tr className="border-b border-neutral-200/80 text-[11px] font-medium uppercase tracking-[0.06em] text-neutral-400">
                  <th className="pb-3 font-medium">Дата</th>
                  <th className="pb-3 font-medium">Описание</th>
                  <th className="pb-3 font-medium">Метод</th>
                  <th className="pb-3 text-right font-medium">Сумма</th>
                  <th className="pb-3 text-right font-medium">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {data.transactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center font-sans text-sm text-neutral-400">
                      История транзакций пока пуста
                    </td>
                  </tr>
                ) : null}
                {data.transactions.map((tx) => {
                  const paid = tx.status === "paid";
                  return (
                    <tr key={tx.id}>
                      <td className="py-3.5 tabular-nums text-neutral-500">{formatDate(tx.createdAt)}</td>
                      <td className="py-3.5 font-medium text-neutral-900">{tx.description}</td>
                      <td className="py-3.5 text-neutral-500">{paymentLabel(tx.method)}</td>
                      <td className="py-3.5 text-right font-medium tabular-nums text-neutral-950">
                        {tx.credits != null && tx.credits !== 0
                          ? `${tx.credits > 0 ? "+" : "−"}${formatSc(Math.abs(tx.credits))} SC`
                          : formatUsd(tx.amountUsd)}
                      </td>
                      <td className="py-3.5 text-right">
                        <span
                          className={cn(
                            "inline-block rounded-full border px-2.5 py-0.5 font-sans text-[11px] font-semibold",
                            paid
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : "border-amber-200 bg-amber-50 text-amber-800",
                          )}
                        >
                          {paid ? "Paid" : "Pending"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </section>
    </div>
  );
}

function MethodButton({
  active,
  onClick,
  icon,
  title,
  hint,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  hint: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "flex cursor-pointer flex-col items-start gap-3 rounded-xl border bg-[#ffffff] p-4 text-left transition-colors duration-200",
        active ? "border-strike ring-1 ring-strike" : "border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50/70",
      )}
    >
      <span className={cn("flex items-center gap-2.5 font-sans text-sm font-semibold", active ? "text-strike" : "text-neutral-950")}>
        {icon}
        <span className="text-neutral-950">{title}</span>
      </span>
      {hint}
    </button>
  );
}
