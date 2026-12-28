import type { Metadata } from "next";

import { LeadsModulePreview } from "@/components/leads/leads-module-preview";

export const metadata: Metadata = {
  title: "Email — Лидогенерация",
};

export default function LeadsEmailPage() {
  return <LeadsModulePreview moduleId="email" />;
}
