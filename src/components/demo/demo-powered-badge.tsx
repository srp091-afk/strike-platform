import type { VoiceDemoTheme } from "@/lib/voice/types";
import { cn } from "@/lib/utils";

export function DemoPoweredBadge({
  theme = "dark",
  accentColor = "#E11D48",
}: {
  theme?: VoiceDemoTheme;
  accentColor?: string;
}) {
  const isLight = theme === "light";
  return (
    <a
      href="https://strikeplatform.io"
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors",
        isLight
          ? "border-slate-200 bg-white/90 text-slate-600 shadow-xs hover:border-slate-300 hover:text-slate-900"
          : "border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/25 hover:text-white",
      )}
    >
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: accentColor }}
      />
      <span>
        Работает на <strong className={cn("font-semibold tracking-wide", isLight ? "text-slate-900" : "text-white")}>STRIKE</strong>
      </span>
    </a>
  );
}
