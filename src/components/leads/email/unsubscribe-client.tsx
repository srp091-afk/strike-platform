"use client";

import { CheckCircle2, Loader2, MailX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { useI18n } from "@/lib/i18n/locale-provider";

type State =
  | { kind: "loading" }
  | { kind: "done"; email: string }
  | { kind: "error" };

export function UnsubscribeClient() {
  const { dict } = useI18n();
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<State>(() => (token ? { kind: "loading" } : { kind: "error" }));

  useEffect(() => {
    if (!token) return;
    let active = true;
    void fetch(`/api/public/email/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: "POST",
    })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; email?: string };
        if (!active) return;
        if (res.ok && json.ok && json.email) {
          setState({ kind: "done", email: json.email });
        } else {
          setState({ kind: "error" });
        }
      })
      .catch(() => {
        if (active) setState({ kind: "error" });
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <main className="grid min-h-screen place-items-center bg-[#f9fafb] px-4 py-12 text-neutral-900">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-[#ffffff] p-8 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        {state.kind === "loading" ? (
          <>
            <Loader2 className="mx-auto size-8 animate-spin text-neutral-500" aria-hidden="true" />
            <h1 className="mt-4 font-sans text-lg font-semibold text-neutral-900">
              {dict.unsubscribePage.loadingTitle}
            </h1>
          </>
        ) : state.kind === "done" ? (
          <>
            <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="size-6" aria-hidden="true" />
            </div>
            <h1 className="mt-4 font-sans text-xl font-semibold text-neutral-900">
              {dict.unsubscribePage.successTitle}
            </h1>
            <p className="mt-2 text-sm leading-6 text-neutral-600">
              {dict.unsubscribePage.successDesc.replace("{email}", state.email)}
            </p>
          </>
        ) : (
          <>
            <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
              <MailX className="size-6" aria-hidden="true" />
            </div>
            <h1 className="mt-4 font-sans text-xl font-semibold text-neutral-900">
              {dict.unsubscribePage.errorTitle}
            </h1>
            <p className="mt-2 text-sm leading-6 text-neutral-600">
              {dict.unsubscribePage.errorDesc}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
