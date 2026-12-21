"use client";

import Link from "next/link";

import { getDictionary, type AppLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

/** Ссылки на обязательные юридические страницы. */
export function LegalLinks({ lang, className }: { lang?: AppLocale; className?: string }) {
  const { locale } = useI18n();
  const labels = getDictionary(lang ?? locale).shell.footer;
  const items = [
    { href: "/privacy", label: labels.privacy },
    { href: "/terms", label: labels.terms },
    { href: "/refund", label: labels.refund },
  ];

  return (
    <nav aria-label="Legal" className={cn("flex flex-wrap items-center justify-center gap-x-5 gap-y-2", className)}>
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="text-xs text-zinc-500 transition-colors hover:text-strike-soft"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
