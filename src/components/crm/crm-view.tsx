"use client";

import { CrmShell } from "@/components/crm/crm-shell";

export function CrmView({ viewerId }: { viewerId: string }) {
  return <CrmShell viewerId={viewerId} />;
}
