import { Suspense, type ReactNode } from "react";

import { ModuleGate } from "@/components/module-gate";

export default function CrmLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ModuleGate module="crm">{children}</ModuleGate>
    </Suspense>
  );
}
