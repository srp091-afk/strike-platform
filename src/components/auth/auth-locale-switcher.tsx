"use client";

import { APP_LOCALES, type AppLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

const LABELS: Record<AppLocale, string> = {
  ru: "RU",
  en: "EN",
  sk: "SK",
};

export function AuthLocaleSwitcher({ className }: { className?: string }) {
  const { locale, setLocale, pending } = useI18n();

  return (
    <div
      role="group"
      aria-label="Language"
      className={cn(
        "inline-flex h-8 items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5 backdrop-blur-sm",
        className,
      )}
    >
      {APP_LOCALES.map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            disabled={pending && !active}
            aria-pressed={active}
            onClick={() => void setLocale(code)}
            className={cn(
              "h-full cursor-pointer rounded-md px-2.5 text-[11px] font-semibold tracking-wider transition-all disabled:cursor-wait",
              active
                ? "bg-white text-zinc-950 shadow-sm"
                : "text-zinc-400 hover:bg-zinc-800/80 hover:text-white",
            )}
          >
            {LABELS[code]}
          </button>
        );
      })}
    </div>
  );
}
