import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { io } from "next/cache";

import { QuizStudio } from "@/components/sites/quiz-studio";
import { listAgents } from "@/lib/agents";
import { getOwnedSite } from "@/lib/sites/store";

export const metadata: Metadata = { title: "Студия" };

export default async function SiteStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ panel?: string; tab?: string }>;
}) {
  await io();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const site = await getOwnedSite(id);
  if (!site) notFound();
  if (site.siteType !== "quiz") redirect(`/funnels/builder?id=${site.id}`);
  if (query.panel === "leads") redirect(`/crm?siteId=${site.id}`);
  const rawTab = (query.tab ?? query.panel ?? "").toLowerCase();
  const initialPanel = rawTab === "settings" ? "settings" : rawTab === "design" ? "design" : "flow";
  const agents = await listAgents();
  return (
    <QuizStudio
      initialPanel={initialPanel}
      site={{
        id: site.id,
        title: site.title,
        subdomain: site.subdomain,
        customDomain: site.customDomain,
        status: site.status,
        leads: site.leads,
        draft: site.draft,
        theme: site.theme,
        analytics: site.analytics,
        seo: site.seo,
        agentId: site.agentId,
      }}
      agents={agents.filter((agent) => agent.is_active).map((agent) => ({ id: agent.id, name: agent.name }))}
    />
  );
}
