"use client";

import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { UserCreditsSection } from "@/components/admin/user-credits-section";
import { toast } from "@/components/ui/toaster";
import {
  ADMIN_SITES_PLAN_OPTIONS,
  computePresetEndsAt,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
  type AdminSitesUserSummary,
} from "@/lib/admin/sites-access";
import {
  formatLoginCredentialsSnippet,
  generateReadablePassword,
  validateSinglePassword,
} from "@/lib/auth/password-utils";
import { formatSc } from "@/lib/billing-catalog";
import { FREE_SITES_LEAD_LIMIT, SITES_PLANS, type SitesPlanId } from "@/lib/billing/sites-plans";
import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

const LIMIT_PRESETS = [20, 30, 50, 100] as const;
const DURATION_PRESETS = [
  { label: "+3 дня", days: 3 },
  { label: "+7 дней", days: 7 },
  { label: "+14 дней", days: 14 },
  { label: "+30 дней", days: 30 },
] as const;

const DATE_TIME_FMT = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatDate(iso: string | null): string {
  if (!iso) return "Без срока";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return DATE_TIME_FMT.format(new Date(parsed));
}

function planBadgeClass(plan: SitesPlanId): string {
  if (plan === "agency") return "border-violet-200 bg-violet-50 text-violet-700";
  if (plan === "pro") return "border-rose-200 bg-rose-50 text-[#cf0234]";
  if (plan === "starter") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  return "border-[#e4e4e7] bg-[#f4f4f5] text-[#52525b]";
}

