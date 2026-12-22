import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ResetPasswordPanel } from "@/app/auth/reset-password/reset-password-panel";
import { AuthLocaleSwitcher } from "@/components/auth/auth-locale-switcher";
import { LegalLinks } from "@/components/legal-links";
import { Logo } from "@/components/ui/Logo";

export const metadata: Metadata = {
  title: "Новый пароль — STRIKE",
};

export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-black text-white">
      <header className="flex h-16 shrink-0 items-center justify-between px-5 sm:px-8">
        <Link href="/" aria-label="STRIKE" className="flex items-center">
          <Logo className="text-white" />
        </Link>
        <AuthLocaleSwitcher />
      </header>
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-8">
        <div className="rounded-2xl border border-zinc-800/70 bg-zinc-900/60 p-6 shadow-2xl backdrop-blur-md sm:p-8">
          <Suspense fallback={<div className="h-64" />}>
            <ResetPasswordPanel />
          </Suspense>
        </div>
        <LegalLinks className="mt-6" />
      </div>
    </div>
  );
}
