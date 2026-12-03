import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";

import { LeadDetailSkeleton } from "@/components/outreach/outreach-skeletons";
import { OutreachWorkspace } from "@/components/outreach/outreach-workspace";
import { getEffectiveUserId } from "@/lib/account-context";
import { listAgentOptions, loadCampaignState } from "@/lib/outreach";

export const metadata: Metadata = {
  title: "Кампания",
};

export default function OutreachCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LeadDetailSkeleton />}>
      <CampaignContent params={params} />
    </Suspense>
  );
}

async function CampaignContent({ params }: { params: Promise<{ id: string }> }) {
  await io();
  const { id } = await params;

  let state: Awaited<ReturnType<typeof loadCampaignState>> = null;
  let agents: Awaited<ReturnType<typeof listAgentOptions>> = [];
  let error: string | null = null;
  try {
    const userId = await getEffectiveUserId();
    [state, agents] = await Promise.all([loadCampaignState(userId, id, { logsLimit: 5 }), listAgentOptions(userId)]);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : "Не удалось загрузить кампанию.";
  }

  if (error || !state) {
    return (
      <div className="mx-auto w-full max-w-7xl px-6 py-10">
        <Link href="/leads" className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 transition-colors hover:text-neutral-900">
          ← Все кампании
        </Link>
        <p className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error ?? "Кампания не найдена."}
        </p>
      </div>
    );
  }

  return <OutreachWorkspace initial={state} agents={agents} />;
}
