import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";

import { CrmView } from "@/components/crm/crm-view";
import { getEffectiveUserId } from "@/lib/account-context";

export const metadata: Metadata = { title: "CRM" };

export default function CrmPage() {
  return (
    <Suspense fallback={<p className="px-6 py-10 text-sm text-zinc-500">Загружаем заявки…</p>}>
      <CrmPageBody />
    </Suspense>
  );
}

async function CrmPageBody() {
  await io();
  let viewerId = "";
  try {
    viewerId = await getEffectiveUserId();
  } catch {
    viewerId = "";
  }
  return <CrmView viewerId={viewerId} />;
}
