import type { Metadata } from "next";
import { Suspense } from "react";

import { ChatsPageClient } from "@/components/chats-page-client";
import { CreditsBannerGate } from "@/components/credits-notice";

export const metadata: Metadata = {
  title: "Чаты",
};

export default function ChatsPage() {
  return (
    <Suspense fallback={null}>
      <ChatsPageClient
        creditsBanner={
          <Suspense fallback={null}>
            <CreditsBannerGate />
          </Suspense>
        }
      />
    </Suspense>
  );
}
