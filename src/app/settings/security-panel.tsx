"use client";

import { AlertTriangle, Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type Ref } from "react";

import { updatePassword, type NoticeState } from "@/app/settings/actions";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import type { SignInMethod } from "@/lib/auth-user";
import { useI18n } from "@/lib/i18n/locale-provider";

import { cardClass, fieldClass, SettingsStatus } from "./settings-ui";

const initialState: NoticeState = { ok: false, error: null, notice: null };

export function SecurityPanel({
  methods,
  isDelegated = false,
  ownEmail = "",
  isPlatformAdmin = false,
}: {
  methods: SignInMethod[];
  isDelegated?: boolean;
  ownEmail?: string;
  isPlatformAdmin?: boolean;
}) {
  const { t } = useI18n();
  const [state, action, pending] = useActionState(updatePassword, initialState);
  const [visible, setVisible] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const passwordReady = methods.includes("email");
  const googleReady = methods.includes("google");

  useEffect(() => {
    if (!state.ok || !state.notice) return;
    toast.success(state.notice);
    formRef.current?.reset();
  }, [state]);

  function focusNewPassword() {
    const field = passwordRef.current;
    if (!field) return;
    field.scrollIntoView({ behavior: "smooth", block: "center" });
    field.focus({ preventScroll: true });
  }

  return (
    <div className="space-y-4">
      <section className={cardClass}>
        <div>
          <p className="text-sm font-medium text-white">
            <span>{t("settings.security.methodsTitle")}</span>
          </p>
          <p className="mt-1 text-sm text-zinc-400">
            <span>{t("settings.security.methodsDescription")}</span>
          </p>
        </div>
        <ul className="space-y-3">
          <li className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-sm font-medium text-zinc-200">{t("settings.security.googleTitle")}</span>
              <span className="mt-0.5 block text-sm text-zinc-500">
                {googleReady ? t("settings.security.googleActiveHint") : t("settings.security.googleInactiveHint")}
              </span>
            </span>
            <span className="shrink-0 text-sm text-zinc-300">
              {googleReady ? t("settings.security.statusActive") : t("settings.security.statusNone")}
            </span>
          </li>
          <li className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-sm font-medium text-zinc-200">{t("settings.security.emailPasswordTitle")}</span>
              <span className="mt-0.5 block text-sm text-zinc-500">
                {passwordReady ? t("settings.security.passwordActiveHint") : t("settings.security.passwordInactiveHint")}
              </span>
            </span>
            <span className="shrink-0 text-sm text-zinc-300">
              {passwordReady ? t("settings.security.statusActive") : t("settings.security.statusNone")}
            </span>
          </li>
        </ul>
        {!isDelegated && !passwordReady ? (
          <button type="button" onClick={focusNewPassword} className="cursor-pointer text-left text-sm font-medium text-strike">
            <span>{t("settings.security.setBackupPasswordLink")}</span>
          </button>
        ) : null}
      </section>

      {isDelegated ? (
        <section className={cardClass}>
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-500" />
            <div className="space-y-2">
              <p className="text-sm font-medium text-white">
                <span>{t("settings.security.delegatedTitle")}</span>
              </p>
              <p className="text-sm leading-6 text-zinc-400">
                <span>{t("settings.security.delegatedDescription", { email: ownEmail || "auth.uid()" })}</span>
              </p>
              {isPlatformAdmin ? (
                <Link
                  href="/admin/support"
                  className="inline-flex text-sm font-medium text-[#D91E48] underline underline-offset-4 transition-colors hover:text-rose-400"
                >
                  {t("settings.security.delegatedAdminLink")}
                </Link>
              ) : null}
            </div>
          </div>
        </section>
      ) : (
        <form ref={formRef} action={action} className={cardClass}>
          <div>
            <p className="text-sm font-medium text-white">
              <span>{passwordReady ? t("settings.security.changePasswordTitle") : t("settings.security.setPasswordTitle")}</span>
            </p>
            <p className="mt-1 text-sm text-zinc-400">
              <span>{t("settings.security.passwordHint")}</span>
            </p>
          </div>
          <label className="block space-y-2">
            <span className="text-sm font-medium text-zinc-400">{t("settings.security.newPasswordLabel")}</span>
            <PasswordField
              inputRef={passwordRef}
              id="settings-new-password"
              name="password"
              visible={visible}
              onToggleVisible={() => setVisible((prev) => !prev)}
              toggleLabel={visible ? t("settings.security.hidePassword") : t("settings.security.showPassword")}
              autoComplete="new-password"
            />
          </label>
          <label className="block space-y-2">
            <span className="text-sm font-medium text-zinc-400">{t("settings.security.confirmPasswordLabel")}</span>
            <PasswordField
              name="confirm"
              visible={visible}
              onToggleVisible={() => setVisible((prev) => !prev)}
              toggleLabel={visible ? t("settings.security.hidePassword") : t("settings.security.showPassword")}
              autoComplete="new-password"
            />
          </label>
          <div className="flex flex-col gap-4 pt-2">
            <SettingsStatus error={state.error} notice={state.notice} />
            <Button type="submit" disabled={pending}>
              <span>
                {pending
                  ? t("settings.security.savingPassword")
                  : passwordReady
                    ? t("settings.security.updatePassword")
                    : t("settings.security.setPasswordTitle")}
              </span>
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function PasswordField({
  name,
  visible,
  onToggleVisible,
  toggleLabel,
  autoComplete,
  id,
  inputRef,
}: {
  name: string;
  visible: boolean;
  onToggleVisible: () => void;
  toggleLabel: string;
  autoComplete: string;
  id?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <div className="relative">
      <input
        ref={inputRef}
        id={id}
        name={name}
        type={visible ? "text" : "password"}
        required
        minLength={8}
        maxLength={72}
        autoComplete={autoComplete}
        className={`${fieldClass} pr-10`}
      />
      <button
        type="button"
        onClick={onToggleVisible}
        aria-label={toggleLabel}
        className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-zinc-400 transition-colors hover:text-zinc-200"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
