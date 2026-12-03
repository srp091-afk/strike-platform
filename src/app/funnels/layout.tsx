import { Suspense, type ReactNode } from "react";

import { ModuleGate, ModuleGateFallback } from "@/components/module-gate";

export default function FunnelsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ModuleGateFallback />}>
      <ModuleGate module="sites">{children}</ModuleGate>
    </Suspense>
  );
}
