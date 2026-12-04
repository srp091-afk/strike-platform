import { cn } from "@/lib/utils";
import type { VoiceDemoTheme } from "@/lib/voice/types";

export function DemoBrandHeader({
  logoUrl,
  brandName,
  theme = "dark",
}: {
  logoUrl?: string | null;
  brandName?: string | null;
  theme?: VoiceDemoTheme;
}) {
  const cleanBrand = brandName?.trim() ?? "";
  if (!logoUrl && !cleanBrand) return null;

  const isLight = theme === "light";

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-start px-5 py-5 sm:px-10 sm:py-7">
      <div className="pointer-events-auto flex max-w-[78vw] items-center gap-3 sm:max-w-md sm:gap-3.5">
        {logoUrl ? (
          isLight ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt={cleanBrand || "Логотип компании"}
              className="h-8 w-auto max-w-[130px] shrink-0 object-contain sm:h-9"
            />
          ) : (
            <span className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white/[0.92] px-2.5 py-1 shadow-xs ring-1 ring-white/15">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoUrl}
                alt={cleanBrand || "Логотип компании"}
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
    </header>
  );
}
