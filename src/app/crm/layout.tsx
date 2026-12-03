import { Suspense, type ReactNode } from "react";

import { ModuleGate, ModuleGateFallback } from "@/components/module-gate";

export default function CrmLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ModuleGateFallback />}>
      <ModuleGate module="crm">{children}</ModuleGate>
    </Suspense>
  );
}
