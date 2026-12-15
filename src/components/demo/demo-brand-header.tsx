import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import type { VoiceDemoTheme } from "@/lib/voice/types";

export function DemoBrandHeader({
  logoUrl,
  brandName,
  theme = "dark",
  logoAltFallback = "Логотип компании",
  rightSlot,
}: {
  logoUrl?: string | null;
  brandName?: string | null;
  theme?: VoiceDemoTheme;
  logoAltFallback?: string;
  rightSlot?: ReactNode;
}) {
  const cleanBrand = brandName?.trim() ?? "";
  if (!logoUrl && !cleanBrand && !rightSlot) return null;

  const isLight = theme === "light";

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-5 py-5 sm:px-10 sm:py-7">
      <div className="pointer-events-auto flex min-w-0 max-w-[calc(100vw-8.5rem)] items-center gap-3 sm:max-w-md sm:gap-3.5">
        {logoUrl ? (
          isLight ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt={cleanBrand || logoAltFallback}
              className="h-8 w-auto max-w-[130px] shrink-0 object-contain sm:h-9"
            />
          ) : (
            <span className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white/[0.92] px-2.5 py-1 shadow-xs ring-1 ring-white/15">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoUrl}
                alt={cleanBrand || logoAltFallback}
                className="h-6 w-auto max-w-[120px] object-contain sm:h-7"
              />
            </span>
          )
        ) : null}
        {cleanBrand ? (
          <h1
            className={cn(
              "line-clamp-2 font-sans text-[15px] font-medium leading-snug tracking-normal [word-spacing:0.04em] sm:text-base",
              isLight ? "text-slate-900" : "text-white/95",
            )}
          >
            {cleanBrand}
          </h1>
        ) : null}
      </div>
      {rightSlot ? <div className="pointer-events-auto shrink-0">{rightSlot}</div> : null}
    </header>
  );
}
