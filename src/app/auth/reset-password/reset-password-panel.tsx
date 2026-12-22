"use client";

import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { mapLoginErrorToKey, validatePasswordPair } from "@/lib/auth/password-utils";
import { useI18n } from "@/lib/i18n/locale-provider";
import { createSupabaseBrowserClient } from "@/lib/supabase";

export function ResetPasswordPanel() {
  const router = useRouter();
  const { t } = useI18n();
  const [checking, setChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    let active = true;

    void supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      if (data.user) {
        setHasSession(true);
      }
      setChecking(false);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (session?.user && (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN" || event === "TOKEN_REFRESHED")) {
        setHasSession(true);
        setChecking(false);
      }
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const check = validatePasswordPair(password, confirm);
    if (!check.ok) {
      if (check.code === "too_short") setError(t("auth.errPasswordTooShort"));
      else if (check.code === "too_long") setError(t("auth.errPasswordTooLong"));
      else setError(t("auth.errPasswordMismatch"));
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(t(`auth.${mapLoginErrorToKey(updateError.message)}` as "auth.errGeneric"));
        return;
      }
      setDone(true);
      toast.success(t("auth.resetSuccess"));
      window.setTimeout(() => {
        router.push("/dashboard");
        router.refresh();
      }, 900);
    } catch {
      setError(t("auth.errGeneric"));
    } finally {
      setSaving(false);
    }
  }

  if (checking) {
    return (
      <div className="flex items-center justify-center py-12 text-zinc-400">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  if (done) {
    return (
      <div className="py-4 text-center">
        <CheckCircle2 className="mx-auto size-11 text-emerald-400" />
        <h1 className="mt-4 text-2xl font-semibold text-white">{t("auth.resetTitle")}</h1>
        <p className="mt-2 text-sm text-zinc-400">{t("auth.resetSuccess")}</p>
      </div>
    );
  }

  if (!hasSession) {
    return (
      <div className="py-4 text-center">
        <AlertCircle className="mx-auto size-11 text-rose-400" />
        <h1 className="mt-4 text-2xl font-semibold text-white">{t("auth.resetExpiredTitle")}</h1>
        <p className="mt-2 text-sm leading-6 text-zinc-400">{t("auth.resetExpiredBody")}</p>
        <Link
          href="/login"
          className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-xl bg-[#D91E48] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#e12550]"
        >
          {t("auth.requestNewLink")}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">{t("auth.resetTitle")}</h1>
        <p className="mt-1.5 text-sm text-zinc-400">{t("auth.resetSubtitle")}</p>
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="reset-password" className="block text-xs font-medium text-zinc-300">
            {t("auth.newPasswordLabel")}
          </label>
          <div className="relative">
            <Input
              id="reset-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
              placeholder={t("auth.passwordMinHint")}
              value={password}
              disabled={saving}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
              className="h-11 pl-3.5 pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
              className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-zinc-400 transition-colors hover:text-white"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-zinc-300">{t("auth.confirmPasswordLabel")}</span>
          <Input
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            minLength={8}
            maxLength={72}
            required
            placeholder={t("auth.passwordPlaceholder")}
            value={confirm}
            disabled={saving}
            onChange={(event) => {
              setConfirm(event.target.value);
              setError(null);
            }}
            className="h-11 px-3.5"
          />
        </label>

        {error ? (
          <p className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={saving}
          className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#D91E48] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#e12550] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          <span>{saving ? t("auth.resetSaving") : t("auth.resetSubmit")}</span>
        </button>
      </form>
    </div>
  );
}
