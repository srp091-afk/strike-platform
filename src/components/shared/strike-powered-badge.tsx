import { cn } from "@/lib/utils";

export function StrikePoweredBadge({
  theme = "dark",
  href = "https://strikeplatform.io",
  background,
  color,
  className,
}: {
  theme?: "dark" | "light";
  href?: string;
  background?: string;
  color?: string;
  className?: string;
}) {
  const isLight = theme === "light";
  const resolvedBg = background ?? (isLight ? "rgba(255,255,255,0.78)" : "rgba(9,9,11,0.55)");
  const resolvedFg = color ?? (isLight ? "#09090B" : "#F4F4F5");

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      dir="ltr"
      data-tone={isLight ? "light" : "dark"}
      className={cn(
        "strike-badge pointer-events-auto relative inline-flex max-w-full items-center overflow-hidden whitespace-nowrap rounded-full border border-solid px-2.5 py-1 font-sans text-[11px] tracking-normal backdrop-blur-md opacity-80 transition-all hover:opacity-100",
        isLight
          ? "border-black/10 shadow-[0_1px_3px_rgba(9,9,11,0.05)] hover:border-black/15"
          : "border-white/15 hover:border-white/25",
        className,
      )}
      style={{ background: resolvedBg, color: resolvedFg }}
    >
      <span className="relative z-[1]">
        Powered by <span className="font-semibold tracking-tight">STRIKE</span>
      </span>
    </a>
  );
}
