import type { Metadata } from "next";

import { MetaAdsHubClient } from "@/components/leads/meta-ads/meta-ads-hub-client";

export const metadata: Metadata = {
  title: "Meta Ads — Лидогенерация",
};

export default function LeadsMetaAdsPage() {
  return <MetaAdsHubClient />;
}
