"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

/** Обязательное согласие с Пользовательским соглашением и Политикой конфиденциальности. */
export function ConsentCheckbox({
  checked,
  onChange,
  invalid = false,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  invalid?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className={className}>
      <label htmlFor={id} className="group flex cursor-pointer items-start gap-3 text-xs leading-5 text-zinc-400">
        <span className="relative mt-0.5 grid size-4 shrink-0 place-items-center">
          <input
            id={id}
            type="checkbox"
            required
            checked={checked}
            aria-invalid={invalid}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(event) => onChange(event.target.checked)}
            className="peer absolute inset-0 size-full cursor-pointer appearance-none rounded-[5px] opacity-0"
          />
          <span
            aria-hidden
            className={cn(
              "grid size-4 place-items-center rounded-[5px] border bg-black text-white transition-colors duration-200",
              "peer-focus-visible:ring-2 peer-focus-visible:ring-strike/60 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-black",
              checked ? "border-[#D91E48] bg-[#D91E48]" : invalid ? "border-rose-500/80" : "border-zinc-700 group-hover:border-zinc-500",
            )}
          >
            {checked ? <Check className="size-3" strokeWidth={3} /> : null}
          </span>
        </span>
        <span>
          {t("auth.consentPrefix")}{" "}
          <Link
            href="/terms"
            target="_blank"
            className="text-zinc-200 underline underline-offset-4 transition-colors hover:text-white"
          >
            {t("auth.termsLink")}
          </Link>{" "}
          {t("auth.legalAnd")}{" "}
          <Link
            href="/privacy"
            target="_blank"
            className="text-zinc-200 underline underline-offset-4 transition-colors hover:text-white"
          >
            {t("auth.privacyLink")}
          </Link>
        </span>
      </label>
      {invalid ? (
        <p id={errorId} role="alert" className="mt-1.5 pl-7 text-xs text-rose-400">
          {t("auth.consentError")}
        </p>
      ) : null}
    </div>
  );
}
