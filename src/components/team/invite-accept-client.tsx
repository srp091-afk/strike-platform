"use client";

import { AlertCircle, CheckCircle2, Loader2, ShieldCheck, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Logo } from "@/components/ui/Logo";
import { createSupabaseBrowserClient } from "@/lib/supabase";
import { crmScopeLabel, type CrmScope, type InviteRole } from "@/lib/team-permissions";

type InviteInfo =
  | {
      valid: true;
      status: "pending";
      ownerName: string;
      role: InviteRole;
      crmScope: CrmScope;
      emailMasked: string;
      displayName: string | null;
      expiresAt: string;
      userExists: boolean;
      sessionMatches: boolean;
      sessionEmailMasked: string | null;
    }
  | {
      valid: false;
      status: "accepted" | "revoked" | "expired";
      emailMasked?: string;
      expiresAt?: string;
      error?: string;
    };

export function InviteAcceptClient({ token }: { token: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [fetchError, setFetchError] = useState("");

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [acceptedDone, setAcceptedDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/team/invite/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as InviteInfo | null;
        if (cancelled) return;
        if (!data) {
          setFetchError("Не удалось загрузить приглашение.");
          setLoading(false);
          return;
        }
        setInfo(data);
        if (data.valid && data.displayName) {
          setFullName(data.displayName);
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFetchError("Ошибка сети при проверке приглашения.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function acceptWithSessionOrNewUser(payload: { fullName?: string; password?: string }) {
    const res = await fetch(`/api/team/invite/${encodeURIComponent(token)}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      email?: string;
      isNewUser?: boolean;
      redirectTo?: string;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error ?? "Не удалось принять приглашение.");
    }
    return data;
  }

  async function handleNewUserSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitError("");
    const cleanName = fullName.trim();
    if (cleanName.length < 2) {
      setSubmitError("Введите ваше имя (минимум 2 символа).");
      return;
    }
    if (password.length < 8) {
      setSubmitError("Пароль должен содержать минимум 8 символов.");
      return;
    }

    setSubmitting(true);
    try {
      const accepted = await acceptWithSessionOrNewUser({ fullName: cleanName, password });
      if (accepted.email) {
        const supabase = createSupabaseBrowserClient();
        const signIn = await supabase.auth.signInWithPassword({
          email: accepted.email,
          password,
        });
        if (signIn.error) {
          throw new Error(signIn.error.message);
        }
      }
      setAcceptedDone(true);
      router.replace(accepted.redirectTo || "/crm");
      router.refresh();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Не удалось завершить подключение.");
      setSubmitting(false);
    }
  }

  async function handleExistingSessionAccept() {
    if (submitting) return;
    setSubmitError("");
    setSubmitting(true);
    try {
      const accepted = await acceptWithSessionOrNewUser({});
      setAcceptedDone(true);
      router.replace(accepted.redirectTo || "/crm");
      router.refresh();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Не удалось принять приглашение.");
      setSubmitting(false);
    }
  }

  async function handleExistingLoginSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitError("");
    if (!loginEmail.trim() || !loginPassword) {
      setSubmitError("Введите email и пароль от существующего аккаунта.");
      return;
    }
    setSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const signIn = await supabase.auth.signInWithPassword({
        email: loginEmail.trim().toLowerCase(),
        password: loginPassword,
      });
      if (signIn.error) {
        throw new Error("Неверный email или пароль.");
      }
      const accepted = await acceptWithSessionOrNewUser({});
      setAcceptedDone(true);
      router.replace(accepted.redirectTo || "/crm");
      router.refresh();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Не удалось войти и принять приглашение.");
      setSubmitting(false);
    }
  }

  return (
    <div className="studio-ink flex min-h-screen w-full items-center justify-center bg-[#fafafa] px-4 py-12 text-zinc-950">
      <div className="w-full max-w-[440px] rounded-2xl border border-zinc-200/90 bg-white p-7 shadow-[0_12px_40px_rgba(16,24,40,0.06)]">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
          <Logo variant="dark" />
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">
            <ShieldCheck className="h-3 w-3 text-[#cf0234]" />
            <span>Командный доступ</span>
          </span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-12 text-sm text-zinc-500">
            <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
            <p className="mt-3">
              <span>Проверяем приглашение…</span>
            </p>
          </div>
        ) : fetchError ? (
          <div className="py-8 text-center">
            <AlertCircle className="mx-auto h-7 w-7 text-[#cf0234]" />
            <p className="mt-3 text-sm font-medium text-zinc-900">
              <span>{fetchError}</span>
            </p>
          </div>
        ) : !info || !info.valid ? (
          <div className="py-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-500">
              <AlertCircle className="h-5 w-5" />
            </span>
            <h1 className="mt-4 text-lg font-semibold text-zinc-950">
              <span>
                {info?.status === "accepted"
                  ? "Приглашение уже принято"
                  : info?.status === "expired"
                    ? "Срок ссылки истёк"
                    : "Приглашение недействительно"}
              </span>
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500">
              <span>
                {info?.status === "accepted"
                  ? "Эта ссылка уже была использована. Вы можете войти в рабочий кабинет."
                  : info?.status === "expired"
                    ? "Срок действия приглашения (7 дней) закончился. Запросите новую ссылку у руководителя."
                    : info?.error || "Ссылка отозвана или некорректна. Запросите новое приглашение."}
              </span>
            </p>
            <Link
              href="/login"
              className="mt-6 inline-flex h-10 items-center justify-center rounded-xl bg-zinc-950 px-4 text-sm font-medium text-white hover:bg-zinc-800"
            >
              <span>Перейти ко входу</span>
            </Link>
          </div>
        ) : acceptedDone ? (
          <div className="py-10 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
            <h1 className="mt-3 text-lg font-semibold text-zinc-950">
              <span>Добро пожаловать в команду!</span>
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500">
              <span>Открываем CRM…</span>
            </p>
          </div>
        ) : (
          <div className="mt-5">
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Приглашение в команду</span>
              </p>
              <h1 className="mt-1 text-[19px] font-semibold tracking-tight text-zinc-950">
                <span>Вас пригласили в команду </span>
                <span className="text-[#cf0234]">{info.ownerName}</span>
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center rounded-md border border-zinc-200 bg-white px-2.5 py-1 font-medium text-zinc-800">
                  <span>
                    {info.role === "rop"
                      ? "Руководитель отдела продаж (РОП)"
                      : "Менеджер отдела продаж"}
                  </span>
                </span>
                {info.role === "manager" ? (
                  <span className="inline-flex items-center rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-zinc-600">
                    <span>{crmScopeLabel(info.crmScope)}</span>
                  </span>
                ) : null}
              </div>
              <p className="mt-2.5 text-xs text-zinc-500">
                <span>Email: </span>
                <span className="font-medium text-zinc-800">{info.emailMasked}</span>
              </p>
            </div>

            {submitError ? (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                <span>{submitError}</span>
              </div>
            ) : null}

            {!info.userExists ? (
              <form onSubmit={(e) => void handleNewUserSubmit(e)} className="mt-5 grid gap-3.5">
                <label className="grid gap-1.5">
                  <span className="text-xs font-medium text-zinc-700">Ваше имя</span>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Например: Алексей Смирнов"
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors focus:border-zinc-900"
                  />
                </label>

                <label className="grid gap-1.5">
                  <span className="text-xs font-medium text-zinc-700">Email (привязан к приглашению)</span>
                  <input
                    type="text"
                    disabled
                    value={info.emailMasked}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-100 px-3.5 text-sm text-zinc-500"
                  />
                </label>

                <label className="grid gap-1.5">
                  <span className="text-xs font-medium text-zinc-700">Придумайте пароль</span>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Минимум 8 символов"
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors focus:border-zinc-900"
                  />
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-1 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#cf0234] px-4 text-sm font-medium text-white transition-colors hover:bg-[#b5022d] disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                  <span>Присоединиться к команде</span>
                </button>
              </form>
            ) : info.sessionMatches ? (
              <div className="mt-5 grid gap-3">
                <p className="text-xs text-zinc-500">
                  <span>Вы уже вошли в аккаунт </span>
                  <span className="font-medium text-zinc-800">{info.sessionEmailMasked}</span>
                  <span>. Нажмите кнопку ниже, чтобы открыть CRM компании.</span>
                </p>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleExistingSessionAccept()}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#cf0234] px-4 text-sm font-medium text-white transition-colors hover:bg-[#b5022d] disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  <span>Принять приглашение</span>
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleExistingLoginSubmit(e)} className="mt-5 grid gap-3.5">
                <p className="text-xs leading-relaxed text-zinc-500">
                  <span>
                    {info.sessionEmailMasked
                      ? `Сейчас вы вошли как ${info.sessionEmailMasked}. Войдите в аккаунт ${info.emailMasked}, чтобы принять приглашение.`
                      : `Учётная запись ${info.emailMasked} уже существует. Введите email и пароль для входа.`}
                  </span>
                </p>
                <label className="grid gap-1.5">
                  <span className="text-xs font-medium text-zinc-700">Email</span>
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder={info.emailMasked}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors focus:border-zinc-900"
                  />
                </label>
                <label className="grid gap-1.5">
                  <span className="text-xs font-medium text-zinc-700">Пароль</span>
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Пароль от аккаунта"
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors focus:border-zinc-900"
                  />
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-1 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#cf0234] px-4 text-sm font-medium text-white transition-colors hover:bg-[#b5022d] disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  <span>Войти и принять приглашение</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
