"use client";

import { Building2, Loader2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { performWorkspaceSwitch } from "@/lib/account-switch";
import { useI18n } from "@/lib/i18n/locale-provider";

export function DelegatedSettingsBanner({
  clientEmail,
  ownEmail,
  ownAccountId,
  isSeatOnly = false,
}: {
  clientEmail: string;
  ownEmail: string;
  ownAccountId: string;
  isSeatOnly?: boolean;
}) {
  const { t } = useI18n();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function returnToOwn() {
    if (switching) return;
    setError(null);
    setSwitching(true);
    const result = await performWorkspaceSwitch(ownAccountId, {
      targetIsDelegated: false,
      targetPath: "/settings",
    });
    if (!result.ok) {
      setError(result.error || t("shell.account.switchError"));
      setSwitching(false);
    }
  }

  return (
    <div className="mb-5 flex max-w-2xl flex-col gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/20 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Building2 className="mt-0.5 size-4 shrink-0 text-amber-500" strokeWidth={2} />
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium text-white">
            <span>{t("settings.delegatedBanner.title", { clientEmail })}</span>
          </p>
          <p className="text-xs leading-5 text-zinc-400">
            <span>{t("settings.delegatedBanner.description", { ownEmail })}</span>
          </p>
          {error ? (
            <p className="text-xs text-red-400">
              <span>{error}</span>
            </p>
          ) : null}
        </div>
      </div>
      {!isSeatOnly ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={switching}
          onClick={() => void returnToOwn()}
          className="shrink-0"
        >
          {switching ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>
            {switching
              ? t("settings.delegatedBanner.returning")
              : t("settings.delegatedBanner.returnButton")}
          </span>
        </Button>
      ) : null}
    </div>
  );
}
