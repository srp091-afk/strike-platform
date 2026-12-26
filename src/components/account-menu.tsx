"use client";

import { Loader2, LogOut } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { clearWorkspaceClientCaches, performWorkspaceSwitch } from "@/lib/account-switch";
import { setActiveAccountHeader, type ClientAccount } from "@/lib/active-account";
import type { AccountProfile } from "@/lib/auth-user";
import { clearLocaleCookieClient, useI18n } from "@/lib/i18n/locale-provider";
import { createSupabaseBrowserClient } from "@/lib/supabase";
import { cn } from "@/lib/utils";

function initials(name: string, email: string) {
  const source = name.trim() || email.trim() || "S";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/** Профиль внизу сайдбара: аватар, имя и меню выхода. В свёрнутом сайдбаре остаётся только аватар. */
export function AccountMenu({
  account,
  collapsed = false,
  clients = [],
  activeAccountId,
  isSeatOnly = false,
}: {
  account: AccountProfile;
  collapsed?: boolean;
  clients?: ClientAccount[];
  activeAccountId?: string;
  isSeatOnly?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const letters = initials(account.displayName, account.email);
  const currentId = activeAccountId || account.id;
  const currentClient = clients.find((client) => client.id === currentId) ?? null;
  const busy = pending || switchingId !== null;

  useEffect(() => {
    if (switchingId !== null) return;
    setActiveAccountHeader(currentClient ? currentClient.id : "");
  }, [currentClient, switchingId]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function signOut() {
    if (busy) return;
    setPending(true);
    setSwitchError(null);
    await fetch("/api/account/switch", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: account.id }),
    }).catch(() => null);
    clearWorkspaceClientCaches();
    setActiveAccountHeader("");
    clearLocaleCookieClient();
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  async function choose(accountId: string) {
    if (busy) return;
    if (accountId === currentId) {
      setOpen(false);
      return;
    }
    setSwitchError(null);
    setSwitchingId(accountId);
    const result = await performWorkspaceSwitch(accountId, {
      pathname,
      targetIsDelegated: accountId !== account.id,
    });
    if (!result.ok) {
      setSwitchError(result.error || t("shell.account.switchError"));
      setSwitchingId(null);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={collapsed ? account.displayName : undefined}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex w-full items-center gap-3 rounded-lg p-2 text-left transition-colors hover:bg-gray-100",
          collapsed && "justify-center",
        )}
      >
        {account.avatarUrl && !avatarFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={account.avatarUrl}
            alt=""
            className="size-8 shrink-0 rounded-full object-cover"
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-gray-900 font-heading text-xs font-semibold text-gray-50">
            {letters}
          </span>
        )}
        {collapsed ? null : (
          <span className="min-w-0 flex-1">
            <span className="block truncate font-heading text-sm font-semibold text-gray-900">{account.displayName}</span>
            <span className="block truncate text-xs text-gray-500">
              {currentClient ? t("shell.account.workspaceLabel", { name: currentClient.name }) : account.email}
            </span>
          </span>
        )}
      </button>
      {open ? (
        <div
          role="menu"
          className={cn(
            "absolute bottom-[calc(100%+0.5rem)] z-50 w-56 rounded-xl border border-gray-200 bg-[#fff] p-1.5 shadow-lg",
            collapsed ? "left-0" : "inset-x-0 w-auto",
          )}
        >
          <p className="truncate px-2.5 py-2 text-xs text-gray-500">{account.email}</p>
          {switchError ? (
            <p className="mx-1.5 mb-1.5 rounded-lg bg-red-50 px-2 py-1.5 text-xs text-red-700">
              <span>{switchError}</span>
            </p>
          ) : null}
          {!isSeatOnly ? (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void choose(account.id)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium hover:bg-gray-100 disabled:opacity-60",
                currentClient ? "text-gray-700" : "text-gray-900",
              )}
            >
              <span className="truncate">
                {switchingId === account.id ? t("shell.account.switching") : t("shell.account.myAccount")}
              </span>
              {switchingId === account.id ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-gray-500" />
              ) : null}
            </button>
          ) : null}
          {clients.length > (isSeatOnly ? 1 : 0) ? (
            <div className="mt-1 border-t border-gray-100 pt-1">
              <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-widest text-gray-400">
                {isSeatOnly ? t("shell.account.teams") : t("shell.account.clients")}
              </p>
              {clients.map((client) => {
                const isSwitching = switchingId === client.id;
                return (
                  <button
                    key={client.id}
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    onClick={() => void choose(client.id)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-gray-100 disabled:opacity-60",
                      client.id === currentId ? "font-semibold text-gray-900" : "text-gray-700",
                    )}
                  >
                    <span className="truncate">
                      {isSwitching ? t("shell.account.switching") : client.name}
                    </span>
                    {isSwitching ? (
                      <Loader2 className="size-3.5 shrink-0 animate-spin text-gray-500" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void signOut()}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-700 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40"
          >
            <LogOut className="size-4" strokeWidth={2} />
            {t("shell.account.signOut")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
