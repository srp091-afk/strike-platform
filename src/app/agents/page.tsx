import type { Metadata } from "next";
import { Suspense } from "react";

import { AgentsPageClient } from "@/components/agents-page-client";
import { CreditsBannerGate } from "@/components/credits-notice";

export const metadata: Metadata = {
  title: "Агенты",
};

export default function AgentsPage() {
  return (
    <AgentsPageClient
      creditsBanner={
        <Suspense fallback={null}>
          <CreditsBannerGate />
        </Suspense>
      }
    />
  );
}
