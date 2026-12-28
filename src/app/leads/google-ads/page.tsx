import type { Metadata } from "next";

import { LeadsModulePreview } from "@/components/leads/leads-module-preview";

export const metadata: Metadata = {
  title: "Google Ads — Лидогенерация",
};

export default function LeadsGoogleAdsPage() {
  return <LeadsModulePreview moduleId="google-ads" />;
}
