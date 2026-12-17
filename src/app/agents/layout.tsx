import { io } from "next/cache";
import { Suspense, type ReactNode } from "react";

import { ModuleGateFallback } from "@/components/module-gate";
import { requireWorkspaceSection } from "@/lib/workspace-guard";

async function AgentsRoleGate({ children }: { children: ReactNode }) {
  await io();
  await requireWorkspaceSection("agents");
  return children;
}

export default function AgentsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ModuleGateFallback />}>
      <AgentsRoleGate>{children}</AgentsRoleGate>
    </Suspense>
  );
}
