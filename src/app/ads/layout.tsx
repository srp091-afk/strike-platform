import { Suspense, type ReactNode } from "react";

import { ModuleGate, ModuleGateFallback } from "@/components/module-gate";

export default function AdsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ModuleGateFallback />}>
      <ModuleGate module="ads">{children}</ModuleGate>
    </Suspense>
  );
}
