"use client";

import { ArrowLeft, Eye, EyeOff, Loader2, Mail, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { GoogleSignInButton } from "@/app/login/google-sign-in";
import { ConsentCheckbox } from "@/components/consent-checkbox";
import { Input } from "@/components/ui/input";
import {
  mapLoginErrorToKey,
  validateSinglePassword,
} from "@/lib/auth/password-utils";
import { safeNextPath } from "@/lib/auth-redirect";
import { useI18n } from "@/lib/i18n/locale-provider";
import { createSupabaseBrowserClient } from "@/lib/supabase";
import { cn } from "@/lib/utils";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_COOLDOWN_SEC = 60;

type AuthTab = "signin" | "signup";
type SignInMethod = "password" | "magic";
type ViewState = "auth" | "forgot" | "sent";
type SentKind = "magic" | "signup" | "reset";

export function LoginPanel() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const callbackError = searchParams.get("error");
  const authCode = searchParams.get("code");
  const rawNext = searchParams.get("next");
  const modeParam = searchParams.get("mode");
  const nextPath = safeNextPath(rawNext);
  const destinationPath = nextPath === "/" ? "/dashboard" : nextPath;

  const callbackErrorMessage = callbackError
    ? t(`auth.${mapLoginErrorToKey(callbackError)}` as "auth.errGeneric")
    : null;

  useEffect(() => {
    if (!authCode) return;
    window.location.replace(
      `/auth/callback?code=${encodeURIComponent(authCode)}&next=${encodeURIComponent(nextPath)}`,
    );
  }, [authCode, nextPath]);

  const [tab, setTab] = useState<AuthTab>(() => (modeParam === "signup" ? "signup" : "signin"));
  const [view, setView] = useState<ViewState>("auth");
  const [signInMethod, setSignInMethod] = useState<SignInMethod>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [consentMissing, setConsentMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resending, setResending] = useState(false);
  const [sentInfo, setSentInfo] = useState<{ kind: SentKind; email: string } | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  function openSentView(kind: SentKind, targetEmail: string) {
    setSentInfo({ kind, email: targetEmail });
    setView("sent");
    setCooldown(RESEND_COOLDOWN_SEC);
    setError(null);
    setNotice(null);
  }

  function switchTab(next: AuthTab) {
    setTab(next);
    setView("auth");
    setError(null);
    setNotice(null);
    setConsentMissing(false);
  }

  async function handleSignInPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError(t("auth.errInvalidEmail"));
      return;
    }
    if (!password) {
      setError(t("auth.errInvalidCredentials"));
      return;
    }

    setError(null);
    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: address,
        password,
      });
      if (signInError) {
        setError(t(`auth.${mapLoginErrorToKey(signInError.message)}` as "auth.errGeneric"));
        return;
      }
      window.location.assign(destinationPath);
    } catch {
      setError(t("auth.errGeneric"));
    } finally {
      setPending(false);
    }
  }

  async function handleSignInMagic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError(t("auth.errInvalidEmail"));
      return;
    }

    setError(null);
    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: address,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });
      if (otpError) {
        setError(t(`auth.${mapLoginErrorToKey(otpError.message)}` as "auth.errGeneric"));
        return;
      }
      openSentView("magic", address);
    } catch {
      setError(t("auth.errGeneric"));
    } finally {
      setPending(false);
    }
  }

  async function handleSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError(t("auth.errInvalidEmail"));
      return;
    }
    const pwCheck = validateSinglePassword(password);
    if (!pwCheck.ok) {
      setError(
        pwCheck.code === "too_short"
          ? t("auth.errPasswordTooShort")
          : t("auth.errPasswordTooLong"),
      );
      return;
    }
    if (!agreed) {
      setConsentMissing(true);
      return;
    }

    setError(null);
    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: address,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });
      if (signUpError) {
        setError(t(`auth.${mapLoginErrorToKey(signUpError.message)}` as "auth.errGeneric"));
        return;
      }
      if (data.session) {
        window.location.assign(destinationPath);
        return;
      }
      openSentView("signup", address);
    } catch {
      setError(t("auth.errGeneric"));
    } finally {
      setPending(false);
    }
  }

  async function handleForgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError(t("auth.errInvalidEmail"));
      return;
    }

    setError(null);
    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(address, {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/auth/reset-password")}`,
      });
      if (resetError) {
        setError(t(`auth.${mapLoginErrorToKey(resetError.message)}` as "auth.errGeneric"));
        return;
      }
      openSentView("reset", address);
    } catch {
      setError(t("auth.errGeneric"));
    } finally {
      setPending(false);
    }
  }

  async function handleResend() {
    if (!sentInfo || resending || cooldown > 0) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createSupabaseBrowserClient();
      let resendError: { message: string } | null = null;
      if (sentInfo.kind === "magic") {
        const res = await supabase.auth.signInWithOtp({
          email: sentInfo.email,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
          },
        });
        resendError = res.error;
      } else if (sentInfo.kind === "signup") {
        const res = await supabase.auth.resend({
          type: "signup",
          email: sentInfo.email,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
          },
        });
        resendError = res.error;
      } else {
        const res = await supabase.auth.resetPasswordForEmail(sentInfo.email, {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/auth/reset-password")}`,
        });
        resendError = res.error;
      }

      if (resendError) {
        setError(t(`auth.${mapLoginErrorToKey(resendError.message)}` as "auth.errGeneric"));
        return;
      }
      setCooldown(RESEND_COOLDOWN_SEC);
      setNotice(t("auth.resentNotice"));
    } catch {
      setError(t("auth.errGeneric"));
    } finally {
      setResending(false);
    }
  }

  if (view === "sent" && sentInfo) {
    const bodyText =
      sentInfo.kind === "magic"
        ? t("auth.sentMagicBody")
        : sentInfo.kind === "signup"
          ? t("auth.sentSignupBody")
          : t("auth.sentResetBody");

    return (
      <div className="animate-in py-2 text-center" role="status">
        <span className="mx-auto grid size-14 place-items-center rounded-full border border-white/15 bg-white/5 text-white shadow-[0_0_30px_-6px_rgba(255,255,255,0.28)]">
          <Mail className="size-6" strokeWidth={1.75} />
        </span>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-white">
          {t("auth.sentTitle")}
        </h1>
        <p className="mt-2.5 text-sm leading-6 text-zinc-400">{bodyText}</p>
        <div className="mt-3 flex justify-center">
          <span className="max-w-full overflow-x-auto whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-950/90 px-3.5 py-1.5 font-mono text-sm font-medium text-white">
            {sentInfo.email}
          </span>
        </div>
        <p className="mt-3 text-xs leading-5 text-zinc-500">{t("auth.sentHint")}</p>

        {error ? (
          <p className="mt-4 rounded-xl border border-rose-900/60 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="mt-4 rounded-xl border border-emerald-900/60 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200">
            {notice}
          </p>
        ) : null}

        <div className="mt-6 flex flex-col gap-3">
          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={() => void handleResend()}
            className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-white transition-colors hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {resending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            <span>
              {cooldown > 0
                ? t("auth.resendWait", { seconds: cooldown })
                : t("auth.resendButton")}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setView("auth");
              setSentInfo(null);
              setError(null);
              setNotice(null);
            }}
            className="cursor-pointer text-xs text-zinc-400 underline underline-offset-4 transition-colors hover:text-white"
          >
            {t("auth.useAnotherEmail")}
          </button>
        </div>
      </div>
    );
  }

  if (view === "forgot") {
    return (
      <div className="space-y-6">
        <div>
          <button
            type="button"
            onClick={() => {
              setView("auth");
              setError(null);
            }}
            className="mb-4 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-white"
          >
            <ArrowLeft className="size-3.5" />
            <span>{t("auth.backToSignIn")}</span>
          </button>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            {t("auth.forgotTitle")}
          </h1>
          <p className="mt-1.5 text-sm leading-6 text-zinc-400">{t("auth.forgotSubtitle")}</p>
        </div>

        <form onSubmit={(event) => void handleForgotPassword(event)} className="space-y-4" noValidate>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">{t("auth.emailLabel")}</span>
            <Input
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              placeholder={t("auth.emailPlaceholder")}
              required
              value={email}
              disabled={pending}
              onChange={(event) => {
                setEmail(event.target.value);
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
            disabled={pending || !email.trim()}
            className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#D91E48] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#e12550] disabled:cursor-not-allowed disabled:opacity-55"
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            <span>{pending ? t("auth.sendingLink") : t("auth.forgotSubmit")}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Вкладки Вход | Регистрация */}
      <div
        role="tablist"
        aria-label={`${t("auth.tabSignIn")} / ${t("auth.tabSignUp")}`}
        className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-800/90 bg-zinc-950/80 p-1"
      >
        {(
          [
            { id: "signin", label: t("auth.tabSignIn") },
            { id: "signup", label: t("auth.tabSignUp") },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchTab(item.id)}
              className={cn(
                "h-9 cursor-pointer rounded-lg text-sm font-medium transition-all",
                active
                  ? "bg-zinc-800 text-white shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          {tab === "signin" ? t("auth.signInTitle") : t("auth.signUpTitle")}
        </h1>
        <p className="mt-1.5 text-sm leading-5 text-zinc-400">
          {tab === "signin" ? t("auth.signInSubtitle") : t("auth.signUpSubtitle")}
        </p>
      </div>

      {callbackErrorMessage ? (
        <p className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
          {callbackErrorMessage}
        </p>
      ) : null}

      <GoogleSignInButton
        label={tab === "signin" ? t("auth.googleSignIn") : t("auth.googleSignUp")}
        canProceed={tab === "signin" ? true : agreed}
        nextPath={nextPath}
        onBlocked={() => setConsentMissing(true)}
      />

      <div className="flex items-center gap-3" role="separator" aria-label={t("auth.dividerOr")}>
        <span className="h-px flex-1 bg-zinc-800" />
        <span className="text-xs uppercase tracking-widest text-zinc-500">
          {t("auth.dividerOr")}
        </span>
        <span className="h-px flex-1 bg-zinc-800" />
      </div>

      {tab === "signin" ? (
        signInMethod === "password" ? (
          <form onSubmit={(event) => void handleSignInPassword(event)} className="space-y-3.5" noValidate>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">{t("auth.emailLabel")}</span>
              <Input
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder={t("auth.emailPlaceholder")}
                required
                value={email}
                disabled={pending}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError(null);
                }}
                className="h-11 px-3.5"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="login-password" className="text-xs font-medium text-zinc-300">
                  {t("auth.passwordLabel")}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setView("forgot");
                    setError(null);
                  }}
                  className="cursor-pointer text-xs font-medium text-zinc-400 transition-colors hover:text-white"
                >
                  {t("auth.forgotPasswordLink")}
                </button>
              </div>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  name="password"
                  autoComplete="current-password"
                  placeholder={t("auth.passwordPlaceholder")}
                  required
                  value={password}
                  disabled={pending}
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

            {error ? (
              <p className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#D91E48] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#e12550] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{pending ? t("auth.signingIn") : t("auth.signInButton")}</span>
            </button>

            <div className="pt-0.5 text-center">
              <button
                type="button"
                onClick={() => {
                  setSignInMethod("magic");
                  setError(null);
                }}
                className="cursor-pointer text-xs font-medium text-zinc-400 underline underline-offset-4 transition-colors hover:text-white"
              >
                {t("auth.switchToMagicLink")}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(event) => void handleSignInMagic(event)} className="space-y-3.5" noValidate>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">{t("auth.emailLabel")}</span>
              <Input
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                placeholder={t("auth.emailPlaceholder")}
                required
                value={email}
                disabled={pending}
                onChange={(event) => {
                  setEmail(event.target.value);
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
              disabled={pending || !email.trim()}
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#D91E48] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#e12550] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{pending ? t("auth.sendingLink") : t("auth.sendMagicLinkButton")}</span>
            </button>

            <div className="pt-0.5 text-center">
              <button
                type="button"
                onClick={() => {
                  setSignInMethod("password");
                  setError(null);
                }}
                className="cursor-pointer text-xs font-medium text-zinc-400 underline underline-offset-4 transition-colors hover:text-white"
              >
                {t("auth.switchToPassword")}
              </button>
            </div>
          </form>
        )
      ) : (
        <form onSubmit={(event) => void handleSignUp(event)} className="space-y-3.5" noValidate>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">{t("auth.emailLabel")}</span>
            <Input
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              placeholder={t("auth.emailPlaceholder")}
              required
              value={email}
              disabled={pending}
              onChange={(event) => {
                setEmail(event.target.value);
                setError(null);
              }}
              className="h-11 px-3.5"
            />
          </label>

          <div className="space-y-1.5">
            <label htmlFor="signup-password" className="block text-xs font-medium text-zinc-300">
              {t("auth.passwordLabel")}
            </label>
            <div className="relative">
              <Input
                id="signup-password"
                type={showPassword ? "text" : "password"}
                name="password"
                autoComplete="new-password"
                placeholder={t("auth.passwordMinHint")}
                required
                minLength={8}
                maxLength={72}
                value={password}
                disabled={pending}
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
            <p className="text-[11px] text-zinc-500">{t("auth.passwordMinHint")}</p>
          </div>

          {error ? (
            <p className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </p>
          ) : null}

          {/* Чекбокс согласия строго внизу формы регистрации, прямо над кнопкой */}
          <ConsentCheckbox
            checked={agreed}
            invalid={consentMissing}
            onChange={(value) => {
              setAgreed(value);
              if (value) setConsentMissing(false);
            }}
            className="pt-1"
          />

          <button
            type="submit"
            disabled={pending}
            className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#D91E48] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#e12550] disabled:cursor-not-allowed disabled:opacity-55"
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            <span>{pending ? t("auth.signingUp") : t("auth.signUpButton")}</span>
          </button>
        </form>
      )}

      {/* Тихий дисклеймер в самом низу карточки только во вкладке Вход */}
      {tab === "signin" ? (
        <p className="pt-1 text-center text-xs leading-5 text-zinc-500">
          {t("auth.legalPrefix")}{" "}
          <Link href="/terms" target="_blank" className="text-zinc-400 underline underline-offset-4 hover:text-white">
            {t("auth.termsLink")}
          </Link>{" "}
          {t("auth.legalAnd")}{" "}
          <Link href="/privacy" target="_blank" className="text-zinc-400 underline underline-offset-4 hover:text-white">
            {t("auth.privacyLink")}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
