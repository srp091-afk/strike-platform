import type { Metadata } from "next";
import { Suspense } from "react";

import { UnsubscribeClient } from "@/components/leads/email/unsubscribe-client";

export const metadata: Metadata = {
  title: "Unsubscribe",
};

export default function UnsubscribePage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-screen place-items-center bg-[#f9fafb] px-4 py-12 text-sm text-neutral-500">
          …
        </main>
      }
    >
      <UnsubscribeClient />
    </Suspense>
  );
}
