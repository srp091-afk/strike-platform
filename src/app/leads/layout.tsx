import { Suspense, type ReactNode } from "react";

import { ModuleGate, ModuleGateFallback } from "@/components/module-gate";

export default function LeadsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ModuleGateFallback />}>
      <ModuleGate module="leads">{children}</ModuleGate>
    </Suspense>
  );
}
