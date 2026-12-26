"use client";

import { Loader2, Lock } from "lucide-react";
import { useState } from "react";

import type { DelegationRow } from "@/app/settings/access-actions";
import { Button } from "@/components/ui/button";
import { performWorkspaceSwitch } from "@/lib/account-switch";
import { useI18n } from "@/lib/i18n/locale-provider";

const fieldClass =
  "h-11 w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white outline-none transition-colors placeholder:text-zinc-600 focus:border-white";

export function AccessPanel({
  initialRows,
  loadError,
  isDelegated = false,
  clientEmail = "",
  ownAccountId = "",
  isSeatOnly = false,
}: {
  initialRows: DelegationRow[];
  loadError: string | null;
  isDelegated?: boolean;
  clientEmail?: string;
  ownAccountId?: string;
  isSeatOnly?: boolean;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState(initialRows);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(loadError);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [switchingOwn, setSwitchingOwn] = useState(false);

  async function switchToOwnAccount() {
    if (switchingOwn || !ownAccountId) return;
    setMessage(null);
    setSwitchingOwn(true);
    const result = await performWorkspaceSwitch(ownAccountId, {
      targetIsDelegated: false,
      targetPath: "/settings",
    });
    if (!result.ok) {
      setMessage(result.error || t("shell.account.switchError"));
      setSwitchingOwn(false);
    }
  }

  if (isDelegated) {
    return (
      <div className="max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-sm">
        <div className="flex items-start gap-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-zinc-400">
            <Lock className="size-4" strokeWidth={2} />
          </span>
          <div className="min-w-0 space-y-2">
            <p className="text-sm font-semibold text-white">
              <span>{t("settings.access.delegatedTitle")}</span>
            </p>
            <p className="text-sm leading-6 text-zinc-400">
              <span>{t("settings.access.delegatedDescription", { clientEmail: clientEmail || "—" })}</span>
            </p>
            {message ? (
              <p className="text-xs text-red-400">
                <span>{message}</span>
              </p>
            ) : null}
            {!isSeatOnly && ownAccountId ? (
              <div className="pt-2">
                <Button
                  type="button"
                  disabled={switchingOwn}
                  onClick={() => void switchToOwnAccount()}
                >
                  {switchingOwn ? <Loader2 className="size-4 animate-spin" /> : null}
                  <span>
                    {switchingOwn
                      ? t("settings.delegatedBanner.returning")
                      : t("settings.access.switchToOwnButton")}
                  </span>
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  async function grant() {
    if (pending) return;
    setMessage(null);
    setSaved(false);
    setPending(true);
    try {
      const response = await fetch("/api/settings/access", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        code?: string;
        row?: DelegationRow;
      } | null;
      if (!response.ok || !payload?.ok) {
        setMessage(
          payload?.code === "DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN"
            ? t("settings.access.errDelegatedForbidden")
            : payload?.error || t("settings.access.errDelegatedForbidden"),
        );
        return;
      }
      if (payload.row) {
        setRows((current) => [payload.row!, ...current.filter((item) => item.id !== payload.row!.id)]);
      }
      setEmail("");
      setSaved(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("settings.access.errDelegatedForbidden"));
    } finally {
      setPending(false);
    }
  }

  async function revoke(id: string) {
    if (pending) return;
    setMessage(null);
    setPending(true);
    try {
      const response = await fetch(`/api/settings/access?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        code?: string;
      } | null;
      if (!response.ok || !payload?.ok) {
        setMessage(
          payload?.code === "DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN"
            ? t("settings.access.errDelegatedForbidden")
            : payload?.error || t("settings.access.errDelegatedForbidden"),
        );
        return;
      }
      setRows((current) => current.filter((row) => row.id !== id));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("settings.access.errDelegatedForbidden"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="max-w-lg space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-sm">
      <div>
        <p className="text-sm font-medium text-zinc-200">
          <span>{t("settings.access.title")}</span>
        </p>
        <p className="mt-1 text-sm text-zinc-400">
          <span>{t("settings.access.description")}</span>
        </p>
      </div>
      <div className="flex gap-2">
        <input
          type="email"
          value={email}
          placeholder="agency@example.com"
          autoComplete="off"
          className={fieldClass}
          onChange={(event) => setEmail(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (!pending) void grant();
          }}
        />
        <Button type="button" disabled={pending} onClick={() => void grant()} className="shrink-0">
          <span>{pending ? t("settings.access.saving") : t("settings.access.grantButton")}</span>
        </Button>
      </div>
      {message ? <p className="text-sm text-red-300">{message}</p> : null}
      {saved ? <p className="text-sm text-zinc-300">{t("settings.access.granted")}</p> : null}
      <ul className="space-y-2">
        {rows.length === 0 ? <li className="text-sm text-zinc-400">{t("settings.access.empty")}</li> : null}
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-black px-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-sm text-white">{row.delegateEmail}</span>
              <span className="block text-xs text-zinc-500">
                {row.delegateId ? t("settings.access.accountFound") : t("settings.access.accountPending")}
              </span>
            </span>
            <button
              type="button"
              disabled={pending}
              onClick={() => void revoke(row.id)}
              className="shrink-0 text-sm font-medium text-red-300 disabled:opacity-40"
            >
              <span>{t("settings.access.revoke")}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
