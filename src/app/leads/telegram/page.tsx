import type { Metadata } from "next";

import { LeadsModulePreview } from "@/components/leads/leads-module-preview";

export const metadata: Metadata = {
  title: "Telegram — Лидогенерация",
};

export default function LeadsTelegramPage() {
  return <LeadsModulePreview moduleId="telegram" />;
}
