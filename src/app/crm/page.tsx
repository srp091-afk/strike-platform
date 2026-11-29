import type { Metadata } from "next";
import { Suspense } from "react";

import { CrmView } from "@/components/crm/crm-view";

export const metadata: Metadata = { title: "CRM" };

export default function CrmPage() {
  return (
    <Suspense fallback={<p className="px-6 py-10 text-sm text-zinc-500">Загружаем заявки…</p>}>
      <CrmView />
    </Suspense>
  );
}
