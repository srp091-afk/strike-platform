import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";

import { FunnelStudio } from "@/components/funnel-studio";
import { listAgents } from "@/lib/agents";
import { normalizeLandingPreset } from "@/lib/landing-types";
import { getLanding } from "@/lib/landings";
import { normalizeSiteLanguage } from "@/lib/sites/i18n";

export const metadata: Metadata = {
  title: "Конструктор",
};

export default function BuilderPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string | string[]; id?: string | string[]; lang?: string | string[]; preset?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<div className="h-[calc(100dvh-4rem)] bg-black" />}>
      <BuilderData searchParams={searchParams} />
    </Suspense>
  );
}

async function BuilderData({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string | string[]; id?: string | string[]; lang?: string | string[]; preset?: string | string[] }>;
}) {
  await io();
  const params = await searchParams;
  const prompt = first(params.prompt);
  const id = first(params.id);
  const initialLanguage = normalizeSiteLanguage(first(params.lang));
  const initialPreset = normalizeLandingPreset(first(params.preset) || "light_minimal");
  const [agents, landing] = await Promise.all([listAgents(), id ? getLanding(id) : Promise.resolve(null)]);

  return (
    <FunnelStudio
      agents={agents.filter((agent) => agent.is_active).map((agent) => ({ id: agent.id, name: agent.name }))}
      initialLanding={landing}
      initialPrompt={landing ? "" : prompt}
      initialLanguage={landing?.document.language ?? initialLanguage}
      initialPreset={landing?.document.preset ?? initialPreset}
    />
  );
}

function first(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() ?? "";
}