export function SitesQuotaPanel() {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [users, setUsers] = useState<AdminSitesUserSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [passwordModalUser, setPasswordModalUser] = useState<AdminSitesUserSummary | null>(null);

  // Editable form state for selected user
  const [limitInput, setLimitInput] = useState("");
  const [tierInput, setTierInput] = useState<SitesPlanId>("free");
  const [endsAtInput, setEndsAtInput] = useState("");
  const [savingLimit, setSavingLimit] = useState(false);
  const [savingAccess, setSavingAccess] = useState(false);
  const [resettingFree, setResettingFree] = useState(false);

  const syncFormFromUser = useCallback((user: AdminSitesUserSummary | null) => {
    if (!user) {
      setLimitInput("");
      setTierInput("free");
      setEndsAtInput("");
      return;
    }
    setLimitInput(user.customFreeLeadLimit === null ? "" : String(user.customFreeLeadLimit));
    setTierInput(user.effectivePlan);
    setEndsAtInput(toDatetimeLocalValue(user.subscriptionEndsAt));
  }, []);

  const loadUsers = useCallback(
    async (searchText: string, preserveSelectedId?: string | null) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (searchText.trim()) params.set("q", searchText.trim());
        const res = await fetch(`/api/admin/sites-access?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          users?: AdminSitesUserSummary[];
          migrationMissing?: boolean;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          toast.error(data.error || "Не удалось загрузить пользователей.");
          return;
        }
        const list = data.users ?? [];
        setUsers(list);
        setMigrationMissing(Boolean(data.migrationMissing));
        const nextSelected =
          (preserveSelectedId ? list.find((u) => u.userId === preserveSelectedId) : null) ??
          list[0] ??
          null;
        setSelectedId(nextSelected?.userId ?? null);
        syncFormFromUser(nextSelected);
      } catch {
        toast.error("Ошибка сети при загрузке пользователей.");
      } finally {
        setLoading(false);
      }
    },
    [syncFormFromUser],
  );

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const res = await fetch("/api/admin/sites-access", {
          credentials: "same-origin",
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          users?: AdminSitesUserSummary[];
          migrationMissing?: boolean;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.ok) {
          toast.error(data.error || "Не удалось загрузить пользователей.");
          return;
        }
        const list = data.users ?? [];
        setUsers(list);
        setMigrationMissing(Boolean(data.migrationMissing));
        const first = list[0] ?? null;
        setSelectedId(first?.userId ?? null);
        syncFormFromUser(first);
      } catch {
        if (!cancelled) toast.error("Ошибка сети при загрузке пользователей.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [syncFormFromUser]);

  const selected = users.find((u) => u.userId === selectedId) ?? null;

  function handleSelectUser(user: AdminSitesUserSummary) {
    setSelectedId(user.userId);
    syncFormFromUser(user);
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    setActiveQuery(trimmed);
    void loadUsers(trimmed, null);
  }

  function handleClearSearch() {
    setQuery("");
    setActiveQuery("");
    void loadUsers("", null);
  }

  async function applyPatch(
    payload: Record<string, unknown>,
    successMessage: string,
    setBusy: (value: boolean) => void,
  ) {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/sites-access", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: selected.userId, ...payload }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: AdminSitesUserSummary | null;
        touchesPaddleSubscription?: boolean;
        migrationMissing?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        toast.error(data.error || "Не удалось сохранить изменения.");
        return;
      }
      const updated = data.user;
      setMigrationMissing(Boolean(data.migrationMissing));
      setUsers((prev) => prev.map((item) => (item.userId === updated.userId ? updated : item)));
      syncFormFromUser(updated);
      if (data.touchesPaddleSubscription) {
        toast.success(`${successMessage} (у пользователя есть активная подписка Paddle)`);
      } else {
        toast.success(successMessage);
      }
    } catch {
      toast.error("Ошибка сети при сохранении.");
    } finally {
      setBusy(false);
    }
  }

  function handleSaveLimit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = limitInput.trim();
    if (trimmed !== "" && !/^\d+$/.test(trimmed)) {
      toast.error("Введите целое число >= 0 или оставьте поле пустым для сброса в 10.");
      return;
    }
    const nextValue = trimmed === "" ? null : Number(trimmed);
    void applyPatch(
      { sitesFreeLeadLimit: nextValue },
      nextValue === null
        ? `Лимит сброшен в стандарт (${FREE_SITES_LEAD_LIMIT})`
        : `Лимит заявок Free сохранён: ${nextValue}`,
      setSavingLimit,
    );
  }

  function handleResetLimit() {
    void applyPatch(
      { sitesFreeLeadLimit: null },
      `Лимит сброшен в стандарт (${FREE_SITES_LEAD_LIMIT})`,
      setSavingLimit,
    );
  }

  function handleSaveAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const isoEndsAt = endsAtInput.trim() ? fromDatetimeLocalValue(endsAtInput) : null;
    if (endsAtInput.trim() && !isoEndsAt) {
      toast.error("Некорректная дата окончания доступа.");
      return;
    }
    const label = SITES_PLANS[tierInput].name;
    void applyPatch(
      { tierSites: tierInput, subscriptionEndsAt: isoEndsAt },
      `Тариф сайтов обновлён: ${label}`,
      setSavingAccess,
    );
  }

  function handleResetToFree() {
    void applyPatch(
      { resetToFree: true },
      "Доступ сброшен на Free (без срока)",
      setResettingFree,
    );
  }

  const handleCreditsUpdated = useCallback((userId: string, nextBalance: number) => {
    setUsers((prev) =>
      prev.map((item) =>
        item.userId === userId ? { ...item, strikeCredits: nextBalance } : item,
      ),
    );
  }, []);

  function handleCopyUid(uid: string) {
    void navigator.clipboard?.writeText(uid).then(() => {
      setCopiedId(uid);
      window.setTimeout(() => setCopiedId((prev) => (prev === uid ? null : prev)), 1500);
    });
  }

  return (
    <div className="mt-6 space-y-5">
      {migrationMissing ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>
            Колонка{" "}
            <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">
              profiles.sites_free_lead_limit
            </code>{" "}
            ещё не создана в Supabase. Выполните SQL-миграцию{" "}
            <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">
              supabase/migrations/20261228_sites_free_lead_limit.sql
            </code>{" "}
            перед сохранением персонального лимита.
          </span>
        </div>
      ) : null}

      {/* Search bar */}
      <form
        onSubmit={handleSearchSubmit}
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-3"
      >
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#a1a1aa]" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Поиск по email, имени или UID — например, ubclub_br@proton.me"
            className="h-10 w-full rounded-xl border border-[#e4e4e7] bg-[#fafafa] pl-9 pr-9 text-sm text-[#111113] outline-none transition placeholder:text-[#a1a1aa] focus:border-[#111113] focus:bg-[#ffffff]"
          />
          {query ? (
            <button
              type="button"
              onClick={handleClearSearch}
              aria-label="Очистить поиск"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#a1a1aa] transition hover:bg-[#f4f4f5] hover:text-[#111113]"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-[#111113] px-4 text-xs font-medium text-[#ffffff] transition hover:bg-[#27272a] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
          <span>Найти</span>
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadUsers(activeQuery, selectedId)}
          className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 text-xs font-medium text-[#3f3f46] transition hover:bg-[#fafafa] disabled:opacity-50"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          <span>Обновить</span>
        </button>
      </form>

      {/* Main split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[0.95fr_1.05fr]">
        {/* Users list */}
        <section className="overflow-hidden rounded-2xl border border-[#e4e4e7] bg-[#ffffff]">
          <div className="flex items-center justify-between border-b border-[#f0f0f2] px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-[#71717a]">
              <span>{activeQuery ? "Результаты поиска" : "Последние пользователи"}</span>
            </h2>
            <span className="text-[11px] font-medium tabular-nums text-[#a1a1aa]">
              <span>{users.length}</span>
            </span>
          </div>

          {loading && users.length === 0 ? (
            <div className="flex items-center justify-center gap-2 px-4 py-14 text-sm text-[#71717a]">
              <Loader2 className="size-4 animate-spin" />
              <span>Загрузка…</span>
            </div>
          ) : users.length === 0 ? (
            <div className="px-4 py-14 text-center text-sm text-[#71717a]">
              <span>Пользователи не найдены.</span>
            </div>
          ) : (
            <div className="max-h-[560px] divide-y divide-[#f0f0f2] overflow-y-auto">
              {users.map((item) => {
                const isSelected = item.userId === selectedId;
                const leadLabel =
                  item.effectivePlan === "free"
                    ? `${item.totalLeads}/${item.effectiveFreeLeadLimit}`
                    : `${item.totalLeads}/∞`;
                return (
                  <button
                    key={item.userId}
                    type="button"
                    onClick={() => handleSelectUser(item)}
                    className={cn(
                      "flex w-full cursor-pointer items-start justify-between gap-3 px-4 py-3.5 text-left transition",
                      isSelected ? "bg-[#fafafa]" : "hover:bg-[#fafafa]/70",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-[13px] font-semibold text-[#111113]">
                          {item.email || item.userId.slice(0, 8)}
                        </p>
                        {item.paddleSubscriptionId ? (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                            <span>Paddle</span>
                          </span>
                        ) : null}
                        {item.isManualGrantExpired ? (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                            <span>Истёк</span>
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#71717a]">
                        {item.fullName || `${item.userId.slice(0, 12)}…`}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[#71717a] tabular-nums">
                        <span>{`Заявки: ${leadLabel}`}</span>
                        <span className="text-[#d4d4d8]">·</span>
                        <span>{`Сайты: ${item.totalSites}/${item.maxSites}`}</span>
                        <span className="text-[#d4d4d8]">·</span>
                        <span className="font-medium text-[#111113]">
                          {`${formatSc(item.strikeCredits)} SC`}
                        </span>
                        {item.customFreeLeadLimit !== null ? (
                          <>
                            <span className="text-[#d4d4d8]">·</span>
                            <span className="font-medium text-[#111113]">
                              {`Лимит: ${item.customFreeLeadLimit}`}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                        planBadgeClass(item.effectivePlan),
                      )}
                    >
                      <span>{item.effectivePlan}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Selected user inspector */}
        <section className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-5">
          {!selected ? (
            <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 text-center text-sm text-[#71717a]">
              <User className="size-6 text-[#d4d4d8]" />
              <span>Выберите пользователя из списка или найдите по email / UID.</span>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#f0f0f2] pb-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate font-heading text-base font-semibold text-[#111113]">
                      {selected.email || "Без email"}
                    </h3>
                    <span
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                        planBadgeClass(selected.effectivePlan),
                      )}
                    >
                      <span>{selected.effectivePlanName}</span>
                    </span>
                    {selected.isManualGrantExpired ? (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        <span>Срок истёк → Free</span>
                      </span>
                    ) : null}
                  </div>
                  {selected.fullName ? (
                    <p className="mt-0.5 text-xs text-[#71717a]">{selected.fullName}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => handleCopyUid(selected.userId)}
                    className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#f4f4f5] px-2 py-0.5 font-mono text-[11px] text-[#52525b] transition hover:bg-[#e4e4e7]"
                  >
                    <span>{selected.userId}</span>
                    {copiedId === selected.userId ? (
                      <Check className="size-3 text-emerald-600" />
                    ) : (
                      <Copy className="size-3 text-[#71717a]" />
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setPasswordModalUser(selected)}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-xs font-medium text-[#111113] transition hover:border-[#111113] hover:bg-[#fafafa]"
                >
                  <KeyRound className="size-3.5 text-[#52525b]" />
                  <span>{t("admin.userPassword.button")}</span>
                </button>
              </div>

              {/* Warnings */}
              {selected.paddleSubscriptionId ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  <div>
                    <p className="font-semibold">
                      <span>Активна подписка Paddle</span>
                    </p>
                    <p className="mt-0.5 text-amber-800">
                      <span>
                        {`ID подписки: ${selected.paddleSubscriptionId}. Ручное изменение тарифа или срока может расходиться с биллингом Paddle — вебхуки продолжат управлять доступом.`}
                      </span>
                    </p>
                  </div>
                </div>
              ) : null}

              {selected.isAdmin || selected.isBundleActive ? (
                <div className="rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2 text-xs text-[#52525b]">
                  <span>
                    {selected.isAdmin
                      ? "У пользователя включён флаг is_admin — эффективный тариф всегда Agency."
                      : "У пользователя активен бандл STRIKE Business (is_bundle_active) — эффективный тариф минимум Pro."}
                  </span>
                </div>
              ) : null}

              {/* Snapshot stats */}
              <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
                <div className="rounded-xl border border-[#f0f0f2] bg-[#fafafa] px-3.5 py-2.5">
                  <p className="text-[11px] text-[#71717a]"><span>Баланс SC</span></p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#111113]">
                    {`${formatSc(selected.strikeCredits)} SC`}
                  </p>
                  <p className="text-[11px] text-[#a1a1aa]">
                    <span>{selected.platformTierLabel}</span>
                  </p>
                </div>

                <div className="rounded-xl border border-[#f0f0f2] bg-[#fafafa] px-3.5 py-2.5">
                  <p className="text-[11px] text-[#71717a]"><span>Заявки</span></p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#111113]">
                    {selected.effectivePlan === "free"
                      ? `${selected.totalLeads}/${selected.effectiveFreeLeadLimit}`
                      : `${selected.totalLeads} / ∞`}
                  </p>
                  <p className="text-[11px] text-[#a1a1aa]">
                    <span>
                      {selected.customFreeLeadLimit === null
                        ? `Стандарт (${FREE_SITES_LEAD_LIMIT})`
                        : `Персональный (${selected.customFreeLeadLimit})`}
                    </span>
                  </p>
                </div>

                <div className="rounded-xl border border-[#f0f0f2] bg-[#fafafa] px-3.5 py-2.5">
                  <p className="text-[11px] text-[#71717a]"><span>Сайты</span></p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#111113]">
                    {`${selected.totalSites}/${selected.maxSites}`}
                  </p>
                  <p className="text-[11px] text-[#a1a1aa]">
                    <span>{`Опубликовано: ${selected.publishedSites}`}</span>
                  </p>
                </div>

                <div className="rounded-xl border border-[#f0f0f2] bg-[#fafafa] px-3.5 py-2.5">
                  <p className="text-[11px] text-[#71717a]"><span>Срок доступа</span></p>
                  <p className="mt-1 text-xs font-semibold text-[#111113]">
                    <span>{formatDate(selected.subscriptionEndsAt)}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#a1a1aa]">
                    <span>
                      {`tier_sites: ${selected.rawTierSites ?? "null"} · статус: ${selected.subscriptionStatus ?? "—"}`}
                    </span>
                  </p>
                </div>
              </div>

              {/* Block 0: STRIKE Credits (SC) */}
              <UserCreditsSection
                key={selected.userId}
                userId={selected.userId}
                currentBalance={selected.strikeCredits}
                onBalanceUpdated={handleCreditsUpdated}
              />

              {/* Block 1: Per-user Free Lead Limit */}
              <form onSubmit={handleSaveLimit} className="space-y-3 border-t border-[#f0f0f2] pt-4">
                <div>
                  <h4 className="text-[13px] font-semibold text-[#111113]">
                    <span>Персональный лимит бесплатных заявок</span>
                  </h4>
                  <p className="mt-0.5 text-xs text-[#71717a]">
                    <span>
                      Позволяет увеличить лимит заявок на тарифе Free (например, 30 или 50) без выдачи платного тарифа.
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={limitInput}
                    onChange={(event) => setLimitInput(event.target.value)}
                    placeholder={`${FREE_SITES_LEAD_LIMIT} (стандарт)`}
                    className="h-10 w-44 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm tabular-nums text-[#111113] outline-none placeholder:text-[#a1a1aa] focus:border-[#111113]"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {LIMIT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setLimitInput(String(preset))}
                        className="cursor-pointer rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium tabular-nums text-[#3f3f46] transition hover:bg-[#fafafa]"
                      >
                        <span>{preset}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingLimit || migrationMissing}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#111113] px-3.5 text-xs font-medium text-[#ffffff] transition hover:bg-[#27272a] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingLimit ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>Сохранить лимит</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingLimit || migrationMissing || selected.customFreeLeadLimit === null}
                    onClick={handleResetLimit}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 text-xs font-medium text-[#3f3f46] transition hover:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{`Сбросить в стандарт (${FREE_SITES_LEAD_LIMIT})`}</span>
                  </button>
                </div>
              </form>

              {/* Block 2: Temporary access / tier_sites */}
              <form onSubmit={handleSaveAccess} className="space-y-3 border-t border-[#f0f0f2] pt-4">
                <div>
                  <h4 className="text-[13px] font-semibold text-[#111113]">
                    <span>Тариф сайтов и временный доступ</span>
                  </h4>
                  <p className="mt-0.5 text-xs text-[#71717a]">
                    <span>
                      Для ручных выдач без Paddle после истечения срока аккаунт автоматически возвращается на Free.
                    </span>
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {ADMIN_SITES_PLAN_OPTIONS.map((planId) => (
                    <button
                      key={planId}
                      type="button"
                      onClick={() => setTierInput(planId)}
                      className={cn(
                        "cursor-pointer rounded-xl border px-3 py-2 text-xs font-medium transition",
                        tierInput === planId
                          ? "border-[#111113] bg-[#111113] text-[#ffffff]"
                          : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
                      )}
                    >
                      <span>{planId === "free" ? "Free" : SITES_PLANS[planId].name}</span>
                    </button>
                  ))}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {DURATION_PRESETS.map((preset) => (
                      <button
                        key={preset.days}
                        type="button"
                        onClick={() => setEndsAtInput(toDatetimeLocalValue(computePresetEndsAt(preset.days)))}
                        className="cursor-pointer rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-[#3f3f46] transition hover:bg-[#fafafa]"
                      >
                        <span>{preset.label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setEndsAtInput("")}
                      className="cursor-pointer rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-xs font-medium text-[#52525b] transition hover:bg-[#f4f4f5]"
                    >
                      <span>Без срока</span>
                    </button>
                  </div>
                  <label className="grid max-w-xs gap-1 text-xs text-[#52525b]">
                    <span>Дата окончания (subscription_ends_at)</span>
                    <input
                      type="datetime-local"
                      value={endsAtInput}
                      onChange={(event) => setEndsAtInput(event.target.value)}
                      className="h-10 w-full rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] outline-none focus:border-[#111113]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingAccess || resettingFree}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#111113] px-3.5 text-xs font-medium text-[#ffffff] transition hover:bg-[#27272a] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingAccess ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>Сохранить доступ</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingAccess || resettingFree}
                    onClick={handleResetToFree}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 text-xs font-medium text-[#52525b] transition hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {resettingFree ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>Вернуть на Free</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>
      </div>

      {passwordModalUser ? (
        <AdminUserPasswordModal
          user={passwordModalUser}
          onClose={() => setPasswordModalUser(null)}
        />
      ) : null}
    </div>
  );
}

function AdminUserPasswordModal({
  user,
  onClose,
}: {
  user: AdminSitesUserSummary;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedPassword, setSavedPassword] = useState<string | null>(null);
  const [copiedAccess, setCopiedAccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function handleGenerate() {
    setPassword(generateReadablePassword(12));
    setVisible(true);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const check = validateSinglePassword(password);
    if (!check.ok) {
      setError(
        check.code === "too_short"
          ? t("auth.errPasswordTooShort")
          : t("auth.errPasswordTooLong"),
      );
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.userId)}/password`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || t("admin.userPassword.errSave"));
        return;
      }
      setSavedPassword(password);
      toast.success(t("admin.userPassword.successTitle"));
    } catch {
      setError(t("admin.userPassword.errNetwork"));
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyCredentials() {
    if (!savedPassword) return;
    const loginUrl = `${window.location.origin}/login`;
    const snippet = formatLoginCredentialsSnippet({
      loginUrl,
      email: user.email || user.userId,
      password: savedPassword,
      urlLabel: t("admin.userPassword.urlLabel"),
      emailLabel: t("admin.userPassword.emailLabel"),
      passwordLabel: t("admin.userPassword.passwordFieldLabel"),
    });
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedAccess(true);
      toast.success(t("admin.userPassword.copied"));
      window.setTimeout(() => setCopiedAccess(false), 1800);
    } catch {
      toast.error(t("admin.userPassword.errNetwork"));
    }
  }

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("admin.userPassword.close")}
        className="absolute inset-0 bg-black/45 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="relative w-full max-w-[460px] rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-5 text-[#111113] shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-xl bg-[#111113] text-[#ffffff]">
                <KeyRound className="size-4" />
              </span>
              <h3 className="text-base font-semibold">{t("admin.userPassword.title")}</h3>
            </div>
            <p className="mt-2 truncate font-mono text-xs text-[#52525b]">
              {user.email || user.userId}
            </p>
            <p className="mt-1 text-xs leading-5 text-[#71717a]">
              {t("admin.userPassword.subtitle")}
            </p>
          </div>
          <button
            type="button"
            aria-label={t("admin.userPassword.close")}
            onClick={onClose}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-[#71717a] transition hover:bg-[#f4f4f5] hover:text-[#111113]"
          >
            <X className="size-4" />
          </button>
        </div>

        {savedPassword ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900">
              <p className="font-semibold">{t("admin.userPassword.successTitle")}</p>
              <p className="mt-1 leading-5 text-emerald-800">{t("admin.userPassword.successHint")}</p>
            </div>

            <div className="space-y-1.5 rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-3.5 font-mono text-xs text-[#111113]">
              <p>
                <span className="text-[#71717a]">{t("admin.userPassword.urlLabel")}: </span>
                <span>{typeof window !== "undefined" ? `${window.location.origin}/login` : "https://www.strikeplatform.io/login"}</span>
              </p>
              <p className="break-all">
                <span className="text-[#71717a]">{t("admin.userPassword.emailLabel")}: </span>
                <span>{user.email || user.userId}</span>
              </p>
              <p>
                <span className="text-[#71717a]">{t("admin.userPassword.passwordFieldLabel")}: </span>
                <span className="font-semibold">{savedPassword}</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 cursor-pointer rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 text-xs font-medium text-[#3f3f46] hover:bg-[#fafafa]"
              >
                {t("admin.userPassword.close")}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyCredentials()}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#111113] px-4 text-xs font-medium text-[#ffffff] transition hover:bg-[#27272a]"
              >
                {copiedAccess ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                <span>{copiedAccess ? t("admin.userPassword.copied") : t("admin.userPassword.copyAccess")}</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="admin-client-password" className="text-xs font-medium text-[#3f3f46]">
                  {t("admin.userPassword.passwordLabel")}
                </label>
                <button
                  type="button"
                  onClick={handleGenerate}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[#cf0234] hover:underline"
                >
                  <Sparkles className="size-3" />
                  <span>{t("admin.userPassword.generate")}</span>
                </button>
              </div>
              <div className="relative">
                <input
                  id="admin-client-password"
                  type={visible ? "text" : "password"}
                  minLength={8}
                  maxLength={72}
                  required
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError(null);
                  }}
                  placeholder={t("admin.userPassword.passwordPlaceholder")}
                  className="h-10 w-full rounded-xl border border-[#e4e4e7] bg-[#ffffff] pl-3 pr-10 font-mono text-sm text-[#111113] outline-none placeholder:font-sans placeholder:text-[#a1a1aa] focus:border-[#111113]"
                />
                <button
                  type="button"
                  onClick={() => setVisible((prev) => !prev)}
                  aria-label={visible ? t("auth.hidePassword") : t("auth.showPassword")}
                  className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#111113]"
                >
                  {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            {error ? (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="h-9 cursor-pointer rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 text-xs font-medium text-[#3f3f46] hover:bg-[#fafafa]"
              >
                {t("admin.userPassword.close")}
              </button>
              <button
                type="submit"
                disabled={saving || !password}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#111113] px-4 text-xs font-medium text-[#ffffff] transition hover:bg-[#27272a] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
                <span>{saving ? t("admin.userPassword.saving") : t("admin.userPassword.submit")}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
