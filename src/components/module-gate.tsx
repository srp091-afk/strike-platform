import { io } from "next/cache";
import type { ReactNode } from "react";

import { LockedModuleOverlay } from "@/components/locked-module";
import { canUseModule, readAccess } from "@/lib/access";
import type { AccessModule } from "@/lib/config/pricing";
import { requireWorkspaceSection } from "@/lib/workspace-guard";

export function ModuleGateFallback() {
  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-10">
      <div className="h-7 w-48 animate-pulse rounded-xl bg-neutral-200/80" />
      <div className="mt-2 h-4 w-80 max-w-full animate-pulse rounded-lg bg-neutral-200/60" />
      <div className="mt-8 grid gap-3.5">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="h-28 animate-pulse rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          />
        ))}
      </div>
    </div>
  );
}

/** Прямой заход на закрытый модуль показывает заглушку вместо содержимого. */
export async function ModuleGate({ module, children }: { module: AccessModule; children: ReactNode }) {
  await io();
  const ctx = await requireWorkspaceSection(module);
  const access = await readAccess(ctx?.effectiveUserId);
  if (!canUseModule(access, module)) return <LockedModuleOverlay />;
  return children;
}
