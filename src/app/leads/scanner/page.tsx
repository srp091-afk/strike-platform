import type { Metadata } from "next";

import { LeadsModulePreview } from "@/components/leads/leads-module-preview";

export const metadata: Metadata = {
  title: "Сканер запросов — Лидогенерация",
};

export default function LeadsScannerPage() {
  return <LeadsModulePreview moduleId="query-scanner" />;
}
