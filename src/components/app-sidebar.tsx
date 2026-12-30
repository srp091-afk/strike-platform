"use client";

import {
  Bot,
  CreditCard,
  Globe,
  Inbox,
  LayoutDashboard,
  Megaphone,
  Send,
  Lock,
  Sparkles,
  Menu,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Share2,
  ShieldCheck,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";

import { AccountMenu } from "@/components/account-menu";
import { NoticeBell } from "@/components/notice-bell";
import type { ClientAccount } from "@/lib/active-account";
import type { AccountProfile } from "@/lib/auth-user";
import { tierLabel, formatSc } from "@/lib/billing-catalog";
import { CREDITS_LOW_SC } from "@/lib/credits-policy";
import type { CabinetNotice } from "@/lib/cabinet-notices";
import type { AgentTier } from "@/lib/config/pricing";
import { Logo } from "@/components/ui/Logo";
import type { TranslationKey } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import { bottomNav, isNavActive, mainNav, type NavItem } from "@/lib/navigation";
import { sectionForNavHref, type WorkspaceSection } from "@/lib/team-permissions";
import { CRM_LEADS_SEEN_EVENT, countUnseenCrmLeads, readCrmLastSeen } from "@/lib/crm/seen";
import { jsonFetcher, preloadNavData } from "@/lib/swr";
import { cn } from "@/lib/utils";

const ICONS: Record<NavItem["icon"], LucideIcon> = {
  dashboard: LayoutDashboard,
  agents: Bot,
  sites: Globe,
  crm: Inbox,
  ads: Megaphone,
  outreach: Send,
  smm: Share2,
  chats: MessagesSquare,
  tasks: Sparkles,
  billing: CreditCard,
  settings: Settings,
};

const COLLAPSE_KEY = "strike.sidebar.collapsed";

const NAV_LABEL_KEYS: Record<NavItem["icon"], TranslationKey> = {
  dashboard: "shell.nav.dashboard",
  agents: "shell.nav.agents",
  sites: "shell.nav.sites",
  crm: "shell.nav.crm",
  ads: "shell.nav.ads",
  outreach: "shell.nav.leads",
  smm: "shell.nav.smm",
  chats: "shell.nav.chats",
  tasks: "shell.nav.aiTasks",
  billing: "shell.nav.billing",
  settings: "shell.nav.settings",
};

function NavLink({
  item,
  pathname,
  collapsed,
  locked = false,
  badge = 0,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  collapsed: boolean;
  locked?: boolean;
  badge?: number;
  onNavigate?: () => void;
}) {
  const { t } = useI18n();
  const label = t(NAV_LABEL_KEYS[item.icon]);
  const Icon = ICONS[item.icon];
  const count = locked ? 0 : badge;
  const active = !item.soon && !locked && isNavActive(pathname, item.href);
  const className = cn(
    "relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
    collapsed && "justify-center px-0",
    active ? "bg-strike/10 text-strike" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
    item.soon && "cursor-default text-gray-400 hover:bg-transparent hover:text-gray-400",
    locked && "opacity-50",
  );
  const content = (
    <>
      {active ? <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-strike" /> : null}
      <Icon className="size-[18px] shrink-0" strokeWidth={1.75} />
      {item.beta && collapsed && !locked ? <span aria-hidden className="absolute right-2 top-2 size-1.5 rounded-full bg-strike" /> : null}
      {count > 0 && collapsed ? <span aria-hidden className={`absolute right-1.5 top-1.5 size-2 rounded-full ${item.href === "/crm" ? "bg-[#cf0234]" : "bg-strike"}`} /> : null}
      {locked && collapsed ? <Lock aria-hidden className="absolute right-1.5 top-1.5 size-3" strokeWidth={2.25} /> : null}
      {collapsed ? null : <span className="min-w-0 flex-1 truncate">{label}</span>}
      {item.beta && !collapsed && !locked ? (
        <span className="shrink-0 rounded-full bg-strike/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-wide text-strike ring-1 ring-inset ring-strike/20">
          Beta
        </span>
      ) : null}
      {locked && !collapsed ? <Lock aria-hidden className="size-3.5 shrink-0" strokeWidth={2} /> : null}
      {count > 0 && !collapsed ? (
        <span className={`shrink-0 rounded-full px-1.5 text-[10px] font-semibold leading-4 text-[#fff] ${item.href === "/crm" ? "bg-[#cf0234]" : "bg-strike"}`}>
          <span>{count > 99 ? "99+" : count}</span>
        </span>
      ) : null}
      {item.soon && !collapsed ? (
        <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
          {t("shell.soon")}
        </span>
      ) : null}
    </>
  );

  if (item.soon) {
    return (
      <span aria-disabled="true" title={collapsed ? `${label} — ${t("shell.soonSuffix")}` : undefined} className={className}>
        {content}
      </span>
    );
  }

  return (
    <Link
      href={item.href}
      prefetch
      aria-current={active ? "page" : undefined}
      title={collapsed ? (locked ? `${label} — ${t("shell.unavailableSuffix")}` : item.beta ? `${label} (Beta)` : label) : undefined}
      onMouseEnter={() => preloadNavData(item.href)}
      onFocus={() => preloadNavData(item.href)}
      onClick={onNavigate}
      className={className}
    >
      {content}
    </Link>
  );
}

function CreditIndicator({
  tier,
  credits,
  collapsed,
  onNavigate,
}: {
  tier: AgentTier;
  credits: number;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const low = credits < CREDITS_LOW_SC;
  const label = `${tierLabel(tier)} · ${formatSc(credits)} SC`;
  return (
    <Link
      href="/dashboard/billing"
      onClick={onNavigate}
      title={label}
      className={cn(
        "flex h-9 items-center rounded-lg px-3 text-xs font-semibold tabular-nums",
        collapsed && "justify-center px-0",
        low ? "text-red-600" : "text-gray-500 hover:text-gray-800",
      )}
    >
      {collapsed ? formatSc(credits) : label}
    </Link>
  );
}

function SidebarBody({
  account,
  clients,
  activeAccountId,
  isSeatOnly = false,
  allowedSections,
  canAccessBilling = true,
  canSeeCreditsBalance = true,
  lockedHrefs,
  wallet,
  notices,
  noticeCabinetId,
  readNoticeKeys,
  dismissedNoticeKeys = [],
  taskCount,
  crmCount,
  isPlatformAdmin = false,
  collapsed,
  pathname,
  onToggle,
  onNavigate,
  toggleIcon,
}: {
  account: AccountProfile | null;
  clients: ClientAccount[];
  activeAccountId: string;
  isSeatOnly?: boolean;
  allowedSections?: readonly WorkspaceSection[];
  canAccessBilling?: boolean;
  canSeeCreditsBalance?: boolean;
  lockedHrefs: readonly string[];
  wallet: { tier: AgentTier; credits: number } | null;
  notices: CabinetNotice[];
  noticeCabinetId: string;
  readNoticeKeys: readonly string[];
  dismissedNoticeKeys?: readonly string[];
  taskCount: number;
  crmCount: number;
  isPlatformAdmin?: boolean;
  collapsed: boolean;
  pathname: string;
  onToggle?: () => void;
  onNavigate?: () => void;
  toggleIcon?: "collapse" | "close";
}) {
  const { t } = useI18n();
  const visibleMainNav = allowedSections
    ? mainNav.filter((item) => {
        const sec = sectionForNavHref(item.href);
        return !sec || allowedSections.includes(sec);
      })
    : mainNav;

  const visibleBottomNav = bottomNav.filter((item) => {
    const sec = sectionForNavHref(item.href);
    if (sec === "billing") return canAccessBilling;
    if (sec === "settings") return !allowedSections || allowedSections.includes("settings");
    return !allowedSections || !sec || allowedSections.includes(sec);
  });

  const homeHref = !allowedSections || allowedSections.includes("dashboard") ? "/dashboard" : "/crm";

  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex shrink-0 items-center px-3", collapsed ? "flex-col gap-1 py-3" : "h-14 justify-between")}>
        {collapsed ? null : (
          <Link href={homeHref} aria-label="STRIKE" onClick={onNavigate} className="flex items-center pl-2">
            <Logo variant="dark" />
          </Link>
        )}
        <div className={cn("flex items-center", collapsed && "flex-col gap-1")}>
          {noticeCabinetId || notices.length > 0 ? (
            <NoticeBell
              notices={notices}
              cabinetId={noticeCabinetId}
              readKeys={readNoticeKeys}
              dismissedKeys={dismissedNoticeKeys}
              compact={collapsed}
            />
          ) : null}
          {onToggle ? (
            <button
              type="button"
              onClick={onToggle}
              aria-label={toggleIcon === "close" ? t("shell.closeMenu") : collapsed ? t("shell.expandMenu") : t("shell.collapseMenu")}
              className="grid size-8 place-items-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
            >
              {toggleIcon === "close" ? (
                <X className="size-[18px]" strokeWidth={1.75} />
              ) : collapsed ? (
                <PanelLeftOpen className="size-[18px]" strokeWidth={1.75} />
              ) : (
                <PanelLeftClose className="size-[18px]" strokeWidth={1.75} />
              )}
            </button>
          ) : null}
        </div>
      </div>

      <nav aria-label={t("shell.mainMenuAria")} className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
        {visibleMainNav.map((item) => (
          <NavLink
            key={item.href}
            item={item}
            pathname={pathname}
            collapsed={collapsed}
            locked={lockedHrefs.includes(item.href)}
            badge={item.href === "/crm" ? crmCount : item.href === "/ai-tasks" && !lockedHrefs.includes(item.href) ? taskCount : 0}
            onNavigate={onNavigate}
          />
        ))}
      </nav>

      <div className="flex shrink-0 flex-col gap-1 border-t border-gray-200 px-3 py-3">
        {canSeeCreditsBalance && wallet ? (
          <CreditIndicator tier={wallet.tier} credits={wallet.credits} collapsed={collapsed} onNavigate={onNavigate} />
        ) : null}
        {visibleBottomNav.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} collapsed={collapsed} onNavigate={onNavigate} />
        ))}
        {isPlatformAdmin ? (
          <Link
            href="/admin/support"
            prefetch
            aria-current={isNavActive(pathname, "/admin/support") ? "page" : undefined}
            title={collapsed ? t("shell.adminSupport") : undefined}
            onClick={onNavigate}
            className={cn(
              "relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
              collapsed && "justify-center px-0",
              isNavActive(pathname, "/admin/support")
                ? "bg-strike/10 text-strike"
                : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
            )}
          >
            {isNavActive(pathname, "/admin/support") ? (
              <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-strike" />
            ) : null}
            <ShieldCheck className="size-[18px] shrink-0" strokeWidth={1.75} />
            {collapsed ? null : <span className="min-w-0 flex-1 truncate">{t("shell.adminSupport")}</span>}
          </Link>
        ) : null}
        {account ? (
          <div className="mt-1 border-t border-gray-100 pt-2">
            <AccountMenu
              account={account}
              collapsed={collapsed}
              clients={clients}
              activeAccountId={activeAccountId}
              isSeatOnly={isSeatOnly}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Левая навигация портала. На десктопе сворачивается в узкую панель с иконками (состояние помнится),
 * на мобильных скрыта: сверху фиксированная полоса с бургером, меню выезжает слева.
 */
export function AppSidebar({
  account,
  clients = [],
  activeAccountId = "",
  isSeatOnly = false,
  allowedSections,
  canAccessBilling = true,
  canSeeCreditsBalance = true,
  lockedHrefs = [],
  wallet = null,
  notices = [],
  noticeCabinetId = "",
  readNoticeKeys = [],
  dismissedNoticeKeys = [],
  taskCount = 0,
  crmUserId = "",
  crmCreatedAt = [],
  isPlatformAdmin = false,
}: {
  account: AccountProfile | null;
  clients?: ClientAccount[];
  activeAccountId?: string;
  isSeatOnly?: boolean;
  allowedSections?: readonly WorkspaceSection[];
  canAccessBilling?: boolean;
  canSeeCreditsBalance?: boolean;
  lockedHrefs?: readonly string[];
  wallet?: { tier: AgentTier; credits: number } | null;
  notices?: CabinetNotice[];
  noticeCabinetId?: string;
  readNoticeKeys?: readonly string[];
  dismissedNoticeKeys?: readonly string[];
  taskCount?: number;
  crmUserId?: string;
  crmCreatedAt?: readonly string[];
  isPlatformAdmin?: boolean;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [seenAt, setSeenAt] = useState<string | null>(null);
  const crmOpen = Boolean(crmUserId) && !lockedHrefs.includes("/crm");
  const times = useSWR<{ createdAt: string[] }>(crmOpen ? "/api/crm/leads?view=times" : null, jsonFetcher, {
    fallbackData: { createdAt: [...crmCreatedAt] },
    refreshInterval: crmOpen ? 10000 : 0,
    revalidateOnFocus: true,
  });
  const liveNoticeFeed = useSWR<{
    notices: CabinetNotice[];
    readKeys: string[];
    dismissedKeys?: string[];
    cabinetId?: string;
  }>(
    noticeCabinetId ? "/api/notices" : null,
    jsonFetcher,
    {
      fallbackData: {
        notices,
        readKeys: [...readNoticeKeys],
        dismissedKeys: [...dismissedNoticeKeys],
        cabinetId: noticeCabinetId,
      },
      refreshInterval: noticeCabinetId ? 15000 : 0,
      revalidateOnFocus: true,
    },
  );
  const effectiveNotices = liveNoticeFeed.data?.notices ?? notices;
  const effectiveReadKeys = liveNoticeFeed.data?.readKeys ?? readNoticeKeys;
  const effectiveDismissedKeys = liveNoticeFeed.data?.dismissedKeys ?? dismissedNoticeKeys;
  const effectiveNoticeCabinetId = liveNoticeFeed.data?.cabinetId || noticeCabinetId;
  const onCrm = pathname === "/crm" || pathname.startsWith("/crm/");
  const crmCount = !crmOpen || onCrm || seenAt === null ? 0 : countUnseenCrmLeads(times.data?.createdAt ?? crmCreatedAt, seenAt);

  useEffect(() => {
    function sync() {
      setSeenAt(readCrmLastSeen(crmUserId));
    }
    sync();
    window.addEventListener(CRM_LEADS_SEEN_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CRM_LEADS_SEEN_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [crmUserId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === "1");
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      return next;
    });
  }

  return (
    <>
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 border-r border-gray-200 bg-[#fff] transition-[width] duration-200 lg:block",
          collapsed ? "w-[68px]" : "w-60",
        )}
      >
        <SidebarBody
          account={account}
          clients={clients}
          activeAccountId={activeAccountId}
          isSeatOnly={isSeatOnly}
          allowedSections={allowedSections}
          canAccessBilling={canAccessBilling}
          canSeeCreditsBalance={canSeeCreditsBalance}
          lockedHrefs={lockedHrefs}
          wallet={wallet}
          notices={effectiveNotices}
          noticeCabinetId={effectiveNoticeCabinetId}
          readNoticeKeys={effectiveReadKeys}
          dismissedNoticeKeys={effectiveDismissedKeys}
          taskCount={taskCount}
          crmCount={crmCount}
          isPlatformAdmin={isPlatformAdmin}
          collapsed={collapsed}
          pathname={pathname}
          onToggle={toggleCollapsed}
        />
      </aside>

      <div className="fixed inset-x-0 top-0 z-40 flex h-12 items-center gap-3 border-b border-gray-200 bg-[#fff] px-3 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label={t("shell.openMenu")}
          aria-expanded={mobileOpen}
          className="grid size-9 place-items-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100"
        >
          <Menu className="size-5" strokeWidth={1.75} />
        </button>
        <Link href={!allowedSections || allowedSections.includes("dashboard") ? "/dashboard" : "/crm"} aria-label="STRIKE" className="flex items-center">
          <Logo variant="dark" />
        </Link>
        {noticeCabinetId || notices.length > 0 ? (
          <NoticeBell
            notices={effectiveNotices}
            cabinetId={effectiveNoticeCabinetId}
            readKeys={effectiveReadKeys}
            dismissedKeys={effectiveDismissedKeys}
            className="ml-auto"
          />
        ) : null}
      </div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label={t("shell.closeMenu")}
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 bg-gray-900/40"
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-gray-200 bg-[#fff] shadow-xl">
            <SidebarBody
              account={account}
              clients={clients}
              activeAccountId={activeAccountId}
              isSeatOnly={isSeatOnly}
              allowedSections={allowedSections}
              canAccessBilling={canAccessBilling}
              canSeeCreditsBalance={canSeeCreditsBalance}
              lockedHrefs={lockedHrefs}
              wallet={wallet}
              notices={effectiveNotices}
              noticeCabinetId={effectiveNoticeCabinetId}
              readNoticeKeys={effectiveReadKeys}
              dismissedNoticeKeys={effectiveDismissedKeys}
              taskCount={taskCount}
              crmCount={crmCount}
              isPlatformAdmin={isPlatformAdmin}
              collapsed={false}
              pathname={pathname}
              onToggle={() => setMobileOpen(false)}
              onNavigate={() => setMobileOpen(false)}
              toggleIcon="close"
            />
          </aside>
        </div>
      ) : null}
    </>
  );
}

/** Заглушка на время загрузки профиля: держит место под сайдбар, чтобы контент не прыгал. */
export function AppSidebarSkeleton() {
  return (
    <>
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-gray-200 bg-[#fff] lg:block" />
      <div className="fixed inset-x-0 top-0 z-40 h-12 border-b border-gray-200 bg-[#fff] lg:hidden" />
    </>
  );
}
