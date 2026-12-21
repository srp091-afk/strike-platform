"use client";

import { Check, Globe, Loader2 } from "lucide-react";
import { useActionState, useState } from "react";

import { requestEmailChange, updateDisplayName, type NameState, type NoticeState } from "@/app/settings/actions";
import { Button } from "@/components/ui/button";
import { APP_LOCALES, APP_LOCALE_META, type AppLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

import { cardClass, fieldClass, SettingsStatus } from "./settings-ui";

const nameState: NameState = { ok: false, error: null, savedName: null };
const emailState: NoticeState = { ok: false, error: null, notice: null };

const readonlyClass =
  "h-11 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-400 outline-none";

export function SettingsForm({
  email,
  pendingEmail,
  googleName,
  displayName,
}: {
  email: string;
  pendingEmail: string | null;
  googleName: string;
  displayName: string;
}) {
  const { locale, setLocale, pending: localePending, t } = useI18n();
  const [name, saveName, namePending] = useActionState(updateDisplayName, nameState);
  const [mail, saveMail, mailPending] = useActionState(requestEmailChange, emailState);
  const [editing, setEditing] = useState(false);
  const shownName = name.savedName ?? displayName;
  const showMailForm = editing || Boolean(mail.notice || mail.error);

  return (
    <div className="space-y-4">
      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <Globe className="mt-0.5 size-4 shrink-0 text-zinc-400" strokeWidth={1.75} />
          <div className="min-w-0">
            <p className="text-sm font-medium text-white">
              <span>{t("settings.language.title")}</span>
            </p>
            <p className="mt-1 text-sm text-zinc-400">
              <span>{t("settings.language.description")}</span>
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("settings.language.title")}>
          {APP_LOCALES.map((code: AppLocale) => {
            const meta = APP_LOCALE_META[code];
            const active = locale === code;
            return (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={localePending}
                onClick={() => void setLocale(code)}
                className={cn(
                  "flex h-11 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 text-sm font-medium transition-colors disabled:opacity-60",
                  active
                    ? "border-white bg-white text-black"
                    : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600 hover:text-white",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={cn("text-[11px] font-semibold tracking-wider", active ? "text-zinc-500" : "text-zinc-500")}>
                    {meta.shortLabel}
                  </span>
                  <span className="truncate">{meta.nativeName}</span>
                </span>
                {localePending && active ? (
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                ) : active ? (
                  <Check className="size-4 shrink-0" strokeWidth={2.25} />
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className={cardClass}>
        <div>
          <p className="text-sm font-medium text-white">
            <span>{t("settings.profile.sectionTitle")}</span>
          </p>
          <p className="mt-1 text-sm text-zinc-400">
            <span>{t("settings.profile.sectionDescription")}</span>
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="block min-w-0 flex-1 space-y-2">
            <span className="text-sm font-medium text-zinc-400">{t("settings.profile.emailLabel")}</span>
            <input readOnly value={email} className={readonlyClass} />
          </label>
          <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => setEditing((current) => !current)}>
            <span>{showMailForm ? t("settings.profile.hideEmail") : t("settings.profile.editEmail")}</span>
          </Button>
        </div>
        {pendingEmail ? (
          <p className="rounded-xl border border-zinc-800 bg-black px-3 py-2 text-sm text-zinc-300">
            <span>{t("settings.profile.pendingEmailNotice", { email: pendingEmail })}</span>
          </p>
        ) : null}
        {showMailForm ? (
          <form action={saveMail} className="space-y-4">
            <label className="block space-y-2">
              <span className="text-sm font-medium text-zinc-400">{t("settings.profile.newEmailLabel")}</span>
              <input
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="name@company.com"
                className={fieldClass}
              />
            </label>
            <SettingsStatus error={mail.error} notice={mail.notice} />
            <Button type="submit" disabled={mailPending}>
              <span>{mailPending ? t("settings.profile.sendingConfirmation") : t("settings.profile.sendConfirmation")}</span>
            </Button>
          </form>
        ) : null}
        <form action={saveName} className="space-y-5">
          <label className="block space-y-2">
            <span className="text-sm font-medium text-zinc-400">{t("settings.profile.googleNameLabel")}</span>
            <input readOnly value={googleName || "—"} className={readonlyClass} />
          </label>
          <label className="block space-y-2">
            <span className="text-sm font-medium text-zinc-400">{t("settings.profile.displayNameLabel")}</span>
            <input name="display_name" key={shownName} defaultValue={shownName} maxLength={80} required className={fieldClass} />
          </label>
          <SettingsStatus error={name.error} notice={name.ok ? t("settings.profile.nameSaved") : null} />
          <Button type="submit" disabled={namePending}>
            <span>{namePending ? t("settings.profile.savingName") : t("settings.profile.saveName")}</span>
          </Button>
        </form>
      </section>
    </div>
  );
}
