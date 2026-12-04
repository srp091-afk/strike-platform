import { StrikePoweredBadge } from "@/components/shared/strike-powered-badge";
import type { VoiceDemoTheme } from "@/lib/voice/types";

export function DemoPoweredBadge({
  theme = "dark",
  className,
}: {
  theme?: VoiceDemoTheme;
  className?: string;
}) {
  return <StrikePoweredBadge theme={theme} href="https://strikeplatform.io" className={className} />;
}
